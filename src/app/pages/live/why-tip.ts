import { Component, ElementRef, HostListener, inject, input } from '@angular/core';
import { Icon } from '../../core/ui';

/**
 * A "Why?" disclosure (round 5 boards, owner's picks, 8 Dec 2026): a short link that opens the rule or the reason in a
 * small box under it. The words stay in the page (a closed <details> keeps them for screen readers and search), so a
 * long paragraph can become one line without losing what it says. Escape or a click elsewhere closes it.
 */
@Component({
  selector: 'app-why',
  imports: [Icon],
  template: `<details class="why" [class.right]="align() === 'right'"
    ><summary [attr.aria-label]="label() || 'Why?'"><app-icon name="help" [size]="14" />{{ label() }}</summary>
    <div class="pop" role="note"><ng-content /></div
  ></details>`,
  styles: `
    :host { display: inline-flex; flex: none; position: relative; }
    .why { position: relative; margin: 0; }
    summary { display: inline-flex; align-items: center; gap: var(--s-1); list-style: none; cursor: pointer; padding: 0; border: 0;
      font-size: var(--fs-xs); font-weight: 500; color: var(--brand-700); white-space: nowrap; border-radius: var(--r-pill); }
    summary::-webkit-details-marker { display: none; }
    summary:hover { text-decoration: underline; }
    .pop { position: absolute; z-index: 20; top: calc(100% + var(--s-1)); left: 0; width: min(22rem, 80vw); padding: var(--s-2) var(--s-3);
      border-radius: var(--r-md); border: 1px solid var(--brand-200); background: var(--white); box-shadow: var(--shadow);
      font-size: var(--fs-xs); font-weight: 400; color: var(--text); line-height: 1.45; white-space: normal; }
    .right .pop { left: auto; right: 0; }
  `,
})
export class WhyTip {
  /** The link's words; empty shows the icon alone (its accessible name stays "Why?"). */
  readonly label = input('Why?');
  /** Opens the box to the left, for a Why? at the right edge of a card. */
  readonly align = input<'left' | 'right'>('left');
  private host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  @HostListener('document:keydown.escape') close() {
    this.host.querySelector('details')?.removeAttribute('open');
  }
  @HostListener('document:click', ['$event']) outside(e: Event) {
    if (!this.host.contains(e.target as Node)) this.close();
  }
}
