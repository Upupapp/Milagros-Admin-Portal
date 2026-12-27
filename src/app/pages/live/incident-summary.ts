import { Component, computed, input } from '@angular/core';
import { INCIDENT_TYPE_LABELS, sourceReason } from '../../core/incident-register-api';
import { IncidentAnalytics, Timing, barRows, duration, usable } from '../../core/sakuna-analytics-api';
import { RegisterSource } from '../../core/incident-register-api';
import { BarList, Donut, TrendColumns } from './sakuna-charts';
import { blockState } from '../../core/sakuna-analytics-api';
import { fmtDate } from '../../core/dates';
import { PHASE_LABELS } from '../../core/status';

/** Why a block shows no figures: denied, unavailable or partial, in plain words. */
export function blockNote(b: RegisterSource<unknown> | null | undefined, what: string): string {
  if (!b || (b.data as { excluded_by_filter?: boolean } | null)?.excluded_by_filter) return '';
  if (b.status === 'denied' && b.reasons.some((r) => r !== 'NO_ACCESS'))
    return what + ' are not shown: ' + b.reasons.map(sourceReason).join('; ') + '.';
  if (b.status === 'denied') return what + ' are not in your access.';
  if (b.status === 'unavailable')
    return what + ' are not available: ' + (b.reasons.map(sourceReason).join('; ') || 'the server could not read them') + '.';
  return '';
}

/**
 * The Summary tab of Incident reports (Sakuna v2 §3): totals by stored status, type and barangay, a trend over the
 * chosen range, and response times from server-recorded history. App and staff reports (Command & response) and
 * older-app reports are added only where both are readable; a store the person cannot read is named, never counted.
 * Status words are the stored ones (Q-05): nothing is grouped into new labels.
 */
@Component({
  selector: 'app-incident-summary',
  imports: [BarList, TrendColumns, Donut],
  template: `
    @if (loading() && !data()) {
      <p class="muted" role="status">Loading the summary…</p>
    } @else if (data(); as a) {
      <p class="muted">{{ rangeText() }}@if (partialNote()) { · {{ partialNote() }} }</p>
      @for (n of notes(); track n) { <p class="note warn" role="status">{{ n }}</p> }
      <div class="grid2">
        <app-trend-columns caption="Reports received" [bucket]="trend().bucket" [points]="trend().points" [note]="allClosed()" />
        <app-donut caption="Where the reports came from" unit="reports" [rows]="sourceRows()" [note]="sourceNote()" [fallback]="sourceFallback()" />
        <app-bar-list caption="By status" unit="reports" [rows]="statusRows()" [note]="allClosed()" />
        <app-bar-list caption="By type" unit="reports" [rows]="typeRows()" [note]="allClosed()" />
        <app-bar-list caption="By barangay" unit="reports" [rows]="barangayRows()" [limit]="10" [note]="allClosed()" />
      </div>
      <section class="stack" style="gap: var(--s-2)" aria-labelledby="tm-h">
        <h3 id="tm-h" class="cap">Response times <span class="muted">· reports received in this range; median and 90th percentile</span></h3>
        @if (timingRows().length) {
          <div class="scroll-x"><table><caption class="sr-only">Response times</caption>
            <thead><tr><th>From receipt to</th><th>Median</th><th>90% within</th><th>Reports</th><th>Based on</th></tr></thead>
            <tbody>@for (t of timingRows(); track t.label) {
              <tr><td>{{ t.label }}</td>@if (t.t.n) { <td>{{ dur(t.t.median_minutes) }}</td><td>{{ dur(t.t.p90_minutes) }}</td> } @else { <td colspan="2" class="muted">No report has reached this step yet</td> }<td>{{ t.t.n }}</td><td class="muted">{{ basis(t.t.basis) }}</td></tr>
            }</tbody>
          </table></div>
        } @else {
          <p class="muted">Not available for your access.</p>
        }
      </section>
      @if (a.not_available.length) {
        <p class="muted">Not recorded, so not shown: @for (n of a.not_available; track n.metric; let last = $last) { {{ n.reason }}{{ last ? '.' : ';' }} }</p>
      }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    /* Two rows without an empty place: the trend beside where the reports came from, then the three lists. */
    .grid2 { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s-4); }
    @media (min-width: 700px) { .grid2 { grid-template-columns: repeat(6, minmax(0, 1fr)); } .grid2 > * { grid-column: span 3; } .grid2 > :last-child { grid-column: 1 / -1; } }
    @media (min-width: 1000px) { .grid2 > * { grid-column: span 2; } .grid2 > :first-child { grid-column: span 4; } .grid2 > :last-child { grid-column: span 2; } }
    .cap { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.warn { background: var(--gold-50); color: var(--gold-800); }
    /* UI review FE-14: figures only; labels keep normal hyphens. */
    td:not(:first-child) { font-variant-numeric: tabular-nums; }
  `,
})
export class IncidentSummary {
  readonly data = input<IncidentAnalytics | null>(null);
  readonly loading = input(false);
  readonly dur = duration;

