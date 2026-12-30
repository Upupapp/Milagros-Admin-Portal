import { Component, computed, input } from '@angular/core';
import {
  DAMAGE_KINDS,
  DAMAGE_LABELS,
  DamageAssessment,
  damageFilled,
  damageMoney,
  damageTotal,
  NOT_SEEN,
  notSeenYet,
  unitWord,
} from '../../core/damage-api';
import { needOffice } from '../../core/damage-needs';
import { dateTime } from '../../core/dates';
import { num } from '../../core/money';
import { DAMAGE_STATUS } from '../../core/status';
import { Icon } from '../../core/ui';

/**
 * What one assessment says, as cards and charts instead of a table (owner, 18 Dec 2026): where and how many, houses
 * damaged, damage cost and needs, with the same charts as the Summary tab. The cards are items of the Review page's own
 * grid. Each one keeps its place when nothing was reported: a figure left blank reads "Not recorded", never 0.
 */
@Component({
  selector: 'app-damage-report',
  imports: [Icon],
  template: `
    <section class="c green" aria-labelledby="re-w">
      <div class="top">
        <div class="where"><h2 id="re-w">{{ a().barangay }}</h2><p>{{ event() }}</p><span [class]="'pill plain tone-' + status().tone">{{ status().label }}</span>@if (unseen()) { <span class="pill plain tone-gold">{{ notSeen }}</span> }</div>
        <dl class="nums">
          <div><app-icon name="users" [size]="22" /><dd [class.words]="d().families === null">{{ count(d().families) }}</dd><dt>families</dt></div>
          <div><app-icon name="user" [size]="22" /><dd [class.words]="d().people === null">{{ count(d().people) }}</dd><dt>people</dt></div>
        </dl>
      </div>
      <ul class="from">
        <li><app-icon name="clock" [size]="18" /><span class="sr-only">Date and time: </span>{{ d().observed_at ? when(d().observed_at!) : 'No date recorded' }}</li>
        <li><app-icon name="check" [size]="18" /><span class="sr-only">How checked: </span>{{ d().method || 'How checked not recorded' }}</li>
        <li><app-icon name="user" [size]="18" /><span class="sr-only">Reported by: </span>{{ d().source || 'Reported by not recorded' }}</li>
        @if (chosen(); as t) { <li class="chosen"><app-icon name="id" [size]="18" /><span>{{ t }}@if (names(); as n) { <small>{{ n }}</small> }</span></li> }
      </ul>
    </section>

    <section class="c" aria-labelledby="re-h">
      <header><h2 id="re-h">Houses damaged</h2><app-icon name="home" [size]="20" /></header>
      <p class="big">@if (houses(); as h) { <b>{{ h.all }}</b> {{ h.all === '1' ? 'house' : 'houses' }} } @else { <b class="words">Not recorded</b> }</p>
      <div class="split" aria-hidden="true">
        @if (houses()?.sum) { <i [style.flex-grow]="d().houses_total ?? 0"></i><i class="part" [style.flex-grow]="d().houses_partial ?? 0"></i> } @else { <u>{{ houses() ? 'No houses damaged' : 'No report' }}</u> }
      </div>
      <dl class="pair"><div><dt><i></i>Totally</dt><dd>{{ d().houses_total === null ? '–' : n(d().houses_total!) }}</dd></div><div><dt><i class="part"></i>Partly</dt><dd>{{ d().houses_partial === null ? '–' : n(d().houses_partial!) }}</dd></div></dl>
    </section>

    <section class="c" aria-labelledby="re-c">
      <header><h2 id="re-c">Damage cost</h2><app-icon name="peso" [size]="20" /></header>
      <p class="big">@if (cost(); as v) { <b [class.long]="v.length > 12">{{ v }}</b> } @else { <b class="words">Not recorded</b> }</p>
      <ul class="costs">
        @for (k of kinds(); track k.kind) {
          <li><span>{{ k.label }}<b [class.off]="!k.amount">{{ k.amount || (k.filled ? 'Not recorded' : 'None') }}</b></span><div><i [style.width.%]="k.share * 100"></i></div>@if (k.note) { <small>{{ k.note }}</small> }</li>
        }
      </ul>
    </section>

    <section class="c wide" aria-labelledby="re-n">
      <header><h2 id="re-n">Needs</h2><app-icon name="box" [size]="20" /></header>
      <ul class="needs">
        @for (x of needs(); track $index) {
          <li><app-icon name="box" [size]="20" /><p>{{ x.what }}<small>{{ x.who }}</small></p><b>{{ x.quantity }}<small>{{ x.unit }}</small></b></li>
        } @empty { <li class="none">No needs reported</li> }
      </ul>
    </section>
  `,
  styleUrl: '../board/damage-cards.css',
  styles: `
    :host { display: contents; }
    .c { overflow-wrap: anywhere; } small { display: block; color: var(--slate); font-size: var(--fs-xs); font-weight: 400; }

    .green { grid-column: span 2; gap: var(--s-4); } .wide { grid-column: span 2; }
    .top { flex: 1; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-4); }
    .where { flex: 1 1 12rem; min-width: 0; } .where h2 { font-size: var(--fs-3xl); line-height: 1.15; } .where p { margin: var(--s-0) 0 var(--s-2); }
    .nums { flex: 1 1 auto; display: flex; gap: var(--s-3); } .nums > div { flex: 1; display: grid; grid-template-columns: auto minmax(max-content, 1fr); align-items: center; column-gap: var(--s-3); padding: var(--s-3) var(--s-5) var(--s-3) var(--s-3); border-radius: var(--r-lg); background: var(--on-brand-soft); }
    .nums app-icon { grid-row: span 2; display: grid; place-items: center; width: var(--ctl-lg); height: var(--ctl-lg); border-radius: var(--r-pill); background: var(--on-brand-soft); }
    .nums dd { align-self: end; font-size: var(--fs-4xl); line-height: 1.05; font-weight: 600; font-variant-numeric: tabular-nums; } .nums dd.words { font-size: var(--fs-xl); line-height: 1.5; } .nums dt { align-self: start; font-size: var(--fs-sm); }
    .from { display: flex; flex-wrap: wrap; gap: var(--s-2) var(--s-6); padding-top: var(--s-3); border-top: 1px solid var(--on-brand-line); font-size: var(--fs-md); }
    .from li { display: flex; align-items: flex-start; gap: var(--s-2); min-width: 0; } .from app-icon { flex: none; display: inline-flex; padding-top: var(--s-0); } .from small { color: inherit; }

    /* The word at the left of its tile and the number at the right, so the tile is used across. */
    .pair > div { flex-direction: row; align-items: center; justify-content: space-between; gap: var(--s-2); }
    .costs { font-size: var(--fs-sm); gap: var(--s-2); } .costs div { height: var(--s-2); } .costs small { margin-top: var(--s-1); } .split { min-height: var(--s-8); }

    /* Across the page, two or three needs to a row; the last one takes the room left beside it. */
    .needs { flex: 1; display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .needs li { flex: 1 1 14rem; min-width: 0; display: flex; align-items: center; gap: var(--s-3); padding: var(--s-3); border-radius: var(--r-md); background: var(--brand-50); }
    .needs app-icon { flex: none; display: grid; place-items: center; width: var(--ctl); height: var(--ctl); border-radius: var(--r-pill); background: var(--white); color: var(--brand); }
    .needs p { flex: 1; min-width: 0; margin: 0; font-size: var(--fs-md); font-weight: 500; } .needs b { text-align: right; font-size: var(--fs-2xl); line-height: 1; font-weight: 600; font-variant-numeric: tabular-nums; } .needs b small { margin-top: var(--s-0); }
    .needs .none { justify-content: center; min-height: var(--ctl-xl); color: var(--slate); font-size: var(--fs-md); }
    /* One need fills the card where it stands beside the files and the decision: its number first, then what it is. */
    @media (min-width: 1181px) {
      .needs li:only-child:not(.none) { flex-direction: column; justify-content: center; gap: var(--s-2); text-align: center; } .needs li:only-child app-icon { width: var(--s-8); height: var(--s-8); } .needs li:only-child p { flex: none; order: 1; }
      .needs li:only-child b { display: flex; align-items: baseline; gap: var(--s-2); font-size: var(--fs-4xl); }
    }
    @media (max-width: 700px) { .green, .wide { grid-column: auto; } .nums { flex: 1 1 100%; } .nums > div { flex: 1; grid-template-columns: auto minmax(0, 1fr); padding: var(--s-2) var(--s-3); column-gap: var(--s-2); } .nums app-icon { width: var(--ctl); height: var(--ctl); } .nums dd { font-size: var(--fs-3xl); } .from { flex-direction: column; } }
  `,
})
export class DamageReport {
  /** S14 (26 Dec 2026): given by phone or radio, and nobody went there yet. */
  protected readonly unseen = computed(() => notSeenYet(this.d()));
  protected readonly notSeen = NOT_SEEN;
  readonly a = input.required<DamageAssessment>();
  /** The disaster's name. */
  readonly event = input.required<string>();
  /** The chosen families' and people's names, when they are known here. */
  readonly names = input('');
  /** The name of the person following up a need. */
  readonly owner = input.required<(id: string) => string>();

