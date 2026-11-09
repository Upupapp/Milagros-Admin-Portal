import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { AccessService } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { AdvisoryAnalytics, SakunaAnalyticsApi, barRows, last90, usable } from '../../core/sakuna-analytics-api';
import { manilaDate } from '../../core/residents-api';
import { blockNote } from './incident-summary';
import { BarList, Donut, TrendColumns } from './sakuna-charts';
import { ExportButtons } from './export-buttons';
import { can } from '../../core/access';

const LEVEL: Record<string, string> = { info: 'Info', warning: 'Warning', danger: 'Danger' };
const AUDIENCE: Record<string, string> = { communities: 'Chosen communities', municipality_public: 'Whole municipality' };
/** Stored S04 states as the advisory page already shows them (`stageLabel`); final wording is Q-05. */
const STATE = (s: string) => (s === 'In_review' ? 'In review' : s);

/**
 * Sakuna v2 §3 on Advisories & alerts: figures and a short breakdown from `GET /staff/sakuna-analytics/advisories`.
 * Managed (S04) and older advisories are separate stores with their own access; each is named when it cannot be read.
 * No "scheduled", category or delivery figure is shown: the server does not store them.
 */
@Component({
  selector: 'app-advisory-summary',
  imports: [BarList, TrendColumns, ExportButtons, Donut],
  template: `
    <section class="card stack" style="gap: var(--s-3)" aria-labelledby="as-h" [attr.aria-busy]="loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <h2 id="as-h">Summary</h2>
        <div class="wrap" style="gap: var(--s-2); align-items: center">
          <label class="pick">From<input type="date" [value]="from()" [max]="to()" (change)="from.set($any($event.target).value || defaults.from)" /></label>
          <label class="pick">to<input type="date" [value]="to()" [min]="from()" (change)="to.set($any($event.target).value || defaults.to)" /></label>
        </div>
      </div>
      @if (error()) {
        <p class="note bad" role="alert">{{ error() }}</p>
      } @else if (loading() && !data()) {
        <p class="muted" role="status">Loading the summary…</p>
      } @else if (data()) {
        <div class="figs" role="list" aria-label="Advisory figures">
          @for (f of figures(); track f[0]) { <div class="fig" role="listitem"><b>{{ f[1] }}</b><span class="muted">{{ f[0] }}</span></div> }
        </div>
        @for (n of notes(); track n) { <p class="note warn" role="status">{{ n }}</p> }
        <details>
          <summary>Show the breakdown</summary>
          <div class="grid2">
            <app-bar-list caption="By state (as stored)" unit="advisories created in range" [rows]="stateRows()" [note]="noneNote()" />
            <app-donut caption="By level" unit="advisories" [rows]="levelSplit()" [note]="levelNote()" [fallback]="levelFallback()" />
            <app-bar-list caption="By audience (managed advisories)" unit="advisories" [rows]="audienceRows()" [note]="managedNote()" />
            <app-trend-columns caption="Advisories published" [bucket]="trend().bucket" [points]="trend().points" [note]="noneNote()" />
          </div>
          <p class="muted">{{ rangeText() }}@if (notices() !== null) { · {{ notices() }} inbox notices addressed by older advisories (addressed, not confirmed delivered) }</p>
          <p class="muted">Not recorded, so not shown: scheduled publication, advisory category, and confirmed delivery.</p>
        </details>
        <div class="wrap" style="gap: var(--s-4)">
          <app-export-buttons dataset="advisory-analytics" [query]="{ from: from(), to: to() }" label="Export this summary" />
          @if (canExport()) { <app-export-buttons dataset="advisories" [query]="{ from: from(), to: to() }" label="Export the advisory list" /> }
        </div>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .pick { display: flex; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); }
    .pick input { min-height: var(--ctl-sm); padding: 0 var(--s-2); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); color: var(--ink); font-size: var(--fs-sm); }
    .figs { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: var(--s-3); }
    .fig { display: flex; flex-direction: column; gap: var(--s-0); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); }
    .fig b { font-size: var(--fs-xl); font-weight: 600; color: var(--ink); }
    .grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: var(--s-4); padding-top: var(--s-3); }
    summary { cursor: pointer; font-size: var(--fs-sm); color: var(--brand-700); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.warn { background: var(--gold-50); color: var(--gold-800); } .note.bad { background: var(--rose-50); color: var(--rose); }
  `,
})
export class AdvisorySummary {
  private readonly api = inject(SakunaAnalyticsApi);
  private readonly access = inject(AccessService);
  readonly defaults = last90();
  readonly from = signal(this.defaults.from);
  readonly to = signal(this.defaults.to);
  readonly data = signal<AdvisoryAnalytics | null>(null);
  readonly canExport = computed(() => can(this.access.current(), 'sakuna', 'Advisories & alerts', 'Export reports'));
  readonly loading = signal(false);
  readonly error = signal('');
  private readonly m = computed(() => usable(this.data()?.managed));
  private readonly l = computed(() => usable(this.data()?.legacy));

