import { Component, input, linkedSignal, output } from '@angular/core';
import { ConfirmDialog } from './live-bits';

/** One part of what waits to be saved, for "See the list": "Offices", with a line for each change. */
export interface WaitingPart {
  title: string;
  lines: readonly string[];
}

/**
 * The bar at the bottom of the window while something isn't saved (owner's polish of Administration, 26 Dec 2026): the same
 * for a person, a role and a setting, so nobody has to look for Save or miss that something waits. It is there only while
 * `waits` has words:
 *
 * `<app-save-bar waits="2 to give, 1 to take away" [list]="parts()" [busy]="saving()" [off]="reason()" [problem]="problem()"
 *   (save)="save()" (discard)="discard()" />`, as the last thing of the page.
 *
 * What stands between its tags (a "Check now" after a lost answer) comes before its own buttons.
 */
@Component({
  selector: 'app-save-bar',
  imports: [ConfirmDialog],
  template: `
    @if (waits()) {
      <div class="bar" role="region" aria-label="Not saved yet">
        <div class="say">
          <p><b>Not saved:</b> {{ waits() }}.</p>
          @if (problem()) { <p class="bad" role="alert">{{ problem() }}</p> }
          @if (off() && !busy()) { <p class="why">{{ off() }}</p> }
        </div>
        <div class="acts">
          <ng-content />
          @if (list().length) { <button type="button" class="see" [disabled]="busy()" (click)="open.set(true)">See the list</button> }
          <button type="button" class="btn" [disabled]="busy() || stays()" (click)="discard.emit()">Discard</button>
          <button type="button" class="btn primary" [disabled]="busy() || !!off()" (click)="save.emit()">{{ busy() ? 'Saving…' : saveLabel() }}</button>
        </div>
      </div>
      @if (open()) {
        <app-confirm-dialog title="Not saved yet" [confirmLabel]="saveLabel()" cancelLabel="Close" [disabled]="busy() || !!off()" (confirm)="open.set(false); save.emit()" (cancel)="open.set(false)">
          @for (p of list(); track p.title) {
            <section>
              <h3>{{ p.title }}</h3>
              <ul>@for (l of p.lines; track $index) { <li>{{ l }}</li> }</ul>
            </section>
          }
          @if (off()) { <p class="why">{{ off() }}</p> }
        </app-confirm-dialog>
      }
    }
  `,
  styles: `
    /* The host takes no box of its own: the bar sticks to the bottom of the window for as long as the page is in it. */
    :host { display: contents; }
    .bar { position: sticky; bottom: var(--s-3); z-index: 2; display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); padding: var(--s-2) var(--s-3); border: 1px solid var(--brand-200); border-radius: var(--r-md); background: var(--white); box-shadow: 0 8px 24px rgb(15 23 42 / 0.08); font-size: var(--fs-sm); }
    .say { flex: 1 1 16rem; min-width: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    p { margin: 0; overflow-wrap: anywhere; }
    b { font-weight: 500; }
    .bad { color: var(--rose); }
    .why { color: var(--gold-800); }
    .acts { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--s-2); margin-left: auto; }
    .see { min-height: var(--ctl); padding: 0 var(--s-2); border: 0; background: none; color: var(--brand-700); font: inherit; font-weight: 500; cursor: pointer; }
    .see:hover { text-decoration: underline; }
    .see:disabled { opacity: .5; cursor: default; }
    h3 { margin: 0; font-size: var(--fs-md); font-weight: 500; }
    ul { margin: var(--s-1) 0 0; padding-left: var(--s-5); }
    li { overflow-wrap: anywhere; }
    @media print { .bar { display: none; } }
  `,
})
export class SaveBar {
  /** What waits, without a full stop: "2 to give, 1 to take away". Nothing waits: '' (and there is no bar). */
  readonly waits = input.required<string>();
  /** Every change in words, by part, behind "See the list". */
  readonly list = input<readonly WaitingPart[]>([]);
  /** It is being saved: the buttons wait. */
  readonly busy = input(false);
  /** Why it can't be saved as it is now; Save is grey then. */
  readonly off = input('');
  /** Why the last save didn't go through. */
  readonly problem = input('');
  /** Discard has to wait too: nobody knows yet whether the last save arrived. */
  readonly stays = input(false);
  readonly saveLabel = input('Save');
  readonly save = output<void>();
  readonly discard = output<void>();
  /** "See the list" is open; closed again as soon as nothing waits any more. */
  protected readonly open = linkedSignal({ source: () => !!this.waits(), computation: () => false });
}
