import { Component, computed, input, model } from '@angular/core';

/** Rows of one page, with the page kept inside the range when the list shrinks. */
export function pageOf<T>(rows: T[], page: number, size = 10): { rows: T[]; start: number; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const at = Math.min(Math.max(0, page), pages - 1);
  return { rows: rows.slice(at * size, at * size + size), start: at * size, page: at, pages };
}

/** "11 to 20 of 34", Previous and Next. Shown only when there is more than one page: a list stays one scroll. */
@Component({
  selector: 'app-pager',
  // With one page there is nothing to show, and the empty element must not take a gap in its list.
  host: { '[style.display]': "pages() > 1 ? 'block' : 'none'" },
  template: `
    @if (pages() > 1) {
      <nav class="pager" [attr.aria-label]="label()">
        <span class="muted">{{ at() * size() + 1 }} to {{ end() }} of {{ total() }}</span>
        <button type="button" class="btn small" [disabled]="at() === 0" (click)="page.set(at() - 1)">Previous</button>
        <span class="muted">Page {{ at() + 1 }} of {{ pages() }}</span>
        <button type="button" class="btn small" [disabled]="at() >= pages() - 1" (click)="page.set(at() + 1)">Next</button>
      </nav>
    }
  `,
  styles: `.pager { display: flex; align-items: center; justify-content: flex-end; gap: var(--s-2); padding-top: var(--s-2); }`,
})
export class Pager {
  readonly total = input.required<number>();
  readonly size = input(10);
  readonly label = input('Pages of rows');
  readonly page = model(0);
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.total() / this.size())));
  /** The page actually shown: never past the end. */
  protected readonly at = computed(() => Math.min(Math.max(0, this.page()), this.pages() - 1));
  protected readonly end = computed(() => Math.min((this.at() + 1) * this.size(), this.total()));
}
