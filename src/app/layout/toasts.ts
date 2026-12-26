import { Component, ElementRef, OnDestroy, computed, effect, inject, signal, untracked } from '@angular/core';
import { Toast, Toasts } from '../core/toast';
import { Icon } from '../core/ui';

/** Where something stands on the screen. */
type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
/** Free space under the stack once it stands above a button. */
const GAP = 8;
/** How often it looks for buttons under it while a message stands: the next one may appear, or a panel with Save may open. */
const LOOK_MS = 400;

/**
 * How far up the stack goes so that it covers no button (practice run, 26 Dec 2026: "Saved." lay over the button that comes
 * next). 0 is its usual place, also when the lower half of the screen has no room for it.
 */
export function wayUp(stack: Box, buttons: readonly Box[], screen: number): number {
  for (let up = 0; stack.top - up >= screen / 2;) {
    const under = buttons.filter(
      (b) => b.left < stack.right && b.right > stack.left && b.top < stack.bottom - up && b.bottom > stack.top - up,
    );
    if (!under.length) return up;
    up = stack.bottom + GAP - Math.min(...under.map((b) => b.top));
  }
  return 0;
}

/**
 * The toast stack (owner, 26 Nov 2026), mounted once in the shell: lower right, newest at the bottom; on a phone, along
 * the bottom inside the gutter. Two live regions that are always on the page, so a screen reader hears each new toast:
 * `role="status"` (polite) for done and info, `role="alert"` for errors, which sit below them. Nothing here takes focus.
 * While somebody moves the pointer on a toast, or the keyboard is on it, none counts down. With reduced motion, they appear
 * without sliding.
 * A button that stands in that corner, such as Save in a bar at the bottom, stays free: the stack goes above it.
 */
@Component({
  selector: 'app-toasts',
  imports: [Icon],
  host: { '[class.still]': 'still', '[style.--up]': "up() ? up() + 'px' : null" },
  template: `
    <div class="stack" role="status" aria-live="polite">
      @for (t of polite(); track t.id) {
        <div class="tw" animate.leave="leaving"><div [class]="'toast ' + t.tone" (mousemove)="onIt($event)" (mouseleave)="hold('hover', false)" (focusin)="hold('focus', true)" (focusout)="hold('focus', false)">
          <span class="ic" aria-hidden="true"><app-icon [name]="icon(t)" [size]="16" /></span>
          <p>{{ t.text }}</p>
          @if (t.action; as a) { <button type="button" class="act" (click)="act(t)">{{ a.label }}</button> }
          <button type="button" class="x" aria-label="Close this message" (click)="close(t)"><app-icon name="close" [size]="16" /></button>
        </div></div>
      }
    </div>
    <div class="stack" role="alert">
      @for (t of alerts(); track t.id) {
        <div class="tw" animate.leave="leaving"><div [class]="'toast ' + t.tone" (mousemove)="onIt($event)" (mouseleave)="hold('hover', false)" (focusin)="hold('focus', true)" (focusout)="hold('focus', false)">
          <span class="ic" aria-hidden="true"><app-icon [name]="icon(t)" [size]="16" /></span>
          <p>{{ t.text }}</p>
          <button type="button" class="x" aria-label="Close this message" (click)="close(t)"><app-icon name="close" [size]="16" /></button>
        </div></div>
      }
    </div>
  `,
  styles: `
    :host {
      position: fixed;
      right: var(--s-5);
      bottom: var(--s-5);
      margin-bottom: var(--up, 0);
      transition: margin-bottom 160ms cubic-bezier(0.23, 1, 0.32, 1);
      z-index: 80;
      width: min(380px, calc(100vw - 2 * var(--s-5)));
      display: flex;
      flex-direction: column;
      pointer-events: none;
    }
    .stack { display: flex; flex-direction: column; }
    /* UI review FE-16 (3 Dec 2026): a toast leaves the way it came (fades and drops 8px), and its row closes, so the
       others glide into place instead of jumping. Angular keeps it on the page until the transition ends. */
    .tw { display: grid; grid-template-rows: 1fr; margin-top: var(--s-2); transition: grid-template-rows 200ms cubic-bezier(0.23, 1, 0.32, 1), margin-top 200ms cubic-bezier(0.23, 1, 0.32, 1), opacity 160ms cubic-bezier(0.23, 1, 0.32, 1); }
    .tw > .toast { min-height: 0; transition: transform 160ms cubic-bezier(0.23, 1, 0.32, 1); }
    .tw.leaving { grid-template-rows: 0fr; margin-top: 0; opacity: 0; overflow: hidden; pointer-events: none; }
    .tw.leaving > .toast { transform: translateY(var(--s-2)); }
    .toast {
      pointer-events: auto;
      display: flex;
      align-items: flex-start;
      gap: var(--s-2);
      padding: var(--s-2) var(--s-1) var(--s-2) var(--s-3);
      border-radius: var(--r-lg);
      border: 1px solid var(--line);
      background: var(--white);
      box-shadow: var(--shadow);
      color: var(--ink);
      animation: toast-in 0.22s cubic-bezier(0.2, 0.7, 0.2, 1);
    }
    .ic { flex: none; width: var(--s-7); height: var(--s-7); border-radius: 50%; display: flex; align-items: center; justify-content: center; }
    .success .ic { background: var(--green-50); color: var(--green); }
    .info .ic { background: var(--processing-50); color: var(--processing-700); }
    .error { border-color: var(--rose-50); }
    .error .ic { background: var(--rose-50); color: var(--rose); }
    p { flex: 1 1 auto; min-width: 0; margin: 0; padding: var(--s-1) 0; font-size: var(--fs-sm); line-height: 1.45; overflow-wrap: anywhere; }
    .act { flex: none; min-height: var(--ctl-sm); padding: 0 var(--s-2); border: 0; border-radius: var(--r-sm); background: transparent; color: var(--brand-700); font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
    .act:hover { background: var(--brand-50); }
    .x { flex: none; width: var(--ctl-sm); height: var(--ctl-sm); padding: 0; border: 0; border-radius: var(--r-pill); background: transparent; color: var(--muted); display: flex; align-items: center; justify-content: center; cursor: pointer; }
    .x:hover { background: var(--slate-50); color: var(--ink); }
    @keyframes toast-in {
      from { opacity: 0; transform: translateY(var(--s-3)); }
      to { opacity: 1; transform: none; }
    }
    :host(.still) { transition: none; }
    :host(.still) .toast { animation: none; }
    /* Reduced motion: no slide and no collapse, only the fade. */
    :host(.still) .tw { transition: opacity 160ms ease-out; }
    :host(.still) .tw.leaving > .toast { transform: none; }
    @media (prefers-reduced-motion: reduce) {
      :host { transition: none; }
      .toast { animation: none; }
      .tw { transition: opacity 160ms ease-out; }
      .tw.leaving > .toast { transform: none; }
    }
    /* Phones: along the bottom, inside the page gutter. */
    @media (max-width: 600px) {
      :host { left: var(--s-4); right: var(--s-4); bottom: var(--s-4); width: auto; }
    }
    @media print {
      :host { display: none; }
    }
  `,
})
export class ToastHost implements OnDestroy {
  protected readonly toasts = inject(Toasts);
  protected readonly polite = computed(() => this.toasts.list().filter((t) => t.tone !== 'error'));
  protected readonly alerts = computed(() => this.toasts.list().filter((t) => t.tone === 'error'));
  /** Reduced motion, as the browser reports it (the media query in the styles says the same). */
  protected readonly still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** How far the stack stands above its usual place now. */
  protected readonly up = signal(0);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private look: ReturnType<typeof setTimeout> | undefined;
  private empty = true;

