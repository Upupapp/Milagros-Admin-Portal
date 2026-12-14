import { Injectable, inject, signal } from '@angular/core';
import { ActivatedRouteSnapshot, NavigationEnd, Router } from '@angular/router';

/** One portal page the person has been on: its address and the name its route gives it. */
export interface VisitedPage {
  url: string;
  title: string;
}

const path = (url: string) => url.split(/[?#]/)[0];
/** Pages a back link never returns to: signing in is not a page the person came from. */
const SKIPPED = /^\/(sign-in)(\/|$)/;

/**
 * The trail of portal pages the person has walked in this tab (owner, 14 Dec 2026: a back link such as
 * "‹ Advisory operations" returns to the page the person came from, named as that page). A back link reads the
 * page before the current one; going back drops the current page from the trail, so a second back link goes one
 * page further, as the browser's Back button does. A change of query on the same page (a tab, a step) updates that
 * page rather than adding one, so Back never lands on the page it was pressed on. Started with the app
 * (`app.config.ts`), so the first page is on the trail.
 */
@Injectable({ providedIn: 'root' })
export class NavHistory {
  private readonly router = inject(Router);
  private readonly trail = signal<VisitedPage[]>([]);
  private goingBackTo: string | null = null;

  constructor() {
    this.router.events.subscribe((e) => {
      if (e instanceof NavigationEnd) this.record(e.urlAfterRedirects);
    });
  }

  /** The page before the current one, or null when the person opened this page first (an address, a bookmark, a reload). */
  previous(): VisitedPage | null {
    const t = this.trail();
    return t.length > 1 ? t[t.length - 2] : null;
  }

  /** Opens the previous page and drops the current one from the trail. False when there is none. */
  back(): boolean {
    const prev = this.previous();
    if (!prev) return false;
    this.goingBackTo = prev.url;
    void this.router.navigateByUrl(prev.url);
    return true;
  }

  private record(url: string): void {
    const t = this.trail();
    if (SKIPPED.test(path(url))) return;
    const page = { url, title: this.titleOf(this.router.routerState.snapshot.root) };
    const nav = this.router.lastSuccessfulNavigation();
    const back = this.goingBackTo === url || nav?.trigger === 'popstate';
    this.goingBackTo = null;
    if (back) {
      // Back to a page on the trail: drop everything after it (the Back button, or a back link).
      const at = t.map((p) => p.url).lastIndexOf(url);
      if (at >= 0) return this.trail.set([...t.slice(0, at), page]);
      const samePath = t.map((p) => path(p.url)).lastIndexOf(path(url));
      if (samePath >= 0) return this.trail.set([...t.slice(0, samePath), page]);
    }
    const top = t[t.length - 1];
    if (top && (path(top.url) === path(url) || nav?.extras.replaceUrl)) return this.trail.set([...t.slice(0, -1), page]);
    this.trail.set([...t, page].slice(-50));
  }

  /** The deepest route's title without the portal's name ("Advisories & alerts · Milagros Admin" reads "Advisories & alerts"). */
  private titleOf(root: ActivatedRouteSnapshot): string {
    let r = root;
    let title = '';
    for (;;) {
      if (typeof r.title === 'string' && r.title) title = r.title;
      if (!r.firstChild) break;
      r = r.firstChild;
    }
    return title.replace(/\s*·\s*Milagros Admin$/, '').trim();
  }
}
