import { Injectable, signal } from '@angular/core';
import { Person, canOpenSub } from './access';
import { Group, GroupTab, Mode, SidebarEntry, tabOfUrl, visibleTabs } from './sakuna-groups';

/**
 * Residents in the sidebar (owner, 23 Nov 2026): four entries instead of seven. Display only, as the Sakuna groups are:
 * - `core/nav.ts` keeps the seven Residents sub functions. They are the permission units that roles, grants and the
 *   backend (which vendors nav.ts) name, so nothing is renamed or merged there.
 * - Every page keeps its own address, route, guard and sub, so old links and deep links open as before.
 * - Inside an entry the shell draws one row of tabs (`.grouptabs`, links with aria-current, as in Sakuna). A tab shows
 *   only when the person can open its sub; the entry opens the first one they can; with a single tab there is no row.
 */
export const RESIDENT_GROUPS: Group[] = [
  // The registry, a resident's page and the resident imports (opened from the registry).
  {
    key: 'resident-registry',
    label: 'Resident registry',
    tab: 'residents',
    tabs: [
      {
        label: 'Resident registry',
        path: '/residents/resident-registry',
        subs: ['resident-registry'],
        match: /^\/residents\/(resident-registry(\/|$)|imports(\/|$)|resident\/[^/]+\/?$)/,
      },
    ],
  },
  {
    key: 'verification',
    label: 'Verification',
    tab: 'residents',
    tabs: [
      // The queue, a verification review, and the sample build's older review of a resident.
      {
        label: 'To review',
        path: '/residents/verification-queue',
        subs: ['verification-queue'],
        match: /^\/residents\/(verification-queue(\/|$)|verification\/|resident\/[^/]+\/review)/,
      },
      // 28 Dec 2026: residents asked for more information have their own tab; it reads the queue, so it needs the queue.
      {
        label: 'Waiting for the resident',
        path: '/residents/waiting-for-resident',
        subs: ['verification-queue'],
        match: /^\/residents\/waiting-for-resident(\/|$)/,
        mode: 'api',
      },
      {
        label: 'Rejected & appeals',
        path: '/residents/rejected-and-appeals',
        subs: ['rejected-and-appeals'],
        match: /^\/residents\/rejected-and-appeals(\/|$)/,
      },
      {
        label: 'Duplicates',
        path: '/residents/duplicate-accounts',
        subs: ['duplicate-accounts'],
        match: /^\/residents\/duplicate-accounts(\/|$)/,
      },
    ],
  },
  {
    key: 'households',
    label: 'Households',
    tab: 'residents',
    tabs: [
      {
        label: 'All households',
        path: '/residents/households',
        subs: ['households'],
        match: /^\/residents\/(households(\/|$)|household\/)/,
      },
      {
        label: 'Vulnerability',
        path: '/residents/household-vulnerability',
        subs: ['household-vulnerability'],
        match: /^\/residents\/household-vulnerability(\/|$)/,
      },
    ],
  },
  {
    key: 'barangay-updates',
    label: 'Barangay updates',
    tab: 'residents',
    tabs: [
      {
        label: 'Barangay updates',
        path: '/residents/barangay-updates',
        subs: ['barangay-updates'],
        match: /^\/residents\/barangay-updates(\/|$)/,
      },
    ],
  },
];

const GROUPED = new Set(RESIDENT_GROUPS.flatMap((g) => g.tabs.flatMap((t) => t.subs)));

/**
 * The Residents sidebar entries for a person: one per group they can open a tab of, opening the first such tab. A sub
 * the person holds that no group knows (one the backend adds later) still gets its own entry, so nothing is hidden.
 */
export function residentEntries(p: Person, mode: Mode, subs: { label: string; slug: string }[]): SidebarEntry[] {
  const out: SidebarEntry[] = [];
  for (const g of RESIDENT_GROUPS) {
    const first = visibleTabs(g, p, mode)[0];
    if (first) out.push({ key: g.key, label: g.label, path: first.path });
  }
  for (const s of subs)
    if (!GROUPED.has(s.slug) && canOpenSub(p, 'residents', s.slug)) out.push({ key: s.slug, label: s.label, path: '/residents/' + s.slug });
  return out;
}

/** The Residents group a URL belongs to, by its tabs' matches. */
export function residentGroupOfUrl(url: string): Group | null {
  const path = url.split('?')[0].split('#')[0];
  return RESIDENT_GROUPS.find((g) => g.tabs.some((t) => t.match.test(path))) ?? null;
}
export function residentTabOfUrl(url: string): GroupTab | null {
  const g = residentGroupOfUrl(url);
  return g ? tabOfUrl(g, url) : null;
}

/**
 * The tab a record page's record belongs to, when its address alone cannot tell (E2E 10 Dec 2026): every verification
 * opens at /residents/verification/<id>, which reads as "To review", but a decided one is not waiting for review. The
 * page names the tab by its path, or '' for none of them; the shell highlights it while that address is open.
 */
@Injectable({ providedIn: 'root' })
export class RecordTab {
  private readonly hint = signal<{ path: string; tab: string } | null>(null);
  set(path: string, tab: string) {
    this.hint.set({ path, tab });
  }
  clear(path: string) {
    if (this.hint()?.path === path) this.hint.set(null);
  }
  /** The tab path a record page gave for this address, or undefined when it gave none (the address decides then). */
  tabFor(url: string): string | undefined {
    const h = this.hint();
    return h && h.path === url.split(/[?#]/)[0] ? h.tab : undefined;
  }
}

/**
 * Where a Residents sub function sits in the sidebar, for Access control › Permissions ("Verification › Duplicates"),
 * or '' when its entry is the sub function itself. Grants still name the sub function.
 */
export function sidebarPlace(tabKey: string, slug: string): string {
  if (tabKey !== 'residents') return '';
  const g = RESIDENT_GROUPS.find((x) => x.tabs.some((t) => t.subs.includes(slug)));
  if (!g || g.tabs.length < 2) return '';
  return g.label + ' › ' + g.tabs.find((t) => t.subs.includes(slug))!.label;
}
