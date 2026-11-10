import { Component, computed, input } from '@angular/core';
import { StageRow, days } from '../../core/service-analytics-api';

/**
 * The stage strip of the Dokyu and Tulong overviews (OVERVIEW-SPEC §7.3 block 1): one stored open status per stage,
 * in workflow order, with its count, the median time in that stage and the oldest request. "Largest" and "Longest
 * wait" are plain text tags, not status pills. Every value is printed, so the strip is its own table. A vertical list
 * on a phone.
 */
const ORDER = ['Submitted', 'Pending Review', 'Resubmitted', 'Under Verification', 'Waiting Requirements', 'Under Review', 'Approved', 'Mark to Release'];
const MIN_N = 5;

@Component({
  selector: 'app-stage-strip',
  template: `
    <ol class="strip" [attr.aria-label]="label()">
      @for (s of rows(); track s.status) {
        <li>
          <span class="st">{{ s.status }}@if (s.status === largest()) { <span class="tag">Largest</span> }@if (s.status === slowest()) { <span class="tag">Longest wait</span> }</span>
          @if (s.open) {
            <b class="n">{{ s.open }}</b>
            <span class="muted">{{ median(s) }}</span>
            @if (s.oldest; as o) { <span class="muted">Oldest · {{ d(o.days_waiting) }} · {{ o.reference_no }}</span> }
          } @else {
            <span class="none">None waiting</span>
          }
        </li>
      }
    </ol>
  `,
  styles: `
    .strip { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s-2); grid-template-columns: repeat(auto-fit, minmax(min(100%, 132px), 1fr)); }
    li { display: flex; flex-direction: column; gap: var(--s-0); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); border: 1px solid var(--line); min-width: 0; }
    .st { font-size: var(--fs-sm); color: var(--slate); display: flex; flex-wrap: wrap; gap: var(--s-1); align-items: center; }
    .tag { font-size: var(--fs-xs); color: var(--brand-700); font-weight: 500; }
    .n { font-size: var(--fs-xl); font-weight: 600; font-variant-numeric: tabular-nums; }
    .none { font-size: var(--fs-sm); color: var(--muted); }
    .muted { overflow-wrap: anywhere; }
    @media (max-width: 480px) { .strip { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class StageStrip {
  readonly stages = input<StageRow[]>([]);
  readonly label = input('Open requests by stage');
  /** The stored statuses the server lists, in workflow order; any other open status goes after them, as stored. */
  protected readonly rows = computed(() => [...this.stages()].sort((a, b) => rank(a.status) - rank(b.status)));
  protected readonly largest = computed(() => top(this.stages(), (s) => s.open));
  protected readonly slowest = computed(() => top(this.stages(), (s) => s.oldest?.days_waiting ?? 0));
  protected median(s: StageRow) {
    const t = s.days_in_stage;
    return t.median_days === null || t.n < MIN_N ? 'Too few cases to measure · n=' + t.n : 'Median ' + days(t.median_days) + ' in this stage';
  }
  protected d(n: number) { return days(n); }
}
const rank = (s: string) => { const i = ORDER.indexOf(s); return i < 0 ? ORDER.length : i; };
function top(rows: StageRow[], by: (s: StageRow) => number): string {
  const best = rows.reduce<StageRow | null>((m, s) => (by(s) > (m ? by(m) : 0) ? s : m), null);
  return best ? best.status : '';
}
