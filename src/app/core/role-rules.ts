import { API_SAKUNA_SUBS, scopeAfterRole, type Scope, type TabGrant } from './access';
import { displayLabel } from './display-text';
import { TABS, TAB_ITEMS, tabByKey } from './nav';
import { UNUSED_ACTIONS, actionName, isOffered, pageName } from './page-actions';
import type { RoleOffices, RoleRecord } from './roles-api';
import { textHas } from './text-match';

/**
 * What the pages about roles work out the same way: names, what a role opens, who can take money, and how one person's
 * changes go on top of a colleague's (Roles, New role, giving a role, deleting one). Nothing here reads or saves.
 */
type Tabs = Record<string, TabGrant>;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** A role's name as the server compares it (its `lib/fold-text.ts`): small letters, no accents, one space (R12, R47). */
export const foldTitle = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** What the server makes a role's address from (its access/admin.ts `slug`): the first 60 letters and digits; '' without any (R48). */
export const roleSlug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

/**
 * The address for a new role (R30). Two long names can share their first 60 letters, and a renamed or deleted role keeps
 * its first address: then the next free number goes behind it, so a name nobody uses is never refused as "already exists".
 */
export function freeRoleKey(title: string, taken: Iterable<string>): string {
  const used = new Set(taken),
    key = roleSlug(title);
  if (!key) return '';
  let next = key;
  for (let n = 2; used.has(next); n++) next = roleSlug(key.slice(0, 55) + '-' + n);
  return next;
}

/** The role that already has this name, whatever its capitals, accents and spaces; none for an empty name. */
export function sameTitleAs<T extends { key: string; title: string }>(title: string, roles: readonly T[], exceptKey = ''): T | null {
  const want = foldTitle(title);
  return want ? (roles.find((r) => r.key !== exceptKey && foldTitle(r.title) === want) ?? null) : null;
}

/**
 * What is wrong with a role's title, said under the field (R12, R47, R48); '' when nothing is. An empty one is asked for
 * elsewhere. Two roles with one name can't be told apart when a role is given, and a deleted one can come back.
 */
export function titleProblem(
  title: string,
  roles: readonly { key: string; title: string }[],
  deleted: readonly { key: string; title: string }[] = [],
  exceptKey = '',
): string {
  if (!title.trim()) return '';
  if (!roleSlug(title)) return 'A title needs at least one letter or number.';
  const taken = sameTitleAs(title, roles, exceptKey);
  if (taken) return `There is already a role named “${taken.title}”.`;
  const gone = sameTitleAs(title, deleted, exceptKey);
  return gone ? `“${gone.title}” is a built-in role that was deleted. Put it back instead, or choose another title.` : '';
}

/** A role's note without the bracket about who decided it, which was never meant for staff ("(owner, 18 Nov 2026 …)", R25). */
export const plainNote = (note: string | null | undefined): string =>
  (note ?? '')
    .replace(/\s*\((?:owner|Kim|Ericson)\b[^)]*\)/gi, '')
    .replace(/\s+([.,;])/g, '$1')
    .trim();

/**
 * The pages of a section that can be opened in this portal, counted as the tick list counts them; what is stored for a page
 * that isn't here yet stays stored and isn't counted (B6).
 */
export const pagesHere = (tabs: Tabs | null | undefined, tab: string): string[] => {
  const known = tabByKey(tab)?.subs ?? [];
  return (tabs?.[tab]?.subs ?? []).filter((s) => isOffered(tab, s) && known.some((k) => k.slug === s));
};

/** The sections a role opens, by the side menu's names and in its order. */
export function opensSections(tabs: Tabs | null | undefined): { key: string; label: string; pages: number }[] {
  const order = (key: string) => {
    const i = TABS.findIndex((t) => t.key === key);
    return i < 0 ? TABS.length : i;
  };
  return Object.keys(tabs ?? {})
    .map((key) => ({ key, label: displayLabel(tabByKey(key)?.label ?? key), pages: pagesHere(tabs, key).length }))
    .filter((x) => x.pages > 0)
    .sort((a, b) => order(a.key) - order(b.key));
}

