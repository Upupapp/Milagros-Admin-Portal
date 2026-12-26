import { apiHidden, can, canOpenSub, type Person, type Scope, type TabGrant } from './access';
import { displayLabel } from './display-text';
import { feesInServices } from './guards';
import { TABS } from './nav';
import type { DomainSpec, Holding, Ref } from './office-access-api';
import { roleGives, type RoleSetup } from './office-fill';
import { listed, officeState } from './office-needs';
import { residentEntries } from './resident-groups';
import { sakunaEntries } from './sakuna-groups';
import { textHas } from './text-match';

/**
 * A staff account in words, for Admin users (26 Dec 2026): which pages it opens, by the side menu's own names and in its
 * order, how that differs from its role, which offices it has, and which role "Put back" gives back. Nothing here reads
 * or saves anything (`pages/live/staff-book.ts` reads, `pages/live/admin-user-panel.ts` saves).
 */

export type Tabs = Record<string, TabGrant>;

/** A staff account as the server lists it (`GET /staff/users?include=access`). */
export interface StaffAccount {
  id: string;
  person_id: string;
  name: string;
  /** Some accounts were made without one, and nobody can sign in to those. */
  email: string | null;
  /** The role's title on the day it was given; {@link roleName} says what it is called today. */
  role: string;
  role_key: string | null;
  super_admin: boolean;
  scope: Scope;
  tab_count: number;
  disabled_at: string | null;
  /** When they were last in the portal; only whoever changes accounts is sent it, and an older server sends none. */
  last_in_at?: string | null;
  version: number;
  person?: { tabs: Tabs } | null;
}
/** A role as `GET /staff/roles` gives it, as far as these pages need it. */
export interface StaffRole extends RoleSetup {
  key: string;
  title: string;
  scope: 'lgu' | 'barangay';
  office?: string;
  grant?: Tabs;
}

export const tabsOf = (u: Pick<StaffAccount, 'person'>): Tabs => u.person?.tabs ?? {};

/** "MS" for "MSWDO Staff 2", also for "Ñ": the round badge beside a name. */
export function initials(name: string): string {
  const words = name.split(/\s+/).filter((w) => /^\p{L}/u.test(w));
  return (
    words
      .slice(0, 2)
      .map((w) => [...w][0].toUpperCase())
      .join('') || '·'
  );
}

/** Nobody gave this account a role yet: a new account made without one is stored under the title "Custom". */
export const noRole = (u: StaffAccount): boolean => !u.super_admin && !u.role_key && /^(custom)?$/i.test(u.role.trim());
/** The role as Roles calls it today: a person keeps the title of the day it was given. */
export const roleName = (u: StaffAccount, role: StaffRole | null | undefined): string =>
  noRole(u) ? 'No role yet' : (role?.title ?? u.role);

/** "Whole LGU", "Tawad and Bacolod", "Tawad, Bacolod and 14 more". */
export function scopeShort(s: Scope): string {
  if (s === 'lgu') return 'Whole LGU';
  if (!s.length) return 'No barangay yet';
  return s.length <= 3 ? listed(s) : s.slice(0, 2).join(', ') + ' and ' + (s.length - 2) + ' more';
}
export const sameScope = (a: Scope, b: Scope): boolean =>
  a === 'lgu' || b === 'lgu' ? a === b : a.length === b.length && a.every((x) => b.includes(x));

/** Whether every word typed is in the person's name, email or role, whatever its accents and capitals. */
export function accountHas(u: StaffAccount, role: string, typed: string): boolean {
  const all = [u.name, u.email ?? '', role].join(' ');
  return typed
    .trim()
    .split(/\s+/)
    .every((w) => textHas(all, w));
}

/** One section of the side menu with pages in it. */
export interface SectionPages {
  key: string;
  label: string;
  pages: string[];
}
const WITHHELD = TABS.flatMap((t) => t.subs.filter((s) => apiHidden(t.key, s.slug)).map((s) => t.key + '/' + s.slug));
const asPerson = (tabs: Tabs): Person => ({ id: '', name: '', role: '', superAdmin: false, scope: 'lgu', tabs, withheld: WITHHELD });

/**
 * The pages this access opens, as the side menu lists them for that person (`layout/shell.ts`): a tick that opens nothing
 * in the portal is left out, and so is a section without a page.
 */
