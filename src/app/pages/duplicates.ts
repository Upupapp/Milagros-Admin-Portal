import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can } from '../core/access';
import { tabByKey } from '../core/nav';
import { pageFor } from '../core/pages';
import { DUPLICATE_PAIRS, ResidentStore, secondOf } from '../core/resident-store';
import { initials } from '../core/ui';
import { PageFrame } from './page-frame';

/** Two accounts that may be one person, side by side, with the matching details marked. */
@Component({
  selector: 'app-duplicates',
  imports: [PageFrame, RouterLink],
  template: `
    <app-page-frame [tab]="tab" active="duplicate-accounts" title="Duplicate accounts" [desc]="config.desc" [stats]="config.stats" />
    @for (p of pairs(); track p.ref) {
      <section class="card stack rise d2" style="gap: var(--s-3)" [attr.aria-label]="p.ref">
        <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
          <h2>{{ p.ref }} · Brgy. {{ p.barangay }}</h2>
          <span class="pill" [class]="'pill tone-' + (p.outcome ? 'green' : 'gold')">{{ p.outcome || 'Possible duplicate' }}</span>
        </div>
        <div class="grid">
          @for (s of p.sides; track $index) {
            <div class="side lift">
              <div class="wrap" style="align-items: center; gap: var(--s-2); flex-wrap: nowrap">
                <span class="avatar" [class]="'avatar tone-' + (s.verified ? 'green' : 'gold')" style="width: var(--ctl-lg); height: var(--ctl-lg); font-size: var(--fs-md)">{{ initialsOf(s.name) }}</span>
                <div class="stack" style="gap: var(--s-0)"><span style="font-size: var(--fs-md); font-weight: 500">{{ s.name }}</span><span class="muted">{{ s.kind }}</span></div>
              </div>
              @for (f of s.fields; track f[0]; let i = $index) {
                <div class="wrap" style="justify-content: space-between; gap: var(--s-2); font-size: var(--fs-sm); flex-wrap: nowrap">
                  <span style="color: var(--muted)">{{ f[0] }}</span>
                  <span [class.same]="p.same[i]" style="font-weight: 500; text-align: right">{{ f[1] }}@if (p.same[i]) { <span class="sr-only"> (matches)</span> }</span>
                </div>
              }
            </div>
          }
        </div>
        <p class="muted">Details in green are the same on both accounts. No password or ID photo from either account is shown.</p>
        @if (p.outcome) {
          <p class="note" role="status">{{ p.outcome.startsWith('Same') ? 'The verified account stays as it is. The new sign-up stays unverified and cannot be verified: Milagros allows one verified account per resident. It is not deleted.' : 'The new sign-up is treated as a different resident and goes on to the verification queue. Nothing is suspended.' }}</p>
        }
        <div class="wrap" style="gap: var(--s-2)">
          @if (p.profile) { <a class="btn small" [routerLink]="['/residents/resident', p.profile]">Open the verified resident</a> }
          @if (p.second) { <a class="btn small" [routerLink]="['/residents/resident', p.second]" [queryParams]="{ view: 'verification' }">Open the second sign-up</a> }
        </div>
        @if (!p.outcome) {
          <div class="wrap" style="gap: var(--s-2)">
            <button type="button" class="btn primary" [disabled]="!canDecide()" (click)="decide(p.ref, true)">Same person: keep the verified account</button>
            <button type="button" class="btn" [disabled]="!canDecide()" (click)="decide(p.ref, false)">Different people</button>
          </div>
          @if (!canDecide()) { <p class="muted">You can view this, but your access does not include: Verify.</p> }
        }
      </section>
    }
    @if (!pairs().length) { <p class="card muted">No flagged pairs in your barangays.</p> }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: var(--s-2); }
    .side { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-lg); border: 1px solid var(--line); background: var(--white); }
    .same { color: var(--green); }
    .note { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--green-50); color: var(--green); font-size: var(--fs-sm); line-height: 1.5; }
  `,
})
export class Duplicates {
  private readonly access = inject(AccessService);
  private readonly residents = inject(ResidentStore);
  protected readonly tab = tabByKey('residents')!;
  protected readonly config = pageFor('residents', 'duplicate-accounts')!;

  protected readonly canDecide = computed(() => can(this.access.current(), 'residents', 'Duplicate accounts', 'Verify'));
  protected readonly pairs = computed(() => {
    const allowed = this.access.barangaysFor(this.tab);
    return DUPLICATE_PAIRS.filter((p) => !allowed || allowed.includes(p.barangay)).map((p) => ({
      ...p,
      outcome: this.residents.outcomeOf(p),
      same: p.sides[0].fields.map((f, i) => f[1] === p.sides[1].fields[i][1]),
      profile: this.residents.byName(p.sides[0].name)?.id ?? '',
      second: this.residents.byName(secondOf(p))?.id ?? '',
    }));
  });

  protected decide(ref: string, same: boolean) {
    const pair = DUPLICATE_PAIRS.find((p) => p.ref === ref);
    if (pair && this.canDecide()) this.residents.settleDuplicate(pair, same, this.access.current().name);
  }
  protected initialsOf = initials;
}
