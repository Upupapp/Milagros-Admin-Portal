import type { Scope, TabGrant } from './access';
import { CoordinationApi, type CoordinationScope } from './coordination-api';
import { ApiError, describeError } from './api-client';
import { contactActions } from './contacts-access';
import type { RoleContacts, RoleOfficeKey, RoleOfficeMode, RoleOffices } from './roles-api';
import {
  type AssignmentDraft,
  DOMAINS,
  DomainSpec,
  OfficeAccessApi,
  type OfficeDomain,
  Ref,
  hasFunction,
  noHolding,
} from './office-access-api';

/** The office in the list whose name is the role's office ("Municipal Disaster Risk Reduction Management Office"). */
export function officeFor(roleOffice: string, offices: readonly Ref[]): Ref | null {
  const want = roleOffice.trim().toLowerCase();
  if (!want) return null;
  return offices.find((o) => o.name.trim().toLowerCase() === want) ?? null;
}

/** The Sakuna sections whose queue the access opens (a section's page with View). */
export function sectionsWithQueues(tabs: Record<string, TabGrant>): DomainSpec[] {
  return DOMAINS.filter((d) => hasFunction({ superAdmin: false, tabs }, d));
}

/** The parts of a role that giving it sets on a person. */
export interface RoleSetup {
  key?: string | null;
  office?: string;
  offices?: RoleOffices | null;
  contacts?: RoleContacts | null;
}
/** The role a person had until now, with the pages and barangays they had: what came with it goes with it. */
export interface RoleBefore extends RoleSetup {
  tabs?: Record<string, TabGrant>;
  scope?: Scope;
}

/**
 * The ready-made roles that bring their own office on the server, whoever gives them, and every emergency contact to someone
 * who has none (Milagros-Backend access/role-rulings.ts `assignRoleRulingOffices`: the two MDRRMO roles). So nobody has to
 * ask the Super Admin for it afterwards (26 Dec 2026: the Municipal Administrator was told to, for nothing).
 */
const BRINGS_OFFICE: ReadonlySet<string> = new Set(['mdrrmo', 'mdrrmo-staff']);

/**
 * The office ids a role gives in one section: the choice set on the role there, else its own office (and every office for
 * the MDRRMO's damage reports, as the server gives them). Null when that is the role's own office and it isn't in the list.
 */
export function roleGives(role: RoleSetup, d: DomainSpec, offices: readonly Ref[]): string[] | null {
  const own = officeFor(role.office ?? '', offices),
    set = role.offices?.[d.key as RoleOfficeKey];
  if (set) return officeIdsFor(set, own, offices);
  if (d.key === 'damage' && BRINGS_OFFICE.has(role.key ?? '')) return offices.map((o) => o.id).sort();
  return own ? [own.id] : null;
}

/**
 * The offices someone has once a role is given, in a section that role opens: the role's own choice (`asRole`), or the ones
 * chosen for this person, which stay. One rule for the save and for the box that says it before (26 Dec 2026: Change role
 * promised the new role's office where one chosen for the person stays).
 */
export function officesAfter(
  role: RoleSetup,
  from: RoleSetup | null | undefined,
  d: DomainSpec,
  offices: readonly Ref[],
  had: readonly string[],
  { onlyEmpty = false, remembered = false }: { onlyEmpty?: boolean; remembered?: boolean } = {},
): { ids: string[]; asRole: boolean; chosen: string[] } {
  const gives = roleGives(role, d, offices),
    gave = from ? (roleGives(from, d, offices) ?? []) : [],
    // Chosen for this person: what the role before gave is not (it goes with that role).
    chosen = had.filter((id) => !gave.includes(id) || (remembered && !!gives?.includes(id))),
    set = !!role.offices?.[d.key as RoleOfficeKey];
  return gives && (!chosen.length || (set && !onlyEmpty)) ? { ids: gives, asRole: true, chosen } : { ids: chosen, asRole: false, chosen };
}

