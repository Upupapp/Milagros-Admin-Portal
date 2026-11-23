import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { AccessService } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { BarangayIds } from '../../core/incident-register-api';
import { CentreAnalytics, SakunaAnalyticsApi, barRows, last90, usable } from '../../core/sakuna-analytics-api';
import { manilaDate } from '../../core/residents-api';
import { readinessReasonLabel } from '../../core/centre-readiness-copy';
import { blockNote } from './incident-summary';
import { BarList, Donut, TrendColumns } from './sakuna-charts';
import { ExportButtons } from './export-buttons';
import { can } from '../../core/access';

/** Why a centre is left out of the readiness counts, from the server's reason codes. */
function excludedReason(code: string): string {
  const say: Record<string, string> = {
    READINESS_NOT_APPROVED: 'readiness not approved',
    READINESS_MEMBER_SCOPE: 'some people recorded there are outside your access',
    READINESS_SYNTHETIC_SOURCE: 'test centre',
    SYNTHETIC_SOURCE: 'test centre',
    READINESS_SOURCE_UNAVAILABLE: 'readiness source not available',
  };
  return say[code] ?? readinessReasonLabel(code);
}

const sentence = (t: string) => t.charAt(0).toUpperCase() + t.slice(1) + '.';

/** The short reason a figure has no value: not in access, not assigned, or not readable. */
function why(b: { status: string; reasons: string[] } | null | undefined, fallback = 'not in your access'): string {
  if (!b) return fallback;
  if (b.reasons.includes('EVAC_OFFICE_UNASSIGNED')) return 'no evacuation office assigned';
  if (b.reasons.includes('READINESS_CENTRE_UNASSIGNED')) return 'no readiness centre assigned';
  if (b.status === 'unavailable') return 'not available';
  return fallback;
}

/**
 * Sakuna v2 §3 on Evacuation centres: four figures and a short breakdown from `GET /staff/sakuna-analytics/evacuation-centres`.
 * Each figure comes from the block that may show it (profiles, roster, managed readiness, flows); a block the person
 * cannot read says why instead of a zero. Reported status and capacity are labelled as reported, never as admissions.
 * The older centre list (`listing`) is not shown here: re-showing that dataset is the owner's call (Q-16).
 */
