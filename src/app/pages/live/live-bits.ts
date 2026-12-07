import { AfterViewInit, Component, ElementRef, input, output, viewChild } from '@angular/core';
import { barangayName } from '../../core/barangays';

/** Shared styles of the live (API mode) list pages: the same toolbar, search and filters as the sample pages. */
export const LIST_STYLES = `
  :host { display: flex; flex-direction: column; gap: var(--s-3); }
  .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
  .search { position: relative; display: flex; align-items: center; flex: 0 1 280px; color: var(--muted); } .search app-icon { position: absolute; left: 12px; }
  .search input { width: 100%; min-height: var(--ctl); padding: 0 var(--s-2) 0 var(--s-7); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-sm); }
  .filter { min-height: var(--ctl-sm); padding: 0 var(--s-2); border-radius: 999px; border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-xs); cursor: pointer; } .filter.on { border-color: var(--brand); background: var(--brand-50); color: var(--brand-700); font-weight: 500; }
  .notice { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-sm); } .notice.ok { background: var(--green-50); color: var(--green); }
  .link { padding: 0; border: 0; background: transparent; color: var(--ink); font-size: var(--fs-sm); font-weight: 500; text-decoration: none; cursor: pointer; text-align: left; } .link:hover { color: var(--brand); }
  td { color: var(--slate); font-size: var(--fs-sm); }
`;

/** Loading, error (with Retry) and empty states of a live list. Renders nothing once rows are in. */
@Component({
  selector: 'app-list-state',
  template: `
    @if (error()) {
      <div class="state bad" role="alert"><span>{{ error() }}</span><button type="button" class="btn small" (click)="retry.emit()">Try again</button></div>
    } @else if (loading() && !count()) {
      <p class="state" role="status" aria-live="polite">Loading {{ what() }}…</p>
    } @else if (!count()) {
      <p class="state" role="status">{{ empty() }}</p>
    }
  `,
  styles: `
    .state { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-md); background: var(--paper); color: var(--slate); font-size: var(--fs-sm); }
    .state.bad { background: var(--rose-50); color: var(--rose); }
  `,
})
export class ListState {
  readonly loading = input(false);
  readonly error = input('');
  readonly count = input(0);
  readonly what = input('records');
  readonly empty = input('Nothing here.');
  readonly retry = output<void>();
}

/** Previous and Next over the server's cursors, with the server's total. Hidden when everything fits on one page. */
@Component({
  selector: 'app-cursor-pager',
  host: { '[style.display]': "page() > 0 || hasNext() ? 'block' : 'none'" },
  template: `
    <nav class="pager" [attr.aria-label]="label()">
      <span class="muted">Page {{ page() + 1 }}@if (total() !== null) { of {{ pages() }} · {{ total() }} in all }</span>
      <button type="button" class="btn small" [disabled]="page() === 0 || busy()" (click)="prev.emit()">Previous</button>
      <button type="button" class="btn small" [disabled]="!hasNext() || busy()" (click)="next.emit()">Next</button>
    </nav>
  `,
  styles: `.pager { display: flex; align-items: center; justify-content: flex-end; gap: var(--s-2); padding-top: var(--s-2); }`,
})
export class CursorPager {
  readonly page = input(0);
  readonly hasNext = input(false);
  readonly total = input<number | null>(null);
  readonly size = input(20);
  readonly busy = input(false);
  readonly label = input('Pages of rows');
  readonly prev = output<void>();
  readonly next = output<void>();
  protected pages() {
    return Math.max(1, Math.ceil((this.total() ?? 0) / this.size()));
  }
}

/**
 * A modal confirmation: a dimmed page, a titled box (role="alertdialog"), the first button focused, Escape cancels.
 * The content between the tags explains what will happen; the parent runs the change on `confirm`.
 */
@Component({
  selector: 'app-confirm-dialog',
  host: { '(document:keydown.escape)': 'cancel.emit()' },
  template: `
    <div class="scrim" (click)="cancel.emit()"></div>
    <div class="box" role="alertdialog" aria-modal="true" [attr.aria-labelledby]="id + '-t'" [attr.aria-describedby]="id + '-d'">
      <h2 [id]="id + '-t'">{{ title() }}</h2>
      <div [id]="id + '-d'" class="stack" style="gap: var(--s-2)"><ng-content /></div>
      <div class="wrap" style="gap: var(--s-2); justify-content: flex-end">
        <button type="button" class="btn" (click)="cancel.emit()" #cancelBtn>{{ cancelLabel() }}</button>
        <button type="button" class="btn" [class.primary]="!danger()" [class.danger]="danger()" [class.solid]="danger()" [disabled]="busy() || disabled()" (click)="confirm.emit()">{{ busy() ? 'Saving…' : confirmLabel() }}</button>
      </div>
    </div>
  `,
  styles: `
    :host { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: var(--s-3); }
    .scrim { position: absolute; inset: 0; background: rgb(15 23 42 / 0.45); }
    .box { position: relative; display: flex; flex-direction: column; gap: var(--s-3); width: min(480px, 100%); padding: var(--s-4); border-radius: var(--r-lg); background: var(--white); box-shadow: 0 20px 50px rgb(15 23 42 / 0.25); font-size: var(--fs-md); }
    .box h2 { font-size: var(--fs-lg); font-weight: 600; }
  `,
})
export class ConfirmDialog implements AfterViewInit {
  private static n = 0;
  protected readonly id = 'confirm-' + ++ConfirmDialog.n;
  readonly title = input.required<string>();
  readonly confirmLabel = input('Confirm');
  readonly cancelLabel = input('Cancel');
  readonly busy = input(false);
  /** Not ready yet (a reason still missing): the confirm button is off but keeps its label. */
  readonly disabled = input(false);
  /** A destructive change (remove, delete): the confirm button takes the solid danger style. */
  readonly danger = input(false);
  readonly confirm = output<void>();
  readonly cancel = output<void>();
  private readonly cancelBtn = viewChild<ElementRef<HTMLButtonElement>>('cancelBtn');
  ngAfterViewInit() {
    // Focus starts on Cancel, so Enter does not confirm by accident.
    this.cancelBtn()?.nativeElement.focus();
  }
}

/**
 * What a list says when the server answers 403 OUT_OF_SCOPE for the top bar's barangay (payments; pickup from
 * v1.1.4): a plain no-access line instead of an error with "Try again".
 */
export function noAccessText(barangay: string, what: string): string {
  return `You don't have access to ${barangay ? barangayName(barangay) : 'that barangay'}, so there are no ${what} to show. Choose one of your barangays in the top bar.`;
}

/** Labelled inputs on the A5 pages (the same look as the content board editor). */
export const FIELD_STYLES = `
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field.check { flex-direction: row; align-items: center; gap: var(--s-2); color: var(--ink); }
    .field.check input[type=radio], .field.check input[type=checkbox] { flex-shrink: 0; margin: 0; accent-color: var(--brand); }
    .field input:not([type=checkbox]):not([type=radio]), .field select, .field textarea { width: 100%; box-sizing: border-box; min-height: var(--ctl); padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font: inherit; }
    .field textarea { resize: vertical; }
    .field.full { width: 100%; }
`;