export function pagesOf(tabs: Tabs): SectionPages[] {
  const p = asPerson(tabs);
  return TABS.flatMap((t) => {
    if (!tabs[t.key]) return [];
    const own: readonly { label: string }[] =
      t.key === 'sakuna'
        ? sakunaEntries(p, 'api', t.subs)
        : t.key === 'residents'
          ? residentEntries(p, 'api', t.subs)
          : t.subs.filter((s) => canOpenSub(p, t.key, s.slug) && !feesInServices(p, t.key, s.slug));
    return own.length ? [{ key: t.key, label: t.label, pages: own.map((s) => displayLabel(s.label)) }] : [];
  });
}

/** Whether this account can open Relief & logistics, which somebody who reviews relief requests needs first. */
export function opensRelief(u: StaffAccount): boolean {
  if (u.super_admin) return true;
  const p = asPerson(tabsOf(u));
  return canOpenSub(p, 'sakuna', 'relief-and-logistics') && can(p, 'sakuna', 'Relief & logistics', 'View');
}

/** "Dashboard, Sakuna and 3 more": the sections someone opens, on one line. '' when they open nothing. */
export function opensText(u: StaffAccount): string {
  if (u.super_admin) return 'Everything';
  const names = pagesOf(tabsOf(u)).map((s) => s.label);
  return names.length <= 3 ? listed(names) : names.slice(0, 2).join(', ') + ' and ' + (names.length - 2) + ' more';
}

/** What a section gains or loses. */
export interface SectionChange extends SectionPages {
  /** The section itself comes or goes. */
  whole: boolean;
}
export interface AccessChange {
  gets: SectionChange[];
  loses: SectionChange[];
  /** Sections that stay, where other things can be done than before. */
  inside: string[];
  /** Sections that stay exactly as they are. */
  stays: string[];
}
const slugOf = (label: string) =>
  label
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/**
 * What changes for someone when their access goes from one to the other, by the names they see: whole sections, pages,
 * the documents and programs they work on, and what they can do there. Also used to compare a person with their role.
 */
export function accessChange(before: Tabs, after: Tabs): AccessChange {
  const out: AccessChange = { gets: [], loses: [], inside: [], stays: [] };
  const was = new Map(pagesOf(before).map((s) => [s.key, s] as const)),
    now = new Map(pagesOf(after).map((s) => [s.key, s] as const));
  for (const t of TABS) {
    const a = was.get(t.key),
      b = now.get(t.key);
    if (!a || !b) {
      if (a) out.loses.push({ ...a, whole: true });
      if (b) out.gets.push({ ...b, whole: true });
      continue;
    }
    const x = before[t.key],
      y = after[t.key];
    // An access item is a page of the section (Hotlines) or, on Dokyu and Tulong, a document or program (Medical AICS).
    const isPage = (item: string) => t.key === 'sakuna' || t.subs.some((s) => s.slug === slugOf(item));
    const works = (g: TabGrant) =>
      Object.entries(g.items ?? {})
        .filter(([i, acts]) => acts.includes('View') && (!isPage(i) || g.subs.includes(slugOf(i))))
        .map(([i]) => i);
    const kinds = (g: TabGrant, other: TabGrant) => {
      const has = works(other);
      return works(g)
        .filter((i) => !isPage(i) && !has.includes(i))
        .map((i) => displayLabel(i));
    };
    const gets = [...b.pages.filter((p) => !a.pages.includes(p)), ...kinds(y, x)],
      loses = [...a.pages.filter((p) => !b.pages.includes(p)), ...kinds(x, y)];
    if (gets.length) out.gets.push({ key: t.key, label: t.label, pages: gets, whole: false });
    if (loses.length) out.loses.push({ key: t.key, label: t.label, pages: loses, whole: false });
    const both = works(y);
    const acts = (g: TabGrant, i: string) => [...g.items[i]].sort().join('|');
    if (works(x).some((i) => both.includes(i) && acts(x, i) !== acts(y, i))) out.inside.push(t.label);
    else if (!gets.length && !loses.length) out.stays.push(t.label);
  }
  return out;
}
export const nothingChanges = (c: AccessChange): boolean => !c.gets.length && !c.loses.length && !c.inside.length;

