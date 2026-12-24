import { Person, can, canOpenSub } from './access';

/**
 * Sakuna v2 §1 (AUDIT-NAV.md, revision 2): how the Sakuna sidebar is grouped. This is display only.
 * - `core/nav.ts` sub-lists are not touched: they are permission units, mirrored in the backend and pinned by its parity
 *   check (BE warning W-1).
 * - Every route keeps its own guard and sub, so permissions and deep links are unchanged.
 * - The sidebar shows one entry per group; inside a group one row of tabs (the shell draws it) replaces the row of all
 *   Sakuna sub-pills, so there is no third navigation layer.
 * - A tab is shown only when the person can open the sub its route checks.
 */

export type Mode = 'api' | 'local';

export interface GroupTab {
  label: string;
  /** Where it goes. */
  path: string;
  /** A practice tool's one-line description in Training and drills (owner-approved mock-up, 3 Dec 2026). */
  note?: string;
  /** Shown when the person can open any of these subs (the subs the route's guard checks). */
  subs: string[];
  /** Shown only when the person also holds this action on this item: the page refuses without it (test matrix C5.2). */
  action?: [item: string, action: string];
  /** Only in this mode (the page exists only there). */
  mode?: Mode;
  /** Hidden from the Super Admin when the server refuses the Super Admin on that page by rule. */
  notSuperAdmin?: boolean;
  /** Not linked any more (owner, 15 Dec 2026): the page keeps its group, but no tab or tool link shows it. */
  unlinked?: boolean;
  /** Not in the tab row (Centers design, owner 15 Dec 2026): reached from the center page, and still where the sidebar lands for someone who holds only this. */
  inPage?: boolean;
  /** URL prefixes that belong to this tab (its own page and record pages opened from it). */
  match: RegExp;
}

export interface Group {
  key: string;
  label: string;
  /** The portal tab whose subs the group's tabs name (default `sakuna`; the Residents groups say `residents`). */
  tab?: string;
  tabs: GroupTab[];
  /** Synthetic test stages, shown as one small line, not as tabs (R5). */
  tools?: GroupTab[];
}