/** "Residents, Tulong, Sakuna and 2 more": what a role opens, in a few words, for the list; '' for a role that opens nothing yet. */
export const opensText = (tabs: Tabs | null | undefined, most = 3): string =>
  someNames(
    opensSections(tabs).map((s) => s.label),
    most,
  );

/**
 * What of a role has the words someone searches for ("who can release relief?", R27): a section, a page by its name in the side
 * menu, or an action, document or program ticked there: "Sakuna › Relief & logistics: Release relief". '' when nothing has.
 */
export function opensLike(tabs: Tabs | null | undefined, query: string): string {
  const sections = opensSections(tabs),
    whole = sections.find((s) => textHas(s.label, query));
  if (whole) return whole.label;
  for (const { key, label } of sections) {
    const subs = (tabByKey(key)?.subs ?? []).filter((s) => pagesHere(tabs, key).includes(s.slug)),
      page = subs.find((s) => textHas(pageName(key, s.slug, s.label), query) || textHas(s.label, query));
    if (page) return `${label} › ${pageName(key, page.slug, page.label)}`;
    for (const [item, actions] of Object.entries(tabs?.[key]?.items ?? {})) {
      const sub = subs.find((s) => s.label === item);
      // What stands under a page that can't be opened isn't something the role gives.
      if (!sub && !TAB_ITEMS[key]) continue;
      const name = sub ? pageName(key, sub.slug, sub.label) : displayLabel(item),
        does = actions.find((a) => a !== 'View' && !UNUSED_ACTIONS[key]?.includes(a) && textHas(`${name} ${actionName(a)}`, query));
      if (textHas(name, query)) return `${label} › ${name}`;
      if (does) return `${label} › ${name}: ${actionName(does)}`;
    }
  }
  return '';
}

/** Pages of Sakuna that stand inside another page of the side menu: Hotlines › Coordination directory. */
const pagesInside = (tabs: Tabs | null | undefined, tab: string): string[] =>
  tab !== 'sakuna'
    ? []
    : (tabs?.[tab]?.subs ?? []).filter((s) => API_SAKUNA_SUBS.includes(s) && isOffered(tab, s) && !pagesHere(tabs, tab).includes(s));

/**
 * "Sakuna (9 pages), Payments (1 page)": the same with the number of pages, for the role's own page. As many as the tick list
 * says: the review said "10 pages" of a role that had "All 14 pages" one step before (26 Dec 2026).
 */
export const opensWithPages = (tabs: Tabs | null | undefined): string =>
  opensSections(tabs)
    .map((s) => ({ label: s.label, n: s.pages + pagesInside(tabs, s.key).length }))
    .map(({ label, n }) => `${label} (${n} ${n === 1 ? 'page' : 'pages'})`)
    .join(', ') || 'Nothing yet';

/** "Ana", "Ana and Ben", "Ana, Ben and Carla". */
export const listWords = (xs: readonly string[]): string =>
  xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1];

/** "Ana, Ben, Carla and 4 more": one more than fits is named rather than counted, "and 1 more" is no shorter than the name itself. */
export const someNames = (xs: readonly string[], most = 4): string =>
  xs.length <= most + 1 ? listWords(xs) : xs.slice(0, most).join(', ') + ' and ' + (xs.length - most) + ' more';

export const people = (n: number): string => (n === 1 ? '1 person' : n + ' people');

/** Who a role is for: "Staff, Municipal Health Office", "Elected, Barangay hall (own barangays)". The level comes first, so it is never cut off (R37). */
export function roleIsFor(r: Pick<RoleRecord, 'level' | 'office' | 'scope'>): string {
  return [r.level, r.office].filter(Boolean).join(', ') + (r.scope === 'barangay' ? ' (own barangays)' : '');
}

/**
 * The roles that can take a payment or give a refund. The server looks at the role itself, never at its ticks
 * (Milagros-Backend payments/cashier.ts; access.ts `canRecordPayment` says the same), so a copy of one can't, and one of
 * them still can when Payments is taken off it (R6).
 */
export const CASHIER_ROLES: readonly string[] = ['treasurer', 'treasurer-staff', 'barangay-treasurer'];
/**
 * One sentence about money on a role, or '' when there is nothing to say: nobody finds out at the counter that a role made
 * from the Treasurer's can't take a payment.
 */