  protected readonly n = num;
  protected readonly when = dateTime;
  protected readonly d = computed(() => this.a().data);
  protected readonly status = computed(() => DAMAGE_STATUS[this.a().status]);
  protected count(v: number | null) {
    return v === null ? 'Unknown' : num(v);
  }
  /** The registered families and people picked in the form; nothing when none were. */
  protected readonly chosen = computed(() => {
    const { family_ids: f, person_ids: p, complete_coverage } = this.d();
    const parts = [
      f.length ? num(f.length) + (f.length === 1 ? ' registered family' : ' registered families') : '',
      p.length ? num(p.length) + (p.length === 1 ? ' person' : ' people') : '',
    ].filter(Boolean);
    return parts.length ? parts.join(', ') + ' selected' + (complete_coverage ? ' · everyone counted is selected' : '') : '';
  });
  /** Null when neither count was given. */
  protected readonly houses = computed(() => {
    const { houses_total: t, houses_partial: p } = this.d();
    if (t === null && p === null) return null;
    const sum = (t ?? 0) + (p ?? 0);
    return { sum, all: num(sum) };
  });
  protected readonly cost = computed(() => {
    const total = damageTotal(this.d().categories.map((c) => ({ known_sum_php: c.estimate_php })));
    return total === null ? '' : damageMoney(total);
  });
  protected readonly kinds = computed(() => {
    const all = DAMAGE_KINDS.map((kind) => this.d().categories.find((c) => c.kind === kind)),
      most = Math.max(1, ...all.map((c) => Number(c?.estimate_php ?? 0)));
    return DAMAGE_KINDS.map((kind, i) => {
      const c = all[i];
      return {
        kind,
        label: DAMAGE_LABELS[kind],
        filled: !!c && damageFilled(c),
        amount: c?.estimate_php ? damageMoney(c.estimate_php) : '',
        share: Number(c?.estimate_php ?? 0) / most,
        note: [c?.description, c?.source].filter(Boolean).join(' · '),
      };
    });
  });
  protected readonly needs = computed(() =>
    this.d().needs.map((x) => ({
      what: x.description || 'Not described',
      // G-DATA-3: the office that hands it out first, then the person following up.
      who: [
        needOffice(x.description) && 'Handed out by the ' + needOffice(x.description)!.short,
        (this.owner()(x.owner_person_id) || 'a staff member not in your list').replace(/^a /, 'A ') + ' follows up',
        x.proposed_resource_ref && 'Reference ' + x.proposed_resource_ref,
      ]
        .filter(Boolean)
        .join(' · '),
      quantity: x.quantity === null ? '–' : num(Number(x.quantity), 2),
      unit: x.quantity === null ? 'not set' : unitWord(x.unit, x.quantity),
    })),
  );
}
