import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { DidNote } from '../../core/did-note';
import { opensFromPerson } from '../../core/guards';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { officeFor, officeIdsFor } from '../../core/office-fill';
import type { RoleOfficeKey, RoleOffices } from '../../core/roles-api';
import { tabByKey } from '../../core/nav';
import {
  AssignmentDraft,
  DOMAINS,
  DomainSpec,
  Holding,
  OfficeAccessApi,
  OfficeRefs,
  OwnScope,
  REF_LIMIT,
  Ref,
  StaffRow,
  assignmentChanges,
  domainSpec,
  hasFunction,
  noHolding,
  officeAccessGate,
} from '../../core/office-access-api';
import { load, save } from '../../core/persist';
import { PageFrame } from '../page-frame';
import { Pager, pageOf } from '../pager';
import { ConfirmDialog } from './live-bits';
import { exactDateTime } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { num } from '../../core/money';

/** Where the assignment screen lives (the one route lane A adds). */
export const OFFICE_ACCESS_PATH = '/access/permissions/office-access';

type QueueState = 'empty' | 'assigned' | 'waiting' | 'none' | 'all';
interface Row {
  staff: StaffRow;
  fn: boolean;
  holding: Holding;
  state: QueueState;
}
type Filter = 'open' | 'all' | 'empty' | 'assigned' | 'waiting';
// Owner, 18 Dec 2026: the list starts with the people this section concerns (they can open it, or hold an office in
// it), not everyone on the staff; Everyone is one choice away.
const FILTERS: [Filter, string][] = [
  ['open', 'Can open it or has an office'],
  ['all', 'Everyone'],
  ['empty', 'Needs an office'],
  ['assigned', 'Has an office'],
  ['waiting', "Office, but can't open it"],
];

/** Sample mode (local build): synthetic references and staff assignments kept in this browser. */
const SAMPLE_REFS: OfficeRefs = {
  offices: [
    { id: 'sample-office-1', name: 'Sample office 1' },
    { id: 'sample-office-2', name: 'Sample office 2' },
    { id: 'sample-office-3', name: 'Sample office 3' },
  ],
  events: [{ id: 'sample-event-1', name: 'Sample disaster event' }],
  centres: [{ id: 'sample-centre-1', name: 'Sample receiving center' }],
  warehouses: [{ id: 'sample-warehouse-1', name: 'Sample warehouse', office_id: 'sample-office-1' }],
  missing: [],
  partial: [],
};
const SAMPLE_KEY = 'office-access-sample';
type SampleStore = Record<string, Holding>;

/**
 * B26: when a saved office assignment shows for them. A section's list is read from the server, which applies the
 * assignment, each time they open it (Incident reports also reads itself again while open, which is sooner still). In
 * local mode no section reads the sample assignments, so nothing is promised there.
 */
export function officeChangeShows(d: Pick<DomainSpec, 'label'>, live: boolean): string {
  return live ? ' They see the change the next time they open ' + d.label + '.' : '';
}

/**
 * Access control › Permissions › Office assignments (P1-PRE-01, IG-09).
 *
 * Lists who holds which offices, warehouses, receiving centres and events in each Sakuna function, flags staff whose
 * queue is empty because they have the function but no office, and lets an administrator give or take away
 * assignments. The backend decides who may save (Grant and Revoke on Permissions; the actual Super Admin for
 * evacuation and relief). Assignments grant no action; who gets which office is the LGU's decision (Q-01).
 */
