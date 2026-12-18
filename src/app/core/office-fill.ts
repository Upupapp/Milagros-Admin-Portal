import type { Scope, TabGrant } from './access';
import { CoordinationApi } from './coordination-api';
import { contactActions } from './contacts-access';
import type { RoleContacts, RoleOfficeKey, RoleOfficeMode, RoleOffices } from './roles-api';
import { DOMAINS, DomainSpec, OfficeAccessApi, Ref, hasFunction, noHolding } from './office-access-api';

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

export interface FillResult {
  /** Sections given the role's office. */
  filled: string[];
  /** Sections that already had an office, left as they were. */
  kept: string[];
  /** Sections only the Super Admin can fill (evacuee monitoring, relief), when someone else is signed in. */
  needsSuperAdmin: string[];
  /** The role's office is not in the office list (or the role has none). */
  noOffice: boolean;
}

/**
 * Owner, 18 Dec 2026: a person's Sakuna offices start as their role's office. After a role is given (or an account is
 * made with one), each Sakuna section their access opens gets the role's office, but only where they have no office
 * yet, so an assignment made by hand is never replaced. Office assignments stays for the exceptions.
 */
export async function fillOfficesFromRole(
  api: OfficeAccessApi,
  who: { personId: string; profileId: string | null; tabs: Record<string, TabGrant> },
  roleOffice: string,
  actorIsSuperAdmin: boolean,
  /** Owner, 19 Dec 2026 (option A): the offices set on the role, which replace the person's offices in those sections. */
  roleOffices: RoleOffices | null = null,
): Promise<FillResult> {
  const out: FillResult = { filled: [], kept: [], needsSuperAdmin: [], noOffice: false };
  const sections = sectionsWithQueues(who.tabs);
  if (!sections.length) return out;
  let office: Ref | null | undefined;
  for (const d of sections) {
    if (d.superAdminOnly && !actorIsSuperAdmin) {
      out.needsSuperAdmin.push(d.item);
      continue;
    }
    const { holdings, offices } = await api.holdings(d);
    if (office === undefined) office = officeFor(roleOffice, offices);
    // Without the role's own office only the sections the role sets to every office, chosen offices or none can be filled.
    if (!office && !(roleOffices?.[d.key as RoleOfficeKey] && roleOffices[d.key as RoleOfficeKey]!.mode !== 'own')) {
      out.noOffice = true;
      if (!roleOffices) return out;
      continue;
    }
    const h = holdings.get(who.personId) ?? noHolding(who.personId, d);
    const set = roleOffices?.[d.key as RoleOfficeKey];
    if (set) {
      const ids = officeIdsFor(set, office, offices);
      if (!ids) {
        out.noOffice = true;
        continue;
      }
      if (!sameIds(ids, h.office_ids)) await api.save(d, who.personId, who.profileId, h.version, { office_ids: ids, extra: h.extra });
      out.filled.push(d.item);
      continue;
    }
    if (h.office_ids.length || !office) {
      out.kept.push(d.item);
      continue;
    }
    await api.save(d, who.personId, who.profileId, h.version, { office_ids: [office.id], extra: h.extra });
    out.filled.push(d.item);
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
const sameIds = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

/** One line for after a role is given: "Their Sakuna office is now MDRRMO for Command & response and Damage & needs." */
export function fillWords(r: FillResult, roleOffice: string): string {
  const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs.at(-1));
  const parts: string[] = [];
  if (r.filled.length > 2) parts.push(`Their offices in ${r.filled.length} Sakuna sections are now the role's.`);
  else if (r.filled.length) parts.push(`Their offices for ${list(r.filled)} are now the role's.`);
  if (r.noOffice) parts.push(`Their role's office isn't in the office list, so set their Sakuna offices on their page (Offices).`);
  if (r.needsSuperAdmin.length) parts.push(`Only the Super Admin can set their office for ${list(r.needsSuperAdmin)}.`);
  return parts.join(' ');
}

/**
 * Owner, 18 Dec 2026 ("which contacts belong with the role"): when a role opens emergency contacts and the person has
 * no contacts area yet, it starts as the role's office in their barangays (every barangay for a whole-LGU person).
 * An area set by hand is never replaced; the person's page still changes it for exceptions.
 */
export async function fillContactsFromRole(
  coord: CoordinationApi,
  who: { personId: string; tabs: Record<string, TabGrant>; scope: Scope },
  roleOffice: string,
  roleContacts: RoleContacts | null = null,
): Promise<string> {
  if (!contactActions(who.tabs).includes('View') || (!roleOffice.trim() && !roleContacts)) return '';
  const a = await coord.assignment(who.personId);
  if (a.scope) return '';
  const [ctx, brgys] = await Promise.all([coord.context(), coord.barangays()]);
  // The role sets which contacts (owner, 18 Dec 2026): copy it. A barangay role with no barangays of its own keeps the
  // person's barangays.
  if (roleContacts) {
    const mine =
      who.scope === 'lgu'
        ? []
        : brgys.items
            .filter((b) => (who.scope as string[]).some((x) => x === b.id || x.toLowerCase() === b.name.toLowerCase()))
            .map((b) => b.id);
    const barangay_ids = roleContacts.lgu ? [] : roleContacts.barangay_ids.length ? roleContacts.barangay_ids : mine;
    await coord.assign(who.personId, {
      lgu: roleContacts.lgu,
      office_ids: roleContacts.lgu ? [] : roleContacts.office_ids,
      barangay_ids,
      event_ids: [],
      centre_ids: [],
      expected_version: a.version,
    });
    return roleContacts.lgu ? 'They see every emergency contact, as their role sets.' : 'They see the emergency contacts their role sets.';
  }
  const office = officeFor(roleOffice, ctx.choices?.offices ?? []);
  if (!office) return "Their role's office isn't in the office list, so choose their emergency contacts on their page.";
  const all = brgys.items;
  const barangay_ids =
    who.scope === 'lgu'
      ? all.map((b) => b.id)
      : all.filter((b) => (who.scope as string[]).some((x) => x === b.id || x.toLowerCase() === b.name.toLowerCase())).map((b) => b.id);
  await coord.assign(who.personId, {
    lgu: false,
    office_ids: [office.id],
    barangay_ids,
    event_ids: [],
    centre_ids: [],
    expected_version: a.version,
  });
  return `They see the emergency contacts of ${roleOffice}${who.scope === 'lgu' ? '' : ' in their barangays'}.`;
}
