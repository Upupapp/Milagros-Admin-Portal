import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../core/access';
import { menuSections } from '../core/menu';
import { Icon } from '../core/ui';

/** Names of a section's pages shown before "and 3 more". */
const NAMED = 3;

/**
 * "You can open": the person's own sections with their pages, for a page that stops them (No access, Not found), so the way
 * on is one press and no guess, also on a phone, where the menu is folded.
 */
@Component({
  selector: 'app-open-pages',
  imports: [RouterLink, Icon],
  template: `
    @if (sections().length) {
      <section class="card rise d1" aria-labelledby="open-h">
        <h2 id="open-h">You can open</h2>
        <ul>
          @for (s of sections(); track s.key) {
            <li><a [routerLink]="s.path"><span class="pic" aria-hidden="true"><app-icon [name]="s.icon" [size]="20" /></span><span class="what"><b>{{ s.label }}</b><small>{{ s.pages }}</small></span><app-icon name="chevron" [size]="14" /></a></li>
          }
        </ul>
      </section>
    }
  `,
  styles: `
    ul { display: flex; flex-wrap: wrap; gap: var(--s-2); margin: var(--s-3) 0 0; padding: 0; list-style: none; }
    li { flex: 1 1 16rem; min-width: 0; display: flex; }
    a { flex: 1; min-width: 0; display: flex; align-items: center; gap: var(--s-3); padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); color: var(--ink); text-decoration: none; }
    a:hover { background: var(--brand-wash); border-color: var(--brand-100); }
    .pic { flex: none; width: var(--ctl); height: var(--ctl); border-radius: 50%; display: flex; align-items: center; justify-content: center; background: var(--brand-50); color: var(--brand-700); }
    .what { flex: 1; min-width: 0; } b { display: block; font-size: var(--fs-md); font-weight: 500; } small { display: block; font-size: var(--fs-xs); color: var(--muted); }
    a > app-icon { flex: none; color: var(--muted); }
  `,
})
export class OpenPages {
  private readonly access = inject(AccessService);
  protected readonly sections = computed(() =>
    menuSections(this.access).map((s) => {
      const names = s.links.map((l) => l.label),
        more = names.length - NAMED;
      return {
        key: s.key,
        label: s.label,
        icon: s.icon,
        path: s.firstPath,
        // Past the limit by one, that one is named too: "and 1 more" takes no less room than its name.
        pages: more > 1 ? names.slice(0, NAMED).join(', ') + ' and ' + more + ' more' : names.join(', '),
      };
    }),
  );
}

/** The card on top of such a page: what is the matter, what to do, and the buttons at its end. */
export const STOP_CSS = `
  :host { display: flex; flex-direction: column; gap: var(--s-3); }
  .halt { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3) var(--s-4); }
  .halt > .pic { flex: none; width: var(--ctl-xl); height: var(--ctl-xl); border-radius: 50%; display: flex; align-items: center; justify-content: center; background: var(--brand-50); color: var(--brand-700); }
  .say { flex: 1 1 20rem; min-width: 0; display: flex; flex-direction: column; gap: var(--s-1); }
  .say h1 { font-size: var(--fs-xl); font-weight: 600; line-height: 1.3; } .say p { margin: 0; font-size: var(--fs-md); color: var(--text); }
  .acts { display: flex; flex-wrap: wrap; gap: var(--s-2); }
`;