  readonly figures = computed<string[][]>(() => {
    const m = this.m(), l = this.l();
    const add = (a?: number | null, b?: number | null) => (m || l ? String((m ? a ?? 0 : 0) + (l ? b ?? 0 : 0)) : '—');
    const mine = m && l ? '' : m || l ? ' (your access)' : ': not in your access';
    return [
      ['Created in range' + mine, add(m?.created_in_range, l?.created_in_range)],
      ['Published (as stored)' + mine, add(m?.by_state['Published'], l?.by_status['Published'])],
      ['In effect now' + mine, add(m?.in_effect_now, l?.in_effect_now)],
      ['Draft (as stored)' + mine, add(m?.by_state['Draft'], l?.by_status['Draft'])],
    ];
  });
  readonly notes = computed(() => {
    const a = this.data();
    return a ? [blockNote(a.managed, 'Managed advisories'), blockNote(a.legacy, 'Older advisories')].filter(Boolean) : [];
  });
  readonly noneNote = computed(() => (this.m() || this.l() ? '' : 'Not in your access.'));
  readonly managedNote = computed(() => (this.m() ? '' : 'Not in your access.'));
  readonly stateRows = computed(() => [
    ...barRows(this.m()?.by_state, STATE),
    ...barRows(this.l()?.by_status, (k) => k + ' (older)').map((r) => ({ ...r, key: 'legacy:' + r.key })),
  ].sort((a, b) => b.value - a.value));
  readonly levelRows = computed(() => {
    const sum: Record<string, number> = {};
    for (const src of [this.m()?.by_level, this.l()?.by_level]) for (const [k, v] of Object.entries(src ?? {})) sum[k] = (sum[k] ?? 0) + v;
    return barRows(sum, (k) => LEVEL[k] ?? k);
  });
  /** The level split is drawn only when both stores were read: a store not in access would be a hidden slice. */
  readonly levelNote = computed(() => (this.m() && this.l() ? '' : 'Not drawn: ' + (this.m() || this.l() ? 'part of the advisories is not in your access' : 'not in your access') + ', so the split would hide it.'));
  /**
   * Levels in a fixed order, each with a fixed token colour that does not suggest the wrong severity: Info the blue,
   * Warning the gold, Danger the darkest neutral (the strongest contrast). The level names carry the meaning.
   */
  readonly levelSplit = computed(() => {
    const by = Object.fromEntries(this.levelRows().map((r) => [r.key, r.value]));
    const tone: Record<string, string> = { info: 'var(--processing)', warning: 'var(--gold-600)', danger: 'var(--slate)' };
    return ['info', 'warning', 'danger'].map((k) => ({ key: k, label: LEVEL[k], value: by[k] ?? 0, tone: tone[k] }));
  });
  readonly levelFallback = computed(() => (this.levelRows().map((r) => r.label + ' ' + r.value).join(' · ') || 'No advisories created in this range') + '.');
  readonly audienceRows = computed(() => barRows(this.m()?.by_audience, (k) => AUDIENCE[k] ?? k));
  readonly trend = computed(() => {
    const a = this.m()?.published_trend, b = this.l()?.published_trend;
    const bucket = a?.bucket ?? b?.bucket ?? 'day';
    const map = new Map<string, number>();
    for (const p of [...(a?.points ?? []), ...(b?.bucket === bucket ? b.points : [])]) map.set(p.start, (map.get(p.start) ?? 0) + p.count);
    return { bucket, points: [...map.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([start, count]) => ({ start, count })) };
  });
  readonly notices = computed(() => this.l()?.notices_addressed ?? null);
  readonly rangeText = computed(() => {
    const r = this.data()?.range;
    return r ? manilaDate(r.from) + ' to ' + manilaDate(r.to) + ' (Manila): created in range by creation date, published by publication date' : '';
  });

  private epoch = 0;
  private abort: AbortController | null = null;
  constructor() {
    effect(() => {
      this.access.current(); this.from(); this.to();
      untracked(() => void this.load());
    });
    inject(DestroyRef).onDestroy(() => { this.epoch++; this.abort?.abort(); });
  }
  async load() {
    this.epoch++; this.abort?.abort();
    const epoch = this.epoch, owner = this.access.current();
    const abort = (this.abort = new AbortController());
    const current = () => epoch === this.epoch && owner === this.access.current();
    this.error.set(''); this.loading.set(true);
    try {
      const a = await this.api.advisories({ from: this.from(), to: this.to() }, abort.signal);
      if (current()) this.data.set(a);
    } catch (e) {
      if (!current() || abort.signal.aborted) return;
      this.data.set(null);
      this.error.set(e instanceof ApiError && e.status === 403 ? 'Your access does not include these figures.' : 'The summary could not be loaded. ' + describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }
}