/** One section's offices (and warehouses, centers or disasters) as they were before this change. */
export interface OfficesBefore extends AssignmentDraft {
  key: OfficeDomain;
}

export interface FillResult {
  /** Sections given the role's office. */
  filled: string[];
  /** Sections that already had an office, left as they were. */
  kept: string[];
  /** Of those, the ones chosen for this person only, when another role was given: they stay, and the message names them. */
  byHand: string[];
  /** Sections the new role doesn't open: their offices came off. */
  cleared: string[];
  /** Warehouses that came off, because the person no longer has their office there. */
  warehousesOff: string[];
  /** Evacuation centers they still receive evacuees at (chosen for them, whatever their role), and the ones that came off. */
  centres: string[];
  centresOff: string[];
  /** Sections only the Super Admin sees and sets (evacuee monitoring, relief), when someone else is signed in. */
  needsSuperAdmin: string[];
  /** Sections that must wait: a turned-off account is given nothing more by the server. */
  later: string[];
  /** The role's office is not in the office list (or the role has none). */
  noOffice: boolean;
  /** Sections that couldn't be read or saved, each with the reason: the others are done. */
  failed: { label: string; why: string }[];
  /** What each changed section had before, so Put back can give back exactly that. */
  before: OfficesBefore[];
  /** Every office, as the lists named them. */
  offices: readonly Ref[];
}
export const nothingFilled = (): FillResult => ({
  filled: [],
  kept: [],
  byHand: [],
  cleared: [],
  warehousesOff: [],
  centres: [],
  centresOff: [],
  needsSuperAdmin: [],
  later: [],
  noOffice: false,
  failed: [],
  before: [],
  offices: [],
});

export interface FillOptions {
  key?: string | null;
  /**
   * U4 (26 Dec 2026): the role they had until now. Without it (a new account) nothing is taken off. With it, what came with
   * the old role goes: someone who moved to another office kept seeing the old one's records, and none of the new one's.
   */
  from?: RoleBefore | null;
  /** Only sections without any office are filled ("Give what the role gives", an account turned on again). */
  onlyEmpty?: boolean;
  /** What they had before the change that is being put back, so it is given back exactly. */
  remembered?: readonly OfficesBefore[];
}

const sameIds = (a: readonly string[] | null, b: readonly string[] | null) =>
  a === b || (!!a && !!b && a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]));

/**
 * A role that brings its own office by itself leaves nothing to ask, unless an earlier role may have left another one there.
 * Asked by the save and by the box before it.
 */
export function comesAlone(role: RoleSetup, d: DomainSpec, from: RoleBefore | null | undefined): boolean {
  if (!BRINGS_OFFICE.has(role.key ?? '') || (role.offices?.[d.key as RoleOfficeKey]?.mode ?? 'own') !== 'own') return false;
  const sameOffice = (from?.office ?? '').trim().toLowerCase() === (role.office ?? '').trim().toLowerCase();
  return !from || sameOffice || (!!from.tabs && !hasFunction({ superAdmin: false, tabs: from.tabs }, d));
}

/**
 * Owner, 18 Dec 2026: a person's Sakuna offices start as their role's office. After a role is given (or an account is
 * made with one), each Sakuna section their access opens gets the role's office, but only where they have no office
 * yet, so an assignment made by hand is never replaced. Office assignments stays for the exceptions.
 *
 * Someone who gets another role (`from`, 26 Dec 2026): the office of the old role goes with the old role, also where the new
 * one opens nothing; an office chosen for this person stays and is named; a warehouse goes with its office.
 */
