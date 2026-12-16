import { Component, input } from '@angular/core';
import { Icon } from '../core/ui';

/** One fact on a saved card, such as "On hand · 46 → 56 pack". */
export interface SavedFact {
  label: string;
  value: string;
  /** The fact that changed: shown in the brand colour. */
  highlight?: boolean;
}

/**
 * Owner (17 Dec 2026, "fix this ui"): what a save leaves on the page, the same on every stock screen. A green tick and
 * a plain title ("10 pack received"), what it was for, the few facts that matter in a row of boxes, the next things to
 * do as buttons (`<ng-content>`), and one short note. Used by Receive stock, Correct a count and New empty batch.
 */
@Component({
  selector: 'app-saved-card',
  imports: [Icon],
  template: `
    <section class="saved" role="status" aria-live="polite">
      <div class="shead">
        <span class="ok" aria-hidden="true"><app-icon name="tick" [size]="20" /></span>
        <div class="st">
          <h2>{{ title() }}</h2>
          @if (sub()) { <p>{{ sub() }}</p> }
        </div>
      </div>
      @if (facts().length) {
        <dl class="facts">
          @for (f of facts(); track f.label) {
            <div [class.hl]="f.highlight"><dt>{{ f.label }}</dt><dd>{{ f.value }}</dd></div>
          }
        </dl>
      }
      <div class="acts"><ng-content /></div>
      @if (note()) { <p class="note">{{ note() }}</p> }
    </section>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .saved { display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-4); border-radius: var(--r-xl); background: var(--white);
      border: 1px solid var(--brand-100); box-shadow: inset 0 3px 0 var(--brand), var(--shadow-sm); }
    .shead { display: flex; align-items: center; gap: var(--s-3); min-width: 0; }
    .ok { flex: none; width: var(--ctl-md); height: var(--ctl-md); border-radius: 50%; display: grid; place-items: center; background: var(--brand-50); color: var(--brand-700); }
    .st { min-width: 0; }
    .st h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; color: var(--ink); }
    .st p { margin: 0; font-size: var(--fs-sm); color: var(--muted); overflow-wrap: anywhere; }
    .facts { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); gap: var(--s-2); }
    .facts > div { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); min-width: 0; }
    .facts dt { font-size: var(--fs-xs); color: var(--muted); }
    .facts dd { margin: 0; font-size: var(--fs-md); font-weight: 500; color: var(--ink); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
    .facts > .hl { background: var(--brand-50); } .facts > .hl dd { color: var(--brand-700); }
    .acts { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .acts:empty { display: none; }
    .note { margin: 0; font-size: var(--fs-xs); color: var(--muted); }
  `,
})
export class SavedCard {
  readonly title = input.required<string>();
  readonly sub = input('');
  readonly facts = input<readonly SavedFact[]>([]);
  readonly note = input('');
}
