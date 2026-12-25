import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../core/ui';

/** The five pages a relief request goes through, in order. */
export type ReliefStep = 'request' | 'program' | 'coverage' | 'decision' | 'handout';
const STEPS: readonly { key: ReliefStep; label: string; path: string | null }[] = [
  { key: 'request', label: 'Request', path: null },
  { key: 'program', label: 'What to give', path: 'assessment' },
  { key: 'coverage', label: 'Past relief', path: 'coverage' },
  { key: 'decision', label: 'Approve or decline', path: 'decision' },
  { key: 'handout', label: 'Hand out', path: 'physical' },
];
/** Requests that have a saved decision: every step before the hand-out is done. */
const DECIDED = ['approved', 'reserved', 'released', 'delivery_recorded', 'in_transit', 'received', 'distributed', 'cancelled'];

/**
 * How far a request at this stage has got: the steps before `done` are finished, and the steps up to `reach` can be
 * opened. A declined request ends at the decision. With no stage known yet, every step stays open, as the links did.
 */
export function reliefProgress(stage: string | null | undefined, mapped: boolean | null = null): { done: number; reach: number } {
  if (!stage) return { done: 0, reach: STEPS.length - 1 };
  if (stage === 'requested') return { done: 0, reach: 0 };
  // Flow 3 (16 Dec 2026): Past relief and Decision are checked against the program, so they open once one is chosen.
  if (stage === 'under_review') return mapped === false ? { done: 1, reach: 1 } : { done: mapped ? 2 : 1, reach: 3 };
  if (stage === 'declined') return { done: 4, reach: 3 };
  if (DECIDED.includes(stage)) return { done: stage === 'received' || stage === 'distributed' ? 5 : 4, reach: 4 };
  return { done: 0, reach: STEPS.length - 1 };
}

/**
 * What the resident's app shows once each step is done, in the app's own words (Milagros-Mobile
 * `ReliefDistributionStatusCard.stageLabel`, relief plan 6.3): staff and residents read the same status.
 */
export const RELIEF_STEP_APP: Record<ReliefStep, string> = {
  request: 'Under review',
  program: 'Under review',
  coverage: 'Under review',
  decision: 'Approved',
  handout: 'Collected',
};
/**
 * The app's words for a request stage, as the app shows them (Milagros-Mobile `stageLabel` and `reliefIntakeLabel`,
 * 19 Dec 2026): Sent, Under review, Approved, Ready to collect, Being handed out, Collected. A released pack is one the
 * family fetches, so it is never "On the way" (25 Dec 2026).
 */
