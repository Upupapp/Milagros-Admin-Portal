import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';

export type PersonTab = 'access' | 'offices' | 'contacts' | 'reviews';
interface TabLink {
  key: PersonTab;
  label: string;
  link: string | unknown[];
  query: Record<string, string> | null;
}
/** Where one staff member's page is: What they can do, Offices and Emergency contacts are tabs of it. */
export const PERSON_PATH = '/access/permissions';

/**
 * The tabs of one staff member, beside the way back to Admin users (owner's polish of Administration, 26 Dec 2026): the same
 * four on every page of that person. `<app-person-tabs besideTabs [person]="id" active="reviews" />` in the page's frame.
 */
@Component({
  selector: 'app-person-tabs',
  imports: [RouterLink],
  template: `
    <nav class="segbar" aria-label="Pages of this staff member">
      @for (t of tabs(); track t.key) {
        <a [routerLink]="t.link" [queryParams]="t.query" [replaceUrl]="stays(t.key)" [attr.aria-current]="t.key === active() ? 'page' : null">{{ t.label }}@if (unsaved().includes(t.key)) {<span class="dot" aria-hidden="true"></span><span class="sr-only">, not saved yet</span>}</a>
      }
    </nav>
  `,
  styles: `
    :host { flex: 1 1 30rem; min-width: 0; container-type: inline-size; }
    .dot { flex: none; width: var(--s-2); height: var(--s-2); border-radius: var(--r-pill); background: var(--gold); }
    /* On a phone two by two, so no tab is out of sight. */
    @container (max-width: 30rem) {
      nav.segbar { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); overflow: visible; }
      nav.segbar > a { justify-content: center; }
    }
  `,
})
export class PersonTabs {
  /** The staff member's own id (`person_id`), as in the address. */
  readonly person = input.required<string>();
  readonly active = input.required<PersonTab>();
  /** Whether the signed-in person may open Relief reviews of this staff member. */
  readonly reviews = input(true);
  /** Tabs with something that isn't saved yet: a dot stands beside their name. */
  readonly unsaved = input<readonly PersonTab[]>([]);
  protected readonly tabs = computed<TabLink[]>(() => {
    const person = this.person(),
      own = (key: PersonTab, label: string, tab?: string): TabLink => ({
        key,
        label,
        link: PERSON_PATH,
        query: tab ? { person, tab } : { person },
      });
    return [
      own('access', 'What they can do'),
      own('offices', 'Offices', 'offices'),
      own('contacts', 'Emergency contacts', 'contacts'),
      ...(this.reviews()
        ? [
            {
              key: 'reviews' as const,
              label: 'Relief reviews',
              link: ['/access/admin-users', person, 'relief-intake-assignments'],
              query: null,
            },
          ]
        : []),
    ];
  });
  /** From tab to tab of the same page the browser's Back still leaves the person, not the tab. */
  protected stays = (key: PersonTab) => key !== 'reviews' && this.active() !== 'reviews';
}
