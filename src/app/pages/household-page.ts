import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../core/access';
import { barangayShort } from '../core/barangays';
import { optionLabel } from '../core/display-text';
import { PageData } from '../core/page-data';
import { pageFor } from '../core/pages';
import { ResidentStore } from '../core/resident-store';
import { CLOSED_REQUEST } from '../core/services-api';
import { Icon } from '../core/ui';
import { toneOf } from '../core/status';
import { ActionRail, RailAction } from './action-rail';
import { CountTile, FamilyHead } from './family-head';
import { MemberCard } from './member-card';
import { NotHere } from './not-here';
import { BackLink } from './back-link';

type View = 'members' | 'residence' | 'families';

/** The sectors a member card names, short (the API page's chips: `live/household-view.ts`). */
const CHIP: Record<string, string> = {
  'Senior Citizen': 'Senior',
  'Person with Disability (PWD)': 'PWD',
  'Solo Parent': 'Solo parent',
  '4Ps Beneficiary': '4Ps',
};

/**
 * A household as the resident filled it in on their profile: who lives there, the residence, its families. Proposal B
 * (owner, 10 Dec 2026): the head card with its counts, one card per member, and the next best action beside them.
 * The sample people have no photos, so every card shows initials, and no vulnerability record, so no need marks.
 */
@Component({
  selector: 'app-household-page',
  host: { class: 'detail' },
  imports: [BackLink, Icon, NotHere, FamilyHead, MemberCard, ActionRail],
  styles: `
    .top { display: grid; grid-template-columns: minmax(0, 1fr) minmax(260px, 320px); gap: var(--s-3); align-items: start; }
    .main { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .mlist { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: var(--s-3); }
    .mlist li { min-width: 0; }
    @media (max-width: 1100px) { .top { grid-template-columns: minmax(0, 1fr); } }
  `,
  template: `
    @if (rec(); as r) {
      @if (canList()) { <a class="back" appBackLink="/residents/households" #bk="back"><app-icon name="back" [size]="16" />{{ bk.label('Households') }}</a> }
      <div class="top">
        <div class="main">
          <app-family-head [level]="1" headingId="hh-h" [title]="r.household.familyName.replace(' Family', '') + ' household'" [pill]="{ label: r.household.record, tone: tone(r.household.record) }" [sub]="subline()" [tiles]="counts()" />
          <div class="tabs" role="tablist">
            @for (v of views; track v.key) { <button type="button" role="tab" [attr.aria-selected]="view() === v.key" [class.on]="view() === v.key" (click)="view.set(v.key)">{{ v.label }}</button> }
          </div>

          @switch (view()) {
            @case ('members') {
              <section aria-labelledby="hm-h">
                <h2 id="hm-h" class="sr-only">People living in the household</h2>
                <ul class="mlist">
                  <li><app-member-card [name]="r.name" [meta]="line('Head', r.age, opt(r.sex))" [flags]="headFlags()" [head]="true" [link]="canRegistry() ? ['/residents/resident', r.id] : null" /></li>
                  @for (m of r.household.members; track m.name) {
                    <li><app-member-card [name]="m.name" [meta]="line(opt(m.relationship), m.age, m.sex)" [note]="m.hasAccount ? 'Has an app account' : 'No app account'" [flags]="ageFlags(m.age)" /></li>
                  }
                </ul>
              </section>
            }
            @case ('residence') {
              <section class="card stack" style="gap: var(--s-3)">
                <h2>Residence and utilities</h2>
                <dl class="facts">
                  <div><dt>Barangay · Sitio / Purok</dt><dd>{{ r.barangay }} · {{ r.purok }}</dd></div>
                  <div><dt>Housing ownership</dt><dd>{{ opt(r.household.ownership) }}</dd></div>
                  <div><dt>Housing type / material</dt><dd>{{ opt(r.household.type) }}</dd></div>
                  <div><dt>Number of rooms</dt><dd>{{ r.household.rooms }}</dd></div>
                  <div><dt>Water source</dt><dd>{{ opt(r.household.water) }}</dd></div>
                  <div><dt>Toilet / sanitation</dt><dd>{{ opt(r.household.toilet) }}</dd></div>
                  <div><dt>Electricity</dt><dd>{{ opt(r.household.electricity) }}</dd></div>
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
        </div>
        <app-action-rail [actions]="actions()" calm="Nothing on this household needs your action." />
      </div>
    } @else {
      <app-not-here what="household" why="It may be outside your barangays, or the link may be wrong." />
    }
  `,
})
export class HouseholdPage {
  /** An option value as shown, in sentence case (the value kept stays as it is). */
  protected readonly opt = optionLabel;
  private readonly store = inject(ResidentStore);
  private readonly data = inject(PageData);
  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')), { initialValue: '' });
  protected readonly view = signal<View>('members');
  protected readonly views: { key: View; label: string }[] = [
    { key: 'members', label: 'Members' },
    { key: 'residence', label: 'Residence and utilities' },
    { key: 'families', label: 'Families' },
  ];
  protected readonly rec = computed(() => this.store.forResidents().find((r) => r.household.id === this.id()) ?? null);
  private readonly access = inject(AccessService);
  protected readonly canList = computed(() => canOpenSub(this.access.current(), 'residents', 'households'));
  protected readonly canRegistry = computed(() => canOpenSub(this.access.current(), 'residents', 'resident-registry'));
  protected tone = toneOf;

