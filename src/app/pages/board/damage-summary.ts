import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DAMAGE_KINDS, DAMAGE_LABELS, DamageAggregate, DamageAssessment, damageMoney, damageTotal } from '../../core/damage-api';
import { needGroups } from '../../core/damage-needs';
import { num } from '../../core/money';
import { DAMAGE_STATUS } from '../../core/status';
import { Icon } from '../../core/ui';

type State = 'validated' | 'waiting' | 'draft' | 'none';
export interface Place {
  id: string;
  name: string;
  state: State;
  /** Families in a counted report; null when it gave no figure or is not counted. */
  families: number | null;
  /** What stands in the bar's place. */
  say: string;
}
const ORDER: State[] = ['validated', 'waiting', 'draft', 'none'];
export const PLACE_WORDS: Record<State, string> = {
  validated: 'Validated',
  waiting: 'Waiting',
  draft: 'Draft or returned',
  none: 'No report',
};
const WORDS = PLACE_WORDS;

/** Barangays with the most families first, then the ones whose report is not counted yet, then no report. */
export function summaryPlaces(barangays: { id: string; name: string }[], rows: DamageAssessment[], agg: DamageAggregate): Place[] {
  const counted = new Set(agg.sources.map((s) => s.id)),
    by = new Map(rows.map((r) => [r.barangay_id, r]));
  return barangays
    .map(({ id, name }): Place => {
      const r = by.get(id);
      if (!r) return { id, name, state: 'none', families: null, say: 'No report' };
      if (counted.has(r.id)) return { id, name, state: 'validated', families: r.data.families, say: 'Not recorded' };
      // Validated once, but a family in it changed since: it waits to be checked again.
      if (r.status === 'validated') return { id, name, state: 'waiting', families: null, say: 'To check again' };
      if (r.status === 'submitted') return { id, name, state: 'waiting', families: null, say: 'Waiting' };
      return { id, name, state: 'draft', families: null, say: DAMAGE_STATUS[r.status].label };
    })
    .sort(
      (a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || (b.families ?? -1) - (a.families ?? -1) || a.name.localeCompare(b.name),
    );
}

/**
 * DMG-2 (25 Dec 2026): reports that were validated but are not in the totals. The server leaves a report out when the record of a
 * family chosen in it changed after that, or when one of its files can't be opened.
 */
export function leftOutOf(rows: DamageAssessment[], agg: DamageAggregate): DamageAssessment[] {
  const counted = new Set(agg.sources.map((s) => s.id));
  return rows.filter((r) => r.status === 'validated' && !counted.has(r.id));
}
/** " (85 families)" after a barangay's name; nothing when its report gave no count. */
export function familiesOf(r: DamageAssessment): string {
  const f = r.data.families;
  return f === null ? '' : ` (${num(f)} ${f === 1 ? 'family' : 'families'})`;
}

/** Matrix G G-DATA-3: the needs one line per need and unit, the barangays' quantities added up. */
export function summaryNeeds(rows: DamageAssessment[], agg: DamageAggregate) {
  const at = new Map(rows.map((r) => [r.id, r.barangay]));
  return needGroups(agg.needs.map((n) => ({ ...n, id: n.assessment_id, barangay: at.get(n.assessment_id) ?? 'A barangay' })));
}

/**
 * Damage & needs › Summary (owner, 17 Dec 2026): the municipal totals as five cards on one screen. Totals come from the
 * server's consolidation, so only validated reports that are still current count; the reports themselves say which
 * barangay is where. The cards and their charts keep their size and place with few reports or none: the values read 0
 * and the empty bars "No report". A figure a validated report left blank reads "not recorded", never 0.
 */
@Component({
  selector: 'app-damage-summary',
  imports: [Icon, RouterLink],
  template: `
    <section class="c green" aria-labelledby="su-r">
      <header><h2 id="su-r">Reports</h2><app-icon name="list" [size]="20" /></header>
      <p class="big"><b>{{ count('validated') }}</b> of {{ places().length }} barangays validated</p>
      <div class="squares" aria-hidden="true">@for (p of places(); track p.id) { <i [class]="p.state" [title]="p.name + ' · ' + words[p.state]"></i> }</div>
      <ul class="legend">@for (s of order; track s) { <li><i [class]="s"></i>{{ words[s] }}<b>{{ count(s) }}</b></li> }</ul>
    </section>

    <section class="c fam" aria-labelledby="su-f">
      <header><h2 id="su-f">Families affected</h2><app-icon name="users" [size]="20" /></header>
      <p class="big">@if (families(); as v) { <b>{{ v }}</b> families } @else { <b class="words">Not recorded</b> }<em>{{ people() }}</em></p>
      <div class="scroll" tabindex="0" role="region" aria-label="Families affected by barangay">
        <ul class="bars">
          @for (p of places(); track p.id) {
            <li [class.off]="p.families === null"><span>{{ p.name }}</span>
              <div>@if (p.families !== null) { <i [style.width.%]="(p.families / most()) * 86"></i><b>{{ n(p.families) }}</b> } @else { <u>{{ p.say }}</u> }</div></li>
          }
        </ul>
      </div>
    </section>

    <section class="c" aria-labelledby="su-c">
      <header><h2 id="su-c">Damage cost</h2><app-icon name="peso" [size]="20" /></header>
      <p class="big"><b [class.long]="cost().length > 12">{{ cost() }}</b></p>
      <ul class="costs">
        @for (k of kinds(); track k.kind) {
          <li><span>{{ k.label }}<b [class.off]="!k.amount">{{ k.amount || 'No report' }}</b></span><div><i [style.width.%]="k.share * 100"></i></div></li>
        }
      </ul>
    </section>

    <section class="c" aria-labelledby="su-h">
      <header><h2 id="su-h">Houses damaged</h2><app-icon name="home" [size]="20" /></header>
      <p class="big"><b>{{ houses().all }}</b> houses</p>
      <div class="split" aria-hidden="true">
        @if (houses().known) { <i [style.flex-grow]="houses().total"></i><i class="part" [style.flex-grow]="houses().partial"></i> } @else { <u>No report</u> }
      </div>
      <dl class="pair"><div><dt><i></i>Totally</dt><dd>{{ figure('houses_total').value ?? '–' }}</dd></div><div><dt><i class="part"></i>Partly</dt><dd>{{ figure('houses_partial').value ?? '–' }}</dd></div></dl>
    </section>

    <section class="c" aria-labelledby="su-n">
      <header><h2 id="su-n">Needs</h2><app-icon name="box" [size]="20" /></header>
      @if (needs().length) {
        <div class="scroll" tabindex="0" role="region" aria-label="Needs">
          <ul class="needs">@for (x of needs(); track x.what + x.unit) {
            <li><div><span class="what">{{ x.what }}</span><small>@if (x.office) { Handed out by the {{ x.office }} · }@for (p of x.parts; track p.id; let last = $last) { <a [routerLink]="['/sakuna/damage-and-needs/capture', p.id]">{{ p.barangay }} {{ p.quantity ?? '–' }}</a>@if (!last) { · } }</small></div><b>{{ x.total }}</b><small>{{ x.unit }}</small></li>
          }</ul>
        </div>
      } @else {
        <p class="sr-only">No needs reported.</p>
        <ul class="needs" aria-hidden="true">@for (x of blank; track x) { <li class="off"><u>No report</u><b>0</b></li> }</ul>
      }
    </section>
  `,
  styleUrl: './damage-cards.css',
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr) minmax(0, 1fr); grid-template-rows: 21.5rem 23.5rem; gap: var(--s-4); }
    .fam { grid-row: span 2; }
    .big em { margin-left: auto; font-style: normal; }
    .green .big, .green .big b { color: var(--white); } .green header app-icon { background: var(--on-brand-soft); color: var(--white); }
    .squares { flex: 1; display: grid; grid-template-columns: repeat(9, minmax(0, 1fr)); grid-auto-rows: minmax(0, 1fr); gap: var(--s-1); min-height: 0; } .squares i { border-radius: var(--r-sm); }
    .validated { background: var(--white); } .waiting { background: var(--brand-200); } .draft { background: color-mix(in srgb, var(--brand-300) 75%, transparent); } .none { background: var(--on-brand-chip); box-shadow: inset 0 0 0 1px var(--on-brand-edge); }
    .legend { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-2) var(--s-6); font-size: var(--fs-sm); }
    .legend li { display: flex; align-items: center; gap: var(--s-2); } .legend i { flex: none; width: var(--s-3); height: var(--s-3); border-radius: var(--s-1); } .legend b { margin-left: auto; font-weight: 600; }

    .scroll { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; }
    .bars li { display: grid; grid-template-columns: 7.5rem minmax(0, 1fr); gap: var(--s-3); align-items: center; min-height: var(--ctl-xl); font-size: var(--fs-md); } .bars li { break-inside: avoid; } .bars span { overflow-wrap: anywhere; }
    /* Two columns where the card has the page's width (under 1180px of window). */
    .bars { columns: 2 19rem; column-gap: var(--s-6); }
    .bars div { align-self: stretch; display: flex; align-items: center; gap: var(--s-2); border-left: 1px solid var(--line); }
    .bars i { height: var(--s-5); min-width: var(--s-0); background: var(--brand); border-radius: 0 var(--s-1) var(--s-1) 0; } .bars b { font-weight: 600; font-variant-numeric: tabular-nums; }
    .off > span { color: var(--slate); } .bars u, .needs u { flex: 0 1 86%; padding: var(--s-0) var(--s-2); background: var(--brand-50); border-radius: 0 var(--s-1) var(--s-1) 0; font-size: var(--fs-xs); }

    .needs li { display: grid; grid-template-columns: minmax(0, 1fr) auto 3.5rem; align-items: center; gap: var(--s-2); min-height: 3.6rem; padding: var(--s-1) 0; border-top: 1px solid var(--line); font-size: var(--fs-md); } .needs li:first-child { border-top: 0; }
    .needs div { min-width: 0; overflow-wrap: anywhere; } .needs .what { font-weight: 500; } .needs a { color: inherit; text-decoration: none; } .needs a:hover { color: var(--brand-700); text-decoration: underline; } .needs small { color: var(--slate); font-size: var(--fs-xs); } .needs div small { display: block; } .needs b { font-size: var(--fs-lg); font-weight: 600; font-variant-numeric: tabular-nums; }
    .needs .off { grid-template-columns: minmax(0, 1fr) 2rem; color: var(--slate); } .needs u { border-radius: var(--s-1); }
    @media (max-width: 1180px) { :host { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: none; grid-auto-rows: 22.5rem; } .fam { grid-row: auto; grid-column: 1 / -1; order: 1; } }
    @media (max-width: 700px) { :host { grid-template-columns: minmax(0, 1fr); grid-auto-rows: auto; } .fam { order: 0; max-height: 34rem; } .squares { flex: none; grid-auto-rows: var(--s-6); } }
  `,
})
export class DamageSummary {
  /** Every barangay of the person's damage scope. */
  readonly barangays = input.required<{ id: string; name: string }[]>();
  readonly rows = input.required<DamageAssessment[]>();
  readonly aggregate = input.required<DamageAggregate>();

  protected readonly order = ORDER;
  protected readonly words = WORDS;
  protected readonly blank = [1, 2, 3, 4, 5];
  protected readonly n = num;

  /** Barangays with the most families first, then the ones whose report is not counted yet, then no report. */
  protected readonly places = computed<Place[]>(() => summaryPlaces(this.barangays(), this.rows(), this.aggregate()));
  protected count(s: State) {
    return this.places().filter((p) => p.state === s).length;
  }
  protected readonly most = computed(() => Math.max(1, ...this.places().map((p) => p.families ?? 0)));

  /** A total: 0 with no counted report, null when the counted ones gave no figure. */
  protected figure(key: 'families' | 'people' | 'houses_total' | 'houses_partial') {
    const s = this.aggregate()[key],
      none = !this.aggregate().sources.length;
    return { value: none ? '0' : s.known_sum === null ? null : num(s.known_sum), unknown: none ? 0 : s.unknown_record_count };
  }
  protected readonly families = computed(() => this.figure('families').value);
  protected readonly people = computed(() => {
    const p = this.figure('people');
    if (p.value === null) return 'People not recorded';
    return p.value + ' people' + (p.unknown ? ' · ' + p.unknown + ' not recorded' : '');
  });
  protected readonly houses = computed(() => {
    const total = this.aggregate().houses_total.known_sum ?? 0,
      partial = this.aggregate().houses_partial.known_sum ?? 0;
    return { total, partial, known: total + partial > 0, all: num(total + partial) };
  });
  protected readonly cost = computed(() => damageMoney(damageTotal(this.aggregate().category_estimates) ?? '0'));
  protected readonly kinds = computed(() => {
    const sums = DAMAGE_KINDS.map((kind) => this.aggregate().category_estimates.find((c) => c.kind === kind)?.known_sum_php ?? null),
      most = Math.max(1, ...sums.map((v) => Number(v ?? 0)));
    return DAMAGE_KINDS.map((kind, i) => ({
      kind,
      label: DAMAGE_LABELS[kind],
      amount: sums[i] === null ? '' : damageMoney(sums[i]),
      share: Number(sums[i] ?? 0) / most,
    }));
  });
  /** One line per need and unit, totalled across the barangays, each barangay's part opening its report (G-DATA-3). */
  protected readonly needs = computed(() => summaryNeeds(this.rows(), this.aggregate()));
}