export function moneyWords(r: { key?: string; grant?: Tabs | null }, roles: readonly { key: string; title: string }[]): string {
  const cashier = CASHIER_ROLES.includes(r.key ?? ''),
    sees = pagesHere(r.grant, 'payments').length > 0;
  if (cashier)
    return sees ? '' : 'This role can take payments and give refunds, also without Payments ticked: that belongs to the role itself.';
  if (!sees) return '';
  const who = cashierNames(roles);
  return (
    "With this role they see payments, but they can't take a payment or give a refund. " +
    (who ? `Only ${who} can: give one of those to whoever works at the counter.` : "Only the Treasurer's roles can.")
  );
}
/** "Municipal Treasurer, Treasurer's staff or Barangay Treasurer", by the names they have here now. */
export const cashierNames = (roles: readonly { key: string; title: string }[], exceptKey = ''): string => {
  const names = CASHIER_ROLES.filter((k) => k !== exceptKey)
    .map((k) => roles.find((r) => r.key === k)?.title)
    .filter((t): t is string => !!t);
  return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' or ' + names[names.length - 1];
};

/** Things that were in `was` and aren't in `now` go, things that are new in `now` come; everything else is as `theirs` has it. */
const listOnto = (was: readonly string[], now: readonly string[], theirs: readonly string[]) => [
  ...theirs.filter((x) => !was.includes(x) || now.includes(x)),
  ...now.filter((x) => !was.includes(x) && !theirs.includes(x)),
];
/**
 * My ticks on top of a colleague's (R31): what I ticked is on, what I took off is off, and everything I didn't touch is as
 * they saved it. `base` is what my changes were started from.
 */
export function ticksOnto(base: Tabs, mine: Tabs, theirs: Tabs): Tabs {
  const out = structuredClone(theirs);
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine)])) {
    const was = base[key],
      now = mine[key];
    if (same(was, now)) continue;
    if (!now) {
      delete out[key];
      continue;
    }
    // They took the whole section off while I was working in it: my section stays, whole, and the page says that both changed it.
    if (!out[key]) {
      out[key] = structuredClone(now);
      continue;
    }
    const at = out[key],
      items = { ...at.items };
    for (const item of new Set([...Object.keys(was?.items ?? {}), ...Object.keys(now.items)])) {
      const list = listOnto(was?.items[item] ?? [], now.items[item] ?? [], at.items[item] ?? []);
      if (list.length) items[item] = list;
      else delete items[item];
    }
    const subs = listOnto(was?.subs ?? [], now.subs, at.subs);
    if (subs.length) out[key] = { subs, items };
    else delete out[key];
  }
  return out;
}
/** The same for the offices, section by section. */
export function officesOnto(base: RoleOffices | null, mine: RoleOffices | null, theirs: RoleOffices | null): RoleOffices | null {
  const out: RoleOffices = structuredClone(theirs ?? {});
  for (const k of new Set([...Object.keys(base ?? {}), ...Object.keys(mine ?? {})]) as Set<keyof RoleOffices>)
    if (!same(base?.[k], mine?.[k])) {
      if (mine?.[k]) out[k] = structuredClone(mine[k]);
      else delete out[k];
    }
  return Object.keys(out).length ? out : null;
}

/** How what a person can do differs from their role, by section and only for pages this portal has. */
export interface AccessGap {
  /** Sections they have beyond the role: giving the role again takes these away. */
  more: string[];
  /** Sections of the role they don't have. */
  less: string[];
  /** Sections both have, with other pages or actions inside. */
  other: string[];
}
/**
 * A section as the server writes it on a person: a ticked page can be looked at, and a page with a tick is open (its
 * access/grants.ts `normaliseGrantTree`). A role may have it stored shorter, and that is no difference.
 */
