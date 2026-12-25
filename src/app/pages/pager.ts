import { Component, DestroyRef, computed, effect, inject, input, model, untracked } from '@angular/core';
import { ListPlaces } from '../core/list-places';
import { Icon } from '../core/ui';

/** Rows of one page, with the page kept inside the range when the list shrinks. */
export function pageOf<T>(rows: T[], page: number, size = 10): { rows: T[]; start: number; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const at = Math.min(Math.max(0, page), pages - 1);
  return { rows: rows.slice(at * size, at * size + size), start: at * size, page: at, pages };
}

/** "11–20 of 34" and two arrow buttons, on the list's toolbar row. Shown only when there is more than one page. */
@Component({
  selector: 'app-pager',
  imports: [Icon],
  // With one page there is nothing to show, and the empty element must not take a gap in its list.
  host: { '[style.display]': "pages() > 1 ? 'block' : 'none'", style: 'margin-left: auto' },
  template: `
    @if (pages() > 1) {
      <nav class="pgr" [attr.aria-label]="label()">
        <span class="range">{{ at() * size() + 1 }}–{{ end() }} of {{ total() }}</span>
        <button type="button" class="pg back" [disabled]="at() === 0" (click)="page.set(at() - 1)" title="Previous page"><app-icon name="chevron" [size]="14" /><span class="sr-only">Previous</span></button>
        <button type="button" class="pg" [disabled]="at() >= pages() - 1" (click)="page.set(at() + 1)" title="Next page"><app-icon name="chevron" [size]="14" /><span class="sr-only">Next</span></button>
      </nav>
    }
  `,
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

  constructor() {
    const places = inject(ListPlaces);
    inject(DestroyRef).onDestroy(places.add({ label: () => this.label(), at: () => this.at(), total: () => this.total() }));
    // Back on this list: the page it was left on, once the list is long enough again.
    effect(() => {
      const label = this.label(),
        page = places.wanted(label, this.total());
      if (page === null || this.pages() <= page) return;
      untracked(() => {
        places.taken(label);
        this.page.set(page);
      });
    });
  }
}
