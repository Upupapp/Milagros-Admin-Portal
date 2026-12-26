import { computed, signal } from '@angular/core';
import type { TabGrant } from '../../core/access';
import type { PermissionCatalog } from '../../core/admin-permissions-api';
import { contactActions } from '../../core/contacts-access';
import { type GrantDraft, catalogueUnknowns, permissionDiff, withoutUnknowns } from '../../core/permission-draft';
import { officesOnto, sameTicks, ticksOnto } from '../../core/role-rules';
import {
  type RoleContacts,
  type RoleDetailsValue,
  type RoleOffices,
  type RoleRecord,
  type RolesApi,
  detailsOf,
  emptyDetails,
} from '../../core/roles-api';
import { accessLines, withoutRepeats } from './grant-editor';
import { roleOfficesFull, type OfficesRead } from './role-parts';

type Tabs = Record<string, TabGrant>;
export type RoleBody = Parameters<RolesApi['update']>[1];
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Offices and barangays in one order, so the same choice made in another order is no change. */
export const sortedArea = (c: RoleContacts | null | undefined): RoleContacts | null =>
  c ? { lgu: c.lgu, office_ids: [...c.office_ids].sort(), barangay_ids: [...c.barangay_ids].sort() } : null;
const tidy = (d: RoleDetailsValue): RoleDetailsValue => ({
  ...d,
  title: d.title.trim(),
  office: d.office.trim(),
  group: d.group.trim(),
  basis: d.basis.trim(),
  note: d.note.trim(),
});

/** The fields of Details as the page names them. */
const FIELDS: Record<keyof RoleDetailsValue, string> = {
  title: 'Title',
  office: 'Office',
  level: 'Level',
  scope: 'Barangays',
  note: 'Who is it for',
  group: 'Group',
  basis: 'Legal basis',
};
const FIELD_KEYS = Object.keys(FIELDS) as (keyof RoleDetailsValue)[];
const shown = (k: keyof RoleDetailsValue, v: string) =>
  k === 'scope' ? (v === 'barangay' ? "each person's own" : 'whole LGU') : v || 'nothing';

/** What differs between two states of a role, in lines short enough to read before saving (R18, R33). */
export interface RoleLines {
  details: string[];
  added: string[];
  removed: string[];
}
export function roleLines(
  was: { details: RoleDetailsValue; tabs: Tabs },
  now: { details: RoleDetailsValue; tabs: Tabs },
  catalog: PermissionCatalog | null,
): RoleLines {
  const a = tidy(was.details),
    b = tidy(now.details),
    ticks = permissionDiff({ scope: 'lgu', tabs: was.tabs }, { scope: 'lgu', tabs: now.tabs });
  return {
    details: FIELD_KEYS.filter((k) => a[k] !== b[k]).map((k) => `${FIELDS[k]}: ${shown(k, b[k])}${a[k] ? ` (was ${shown(k, a[k])})` : ''}`),
    added: withoutRepeats(accessLines(ticks.added, catalog)),
    removed: withoutRepeats(accessLines(ticks.removed, catalog)),
  };
}

/**
 * One role while it is being changed, on its page and in New role (26 Dec 2026): what it was opened from, what is on the
 * page now, and what of it is the person's own. A save is measured against the role it was opened from, so a list that is
 * read again in between never changes what was typed (R1), and a colleague's save goes under it (R31).
 */
export class RoleDraft {
  /** The role the changes were started from; null for a new role. */
  readonly base = signal<RoleRecord | null>(null);
  readonly details = signal<RoleDetailsValue>(emptyDetails());
  readonly ticks = signal<GrantDraft>({ scope: 'lgu', tabs: {} });
  readonly area = signal<RoleContacts | null>(null);
  /** Owner, 19 Dec 2026 (option A): whose records its people see, per Sakuna section. */
  readonly offices = signal<RoleOffices | null>(null);
  /** The list of sections, and the office list; empty until they were read. */
  readonly catalog = signal<PermissionCatalog | null>(null);
  readonly officeList = signal<readonly { id: string; name: string }[]>([]);
  readonly officesRead = signal<OfficesRead>('reading');
  /** The role everything was last taken over from, and the way back (R11). */
  readonly taken = signal<{ title: string; undo: () => void } | null>(null);