  /** "HH-2026-123 · Brgy. Tawad · Purok 3". */
  protected readonly subline = computed(() => {
    const r = this.rec();
    return r ? [r.household.id, barangayShort(r.barangay), r.purok].filter(Boolean).join(' · ') : '';
  });
  /** "Spouse · 43 · Female", leaving out what is not recorded. */
  protected line(...parts: (string | number | null | undefined)[]) {
    return parts.filter((x) => x !== '' && x !== null && x !== undefined).join(' · ');
  }
  protected ageFlags(age: number) {
    return age >= 60 ? ['Senior'] : age < 1 ? ['Infant'] : [];
  }
  /** The head's sectors from their record, Senior also by age, as the registry counts it. */
  protected readonly headFlags = computed(() => {
    const r = this.rec();
    if (!r) return [];
    const senior = r.classes.includes('Senior Citizen') || r.age >= 60;
    return Object.keys(CHIP)
      .filter((c) => (c === 'Senior Citizen' ? senior : r.classes.includes(c)))
      .map((c) => CHIP[c]);
  });
  /** The head's Dokyu requests and Tulong applications in the queues this person can open (as the resident page lists them). */
  private readonly requests = computed(() => {
    const r = this.rec();
    if (!r) return [];
    const me = this.access.current();
    return (
      [
        ['dokyu', 'request-queue'],
        ['tulong', 'applications'],
      ] as const
    ).flatMap(([tab, slug]) => {
      if (!canOpenSub(me, tab, slug)) return [];
      const p = pageFor(tab, slug)!;
      const col = (k: string) => p.cols!.findIndex((c) => c.key === k);
      return this.data
        .rows(tab, slug)
        .filter((x) => String(x.cells[col('resident')]) === r.name)
        .map((x) => ({ tab, id: String(x.cells[col('ref')]), status: String(x.cells[col('status')]) }));
    });
  });
  protected readonly counts = computed((): CountTile[] => {
    const r = this.rec();
    if (!r) return [];
    const people = r.household.members.length + 1;
    const seniors = this.headFlags().includes('Senior') ? 1 : 0;
    return [
      { n: people, label: 'Members' },
      { n: this.requests().length, label: 'Applications' },
      { n: seniors + r.household.members.filter((m) => m.age >= 60).length, label: 'Seniors' },
      { n: r.classes.includes('4Ps Beneficiary') ? 1 : 0, label: '4Ps' },
    ];
  });
  /** The head's open verification, then their open requests: each only for someone who may open where it leads. */
  protected readonly actions = computed((): RailAction[] => {
    const r = this.rec();
    if (!r) return [];
    const out: RailAction[] = [];
    if (['Pending Review', 'Resubmitted'].includes(r.queue) && can(this.access.current(), 'residents', 'Verification queue', 'Verify'))
      out.push({
        key: 'verify',
        title: 'Review the head’s verification',
        why: 'Waiting in the verification queue',
        label: 'Review',
        short: 'Review the head’s verification',
        badge: '✓',
        link: ['/residents/resident', r.id, 'review'],
      });
    for (const q of this.requests().filter((x) => !CLOSED_REQUEST.has(x.status)))
      out.push({
        key: q.id,
        title: 'Follow up ' + q.id,
        why: q.status + ' · ' + (q.tab === 'dokyu' ? 'Dokyu' : 'Tulong'),
        label: 'View',
        short: 'Follow up ' + q.id,
        badge: '→',
        tone: 'gold',
        link: ['/requests', q.tab, q.id],
      });
    return out;
  });
}