export function reliefAppWord(stage: string | null | undefined): string {
  switch (stage) {
    case 'requested':
      return 'Sent';
    case 'under_review':
    case 'make_up_pending':
      return 'Under review';
    case 'waiting':
      return 'Waiting';
    case 'appeal_under_review':
      return 'Under Review';
    case 'approved':
      return 'Approved';
    case 'declined':
      return 'Not approved';
    case 'reserved':
      return 'Ready to collect';
    case 'released':
    case 'in_transit':
      return 'Being handed out';
    case 'delivery_recorded':
      return 'Delivery update';
    case 'received':
    case 'distributed':
      return 'Collected';
    case 'cancelled':
      return 'Cancelled';
    default:
      return '';
  }
}
/** Where the work on a request is now: the step to do next, or null when nothing is left or it is not known. */
export function reliefNow(stage: string | null | undefined, mapped: boolean | null = null): ReliefStep | null {
  switch (stage) {
    case 'requested':
      return 'request';
    case 'under_review':
      return mapped === false ? 'program' : null;
    case 'approved':
    case 'reserved':
    case 'released':
    case 'in_transit':
    case 'delivery_recorded':
      return 'handout';
    default:
      return null;
  }
}
/** One plain line for the page being looked at: what to do here, and what the resident's app shows. */
export function reliefGuide(current: ReliefStep, stage: string | null | undefined, mapped: boolean | null = null): string {
  if (!stage) return '';
  const decided = DECIDED.includes(stage) || stage === 'declined';
  if (stage === 'declined') return "This request was not approved. The resident's app shows Not approved.";
  if (stage === 'cancelled') return "This approved relief was cancelled. The resident's app shows Cancelled.";
  switch (current) {
    case 'request':
      if (stage === 'requested')
        return "Read what the family asked for, then start the review. The resident's app then shows Under review.";
      if (stage === 'under_review')
        return mapped
          ? 'The review has started and what to give is chosen. Next: step 3, Past relief.'
          : 'The review has started. The app shows Under review. Next: step 2, choose what to give.';
      return 'This request is past the review. Next: step 5, Hand out.';
    case 'program':
      if (decided) return 'What to give was chosen and the request is decided. Next: step 5, Hand out.';
      return mapped
        ? 'What to give is chosen. Next: step 3, check past relief.'
        : 'Choose the item and how many for what the family wrote, then save. The app still shows Under review.';
    case 'coverage':
      if (decided) return 'Past relief was checked before the decision.';
      if (mapped === false) return 'This step opens once what to give is chosen. Go to step 2, What to give.';
      return 'Check what the family already got in this relief operation, so no family gets more than its share. Then go to step 4, Decision.';
    case 'decision':
      if (decided) return "Decided. The resident's app shows Approved. Next: step 5, Hand out.";
      if (mapped === false) return 'This step opens once what to give is chosen. Go to step 2, What to give.';
      return "Approve or decline the request. Approving makes the resident's app show Approved.";
    case 'handout':
      if (stage === 'received' || stage === 'distributed')
        return "Done. The family received the relief and the resident's app shows Collected.";
      return 'On hand-out day: hold the stock, release it, then record what the family got. The app then shows Collected.';
  }
}

/**
 * The colour of a request's status pill, the same on every relief tab (22 Dec 2026): To review blue, Waiting gold,
 * Approved pale green, Ready to hand out solid green, Handed out green, Declined and Cancelled rose, not sent grey.
 */
export function reliefStageTone(stage: string | null | undefined): string {
  switch (stage) {
    case 'approved':
      return 'tone-brand-soft';
    case 'reserved':
    case 'released':
    case 'in_transit':
    case 'delivery_recorded':
      return 'tone-brand';
    case 'received':
    case 'distributed':
      return 'tone-green';
    case 'waiting':
      return 'tone-gold';
    case 'declined':
    case 'cancelled':
      return 'tone-rose';
    case 'draft':
    case 'submitted':
    case null:
    case undefined:
      return 'tone-slate';
    default:
      return 'tone-blue';
  }
}

/**
 * Flow 3 (14 Dec 2026): one stepper across the pages of a relief request (Request, Program, Past relief, Decision,
 * Hand out) in place of the row of links above the page title. The page's own buttons (Reload, and on the hand-out the
 * QR lookup and Stock records) sit at the right of the same row; the page's title follows, with no line under it
 * (owner, 14–15 Dec 2026). A step that is done shows a tick; a step the request
 * has not reached is plain text, so it never leads to a page that cannot be used yet.
 */