export async function fillOfficesFromRole(
  api: OfficeAccessApi,
  who: { personId: string; tabs: Record<string, TabGrant>; disabled?: boolean },
  roleOffice: string,
  actorIsSuperAdmin: boolean,
  /** Owner, 19 Dec 2026 (option A): the offices set on the role, which replace the person's offices in those sections. */
  roleOffices: RoleOffices | null = null,
  { key, from, onlyEmpty = false, remembered }: FillOptions = {},
): Promise<FillResult> {
  const out = nothingFilled(),
    role: RoleSetup = { key, office: roleOffice, offices: roleOffices },
    opens = new Set(sectionsWithQueues(who.tabs).map((d) => d.key));
  for (const d of DOMAINS)
    if (d.superAdminOnly && !actorIsSuperAdmin && opens.has(d.key) && !comesAlone(role, d, from)) out.needsSuperAdmin.push(d.label);
  const sections = DOMAINS.filter((d) => (opens.has(d.key) || !!from) && (!d.superAdminOnly || actorIsSuperAdmin)),
    // Read side by side: on a weak line, six answers one after another keep the box busy for long.
    reads = sections.map((d) => api.holdings(d));
  for (const r of reads) r.catch(() => undefined);
  let refs: ReturnType<OfficeAccessApi['references']> | undefined;
  const places = () => (refs ??= api.references());

  for (const [i, d] of sections.entries()) {
    try {
      const { holdings, offices } = await reads[i];
      out.offices = offices;
      const h = holdings.get(who.personId) ?? noHolding(who.personId, d),
        open = opens.has(d.key),
        gives = roleGives(role, d, offices),
        known = remembered?.find((x) => x.key === d.key),
        had = known ?? h,
        after = officesAfter(role, from, d, offices, had.office_ids, { onlyEmpty, remembered: !!known }),
        chosen = after.chosen,
        set = !!role.offices?.[d.key as RoleOfficeKey],
        asRole = open && after.asRole;
      let want: string[] = open ? after.ids : [];
      let extra = had.extra;
      if (open && !gives && (set || !chosen.length)) out.noOffice = true;

      if (d.extra === 'warehouses' && extra?.length && (known || !sameIds(want, h.office_ids))) {
        const all = await places();
        if (all.missing.includes('warehouses')) throw new ApiError(0, 'NETWORK', 'The warehouses could not be read');
        const at = new Map(all.warehouses.map((w) => [w.id, w] as const)),
          off = extra.filter((id) => !want.includes(at.get(id)?.office_id ?? ''));
        out.warehousesOff.push(...off.map((id) => at.get(id)?.name ?? 'A warehouse'));
        extra = extra.filter((id) => !off.includes(id));
      }
      if (d.extra === 'centres' && extra?.length && from) {
        const all = await places();
        (open ? out.centres : out.centresOff).push(...extra.map((id) => all.centres.find((c) => c.id === id)?.name ?? 'a center'));
        if (!open) extra = [];
      }
      // The server gives a turned-off account nothing more, but still takes away (ASSIGNMENT_TARGET_DISABLED).
      const waits = !!who.disabled && want.some((id) => !h.office_ids.includes(id));
      if (waits) {
        out.later.push(d.label);
        want = want.filter((id) => h.office_ids.includes(id));
        extra = extra?.filter((id) => !h.extra || h.extra.includes(id)) ?? extra;
      }

      const changed = !sameIds(want, h.office_ids) || !sameIds(extra, h.extra);
      if (changed) {
        await api.save(d, who.personId, null, h.version, { office_ids: want, extra });
        out.before.push({ key: d.key, office_ids: h.office_ids, extra: h.extra });
      }
      if (waits) continue;
      if (!open) {
        if (changed && h.office_ids.length) out.cleared.push(d.label);
      } else if (asRole) {
        if (changed || !onlyEmpty) out.filled.push(d.label);
      } else if (chosen.length) out.kept.push(d.label);
      // Named, so nobody is surprised by it later. "Only these disasters" was chosen for the person too, and hides every other report.
      if (open && from && ((!asRole && chosen.some((id) => !gives?.includes(id))) || (d.extra === 'events' && !!extra?.length)))
        out.byHand.push(d.label);
    } catch (e) {
      out.failed.push({ label: d.label, why: describeError(e) });
    }
  }
  return out;
}