@Component({
  selector: 'app-office-access',
  imports: [DidNote, PageFrame, Pager, ConfirmDialog, RouterLink],
  templateUrl: './office-access.html',
  styleUrl: './office-access.css',
})
export class OfficeAccessPage {
  private readonly api = inject(OfficeAccessApi);
  private readonly toasts = inject(Toasts);
  protected readonly access = inject(AccessService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly tab = tabByKey('access')!;
  protected readonly domains = DOMAINS;
  protected readonly filters = FILTERS;
  protected readonly live = this.access.mode === 'api';
  protected readonly exactDateTime = exactDateTime;
  protected readonly refLimit = num(REF_LIMIT);

  protected readonly domain = signal<DomainSpec>(DOMAINS[0]);
  protected readonly staff = signal<StaffRow[]>([]);
  protected readonly holdings = signal<Map<string, Holding> | null>(null);
  protected readonly refs = signal<OfficeRefs | null>(null);
  /** Roles and their offices, to fill a person's office from their role (owner, 18 Dec 2026). */
  private readonly roleOffices = signal<Map<string, { office: string; offices: RoleOffices | null }>>(new Map());
  private readonly client = inject(ApiClient);
  protected readonly filter = signal<Filter>('open');
  protected readonly page = signal(0);
  protected readonly pickedId = signal<string | null>(null);
  /** One person page (owner, 18 Dec 2026): opened from a person in Admin users, only that person shows here. */
  protected readonly fromPerson = opensFromPerson(this.access, this.route.snapshot.queryParamMap?.get('person'));
  protected readonly draft = signal<AssignmentDraft>({ office_ids: [], extra: [] });
  /** The staff profile id (evacuation and relief writes) and relief's direct read. */
  private readonly profile = signal<{ person_id: string; profile_id: string; version: number | null } | null>(null);
  /** A version the server reported in a conflict, used on the next explicit save. */
  private readonly serverVersion = signal<{ key: string; version: number } | null>(null);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly confirming = signal(false);
  protected readonly error = signal('');
  protected readonly holdingsError = signal('');
  /** The read was refused (403): a rule, not a failure, so there is nothing to retry. */
  protected readonly holdingsDenied = signal(false);
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  protected readonly conflict = signal('');
  private controller: AbortController | null = null;
  private epoch = 0;

  protected readonly me = computed(() => this.access.current());
  /** The actual signed-in person, not someone being viewed as. */
  private readonly actual = computed(() => !this.access.viewingAs() && this.access.signedIn()?.id === this.me().id);
  /** 'permissions' or 'admin-users' names what the account lacks (the rows need Permissions, the staff list Admin users). */
  protected readonly gate = computed(() => officeAccessGate(this.me()));
  protected readonly canView = computed(() => this.gate() === 'ok');
  protected readonly canEdit = computed(() => {
    if (!this.actual()) return false;
    if (this.domain().superAdminOnly) return !!this.access.signedIn()?.superAdmin;
    return can(this.me(), 'access', 'Permissions', 'Grant') && can(this.me(), 'access', 'Permissions', 'Revoke');
  });
  protected readonly editReason = computed(() => {
    if (this.access.viewingAs()) return 'You are viewing as another person. Return to your own account to change assignments.';
    if (this.domain().superAdminOnly)
      return 'Only the Super Admin, signed in as themselves, can change ' + this.domain().label + ' assignments.';
    return 'Changing assignments needs Grant and Revoke on Access control › Permissions.';
  });
  protected readonly mayOpenPermissions = computed(() => this.access.mode === 'api' && this.canView());
  protected readonly mayOpenIntake = computed(
    () =>
      this.access.mode === 'api' &&
      this.actual() &&
      canOpenSub(this.me(), 'access', 'admin-users') &&
      can(this.me(), 'access', 'Admin users', 'View') &&
      (can(this.me(), 'access', 'Permissions', 'Grant') || can(this.me(), 'access', 'Permissions', 'Revoke')),
  );

  /** One staff member's row in the chosen section: what they hold there and what their queue shows. */
  private row(s: StaffRow): Row {
    const d = this.domain();
    const holding = this.holdings()?.get(s.person_id) ?? noHolding(s.person_id, d);
    const fn = !!s.person && hasFunction(s.person, d);
    const state: QueueState = s.super_admin
      ? 'all'
      : fn
        ? holding.office_ids.length
          ? 'assigned'
          : 'empty'
        : holding.office_ids.length
          ? 'waiting'
          : 'none';
    return { staff: s, fn, holding, state };
  }
  protected readonly rows = computed<Row[]>(() =>
    this.staff()
      .map((s) => this.row(s))
      .sort((a, b) => Number(b.state === 'empty') - Number(a.state === 'empty') || a.staff.name.localeCompare(b.staff.name)),
  );
  protected readonly counts = computed(() => {
    const r = this.rows();
    return {
      open: r.filter((x) => x.state !== 'none').length,
      all: r.length,
      empty: r.filter((x) => x.state === 'empty').length,
      assigned: r.filter((x) => x.state === 'assigned').length,
      waiting: r.filter((x) => x.state === 'waiting').length,
    };
  });
  protected readonly shown = computed(() => {
    const f = this.filter();
    if (f === 'all') return this.rows();
    if (f === 'open') return this.rows().filter((r) => r.state !== 'none');
    return this.rows().filter((r) => r.state === f);
  });
  protected readonly visible = computed(() => pageOf(this.shown(), this.page()).rows);
  protected readonly picked = computed(() => this.rows().find((r) => r.staff.person_id === this.pickedId()) ?? this.selfRow());
  /**
   * Their own page (Admin users' Offices row says See for it) when the staff list doesn't have them: their row is made
   * from their own access, so their offices still show, read-only, rather than "Choose a staff member" with no list to
   * choose from (live test, 19 Dec 2026). The same while the Super Admin views the portal as someone.
   */
  private readonly selfRow = computed<Row | null>(() => {
    const me = this.me();
    if (!this.holdings() || this.pickedId() !== me.id) return null;
    return this.row({
      id: me.id,
      person_id: me.id,
      name: me.name,
      email: null,
      role: me.role,
      super_admin: me.superAdmin,
      disabled_at: null,
      person: me,
    });
  });
  /** Their own account, or while viewing as someone, that person's: shown, never changed here (the server refuses it). */
  private isSelf(personId: string) {
    return personId === this.access.signedIn()?.id || personId === this.me().id;
  }
  /**
   * What they hold in this section, on their own page (or that of the person viewed as): the offices and the section's
   * events, centers or warehouses, read-only beside "You cannot change your own assignments". Not when the section's
   * list couldn't be read (it would read as none).
   */
  protected readonly ownHolding = computed(() => {
    const p = this.picked();
    return p && !p.staff.super_admin && this.isSelf(p.staff.person_id) && this.holdings() && !this.holdingsError() ? p.holding : null;
  });
  /** The way back to the person in Admin users, above the page. */
  protected readonly personBack = computed(() => {
    const p = this.picked();
    return this.fromPerson && p ? { label: p.staff.name, link: '/access/admin-users', query: { person: p.staff.person_id } } : null;
  });
  protected readonly base = computed<AssignmentDraft>(() => {
    const p = this.picked();
    return p ? { office_ids: p.holding.office_ids, extra: p.holding.extra } : { office_ids: [], extra: [] };
  });
  protected readonly changes = computed(() => (this.picked() ? assignmentChanges(this.base(), this.draft(), this.domain().extra) : []));
  protected readonly lockReason = computed(() => {
    const p = this.picked()?.staff;
    if (!p) return '';
    if (p.super_admin) return 'The Super Admin sees every office and event. No assignment is needed.';
    if (this.isSelf(p.person_id)) return 'You cannot change your own assignments. Ask another administrator.';
    if (this.holdingsError())
      return this.holdingsDenied() ? this.editReason() : 'Current assignments could not be read, so changes are off until they load.';
    return '';
  });
  protected readonly profileLoading = signal(false);
  protected readonly locked = computed(
    () => !this.canEdit() || !!this.lockReason() || this.saving() || this.loading() || this.profileLoading() || !this.holdings(),
  );
  /** The reference lists this function uses that the account cannot read, or reads only in part. */
  private readonly uses = computed(() => {
    const x = this.domain().extra;
    return [
      'offices',
      ...(x === 'events' ? ['events'] : x === 'centres' ? ['receiving centers'] : x === 'warehouses' ? ['warehouses'] : []),
    ];
  });
  protected readonly missingHere = computed(() => (this.refs()?.missing ?? []).filter((m) => this.uses().includes(m)));
  protected readonly partialHere = computed(() => (this.refs()?.partial ?? []).filter((m) => this.uses().includes(m)));
  /** Warehouses only under the offices chosen in the draft (the backend refuses any other). */
  protected readonly warehousesForDraft = computed(() =>
    (this.refs()?.warehouses ?? []).filter((w) => this.draft().office_ids.includes(w.office_id ?? '')),
  );

  constructor() {
    effect(() => {
      this.me();
      this.canView();
      untracked(() => void this.loadAll());
    });
    const sub = this.route.queryParamMap.subscribe((q) => {
      const d = domainSpec(q.get('domain') ?? '') ?? DOMAINS[0];
      const person = q.get('person');
      untracked(() => {
        const changed = d.key !== this.domain().key;
        if (changed) {
          this.domain.set(d);
          this.page.set(0);
          // The chosen Show filter is kept: each section has the same filters.
          this.clearMessages();
        }
        if (person && person !== this.pickedId()) this.pick(person);
        if (changed) void this.loadHoldings();
      });
    });
    inject(DestroyRef).onDestroy(() => {
      sub.unsubscribe();
      this.epoch++;
      this.controller?.abort();
    });
  }

  private clearMessages() {
    this.notice.set('');
    this.problem.set('');
    this.conflict.set('');
  }

  async loadAll() {
    this.epoch++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.clearMessages();
    this.error.set('');
    if (!this.canView()) return;
    if (!this.live) {
      this.staff.set(
        this.access.all().map((p) => ({
          id: p.id,
          person_id: p.id,
          name: p.name,
          email: null,
          role: p.role,
          super_admin: p.superAdmin,
          disabled_at: null,
          person: p,
        })),
      );
      this.refs.set(SAMPLE_REFS);
      this.loadSampleHoldings();
      this.resetDraft();
      return;
    }
    const epoch = this.epoch,
      signal = this.controller.signal;
    this.loading.set(true);
    try {
      const [staff, refs, roles] = await Promise.all([
        this.api.staff(signal),
        // A Sakuna list this person can't read is named as missing, not asked for and refused (live test, 19 Dec 2026).
        this.api.references(signal, this.me()),
        this.client
          .get<{ items: { key: string; office?: string; offices?: RoleOffices | null }[] }>('/staff/roles', { signal })
          .catch(() => ({ items: [] })),
      ]);
      if (epoch !== this.epoch) return;
      this.staff.set(staff);
      this.refs.set(refs);
      this.roleOffices.set(new Map(roles.items.map((r) => [r.key, { office: r.office ?? '', offices: r.offices ?? null }] as const)));
    } catch (e) {
      if (epoch === this.epoch) this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
    await this.loadHoldings();
  }

  /** Reads who holds what in the chosen function; a failed read is shown as unavailable, never as nobody. */
  async loadHoldings() {
    if (!this.canView()) return;
    if (!this.live) {
      this.loadSampleHoldings();
      this.resetDraft();
      return;
    }
    const epoch = this.epoch,
      d = this.domain();
    this.holdings.set(null);
    this.holdingsError.set('');
    this.holdingsDenied.set(false);
    this.loading.set(true);
    try {
      const { holdings: held, offices } = await this.api.holdings(d, this.controller?.signal);
      if (epoch !== this.epoch || d.key !== this.domain().key) return;
      this.holdings.set(held);
      // The office catalogue comes with the rows; it fills the list when no other office read was allowed.
      const refs = this.refs();
      if (refs && !refs.offices.length && offices.length)
        this.refs.set({
          ...refs,
          offices: [...offices].sort((a, b) => a.name.localeCompare(b.name)),
          missing: refs.missing.filter((m) => m !== 'offices'),
        });
      await this.loadProfile();
      this.resetDraft();
    } catch (e) {
      if (epoch !== this.epoch || d.key !== this.domain().key) return;
      this.holdingsDenied.set(e instanceof ApiError && e.status === 403);
      this.holdingsError.set(
        e instanceof ApiError && e.status === 403
          ? d.superAdminOnly
            ? 'Only the Super Admin, signed in as themselves, can see and change ' + d.label + ' assignments.'
            : 'Your account cannot read ' + d.label + ' assignments. Ask for View on Access control › Permissions.'
          : describeError(e),
      );
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }

  private loadSampleHoldings() {
    const store = load<SampleStore>(SAMPLE_KEY, {});
    const d = this.domain();
    this.holdings.set(
      new Map(
        Object.entries(store)
          .filter(([k]) => k.startsWith(d.key + ':'))
          .map(([, h]) => [h.person_id, h]),
      ),
    );
    this.holdingsError.set('');
  }

  /** Evacuation and relief need the staff profile id; relief also has its own current read, which wins. */
  private async loadProfile() {
    const d = this.domain(),
      p = this.picked();
    this.profile.set(null);
    if (!this.live || !p || !d.superAdminOnly || !this.canEdit() || this.lockReason()) return;
    this.profileLoading.set(true);
    try {
      const t = await this.api.reliefTarget(p.staff.person_id, this.controller?.signal);
      if (t.target.person_id !== p.staff.person_id) throw new ApiError(409, 'TARGET_MISMATCH', 'The server returned another staff member');
      this.profile.set({
        person_id: t.target.person_id,
        profile_id: t.target.profile_id,
        version: d.key === 'relief' ? t.access.version : null,
      });
      if (d.key === 'relief') {
        const current: Holding = {
          ...p.holding,
          office_ids: [...t.access.office_ids].sort(),
          extra: [...t.access.warehouse_ids].sort(),
          version: t.access.version,
        };
        this.holdings.update((m) => new Map(m ?? []).set(p.staff.person_id, current));
      }
    } catch (e) {
      this.problem.set('The staff profile could not be read, so this assignment cannot be saved yet. ' + describeError(e));
    } finally {
      this.profileLoading.set(false);
    }
  }

  protected chooseDomain(key: string) {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { domain: key, person: this.pickedId() ?? undefined },
      replaceUrl: true,
    });
  }
  protected setFilter(f: Filter) {
    this.filter.set(f);
    this.page.set(0);
  }

  protected pick(personId: string) {
    if (this.saving()) return;
    this.pickedId.set(personId);
    this.clearMessages();
    this.serverVersion.set(null);
    this.resetDraft();
    void this.loadProfile().then(() => this.resetDraft());
  }
  protected resetDraft() {
    const b = this.base();
    this.draft.set({ office_ids: [...b.office_ids], extra: b.extra === null ? null : [...b.extra] });
  }

  protected has(id: string) {
    return this.draft().office_ids.includes(id);
  }
  protected hasExtra(id: string) {
    return this.draft().extra?.includes(id) ?? false;
  }
  protected toggleOffice(id: string) {
    if (this.locked()) return;
    this.notice.set('');
    this.draft.update((d) => {
      const on = d.office_ids.includes(id);
      const office_ids = on ? d.office_ids.filter((x) => x !== id) : [...d.office_ids, id].sort();
      // Taking an office away also takes away its warehouses (the backend requires the parent office).
      const extra =
        on && this.domain().extra === 'warehouses'
          ? (d.extra ?? []).filter((w) => this.refs()?.warehouses.find((r) => r.id === w)?.office_id !== id)
          : d.extra;
      return { office_ids, extra };
    });
  }
  protected toggleExtra(id: string) {
    if (this.locked()) return;
    this.notice.set('');
    this.draft.update((d) => {
      const list = d.extra ?? [];
      return { ...d, extra: list.includes(id) ? list.filter((x) => x !== id) : [...list, id].sort() };
    });
  }
  protected allEvents(all: boolean) {
    if (this.locked()) return;
    this.draft.update((d) => ({ ...d, extra: all ? null : [] }));
  }
  protected takeAll() {
    if (this.locked()) return;
    this.draft.update((d) => ({ office_ids: [], extra: this.domain().extra === 'events' ? d.extra : [] }));
  }

  protected label(kind: string, id: string): string {
    const r = this.refs();
    const find = (list: Ref[] | undefined) => list?.find((x) => x.id === id)?.name;
    const name =
      kind === 'office'
        ? find(r?.offices)
        : kind === 'events'
          ? find(r?.events)
          : kind === 'centres'
            ? find(r?.centres)
            : kind === 'warehouses'
              ? find(r?.warehouses)
              : '';
    return name ?? 'Unlisted ' + (kind === 'office' ? 'office' : kind.replace(/s$/, '')) + ' ' + id.slice(0, 8);
  }
  protected changeText(c: { kind: string; id: string; give: boolean }) {
    if (c.kind === 'all-events') return c.give ? 'Every event (no event limit)' : 'Limit to chosen events';
    const what =
      c.kind === 'office'
        ? 'the office'
        : c.kind === 'events'
          ? 'the event'
          : c.kind === 'centres'
            ? 'the receiving center'
            : 'the warehouse';
    return what + ' ' + this.label(c.kind, c.id);
  }
  protected officeNames(h: Holding) {
    return h.office_ids.map((id) => this.label('office', id));
  }
  protected extraText(h: Holding): string {
    const d = this.domain();
    if (d.extra === 'events')
      return h.extra === null
        ? 'Every event'
        : h.extra.length
          ? h.extra.map((id) => this.label('events', id)).join(', ')
          : 'Only incidents with no event';
    if (d.extra === 'centres') return h.extra?.length ? h.extra.map((id) => this.label('centres', id)).join(', ') : 'No receiving center';
    if (d.extra === 'warehouses') return h.extra?.length ? h.extra.map((id) => this.label('warehouses', id)).join(', ') : 'No warehouse';
    return '';
  }
  protected extraHeading() {
    return { events: 'Events', centres: 'Receiving centers', warehouses: 'Warehouses' }[this.domain().extra ?? 'events'];
  }
  protected stateText(r: Row): string {
    const d = this.domain();
    switch (r.state) {
      case 'all':
        return 'Sees everything (Super Admin)';
      case 'empty':
        return 'Needs an office: their ' + d.queue + ' is empty';
      case 'assigned':
        return 'Sees ' + r.holding.office_ids.length + (r.holding.office_ids.length === 1 ? ' office' : ' offices');
      case 'waiting':
        return "Has an office, but can't open " + d.label;
      default:
        return "Can't open " + d.label;
    }
  }
  /**
   * People whose queue is empty and whose role gives offices in this section (owner, 19 Dec 2026, option A: the offices
   * set on the role, else the role's own office): one press fills them all.
   */
  protected readonly fillable = computed(() => {
    const offices = this.refs()?.offices ?? [],
      d = this.domain();
    return this.rows()
      .filter((r) => r.state === 'empty' && !r.staff.super_admin)
      .map((r) => {
        const role = this.roleOffices().get(r.staff.role_key ?? '');
        const own = officeFor(role?.office ?? '', offices);
        const set = role?.offices?.[d.key as RoleOfficeKey];
        return { r, ids: set ? officeIdsFor(set, own, offices) : own ? [own.id] : null };
      })
      .filter((x): x is { r: Row; ids: string[] } => !!x.ids?.length);
  });
  protected readonly filling = signal(false);
  /** Owner, 18 Dec 2026: fills everyone who needs an office in this section with their role's office, in one press. */
  protected async fillFromRoles() {
    const list = this.fillable(),
      d = this.domain();
    if (!list.length || !this.canEdit() || this.filling()) return;
    this.filling.set(true);
    this.clearMessages();
    const done: string[] = [],
      failed: string[] = [];
    for (const { r, ids } of list) {
      try {
        await this.api.save(d, r.staff.person_id, null, r.holding.version, { office_ids: ids, extra: r.holding.extra });
        done.push(r.staff.name);
      } catch {
        failed.push(r.staff.name);
      }
    }
    await this.loadHoldings();
    const msg =
      (done.length ? `Filled ${d.label} from their roles' offices for ${done.join(', ')}.` : '') +
      (failed.length ? ` Couldn't fill ${failed.join(', ')}; open them to set it.` : '');
    this.notice.set(msg.trim());
    if (done.length) this.toasts.success(`Filled ${done.length} from their roles.`);
    this.filling.set(false);
  }

  protected review() {
    if (this.locked() || !this.changes().length) return;
    this.clearMessages();
    this.confirming.set(true);
  }

  async run() {
    const p = this.picked(),
      d = this.domain();
    if (!p || this.locked()) return;
    const draft = structuredClone(this.draft());
    const key = d.key + ':' + p.staff.person_id;
    const version = this.serverVersion()?.key === key ? this.serverVersion()!.version : p.holding.version;
    this.saving.set(true);
    try {
      let saved: number;
      if (this.live) {
        const profile = this.profile();
        if (d.superAdminOnly && profile?.person_id !== p.staff.person_id)
          throw new ApiError(0, 'PROFILE_REQUIRED', 'The staff profile has not been read yet. Choose the person again.');
        saved = await this.api.save(d, p.staff.person_id, profile?.profile_id ?? null, version, draft);
      } else {
        saved = version + 1;
        const store = load<SampleStore>(SAMPLE_KEY, {});
        store[key] = {
          person_id: p.staff.person_id,
          office_ids: draft.office_ids,
          extra: draft.extra,
          version: saved,
          at: new Date().toISOString(),
        };
        save(SAMPLE_KEY, store);
      }
      this.confirming.set(false);
      this.serverVersion.set(null);
      const n = draft.office_ids.length;
      this.toasts.success(
        saved === version ? 'No change was needed for ' + p.staff.name + '.' : 'Office assignment saved for ' + p.staff.name + '.',
      );
      this.notice.set(
        (saved === version ? 'No change was needed. ' : 'Saved. ') +
          p.staff.name +
          (n ? ' now works in ' + n + (n === 1 ? ' office' : ' offices') : ' now has no office') +
          ' for ' +
          d.label +
          '.' +
          (saved === version ? '' : officeChangeShows(d, this.live)),
      );
      if (this.live) await this.loadHoldings();
      else {
        this.loadSampleHoldings();
        this.resetDraft();
      }
    } catch (e) {
      this.confirming.set(false);
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
        const actual = (e.details as { actual?: unknown } | undefined)?.actual;
        const kept = structuredClone(draft);
        await this.loadHoldings();
        if (typeof actual === 'number') this.serverVersion.set({ key, version: actual });
        this.draft.set(kept);
        this.conflict.set(
          'Someone else changed ' +
            p.staff.name +
            "'s " +
            d.label +
            ' assignment while you had it open. The current assignment is shown above your changes; check them and save again.',
        );
      } else this.problem.set(describeError(e));
    } finally {
      this.saving.set(false);
    }
  }
}