  /** The role's ticks as they were, without what the portal no longer has: opening such a role is no change (R14). */
  readonly baseTabs = computed<Tabs>(() => this.clean(this.base()?.grant ?? {}));
  /** Pages and actions the role still names and the portal no longer has. They go off with the next change of its ticks. */
  readonly gone = computed(() => {
    const c = this.catalog(),
      r = this.base();
    if (!c || !r) return [];
    const left = catalogueUnknowns({ scope: 'lgu', tabs: r.grant ?? {} }, c);
    return withoutRepeats(left.map((a) => accessLines([a], c, () => false)[0] ?? a)).map((x) =>
      x.replace(' (no longer in the portal)', ''),
    );
  });
  readonly diff = computed(() => permissionDiff({ scope: 'lgu', tabs: this.baseTabs() }, this.ticks()));
  readonly ticksChanged = computed(() => !!this.base() && this.diff().added.length + this.diff().removed.length > 0);
  readonly changedFields = computed(() => {
    const r = this.base();
    if (!r) return [];
    const was = tidy(detailsOf(r)),
      now = tidy(this.details());
    return FIELD_KEYS.filter((k) => was[k] !== now[k]);
  });
  /** Which contacts they see is only a question while they can see contacts at all. */
  readonly seesContacts = computed(() => contactActions(this.ticks().tabs).includes('View'));
  readonly areaChanged = computed(
    () => !!this.base() && this.seesContacts() && !same(sortedArea(this.base()!.contacts), sortedArea(this.area())),
  );
  readonly contactTicksChanged = computed(() => !!this.base() && !same(contactActions(this.baseTabs()), contactActions(this.ticks().tabs)));
  readonly officesChanged = computed(() => !!this.base() && !same(this.full(this.base()!.offices), this.full(this.offices())));
  readonly dirty = computed(() => this.changedFields().length > 0 || this.ticksChanged() || this.areaChanged() || this.officesChanged());
  readonly lines = computed(() =>
    roleLines(
      { details: detailsOf(this.base() ?? ({} as RoleRecord)), tabs: this.baseTabs() },
      { details: this.details(), tabs: this.ticks().tabs },
      this.catalog(),
    ),
  );

