import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { medianDays } from '../../core/overview';
import { Icon } from '../../core/ui';
import { statusText } from '../../core/status';
import { StageRow, waitDays } from '../../core/service-analytics-api';

/**
 * The stage strip of the Dokyu and Tulong overviews (OVERVIEW-SPEC §7.3 block 1): one stored open status per stage,
 * in workflow order, with its count, the median time in that stage and the oldest request. "Largest" (most open) and
 * "Slowest" (highest median time in the stage, n ≥ 5; GF-07) are plain pills beside the stage, with the board's top accents. Every value is printed, so the strip is its own table. A vertical list
 * on a phone.
 *
 * `done` (Tulong, owner 1 Dec 2026) adds one final tile after the open stages: the closing status (Released) and how many
 * reached it in the range, in the green done tone, with a link to that list when the person can open it.
 */
export interface StageDone {
  status: string;
  count: number;
  caption: string;
  link: { label: string; path: string; query?: Record<string, string> } | null;
}
const ORDER = [
  'Submitted',
  'Pending Review',
  'Resubmitted',
  'Under Verification',
  'Waiting Requirements',
  'Under Review',
  'Approved',
  'Mark to Release',
];
const MIN_N = 5;

@Component({
  selector: 'app-stage-strip',
  imports: [RouterLink, Icon],
  template: `
    <ol class="strip" [class.six]="rows().length + (done() ? 1 : 0) === 6" [attr.aria-label]="label()">
      @for (s of rows(); track s.status; let i = $index) {
        <li [class.big]="s.status === largest()" [class.slow]="s.status === slowest() && s.status !== largest()">
          <span class="st"><span class="nm">{{ i + 1 }} · {{ statusText(s.status) }}</span>@if (s.status === largest()) { <span class="pill plain tone-brand-soft">Largest</span> }@if (s.status === slowest()) { <span class="pill plain tone-gold">Slowest</span> }</span>
          @if (s.open) {
            <b class="n">{{ s.open }}</b>
            @if (median(s); as m) { <span class="md" [class.slow]="s.status === slowest()">{{ m }}</span> }
            @if (s.oldest; as o) { <span class="muted old">Oldest · {{ d(o.days_waiting, o.hours_waiting) }} · <span class="ref">{{ o.reference_no }}</span></span> }
          } @else {
            <span class="none">None waiting</span>
          }
        </li>
      }
      @if (done(); as x) {
        <li class="done">
          <span class="st"><span class="nm"><app-icon name="check" [size]="14" /> {{ statusText(x.status) }}</span></span>
          @if (x.count) { <b class="n">{{ x.count }}</b> } @else { <span class="none">None</span> }
          <span class="md">{{ x.caption }}</span>
          @if (x.link; as l) { <a class="link" [routerLink]="l.path" [queryParams]="l.query ?? {}">{{ l.label }}</a> }
        </li>
      }
    </ol>
  `,
  styles: `
    :host { display: block; container-type: inline-size; }
    .strip { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s-2); grid-template-columns: repeat(auto-fit, minmax(min(100%, 132px), 1fr)); }
    /* Look check P2 (25 Dec 2026): six steps stand in one row or in two rows of three; at 800 px "Released" stood alone in a second row. */
    @container (min-width: 26rem) and (max-width: 51.99rem) { .strip.six { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
    li { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-3); border-radius: var(--r-md); background: var(--white); border: 1px solid var(--line); border-top: 3px solid var(--line); min-width: 0; }
    li.big { border-top-color: var(--brand); } li.slow { border-top-color: var(--gold); }
    li.done { background: var(--green-50); border-top-color: var(--green); }
    li.done .nm { color: var(--green); font-weight: 500; display: inline-flex; align-items: center; gap: var(--s-1); }
    li.done .link { font-size: var(--fs-sm); margin-top: auto; }
    .n { font-size: calc(var(--fs-3xl) + var(--s-1)) !important; }
    .old { margin-top: var(--s-1); padding: var(--s-2) calc(var(--s-2) + var(--s-0)); border-radius: var(--r-sm); background: var(--brand-wash); }
    .st { font-size: var(--fs-sm); color: var(--slate); display: flex; flex-wrap: wrap; gap: var(--s-1); align-items: center; }
    .st .nm { flex: 1 1 6rem; min-width: 0; } .md { font-size: var(--fs-sm); color: var(--muted); } .md.slow { color: var(--gold-800); } .ref { white-space: nowrap; overflow-wrap: normal; word-break: keep-all; }
    .n { font-size: var(--fs-3xl); font-weight: 600; letter-spacing: -.7px; line-height: 1.1; font-variant-numeric: tabular-nums; }
    .none { font-size: var(--fs-sm); color: var(--muted); }
    .muted { overflow-wrap: break-word; }
    @media (max-width: 480px) { .strip { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class StageStrip {
  protected readonly statusText = statusText;
  readonly stages = input<StageRow[]>([]);
  readonly label = input('Open requests by stage');
  readonly done = input<StageDone | null>(null);
  /** The stored statuses the server lists, in workflow order; any other open status goes after them, as stored. */
  protected readonly rows = computed(() => [...this.stages()].sort((a, b) => rank(a.status) - rank(b.status)));
  protected readonly largest = computed(() => top(this.stages(), (s) => s.open));
  /** GF-07 (D-1): the slowest stage is the highest median time in the stage, only where it can be measured (n ≥ 5). */
  protected readonly slowest = computed(() =>
    top(this.stages(), (s) =>
      s.open && s.days_in_stage.n >= MIN_N && s.days_in_stage.median_days !== null ? s.days_in_stage.median_days : 0,
    ),
  );
  protected median(s: StageRow) {
    const t = s.days_in_stage;
    // UX-13: under five finished stays there is no median line at all ("too few" beside a count of 1 reads as a contradiction).
    return t.median_days === null || t.n < MIN_N ? '' : 'Usually done in ' + medianDays(t.median_days).toLowerCase();
  }
  protected d(n: number, hours?: number) {
    return waitDays(n, hours);
  }
}
const rank = (s: string) => {
  const i = ORDER.indexOf(s);
  return i < 0 ? ORDER.length : i;
};
function top(rows: StageRow[], by: (s: StageRow) => number): string {
  const best = rows.reduce<StageRow | null>((m, s) => (by(s) > (m ? by(m) : 0) ? s : m), null);
  return best ? best.status : '';
}
