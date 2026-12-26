import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { AccessService } from '../../core/access';
import { tabByKey } from '../../core/nav';
import { OfficeDomain, domainSpec } from '../../core/office-access-api';
import type { RoleSetup } from '../../core/office-fill';
import { OfficeNeedsApi } from '../../core/office-needs';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import { PageFrame } from '../page-frame';
import { PersonOffices, PersonOfficesView } from './person-offices';
import { savePart } from './person-save';
import { PERSON_PATH } from './person-tabs';
import { SaveBar } from './save-bar';

/** Who has which offices (`offices-overview.ts`); with `?person=` it leads on to that person's page. */
export const OFFICE_ACCESS_PATH = '/access/permissions/office-access';

/**
 * The old address of one person's offices (`/access/permissions/office-access?person=…`). In the live portal it leads on to
 * the Offices tab of that person's page (26 Dec 2026: one person, one page, one Save), so links and bookmarks keep working.
 * The sample build has no such page: there it shows the same Offices, kept in this browser.
 */
@Component({
  selector: 'app-office-access',
  imports: [PageFrame, PersonOfficesView, SaveBar],
  template: `
    @if (!live) {
      <app-page-frame [tab]="tab" active="permissions" [title]="who()?.name ?? 'Offices'" [desc]="who()?.role ?? ''" [backTo]="{ label: 'Admin users', link: '/access/admin-users', query: { person: person() } }" />
      @if (who(); as p) {
        @if (p.super_admin) { <section class="card"><p>The Super Admin sees every office; there is nothing to set.</p></section> }
        @else { <app-person-offices [store]="offices" [busy]="saving()" [self]="self()" [focus]="domain()" /> }
      } @else { <section class="card"><p>This person is no longer in the list.</p></section> }
      <app-save-bar [waits]="offices.waits()" [list]="[{ title: 'Offices', lines: offices.lines() }]" [busy]="saving()" [problem]="problem()" (save)="save()" (discard)="offices.discard()" />
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    p { margin: 0; }
  `,
})
export class OfficeAccessPage {
  private readonly access = inject(AccessService);
  private readonly needs = inject(OfficeNeedsApi);
  private readonly toasts = inject(Toasts);
  protected readonly live = this.needs.live;
  protected readonly tab = tabByKey('access')!;
  private readonly asked = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });
  protected readonly person = computed(() => this.asked().get('person')?.trim() ?? '');
  protected readonly domain = computed<OfficeDomain | ''>(() => domainSpec(this.asked().get('domain') ?? '')?.key ?? '');

  private readonly sample = computed(() => (this.live ? undefined : this.access.all().find((p) => p.id === this.person())));
  protected readonly who = computed(() => {
    const p = this.sample();
    return p ? { person_id: p.id, name: p.name, role: p.role, super_admin: p.superAdmin, disabled_at: null } : null;
  });
  protected readonly self = computed(() => this.person() === this.access.current().id);
  private readonly roles = signal<ReadonlyMap<string, RoleSetup>>(new Map());
  protected readonly offices = new PersonOffices({
    who: () => this.who(),
    saved: () => this.sample()?.tabs ?? {},
    ticked: () => this.sample()?.tabs ?? {},
    role: () => this.roles().get(this.sample()?.role ?? '') ?? null,
    mayChange: () => !!this.who() && !this.self(),
  });
  protected readonly saving = signal(false);
  protected readonly problem = signal('');
  readonly typed = typedWork({
    read: () => this.offices.touched(),
    ask: 'Leave without saving? What you chose would be lost.',
    saved: () => !this.offices.waits(),
  });

  constructor() {
    const router = inject(Router);
    if (!this.live) void this.needs.roles().then((r) => this.roles.set(r));
    effect(() => {
      const person = this.person(),
        domain = this.domain();
      untracked(() => {
        if (this.live) {
          const queryParams = { person, tab: 'offices', ...(domain ? { domain } : {}) };
          void router.navigate([PERSON_PATH], { queryParams, replaceUrl: true });
          return;
        }
        this.offices.start();
        this.offices.read(this.offices.toRead(true));
        void this.offices.readPlaces();
        this.typed.settled();
      });
    });
  }
  protected async save(): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    this.problem.set('');
    this.offices.hold();
    for (const r of this.offices.changed()) {
      const end = await savePart(this.offices.part(r.d.key));
      if (end.end === 'saved') continue;
      this.problem.set(end.text);
      break;
    }
    this.saving.set(false);
    if (this.problem()) return;
    this.typed.settled();
    this.toasts.success(`Saved. These are the offices of ${this.who()?.name ?? 'this person'} now.`);
  }
}