@Component({
  selector: 'app-centre-summary',
  imports: [BarList, TrendColumns, ExportButtons, Donut],
  template: `
    <section class="card stack" style="gap: var(--s-3)" aria-labelledby="cs-h" [attr.aria-busy]="loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <h2 id="cs-h">Summary</h2>
        <div class="wrap" style="gap: var(--s-2); align-items: center">
          <label class="pick">Arrivals from<input type="date" [value]="from()" [max]="to()" (change)="from.set($any($event.target).value || defaults.from)" /></label>
          <label class="pick">to<input type="date" [value]="to()" [min]="from()" (change)="to.set($any($event.target).value || defaults.to)" /></label>
        </div>
      </div>
      @if (error()) {
        <p class="note bad" role="alert">{{ error() }}</p>
      } @else if (loading() && !data()) {
        <p class="muted" role="status">Loading the summary…</p>
      } @else if (data()) {
        <div class="figs" role="list" aria-label="Centre figures">
          @for (f of figures(); track f[0]) {
            <div class="fig" role="listitem"><b>{{ f[1] }}</b><span class="muted">{{ f[0] }}</span></div>
          }
        </div>
        @for (n of notes(); track n) { <p class="note warn" role="status">{{ n }}</p> }
        <details>
          <summary>Show the breakdown</summary>
          <div class="grid2">
            <app-bar-list caption="People recorded present, by centre" unit="people, your evacuation offices and barangays" [rows]="presentRows()" [note]="rosterNote()" empty="No one is recorded present." />
            <div class="stack" style="gap: var(--s-2)">
              @if (capacity(); as c) {
                <figure class="stack meter" style="gap: var(--s-1); margin: 0">
                  <figcaption class="cap">Approved capacity in use</figcaption>
                  <div class="track" role="img" [attr.aria-label]="c.used + ' of ' + c.total + ' places in use'"><span [style.width.%]="c.pct"></span></div>
                  <p class="muted">{{ c.used }} of {{ c.total }} places in use ({{ c.present }} present{{ c.reserved ? ', ' + c.reserved + ' reserved' : '' }}) · {{ c.left }} left, {{ c.centres }} approved {{ c.centres === 1 ? 'centre' : 'centres' }}</p>
                </figure>
              }
              <app-bar-list caption="Capacity left, approved centres" unit="people" [rows]="residualRows()" [note]="managedNote()" empty="No centre has approved readiness." />
            </div>
            <app-donut caption="Centre profiles by reported status" unit="centres" [rows]="statusSplit()" [note]="profilesNote()" [fallback]="statusFallback()" />
            <app-trend-columns caption="People arriving" [bucket]="flowBucket()" [points]="arrivals()" [note]="flowsNote()" />
          </div>
          <p class="muted">{{ rangeText() }}@if (departed() !== null) { · {{ departed() }} people checked out or transferred out in this range }</p>
        </details>
        <div class="wrap" style="gap: var(--s-4)">
          <app-export-buttons dataset="centre-analytics" [query]="query()" label="Export this summary" />
          @if (canExport()) { <app-export-buttons dataset="evacuation-centres" [query]="query()" label="Export the centre list" /> }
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
    .cap { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    summary { cursor: pointer; font-size: var(--fs-sm); color: var(--brand-700); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.warn { background: var(--gold-50); color: var(--gold-800); } .note.bad { background: var(--rose-50); color: var(--rose); }
  `,
})
export class CentreSummary {
  private readonly api = inject(SakunaAnalyticsApi);
  private readonly ids = inject(BarangayIds);
  private readonly access = inject(AccessService);
  readonly defaults = last90();
  readonly from = signal(this.defaults.from);
  readonly to = signal(this.defaults.to);
  readonly data = signal<CentreAnalytics | null>(null);
  readonly query = signal<object>({});
  readonly canExport = computed(() => {
    const me = this.access.current();
    return can(me, 'sakuna', 'Evacuation centres', 'Export reports') || can(me, 'sakuna', 'Centre profiles', 'Export reports');
  });
  readonly loading = signal(false);
  readonly error = signal('');

  private readonly profiles = computed(() => usable(this.data()?.profiles));
  private readonly roster = computed(() => usable(this.data()?.roster));
  private readonly managed = computed(() => usable(this.data()?.managed));
  private readonly flows = computed(() => usable(this.data()?.flows));