const cr = '/sakuna/command-and-response';
const re = (s: string) => new RegExp('^' + s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(/|$)');

export const SAKUNA_GROUPS: Group[] = [
  // Sakuna step 2 (Kim, 19 Nov 2026; Option A): disasters first. Its page opens for any of the four pages whose
  // holders may see disasters (core/disasters-api.ts DISASTER_SUBS); active ones are pinned under it (layout/shell.ts).
  {
    key: 'disasters',
    label: 'Disasters',
    tabs: [
      {
        label: 'Disasters',
        path: '/sakuna/disasters',
        subs: ['reports-and-executive', 'damage-and-needs', 'command-and-response', 'incident-reports'],
        mode: 'api',
        match: /^\/sakuna\/disasters(\/|$)/,
      },
    ],
  },
  {
    key: 'incident-reports',
    label: 'Incident reports',
    tabs: [
      // App and staff reports, older-app reports and every incident's own page.
      {
        label: 'Reports',
        path: '/sakuna/incident-reports',
        subs: ['incident-reports', 'command-and-response'],
        match: new RegExp('^(/sakuna/incident-reports|' + cr + '/(incident|validate|dispatch|response|closure|closure-review))(/|$)'),
      },
      { label: 'Incident queue', path: cr + '/queue', subs: ['command-and-response'], match: re(cr + '/queue') },
      { label: 'Command overview', path: cr, subs: ['command-and-response'], match: new RegExp('^' + cr + '(/command)?/?$') },
      {
        label: 'Teams & assets',
        path: cr + '/resources',
        subs: ['command-and-response'],
        match: new RegExp('^' + cr + '/(resources|resource-edit)(/|$)'),
      },
      {
        label: 'Add a report',
        path: cr + '/intake',
        subs: ['command-and-response'],
        action: ['Command & response', 'Edit'],
        match: re(cr + '/intake'),
      },
    ],
  },
  {
    key: 'hotlines',
    label: 'Hotlines',
    tabs: [
      { label: 'Hotlines', path: '/sakuna/hotlines', subs: ['hotlines'], match: /^\/sakuna\/hotlines\/?$/ },
      {
        label: 'Coordination directory',
        path: '/sakuna/coordination-directory',
        subs: ['coordination-directory'],
        mode: 'api',
        match: /^\/sakuna\/(coordination-directory|hotlines\/(coordination|verify))(\/|$)/,
      },
      {
        label: 'Coordination directory',
        path: '/sakuna/hotlines/coordination',
        subs: ['hotlines'],
        mode: 'local',
        match: /^\/sakuna\/hotlines\/(coordination|verify)(\/|$)/,
      },
    ],
  },
  {
    key: 'evacuation-centres',
    label: 'Evacuation centers',
    tabs: [
      // QA-04 H4: in API builds the centre directory is Centre profiles; the older Evacuation centres grant opens nothing
      // there, so it shows no link (a typed address still explains, centresEntryGuard).
      {
        label: 'Centers',
        path: '/sakuna/evacuation-centres',
        subs: ['centre-profiles'],
        mode: 'api',
        // Checking a family in is the center's work (Kim, 16 Dec 2026), so Centers stays lit on it.
        match:
          /^\/sakuna\/(centre-profiles|evacuation-centres(?!\/(map|family-profiling))|evacuee-monitoring\/(checkin|(?!checkout\/)[^/]+\/arrival))(\/|$)/,
      },
      {
        label: 'Centers',
        path: '/sakuna/evacuation-centres',
        subs: ['evacuation-centres'],
        mode: 'local',
        match: /^\/sakuna\/(centre-profiles|evacuation-centres(?!\/(map|family-profiling)))(\/|$)/,
      },
      // Centers design (owner, 15 Dec 2026): API builds show four tabs, Centers, Evacuees, Receiving and Family profiling.
      // The map is the board's Map view; Readiness and Configuration open from the center page (inPage).
      {
        label: 'Map',
        path: '/sakuna/evacuation-centres/map',
        subs: ['evacuation-centres'],
        mode: 'local',
        match: /^\/sakuna\/evacuation-centres\/map(\/|$)/,
      },
      {
        label: 'Readiness',
        path: '/sakuna/centre-readiness',
        inPage: true,
        subs: ['centre-readiness'],
        mode: 'api',
        match: /^\/sakuna\/centre-readiness(\/|$)/,
      },
      {
        label: 'Configuration',
        path: '/sakuna/centre-configuration',
        inPage: true,
        subs: ['centre-configuration'],
        mode: 'api',
        match: /^\/sakuna\/(centre-configuration|centre-originals)(\/|$)/,
      },
      {
        label: 'Configuration',
        path: '/sakuna/centre-configuration/overview',
        subs: ['evacuation-centres'],
        mode: 'local',
        match: /^\/sakuna\/centre-configuration(\/|$)/,
      },
      {
        label: 'Evacuees',
        path: '/sakuna/evacuee-monitoring',
        subs: ['evacuee-monitoring'],
        match: /^\/sakuna\/evacuee-monitoring(?!\/receiving)(\/|$)/,
      },
      {
        label: 'Receiving',
        path: '/sakuna/evacuee-monitoring/receiving',
        subs: ['evacuee-monitoring'],
        mode: 'api',
        match: /^\/sakuna\/evacuee-monitoring\/receiving(\/|$)/,
      },
      {
        label: 'Family profiling',
        path: '/sakuna/evacuation-centres/family-profiling',
        subs: ['evacuee-monitoring'],
        mode: 'api',
        match: /^\/sakuna\/evacuation-centres\/family-profiling(\/|$)/,
      },
      // Live run H2.DRRM.3 (25 Dec 2026): this is a practice review with sample policy; it approves nothing for real and
      // the staging server has no policy to read. Like the practice arrival and checkout below, it is not linked.
      {
        label: 'Administrative review',
        path: '/sakuna/centre-administrative-review',
        subs: ['centre-administrative-review'],
        mode: 'api',
        notSuperAdmin: true,
        unlinked: true,
        match: /^\/sakuna\/centre-administrative-review(\/|$)/,
      },
    ],
    // Owner, 15 Dec 2026: no Training and drills strip; the practice pages are no longer linked.
    tools: [
      {
        label: 'Sample arrival',
        unlinked: true,
        path: '/sakuna/synthetic-arrival',
        note: 'Rehearse checking a family into a center with sample data.',
        subs: ['synthetic-arrival'],
        mode: 'api',
        match: /^\/sakuna\/synthetic-arrival(\/|$)/,
      },
      {
        label: 'Sample checkout',
        unlinked: true,
        path: '/sakuna/synthetic-checkout',
        note: 'Rehearse checking a family out of a center with sample data.',
        subs: ['synthetic-checkout'],
        mode: 'api',
        match: /^\/sakuna\/synthetic-checkout(\/|$)/,
      },
      {
        label: 'Evacuation planning',
        unlinked: true,
        path: '/sakuna/evacuation-planning',
        note: 'Rehearse planning center capacity with sample figures.',
        subs: ['evacuation-planning'],
        mode: 'api',
        match: /^\/sakuna\/evacuation-planning(\/|$)/,
      },
    ],
  },
  {
    key: 'advisories-and-alerts',
    label: 'Advisories & alerts',
    tabs: [
      {
        label: 'Advisories & alerts',
        path: '/sakuna/advisories-and-alerts',
        subs: ['advisories-and-alerts'],
        match: /^\/sakuna\/advisories-and-alerts(\/|$)/,
      },
    ],
  },
  {
    key: 'barangay-preparedness',
    label: 'Barangay preparedness',
    tabs: [
      {
        label: 'Barangay preparedness',
        path: '/sakuna/barangay-preparedness',
        subs: ['barangay-preparedness'],
        match: /^\/sakuna\/barangay-preparedness(\/|$)/,
      },
    ],
  },
  {
    key: 'relief-and-logistics',
    label: 'Relief & logistics',
    tabs: [
      {
        label: 'Relief & logistics',
        path: '/sakuna/relief-and-logistics',
        subs: ['relief-and-logistics'],
        match: /^\/sakuna\/relief-and-logistics(\/|$)/,
      },
    ],
  },
  {
    key: 'damage-and-needs',
    label: 'Damage & needs',
    tabs: [
      { label: 'Damage & needs', path: '/sakuna/damage-and-needs', subs: ['damage-and-needs'], match: /^\/sakuna\/damage-and-needs(\/|$)/ },
    ],
  },
  {
    key: 'reports-and-executive',
    // Owner (18 Dec 2026): the sidebar says Reports. The access item keeps the name Reports & executive.
    label: 'Reports',
    tabs: [
      {
        label: 'Reports',
        path: '/sakuna/reports-and-executive',
        subs: ['reports-and-executive'],
        match: /^\/sakuna\/reports-and-executive(\/|$)/,
      },
    ],
  },
];

/** Every sub that has a place in a group (as a tab or a test-stage tool). */
export const GROUPED_SUBS = new Set(SAKUNA_GROUPS.flatMap((g) => [...g.tabs, ...(g.tools ?? [])].flatMap((t) => t.subs)));

const allowed =
  (p: Person, mode: Mode, tab = 'sakuna') =>
  (t: GroupTab) =>
    !t.unlinked &&
    (!t.mode || t.mode === mode) &&
    !(t.notSuperAdmin && p.superAdmin) &&
    t.subs.some((s) => canOpenSub(p, tab, s)) &&
    (!t.action || can(p, tab, t.action[0], t.action[1]));

/** The tabs of a group this person can open, in order. */
export function visibleTabs(g: Group, p: Person, mode: Mode): GroupTab[] {
  return g.tabs.filter((t) => !t.inPage).filter(allowed(p, mode, g.tab));
}
/** Where someone lands in a group: their first tab, counting the ones reached from inside a page. */
export function landingTabs(g: Group, p: Person, mode: Mode): GroupTab[] {
  return g.tabs.filter(allowed(p, mode, g.tab));
}
export function visibleTools(g: Group, p: Person, mode: Mode): GroupTab[] {
  return (g.tools ?? []).filter(allowed(p, mode, g.tab));
}

export interface SidebarEntry {
  key: string;
  label: string;
  /** Where the entry opens: the person's first tab in the group (the Centre Manager lands on Readiness). */
  path: string;
}

/**
 * The Sakuna sidebar entries for a person: one per group they can open something in. A sub the person holds that no
 * group knows (for example one added by the backend later) still gets its own entry, so nothing is hidden.
 */
export function sakunaEntries(p: Person, mode: Mode, subs: { label: string; slug: string }[]): SidebarEntry[] {
  const out: SidebarEntry[] = [];
  for (const g of SAKUNA_GROUPS) {
    const first = landingTabs(g, p, mode)[0] ?? visibleTools(g, p, mode)[0];
    if (first) out.push({ key: g.key, label: g.label, path: first.path });
  }
  for (const s of subs)
    if (!GROUPED_SUBS.has(s.slug) && canOpenSub(p, 'sakuna', s.slug)) out.push({ key: s.slug, label: s.label, path: '/sakuna/' + s.slug });
  return out;
}

/**
 * FE-17: the staff Sakuna FAQ (`/sakuna/faq`) opens for anyone who can open any Sakuna page, and is listed last among
 * their Sakuna entries. It is display only: it adds no sub function, so nothing is granted for it (core/nav.ts is the
 * permission list and stays as it is).
 */
// Owner (18 Dec 2026): the item reads "Staff guide", so the word FAQ belongs only to Support › Help & FAQ (what residents read).
export const SAKUNA_FAQ_ENTRY: SidebarEntry = { key: 'faq', label: 'Staff guide', path: '/sakuna/faq' };
export function canOpenSakunaFaq(p: Person, mode: Mode, subs: { label: string; slug: string }[]): boolean {
  return sakunaEntries(p, mode, subs).length > 0;
}

/** The group a Sakuna URL belongs to, by its tabs' and tools' matches. */
export function groupOfUrl(url: string): Group | null {
  const path = url.split('?')[0].split('#')[0];
  return SAKUNA_GROUPS.find((g) => [...g.tabs, ...(g.tools ?? [])].some((t) => t.match.test(path))) ?? null;
}
/** The tab (or tool) a URL is on, within its group. */
export function tabOfUrl(g: Group, url: string): GroupTab | null {
  const path = url.split('?')[0].split('#')[0];
  return [...g.tabs, ...(g.tools ?? [])].find((t) => t.match.test(path)) ?? null;
}
