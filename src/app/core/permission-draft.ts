import type { Scope, TabGrant } from './access';
import type { PermissionCatalog, PermissionCatalogTab } from './admin-permissions-api';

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

export function changePermissionAction(draft: GrantDraft, tab: PermissionCatalogTab, item: string, action: string): GrantDraft {
  const next = structuredClone(draft),
    grant = next.tabs[tab.key];
  if (!grant || !itemsOf(tab).includes(item) || !tab.actions.includes(action)) return next;
  const old = grant.items[item] ?? [];
  const actions = old.includes(action)
    ? action === 'View'
      ? []
      : old.filter((value) => value !== action)
    : [...new Set([...old, action, 'View'])];
  if (actions.length) grant.items[item] = actions;
  else delete grant.items[item];
  if (tab.item_groups.length === 0) {
    const slug = tab.subs.find((sub) => sub.label === item)?.slug;
    if (slug && actions.length && !grant.subs.includes(slug)) grant.subs.push(slug);
    if (slug && !actions.length) grant.subs = grant.subs.filter((value) => value !== slug);
  }
  if (grant.subs.length === 0) delete next.tabs[tab.key];
  return next;
}

export function changePermissionSub(draft: GrantDraft, tab: PermissionCatalogTab, slug: string): GrantDraft {
  const next = structuredClone(draft),
    grant = next.tabs[tab.key],
    sub = tab.subs.find((sub) => sub.slug === slug);
  if (!grant || !sub) return next;
  const on = grant.subs.includes(slug);
  grant.subs = on ? grant.subs.filter((value) => value !== slug) : [...grant.subs, slug];
  if (tab.item_groups.length === 0) {
    if (on) delete grant.items[sub.label];
    else if (!grant.items[sub.label]?.length) grant.items[sub.label] = ['View'];
  }
  if (grant.subs.length === 0) delete next.tabs[tab.key];
  return next;
}

export function changePermissionTab(draft: GrantDraft, tab: PermissionCatalogTab): GrantDraft {
  const next = structuredClone(draft);
  if (next.tabs[tab.key]) delete next.tabs[tab.key];
  else if (tab.subs.length) {
    const first = tab.subs[0]!;
    next.tabs[tab.key] = { subs: [first.slug], items: tab.item_groups.length ? {} : { [first.label]: ['View'] } };
  }
  return next;
}
