import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { tabByKey } from '../../core/nav';
import { PageFrame } from '../page-frame';

/**
 * Sakuna › Evacuation centres for someone who holds Evacuation centres but not Centre profiles (Sakuna v2, finding D1).
 * In API builds the centre directory is the managed Centre profiles page, so this person used to land on "no access".
 * This says why, names who can change it, and offers the Sakuna pages the person can open. Whether such roles should
 * get Centre profiles is an owner decision (Q-01); the older centre list is not brought back here (Q-16).
 */
@Component({
  selector: 'app-centres-not-available',
  imports: [PageFrame, RouterLink],
  template: `
    <app-page-frame [tab]="tab" active="evacuation-centres" title="Evacuation centers" [live]="true"
      desc="Evacuation-center profiles, their rooms, readiness and the families staying in them." />
    <section class="card stack" style="gap: var(--s-2); max-width: 640px" aria-labelledby="na-h">
      <h2 id="na-h">The center directory is not available to you</h2>
      <p>Evacuation-center profiles are kept in <b>Center profiles</b>, and your access does not include it. Nothing is wrong with the page.</p>
      <p class="muted">To get it, ask the person who manages Access control to add Sakuna › Center profiles to your access.</p>
      @if (others().length) {
        <nav class="wrap" style="gap: var(--s-2)" aria-label="Sakuna pages you can open">
          @for (s of others(); track s.slug) { <a class="btn" [routerLink]="['/sakuna', s.slug]">{{ s.label }}</a> }
        </nav>
      }
    </section>
  `,
  styles: `:host { display: flex; flex-direction: column; gap: var(--s-3); } p { margin: 0; font-size: var(--fs-md); }`,
})
export class CentresNotAvailable {
  private readonly access = inject(AccessService);
  readonly tab = tabByKey('sakuna')!;
  /** The other Sakuna pages this person can open, so the page is never a dead end. */
  readonly others = computed(
    () =>
      this.access
        .tabs()
        .find((t) => t.key === 'sakuna')
        ?.subs.filter((s) => s.slug !== 'evacuation-centres' && canOpenSub(this.access.current(), 'sakuna', s.slug)) ?? [],
  );
}
