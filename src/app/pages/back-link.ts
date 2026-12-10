import { Directive, computed, inject, input } from '@angular/core';
import { Location } from '@angular/common';
import { Router } from '@angular/router';

/**
 * "Back" on a page reached from several places (owner, 10 Dec 2026: the Command overview had no way back to Incident
 * reports but the browser's). A click returns to the page the person came from in the portal; opened straight from an
 * address, a bookmark or after a reload there is no such page, so it opens `appBackLink` instead. The `href` is always
 * that page, so a new tab, a copied link and the link walk lead somewhere the person can open.
 *
 * `<a class="back" appBackLink="/sakuna/incident-reports"><app-icon name="back" [size]="14" />Back</a>`
 */
@Directive({
  selector: 'a[appBackLink]',
  host: { '[attr.href]': 'href()', '(click)': 'go($event)' },
})
export class BackLink {
  /** Where the link leads when there is no earlier portal page to return to. */
  readonly appBackLink = input.required<string>();
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  readonly href = computed(() => this.location.prepareExternalUrl(this.appBackLink()));

  /** True when this page was reached from another portal page that left an entry in the browser's history. */
  canGoBack(): boolean {
    const nav = this.router.lastSuccessfulNavigation();
    return !!nav?.previousNavigation && !nav.extras.replaceUrl && !nav.extras.skipLocationChange;
  }

  go(e: MouseEvent): void {
    // A middle click or one with a modifier key opens the href in a new tab or window, as any link does.
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (this.canGoBack()) this.location.back();
    else void this.router.navigateByUrl(this.appBackLink());
  }
}
