import type { PermissionCatalog, PermissionCatalogTab } from '../app/core/admin-permissions-api';
import { TABS, TAB_ITEMS, subSlug } from '../app/core/nav';
import {
  SERVER_ADVISORY_ACTIONS,
  SERVER_CASUALTY_ACTIONS,
  SERVER_DISASTER_ACTIONS,
  SERVER_EVACUEE_ACTIONS,
  SERVER_EVACUEE_WORK,
  SERVER_RELIEF_ACTIONS,
  SERVER_SAKUNA_SUBS,
} from '../app/core/roles';

/** The two practice pages the server registers for Sakuna, which no role of the portal names. */
const PRACTICE: Readonly<Record<string, readonly string[]>> = {
  'Synthetic checkout': ['View checkout private', 'Prepare checkout', 'Observe checkout', 'Execute checkout'],
  'Synthetic arrival': ['View arrival private', 'Prepare arrival', 'Confirm arrival', 'Execute arrival'],
};

/**
 * What the server lists as possible access (`GET /staff/permissions/catalog`, 26 Dec 2026): the portal's own sections,
 * pages and actions, and for Sakuna what the server registers on top of them.
 */
export function permissionCatalog(grant = true, revoke = true): PermissionCatalog {
  const tabs: PermissionCatalogTab[] = TABS.map((t) => ({
    key: t.key,
    label: t.label,
    cluster: t.cluster,
    lgu_only: t.lguOnly,
    subs: t.subs.map((s) => ({ slug: s.slug, label: s.label })),
    actions: [...t.actions],
    item_groups: (TAB_ITEMS[t.key] ?? []).map((g) => ({ group: g.group, items: [...g.items] })),
  }));
  const sakuna = tabs.find((t) => t.key === 'sakuna')!,
    extra = { ...SERVER_SAKUNA_SUBS, ...PRACTICE };
  for (const label of Object.keys(extra))
    if (!sakuna.subs.some((s) => s.label === label)) sakuna.subs.push({ slug: subSlug(label), label });
  sakuna.actions = [
    ...new Set([
      ...sakuna.actions,
      ...Object.values(extra).flat(),
      ...SERVER_ADVISORY_ACTIONS,
      ...SERVER_EVACUEE_ACTIONS,
      ...SERVER_DISASTER_ACTIONS,
      ...SERVER_CASUALTY_ACTIONS,
      'Check dead and injured',
      'Certify missing people',
      ...SERVER_EVACUEE_WORK,
      ...SERVER_RELIEF_ACTIONS,
    ]),
  ];
  return {
    schema_version: 1,
    server_time: '2026-12-26T08:00:00+08:00',
    capabilities: { grant, revoke },
    barangays: [
      { id: 'tawad', name: 'Tawad' },
      { id: 'bacolod', name: 'Bacolod' },
    ],
    tabs,
  };
}
