import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, canOpenSub } from '../core/access';
import { ResidentStore } from '../core/resident-store';
import { DETAIL_CSS, Icon, toneOf } from '../core/ui';

type View = 'members' | 'residence' | 'families';

/** A household as the resident filled it in on their profile: who lives there, the residence, its families. */
@Component({
  selector: 'app-household-page',
  imports: [RouterLink, Icon],
  template: `
    @if (rec(); as r) {
      <section class="banner rise">
        <span class="chip"><app-icon name="home" [size]="24" /></span>
        <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
          <h1>{{ r.household.familyName.replace(' Family', '') }} household</h1>
          <p>{{ r.household.id }} · {{ r.address }} · {{ r.household.members.length + 1 }} people</p>
        </div>
        <span class="pill" [class]="'pill tone-' + tone(r.household.record)">{{ r.household.record }}</span>
        @if (canList()) { <a class="btn" routerLink="/residents/households">Back to households</a> }
      </section>

      <div class="tabs" role="tablist">
        @for (v of views; track v.key) { <button type="button" role="tab" [attr.aria-selected]="view() === v.key" [class.on]="view() === v.key" (click)="view.set(v.key)">{{ v.label }}</button> }
      </div>

      @switch (view()) {
        @case ('members') {
          <section class="card stack" style="gap: var(--s-2)">
            <h2>People living in the household</h2>
            <a class="line" [routerLink]="['/residents/resident', r.id]"><span><b>{{ r.name }}</b><small>Head of family · {{ r.age }} yrs · {{ r.sex }}</small></span><span class="pill" [class]="'pill tone-' + tone(r.status)">{{ r.status }}</span></a>
            @for (m of r.household.members; track m.name) {
              <div class="line"><span><b>{{ m.name }}</b><small>{{ m.relationship }} · {{ m.age }} yrs · {{ m.sex }}{{ m.age < 18 ? ' · minor' : '' }}</small></span><span class="muted">{{ m.hasAccount ? 'Has an app account' : 'No app account' }}</span></div>
            }
            <p class="muted" style="line-height: 1.5">Members are added by the head of family in the app. Children, seniors and dependents can be listed without an account. Tulong programs use this list to check who is eligible.</p>
          </section>
        }
        @case ('residence') {
          <section class="card stack" style="gap: var(--s-3)">
            <h2>Residence and utilities</h2>
            <dl class="facts">
              <div><dt>Barangay · Sitio / Purok</dt><dd>{{ r.barangay }} · {{ r.purok }}</dd></div>
              <div><dt>Housing ownership</dt><dd>{{ r.household.ownership }}</dd></div>
              <div><dt>Housing type / material</dt><dd>{{ r.household.type }}</dd></div>
              <div><dt>Number of rooms</dt><dd>{{ r.household.rooms }}</dd></div>
              <div><dt>Water source</dt><dd>{{ r.household.water }}</dd></div>
              <div><dt>Toilet / sanitation</dt><dd>{{ r.household.toilet }}</dd></div>
              <div><dt>Electricity</dt><dd>{{ r.household.electricity }}</dd></div>
              <div><dt>Internet access</dt><dd>{{ r.household.internet ? 'Yes' : 'No' }}</dd></div>
              <div><dt>Monthly income, as declared</dt><dd>{{ r.household.income }}</dd></div>
            </dl>
            <p class="muted">Declared by the resident. It is not checked against a census or CBMS record.</p>
          </section>
        }
        @case ('families') {
          <section class="card stack" style="gap: var(--s-2)">
            <h2>Families in this household</h2>
            <div class="line"><span><b>{{ r.household.familyName }}</b><small>{{ r.household.familyId }} · Head: {{ r.name }}</small></span><span class="muted">{{ r.household.members.length + 1 }} members</span></div>
            <p class="muted" style="line-height: 1.5">A household is the people who live together at one residence. It can hold more than one family; this one has a single family on record.</p>
          </section>
        }
      }
    } @else {
      <section class="card stack" style="gap: var(--s-2); max-width: 560px">
        <h1 style="font-size: var(--fs-xl); font-weight: 600">That household is not here</h1>
        <p class="muted">It may be outside your barangays, or the link may be wrong.</p>
        <a class="btn primary" routerLink="/" style="align-self: flex-start">Go to my first page</a>
      </section>
    }
  `,
  styles: [DETAIL_CSS],
})
export class HouseholdPage {
  private readonly store = inject(ResidentStore);
  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')), { initialValue: '' });
  protected readonly view = signal<View>('members');
  protected readonly views: { key: View; label: string }[] = [{ key: 'members', label: 'Members' }, { key: 'residence', label: 'Residence and utilities' }, { key: 'families', label: 'Families' }];
  protected readonly rec = computed(() => this.store.forResidents().find((r) => r.household.id === this.id()) ?? null);
  private readonly access = inject(AccessService);
  protected readonly canList = computed(() => canOpenSub(this.access.current(), 'residents', 'households'));
  protected tone = toneOf;
}
