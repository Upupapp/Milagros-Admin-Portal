import { Directive, inject, input } from '@angular/core';
import { Router } from '@angular/router';

/**
 * Owner (16 Dec 2026): a list row that shows its record in a side panel opens that record on a double click, on every
 * list. One click still only picks the row for the panel. `<tr [appRowOpen]="['/requests/dokyu', r.id]">`; a double
 * click on a link or a form control in the row is left to that control.
 */
@Directive({
  selector: 'tr[appRowOpen]',
  host: { '(dblclick)': 'open($event)', '[attr.title]': 'appRowOpen() ? "Double-click to open" : null' },
})
export class RowOpen {
  readonly appRowOpen = input<readonly unknown[] | string | null | undefined>(null);
  readonly appRowOpenQuery = input<Record<string, unknown> | null | undefined>(null);
  private readonly router = inject(Router);
  protected open(e: MouseEvent) {
    const to = this.appRowOpen();
    if (!to || (e.target as HTMLElement | null)?.closest?.('a, input, select, textarea, label')) return;
    window.getSelection?.()?.removeAllRanges();
    const queryParams = this.appRowOpenQuery() ?? undefined;
    void (typeof to === 'string' ? this.router.navigateByUrl(to) : this.router.navigate([...to], { queryParams })).catch(() => {});
  }
}
