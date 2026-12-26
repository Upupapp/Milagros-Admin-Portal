import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ACCESS_CHANGE_SHOWS, AccessService, can, canOpenSub, notMyStaff } from '../../core/access';
import { AdminPermissionsApi, PermissionCatalog, PermissionUserDetail } from '../../core/admin-permissions-api';
import { ApiError, describeError } from '../../core/api-client';
import { contactActions } from '../../core/contacts-access';
import { isVersionConflict } from '../../core/content-api';
import { CoordinationApi } from '../../core/coordination-api';
import { DidNote } from '../../core/did-note';
import { tabByKey } from '../../core/nav';
import { NavHistory } from '../../core/nav-history';
import { DomainSpec, OfficeDomain, domainSpec, hasFunction } from '../../core/office-access-api';
import { fillContactsFromRole } from '../../core/office-fill';
import { listed } from '../../core/office-needs';
import { AccessPart, accessParts, accessSections, partText } from '../../core/page-actions';
import {
  GrantDraft,
  catalogueUnknowns,
  permissionDiff,
  rebased,
  staysWithin,
  withPart,
  withoutUnknowns,
} from '../../core/permission-draft';
import { RoleRecord, RolesApi } from '../../core/roles-api';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import { PageFrame } from '../page-frame';
import { GrantEditor, accessLines, withoutRepeats } from './grant-editor';
import { ConfirmDialog, ListState } from './live-bits';
import { PersonContacts, PersonContactsView } from './person-contacts';
import { OfficeRow, PersonOffices, PersonOfficesView } from './person-offices';
import { PersonReviews } from './person-reviews';
import { SaveEnd, SavePart, lookUp, savePart } from './person-save';
import { PERSON_PATH, PersonTab, PersonTabs } from './person-tabs';
import { SaveBar, WaitingPart } from './save-bar';

type Tabs = GrantDraft['tabs'];
const NOTHING: GrantDraft = { scope: [], tabs: {} };
/** Working on relief needs more than the tick: a program, a warehouse and a relief review (P12). */
const RELIEF_WORK = ['Approve relief', 'Release relief', 'Distribute relief', 'Receive relief'];
const worksOnRelief = (tabs: Tabs) =>
  !!tabs['sakuna']?.subs.includes('relief-and-logistics') &&
  !!tabs['sakuna'].items['Relief & logistics']?.some((a) => RELIEF_WORK.includes(a));
const seesContacts = (tabs: Tabs) => contactActions(tabs).includes('View');
const lists = (rows: readonly OfficeRow[]) => (rows.length === 1 ? 'its list stays empty' : 'their lists stay empty');
const labels = (rows: readonly OfficeRow[]) => listed(rows.map((r) => r.d.label));
const few = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const sentences = (...all: string[]) => all.filter(Boolean).join(' ');

/** Something a tick needs before it works, and the button that does it. */
interface Need {
  key: string;
  text: string;
  button?: string;
  run?: () => void;
  /** Reading it again: also for someone who may only look. */
  again?: boolean;
  /** Good to know, but nothing to do about it here: a save doesn't wait on the page for it. */
  info?: boolean;
}

/**
 * One staff member: one page, one Save (owner's polish of Administration, 26 Dec 2026). What they can do, their offices and
 * their emergency contacts are tabs of it, so what belongs together is ticked together, and nothing of it is lost on the
 * way: the bar at the bottom says what isn't saved, and the page asks before it is left.
 */
