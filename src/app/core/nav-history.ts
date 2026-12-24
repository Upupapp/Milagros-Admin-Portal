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
/** This tab's trail, so a reload keeps it. Addresses and page names only. */
const KEY = 'milagros-admin.nav-trail.v1';
/**
 * The address as the browser keeps it: without a list's own search (`?q=`) and the page of it. An older link can still
 * carry a person's name there until its page takes it out (`core/list-search.ts`). The search page is nothing without its
 * words, so it keeps them.
 */
function storable(url: string): string {
  const page = path(url),
    asked = url.slice(page.length).split('#')[0].slice(1).split('&');
  if (page === '/search' || !asked.some((x) => x.startsWith('q='))) return url;
  const kept = asked.filter((x) => !/^(q|page)=/.test(x)).join('&');
  return page + (kept ? '?' + kept : '');
}

function saved(): VisitedPage[] {
  try {
    const t: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
    return Array.isArray(t) && t.every((p) => typeof p?.url === 'string' && p.url.startsWith('/') && typeof p.title === 'string') ? t : [];
  } catch {
    return [];
  }
}

/**
 * The trail of portal pages the person has walked in this tab (owner, 14 Dec 2026: a back link such as
 * "‹ Advisory operations" returns to the page the person came from, named as that page). A back link reads the
 * page before the current one; going back drops the current page from the trail, so a second back link goes one
 * page further, as the browser's Back button does. A change of query on the same page (a tab, a step) updates that
 * page rather than adding one, so Back never lands on the page it was pressed on. Started with the app
 * (`app.config.ts`), so the first page is on the trail. The trail is kept for this tab (Kim, 17 Dec 2026: after a reload
 * the link named another page), and forgotten at the sign-in page, so it never passes to the next person.
 */
@Injectable({ providedIn: 'root' })
export class NavHistory {
  private readonly router = inject(Router);
  private readonly trail = signal<VisitedPage[]>([]);
  private goingBackTo: string | null = null;
  private turn = 0;
  private opened = false;

  constructor() {
    this.router.events.subscribe((e) => {
      if (e instanceof NavigationEnd) this.record(e.urlAfterRedirects);
    });
  }

  /** The page before the current one, or null when the person opened this page first (an address, a bookmark). */
  previous(): VisitedPage | null {
    const t = this.trail();
    return t.length > 1 ? t[t.length - 2] : null;
  }

  /** The page now being opened is one the person goes back to: the browser's Back, or a back link. */
  returning(): boolean {
    const nav = this.router.currentNavigation();
    return !!nav && (nav.trigger === 'popstate' || this.goingBackTo === this.router.serializeUrl(nav.extractedUrl));
  }

  /** Opens the previous page and drops the current one from the trail. False when there is none. */
  back(): boolean {
    const prev = this.previous();
    if (!prev) return false;
    this.go(prev.url);
    return true;
  }

  /** Returns to this page if the person has been on it, dropping every page after it. False when it is not on the trail. */
  backTo(url: string): boolean {
    const at = this.trail()
      .slice(0, -1)
      .map((p) => path(p.url))
      .lastIndexOf(path(url));
    if (at < 0) return false;
    this.go(this.trail()[at].url);
    return true;
  }

  /** N25: a page that asks before typed work is lost may keep the person on it; the next page they open is then a new one. */
  private go(url: string): void {
    const turn = ++this.turn;
    this.goingBackTo = url;
    void Promise.resolve(this.router.navigateByUrl(url)).then((moved) => {
      if (moved === false && turn === this.turn) this.goingBackTo = null;
    });
  }

  private record(url: string): void {
    if (SKIPPED.test(path(url))) return this.keep([]);
    if (!this.opened) {
      // A reload opens the page the trail ended on. Any other address is a fresh start.
      const t = saved();
      if (t.length && path(t[t.length - 1].url) === path(url)) this.trail.set(t);
    }
    this.opened = true;
    const t = this.trail();
    const page = { url, title: this.titleOf(this.router.routerState.snapshot.root) };
    const nav = this.router.lastSuccessfulNavigation();
    const back = this.goingBackTo === url || nav?.trigger === 'popstate';
    this.goingBackTo = null;
    if (back) {
      // Back to a page on the trail: drop everything after it (the Back button, or a back link).
      const at = t.map((p) => p.url).lastIndexOf(url);
      if (at >= 0) return this.keep([...t.slice(0, at), page]);
      const samePath = t.map((p) => path(p.url)).lastIndexOf(path(url));
      if (samePath >= 0) return this.keep([...t.slice(0, samePath), page]);
    }
    const top = t[t.length - 1];
    if (top && (path(top.url) === path(url) || nav?.extras.replaceUrl)) return this.keep([...t.slice(0, -1), page]);
    this.keep([...t, page].slice(-50));
  }

  private keep(t: VisitedPage[]): void {
    this.trail.set(t);
    try {
      if (t.length) sessionStorage.setItem(KEY, JSON.stringify(t.map((p) => ({ ...p, url: storable(p.url) }))));
      else sessionStorage.removeItem(KEY);
    } catch {
      // Without storage, the trail lasts until a reload.
    }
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
