import type { Scope, TabGrant } from './access';
import type { PermissionCatalog, PermissionCatalogTab } from './admin-permissions-api';
import { AccessPart, AccessSection, hasPage } from './page-actions';

export interface GrantDraft {
  scope: Scope;
  tabs: Record<string, TabGrant>;
}

function atoms(tabs: Record<string, TabGrant>): Set<string> {
  const result = new Set<string>();
  for (const [key, grant] of Object.entries(tabs)) {
    result.add('tab:' + key);
    for (const sub of grant.subs) result.add('sub:' + key + ':' + sub);
    for (const [item, actions] of Object.entries(grant.items))
      for (const action of actions) result.add('act:' + key + ':' + item + ':' + action);
  }
  return result;
}

/** Same atoms and scope direction as backend access/grants.ts; order alone is not a change. */
export function permissionDiff(before: GrantDraft, after: GrantDraft): { added: string[]; removed: string[] } {
  const old = atoms(before.tabs),
    next = atoms(after.tabs);
  const added = [...next].filter((value) => !old.has(value)),
    removed = [...old].filter((value) => !next.has(value));
  if (before.scope === 'lgu' && after.scope !== 'lgu') removed.push('scope:lgu');
  else if (before.scope !== 'lgu' && after.scope === 'lgu') added.push('scope:lgu');
  else if (before.scope !== 'lgu' && after.scope !== 'lgu') {
    for (const place of after.scope) if (!before.scope.includes(place)) added.push('scope:' + place);
    for (const place of before.scope) if (!after.scope.includes(place)) removed.push('scope:' + place);
  }
  return { added, removed };
}

const itemsOf = (tab: PermissionCatalogTab): string[] =>
  tab.item_groups.length ? tab.item_groups.flatMap((group) => group.items) : tab.subs.map((sub) => sub.label);

/** Diagnose catalogue gaps without deleting, rebasing or normalizing the original draft. */
export function catalogueUnknowns(draft: GrantDraft, catalog: PermissionCatalog): string[] {
  const unknown = new Set<string>();
  if (draft.scope !== 'lgu') {
    const places = new Set(catalog.barangays.flatMap((place) => [place.id, place.name]));
    for (const place of draft.scope) if (!places.has(place)) unknown.add('scope:' + place);
  }
  for (const [key, grant] of Object.entries(draft.tabs)) {
    const tab = catalog.tabs.find((tab) => tab.key === key);
    if (!tab) {
      unknown.add('tab:' + key);
      continue;
    }
    for (const sub of grant.subs) if (!tab.subs.some((value) => value.slug === sub)) unknown.add('sub:' + key + ':' + sub);
    const items = new Set(itemsOf(tab)),
      actions = new Set(tab.actions);
    for (const [item, values] of Object.entries(grant.items)) {
      if (!items.has(item)) unknown.add('item:' + key + ':' + item);
      for (const action of values) if (!actions.has(action)) unknown.add('action:' + key + ':' + item + ':' + action);
    }
  }
  return [...unknown];
}

/**
 * The draft without what the catalogue no longer lists (a removed or renamed program, barangay, tab or action), for when
 * staff choose "Remove from their access". Never applied by itself: by default unknowns are kept and saving waits.
 */
export function withoutUnknowns(draft: GrantDraft, catalog: PermissionCatalog): GrantDraft {
  const next = structuredClone(draft);
  if (next.scope !== 'lgu') {
    const places = new Set(catalog.barangays.flatMap((place) => [place.id, place.name]));
    next.scope = next.scope.filter((place) => places.has(place));
  }
  for (const [key, grant] of Object.entries(next.tabs)) {
    const tab = catalog.tabs.find((t) => t.key === key);
    if (!tab) {
      delete next.tabs[key];
      continue;
    }
    grant.subs = grant.subs.filter((sub) => tab.subs.some((value) => value.slug === sub));
    const items = new Set(itemsOf(tab)),
      actions = new Set(tab.actions);
    for (const [item, values] of Object.entries(grant.items)) {
      if (!items.has(item)) delete grant.items[item];
      else grant.items[item] = values.filter((action) => actions.has(action));
    }
  }
  return next;
}