@Component({
  selector: 'app-relief-steps',
  imports: [RouterLink, Icon],
  template: `<div class="row"><nav aria-label="Steps for this relief request"><ol>
    @for (s of steps(); track s.key; let i = $index) {
      <li [class.on]="s.key === current()" [class.done]="s.done" [class.now]="s.now">
        @if (s.key === current()) {
          <span class="step" aria-current="step"><span class="n">@if (s.done) {<app-icon name="tick" [size]="14" />} @else { {{ i + 1 }} }</span><span class="txt"><span class="lbl">{{ s.label }}@if (s.now) {<span class="nowtag">Now</span>}</span><span class="app">app: {{ s.app }}</span></span></span>
        } @else if (s.open) {
          <a class="step" [routerLink]="s.link"><span class="n">@if (s.done) {<app-icon name="tick" [size]="14" />} @else { {{ i + 1 }} }</span><span class="txt"><span class="lbl">{{ s.label }}@if (s.now) {<span class="nowtag">Now</span>}</span><span class="app">app: {{ s.app }}</span></span>@if (s.done) {<span class="sr-only"> (done)</span>}</a>
        } @else {
          <span class="step later"><span class="n">{{ i + 1 }}</span><span class="txt"><span class="lbl">{{ s.label }}</span><span class="app">app: {{ s.app }}</span></span><span class="sr-only"> (not yet: {{ s.wait }})</span></span>
        }
      </li>
    }
  </ol></nav><div class="end"><ng-content /></div></div>@if (guide()) {<p class="guide" role="note">{{ guide() }}@if (appNow()) { <span class="appnow">Resident's app now: <b>{{ appNow() }}</b></span>}</p>}`,
  styles: `
    :host { display: block; }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); }
    .end { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin-inline-start: auto; }
    .end:empty { display: none; }
    ol { list-style: none; margin: 0; padding: var(--s-1); display: flex; flex-wrap: wrap; gap: var(--s-1); border-radius: var(--r-pill); background: var(--white); border: 1px solid var(--line); width: fit-content; max-width: 100%; }
    .step { display: inline-flex; align-items: center; gap: var(--s-2); min-height: var(--ctl); padding: 0 var(--s-3) 0 var(--s-1); border-radius: var(--r-pill); font-size: var(--fs-sm); color: var(--ink); text-decoration: none; }
    a.step:hover { background: var(--brand-wash); }
    .n { display: inline-flex; align-items: center; justify-content: center; width: var(--s-6); height: var(--s-6); border-radius: 50%; background: var(--slate-50); color: var(--muted); font-size: var(--fs-xs); font-weight: 500; }
    .done .n { background: var(--brand-50); color: var(--brand-700); }
    .on .step { background: var(--brand); color: var(--white); font-weight: 500; }
    .on .n { background: var(--white); color: var(--brand-700); }
    .later { color: var(--muted); }
    .txt { display: inline-grid; line-height: 1.15; text-align: start; }
    .lbl { display: inline-flex; align-items: center; gap: var(--s-1); }
    .app { font-size: var(--fs-xs); color: var(--muted); }
    .on .app { color: var(--white); }
    .nowtag { display: inline-flex; align-items: center; padding: 0 var(--s-1); border-radius: var(--r-pill); background: var(--gold-50); color: var(--ink); font-size: var(--fs-xs); font-weight: 500; }
    .on .nowtag { background: var(--white); color: var(--brand-700); }
    .guide { margin: var(--s-2) 0 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); border: 1px solid var(--brand-100); color: var(--ink); font-size: var(--fs-md); display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-3); align-items: baseline; }
    .appnow { color: var(--muted); }
    .appnow b { color: var(--ink); font-weight: 500; }
  `,
})
export class ReliefSteps {
  readonly id = input.required<string>();
  readonly current = input.required<ReliefStep>();
  readonly stage = input<string | null | undefined>(null);
  /** Whether a program is chosen (step 2): true, false, or null when this page does not know. */
  readonly mapped = input<boolean | null>(null);
  protected readonly steps = computed(() => {
    const p = reliefProgress(this.stage(), this.mapped()),
      at = STEPS.findIndex((s) => s.key === this.current()),
      now = reliefNow(this.stage(), this.mapped());
    return STEPS.map((s, i) => ({
      ...s,
      done: i < p.done,
      open: i <= Math.max(p.reach, at),
      now: s.key === now,
      app: RELIEF_STEP_APP[s.key],
      wait: i <= 1 ? 'start the review first' : i <= 3 ? 'choose what to give first' : 'approve the request first',
      link: ['/sakuna/relief-and-logistics/needs', this.id(), ...(s.path ? [s.path] : [])],
    }));
  });
  protected readonly guide = computed(() => reliefGuide(this.current(), this.stage(), this.mapped()));
  protected readonly appNow = computed(() => reliefAppWord(this.stage()));
}
