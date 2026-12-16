import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { DamageApi, DamageAssessment, DamageContext, DamageEvent, damageError } from '../../core/damage-api';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
import { ListState } from '../live/live-bits';
import { BannerFigure, PageFrame } from '../page-frame';
import { BOARD_STYLES, BoardTab, BoardTabs } from './board-kit';
import { dateTime } from '../../core/dates';
import { DAMAGE_STATUS } from '../../core/status';

const BASE = '/sakuna/damage-and-needs';
/** The status chips, in this order (words and tones: DAMAGE_STATUS in core/status.ts). */
const STATUSES: DamageAssessment['status'][] = ['submitted', 'correction', 'validated', 'draft'];

interface Tile {
  id: string;
  name: string;
  row: DamageAssessment | null;
}

/**
 * FE-01 Sakuna › Damage & needs board (API builds). The tiles are the person's barangays (`GET /staff/damage-context`)
 * with the latest event's assessments (`GET /staff/damage-assessments?event_id=`). Capture, correction and validation
 * stay on the existing capture and review views, which the panel opens.
 */
@Component({
  selector: 'app-damage-board',
  imports: [PageFrame, BoardTabs, RouterLink, Icon, ListState],
  template: `
    <app-page-frame [tab]="tab" active="damage-and-needs" title="Damage & needs" [board]="true" [live]="true" icon="home" [figures]="figures()" [desc]="desc">
      @if (canCapture() && events().length) { <a inBanner class="btn light" [routerLink]="[base, 'capture']"><app-icon name="plus" [size]="16" />Capture an assessment</a> }
    </app-page-frame>
    <!-- One bar per page (owner, 11 Dec 2026): the sections are the bar; Status is a dropdown on its row. -->
    <div class="viewrow">
      <app-board-tabs label="Damage views" [tabs]="views()" selected="board" />
      @if (canView() && events().length && tiles().length) {
        <div class="vfields"><app-board-tabs field="Status" label="Filter by status" [tabs]="statusChips()" [(selected)]="status" /></div>
      }
    </div>
    @if (canView() && !busy() && !error() && !events().length) {
      <section class="bcard noevent" role="status">
        <span class="ic"><app-icon name="home" [size]="22" /></span>
        <h2>No disaster event yet</h2>
        <p class="bnote">Damage assessments are filed under a disaster event.{{ canAddEvent() ? '' : ' Municipal staff add it.' }}</p>
        @if (canAddEvent()) { <a class="btn primary" [routerLink]="[base, 'registry']" [queryParams]="{ add: 'event' }">Add a disaster event</a> }
      </section>
    } @else if (canView()) {
      <div class="bsplit">
        <div class="col">
          <section class="bcard rise d1" aria-labelledby="dw-h" [attr.aria-busy]="busy()">
            <div class="bhead"><div><h2 id="dw-h">Where the damage is</h2><p class="bnote">Color is families affected.</p></div>
              @if (events().length > 1) {
                <label class="evpick"><span class="sr-only">Disaster event</span><select [value]="eventId()" (change)="pickEvent($any($event.target).value)">@for (e of events(); track e.id) { <option [value]="e.id">{{ e.name }}</option> }</select></label>
              } @else if (event(); as e) { <span class="tag tone-slate">{{ e.name }}</span> }
            </div>
            <app-list-state [loading]="busy()" [error]="error()" [count]="tiles().length" what="barangays" empty="No barangays are in your damage assignment." (retry)="load()" />
            @if (tiles().length) {
              <div class="grid" role="list">
                @for (t of tiles(); track t.id) {
                  <button type="button" role="listitem" class="tile" [class]="'tile ' + shade(t)" [class.on]="t.id === pickedId()" [class.dim]="!matches(t)" [attr.aria-pressed]="t.id === pickedId()" (click)="pickedId.set(t.id)">
                    <span class="tn">{{ t.name }}</span>
                    @if (t.row; as r) {
                      <span class="tf">{{ r.data.families ?? 'Not recorded' }}</span><span class="ts"><span class="dot" [class]="'dot ' + tone(r.status)"></span>{{ label(r.status) }}</span>
                    } @else { <span class="ts none">No report</span> }
                  </button>
                }
              </div>
              <div class="legend" aria-label="Legend"><span>Families affected</span><span><i class="l1"></i>1–19</span><span><i class="l2"></i>20–49</span><span><i class="l3"></i>50–79</span><span><i class="l4"></i>80+</span><span><i class="l0"></i>No report</span></div>
            }
          </section>
          @if (waiting().length) {
            <section class="bcard rise d2" aria-labelledby="dq-h">
              <div class="bhead"><h2 id="dq-h">Waiting for your review</h2><span class="bnote">Largest first</span></div>
              <ul class="queue">@for (r of waiting(); track r.id) {
                <li><button type="button" [class.on]="r.barangay_id === pickedId()" [attr.aria-pressed]="r.barangay_id === pickedId()" (click)="pickedId.set(r.barangay_id)">
                  <span class="t">{{ r.barangay }}</span><span class="s">{{ r.data.families ?? 'Unknown' }} families · {{ when(r.updated_at) }}</span><app-icon name="chevron" [size]="16" /></button></li>
              }</ul>
            </section>
          }
        </div>
        <aside class="bcard bpanel rise d3" aria-label="Selected barangay">
          @if (picked(); as t) {
            @if (t.row; as r) {
              <div class="phead"><div><h2>{{ t.name }}</h2><p class="bnote">Version {{ r.version }}@if (r.data.method) { · {{ r.data.method }}} · {{ when(r.data.observed_at || r.updated_at) }}</p></div>
                <span [class]="'tag ' + tone(r.status)">{{ label(r.status) }}</span></div>
              @if (r.status === 'correction' && r.correction_reason) { <p class="bempty">Returned for correction: {{ r.correction_reason }}</p> }
              <dl class="kvs big">
                <div><dt>Families affected</dt><dd>{{ r.data.families ?? 'Not recorded' }}</dd></div>
                <div><dt>People affected</dt><dd>{{ r.data.people ?? 'Not recorded' }}</dd></div>
                <div><dt>Houses totally damaged</dt><dd>{{ r.data.houses_total ?? 'Not recorded' }}</dd></div>
                <div><dt>Houses partly damaged</dt><dd>{{ r.data.houses_partial ?? 'Not recorded' }}</dd></div>
              </dl>
              @if (houses(r); as h) {
                <div class="hbar"><div class="bhead"><span class="bnote">{{ h.total + h.partial }} houses damaged</span><span class="bnote">Totally · Partly</span></div>
                  <div class="meter" aria-hidden="true"><span class="tot" [style.width.%]="h.total / (h.total + h.partial) * 100"></span><span class="par" [style.width.%]="h.partial / (h.total + h.partial) * 100"></span></div></div>
              }
              <h3 class="bsub">Needs reported</h3>
              @if (r.data.needs.length) {
                <ul class="needs">@for (n of r.data.needs; track $index) { <li><span>{{ n.description || 'Need not described' }}</span><span class="bnote">{{ n.quantity ?? 'Not recorded' }} {{ n.unit }}</span></li> }</ul>
              } @else { <p class="bnote">No needs reported.</p> }
              <p class="bnote">{{ r.data.evidence_ids.length ? r.data.evidence_ids.length + ' original file' + (r.data.evidence_ids.length === 1 ? '' : 's') + ' attached' : 'No original files attached.' }}</p>
              <div class="bfoot pair">
                @if (r.status === 'submitted' && canReview()) {
                  <a class="btn primary" [routerLink]="[base, 'review', r.id]">Review this report<app-icon name="arrow" [size]="16" /></a>
                } @else if (r.status === 'submitted') {
                  <span class="bnote">Waiting for municipal review.</span>
                }
                <a class="btn" [routerLink]="[base, 'capture', r.id]">Open the assessment</a>
              </div>
            } @else {
              <h2>{{ t.name }}</h2>
              <p class="bempty">No damage assessment yet for this event. If the barangay reported nothing, confirm it is quiet and not out of signal.</p>
              @if (canCapture()) { <div class="bfoot"><a class="btn primary" [routerLink]="[base, 'capture']" [queryParams]="{ barangay: t.id }">Capture one for {{ t.name }}</a></div> }
            }
          } @else {
            <p class="bempty">Select a barangay to see its report.</p>
          }
        </aside>
      </div>
    } @else {
      <p class="bempty">This page needs Damage &amp; needs access. Ask an administrator for it.</p>
    }
  `,
  styles:
    BOARD_STYLES +
    `
    .noevent { align-items: center; text-align: center; gap: var(--s-2); padding: var(--s-8) var(--s-4); }
    .noevent .ic { display: grid; place-items: center; width: var(--ctl-lg); height: var(--ctl-lg); border-radius: var(--r-pill); background: var(--brand-50); color: var(--brand-700); }
    .noevent .btn { margin-top: var(--s-2); }
    .col { display: flex; flex-direction: column; gap: var(--s-4); min-width: 0; }
    .bhead p { margin-top: var(--s-0); }
    .evpick select { max-width: 16rem; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: var(--s-2); }
    .tile { min-height: 76px; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); color: var(--ink); text-align: left; cursor: pointer;
      display: flex; flex-direction: column; gap: var(--s-0); font: inherit; transition: opacity .15s ease, box-shadow .15s ease; }
    .tile.s0 { border-style: dashed; background: var(--paper); color: var(--muted); }
    .tile.s1 { background: var(--brand-100); border-color: var(--brand-100); } .tile.s2 { background: var(--brand-200); border-color: var(--brand-200); }
    .tile.s3 { background: var(--brand-300); border-color: var(--brand-300); } .tile.s4 { background: var(--brand); border-color: var(--brand); color: var(--white); }
    .tile.sx { background: var(--brand-50); border-color: var(--brand-100); }
    .tile.on { box-shadow: 0 0 0 3px var(--brand-900); }
    .tile.dim { opacity: .35; }
    .tn { font-size: var(--fs-xs); font-weight: 500; overflow-wrap: anywhere; }
    .tf { font-size: var(--fs-xl); font-weight: 600; line-height: 1.1; font-variant-numeric: tabular-nums; }
    .ts { display: inline-flex; align-items: center; gap: var(--s-1); font-size: var(--fs-2xs); } .ts.none { color: var(--muted); }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; border: 1px solid var(--white); }
    .dot.tone-blue { background: var(--processing); } .dot.tone-gold { background: var(--gold); } .dot.tone-green { background: var(--green); } .dot.tone-slate { background: var(--slate); }
    .legend { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-4); font-size: var(--fs-xs); color: var(--muted); }
    .legend span { display: inline-flex; align-items: center; gap: var(--s-1); }
    .legend i { width: 12px; height: 12px; border-radius: var(--r-sm); display: inline-block; }
    .legend .l1 { background: var(--brand-100); } .legend .l2 { background: var(--brand-200); } .legend .l3 { background: var(--brand-300); } .legend .l4 { background: var(--brand); } .legend .l0 { border: 1px dashed var(--muted); }
    .queue { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .queue button { width: 100%; min-height: var(--ctl-lg); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); display: flex; align-items: center; gap: var(--s-3); cursor: pointer; font: inherit; text-align: left; }
    .queue button.on { border-color: var(--brand); background: var(--brand-wash); }
    .queue .t { flex: 1; font-weight: 500; color: var(--ink); } .queue .s { font-size: var(--fs-xs); color: var(--muted); }
    .phead { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--s-2); }
    .kvs.big dd { font-size: var(--fs-xl); font-weight: 600; }
    .hbar { display: flex; flex-direction: column; gap: var(--s-1); }
    .meter { display: flex; height: 10px; border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; }
    .meter .tot { background: var(--brand-900); } .meter .par { background: var(--brand-300); }
    .needs { list-style: none; margin: 0; padding: 0; } .needs li { display: flex; justify-content: space-between; gap: var(--s-2); padding: var(--s-2) 0; border-top: 1px solid var(--line); font-size: var(--fs-sm); }
    @media (max-width: 480px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  `,
})
export class DamageBoard {
  private readonly access = inject(AccessService);
  private readonly api = inject(DamageApi);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly base = BASE;
  protected readonly when = dateTime;

