import { AfterViewInit, DestroyRef, Directive, ElementRef, inject, output } from '@angular/core';

const CONTROLS = 'button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';

/**
 * How every box over the page behaves with the keyboard (edge cases S5 and S6, 25 Dec 2026). Put it on the element with
 * `role="dialog"` or `role="alertdialog"`:
 *
 *   <div role="dialog" aria-modal="true" aria-labelledby="…" appDialog (dismiss)="close()">
 *
 * Focus moves into the box when it opens (to the element marked `data-dialog-start`, else the first control), Tab stays
 * inside, Escape asks to close (`dismiss`: the page decides), and focus goes back to the button that opened it, unless
 * the page has already moved it on. With one box over another, only the top one answers.
 */
@Directive({
  selector: '[appDialog]',
  host: { tabindex: '-1', '(document:keydown)': 'onKey($event)' },
})
export class DialogKeys implements AfterViewInit {
  readonly dismiss = output<void>();
  private static readonly open: DialogKeys[] = [];
  private readonly box = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly opener = document.activeElement as HTMLElement | null;

  constructor() {
    DialogKeys.open.push(this);
    inject(DestroyRef).onDestroy(() => {
      DialogKeys.open.splice(DialogKeys.open.indexOf(this), 1);
      const at = document.activeElement;
      if (at && at !== document.body && !this.box.contains(at)) return;
      if (this.opener?.isConnected && this.opener !== document.body) this.opener.focus();
    });
  }
  ngAfterViewInit() {
    (this.box.querySelector<HTMLElement>('[data-dialog-start]') ?? this.controls()[0] ?? this.box).focus();
  }
  protected onKey(e: KeyboardEvent) {
    if (e.defaultPrevented || (e.key !== 'Escape' && e.key !== 'Tab') || DialogKeys.open.at(-1) !== this) return;
    const at = document.activeElement as HTMLElement | null,
      over = at?.closest('[aria-modal="true"]');
    // A picture or file viewer opened over this box answers its own keys.
    if (over && over !== this.box) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.dismiss.emit();
      return;
    }
    const all = this.controls();
    if (!all.length) return;
    const edge = e.shiftKey ? all[0] : all[all.length - 1];
    if (at && at !== this.box && this.box.contains(at) && at !== edge) return;
    e.preventDefault();
    (e.shiftKey ? all[all.length - 1] : all[0]).focus();
  }
  private controls(): HTMLElement[] {
    const all = Array.from(this.box.querySelectorAll<HTMLElement>(CONTROLS)).filter((x) => !x.matches(':disabled') && x.tabIndex >= 0);
    const seen = all.filter((x) => x.getClientRects().length);
    return seen.length ? seen : all;
  }
}