/** "Sakuna: Hotlines, Disasters and 4 more"; a section with one page is only its name. */
export function sectionText(s: SectionChange, most = 4): string {
  const n = s.pages.length;
  if (s.whole && n < 2) return s.label;
  return s.label + ': ' + (n <= most ? listed(s.pages) : s.pages.slice(0, most - 1).join(', ') + ' and ' + (n - most + 1) + ' more');
}
/** A person against their role, in one line: "also Sakuna, more in Tulong, without Payments". '' when nothing differs. */
export function differenceText(d: AccessChange): string {
  const names = (all: SectionChange[], whole: boolean) => all.filter((s) => s.whole === whole).map((s) => s.label);
  const more = names(d.gets, false),
    less = names(d.loses, false);
  const parts: [string, string[]][] = [
    ['also ', names(d.gets, true)],
    ['more in ', more],
    ['without ', names(d.loses, true)],
    ['less in ', less],
    ['other actions in ', d.inside.filter((l) => !more.includes(l) && !less.includes(l))],
  ];
  return parts
    .filter(([, xs]) => xs.length)
    .map(([word, xs]) => word + listed(xs))
    .join(', ');
}

/** One Sakuna section's offices: who has which, and the offices there are. */
export interface SectionOffices {
  d: DomainSpec;
  holdings: ReadonlyMap<string, Holding>;
  offices: readonly Ref[];
}
export interface OfficeSum {
  /** The offices they have by name, each with the sections it is for. */
  held: { name: string; sections: string[] }[];
  /** Sections where they have every office there is. */
  every: string[];
  /** Sections they open without an office, so their lists there are empty. */
  needs: DomainSpec[];
  /** The same, but the role gives no office there on purpose. */
  byRole: string[];
  /** Sections with an office set that they can't open. */
  waiting: string[];
  /** The offices are the ones their role gives. Null when there is no role to compare with. */
  asRole: boolean | null;
}
export function officeSum(u: StaffAccount, lists: readonly SectionOffices[], role: StaffRole | null): OfficeSum {
  const out: OfficeSum = { held: [], every: [], needs: [], byRole: [], waiting: [], asRole: role ? true : null };
  // An account that is turned off keeps its offices: what counts is what it would have once it is on again.
  const who = { ...u, disabled_at: null };
  for (const { d, holdings, offices } of lists) {
    const held = holdings.get(u.person_id),
      ids = held?.office_ids ?? [];
    const state = officeState(who, d, held, role);
    if (state === 'needs') out.needs.push(d);
    if (state === 'by-role') out.byRole.push(d.label);
    if (state === 'waiting') {
      out.waiting.push(d.label);
      continue;
    }
    if (role && (state === 'has' || state === 'needs')) {
      const given = (roleGives(role, d, offices) ?? []).filter((id) => offices.some((o) => o.id === id));
      if (given.length !== ids.length || given.some((id) => !ids.includes(id))) out.asRole = false;
    }
    if (!ids.length) continue;
    if (offices.length > 1 && offices.every((o) => ids.includes(o.id))) {
      out.every.push(d.label);
      continue;
    }
    for (const id of ids) {
      const name = offices.find((o) => o.id === id)?.name ?? 'An office that is no longer listed';
      const one = out.held.find((h) => h.name === name);
      if (one) one.sections.push(d.label);
      else out.held.push({ name, sections: [d.label] });
    }
  }
  return out;
}

/** The parts of an account that can change while someone has it open, and how they read in a sentence. */
export type AccountPart = 'name' | 'role' | 'scope' | 'pages' | 'off';
const PART_WORDS: Record<AccountPart, string> = {
  name: 'the name',
  role: 'the role',
  scope: 'the barangays',
  pages: 'what they can do',
  off: 'whether the account is on',
};
/** The same access in one order, so two reads of it compare equal. */
function canon(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canon).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (!v || typeof v !== 'object') return v;
  const o = v as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(o)
      .sort()
      .map((k) => [k, canon(o[k])]),
  );
}
export const sameTabs = (a: Tabs, b: Tabs): boolean => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
/**
 * An access without the one thing the server doesn't take any more (`INVALID_GRANT` names it: a tab, and in it a page, an
 * item or one action of an item). Null when that isn't in it, so nobody asks a second time for nothing.
 */