/** The office ids a role's choice gives, or null when it is "its own office" and the role's office is not in the list. */
export function officeIdsFor(set: { mode: RoleOfficeMode; office_ids: string[] }, own: Ref | null | undefined, offices: readonly Ref[]) {
  if (set.mode === 'own') return own ? [own.id] : null;
  if (set.mode === 'all') return offices.map((o) => o.id).sort();
  if (set.mode === 'none') return [];
  return [...set.office_ids].sort();
}

const list = (xs: readonly string[]) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs.at(-1));

/** What was done, for after a role is given: "Their offices for Incident reports and Damage & needs are now the role's." */
function doneWords(r: FillResult): string[] {
  const parts: string[] = [];
  if (r.filled.length > 2) parts.push(`Their offices on ${r.filled.length} Sakuna pages are now the role's.`);
  else if (r.filled.length) parts.push(`Their offices for ${list(r.filled)} are now the role's.`);
  else if (r.cleared.length) parts.push("Their old offices came off: this role doesn't need them.");
  if (r.byHand.length) parts.push(`Kept, set for them only: ${list(r.byHand)}.`);
  if (r.warehousesOff.length)
    parts.push(
      `${list(r.warehousesOff)} came off: ${r.warehousesOff.length === 1 ? 'it belongs' : 'they belong'} to an office they no longer have.`,
    );
  if (r.centres.length) parts.push(`They still receive evacuees at ${list(r.centres)}.`);
  if (r.centresOff.length) parts.push(`They no longer receive evacuees at ${list(r.centresOff)}.`);
  return parts;
}
/** What is still to do, and who does it. */
function leftWords(r: FillResult, roleOffice: string): string[] {
  const parts: string[] = [];
  if (r.noOffice)
    parts.push(
      roleOffice.trim()
        ? "Their role's office isn't in the office list, so choose their offices on their page, under Offices."
        : 'Their role has no office, so choose their offices on their page, under Offices.',
    );
  if (r.later.length) parts.push(`Their account is turned off, so their offices for ${list(r.later)} are set when it is turned on.`);
  if (r.needsSuperAdmin.length) parts.push(`Ask the Super Admin to check their offices for ${list(r.needsSuperAdmin)}.`);
  // One reason said once: a line that dropped stops every page after it for the same reason.
  for (const why of new Set(r.failed.map((f) => f.why)))
    parts.push(
      `Their offices for ${list(r.failed.filter((f) => f.why === why).map((f) => f.label))} couldn't be set (${why.replace(/\.$/, '')}). Set them on their page, under Offices.`,
    );
  return parts;
}
export const fillWords = (r: FillResult, roleOffice: string): string => [...doneWords(r), ...leftWords(r, roleOffice)].join(' ');

const ASK_CONTACTS = 'Ask the Super Admin to choose which emergency contacts they see.';
/** Barangay ids for a person's barangays: every one for the whole LGU. */
const idsOf = (scope: Scope, all: readonly { id: string; name: string }[]) =>
  (scope === 'lgu' ? all : all.filter((b) => (scope as string[]).some((x) => x === b.id || x.toLowerCase() === b.name.toLowerCase()))).map(
    (b) => b.id,
  );

/** The role gives every emergency contact: chosen so on the role, or one of the MDRRMO's two, which bring them on the server. */
export const givesEveryContact = (role: RoleSetup): boolean =>
  !!role.contacts?.lgu || (!role.contacts && BRINGS_OFFICE.has(role.key ?? ''));

