import { Component, OnDestroy, computed, inject } from '@angular/core';
import { Toast, Toasts } from '../core/toast';
import { Icon } from '../core/ui';

/**
 * The toast stack (owner, 26 Nov 2026), mounted once in the shell: lower right, newest at the bottom; on a phone, along
 * the bottom inside the gutter. Two live regions that are always on the page, so a screen reader hears each new toast:
 * `role="status"` (polite) for done and info, `role="alert"` for errors, which sit below them. Nothing here takes focus.
 * While the pointer or the keyboard is on a toast, none counts down. With reduced motion, they appear without sliding.
 */
@Component({
  selector: 'app-toasts',
  imports: [Icon],
  host: { '[class.still]': 'still' },
  template: `
    <div class="stack" role="status" aria-live="polite">
      @for (t of polite(); track t.id) {
        <div [class]="'toast ' + t.tone" (mouseenter)="hold('hover', true)" (mouseleave)="hold('hover', false)" (focusin)="hold('focus', true)" (focusout)="hold('focus', false)">
          <span class="ic" aria-hidden="true"><app-icon [name]="icon(t)" [size]="16" /></span>
          <p>{{ t.text }}</p>
          <button type="button" class="x" aria-label="Close this message" (click)="close(t)"><app-icon name="close" [size]="16" /></button>
        </div>
      }
    </div>
    <div class="stack" role="alert">
      @for (t of alerts(); track t.id) {
        <div [class]="'toast ' + t.tone" (mouseenter)="hold('hover', true)" (mouseleave)="hold('hover', false)" (focusin)="hold('focus', true)" (focusout)="hold('focus', false)">
          <span class="ic" aria-hidden="true"><app-icon [name]="icon(t)" [size]="16" /></span>
          <p>{{ t.text }}</p>
          <button type="button" class="x" aria-label="Close this message" (click)="close(t)"><app-icon name="close" [size]="16" /></button>
        </div>
      }
    </div>
  `,
  styles: `
    :host {
      position: fixed;
      right: var(--s-5);
      bottom: var(--s-5);
      z-index: 80;
      width: min(380px, calc(100vw - 2 * var(--s-5)));
      display: flex;
      flex-direction: column;
      pointer-events: none;
    }
    .stack { display: flex; flex-direction: column; }
    .toast {
      pointer-events: auto;
      display: flex;
      align-items: flex-start;
      gap: var(--s-2);
      margin-top: var(--s-2);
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
    .x { flex: none; width: var(--ctl-sm); height: var(--ctl-sm); padding: 0; border: 0; border-radius: var(--r-pill); background: transparent; color: var(--muted); display: flex; align-items: center; justify-content: center; cursor: pointer; }
    .x:hover { background: var(--slate-50); color: var(--ink); }
    @keyframes toast-in {
      from { opacity: 0; transform: translateY(var(--s-3)); }
      to { opacity: 1; transform: none; }
    }
    :host(.still) .toast { animation: none; }
    @media (prefers-reduced-motion: reduce) {
      .toast { animation: none; }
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

  protected icon(t: Toast) {
    return t.tone === 'success' ? 'check' : t.tone === 'error' ? 'alert' : 'info';
  }
  protected hold(why: 'hover' | 'focus', on: boolean) {
    this.toasts.hold(why, on);
  }
  /** The toast goes; its button with it, so the pointer and focus are no longer on the stack. */
  protected close(t: Toast) {
    this.toasts.dismiss(t.id);
    this.toasts.hold('focus', false);
    this.toasts.hold('hover', false);
  }

  ngOnDestroy() {
    this.toasts.clear();
  }
}
