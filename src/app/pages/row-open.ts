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
    // Handled here: the app-wide double-click (rowDoubleClickTarget) leaves this row alone.
    e.stopPropagation();
    window.getSelection?.()?.removeAllRanges();
    const queryParams = this.appRowOpenQuery() ?? undefined;
    void (typeof to === 'string' ? this.router.navigateByUrl(to) : this.router.navigate([...to], { queryParams })).catch(() => {});
  }
}

/**
 * Owner (16 Dec 2026): "people are used to double-clicking a row which opens something", on every list in the portal.
 * For a table row without its own `appRowOpen`, a double click opens the first page the row links to inside the portal
 * (its reference or name link). Not a download, a new tab, a mail or phone link, or a double click on a control.
 */
export function rowDoubleClickTarget(target: EventTarget | null): string | null {
  const el = target as HTMLElement | null;
  if (!el?.closest || el.closest('a, button, input, select, textarea, label, summary, [contenteditable="true"]')) return null;
  const row = el.closest('tbody tr, [role="row"]');
  if (!row) return null;
  for (const a of Array.from(row.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
    const href = a.getAttribute('href') ?? '';
    if (href.startsWith('/') && !href.startsWith('//') && !href.startsWith('/api/') && !a.hasAttribute('download') && a.target !== '_blank')
      return href;
  }
  return null;
}

/**
 * A row with no link but its own Open, View or Review button: that button (pressed for the double click). Otherwise the
 * button that opens the row's record beside the list (a name styled as a link, in its first cell or marked as the
 * chosen one: Admin users, Office assignments, Advisory audiences, settings lists). Owner, 18 Dec 2026: on Admin users a
 * double click on the row opened nothing, because the name was a button, not a link.
 */
export function rowDoubleClickButton(target: EventTarget | null): HTMLButtonElement | null {
  const el = target as HTMLElement | null;
  if (!el?.closest || el.closest('a, button, input, select, textarea, label, summary, [contenteditable="true"]')) return null;
  const row = el.closest('tbody tr, [role="row"]');
  if (!row) return null;
  return (
    Array.from(row.querySelectorAll<HTMLButtonElement>('button:not([disabled])')).find((b) =>
      /^(open|view|review)\b/i.test((b.textContent ?? '').trim()),
    ) ??
    row.querySelector<HTMLButtonElement>(
      'button.link[aria-pressed]:not([disabled]), button.link[aria-current]:not([disabled]), :scope > :first-child button.link:not([disabled])',
    ) ??
    null
  );
}

/**
 * Owner, 18 Dec 2026: "when I click a row it should open, not only when I click the name". On a list whose row opens
 * its record beside the list (the name is a button: Admin users, Office assignments, Advisory audiences), a click
 * anywhere on the row presses that button. Not on a control, not while selecting text, and not on rows that already
 * open on a click of their own (tr.rowpick).
 */
export function rowClickButton(target: EventTarget | null): HTMLButtonElement | null {
  const el = target as HTMLElement | null;
  if (!el?.closest || el.closest('a, button, input, select, textarea, label, summary, [contenteditable="true"]')) return null;
  if ((window.getSelection?.()?.toString() ?? '').trim()) return null;
  const row = el.closest('tbody tr');
  if (!row || row.classList.contains('rowpick')) return null;
  return row.querySelector<HTMLButtonElement>('button.link[aria-pressed]:not([disabled]), button.link[aria-current]:not([disabled])');
}
