import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  afterNextRender,
  afterRenderEffect,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { Icon } from '../core/ui';

let seq = 0;
/** The tip that was opened by a tap or click; opening another closes it. */
let pinnedTip: InfoTip | null = null;

/**
 * The "i" (round 6, owner, 9 Dec 2026): one small info icon right after the name it explains (a field label, a legend,
 * a section heading, a status or a button). It opens a small bubble with the words that used to sit on the page as a
 * sentence. It replaces the round 5 "Why?" link, so the portal has one pattern.
 *
 * - Opens on hover, on keyboard focus and on a tap or click; a second tap, Escape or a click elsewhere closes it.
 * - The "i" is a button (role) named "About <about>", and the words stay in the page for screen readers: the button and
 *   the field it belongs to (`for`, or the input of the `<label>` / the `<fieldset>` of the `<legend>` it sits in) are
 *   described by them (`aria-describedby`).
 * - Inside a `<label>` a click opens the tip and never focuses the input.
 * - The bubble is placed against the window, so a card's edge never cuts it, and it flips to the left or above when it
 *   would run past the right or bottom edge.
 */
@Component({
  selector: 'app-info',
  imports: [Icon],
  host: { '(mouseenter)': 'hovered.set(true)', '(mouseleave)': 'hovered.set(false)', '(click)': 'inside($event)' },
  // A span with the button role, not a <button>: a <button> is labelable, so inside a <label> it would become the
  // label's control and take the label (and its clicks) from the input.
  template: `<span
      class="i"
      role="button"
      tabindex="0"
      [attr.aria-label]="'About ' + about()"
      [attr.aria-describedby]="tipId"
      [attr.aria-expanded]="open()"
      (click)="toggle()"
      (keydown.enter)="key($event)"
      (keydown.space)="key($event)"
      (focus)="focused.set(true)"
      (blur)="focused.set(false)"
      ><app-icon name="info" [size]="16"
    /></span
    ><span class="tip" role="tooltip" [id]="tipId" [class.open]="open()"><ng-content /></span>`,
  styles: `
    :host { display: inline-flex; flex: none; vertical-align: middle; position: relative; font-size: var(--fs-xs); font-weight: 400; }
    .i { display: inline-grid; place-items: center; width: var(--s-6); height: var(--s-6); margin: calc(-1 * var(--s-1)) 0;
      padding: 0; border: 0; border-radius: var(--r-pill); background: transparent; color: var(--info-ink, var(--brand-700)); cursor: pointer; }
    .i:hover, .i[aria-expanded='true'] { background: color-mix(in srgb, currentColor 12%, transparent); }
    .tip { display: none; position: fixed; z-index: 60; left: 0; top: 0; width: max-content;
      max-width: min(22rem, calc(100vw - 2 * var(--s-4))); padding: var(--s-2) var(--s-3); border-radius: var(--r-md);
      border: 1px solid var(--brand-200); background: var(--white); box-shadow: var(--shadow); text-align: left;
      font-size: var(--fs-xs); font-weight: 400; color: var(--text); line-height: 1.45; white-space: normal; text-transform: none;
      letter-spacing: normal; cursor: auto; }
    .tip.open { display: block; }
    .tip ::ng-deep p { margin: 0; }
    .tip ::ng-deep p + p, .tip ::ng-deep ul { margin-top: var(--s-1); }
    .tip ::ng-deep ul { margin-bottom: 0; padding-left: var(--s-4); }
    @media print { :host { display: none; } }
  `,
})
export class InfoTip {
  /** What the tip is about: the button is named "About <about>". */
  readonly about = input.required<string>();
  /** The id of the field the tip describes, when it is not the input of the label (or the fieldset of the legend) the tip sits in. */
  readonly for = input<string>();

  readonly tipId = `info-tip-${++seq}`;
  protected readonly hovered = signal(false);
  protected readonly focused = signal(false);
  protected readonly pinned = signal(false);
  readonly open = computed(() => this.pinned() || this.hovered() || this.focused());

  private host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private described: Element | null = null;

  constructor() {
    afterNextRender(() => this.describe());
    afterRenderEffect(() => {
      if (this.open()) this.place();
    });
    const reflow = () => {
      if (this.open()) this.place();
    };
    window.addEventListener('scroll', reflow, { capture: true, passive: true });
    window.addEventListener('resize', reflow, { passive: true });
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('scroll', reflow, { capture: true });
      window.removeEventListener('resize', reflow);
      if (pinnedTip === this) pinnedTip = null;
      this.undescribe();
    });
  }

  /** A tap or click: pins the tip open, or closes it when it is pinned. */
  protected toggle() {
    if (this.pinned()) return this.close();
    if (pinnedTip && pinnedTip !== this) pinnedTip.close();
    pinnedTip = this;
    this.pinned.set(true);
  }

  /** Enter or Space on the focused "i", like a button. */
  protected key(e: Event) {
    e.preventDefault();
    e.stopPropagation();
    this.toggle();
  }

  /** Clicks inside the tip stay in it: a label around it does not focus its input, a clickable row does not open. */
  protected inside(e: Event) {
    e.stopPropagation();
    if (!(e.target as Element | null)?.closest?.('a')) e.preventDefault();
  }

  close() {
    this.pinned.set(false);
    this.hovered.set(false);
    this.focused.set(false);
    if (pinnedTip === this) pinnedTip = null;
  }

  @HostListener('document:keydown.escape') escape() {
    if (this.open()) this.close();
  }

  @HostListener('document:click', ['$event']) outside(e: Event) {
    if (!this.host.contains(e.target as Node)) this.close();
  }

  /** The field this tip explains, so a screen reader reads the words with it. */
  private target(): Element | null {
    const id = this.for();
    if (id) return document.getElementById(id);
    const label = this.host.closest('label');
    if (label)
      return label.htmlFor
        ? document.getElementById(label.htmlFor)
        : (Array.from(label.querySelectorAll('input, select, textarea')).find((e) => !this.host.contains(e)) ?? null);
    if (this.host.closest('legend')) return this.host.closest('fieldset');
    return null;
  }

  private describe() {
    const el = this.target();
    if (!el) return;
    const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    if (!ids.includes(this.tipId)) el.setAttribute('aria-describedby', [...ids, this.tipId].join(' '));
    this.described = el;
  }

  private undescribe() {
    const el = this.described;
    if (!el) return;
    const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((t) => t && t !== this.tipId);
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
    else el.removeAttribute('aria-describedby');
  }

  /** Under the icon, left edges lined up; to the left when it would pass the right edge, above when it would pass the bottom. */
  private place() {
    const btn = this.host.querySelector('.i');
    const tip = this.host.querySelector<HTMLElement>('.tip');
    if (!btn || !tip) return;
    const gap = 4;
    const edge = 8;
    const b = btn.getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;
    let left = b.left;
    const flipX = left + w > vw - edge;
    if (flipX) left = Math.max(edge, Math.min(b.right, vw - edge) - w);
    let top = b.bottom + gap;
    const flipY = top + h > vh - edge && b.top - gap - h >= edge;
    if (flipY) top = b.top - gap - h;
    // A card that keeps a transform (the `rise` entry animation does) becomes the bubble's frame instead of the window,
    // so measure where 0,0 lands and place against that.
    tip.style.left = '0px';
    tip.style.top = '0px';
    const origin = tip.getBoundingClientRect();
    tip.style.left = `${Math.round(left - origin.left)}px`;
    tip.style.top = `${Math.round(top - origin.top)}px`;
    tip.classList.toggle('flip-x', flipX);
    tip.classList.toggle('flip-y', flipY);
  }
}