export function withoutRefused(tabs: Tabs, details: unknown): Tabs | null {
  const d = (details && typeof details === 'object' ? details : {}) as { tab?: string; sub?: string; item?: string; action?: string },
    g = d.tab ? tabs[d.tab] : undefined;
  if (!d.tab || !g) return null;
  const but = <T>(o: Record<string, T>, key: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));
  if (d.item) {
    const acts = g.items[d.item];
    if (!acts || (d.action && !acts.includes(d.action))) return null;
    const left = d.action ? acts.filter((a) => a !== d.action) : [];
    return { ...tabs, [d.tab]: { ...g, items: { ...but(g.items, d.item), ...(left.length ? { [d.item]: left } : {}) } } };
  }
  if (d.sub) return g.subs.includes(d.sub) ? { ...tabs, [d.tab]: { ...g, subs: g.subs.filter((s) => s !== d.sub) } } : null;
  return but(tabs, d.tab);
}
/** What is different between two reads of one account. It compares the pages themselves, not how many there are. */
export function accountChanges(a: StaffAccount, b: StaffAccount): AccountPart[] {
  const out: AccountPart[] = [];
  if (a.name !== b.name) out.push('name');
  if (a.role_key !== b.role_key || a.role !== b.role) out.push('role');
  if (!sameScope(a.scope, b.scope)) out.push('scope');
  if (!sameTabs(tabsOf(a), tabsOf(b))) out.push('pages');
  if (!a.disabled_at !== !b.disabled_at) out.push('off');
  return out;
}
/** "the role and the barangays". */
export const changeWords = (parts: readonly AccountPart[]): string => listed(parts.map((p) => PART_WORDS[p]));

/** What the Audit log keeps of an account on each side of a role change. */
export interface RoleSnap {
  role?: string;
  roleKey?: string | null;
  scope?: Scope;
  tabs?: Tabs;
}
export interface RoleEntry {
  at?: string;
  before?: RoleSnap | null;
  after?: RoleSnap | null;
}
/** What Put back gives back: the role before the last change, with exactly the pages and barangays they had then. */
export interface RoleWas {
  /** When the change was made that Put back undoes. */
  at: string;
  /** Null when they had pages of their own and no role from the list. */
  key: string | null;
  title: string;
  scope: Scope;
  tabs: Tabs;
}
/** A role change within this long of the one before it, back to what that one replaced, is a Put back of it. */
const PUT_BACK_WINDOW_MS = 30 * 60 * 1000;
const reverses = (last: RoleEntry, prev: RoleEntry): boolean =>
  (prev.before?.roleKey ?? '') === (last.after?.roleKey ?? '') && (prev.after?.roleKey ?? '') === (last.before?.roleKey ?? '');
/**
 * Whether the last role change undid the one before it, so Put back is not offered again. Only when the two are close
 * together: a role given back days later is a new change, which Put back may undo (live test, 17 Dec 2026).
 */
export function undidTheOneBefore(last: RoleEntry | undefined, prev: RoleEntry | undefined): boolean {
  if (!last || !prev) return false;
  const gap = last.at && prev.at ? Date.parse(last.at) - Date.parse(prev.at) : NaN;
  return gap >= 0 && gap <= PUT_BACK_WINDOW_MS && reverses(last, prev);
}
/**
 * Whether an entry changed their role. Giving the role they already hold reads X → X: it is not a change Put back can
 * undo, and it must not hide the change before it (live test, 19 Dec 2026).
 */
export const changedRole = (x: RoleEntry): boolean => (x.before?.roleKey ?? '') !== (x.after?.roleKey ?? '');

/**
 * The role Put back offers, from their role changes with the newest first; null when there is none. A change and its
 * reversal cancel out, so the one before them is offered next (owner, 19 Dec 2026). `undone` holds the times of the
 * changes Put back undid on this visit: those never come back, however long ago they were made.
 *
 * An account that had neither a role nor a page before has nothing to put back (26 Dec 2026: the button offered "Custom",
 * a role that never was, and took everything away).
 */
export function roleToPutBack(entries: readonly RoleEntry[], u: StaffAccount, undone: ReadonlySet<string> = new Set()): RoleWas | null {
  const all = entries.filter(changedRole);
  let i = 0;
  while (all[i + 1] && (undidTheOneBefore(all[i], all[i + 1]) || (undone.has(all[i + 1].at ?? '') && reverses(all[i], all[i + 1])))) i += 2;
  const last: RoleEntry = all[i] ?? {},
    was = last.before;
  if (!was || !last.after?.roleKey || last.after.roleKey !== u.role_key) return null;
  const tabs = was.tabs ?? {};
  if (!was.roleKey && !Object.keys(tabs).length) return null;
  return { at: last.at ?? '', key: was.roleKey ?? null, title: was.role ?? '', scope: was.scope ?? u.scope, tabs };
}