@Component({
  selector: 'app-live-permissions',
  imports: [
    ConfirmDialog,
    DidNote,
    GrantEditor,
    ListState,
    PageFrame,
    PersonContactsView,
    PersonOfficesView,
    PersonTabs,
    RouterLink,
    SaveBar,
  ],
  templateUrl: './permissions.html',
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    p { margin: 0; }
    a { color: var(--brand-700); font-weight: 500; }
    .who { display: none; color: var(--white); font-size: var(--fs-sm); }
    .needs { display: flex; flex-direction: column; padding-top: var(--s-2); padding-bottom: var(--s-2); }
    .needs h2 { margin: 0; padding: var(--s-1) 0; font-size: var(--fs-md); font-weight: 600; }
    .rw { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-3); min-height: var(--ctl); padding: var(--s-1) 0; }
    .rw + .rw { border-top: 1px solid var(--line); }
    .rw > span, .rw > label { flex: 1 1 16rem; min-width: 0; overflow-wrap: anywhere; }
    .rw > label { display: flex; align-items: flex-start; gap: var(--s-2); cursor: pointer; }
    .rw input { flex: none; width: 18px; height: 18px; min-height: 0; margin: var(--s-0) 0 0; accent-color: var(--brand); }
    .rw b { font-weight: 500; }
    .rw.one { padding-left: var(--s-4); font-size: var(--fs-sm); }
    .bad { color: var(--rose); }
    @media (max-width: 600px) { .who { display: block; } }
  `,
})
export class LivePermissionsPage {
  protected readonly accessTab = tabByKey('access')!;
  private readonly api = inject(AdminPermissionsApi);
  private readonly rolesApi = inject(RolesApi);
  private readonly coord = inject(CoordinationApi);
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly history = inject(NavHistory);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  // The address: whose page, which tab, and the Sakuna section someone came for.
  private readonly asked = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly person = computed(() => this.asked().get('person')?.trim() ?? '');
  protected readonly tab = computed<PersonTab>(() => {
    const t = this.asked().get('tab');
    return t === 'offices' || t === 'contacts' ? t : 'access';
  });
  protected readonly domain = computed<OfficeDomain | ''>(() => domainSpec(this.asked().get('domain') as OfficeDomain)?.key ?? '');

  // What was read.
  protected readonly state = signal<'reading' | 'ok' | 'gone' | 'failed'>('reading');
  /** Why this person couldn't be read. */
  protected readonly error = signal('');
  protected readonly catalog = signal<PermissionCatalog | null>(null);
  protected readonly target = signal<PermissionUserDetail | null>(null);
  protected readonly role = signal<RoleRecord | null>(null);
  protected readonly roleState = signal<'none' | 'reading' | 'ok' | 'gone' | 'closed' | 'failed'>('none');
  private shown = { viewer: '', person: '' };
  private epoch = 0;
  private controller = new AbortController();

  // What is changed here.
  protected readonly draft = signal<GrantDraft>(NOTHING);
  /** The section of the tick list that is open. */
  protected readonly section = signal('');
  protected readonly sections = computed(() => {
    const c = this.catalog();
    return c ? accessSections(c) : [];
  });
  /** As it is saved, without what the portal no longer has: that goes off by itself with the next save. */
  protected readonly saved = computed<GrantDraft>(() => {
    const t = this.target(),
      c = this.catalog();
    return t && c ? withoutUnknowns({ scope: t.scope, tabs: t.person.tabs }, c) : NOTHING;
  });
  private readonly gone = computed(() => {
    const t = this.target(),
      c = this.catalog();
    if (!t || !c) return [];
    const lost = catalogueUnknowns({ scope: t.scope, tabs: t.person.tabs }, c);
    return withoutRepeats(accessLines(lost, c, () => false)).map((l) => l.replace(/ \(no longer in the portal\)$/, ''));
  });
  private readonly diff = computed(() => permissionDiff(this.saved(), this.draft()));
  private readonly given = computed(() => accessParts(this.sections(), this.diff().added));
  private readonly taken = computed(() => accessParts(this.sections(), this.diff().removed));
  private readonly ticked = computed(() => this.diff().added.length + this.diff().removed.length > 0);

  // Who may do what here.
  /** The list of staff comes from Admin users; someone with Permissions only is told so once. */
  protected readonly gate = computed(() => {
    const p = this.access.current();
    return canOpenSub(p, 'access', 'admin-users') && can(p, 'access', 'Admin users', 'View')
      ? ''
      : 'You can\'t open this page yet. It needs "Admin users" among what you can do: the list of staff comes from there. Ask the Super Admin if you need it.';
  });
  protected readonly self = computed(() => {
    const id = this.target()?.person_id;
    return !!id && (id === this.access.signedIn()?.id || id === this.access.current().id);
  });
  /** Why nothing can be changed here; '' when it can. */
  protected readonly why = computed(() => {
    const t = this.target(),
      may = this.catalog()?.capabilities;
    if (!t || !may) return '';
    if (t.super_admin) return 'The Super Admin can do everything; there is nothing to set.';
    if (this.access.viewingAs()) return 'You are seeing the portal as someone else. Go back to your own view to change people.';
    if (this.self()) return 'This is your own account. Another administrator changes it.';
    if (!may.grant && !may.revoke) return 'You can look only. Ask the Super Admin if you need to change this.';
    return notMyStaff(this.access.current(), t.scope);
  });
  private readonly mayChange = computed(() => !!this.target() && !this.why());
  /** Grant gives, Revoke takes away. */
  protected readonly canToggle = (on: boolean) => {
    const may = this.catalog()?.capabilities;
    return !!may && (on ? may.revoke : may.grant);
  };
  /** Relief reviews are managed by the same people; the Super Admin has a review of their own. */
  protected readonly mayReview = computed(() => {
    const t = this.target(),
      me = this.access.signedIn(),
      may = this.catalog()?.capabilities;
    if (!t || !me || !may || this.access.viewingAs() || !(may.grant || may.revoke)) return false;
    return t.super_admin ? !!me.superAdmin && this.self() : !this.self();
  });

  protected readonly offices = new PersonOffices({
    who: () => this.target(),
    saved: () => this.saved().tabs,
    ticked: () => this.draft().tabs,
    role: () => this.role(),
    mayChange: () => this.mayChange(),
  });
  protected readonly contacts = new PersonContacts({ who: () => this.target(), ticked: () => this.draft().tabs });
  protected readonly reviews = new PersonReviews();

  // The green top. Until the name is read it says what all the tabs are about, not the first one (26 Dec 2026).
  protected readonly title = computed(() => this.target()?.name ?? 'Staff member');
  /** "MSWDO Staff · Whole LGU". */
  protected readonly about = computed(() => {
    const t = this.target();
    if (!t) return '';
    const places = t.scope === 'lgu' ? 'Whole LGU' : t.scope.length > 3 ? few(t.scope.length, 'barangay') : listed(t.scope);
    return [t.role, places || 'No barangay yet', ...(t.disabled_at ? ['Account turned off'] : [])].join(' · ');
  });
  /** Back to where they came from: the page of everybody's offices, a relief request; else the person in Admin users. */
  protected readonly back = computed(() => {
    const page = this.elsewhere();
    if (page) return page;
    const person = this.target()?.person_id ?? this.person();
    return this.gate()
      ? null
      : { label: 'Admin users', link: '/access/admin-users', query: (person ? { person } : {}) as Record<string, string> };
  });
  private readonly elsewhere = computed(() => {
    const p = this.history.previous(),
      [path, asked = ''] = (p?.url ?? '/').split('#')[0].split('?'),
      query: Record<string, string> = {};
    if (!p || path === '/' || path.startsWith('/access/admin-users') || path === PERSON_PATH) return null;
    new URLSearchParams(asked).forEach((v, k) => (query[k] = v));
    return { label: p.title, link: path, query };
  });

  // What differs from the role, and what is still missing.
  protected readonly base = computed<GrantDraft | null>(() => {
    const r = this.role(),
      c = this.catalog();
    return r && c ? withoutUnknowns({ scope: 'lgu', tabs: r.grant }, c) : null;
  });
  private readonly differs = computed(() => {
    const base = this.base();
    return base ? permissionDiff({ ...base, scope: 'lgu' }, { ...this.draft(), scope: 'lgu' }) : { added: [], removed: [] };
  });
  protected readonly extra = computed(() => accessParts(this.sections(), this.differs().added));
  protected readonly less = computed(() => accessParts(this.sections(), this.differs().removed));
  protected readonly differText = computed(() =>
    [this.extra().length ? this.extra().length + ' extra' : '', this.less().length ? this.less().length + ' taken away' : '']
      .filter(Boolean)
      .join(', '),
  );
  protected readonly differOpen = signal(false);
  protected readonly part = partText;
  private withoutOrBack(p: AccessPart, on: boolean): GrantDraft {
    return withPart(this.draft(), p, on, on ? this.base() : this.saved());
  }
  protected readonly mayPart = (p: AccessPart, on: boolean) =>
    this.mayChange() &&
    staysWithin(this.saved(), this.draft(), this.withoutOrBack(p, on), { give: this.canToggle(false), take: this.canToggle(true) });
  protected putPart(p: AccessPart, on: boolean) {
    if (this.mayPart(p, on)) this.draft.set(this.withoutOrBack(p, on));
  }

  /** The sections whose offices only the Super Admin sees and sets, that open between these two; none for the Super Admin. */
  private superSections(from: Tabs, to: Tabs): string[] {
    const opens = (tabs: Tabs, d: DomainSpec) => hasFunction({ superAdmin: false, tabs }, d);
    return this.offices
      .hidden()
      .filter((d) => opens(to, d) && !opens(from, d))
      .map((d) => d.label);
  }
  /** Such a section is given (P21). */
  private readonly superOnly = computed(() => {
    const names = this.superSections(this.saved().tabs, this.draft().tabs);
    return names.length
      ? `Only the Super Admin sets the offices for ${listed(names)}. Ask them to, or ${names.length === 1 ? 'its list stays' : 'their lists stay'} empty.`
      : '';
  });
  /** Such a section is taken away: its offices stay, and count again on the day it is given back. */
  private readonly superKeeps = computed(() => {
    const names = this.superSections(this.draft().tabs, this.saved().tabs);
    return names.length ? `Any offices they have for ${listed(names)} stay set until the Super Admin takes them off.` : '';
  });
  protected readonly needs = computed<Need[]>(() => {
    const t = this.target();
    if (!t || t.super_admin || this.state() !== 'ok') return [];
    return [...(t.disabled_at ? [] : this.officeNeeds()), ...this.reliefNeeds(), ...this.otherNeeds()];
  });
  private officeNeeds(): Need[] {
    const may = this.offices.may(),
      empty = this.offices.empty(),
      fill = may ? empty.filter((r) => r.role.length) : [],
      rest = empty.filter((r) => !fill.includes(r)),
      byOffice = new Map<string, OfficeRow[]>(),
      unread = this.offices.rows().filter((r) => r.opens && r.state === 'failed'),
      out: Need[] = [];
    for (const r of fill) {
      const office = this.offices.officeWords(r, r.role);
      byOffice.set(office, [...(byOffice.get(office) ?? []), r]);
    }
    for (const [office, rows] of byOffice)
      out.push({
        key: 'office ' + office,
        text: `${labels(rows)}: no office yet, so ${lists(rows)}.`,
        button: 'Give them ' + office,
        run: () => rows.forEach((r) => this.offices.choose(r, 'role')),
      });
    if (rest.length)
      out.push({
        key: 'offices',
        text: `${labels(rest)}: no office yet, so ${lists(rest)}.`,
        ...(may ? { button: 'Choose an office', run: () => this.go('offices', rest[0].d.key) } : {}),
      });
    if (this.superOnly()) out.push({ key: 'super', text: this.superOnly() });
    if (unread.length)
      out.push({
        key: 'unread',
        text: `Their offices for ${labels(unread)} couldn't be read.`,
        button: 'Try again',
        again: true,
        run: () => unread.forEach((r) => void this.offices.readOne(r.d.key)),
      });
    return out;
  }
  private reliefNeeds(): Need[] {
    const tabs = this.draft().tabs,
      out: Need[] = [];
    if (!worksOnRelief(tabs)) return out;
    const programs = Object.values(tabs['tulong']?.items ?? {}),
      row = this.offices.row('relief');
    if (!programs.some((a) => a.includes('View') && a.includes('Approve')))
      out.push({
        key: 'program',
        text: 'To decide or hand out relief they also need View and Approve on a program, under Tulong.',
        button: 'Show Tulong',
        run: () => this.showSection('tulong'),
      });
    if (row?.state === 'ok' && row.want.office_ids.length && !row.want.extra?.length)
      out.push({
        key: 'warehouse',
        text: 'No warehouse is chosen for them, so they have no goods to hand out.',
        ...(this.offices.may() ? { button: 'Choose a warehouse', run: () => this.go('offices', 'relief') } : {}),
      });
    if (this.reviews.state() === 'ok' && !this.reviews.active().length)
      out.push({
        key: 'review',
        text: "No relief review is set for them, so they can't work on any request.",
        button: 'Set one',
        run: () => void this.router.navigate(['/access/admin-users', this.target()!.person_id, 'relief-intake-assignments']),
      });
    return out;
  }
  private otherNeeds(): Need[] {
    const out: Need[] = [],
      gone = this.gone();
    // Emergency contacts ticked just now: their role's contacts come along with the save, so nothing is missing yet.
    if (this.contacts.empty() && seesContacts(this.saved().tabs) && this.tab() !== 'contacts')
      out.push({
        key: 'contacts',
        text: 'No emergency contacts are chosen for them, so that list stays empty.',
        ...(this.contacts.may() ? { button: 'Choose contacts', run: () => this.go('contacts') } : {}),
      });
    if (this.roleState() === 'failed')
      out.push({
        key: 'role',
        text: "What their role gives couldn't be read, so nothing is marked as extra.",
        button: 'Try again',
        again: true,
        info: true,
        run: () => void this.readRole(),
      });
    if (this.roleState() === 'gone')
      out.push({
        key: 'role',
        text: 'Their role is no longer in the list. Give them another one on their page in Admin users.',
        info: true,
      });
    if (gone.length)
      out.push({
        key: 'gone',
        text: `No longer in the portal: ${gone.join('; ')}. ${gone.length === 1 ? 'It goes' : 'They go'} off with the next save.`,
        info: true,
      });
    return out;
  }

  // P25: what would stay behind when a section goes.
  private readonly reviewsStay = computed(
    () =>
      this.reviews.active().length > 0 &&
      this.reviews.mayTake() &&
      !worksOnRelief(this.draft().tabs) &&
      (this.reviews.leaving() || worksOnRelief(this.saved().tabs)),
  );
  protected readonly along = computed(() => {
    const rows = this.offices.along(),
      n = this.reviewsStay() ? this.reviews.active().length : 0;
    return listed([...(rows.length ? [`their offices for ${labels(rows)}`] : []), ...(n ? [few(n, 'relief review')] : [])]);
  });
  private readonly reviewsGo = computed(() => this.offices.takeAlong() && this.reviewsStay());

  // The bar.
  protected readonly saving = signal(false);
  protected readonly note = signal('');
  /** No answer came to this part, and what is saved couldn't be read either: "Check now" looks again. */
  protected readonly lost = signal<SavePart | null>(null);
  protected readonly waits = computed(() =>
    [
      this.given().length ? this.given().length + ' to give' : '',
      this.taken().length ? this.taken().length + ' to take away' : '',
      this.offices.waits(),
      this.contacts.waits(),
      this.reviewsGo() ? few(this.reviews.active().length, 'relief review') + ' to take off' : '',
    ]
      .filter(Boolean)
      .join(', '),
  );
  /**
   * Nothing is changed while it is saved, nor while nobody knows whether it was: "Check now" may put what is saved in its
   * place. Only while there is a bar, as Check now stands in it.
   */
  protected readonly busy = computed(() => this.saving() || (!!this.lost() && !!this.waits()));
  /** Why the last save stopped; gone as soon as nothing waits any more. */
  protected readonly problem = linkedSignal({ source: () => !!this.waits(), computation: () => '' });
  protected readonly parts = computed<WaitingPart[]>(() =>
    [
      { title: 'To give', lines: this.given().map(partText) },
      { title: 'To take away', lines: this.taken().map(partText) },
      { title: 'Offices', lines: this.offices.lines() },
      { title: 'Emergency contacts', lines: this.contacts.lines() },
      { title: 'Relief reviews to take off', lines: this.reviewsGo() ? this.reviews.active().map((a) => this.reviewName(a)) : [] },
    ].filter((p) => p.lines.length),
  );
  protected readonly unsaved = computed<PersonTab[]>(() => [
    ...(this.ticked() ? (['access'] as const) : []),
    ...(this.offices.changed().length ? (['offices'] as const) : []),
    ...(this.contacts.changed() ? (['contacts'] as const) : []),
  ]);
  protected readonly off = computed(() => (this.lost() ? 'First see whether the last save arrived.' : this.contacts.off()));
  private reviewName = (a: { scope: { kind: 'program'; program: { label: string } } | { kind: 'tulong_overall' } }) =>
    a.scope.kind === 'program' ? a.scope.program.label : 'All programs';

  /** The one question before this page is left: it covers the ticks, the offices and the emergency contacts. */
  readonly typed = typedWork({
    read: () => ({ tabs: this.draft().tabs, offices: this.offices.touched(), contacts: this.contacts.mine() }),
    ask: () => `Leave without saving? For ${this.target()?.name ?? 'this person'} ${this.waits()} would be lost.`,
    saved: () => !this.waits(),
    key: () => 'person:' + (this.target()?.person_id ?? ''),
    write: (all) => {
      this.draft.update((d) => ({ ...d, tabs: all.tabs }));
      this.offices.touched.set(all.offices);
      this.contacts.mine.set(all.contacts);
      if (all.contacts) void this.contacts.read();
    },
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller.abort();
    });
    // Someone else in the address, another account signed in, or "see the portal as": read for that.
    const viewer = computed(() =>
      JSON.stringify([this.access.signedIn()?.id, this.access.current().id, !!this.access.viewingAs(), this.gate()]),
    );
    effect(() => {
      const who = viewer(),
        person = this.person();
      untracked(() => this.arrive(who, person));
    });
    effect(() => {
      if (this.state() !== 'ok') return;
      const tab = this.tab(),
        keys = this.offices.toRead(tab === 'offices'),
        relief = this.mayReview() && (worksOnRelief(this.saved().tabs) || worksOnRelief(this.draft().tabs)),
        person = this.target()?.person_id ?? '';
      untracked(() => {
        this.offices.read(keys);
        if (tab === 'offices' && keys.length) void this.offices.readPlaces();
        if (tab === 'contacts') void this.contacts.read();
        if (relief) void this.reviews.read(person);
      });
    });
  }

  private arrive(viewer: string, person: string) {
    const was = this.shown,
      same = viewer === was.viewer;
    if (same && was.person && (person === was.person || person === this.target()?.person_id)) return;
    if (same && was.person && !this.typed.leave()) {
      // They stay: the address goes back to the person whose page this is.
      const queryParams = { person: was.person, ...(this.tab() === 'access' ? {} : { tab: this.tab() }) };
      void this.router.navigate([], { relativeTo: this.route, queryParams, replaceUrl: true });
      return;
    }
    // Signed out, or another account: what was ticked is held for whoever ticked it (`typed` brings it back to them).
    if (!same) this.typed.keep();
    this.shown = { viewer, person };
    void this.load();
  }
  protected async load(): Promise<void> {
    const epoch = ++this.epoch,
      person = this.shown.person;
    this.controller.abort();
    this.controller = new AbortController();
    this.target.set(null);
    this.draft.set(NOTHING);
    this.role.set(null);
    this.roleState.set('none');
    this.section.set('');
    this.differOpen.set(false);
    for (const s of [this.note, this.problem, this.question]) s.set('');
    this.lost.set(null);
    this.saving.set(false);
    for (const s of [this.offices, this.contacts, this.reviews]) s.start();
    this.typed.settled();
    if (this.gate() || !person) return;
    this.state.set('reading');
    try {
      const [catalog, user] = await Promise.all([this.api.catalog(this.controller.signal), this.api.user(person, this.controller.signal)]);
      if (epoch !== this.epoch) return;
      this.catalog.set(catalog);
      this.take(user);
      this.state.set('ok');
    } catch (e) {
      if (epoch !== this.epoch) return;
      const code = e instanceof ApiError ? e.code : '';
      this.error.set(code === 'PERMISSION_CATALOG_UNAVAILABLE' ? "The list of what can be given couldn't be read." : describeError(e));
      this.state.set(e instanceof ApiError && e.status === 404 ? 'gone' : 'failed');
      return;
    }
    this.typed.settled();
    if (this.typed.bringBack()) this.note.set('What you ticked before is back. It is not saved yet.');
    // An address with the account's own number still works; the tabs go on with the person's.
    const id = this.target()!.person_id;
    if (id !== person) {
      this.shown = { ...this.shown, person: id };
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { person: id },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  }
  /** What the server says about this person now; the ticks start from there. */
  private take(user: PermissionUserDetail) {
    const role = this.target()?.role_key;
    this.target.set(user);
    this.draft.set(structuredClone(this.saved()));
    if (role === undefined || role !== user.role_key) void this.readRole();
  }
  private async readRole(): Promise<void> {
    const key = this.target()?.role_key,
      me = this.access.current(),
      epoch = this.epoch;
    this.role.set(null);
    if (!key) return this.roleState.set('none');
    if (!canOpenSub(me, 'access', 'roles') || !can(me, 'access', 'Roles', 'View')) return this.roleState.set('closed');
    this.roleState.set('reading');
    try {
      const role = await this.rolesApi.get(key, this.controller.signal);
      if (epoch !== this.epoch || this.target()?.role_key !== key) return;
      this.role.set(role);
      this.roleState.set('ok');
    } catch (e) {
      if (epoch !== this.epoch || this.target()?.role_key !== key) return;
      const status = e instanceof ApiError ? e.status : 0;
      this.roleState.set(status === 404 ? 'gone' : status === 403 ? 'closed' : 'failed');
    }
  }

  // Around the page.
  private go(tab: PersonTab, domain?: OfficeDomain) {
    const queryParams = { person: this.target()!.person_id, ...(tab === 'access' ? {} : { tab }), ...(domain ? { domain } : {}) };
    return this.router.navigate([PERSON_PATH], { queryParams, replaceUrl: true });
  }
  private async showSection(key: string) {
    if (this.tab() !== 'access') await this.go('access');
    this.section.set(key);
    afterNextRender(
      () => {
        const at = this.host.nativeElement.querySelector<HTMLElement>('#grant-' + key);
        at?.focus({ preventScroll: true });
        at?.parentElement?.scrollIntoView?.({ block: 'nearest' });
      },
      { injector: this.injector },
    );
  }

  // Saving.
  /** What the question box says before a save that leaves someone with nothing; '' while it is closed. */
  protected readonly question = signal('');
  private asksFirst(): string {
    const name = this.target()!.name,
      none = this.offices.changed().filter((r) => r.opens && r.saved.office_ids.length && !r.want.office_ids.length);
    if (this.taken().length && !this.sections().some((s) => this.draft().tabs[s.key]?.subs.length))
      return `${name} keeps no page: they can still sign in, but see nothing.`;
    return none.length ? `${name} keeps no office for ${labels(none)}, so ${lists(none)}.` : '';
  }
  protected async save(sure = false): Promise<void> {
    if (this.saving() || this.off() || !this.waits()) return;
    const ask = sure ? '' : this.asksFirst();
    this.question.set(ask);
    if (ask) return;
    const epoch = this.epoch,
      gave = this.given().length > 0 || this.offices.changed().length > 0;
    this.saving.set(true);
    this.problem.set('');
    this.note.set('');
    await this.offices.settled();
    if (epoch !== this.epoch) return;
    const person = this.target()!.person_id,
      steps: { name: string; part: () => SavePart }[] = [
        ...(this.ticked() ? [{ name: 'what they can do', part: () => this.ticks() }] : []),
        ...this.offices.changed().map((r) => ({ name: 'the offices for ' + r.d.label, part: () => this.offices.part(r.d.key) })),
        ...(this.contacts.changed() ? [{ name: 'the emergency contacts', part: () => this.contacts.part() }] : []),
        ...(this.reviewsGo()
          ? this.reviews
              .active()
              .map((a) => ({ name: 'the relief review of ' + this.reviewName(a), part: () => this.reviews.part(person, a) }))
          : []),
      ],
      done: string[] = [],
      said: string[] = [];
    for (const step of steps) {
      const part = step.part(),
        r = await savePart(part);
      if (epoch !== this.epoch) return;
      if (r.end === 'saved') {
        done.push(step.name);
        said.push((await part.after?.()) ?? '');
        if (epoch !== this.epoch) return;
        continue;
      }
      this.saving.set(false);
      this.stopped(r, part, sentences(done.length ? `Saved: ${listed(done)}.` : '', ...said), steps.length > 1 ? step.name : '');
      return;
    }
    this.finish(gave, said);
  }
  /** `before`: what this save did until then. `name`: what it stopped at, when there was more than one thing to save. */
  private stopped(r: Exclude<SaveEnd, { end: 'saved' }>, part: SavePart, before = '', name = '') {
    const unknown = r.end === 'unknown';
    this.lost.set(unknown ? part : null);
    // The bar goes with the last thing that waits, and what it says goes with it.
    if (!this.waits())
      return this.note.set(sentences(before, 'Someone else saved the same meanwhile, so nothing is left to save.', part.now?.() ?? ''));
    this.problem.set(sentences(before, name && `${unknown ? 'Not known yet' : 'Not saved'}: ${name}.`, r.text));
  }
  /** "Check now", after no answer came. */
  protected async check(): Promise<void> {
    const part = this.lost(),
      epoch = this.epoch;
    if (!part || this.saving()) return;
    this.saving.set(true);
    const r = await lookUp(part);
    if (epoch !== this.epoch) return;
    if (r.end !== 'saved') {
      this.saving.set(false);
      return this.stopped(r, part);
    }
    const said = (await part.after?.()) ?? '';
    if (epoch !== this.epoch) return;
    this.saving.set(false);
    this.lost.set(null);
    this.problem.set('');
    if (this.waits()) this.problem.set(sentences('That was saved after all.', said, 'The rest still waits: press Save.'));
    else this.finish(true, [said]);
  }
  private ticks(): SavePart {
    const t = this.target()!,
      base = this.saved(),
      sent = structuredClone(this.draft()),
      opened = seesContacts(sent.tabs) && !seesContacts(base.tabs) && !this.contacts.changed(),
      also = sentences(this.superOnly(), this.superKeeps()),
      along = this.offices.changed(),
      reviewsGo = this.reviewsGo(),
      epoch = this.epoch,
      // Once the ticks are saved, neither the offices nor the reviews would know any more that they belong to this change.
      arrived = (now: PermissionUserDetail) => {
        // Somebody else's page is open by now: an answer that comes this late changes nothing there.
        if (epoch !== this.epoch) return;
        this.offices.hold(along);
        if (reviewsGo) this.reviews.leaving.set(true);
        this.take(now);
      },
      body = (expected_version: number) => ({ scope: base.scope, tabs: sent.tabs, expected_version }),
      differ = (a: GrantDraft, b: GrantDraft) => {
        const d = permissionDiff(a, b);
        return d.added.length + d.removed.length > 0;
      },
      access = (u: PermissionUserDetail) => withoutUnknowns({ scope: u.scope, tabs: u.person.tabs }, this.catalog()!);
    return {
      send: async () => {
        const saved = await this.api.save(t.id, body(t.version)).catch(async (e: unknown) => {
          if (e instanceof ApiError && e.code === 'INVALID_GRANT' && this.gone().length)
            throw new ApiError(e.status, 'STILL_GONE', this.wayOut());
          if (!isVersionConflict(e)) throw e;
          // The number also moves with their name or their relief offices. Only other ticks, barangays or another role are a conflict.
          const now = await this.api.user(t.id);
          if (differ(base, access(now)) || now.role_key !== t.role_key) throw e;
          return this.api.save(t.id, body(now.version));
        });
        arrived(saved);
      },
      look: async () => {
        const now = await this.api.user(t.id);
        if (!differ(access(now), { ...sent, scope: access(now).scope })) {
          arrived(now);
          return 'saved';
        }
        if (now.version === t.version || epoch !== this.epoch) return 'same';
        this.take(now);
        this.draft.set(rebased(this.saved(), base, sent, this.sections()));
        return 'other';
      },
      others: () => {
        const { added, removed } = permissionDiff(base, this.saved()),
          say = (atoms: string[]) => listed(accessParts(this.sections(), atoms).map(partText)),
          what = [
            say(added) && 'gave ' + say(added),
            say(removed) && 'took away ' + say(removed),
            [...added, ...removed].some((a) => a.startsWith('scope:')) && 'changed their barangays',
            this.target()!.role_key !== t.role_key && 'gave them the role ' + this.target()!.role,
          ].filter((x): x is string => !!x);
        return `Someone else saved this staff member meanwhile${what.length ? ' and ' + listed(what) : ''}. What you changed is still here, on top of that. Look at it, then press Save again.`;
      },
      after: async () => sentences(also, opened ? await this.contactsCome() : ''),
    };
  }
  /** Today's server refuses every save while something is stored that the portal no longer has. */
  private wayOut() {
    return `They still have something that is no longer in the portal (${this.gone().join('; ')}), and the server takes no change until it is off. Go to their page in Admin users and press Back to the role, then tick here again what is extra.`;
  }
  /** Emergency contacts was given just now, so their role's contacts come along (as when the role is given). It answers what to say. */
  private async contactsCome(): Promise<string> {
    const t = this.target()!,
      role = this.role(),
      epoch = this.epoch,
      // Their tab was looked at before: read afresh afterwards, or the page would go on saying that no contacts are chosen.
      again = this.contacts.state() !== 'none',
      superAdmin = !!this.access.signedIn()?.superAdmin && !this.access.viewingAs();
    if (!role) return 'Check which emergency contacts they see, under Emergency contacts.';
    if (again) this.contacts.start();
    const who = { personId: t.person_id, tabs: this.saved().tabs, scope: t.scope },
      said = await fillContactsFromRole(this.coord, who, role.office, role.contacts ?? null, false, superAdmin, { key: role.key }).catch(
        () => "Which emergency contacts they see couldn't be set. Choose them under Emergency contacts.",
      );
    if (again && epoch === this.epoch) {
      this.contacts.start();
      await this.contacts.read();
    }
    return said;
  }
  /** Everything is saved. `gave`: something was given, not only taken away. `said`: what else there is to know. */
  private finish(gave: boolean, said: string[]) {
    const t = this.target()!,
      text = sentences(`Saved. ${t.name} sees the change ${ACCESS_CHANGE_SHOWS}.`, ...said);
    this.saving.set(false);
    this.typed.settled();
    // Something given just now that doesn't work yet: the page stays, with what is missing right under the message.
    if (gave && this.needs().some((n) => !n.info)) return this.note.set(text);
    this.toasts.success(text);
    // Owner, 18 Dec 2026: after a good save, back to where they came from, as a rule the person in Admin users.
    if (this.elsewhere() && this.history.back()) return;
    void this.router.navigate(['/access/admin-users'], { queryParams: { person: t.person_id }, replaceUrl: true });
  }
  protected discard() {
    this.draft.set(structuredClone(this.saved()));
    this.offices.discard();
    this.contacts.discard();
    this.reviews.leaving.set(false);
    this.problem.set('');
    this.typed.settled();
    this.toasts.success('Put back as it was saved.');
  }
}
