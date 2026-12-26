import { Component, DestroyRef, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { AdminPermissionsApi } from '../../core/admin-permissions-api';
import { ApiError, describeError } from '../../core/api-client';
import { CoordinationApi } from '../../core/coordination-api';
import { noAnswer } from '../../core/lost-answer';
import { tabByKey } from '../../core/nav';
import { OfficeAccessApi } from '../../core/office-access-api';
import { accessGaps, accessSections } from '../../core/page-actions';
import { freeRoleKey, moneyWords, opensSections, opensWithPages, roleIsFor, titleProblem } from '../../core/role-rules';
import { type RoleRecord, RolesApi, emptyDetails } from '../../core/roles-api';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import { PageFrame } from '../page-frame';
import { PageParts } from '../page-parts';
import { GrantEditor } from './grant-editor';
import { RoleDraft, sortedArea } from './role-draft';
import { roleContactsText } from './role-gives';
import { RoleContactsEditor, RoleDetails, RoleOfficesEditor, officesMissing, roleOfficesText } from './role-parts';

/** The steps, by the names of the tabs the role has afterwards. */
const STEPS = ['Details', 'What this role can do', 'Offices', 'Emergency contacts', 'Review'] as const;
type Step = (typeof STEPS)[number];
const LABELS = {
  title: 'Title',
  key: 'Title',
  office: 'Office',
  note: 'Who is it for',
  contacts: 'Emergency contacts',
  offices: 'Offices',
  grant: 'What this role can do',
};

/**
 * Access control › Roles › New role (owner, 18 Dec 2026, option B): a role is made in steps, so nothing it gives is left out, and
 * nothing is created until the last step. Owner's polish of Administration, 26 Dec 2026: it begins with a role that is nearly right,
 * which fills everything but the name, so most new roles are a title, a look at the review and Create. Afterwards the role opens at
 * People, where it is given in one press.
 */
@Component({
  selector: 'app-role-new',
  imports: [PageFrame, PageParts, RouterLink, GrantEditor, RoleDetails, RoleContactsEditor, RoleOfficesEditor],
  template: `
    <app-page-frame [tab]="accessTab" active="roles" title="New role" [live]="true" [backTo]="toList" desc="Start from a role that is nearly right, change what is different, then create it." />
    @if (!mayGive()) {
      <section class="card stack"><h2>You can't make roles</h2><p>Ask the Super Admin if the town needs another role.</p></section>
    } @else {
      <!-- A list that couldn't be read is a status, never an alert: an alert brings its step forward, and that took the person
           away from the title they were typing (26 Dec 2026). -->
      <app-page-parts label="New role steps" [wide]="true" [seenOnly]="true" [leave]="leave">
        <section class="card stack">
          <h2 class="sr-only">Details</h2>
          <div class="from">
            @if (unread()) { <p class="note bad" role="status">The roles couldn't be read, so none can be started from. <button type="button" class="btn small" (click)="load()">Try again</button></p> }
            @else {
              <label class="start"><span>Start from (Optional)</span>
                <select name="role-from" aria-label="Start from another role" [disabled]="saving() || !sources().length" (change)="startFrom($any($event.target).value)">
                  <option value="" [selected]="!from()">{{ sources().length ? 'Nothing: an empty role' : 'Reading the roles…' }}</option>
                  @for (o of sources(); track o.key) { <option [value]="o.key" [selected]="o.key === from()">{{ o.title }}: {{ isFor(o) }}</option> }
                </select>
              </label>
            }
            @if (draft.taken(); as t) {
              <p class="hint" role="status">Everything but the title is filled in from {{ t.title }}.</p>
              <span class="two">
                <button type="button" class="btn small" (click)="undo()">Undo</button>
                <button type="button" class="btn small" [disabled]="!!detailsNeed()" (click)="toStep('Review')">Go straight to Review</button>
              </span>
            }
          </div>
          <app-role-details [value]="draft.details()" (valueChange)="draft.details.set($event)" [locked]="saving()" [officeNames]="officeNames()" [officesRead]="draft.officesRead()" (again)="readPlaces()" [groupNames]="groupNames()" [titleProblem]="titleWrong()" />
        </section>
        <section class="card stack">
          <h2 class="sr-only">What this role can do</h2>
          @if (money()) { <p class="hint warn">{{ money() }}</p> }
          @if (draft.catalog(); as c) {
            <app-grant-editor [catalog]="c" [draft]="draft.ticks()" (draftChange)="draft.ticks.set($event)" subject="this role" [(selected)]="open" [limited]="draft.details().scope === 'barangay'" [locked]="saving()" />
          } @else if (sectionsProblem() === 'denied') { <p class="hint">Pages and actions can be chosen only by someone who may open What people can do. Ask the Super Admin, or start from another role.</p> }
          @else if (sectionsProblem()) { <p class="note bad" role="status">The list of pages couldn't be read. <button type="button" class="btn small" (click)="readSections()">Try again</button></p> }
          @else { <p class="hint" role="status">Reading the list of pages…</p> }
        </section>
        <section class="card stack">
          <h2 class="sr-only">Offices</h2>
          <app-role-offices [value]="draft.offices()" (valueChange)="draft.offices.set($event)" [tabs]="draft.ticks().tabs" [roleOffice]="draft.details().office" [offices]="draft.officeList()" [officesRead]="draft.officesRead()" (again)="readPlaces()" [locked]="saving()" [superAdminOnly]="!isSuperAdmin()" />
        </section>
        <section class="card stack">
          <h2 class="sr-only">Emergency contacts</h2>
          <app-role-contacts [draft]="draft.ticks()" (draftChange)="draft.ticks.set($event)" [area]="draft.area()" (areaChange)="draft.area.set($event)" [barangayRole]="draft.details().scope === 'barangay'" [roleOffice]="draft.details().office" [locked]="saving()" [superAdminOnly]="!isSuperAdmin()" />
        </section>
        <section class="card stack">
          <h2 class="sr-only">Review</h2>
          <!-- The same parts as the role's own page, each with Change to go back to its step (owner, 19 Dec 2026). -->
          <dl class="sum">
            @for (s of review(); track s.step) {
              <div><dt>{{ s.step }}</dt><dd>{{ s.text }}</dd><button type="button" class="btn small" [attr.aria-label]="'Change ' + s.step" [disabled]="saving()" (click)="toStep(s.step)">Change</button></div>
            }
          </dl>
          @if (watch().length) { <ul class="watch" aria-label="Look at this before you create it">@for (w of watch(); track $index) { <li>{{ w }}</li> }</ul> }
          <p class="hint">{{ mayGiveTo() ? 'Nobody has it yet: right after Create role you choose who gets it.' : 'Nobody has it yet. Whoever may give roles gives it to people afterwards.' }}</p>
          @if (error()) { <p class="note bad" role="alert">{{ error() }}</p> }
        </section>
        <a pagerFirst class="btn" routerLink="/access/roles">Cancel</a>
        <button pagerLast type="button" class="btn primary" [disabled]="!!missing() || saving()" (click)="create()">{{ saving() ? 'Creating…' : 'Create role' }}</button>
        <span pagerNote>{{ missing() }}</span>
      </app-page-parts>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .stack { gap: var(--s-3); }
    p { margin: 0; overflow-wrap: anywhere; }
    .hint { color: var(--muted); font-size: var(--fs-sm); }
    .hint.warn, .watch { color: var(--gold-800); }
    .from { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--s-2) var(--s-3); padding-bottom: var(--s-3); border-bottom: 1px solid var(--line); }
    .two { display: inline-flex; flex-wrap: wrap; gap: var(--s-2); }
    .from .hint { align-self: center; }
    .from:has(.hint) { align-items: center; }
    .from .note { flex: 1 1 100%; }
    .start { flex: 1 1 20rem; max-width: 36rem; display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .start select { min-height: var(--ctl); width: 100%; min-width: 0; padding: 0 var(--s-3); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); color: var(--ink); font: inherit; font-size: var(--fs-md); text-overflow: ellipsis; }
    dl.sum { display: flex; flex-direction: column; gap: var(--s-2); margin: 0; }
    dl.sum div { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: var(--s-3); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); }
    dl.sum dt { grid-column: 1; font-size: var(--fs-sm); color: var(--muted); }
    dl.sum dd { grid-column: 1; margin: 0; font-weight: 500; overflow-wrap: anywhere; }
    dl.sum .btn { grid-column: 2; grid-row: 1 / span 2; }
    .watch { margin: 0; padding: var(--s-2) var(--s-3) var(--s-2) var(--s-6); border-radius: var(--r-md); background: var(--gold-50); font-size: var(--fs-sm); }
    .watch li { overflow-wrap: anywhere; }
  `,
})
export class RoleNew {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly rolesApi = inject(RolesApi);
  private readonly officeApi = inject(OfficeAccessApi);
  private readonly perms = inject(AdminPermissionsApi);
  private readonly coord = inject(CoordinationApi);
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly abort = new AbortController();
  protected readonly accessTab = tabByKey('access')!;
  protected readonly toList = { label: 'Roles', link: '/access/roles' };
  private readonly parts = viewChild(PageParts);

  readonly roles = signal<RoleRecord[]>([]);
  private readonly deleted = signal<RoleRecord[]>([]);
  /** The roles couldn't be read: nothing to start from, and nothing to compare the title with. */
  protected readonly unread = signal(false);
  protected readonly sectionsProblem = signal<'denied' | 'failed' | ''>('');
  private readonly barangays = signal<readonly { id: string; name: string }[]>([]);
  readonly draft = new RoleDraft();
  /** The role it was started from. */
  protected readonly from = signal('');
  protected readonly open = signal('');
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  private made = false;

  private readonly viewingAs = computed(() => !!this.access.viewingAs());
  /** The server makes a role only for Grant on Permissions, and for someone who works for the whole town (`createRole`). */
  protected readonly mayGive = computed(
    () =>
      !this.viewingAs() &&
      can(this.access.current(), 'access', 'Permissions', 'Grant') &&
      (this.access.current().superAdmin || this.access.current().scope === 'lgu'),
  );
  /** Giving it to people afterwards also takes something off them, and needs Admin users to choose from. */
  protected readonly mayGiveTo = computed(
    () =>
      this.mayGive() &&
      can(this.access.current(), 'access', 'Permissions', 'Revoke') &&
      canOpenSub(this.access.current(), 'access', 'admin-users'),
  );
  protected readonly isSuperAdmin = computed(() => !!this.access.signedIn()?.superAdmin && !this.viewingAs());

  /** What the route, the menu and signing out ask before it is lost (R2). */
  readonly typed = typedWork({
    read: () => ({
      details: this.draft.details(),
      ticks: this.draft.ticks().tabs,
      area: this.draft.area(),
      offices: this.draft.offices(),
    }),
    write: (v) => {
      this.draft.details.set(v.details);
      this.draft.ticks.set({ scope: 'lgu', tabs: v.ticks });
      this.draft.area.set(v.area);
      this.draft.offices.set(v.offices);
    },
    saved: () => this.made,
    key: () => 'role:new',
    ask: 'This role isn’t created yet. Leave and lose what you filled in?',
  });

  protected readonly sources = computed(() => this.roles().filter((r) => opensSections(r.grant).length));
  protected readonly isFor = roleIsFor;
  protected readonly officeNames = computed(() => this.draft.officeList().map((o) => o.name));
  protected readonly groupNames = computed(() => [...new Set(this.roles().map((r) => r.group))].filter(Boolean).sort());
  private readonly placeNames = computed(
    () => new Map([...this.draft.officeList(), ...this.barangays()].map((x) => [x.id, x.name] as const)),
  );
  protected readonly titleWrong = computed(() => titleProblem(this.draft.details().title, this.roles(), this.deleted()));
  protected readonly money = computed(() => moneyWords({ grant: this.draft.ticks().tabs }, this.roles()));

  /** The first thing that is still needed, and the step it belongs to. */
  private readonly need = computed<{ step: Step; text: string } | null>(() => {
    const d = this.draft,
      v = d.details(),
      a = d.area();
    if (!v.title.trim()) return { step: 'Details', text: 'Still needed: a title, in Details.' };
    if (this.titleWrong()) return { step: 'Details', text: this.titleWrong() };
    const miss = officesMissing(d.offices(), d.ticks().tabs, v.office, d.officeList());
    if (miss?.why === 'list') return { step: 'Offices', text: 'Still needed: at least one office, in Offices.' };
    if (miss?.why === 'own')
      return {
        step: 'Offices',
        text: 'Still needed: an office from the list in Details, or another choice than "Its own office" in Offices.',
      };
    if (miss) return { step: 'Offices', text: `Still needed: whose records they see in ${miss.section}, in Offices.` };
    if (d.seesContacts() && a && !a.lgu && !a.office_ids.length)
      return { step: 'Emergency contacts', text: 'Still needed: at least one office, in Emergency contacts.' };
    return null;
  });
  protected readonly missing = computed(() => this.need()?.text ?? '');
  protected readonly detailsNeed = computed(() => (this.need()?.step === 'Details' ? this.need()!.text : ''));
  /**
   * Next stays on a step until what it needs is there (owner, 19 Dec 2026: every step, not only Details). What is still needed
   * is said beside Next, so it goes away as soon as it is there.
   */
  protected readonly leave = async (forward: boolean, from = '') => {
    const need = this.need();
    return !forward || !need || STEPS.indexOf(need.step) > STEPS.indexOf(from as Step);
  };
  protected toStep(step: string) {
    this.parts()?.show(step);
  }

  protected readonly review = computed<{ step: Step; text: string }[]>(() => {
    const d = this.draft,
      v = d.details(),
      tabs = d.ticks().tabs;
    return [
      {
        step: 'Details',
        text: [
          v.title.trim() || 'No title yet',
          v.office.trim() || 'no office',
          v.level,
          v.scope === 'barangay' ? "only each person's own barangays" : 'whole LGU',
        ].join(', '),
      },
      { step: 'What this role can do', text: opensWithPages(tabs) },
      {
        step: 'Offices',
        text: roleOfficesText(d.offices(), tabs, v.office, (id) => this.placeNames().get(id) ?? 'an office', d.officeList()),
      },
      {
        step: 'Emergency contacts',
        text: roleContactsText({ office: v.office, scope: v.scope, grant: tabs, contacts: d.area() }, this.placeNames()),
      },
    ];
  });
  /** What is allowed and still worth a second look: it never stops Create (R21, R6). */
  protected readonly watch = computed(() => {
    const tabs = this.draft.ticks().tabs,
      c = this.draft.catalog();
    if (!opensSections(tabs).length) return ['This role opens nothing yet: whoever gets it can sign in, but sees nothing.'];
    return [...(c ? accessGaps(accessSections(c), tabs, 'this role').map((g) => g.text) : []), this.money()].filter(Boolean);
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.abort.abort());
    void this.load();
    void this.readSections();
    void this.readPlaces();
  }
  protected async load() {
    this.unread.set(false);
    try {
      const [list, gone] = await Promise.all([
        this.rolesApi.list(this.abort.signal),
        this.rolesApi.removed(this.abort.signal).then(
          (r) => r.items.filter((x) => x.deleted_at),
          () => [],
        ),
      ]);
      this.roles.set([...list.items].sort((a, b) => a.title.localeCompare(b.title)));
      this.deleted.set(gone);
    } catch {
      if (!this.abort.signal.aborted) this.unread.set(true);
      return;
    }
    // "Make a copy" on a role's page names the role to start from. What was typed before the session ended counts more.
    if (this.typed.bringBack()) this.toasts.info('What you filled in before is back. Check it, then create the role.');
    else if (this.onlyTitle()) this.startFrom(this.route.snapshot.queryParamMap.get('from') ?? '');
  }
  /** Nothing is filled in yet but a title, which a copy leaves as it is: it was typed while the roles were still being read. */
  private onlyTitle(): boolean {
    const d = this.draft,
      { title, basis } = d.details();
    return (
      !d.taken() &&
      !d.area() &&
      !d.offices() &&
      !Object.keys(d.ticks().tabs).length &&
      JSON.stringify(d.details()) === JSON.stringify({ ...emptyDetails(), title, basis })
    );
  }
  protected async readSections() {
    this.sectionsProblem.set('');
    try {
      this.draft.useCatalog(await this.perms.catalog(this.abort.signal));
    } catch (e) {
      if (!this.abort.signal.aborted) this.sectionsProblem.set(e instanceof ApiError && e.status === 403 ? 'denied' : 'failed');
    }
  }
  /** Office names from a list this person can read (no refused Coordination directory read, live test 19 Dec 2026), and barangays. */
  protected async readPlaces() {
    this.draft.officesRead.update((x) => (x === 'failed' ? 'reading' : x));
    const [offices, barangays] = await Promise.all([
      this.officeApi.officeChoices(this.access.current(), this.abort.signal).catch(() => null),
      this.coord.barangays(this.abort.signal).then(
        (b) => b.items,
        () => [],
      ),
    ]);
    this.draft.useOffices(offices);
    this.barangays.set(barangays);
  }

  protected startFrom(key: string) {
    const from = this.sources().find((r) => r.key === key);
    // Another choice starts again from what stood there before the first one.
    if (this.draft.taken()) this.keepTitle(() => this.draft.taken()!.undo());
    this.from.set(from?.key ?? '');
    if (from) this.draft.takeOver(from, true);
  }
  protected undo() {
    this.keepTitle(() => this.draft.taken()?.undo());
    this.from.set('');
  }
  /** The title is never taken over, so it isn't undone either. */
  private keepTitle(change: () => void) {
    const { title, basis } = this.draft.details();
    change();
    this.draft.details.update((d) => ({ ...d, title, basis }));
  }

  async create() {
    if (this.missing() || this.saving()) return;
    const d = this.draft,
      v = d.details(),
      body: Parameters<RolesApi['create']>[0] = {
        key: freeRoleKey(
          v.title,
          [...this.roles(), ...this.deleted()].map((r) => r.key),
        ),
        title: v.title.trim(),
        office: v.office.trim(),
        group: v.group.trim(),
        level: v.level,
        scope: v.scope,
        basis: v.basis.trim(),
        note: v.note.trim() || null,
        grant: d.ticks().tabs,
        contacts: d.seesContacts() ? sortedArea(d.area()) : null,
        offices: d.full(d.offices()),
      };
    this.saving.set(true);
    this.error.set('');
    try {
      this.done(await this.rolesApi.create(body));
    } catch (e) {
      if (!this.abort.signal.aborted) await this.notMade(body, e);
    } finally {
      this.saving.set(false);
    }
  }
  private done(made: RoleRecord) {
    this.made = true;
    this.toasts.success(`The role ${made.title} is made.`);
    void this.router.navigate(['/access/roles'], {
      queryParams: this.mayGiveTo() ? { id: made.key, tab: 'people', give: 'new' } : { id: made.key },
      replaceUrl: true,
    });
  }
  /** Looked up before it is told: after a lost answer the role may be there, and it must not be made twice (R3). */
  private async notMade(body: Parameters<RolesApi['create']>[0], e: unknown) {
    const double = e instanceof ApiError && e.code === 'DUPLICATE';
    if (!double && !noAnswer(e)) {
      this.error.set(describeError(e, LABELS));
      return;
    }
    const now = await this.rolesApi.list(this.abort.signal).then(
      (r) => r.items,
      () => null,
    );
    if (this.abort.signal.aborted) return;
    const there = now?.find((r) => r.key === body.key);
    if (there && RoleDraft.holds(there, body)) return this.done(there);
    if (now) this.roles.set([...now].sort((a, b) => a.title.localeCompare(b.title)));
    if (double) this.error.set('There is already a role with this title. Choose another title, in Details.');
    else
      this.error.set(
        now
          ? 'The role isn’t created yet: no answer came back. What you filled in is still here, so press Create role again.'
          : 'We don’t know if the role was created: no answer came back. Press Create role again: it is never made twice.',
      );
  }
}