/** Which contacts a role gives someone with these barangays; null when its office isn't in the list. */
function contactsOf(
  role: RoleSetup,
  scope: Scope,
  offices: readonly Ref[],
  barangays: readonly { id: string; name: string }[],
): Omit<CoordinationScope, 'event_ids' | 'centre_ids'> | null {
  const c = role.contacts;
  if (givesEveryContact(role)) return { lgu: true, office_ids: [], barangay_ids: [] };
  // A barangay role with no barangays of its own keeps the person's barangays.
  if (c)
    return {
      lgu: false,
      office_ids: c.office_ids,
      barangay_ids: c.barangay_ids.length ? c.barangay_ids : scope === 'lgu' ? [] : idsOf(scope, barangays),
    };
  const office = officeFor(role.office ?? '', offices);
  return office ? { lgu: false, office_ids: [office.id], barangay_ids: idsOf(scope, barangays) } : null;
}

const sameArea = (a: CoordinationScope | null, b: CoordinationScope | null) =>
  !!a && !!b && a.lgu === b.lgu && (['office_ids', 'barangay_ids', 'event_ids', 'centre_ids'] as const).every((k) => sameIds(a[k], b[k]));

/**
 * A role gives someone with these barangays exactly the contacts they see now. True for the role they had: the contacts came
 * with it and go with it. False: they were chosen for this person, and stay. Asked by the save and by the box before it.
 */
export function givesContacts(
  role: RoleSetup,
  scope: Scope,
  offices: readonly Ref[],
  barangays: readonly { id: string; name: string }[],
  now: CoordinationScope | null,
): boolean {
  const gives = contactsOf(role, scope, offices, barangays);
  return !!gives && sameArea({ ...gives, event_ids: [], centre_ids: [] }, now);
}

interface ContactsResult {
  done: string;
  left: string;
  /** Which contacts they saw before; undefined when it was not read or not changed. */
  before?: CoordinationScope | null;
}
interface ContactsOptions {
  key?: string | null;
  from?: RoleBefore | null;
  remembered?: CoordinationScope | null;
  /** Every office, when it is known already. */
  offices?: readonly Ref[];
}

/**
 * Owner, 18 Dec 2026 ("which contacts belong with the role"): when a role opens emergency contacts and the person has
 * no contacts area yet, it starts as the role's office in their barangays (every barangay for a whole-LGU person).
 * An area set by hand is never replaced; the person's page still changes it for exceptions. An area that came with the role
 * before (`from`, 26 Dec 2026) isn't one set by hand: it becomes the new role's.
 */