function written(key: string, g: TabGrant): TabGrant {
  const tab = tabByKey(key);
  if (!tab || TAB_ITEMS[key]) return g;
  const subs = new Set(g.subs),
    items = { ...g.items };
  for (const s of tab.subs) {
    if (items[s.label]?.length) subs.add(s.slug);
    else if (subs.has(s.slug)) items[s.label] = ['View'];
  }
  return { subs: [...subs], items };
}
/** The ticks of a section that do something in this portal: a difference nobody can see is no difference. */
const atoms = (tabs: Tabs, key: string): Set<string> => {
  const g = written(key, tabs[key] ?? { subs: [], items: {} }),
    away = new Set((tabByKey(key)?.subs ?? []).filter((s) => !isOffered(key, s.slug)).map((s) => s.label)),
    works = (a: string) => !UNUSED_ACTIONS[key]?.includes(a);
  return new Set([
    ...g.subs.filter((s) => isOffered(key, s)),
    ...Object.entries(g.items).flatMap(([item, acts]) => (away.has(item) ? [] : acts.filter(works).map((a) => item + '\u0000' + a))),
  ]);
};
export function accessGap(have: Tabs | null | undefined, role: Tabs | null | undefined): AccessGap {
  const mine = opensSections(have),
    gives = opensSections(role);
  return {
    more: mine.filter((s) => !gives.some((g) => g.key === s.key)).map((s) => s.label),
    less: gives.filter((g) => !mine.some((s) => s.key === g.key)).map((g) => g.label),
    other: gives
      .filter((g) => mine.some((s) => s.key === g.key))
      .filter((g) => {
        const a = atoms(have!, g.key),
          b = atoms(role!, g.key);
        return a.size !== b.size || [...a].some((x) => !b.has(x));
      })
      .map((g) => g.label),
  };
}
export const noGap = (g: AccessGap) => !g.more.length && !g.less.length && !g.other.length;
/**
 * What of somebody's access none of these gives: whole sections, and the sections that stay with a page or an action less. With
 * the role as it is now and as it was before a change, only what was given to this person by hand is left.
 */
export function accessLost(
  have: Tabs | null | undefined,
  gives: readonly (Tabs | null | undefined)[],
): { sections: string[]; inside: string[] } {
  const lost: ReturnType<typeof accessLost> = { sections: [], inside: [] };
  for (const s of opensSections(have)) {
    const given = new Set(gives.flatMap((g) => [...atoms(g ?? {}, s.key)]));
    if ([...atoms(have!, s.key)].every((x) => given.has(x))) continue;
    lost[gives.some((g) => pagesHere(g, s.key).length) ? 'inside' : 'sections'].push(s.label);
  }
  return lost;
}
/**
 * Something that every one of these gives and somebody doesn't have: taken off for this person by hand, or it never reached them.
 * With the role as it is now and as it was before a change, giving the role would bring it back.
 */
export function accessShort(have: Tabs | null | undefined, gives: readonly (Tabs | null | undefined)[]): boolean {
  return opensSections(gives[0]).some((s) => {
    const mine = atoms(have ?? {}, s.key),
      given = gives.map((g) => atoms(g ?? {}, s.key));
    return [...given[0]].some((x) => !mine.has(x) && given.every((g) => g.has(x)));
  });
}
/** "Payments, and some pages or actions in Tulong"; '' when nothing goes. */
export const lostWords = ({ sections, inside }: ReturnType<typeof accessLost>): string =>
  [listWords(sections), inside.length ? 'some pages or actions in ' + listWords(inside) : ''].filter(Boolean).join(', and ');
/** Same pages and actions, also for what this portal doesn't show: nothing to give again. */
export function sameTicks(a: Tabs | null | undefined, b: Tabs | null | undefined): boolean {
  const flat = (t: Tabs | null | undefined) =>
    Object.entries(t ?? {})
      .map(([k, g]) => [k, written(k, g)] as const)
      .flatMap(([k, g]) => [
        ...g.subs.map((s) => k + '/' + s),
        ...Object.entries(g.items).flatMap(([i, acts]) => acts.map((x) => k + '/' + i + '/' + x)),
      ])
      .sort();
  return same(flat(a), flat(b));
}

/** What giving a role does to a person's barangays: they get the whole LGU, they are left with none, or ('') they stay as they are. */
export function barangayChange(now: Scope, roleScope: 'lgu' | 'barangay' | undefined): '' | 'whole' | 'none' {
  const after = scopeAfterRole(now, roleScope);
  if (same(after, now)) return '';
  return after === 'lgu' ? 'whole' : 'none';
}