/**
 * The rules of the tick list (owner's polish of Administration, 26 Dec 2026), one place for people and for roles. A
 * section is what `core/page-actions.ts` offers of it; `saved` is what a tick brings back, as a rule the access as it is
 * saved now. What someone has and the list doesn't offer (a page that isn't in the portal yet) is never touched by a tick
 * beside it.
 */
type Saved = Pick<GrantDraft, 'tabs'> | null;
const unique = (...lists: readonly string[][]) => [...new Set(lists.flat())];
const hasAnyPage = (section: AccessSection, tabs: Record<string, TabGrant>) => section.pages.some((p) => hasPage(section, p, tabs));
const needsOf = (section: AccessSection, item: string, action: string): readonly string[] =>
  (section.pages.find((p) => p.item === item)?.actions ?? section.rowActions).find((a) => a.key === action)?.needs ?? [];

/** A section given anew keeps what it already had saved outside the ticks shown; with `rows`, its documents too. */
function fresh(section: AccessSection, saved: Saved, rows: boolean): TabGrant {
  const was = saved?.tabs[section.key];
  if (!was) return { subs: [], items: {} };
  const row = (item: string) => section.rows.some((g) => g.items.some((i) => i.key === item));
  return {
    subs: was.subs.filter((s) => !section.pages.some((p) => p.slug === s)),
    items: Object.fromEntries(
      Object.entries(was.items)
        .filter(([item]) => !section.pages.some((p) => p.item === item) && (rows || !row(item)))
        .map(([item, actions]) => [item, [...actions]]),
    ),
  };
}

/**
 * Ticks or unticks a page. Ticked again, it has the actions it was saved with. Without its last page a section is gone
 * with everything in it; where only pages were saved that aren't in the portal yet, it goes back to those.
 */
export function setPage(draft: GrantDraft, section: AccessSection, slug: string, on: boolean, saved: Saved = null): GrantDraft {
  const next = structuredClone(draft),
    page = section.pages.find((p) => p.slug === slug),
    was = saved?.tabs[section.key];
  if (!page) return next;
  if (on) {
    const grant = (next.tabs[section.key] ??= fresh(section, saved, true));
    if (!grant.subs.includes(slug)) grant.subs.push(slug);
    if (page.item)
      grant.items[page.item] = unique(['View'], grant.items[page.item] ?? [], was?.subs.includes(slug) ? (was.items[page.item] ?? []) : []);
    return next;
  }
  const grant = next.tabs[section.key];
  if (!grant) return next;
  grant.subs = grant.subs.filter((s) => s !== slug);
  if (page.item) delete grant.items[page.item];
  return hasAnyPage(section, next.tabs) ? next : setSection(next, section, null, saved);
}

/**
 * Ticks or unticks one action of a page or of a document. Doing anything lets them open it, so View and the page are
 * ticked with it, and what the action only works with; unticking one of those takes the action off too.
 */
export function setAction(
  draft: GrantDraft,
  section: AccessSection,
  item: string,
  action: string,
  on: boolean,
  saved: Saved = null,
): GrantDraft {
  const page = section.pages.find((p) => p.item === item),
    row = section.rows.some((g) => g.items.some((i) => i.key === item)),
    offered = page ? page.actions : section.rowActions;
  if (page && action === 'View') return setPage(draft, section, page.slug, on, saved);
  const next = structuredClone(draft);
  if ((!page && !row) || !offered.some((a) => a.key === action)) return next;
  if (on) {
    const grant = (next.tabs[section.key] ??= fresh(section, saved, false));
    if (page && !grant.subs.includes(page.slug)) grant.subs.push(page.slug);
    // A document is opened from a page: the first one lists them all.
    const first = section.pages[0];
    if (row && first && !hasAnyPage(section, next.tabs)) grant.subs.push(first.slug);
    grant.items[item] = unique(['View'], grant.items[item] ?? [], [...needsOf(section, item, action)], [action]);
    return next;
  }
  const grant = next.tabs[section.key],
    had = grant?.items[item];
  if (!grant || !had) return next;
  if (action === 'View') delete grant.items[item];
  else grant.items[item] = had.filter((a) => a !== action && !needsOf(section, item, a).includes(action));
  return next;
}

