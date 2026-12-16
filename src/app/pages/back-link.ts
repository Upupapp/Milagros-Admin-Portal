import { Directive, computed, inject, input } from '@angular/core';
import { Location } from '@angular/common';
import { Params, Router } from '@angular/router';
import { NavHistory } from '../core/nav-history';

/**
 * A page's back link (owner, 10 Dec 2026, and 14 Dec 2026: "if I ever click on a button like this, it will go back
 * to the previous page where I was able to access the current page"). A click returns to the portal page the person
 * came from; opened straight from an address or a bookmark there is no such page, so it opens
 * `appBackLink` (with `backQuery`) instead. The `href` is always that fallback, so a new tab, a copied link and the
 * link walk lead somewhere the person can open. `label()` names the page a click returns to, so the link never says
 * one page and opens another:
 *
 * `<a class="back" appBackLink="/sakuna/incident-reports" #bk="back"><app-icon name="back" [size]="14" />{{ bk.label('Incident reports') }}</a>`
 */
@Directive({
  selector: 'a[appBackLink]',
  exportAs: 'back',
  host: { '[attr.href]': 'href()', '(click)': 'go($event)' },
})
export class BackLink {
  /** Where the link leads when there is no earlier portal page to return to: an address or router commands. */
  readonly appBackLink = input.required<string | readonly unknown[]>();
  /** The fallback's query, if it has one. */
  readonly backQuery = input<Params | null | undefined>(null);
  /**
   * A page not to return to (its address starts with this), e.g. an advisory's Edit draft once it is published and
   * can no longer be edited (owner, 14 Dec 2026): the link then opens the fallback, and says so.
   */
  readonly backSkip = input('');
  /**
   * Always opens `appBackLink`, wherever the person came from (Kim, 17 Dec 2026: Record departures always goes back to
   * the center). The pages in between are dropped, so that page's own back link does not lead here again.
   */
  readonly backAlways = input(false);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly history = inject(NavHistory);
  private readonly fallback = computed(() => {
    const to = this.appBackLink();
    const query = this.backQuery() ?? undefined;
    return typeof to === 'string' && !query
      ? to
      : this.router.serializeUrl(this.router.createUrlTree(typeof to === 'string' ? [to] : [...to], { queryParams: query }));
  });
  readonly href = computed(() => this.location.prepareExternalUrl(this.fallback()));

  /** The page a click returns to: the previous portal page, unless it is the one to skip. */
  private previous() {
    if (this.backAlways()) return null;
    const prev = this.history.previous(),
      skip = this.backSkip();
    return prev && skip && prev.url.startsWith(skip) ? null : prev;
  }

  /** True when this page was reached from another portal page. */
  canGoBack(): boolean {
    return !!this.previous();
  }

  /** The name of the page a click opens: the page the person came from, else `fallback` (the fallback page's name). */
  label(fallback: string): string {
    return this.previous()?.title || fallback;
  }

  go(e: MouseEvent): void {
    // A middle click or one with a modifier key opens the href in a new tab or window, as any link does.
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (this.backAlways()) return this.open();
    if (!this.previous() || !this.history.back()) void this.router.navigateByUrl(this.fallback());
  }

  private open(): void {
    const url = this.fallback();
    if (!this.history.backTo(url)) void this.router.navigateByUrl(url, { replaceUrl: true });
  }
}