async function contactsFromRole(
  coord: CoordinationApi,
  who: { personId: string; tabs: Record<string, TabGrant>; scope: Scope },
  role: RoleSetup,
  replace: boolean,
  actorIsSuperAdmin: boolean,
  { from, remembered, offices }: ContactsOptions,
): Promise<ContactsResult> {
  const brings = BRINGS_OFFICE.has(role.key ?? '');
  if (!contactActions(who.tabs).includes('View') || (!role.office?.trim() && !role.contacts && !brings && !from))
    return { done: '', left: '' };
  const a = await coord.assignment(who.personId).catch((e: unknown) => {
    if (actorIsSuperAdmin) throw e;
    return null;
  });
  if (!a) return { done: '', left: ASK_CONTACTS };
  const replaced = replace && !!role.contacts;
  if (a.scope && !replaced && !from) return { done: '', left: '' };
  if (remembered && sameArea(remembered, a.scope)) return { done: '', left: '' };
  const [ctx, brgys] = await Promise.all([
      actorIsSuperAdmin && !offices?.length ? coord.context() : Promise.resolve(null),
      coord.barangays(),
    ]),
    all = offices?.length ? offices : (ctx?.choices?.offices ?? []);
  if (a.scope && !replaced && !remembered && !givesContacts(from!, from!.scope ?? who.scope, all, brgys.items, a.scope)) {
    // Chosen for this person: it stays, unless it only stood at barangays they no longer have.
    const r = await areaFollows(coord, who, from!.scope ?? who.scope, actorIsSuperAdmin, a, brgys.items);
    if (r.done || r.left || !from!.tabs || contactActions(from!.tabs).includes('View')) return r;
    // They couldn't open contacts until now, so nobody saw that those of an earlier role are still set for them.
    if (givesContacts(role, who.scope, all, brgys.items, a.scope)) return r;
    const left = 'They see the emergency contacts that were set for them earlier. Check those under Emergency contacts.';
    return { done: '', left: actorIsSuperAdmin ? left : ASK_CONTACTS };
  }
  const want = remembered ?? contactsOf(role, who.scope, all, brgys.items),
    next = want && { event_ids: [], centre_ids: [], ...want };
  if (next && sameArea(next, a.scope)) return { done: '', left: '' };
  if (!actorIsSuperAdmin) return { done: '', left: ASK_CONTACTS };
  if (!next)
    return {
      done: '',
      left: `${role.office?.trim() ? "Their role's office isn't in the office list" : 'Their role has no office'}, so choose their emergency contacts on their page.`,
    };
  await coord.assign(who.personId, { ...next, expected_version: a.version });
  const done = remembered
    ? 'They see the emergency contacts they saw before.'
    : next.lgu
      ? 'They see every emergency contact' + (role.contacts ? ', as their role sets.' : '.')
      : role.contacts
        ? 'They see the emergency contacts their role sets.'
        : `They see the emergency contacts of ${role.office}${who.scope === 'lgu' ? '' : ' in their barangays'}.`;
  return { done, left: '', before: a.scope };
}
export async function fillContactsFromRole(
  coord: CoordinationApi,
  who: { personId: string; tabs: Record<string, TabGrant>; scope: Scope },
  roleOffice: string,
  roleContacts: RoleContacts | null = null,
  /** Owner, 19 Dec 2026: a role that sets its contacts gives them, like its offices, replacing the person's area. */
  replace = false,
  /**
   * The server lets only the Super Admin, signed in as themselves, set a contacts area (PUT /staff/coordination-access,
   * 403 SUPER_ADMIN_ONLY). Anyone else is told whom to ask, and nothing is sent.
   */
  actorIsSuperAdmin = true,
  more: ContactsOptions = {},
): Promise<string> {
  const role = { key: more.key, office: roleOffice, contacts: roleContacts },
    r = await contactsFromRole(coord, who, role, replace, actorIsSuperAdmin, more);
  return r.done || r.left;
}

/** The contacts area after a move to other barangays: see {@link moveContacts}. */
async function areaFollows(
  coord: CoordinationApi,
  who: { personId: string; scope: Scope },
  before: Scope,
  actorIsSuperAdmin: boolean,
  a: { version: number; scope: CoordinationScope | null },
  all: readonly { id: string; name: string }[],
): Promise<ContactsResult> {
  const none = { done: '', left: '' },
    area = a.scope?.barangay_ids ?? [],
    now = idsOf(who.scope, all),
    old = idsOf(before, all);
  if (!a.scope || !area.length || !now.length || now.every((id) => area.includes(id))) return none;
  // Narrowed by hand to some of their barangays, and one of them is still theirs: that choice stays.
  if (!sameIds(area, old) && now.some((id) => area.includes(id))) return none;
  if (!area.every((id) => old.includes(id))) {
    const at = list(area.map((id) => all.find((b) => b.id === id)?.name ?? 'another barangay'));
    return { done: '', left: `Their emergency contacts are still those of ${at}. Change them under Emergency contacts.` };
  }
  const place = who.scope === 'lgu' ? 'the whole LGU' : who.scope.length > 3 ? 'their new barangays' : list(who.scope);
  if (!actorIsSuperAdmin)
    return { done: '', left: `Ask the Super Admin to move their emergency contacts to ${place}: they see none there yet.` };
  await coord.assign(who.personId, { ...a.scope, barangay_ids: now, expected_version: a.version });
  return { done: `Their emergency contacts moved along to ${place}.`, left: '', before: a.scope };
}

