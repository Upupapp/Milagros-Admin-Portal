import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../core/ui';
import { REQUEST_STAGES, stageOf } from '../core/workflow';

/** What the resident is told after a step, said after the new status (the request page's confirmation line). */
function afterStep(to: string): string {
  if (to === 'Mark to Release') return 'A claim code was sent to the resident; they show it at pickup.';
  if (to === 'Released') return 'The resident was told it was released.';
  if (to === 'Rejected') return 'The resident was told why.';
  return 'The resident sees it in the app.';
}

/** "Approved. The resident sees it in the app.": the new status first, as the owner's design reads. */
export const stepDone = (_label: string, to: string) => to + '. ' + afterStep(to);

/**
 * FE-15: the top of a request's own page, in both builds: the link back to its list, the compact green band (service,
 * reference, resident, barangay, how and when it was filed, and the status), then one row with the progress pills and
 * the result of the last action (a polite status line).
 */
@Component({
  selector: 'app-request-head',
  imports: [RouterLink, Icon],
  host: { class: 'request-head' },
  template: `
    <a class="back" [routerLink]="back()"><app-icon name="back" [size]="16" />{{ backLabel() }}</a>
    <section class="banner band rise">
      <span class="chip"><app-icon [name]="icon()" [size]="22" /></span>
      <div class="who">
        <h1>{{ title() }}</h1>
        <p><span class="mono">{{ reference() }}</span> · {{ resident() }} · Brgy. {{ barangay() }} · filed {{ filed() }}</p>
      </div>
      <span class="pills">
        @if (switchedOff()) { <span class="pill tone-slate">Service switched off</span> }
        @if (imported()) { <span class="pill plain tone-slate">Imported</span> }
        @if (updated()) { <span class="pill tone-gold">Updated</span> }
        <span [class]="'pill state tone-' + tone()">{{ status() }}</span>
      </span>
    </section>
    <div class="row">
      @if (imported()) {
        <p class="past"><span class="pill plain tone-slate">Imported history</span> A past record brought in from a file. It was not processed in the portal, so it has no steps to follow.</p>
      } @else {
      <ol class="miles" aria-label="Progress">
        @for (m of stages; track m; let i = $index) {
          <li [class.done]="isDone(i)" [class.now]="i === stage()" [attr.aria-current]="i === stage() ? 'step' : null">
            <span class="dot">@if (isDone(i)) { <app-icon name="tick" [size]="12" /><span class="sr-only">Done: </span> } @else { {{ i + 1 }} }</span>{{ m }}
          </li>
        }
        @if (stage() < 0) { <li class="off" aria-current="step"><span class="dot">!</span>{{ status() }}</li> }
      </ol>
      }
      <p class="said" role="status">@if (notice()) { <app-icon name="tick" [size]="14" />{{ notice() }} }</p>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .band { padding: var(--s-4) var(--s-5); gap: var(--s-4); flex-wrap: wrap; }
    .band .chip { width: var(--ctl-lg); height: var(--ctl-lg); }
    .who { flex: 1 1 320px; min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    .who p { max-width: none; font-size: var(--fs-sm); overflow-wrap: anywhere; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .pills { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin-left: auto; }
    .band .pill { min-height: var(--ctl-sm); padding: 0 var(--s-3); font-size: var(--fs-sm); }
    .band .pill.state { background: var(--white); }
    .row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2) var(--s-3); }
    .miles { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .miles li { min-height: var(--ctl-sm); padding: 0 var(--s-3) 0 var(--s-1); border-radius: var(--r-pill); background: var(--white); color: var(--ink); font-size: var(--fs-sm); display: flex; align-items: center; gap: var(--s-2); }
    .dot { width: var(--s-5); height: var(--s-5); border-radius: 50%; font-size: var(--fs-xs); font-weight: 500; display: flex; align-items: center; justify-content: center; }
    .miles .done .dot, .miles .now .dot { background: var(--brand); color: var(--white); }
    .miles .now { box-shadow: inset 0 0 0 2px var(--brand); color: var(--brand-800); font-weight: 500; }
    .miles li:not(.done):not(.now):not(.off) { background: var(--brand-wash); color: var(--muted); }
    .miles li:not(.done):not(.now):not(.off) .dot { background: var(--slate-50); }
    .miles .off { box-shadow: inset 0 0 0 2px var(--gold-600); color: var(--gold-800); } .miles .off .dot { background: var(--gold-50); }
    .past { margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--slate); }
    .said { margin: 0; display: inline-flex; align-items: center; gap: var(--s-1); font-size: var(--fs-sm); color: var(--brand-800); }
    .said:not(:empty) { min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-pill); background: var(--brand-100); }
  `,
})
export class RequestHead {
  /** The list this request belongs to, and its name ("Applications", "Request queue"). */
  readonly back = input.required<string>();
  readonly backLabel = input.required<string>();
  readonly icon = input('doc');
  readonly title = input.required<string>();
  readonly reference = input.required<string>();
  readonly resident = input('');
  readonly barangay = input('');
  /** "in the mobile app on 13 Nov 2026", "at the counter". */
  readonly filed = input('');
  readonly status = input.required<string>();
  readonly tone = input('slate');
  readonly switchedOff = input(false);
  /** The status changed under the person (a write conflict reloaded the request). */
  readonly updated = input(false);
  /** Imports QA (24 Nov 2026): a past record imported from a file: an Imported chip, and no progress steps. */
  readonly imported = input(false);
  /** The result of the last action on this page; '' for none. */
  readonly notice = input('');

  protected readonly stages = REQUEST_STAGES;
  /** The stage the status belongs to (Under Review waits in verification); -1 off the path (Rejected, Cancelled). */
  protected readonly stage = computed(() => stageOf(this.status()));
  /** Earlier stages are done; the last one is done once reached. */
  protected isDone(i: number) {
    const s = this.stage();
    return s >= 0 && (i < s || (i === s && s === REQUEST_STAGES.length - 1));
  }
}