  readonly figures = computed<string[][]>(() => {
    const p = this.profiles(),
      r = this.roster(),
      m = this.managed();
    return [
      [
        'Centre profiles' + (p ? (p.sample_origin ? ' (' + p.sample_origin + ' sample)' : '') : ': not in your access'),
        p ? String(p.total) : '—',
      ],
      ['Reported status Open' + (p ? '' : ': not in your access'), p ? String(p.by_reported_status['Open'] ?? 0) : '—'],
      // Only the roster may give this figure: another source would count a different thing under the same name (QA R1).
      ['People recorded present' + (r ? '' : ': ' + why(this.data()?.roster)), r ? String(r.present_people) : '—'],
      [
        'Capacity left, approved centres' + (m ? '' : ': ' + why(this.data()?.managed, 'needs Centre readiness')),
        m && m.capacity_residual_people !== null ? String(m.capacity_residual_people) : '—',
      ],
    ];
  });
  readonly notes = computed(() => {
    const a = this.data();
    if (!a) return [];
    const out = [
      blockNote(a.profiles, 'Centre profiles'),
      blockNote(a.roster, 'People present'),
      blockNote(a.managed, 'Readiness and capacity'),
      blockNote(a.flows, 'Arrivals and departures'),
    ].filter(Boolean);
    const left = this.managed()?.excluded ?? [];
    if (a.managed?.status === 'partial' && left.length)
      out.push(
        'Capacity counts leave out ' +
          left.length +
          (left.length === 1 ? ' assigned centre: ' : ' assigned centres: ') +
          left.map((c) => c.label + ' (' + c.reasons.map(excludedReason).join('; ') + ')').join(', ') +
          '.',
      );
    return out;
  });
  readonly profilesNote = computed(() => (this.profiles() ? '' : 'Not in your access.'));
  readonly rosterNote = computed(() => (this.roster() ? '' : sentence(why(this.data()?.roster))));
  readonly managedNote = computed(() =>
    this.managed() ? '' : sentence(why(this.data()?.managed, 'needs Centre readiness with an assigned centre')),
  );
  readonly flowsNote = computed(() => (this.flows() ? '' : sentence(why(this.data()?.flows))));
  readonly statusRows = computed(() => barRows(this.profiles()?.by_reported_status));
  readonly presentRows = computed(() =>
    (this.roster()?.by_centre ?? [])
      .map((c) => ({
        key: c.centre_id,
        label: c.name + ' · ' + c.present_families + (c.present_families === 1 ? ' family' : ' families'),
        value: c.present_people,
      }))
      .sort((a, b) => b.value - a.value),
  );
  readonly residualRows = computed(() =>
    (this.managed()?.by_centre ?? [])
      .filter((c) => c.residual !== null)
      .map((c) => ({ key: c.centre_id, label: c.name + ' · ' + c.present + ' of ' + c.capacity, value: c.residual as number }))
      .sort((a, b) => b.value - a.value),
  );
  /**
   * Approved capacity used against left: a whole with two parts, so a meter rather than a two-slice pie. Shown only when
   * every assigned centre was evaluated (not partial) and the parts add up to the whole.
   */
  readonly capacity = computed(() => {
    const a = this.data(),
      m = this.managed();
    if (
      !m ||
      a?.managed.status !== 'available' ||
      m.approved_capacity_people === null ||
      m.capacity_residual_people === null ||
      m.present_people === null
    )
      return null;
    const total = m.approved_capacity_people,
      reserved = m.reserved_people ?? 0,
      used = m.present_people + reserved;
    if (total <= 0 || used + m.capacity_residual_people !== total) return null;
    return {
      total,
      used,
      present: m.present_people,
      reserved,
      left: m.capacity_residual_people,
      centres: m.current_approved_centres,
      pct: Math.min(100, (used / total) * 100),
    };
  });
  /** Reported statuses in a fixed order (the centre form's own order), so each keeps its colour; any other stored word follows. */
  readonly statusSplit = computed(() => {
    const by = this.profiles()?.by_reported_status ?? {},
      order = ['Standby', 'Open', 'Full', 'Closed'];
    return [...order, ...Object.keys(by).filter((k) => !order.includes(k))].map((k) => ({ key: k, label: k, value: by[k] ?? 0 }));
  });
  readonly statusFallback = computed(
    () =>
      (this.statusRows()
        .map((r) => r.label + ' ' + r.value)
        .join(' · ') || 'No centre profiles') + '.',
  );
  readonly flowBucket = computed(() => this.flows()?.bucket ?? 'day');
  readonly arrivals = computed(() => (this.flows()?.points ?? []).map((p) => ({ start: p.start, count: p.arrived_people })));
  readonly departed = computed(() => {
    const f = this.flows();
    return f ? f.points.reduce((n, p) => n + p.checked_out_people + p.transfer_departed_people, 0) : null;
  });
  readonly rangeText = computed(() => {
    const r = this.data()?.range;
    return r
      ? 'Arrivals and departures ' +
          manilaDate(r.from) +
          ' to ' +
          manilaDate(r.to) +
          ' (Manila), from server-recorded history. Present counts are as of now.'
      : '';
  });

  private epoch = 0;
  private abort: AbortController | null = null;
  constructor() {
    effect(() => {
      this.access.current();
      this.access.scopeFilter();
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
      scope = this.access.scopeFilter(),
      owner = this.access.current();
    const abort = (this.abort = new AbortController());
    const current = () => epoch === this.epoch && scope === this.access.scopeFilter() && owner === this.access.current();
    this.error.set('');
    this.loading.set(true);
    try {
      const barangay_id = scope !== 'ALL' ? (await this.ids.byName()).get(scope) : undefined;
      if (scope !== 'ALL' && !barangay_id) throw new ApiError(0, 'BARANGAY_UNKNOWN', 'Barangay not found');
      const q = { from: this.from(), to: this.to(), barangay_id };
      const a = await this.api.centres(q, abort.signal);
      if (current()) {
        this.data.set(a);
        this.query.set(q);
      }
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