  open(r: RoleRecord | null) {
    this.base.set(r);
    this.details.set(r ? detailsOf(r) : emptyDetails());
    this.ticks.set({ scope: 'lgu', tabs: this.clean(r?.grant ?? {}) });
    this.area.set(sortedArea(r?.contacts));
    this.offices.set(r?.offices ? structuredClone(r.offices) : null);
    this.taken.set(null);
  }
  /** The list of sections arrived, perhaps after the role was opened. */
  useCatalog(c: PermissionCatalog) {
    this.catalog.set(c);
    this.ticks.update((d) => withoutUnknowns(d, c));
  }
  /** The office list as it was read; null when it couldn't be read now (an earlier one stays). */
  useOffices(list: readonly { id: string; name: string }[] | null) {
    if (list) this.officeList.set([...list].sort((a, b) => a.name.localeCompare(b.name)));
    this.officesRead.set(list || this.officeList().length ? 'read' : 'failed');
  }
  /**
   * Takes over what another role gives: its ticks, its offices and its contacts, also where it sets none (R11: only half of
   * it came along). `everything` also takes its details, all but the name and the law that creates it (R16, New role).
   */
  takeOver(from: RoleRecord, everything = false) {
    const was = { details: this.details(), ticks: this.ticks(), area: this.area(), offices: this.offices() };
    this.ticks.set({ scope: 'lgu', tabs: this.clean(from.grant ?? {}) });
    this.area.set(sortedArea(from.contacts));
    this.offices.set(from.offices ? structuredClone(from.offices) : null);
    if (everything) this.details.set({ ...detailsOf(from), title: was.details.title, basis: was.details.basis });
    this.taken.set({
      title: from.title,
      undo: () => {
        this.details.set(was.details);
        this.ticks.set(was.ticks);
        this.area.set(was.area);
        this.offices.set(was.offices);
        this.taken.set(null);
      },
    });
  }
  /** What a save sends: only what changed, and the offices as the Offices tab shows them (R9: a section nobody ever chose for). */
  body(mayGive: boolean): RoleBody {
    const r = this.base()!,
      now = tidy(this.details()),
      body: RoleBody = {};
    for (const k of this.changedFields()) Object.assign(body, { [k]: k === 'note' ? now.note || null : now[k] });
    if (this.ticksChanged()) body.grant = this.ticks().tabs;
    if (this.areaChanged()) body.contacts = sortedArea(this.area());
    const offices = this.full(this.offices());
    if ((this.officesChanged() || (mayGive && this.officeList().length)) && !same(offices, r.offices)) body.offices = offices;
    if (r.version) body.expected_version = r.version;
    return body;
  }
  /** The offices as they are saved: every section the role opens, none that it doesn't. */
  full(v: RoleOffices | null | undefined): RoleOffices | null {
    return roleOfficesFull(v ?? null, this.ticks().tabs, this.details().office, this.officeList());
  }
  /**
   * Somebody else saved this role first (R31): their version is what counts from here on, and what I changed goes on top of
   * it, unsaved. Answers what both changed, by its name on the page: there my choice stands and has to be looked at.
   */
  rebase(theirs: RoleRecord): string[] {
    const was = this.base();
    if (!was) {
      this.open(theirs);
      return [];
    }
    const both: string[] = [],
      old = tidy(detailsOf(was)),
      now = tidy(detailsOf(theirs)),
      mine = tidy(this.details()),
      details = detailsOf(theirs);
    for (const k of this.changedFields()) {
      Object.assign(details, { [k]: this.details()[k] });
      if (old[k] !== now[k] && now[k] !== mine[k]) both.push(FIELDS[k]);
    }
    const before = this.baseTabs(),
      after = this.clean(theirs.grant ?? {}),
      ticks = ticksOnto(before, this.ticks().tabs, after);
    if (this.ticksChanged() && !sameTicks(before, after)) both.push('What this role can do');
    const myOffices = this.officesChanged(),
      offices = myOffices
        ? officesOnto(this.full(was.offices), this.full(this.offices()), theirs.offices ?? null)
        : (theirs.offices ?? null);
    if (myOffices && !same(was.offices, theirs.offices)) both.push('Offices');
    const myArea = this.areaChanged(),
      area = myArea ? this.area() : sortedArea(theirs.contacts);
    if (myArea && !same(sortedArea(was.contacts), sortedArea(theirs.contacts))) both.push('Emergency contacts');
    this.open(theirs);
    this.details.set(details);
    this.ticks.set({ scope: 'lgu', tabs: ticks });
    this.offices.set(offices ? structuredClone(offices) : null);
    this.area.set(area);
    return both;
  }
  /** True when this role already holds what was sent: the save did arrive, and only its answer got lost (R3). */
  static holds(r: RoleRecord, sent: RoleBody): boolean {
    return (Object.keys(sent) as (keyof RoleBody)[]).every((k) => {
      if (k === 'expected_version') return true;
      if (k === 'grant') return sameTicks(r.grant, sent.grant);
      if (k === 'contacts') return same(sortedArea(r.contacts), sortedArea(sent.contacts));
      return same(r[k] || null, sent[k] || null);
    });
  }

  private clean(tabs: Tabs): Tabs {
    const c = this.catalog(),
      d: GrantDraft = { scope: 'lgu', tabs: structuredClone(tabs) };
    return c ? withoutUnknowns(d, c).tabs : d.tabs;
  }
}