  constructor() {
    effect(() => {
      const some = this.toasts.list().length > 0;
      untracked(() => {
        clearTimeout(this.look);
        // The last one fades where it stands. The next one starts from the usual place.
        if (some && this.empty) this.up.set(0);
        this.empty = !some;
        if (some) this.watch(0);
      });
    });
  }
  private watch(ms: number) {
    this.look = setTimeout(() => {
      this.makeWay();
      this.watch(LOOK_MS);
    }, ms);
  }

  /** Above the buttons in its corner. Never while somebody is on it, and not down again before the last one is gone. */
  private makeWay() {
    if (this.toasts.held || typeof document.elementsFromPoint !== 'function') return;
    const screen = document.documentElement.clientHeight,
      { left, right, height } = this.el.getBoundingClientRect(),
      bottom = screen - (parseFloat(getComputedStyle(this.el).bottom) || 0);
    if (!height) return;
    const buttons = [...document.querySelectorAll<HTMLElement>('.btn')]
      .map((b) => ({ b, at: b.getBoundingClientRect() }))
      .filter(({ at }) => at.width && at.right > left && at.left < right && at.bottom > screen / 2 && at.top < screen)
      .filter(({ b, at }) => this.inFront(b, at))
      .map(({ b, at }) => b.closest('.bar, .offer')?.getBoundingClientRect() ?? at);
    this.up.update((up) => Math.max(up, wayUp({ left, right, top: bottom - height, bottom }, buttons, screen)));
  }
  /** Whether the person sees it: not behind a panel or cut off. The stack itself doesn't count. */
  private inFront(b: HTMLElement, at: Box) {
    const there = document.elementsFromPoint((at.left + at.right) / 2, (at.top + at.bottom) / 2);
    const first = there.find((e) => !this.el.contains(e));
    return !!first && b.contains(first);
  }

  protected icon(t: Toast) {
    return t.tone === 'success' ? 'check' : t.tone === 'error' ? 'alert' : 'info';
  }
  protected hold(why: 'hover' | 'focus', on: boolean) {
    this.toasts.hold(why, on);
  }
  /**
   * A pointer that moves on it holds it. One that still rests where Save was gets the message under it without a move: that says
   * nothing, and the message has to make way all the same (26 Dec 2026: it lay over the buttons of the panel that opened).
   */
  protected onIt(e: MouseEvent) {
    if (e.movementX || e.movementY) this.hold('hover', true);
  }
  protected act(t: Toast) {
    this.close(t);
    t.action?.run();
  }
  /** The toast goes; its button with it, so the pointer and focus are no longer on the stack. */
  protected close(t: Toast) {
    this.toasts.dismiss(t.id);
    this.toasts.hold('focus', false);
    this.toasts.hold('hover', false);
  }

  ngOnDestroy() {
    clearTimeout(this.look);
    this.toasts.clear();
  }
}
