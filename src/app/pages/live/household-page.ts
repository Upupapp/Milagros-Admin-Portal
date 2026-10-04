import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { HouseholdDetail, HouseholdMember, ResidentDetail, ResidentsApi, ageFrom, manilaDate } from '../../core/residents-api';
import { Icon } from '../../core/ui';
import { NotHere } from '../not-here';

const INFO: [string, string][] = [
  ['housing_ownership', 'Housing'], ['housing_type', 'House type'], ['number_of_rooms', 'Rooms'], ['water_source', 'Water'],
  ['toilet_facility', 'Toilet'], ['electricity_source', 'Electricity'], ['has_internet_access', 'Internet'], ['monthly_income', 'Monthly income'],
];

/** One household from the server (API mode). Read-only: residents keep their household details in the app. */
@Component({
  selector: 'app-live-household-page',
  imports: [RouterLink, NotHere, Icon],
  template: `
    @if (missing()) {
      <app-not-here what="household" [why]="missing()" to="/residents/households" label="Back to households" />
    } @else if (!h()) {
      <div class="detail">
        @if (error()) { <div class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></div> }
        @else { <p class="note" role="status" aria-live="polite">Loading the household…</p> }
      </div>
    } @else {
      @let d = h()!;
      <div class="detail rise">
        <a class="back" routerLink="/residents/households"><app-icon name="back" [size]="16" />Households</a>
        <section class="card stack" style="gap: var(--s-2)">
          <h1 style="font-size: var(--fs-2xl); font-weight: 600">{{ d.families[0]?.family_name || d.head?.name }} household</h1>
          <span class="muted">{{ d.address }} · {{ d.counts.families }} {{ d.counts.families === 1 ? 'family' : 'families' }} · {{ d.counts.residents }} people · updated {{ date(d.updated_at) }}</span>
          @if (d.head && canRegistry()) { <a class="btn small" style="align-self: flex-start" [routerLink]="['/residents/resident', d.head.account_id]">Open the head of household, {{ d.head.name }}</a> }
          <p class="muted">Read-only. The head of household keeps these details in the app.</p>
        </section>
        <section class="card stack" style="gap: var(--s-3)" aria-labelledby="hi-h">
          <h2 id="hi-h">Home</h2>
          <dl class="facts">@for (i of info; track i[0]) { <div><dt>{{ i[1] }}</dt><dd>{{ show(d.info[i[0]]) }}</dd></div> }</dl>
        </section>
        @for (f of d.families.concat(d.other_families); track f.id) {
          <section class="card stack" style="gap: var(--s-2)" [attr.aria-label]="f.family_name + ' family'">
            <h2>{{ f.family_name }} family <span class="muted" style="font-weight: 400">· head {{ f.head_name }}</span></h2>
            @let rows = rowsOf(f);
            @if (rows.length) {
              <div class="scroll-x"><table style="min-width: 520px">
                <thead><tr><th>Name</th><th>Relationship</th>@if (hasAges()) { <th>Age</th> }<th>Occupation</th><th><span class="sr-only">Account</span></th></tr></thead>
                <tbody>@for (m of rows; track m.id) {
                  <tr><td style="font-weight: 500">{{ m.full_name }}</td><td>{{ m.relationship_to_head }}</td>@if (hasAges()) { <td>{{ ageOf(m) ?? 'Not given' }}</td> }<td>{{ m.occupation || 'Not given' }}</td>
                    <td style="text-align: right">@if (m.linked_account_id && canRegistry()) { <a class="btn small" [routerLink]="['/residents/resident', m.linked_account_id]">Open account</a> }</td></tr>
                }</tbody>
              </table></div>
            } @else { <p class="muted">No members listed besides the head.</p> }
          </section>
        }
      </div>
    }
  `,
})
export class LiveHouseholdPage {
  private readonly route = inject(ActivatedRoute);
  private readonly access = inject(AccessService);
  /** Links to a resident's page only for someone who may open the registry (the server's rule for that page). */
  protected readonly canRegistry = computed(() => canOpenSub(this.access.current(), 'residents', 'resident-registry'));
  private readonly api = inject(ResidentsApi);
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id') ?? '')), { initialValue: '' });
  protected readonly h = signal<HouseholdDetail | null>(null);
  protected readonly error = signal('');
  protected readonly missing = signal('');
  protected readonly info = INFO;

  constructor() {
    effect(() => {
      this.id();
      this.access.current();
      untracked(() => void this.load());
    });
  }

  /** The head's own record (age, occupation), when the person may open residents. */
  protected readonly headRecord = signal<ResidentDetail | null>(null);

  /** The head of household first ("Head"), then the members, so the rows add up to the people count. */
  protected rowsOf(f: HouseholdDetail['families'][number]): HouseholdMember[] {
    const d = this.h();
    const head = d?.head;
    if (!head || f.head_name !== head.name || f.members.some((m) => m.linked_account_id === head.account_id)) return f.members;
    const r = this.headRecord();
    return [{ id: 'head-' + head.account_id, full_name: head.name, relationship_to_head: 'Head', sex: r?.sex ?? null, age: r?.age ?? null, birthdate: r?.birthdate ?? null, occupation: r?.occupation ?? null, linked_account_id: head.account_id }, ...f.members];
  }
  protected ageOf(m: HouseholdMember) {
    return m.age ?? ageFrom(m.birthdate);
  }
  /** The Age column shows only when someone in the household has an age or a birth date. */
  protected readonly hasAges = computed(() => {
    const d = this.h();
    if (!d) return false;
    return d.families.concat(d.other_families).some((f) => this.rowsOf(f).some((m) => this.ageOf(m) !== null));
  });

  async load() {
    this.error.set('');
    this.missing.set('');
    try {
      const d = await this.api.household(this.id());
      this.headRecord.set(null);
      this.h.set(d);
      if (d.head && this.canRegistry()) this.api.resident(d.head.account_id).then((r) => this.headRecord.set(r)).catch(() => {});
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) this.missing.set(e.status === 404 ? 'There is no household with this link.' : describeError(e));
      else this.error.set(describeError(e));
    }
  }
  protected show(v: string | number | boolean | null | undefined) {
    if (v === null || v === undefined || v === '') return 'Not given';
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    return String(v);
  }
  protected date = manilaDate;
}