/**
 * U16 (26 Dec 2026): someone who moves to another barangay. The server shows a contact only when it is in the person's
 * barangays **and** in their contacts area, so an area that still stands at the old barangay leaves them with an empty list.
 * An area that held only their old barangays moves along; one that was chosen otherwise stays, and the message says so.
 */
export async function moveContacts(
  coord: CoordinationApi,
  who: { personId: string; tabs: Record<string, TabGrant>; scope: Scope },
  before: Scope,
  actorIsSuperAdmin: boolean,
): Promise<string> {
  if (!contactActions(who.tabs).includes('View')) return '';
  const a = await coord.assignment(who.personId);
  if (!a.scope?.barangay_ids.length) return '';
  const r = await areaFollows(coord, who, before, actorIsSuperAdmin, a, (await coord.barangays()).items);
  return r.done || r.left;
}

/** What Put back needs to give back exactly what a role change took: kept in memory only, never in the browser's storage. */
export interface SetupBefore {
  offices: OfficesBefore[];
  contacts: CoordinationScope | null;
}
export interface SetUp {
  /** The signed-in person is the Super Admin, as themselves. */
  superAdmin: boolean;
  /** The role they had until now (none for a new account). */
  from?: RoleBefore | null;
  /** "Give what the role gives" and turning an account on again: only what is empty is filled. */
  onlyEmpty?: boolean;
  /** What they had before the change that is being put back. */
  remembered?: SetupBefore | null;
}
type Apis = { offices: OfficeAccessApi; coord: CoordinationApi };
type Who = { personId: string; tabs: Record<string, TabGrant>; scope: Scope; disabled?: boolean };

/**
 * Owner, 19 Dec 2026 ("make sure all is centralized"): what happens after a role is given, the same wherever it is given
 * (Admin users, Create staff account, moving people off a deleted role): their Sakuna offices and their emergency contacts
 * become the role's. The words are for the person giving the role; a failure never undoes the role, it says what to do.
 */
export async function setUpRole(
  apis: Apis,
  who: Who,
  role: RoleSetup,
  { superAdmin, from, onlyEmpty = false, remembered }: SetUp,
): Promise<{ words: string; left: string; before: SetupBefore }> {
  const before: SetupBefore = { offices: [], contacts: null };
  if (!role.office && !role.contacts && !role.offices && !from) return { words: '', left: '', before };
  const done: string[] = [],
    left: string[] = [];
  const r = await fillOfficesFromRole(apis.offices, who, role.office ?? '', superAdmin, role.offices ?? null, {
    key: role.key,
    from,
    onlyEmpty,
    remembered: remembered?.offices,
  });
  before.offices = r.before;
  if (role.office || role.offices || from) {
    done.push(...doneWords(r));
    left.push(...leftWords(r, role.office ?? ''));
  }
  try {
    const more = { from, remembered: remembered?.contacts, offices: r.offices };
    const c = await contactsFromRole(apis.coord, who, role, !onlyEmpty, superAdmin, more);
    before.contacts = c.before ?? null;
    done.push(c.done);
    left.push(c.left);
  } catch (e) {
    const why = describeError(e).replace(/\.$/, '');
    left.push(`Their emergency contacts couldn't be set (${why}). Choose them on their page, under Emergency contacts.`);
  }
  const line = (xs: string[]) => xs.filter(Boolean).join(' ');
  return { words: line([...done, ...left]), left: line(left), before };
}

/**
 * The same, in one line for Create staff account and for moving people off a deleted role. `replace: false` only fills what is
 * empty. `from`: the role they had until now, when there was one, so what came with it goes with it.
 */
export async function setUpFromRole(
  apis: Apis,
  who: Who,
  role: RoleSetup,
  actorIsSuperAdmin: boolean,
  replace = true,
  from: RoleBefore | null = null,
): Promise<string> {
  return (await setUpRole(apis, who, role, { superAdmin: actorIsSuperAdmin, onlyEmpty: !replace, from })).words;
}