/** The same action for several documents at once. */
export const setActions = (
  draft: GrantDraft,
  section: AccessSection,
  items: readonly string[],
  action: string,
  on: boolean,
  saved: Saved = null,
): GrantDraft => items.reduce((d, item) => setAction(d, section, item, action, on, saved), draft);

/** Takes a whole section away (null), down to the pages saved that aren't in the portal yet, or puts it back as `grant` says. */
export function setSection(draft: GrantDraft, section: AccessSection, grant: TabGrant | null, saved: Saved = null): GrantDraft {
  const next = structuredClone(draft),
    was = saved?.tabs[section.key];
  if (grant) next.tabs[section.key] = structuredClone(grant);
  else if (was && !hasAnyPage(section, saved.tabs)) next.tabs[section.key] = structuredClone(was);
  else delete next.tabs[section.key];
  return next;
}

/** Gives or takes what one line of a review stands for (`accessParts`): its pages or documents, with the actions named there. */
export function withPart(
  draft: GrantDraft,
  part: Pick<AccessPart, 'section' | 'slugs' | 'items' | 'actions'>,
  on: boolean,
  saved: Saved = null,
): GrantDraft {
  const { section, slugs, items, actions } = part,
    whole = actions.includes('View'),
    // Without its page nothing of it is left, so only the page is unticked.
    each = whole && !on ? ['View'] : actions;
  let next = draft;
  for (const p of section.pages.filter((x) => slugs.includes(x.slug))) {
    if (whole) next = setPage(next, section, p.slug, on, saved);
    if (p.item) for (const a of each) if (a !== 'View') next = setAction(next, section, p.item, a, on, saved);
  }
  for (const item of items) for (const a of each) next = setAction(next, section, item, a, on, saved);
  return next;
}

/**
 * What one person changed (`mine`, starting from `base`) on top of what is saved now, when someone else saved first (26 Dec
 * 2026): what they ticked is ticked, what they unticked is gone, and the rest is as the other one left it. The barangays are
 * the newest ones, as the tick list doesn't change them.
 */
export function rebased(latest: GrantDraft, base: GrantDraft, mine: GrantDraft, sections: readonly AccessSection[]): GrantDraft {
  const { added, removed } = permissionDiff(base, mine),
    read = (atom: string) => {
      const [kind, key = '', ...rest] = atom.split(':'),
        action = kind === 'act' ? (rest.pop() ?? '') : '';
      return { kind, name: rest.join(':'), action, section: sections.find((s) => s.key === key) };
    };
  let next = structuredClone(latest);
  for (const { kind, name, action, section } of added.map(read)) {
    if (section && kind === 'sub') next = setPage(next, section, name, true);
    if (section && kind === 'act') next = setAction(next, section, name, action, true);
  }
  const off = removed.map(read);
  for (const { kind, name, action, section } of off) if (section && kind === 'act') next = setAction(next, section, name, action, false);
  for (const { kind, name, section } of off) if (section && kind === 'sub') next = setPage(next, section, name, false);
  return next;
}

/**
 * Whether the next step stays inside what someone may change who has only Grant, or only Revoke, compared with what is saved:
 * a wrong tick of one's own can always be taken back (P49). With both of them everything goes.
 */
export function staysWithin(saved: GrantDraft, now: GrantDraft, next: GrantDraft, may: { give: boolean; take: boolean }): boolean {
  if (may.give === may.take) return may.give;
  const was = permissionDiff(saved, now),
    then = permissionDiff(saved, next);
  return may.give ? then.removed.every((a) => was.removed.includes(a)) : then.added.every((a) => was.added.includes(a));
}