  protected readonly canView = computed(
    () => canOpenSub(this.access.current(), 'sakuna', 'damage-and-needs') && can(this.access.current(), 'sakuna', 'Damage & needs', 'View'),
  );
  private permission(action: string) {
    return this.canView() && can(this.access.current(), 'sakuna', 'Damage & needs', action);
  }
  private readonly municipal = computed(() => this.access.current().superAdmin || this.access.current().scope === 'lgu');
  protected readonly canCapture = computed(() => this.permission('Edit assessment'));
  protected readonly canReview = computed(() => this.municipal() && this.permission('Validate assessment'));
  protected readonly canSummary = computed(() => this.municipal() && this.permission('Consolidate assessments'));
  protected readonly canAddEvent = this.canSummary;

  private readonly context = signal<DamageContext | null>(null);
  protected readonly events = signal<DamageEvent[]>([]);
  protected readonly eventId = signal('');
  private readonly rows = signal<DamageAssessment[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly status = signal('all');
  protected readonly pickedId = signal('');
  private epoch = 0;

  protected readonly event = computed(() => this.events().find((e) => e.id === this.eventId()) ?? null);
  protected readonly tiles = computed<Tile[]>(() => {
    const by = new Map(this.rows().map((r) => [r.barangay_id, r]));
    return (this.context()?.barangays ?? []).map((b) => ({ id: b.id, name: b.name, row: by.get(b.id) ?? null }));
  });
  protected readonly picked = computed(() => (this.events().length ? (this.tiles().find((t) => t.id === this.pickedId()) ?? null) : null));
  protected readonly waiting = computed(() =>
    this.rows()
      .filter((r) => r.status === 'submitted')
      .sort((a, b) => (b.data.families ?? -1) - (a.data.families ?? -1)),
  );
  protected readonly views = computed<BoardTab[]>(() => [
    { label: 'Review board', link: BASE, value: 'board', count: this.rows().length ? this.waiting().length : null },
    ...(this.canCapture() ? [{ label: 'Capture', link: BASE + '/capture' }] : []),
    ...(this.canSummary() ? [{ label: 'Summary', link: BASE + '/summary' }] : []),
  ]);
  protected readonly statusChips = computed<BoardTab[]>(() => [
    { label: 'All reports', value: 'all', count: this.rows().length },
    ...STATUSES.map((s) => ({ label: DAMAGE_STATUS[s].label, value: s, count: this.rows().filter((r) => r.status === s).length })),
  ]);
  private sum(rows: DamageAssessment[], key: 'families' | 'houses_total') {
    const known = rows.map((r) => r.data[key]).filter((v): v is number => typeof v === 'number');
    return known.length ? String(known.reduce((a, b) => a + b, 0)) : '–';
  }
  /** No figures until there is an event to count for: three dashes say nothing. */
  protected readonly figures = computed<BannerFigure[]>(() => {
    if (!this.events().length) return [];
    const rows = this.rows(),
      valid = rows.filter((r) => r.status === 'validated'),
      pre = rows.filter((r) => r.status !== 'validated');
    return [
      { value: this.sum(valid, 'families'), label: 'families, validated' },
      { value: this.sum(pre, 'families'), label: 'families, preliminary' },
      { value: this.sum(rows, 'houses_total'), label: 'houses totally damaged' },
    ];
  });
  protected readonly desc = 'Barangay damage and needs reports.';

  constructor() {
    inject(DestroyRef).onDestroy(() => this.epoch++);
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
    // The panel starts on the largest report waiting for review, else the first barangay with a report.
    effect(() => {
      const tiles = this.tiles(),
        waiting = this.waiting();
      untracked(() => {
        if (tiles.some((t) => t.id === this.pickedId())) return;
        this.pickedId.set(waiting[0]?.barangay_id ?? tiles.find((t) => t.row)?.id ?? tiles[0]?.id ?? '');
      });
    });
  }

  async load() {
    const epoch = ++this.epoch;
    this.context.set(null);
    this.events.set([]);
    this.rows.set([]);
    this.error.set('');
    if (!this.canView()) return;
    this.busy.set(true);
    try {
      const [context, events] = await Promise.all([this.api.context(), this.api.events()]);
      if (epoch !== this.epoch) return;
      this.context.set(context);
      this.events.set(events.items);
      this.eventId.set(events.items[0]?.id ?? '');
      if (this.eventId()) await this.loadRows(epoch);
    } catch (e) {
      if (epoch === this.epoch) this.error.set(damageError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  private async loadRows(epoch: number) {
    const event = this.eventId(),
      out: DamageAssessment[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 4; i++) {
      const page = await this.api.list(event, cursor);
      if (epoch !== this.epoch || event !== this.eventId()) return;
      out.push(...page.items);
      if (!page.next_cursor) break;
      cursor = page.next_cursor;
    }
    this.rows.set(out);
  }

  protected async pickEvent(id: string) {
    this.eventId.set(id);
    this.rows.set([]);
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      await this.loadRows(epoch);
    } catch (e) {
      if (epoch === this.epoch) this.error.set(damageError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  protected matches(t: Tile) {
    const s = this.status();
    return s === 'all' ? true : t.row?.status === s;
  }
  protected shade(t: Tile) {
    if (!t.row) return 's0';
    const f = t.row.data.families;
    if (f === null || f <= 0) return 'sx';
    return f < 20 ? 's1' : f < 50 ? 's2' : f < 80 ? 's3' : 's4';
  }
  protected houses(r: DamageAssessment) {
    const total = r.data.houses_total ?? 0,
      partial = r.data.houses_partial ?? 0;
    return total + partial > 0 ? { total, partial } : null;
  }
  protected label(s: DamageAssessment['status']) {
    return DAMAGE_STATUS[s]?.label ?? s;
  }
  protected tone(s: DamageAssessment['status']) {
    return 'tone-' + (DAMAGE_STATUS[s]?.tone ?? 'slate');
  }
}
