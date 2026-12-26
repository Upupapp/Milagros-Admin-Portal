import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { AccessService } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { AdvisoryAnalytics, SakunaAnalyticsApi, barRows, last90, usable } from '../../core/sakuna-analytics-api';
import { blockNote } from './incident-summary';
import { BarList, Donut, TrendColumns } from './sakuna-charts';
import { ExportButtons } from './export-buttons';
import { can } from '../../core/access';
import { fmtDate } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';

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
            <app-bar-list caption="By state" unit="advisories created in range" [rows]="stateRows()" [note]="noneNote()" />
            <app-donut caption="By level" unit="advisories" [rows]="levelSplit()" [note]="levelNote()" [fallback]="levelFallback()" />
            <app-bar-list caption="By audience" unit="advisories" [rows]="audienceRows()" [note]="managedNote()" />
            <app-trend-columns caption="Advisories published" [bucket]="trend().bucket" [points]="trend().points" [note]="noneNote()" />
          </div>
          <p class="muted">{{ rangeText() }}</p>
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
    .pick input { min-height: var(--ctl-sm); padding: 0 var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-sm); }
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
  readonly defaults = last90(inject(ServerClock).near());
  readonly from = signal(this.defaults.from);
  readonly to = signal(this.defaults.to);
  readonly data = signal<AdvisoryAnalytics | null>(null);
  readonly canExport = computed(() => can(this.access.current(), 'sakuna', 'Advisories & alerts', 'Export reports'));
  readonly loading = signal(false);
  readonly error = signal('');
  private readonly m = computed(() => usable(this.data()?.managed));
  private readonly l = computed(() => usable(this.data()?.legacy));

  /**
   * QA-04 M3: the figures count the advisories this page and the board list (GET /staff/alert-advisories), so the
   * summary and the lists agree. Advisories sent the older way are not in those lists; they are not counted here and
   * one line says how many are in effect.
   */
  readonly figures = computed<string[][]>(() => {
    const m = this.m();
    const n = (v?: number | null) => (m ? String(v ?? 0) : '—');
    const mine = m ? '' : ': not in your access';
    return [
      ['Created in range' + mine, n(m?.created_in_range)],
      ['Published' + mine, n(m?.by_state['Published'])],
      ['In effect now' + mine, n(m?.in_effect_now)],
      ['Draft' + mine, n(m?.by_state['Draft'])],
    ];
  });
  readonly notes = computed(() => {
    const a = this.data(),
      l = this.l();
    if (!a) return [];
    const older =
      l && l.in_effect_now > 0
        ? [
            (l.in_effect_now === 1 ? '1 advisory sent the older way is' : l.in_effect_now + ' advisories sent the older way are') +
              ' in effect and not listed here.',
          ]
        : [];
    return [blockNote(a.managed, 'Advisories'), ...older].filter(Boolean);
  });
  readonly noneNote = computed(() => (this.m() ? '' : 'Not in your access.'));
  readonly managedNote = computed(() => (this.m() ? '' : 'Not in your access.'));
  readonly stateRows = computed(() => barRows(this.m()?.by_state, STATE).sort((a, b) => b.value - a.value));
  readonly levelRows = computed(() => barRows(this.m()?.by_level, (k) => LEVEL[k] ?? k));
  readonly levelNote = computed(() => (this.m() ? '' : 'Not in your access.'));
  /**
   * Levels in a fixed order, each with a fixed token colour that does not suggest the wrong severity: Info the blue,
   * Warning the gold, Danger the darkest neutral (the strongest contrast). The level names carry the meaning.
   */
  readonly levelSplit = computed(() => {
    const by = Object.fromEntries(this.levelRows().map((r) => [r.key, r.value]));
    const tone: Record<string, string> = { info: 'var(--processing)', warning: 'var(--gold-600)', danger: 'var(--slate)' };
    return ['info', 'warning', 'danger'].map((k) => ({ key: k, label: LEVEL[k], value: by[k] ?? 0, tone: tone[k] }));
  });
  readonly levelFallback = computed(
    () =>
      (this.levelRows()
        .map((r) => r.label + ' ' + r.value)
        .join(' · ') || 'No advisories created in this range') + '.',
  );
  readonly audienceRows = computed(() => barRows(this.m()?.by_audience, (k) => AUDIENCE[k] ?? k));
  readonly trend = computed(() => {
    const a = this.m()?.published_trend;
    return { bucket: a?.bucket ?? 'day', points: a?.points ?? [] };
  });
  readonly rangeText = computed(() => {
    const r = this.data()?.range;
    return r
      ? fmtDate(r.from) + ' to ' + fmtDate(r.to) + ' (Manila): created in range by creation date, published by publication date'
      : '';
  });

  private epoch = 0;
  private abort: AbortController | null = null;
  constructor() {
    effect(() => {
      this.access.current();
      this.from();
      this.to();
      untracked(() => void this.load());
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.abort?.abort();
    });
  }
  async load() {
    this.epoch++;
    this.abort?.abort();
    const epoch = this.epoch,
      owner = this.access.current();
    const abort = (this.abort = new AbortController());
    const current = () => epoch === this.epoch && owner === this.access.current();
    this.error.set('');
    this.loading.set(true);
    try {
      const a = await this.api.advisories({ from: this.from(), to: this.to() }, abort.signal);
      if (current()) this.data.set(a);
    } catch (e) {
      if (!current() || abort.signal.aborted) return;
      this.data.set(null);
      this.error.set(
        e instanceof ApiError && e.status === 403
          ? 'Your access does not include these figures.'
          : 'The summary could not be loaded. ' + describeError(e),
      );
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }
}