/**
 * "Why is my queue empty?" for a queue page that depends on an office assignment. Shows only when the signed-in
 * person has the function but no assigned office (or, for evacuation, no receiving centre where that matters).
 * Usage on a queue page: `<app-office-assignment-hint domain="command" />`. Where something else is empty, `ask` and `what`
 * name it: `ask="Why is this list empty?" what="This list"`.
 */
@Component({
  selector: 'app-office-assignment-hint',
  imports: [RouterLink],
  template: `
    @if (text(); as t) {
      <aside class="assignment-hint" role="note">
        <b>{{ ask() }}</b> {{ t }}
        @if (mayOpen()) { <a [routerLink]="path" [queryParams]="{ domain: domain() }">Open office assignments</a> }
        @else { Ask an administrator for an office: it comes with your role, or is set for you under Offices in Admin users. }
      </aside>
    }
  `,
  styles: `
    :host { display: contents; }
    .assignment-hint { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); line-height: 1.5; }
    b { font-weight: 500; }
    a { color: var(--brand-700); font-weight: 500; }
  `,
})
export class OfficeAssignmentHint {
  readonly domain = input.required<string>();
  readonly ask = input('Why is this queue empty?');
  readonly what = input('');
  private readonly api = inject(OfficeAccessApi);
  private readonly access = inject(AccessService);
  protected readonly path = OFFICE_ACCESS_PATH;
  protected readonly scope = signal<OwnScope | null>(null);
  protected readonly mayOpen = computed(() => officeAccessGate(this.access.current()) === 'ok');
  protected readonly text = computed(() => {
    const d = domainSpec(this.domain()),
      s = this.scope();
    if (!d || !s || s.offices === null) return '';
    if (s.offices === 0)
      return (
        (this.what() || 'Your ' + d.queue + ' (' + d.label + ')') +
        ' shows only records from the offices assigned to you, and you have none yet.'
      );
    if (d.key === 'evacuation' && s.extra === 0)
      return 'Transfers arrive in your receiving inbox only for receiving centers assigned to you, and you have none yet.';
    if (d.key === 'relief' && s.extra === 0) return 'Stock work shows only warehouses assigned to you, and you have none yet.';
    return '';
  });
  constructor() {
    effect((onCleanup) => {
      const d = domainSpec(this.domain());
      this.access.current();
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      untracked(() => {
        this.scope.set(null);
        if (!d || this.access.mode !== 'api' || this.access.current().superAdmin) return;
        this.api.ownScope(d, controller.signal).then(
          (s) => this.scope.set(s),
          () => this.scope.set(null),
        );
      });
    });
  }
}