  private readonly cmd = computed(() => usable(this.data()?.command));
  private readonly leg = computed(() => usable(this.data()?.legacy));
  readonly rangeText = computed(() => {
    const r = this.data()?.range;
    return r ? fmtDate(r.from) + ' to ' + fmtDate(r.to) + ' (Manila), by the time the server received each report' : '';
  });
  readonly notes = computed(() => {
    const a = this.data();
    return a
      ? [blockNote(a.command, 'App and staff reports (Command & response)'), blockNote(a.legacy, 'Older-app reports')].filter(Boolean)
      : [];
  });
  readonly partialNote = computed(() => {
    const a = this.data();
    return a && [a.command, a.legacy].some((b) => b.status === 'partial')
      ? 'some records couldn’t be read, so the real numbers may be higher'
      : '';
  });
  readonly allClosed = computed(() => (!this.cmd() && !this.leg() ? 'Nothing here is in your access.' : ''));

  private readonly decided = computed(() => {
    const d = this.cmd()?.received_decided;
    return d ? d.duplicate + d.not_actionable : 0;
  });
  readonly statusRows = computed(() =>
    [
      ...barRows(this.cmd()?.by_phase, (k) => PHASE_LABELS[k] ?? k),
      ...barRows({ reviewed: this.decided() }, () => 'Reviewed, ready to close'),
      ...barRows(this.leg()?.by_status, (k) => k + ' (older app)').map((r) => ({ ...r, key: 'legacy:' + r.key })),
    ].sort((a, b) => b.value - a.value),
  );
  /**
   * The source split (Kim's donut): resident app, staff, and older-app reports (unadopted plus adopted). Drawn only when
   * both stores were fully read; a store ruled out by the person's own filter counts as an empty part, not a missing one.
   */
  readonly sourceNote = computed(() => {
    const a = this.data();
    if (!a) return '';
    const off = [blockState(a.command), blockState(a.legacy)];
    return off.some((s) => s === 'closed' || s === 'unavailable')
      ? 'Not drawn: part of the whole is not in your access or not available, so the split would hide it. See the figures above.'
      : '';
  });
  readonly sourceRows = computed(() => {
    const c = this.cmd(),
      l = this.leg();
    return [
      { key: 'resident_app', label: 'Resident (app)', value: c?.by_source['resident_app'] ?? 0 },
      { key: 'staff_intake', label: 'Staff', value: c?.by_source['staff_intake'] ?? 0 },
      { key: 'older_app', label: 'Older app (incl. adopted)', value: (l?.total ?? 0) + (c?.by_source['legacy_adopted'] ?? 0) },
    ];
  });
  readonly sourceFallback = computed(
    () =>
      this.sourceRows()
        .map((r) => r.label + ' ' + r.value)
        .join(' · ') + '. Too few kinds of report to draw a split.',
  );
  readonly typeRows = computed(() => barRows(sum(this.cmd()?.by_type, this.leg()?.by_type), (k) => INCIDENT_TYPE_LABELS[k] ?? k));
  readonly barangayRows = computed(() => {
    const m: Record<string, number> = {};
    for (const b of [...(this.cmd()?.by_barangay ?? []), ...(this.leg()?.by_barangay ?? [])])
      m[b.barangay] = (m[b.barangay] ?? 0) + b.count;
    return barRows(m);
  });
  readonly trend = computed(() => {
    const c = this.cmd()?.trend,
      l = this.leg()?.trend;
    const bucket = c?.bucket ?? l?.bucket ?? 'day';
    const m = new Map<string, number>();
    for (const p of [...(c?.points ?? []), ...(l?.bucket === bucket ? (l.points ?? []) : [])])
      m.set(p.start, (m.get(p.start) ?? 0) + p.count);
    return { bucket, points: [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([start, count]) => ({ start, count })) };
  });
  readonly timingRows = computed(() => {
    const labels: [string, string, Record<string, Timing | number> | undefined][] = [
      ['to_first_validation', 'Validation (app and staff)', this.cmd()?.timings],
      ['to_first_dispatch', 'First dispatch', this.cmd()?.timings],
      ['to_closure_approved', 'Closure approved', this.cmd()?.timings],
      ['to_reported_arrival', 'Arrival on scene (as staff reported it)', this.cmd()?.timings],
      ['to_acknowledge', 'Acknowledged (older app)', this.leg()?.timings],
      ['to_close', 'Closed (older app)', this.leg()?.timings],
    ];
    return labels.flatMap(([k, label, t]) => {
      const v = t?.[k];
      return v && typeof v === 'object' ? [{ label, t: v }] : [];
    });
  });
  basis(b: string) {
    return b === 'staff_reported_occurred_at' ? 'time staff entered' : 'server clock';
  }
}

function sum(...maps: (Record<string, number> | undefined)[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of maps) for (const [k, v] of Object.entries(m ?? {})) out[k] = (out[k] ?? 0) + v;
  return out;
}
