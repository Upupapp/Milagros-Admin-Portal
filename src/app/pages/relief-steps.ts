import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../core/ui';

/** The five pages a relief request goes through, in order. */
export type ReliefStep = 'request' | 'program' | 'coverage' | 'decision' | 'handout';
const STEPS: readonly { key: ReliefStep; label: string; path: string | null }[] = [
  { key: 'request', label: 'Request', path: null },
  { key: 'program', label: 'Program', path: 'assessment' },
  { key: 'coverage', label: 'Past relief', path: 'coverage' },
  { key: 'decision', label: 'Decision', path: 'decision' },
  { key: 'handout', label: 'Hand-out', path: 'physical' },
];
/** Requests that have a saved decision: every step before the hand-out is done. */
const DECIDED = ['approved', 'reserved', 'released', 'delivery_recorded', 'in_transit', 'received', 'distributed', 'cancelled'];

/**
 * How far a request at this stage has got: the steps before `done` are finished, and the steps up to `reach` can be
 * opened. A declined request ends at the decision. With no stage known yet, every step stays open, as the links did.
 */
export function reliefProgress(stage: string | null | undefined): { done: number; reach: number } {
  if (!stage) return { done: 0, reach: STEPS.length - 1 };
  if (stage === 'requested') return { done: 0, reach: 0 };
  if (stage === 'under_review') return { done: 1, reach: 3 };
  if (stage === 'declined') return { done: 4, reach: 3 };
  if (DECIDED.includes(stage)) return { done: stage === 'received' || stage === 'distributed' ? 5 : 4, reach: 4 };
  return { done: 0, reach: STEPS.length - 1 };
}

/** The colour of a request's status pill: waiting gold, in progress blue, done green, stopped rose, not sent grey. */
export function reliefStageTone(stage: string | null | undefined): string {
  switch (stage) {
    case 'requested':
      return 'tone-gold';
    case 'approved':
    case 'received':
    case 'distributed':
      return 'tone-green';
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
 * Hand-out) in place of the row of links above the page title. The page's own buttons (Reload, and on the hand-out the
 * QR lookup and Stock records) sit at the right of the same row; the page's title follows, with no line under it
 * (owner, 14–15 Dec 2026). A step that is done shows a tick; a step the request
 * has not reached is plain text, so it never leads to a page that cannot be used yet.
 */
@Component({
  selector: 'app-relief-steps',
  imports: [RouterLink, Icon],
  template: `<div class="row"><nav aria-label="Steps for this relief request"><ol>
    @for (s of steps(); track s.key; let i = $index) {
      <li [class.on]="s.key === current()" [class.done]="s.done">
        @if (s.key === current()) {
          <span class="step" aria-current="step"><span class="n">@if (s.done) {<app-icon name="tick" [size]="14" />} @else { {{ i + 1 }} }</span>{{ s.label }}</span>
        } @else if (s.open) {
          <a class="step" [routerLink]="s.link"><span class="n">@if (s.done) {<app-icon name="tick" [size]="14" />} @else { {{ i + 1 }} }</span>{{ s.label }}@if (s.done) {<span class="sr-only"> (done)</span>}</a>
        } @else {
          <span class="step later"><span class="n">{{ i + 1 }}</span>{{ s.label }}</span>
        }
      </li>
    }
  </ol></nav><div class="end"><ng-content /></div></div>`,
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
  `,
})
export class ReliefSteps {
  readonly id = input.required<string>();
  readonly current = input.required<ReliefStep>();
  readonly stage = input<string | null | undefined>(null);
  protected readonly steps = computed(() => {
    const p = reliefProgress(this.stage()),
      at = STEPS.findIndex((s) => s.key === this.current());
    return STEPS.map((s, i) => ({
      ...s,
      done: i < p.done,
      open: i <= Math.max(p.reach, at),
      link: ['/sakuna/relief-and-logistics/needs', this.id(), ...(s.path ? [s.path] : [])],
    }));
  });
}
