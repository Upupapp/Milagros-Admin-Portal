import { TabGrant, apiHidden } from './access';
import type { PermissionCatalog, PermissionCatalogTab } from './admin-permissions-api';
import { CONTACT_ACTIONS } from './contacts-access';
import { displayLabel } from './display-text';
import { tabByKey } from './nav';
import { RESIDENT_GROUPS } from './resident-groups';
import { SAKUNA_GROUPS } from './sakuna-groups';

/**
 * What may be ticked for a person or a role (owner's polish of Administration, 26 Dec 2026): each section's pages by the
 * side menu's names and order, and on each page only the actions that do something there. The server's list names every
 * action of a section for every one of its pages (Sakuna: 18 pages by 89 actions, about 90 of them used), so a tick like
 * "Check in" was given and did nothing.
 *
 * - Read off the server's own checks and the live pages. A new action of the server's needs a line here before anyone
 *   can tick it; a new page of the server's shows by itself, with the actions no other page has.
 * - What is saved and not offered here stays saved, and is neither shown nor counted: a page that comes later gets it back.
 */
export interface PageAction {
  /** The action as it is saved. */
  key: string;
  name: string;
  /** What it lets someone do; '' when its name says it. */
  what: string;
  /** Other ticks of the same page it only works with; they are ticked with it. */
  needs: readonly string[];
}
export interface AccessPage {
  slug: string;
  /** Its name in the side menu. */
  name: string;
  /** Another name staff know it by, '' when there is none. */
  also: string;
  what: string;
  /** Words to find it by that stand nowhere else on it. */
  words: string;
  /** The row its ticks are saved under; null where opening the page is all there is (Dokyu's and Tulong's pages). */
  item: string | null;
  /** Without View: the page's own tick is that. */
  actions: readonly PageAction[];
}
export interface AccessRow {
  key: string;
  name: string;
}
export interface AccessSection {
  key: string;
  label: string;
  cluster: string;
  /** It holds no barangay data: it covers the whole town, also for someone limited to one barangay. */
  wholeTown: boolean;
  pages: readonly AccessPage[];
  /** Dokyu's documents and Tulong's programs: ticked one by one, each with the same actions. */
  rows: readonly { group: string; items: readonly AccessRow[] }[];
  /** The actions of those rows, View first. */
  rowActions: readonly PageAction[];
  /** "document" or "program". */
  rowWord: string;
  tab: PermissionCatalogTab;
}

type Line = readonly [action: string, what?: string, needs?: readonly string[]];
interface PageLine {
  /** Only where the side menu's own name would mislead. */
  name?: string;
  also?: string;
  what?: string;
  words?: string;
  item?: string;
  does?: readonly Line[];
}

const SHOWN_IN_APP: Line = ['Publish', 'Show it in the app, or take it off'];
const REPORTS_FILE: Line = ['Export reports', 'Download it as a file'];

/** Every page that opens in the live portal, in the side menu's order. */
const PAGES: Readonly<Record<string, Readonly<Record<string, PageLine>>>> = {
  dashboard: {
    overview: { what: 'Key figures, only of the pages ticked here' },
    'my-work-queue': { what: 'What waits for an answer, on all the pages ticked here' },
  },
  residents: {
    'resident-registry': {
      what: 'The list of residents and each resident’s page',
      does: [
        ['Edit', 'Add a resident and change their details'],
        ['Export', 'Download the list and the reports'],
        ['Import residents', 'Add many residents from a file'],
      ],
    },
    'verification-queue': {
      also: 'Verification queue',
      what: 'Residents who wait for approval',
      does: [['Verify', 'Approve or reject a resident, also an appeal']],
    },
    'rejected-and-appeals': { what: 'Shows what the other pages ticked allow. Deciding an appeal needs Verify on To review' },
    'duplicate-accounts': {
      also: 'Duplicate accounts',
      what: 'Two accounts that may be one person',
      does: [['Verify', 'Join two accounts, or keep them apart']],
    },
    households: {
      does: [
        ['Edit', 'Change a household and its members'],
        ['Export', 'Download the list'],
      ],
    },
    'household-vulnerability': {
      what: 'Needs and risks of each household',
      does: [
        ['Edit', 'Write down the needs and risks'],
        ['Verify', 'Confirm what was written down', ['Edit']],
      ],
    },
    'barangay-updates': {
      what: 'Births, deaths and moves a barangay reports',
      does: [['Submit barangay updates', 'Report a birth, a death or a move'], ['Approve births and deaths'], ['Approve moves']],
    },
  },
  'digital-id': {
    'resident-ids': {
      item: 'Milagros Resident ID',
      does: [
        ['Issue', 'Issue an ID, also again after a loss'],
        ['Suspend', 'Stop an ID, so a scan shows it as not valid, or put it back in use'],
      ],
    },
    'qr-scan-log': { what: 'Check an ID by its QR, and see earlier checks' },
  },
  dokyu: {
    'request-queue': { what: 'Requests for the documents ticked below' },
    'services-catalogue': {
      what: 'Fee, days and requirements of the documents ticked below. Changing them needs Approve on the document and the whole LGU',
    },
    fees: { what: 'What each document costs. Part of Services for someone who has both' },
    'release-and-pickup': { what: 'Documents that are ready to hand over' },
  },
  tulong: {
    applications: { what: 'Applications for the programs ticked below' },
    programs: { what: 'The page of each program ticked below. Changing one needs Approve on it and the whole LGU' },
    'windows-and-eligibility': { what: 'When each program takes applications, and who can apply' },
  },
  sakuna: {
    'command-and-response': {
      name: 'Incident reports',
      also: 'Command & response',
      what: 'All new reports, the queue, teams and sending help',
      words: 'disasters sos emergency dispatch',
      does: [
        ['Edit', 'Add a report, and change its details, teams and assets'],
        ['Verify', 'Check whether a report is true'],
        ['Dispatch', 'Send a team, or call it back'],
        ['Respond', 'Write down what the team does, and ask to close'],
        ['Close', 'Check a finished report and close it'],
        REPORTS_FILE,
      ],
    },
    'incident-reports': {
      name: 'Incident reports, older app only',
      what: 'Only reports sent with the older app. New ones need Incident reports, above',
      words: 'disasters',
      does: [['Respond', 'Answer and close them'], REPORTS_FILE],
    },
    hotlines: { what: 'Emergency numbers in the app', does: [['Publish', 'Add, change or take off a number']] },
    'coordination-directory': {
      also: 'Emergency contacts',
      what: 'Contacts of partner offices. Which ones can be seen is set under Emergency contacts',
      does: [
        ['Edit coordination contacts', 'Add a contact, or change its details', ['View coordination private']],
        ['View coordination private', 'Location, proof and notes only staff see'],
        ['Verify coordination contacts', 'Write down that a contact was checked', ['View coordination private']],
        ['Publish coordination contacts', 'Show a checked contact to residents, or take it off'],
        ['Revoke coordination contacts', 'Mark a contact as no longer checked', ['View coordination private']],
        ['Report contact availability', 'Write down whether it can be reached now', ['View coordination private']],
        ['View coordination audit', 'Who changed what, and when'],
      ],
    },
    'centre-profiles': {
      also: 'Center profiles',
      what: 'The list, the map and each center’s page',
      does: [
        ['View centre private', 'Details only staff see'],
        ['Edit centre profiles', 'Add a center and change its details', ['View centre private']],
        ['Import centre profiles', 'Add many centers from a file', ['View centre private', 'Edit centre profiles']],
        ['Share centre profiles', 'Show a center to residents, or take it off', ['View centre private']],
        ['View centre history', 'Who changed what, and when'],
        REPORTS_FILE,
      ],
    },
    'centre-readiness': {
      what: 'Whether a center is ready to open',
      does: [
        ['View readiness private', 'The papers and notes behind it'],
        ['Prepare centre readiness', 'Fill in the checks', ['View readiness private']],
        ['Submit centre readiness', 'Send the checks for approval', ['View readiness private']],
        ['Approve centre readiness', 'Decide whether the center is ready', ['View readiness private']],
        ['View readiness history', 'Who changed what, and when'],
        REPORTS_FILE,
      ],
    },
    'centre-configuration': {
      what: 'Rooms, space and papers of a center',
      does: [
        ['View private configuration evidence', 'Papers and notes only staff see'],
        ['Edit configuration inventory', 'Zones and rooms'],
        ['Record configuration evidence', 'Add papers that prove it', ['View private configuration evidence']],
        ['Edit configuration policy', 'Draft rules for approving a center', ['View private configuration evidence']],
        ['Submit configuration proposal', 'Send it for review'],
        ['View configuration history', 'Who changed what, and when'],
      ],
    },
    'evacuee-monitoring': {
      also: 'Evacuee monitoring',
      what: 'Families in the centers. A check-in desk needs View evacuee needs, Register evacuees and Manage evacuation',
      words: 'family profiling receiving check in check out transfer',
      does: [
        ['View evacuee needs', 'Health needs and notes only staff see'],
        ['Register evacuees', 'Add a family at the desk', ['View evacuee needs']],
        ['Manage evacuation', 'Check a family in or out, or send it to another center', ['View evacuee needs']],
        ['Receive evacuation', 'Take in a family sent from another center', ['View evacuee needs']],
        ['Record evacuee assistance', 'Write down help given in a center'],
        ['Export reports', 'Download a center’s list of families', ['View evacuee needs']],
      ],
    },
    'evacuation-centres': {
      name: 'Evacuation centers, names only',
      what: 'Only for naming a center in an advisory. The centers themselves are under Centers',
    },
    'advisories-and-alerts': {
      words: 'sms alerts warning typhoon',
      does: [
        ['Edit advisory', 'Write a draft'],
        ['Review advisory', 'Check a draft before it is approved'],
        ['Approve advisory'],
        ['Publish', 'Put it out, replace it or take it back'],
        ['Send advisory', 'Send it to phones, and see whether it got through'],
        ['Manage advisory targeting', 'Groups of residents an advisory can go to'],
        ['Record outreach', 'Write down who was told in person or by radio'],
        ['Manage advisory followup', 'Follow up on groups that weren’t reached'],
        REPORTS_FILE,
      ],
    },
    'barangay-preparedness': {
      what: 'Risks and checklist of each barangay',
      does: [
        ['Edit', 'Change the risks and the checklist'],
        ['Publish', 'Confirm the risks and show them to residents', ['Edit']],
      ],
    },
    'relief-and-logistics': {
      what: 'Requests, stock and hand-outs. A hand-out also needs View and Approve on its program, under Tulong',
      words: 'packs warehouse goods inventory',
      does: [
        ['Approve relief', 'Decide a request, and set the goods aside'],
        ['Approve make-up packs', 'Give the second yes for a make-up pack', ['Approve relief']],
        ['Release relief', 'Hand goods out of a warehouse'],
        ['Distribute relief', 'Write down a delivery'],
        ['Receive relief', 'Write down that the family got it'],
        ['Receive stock', 'Write down goods that arrive at a warehouse'],
        ['Adjust stock', 'Correct a count, set goods aside, move or remove them'],
        ['Declare opening stock', 'Write down what a warehouse started with'],
        ['Manage relief catalogue', 'Items, packs, warehouses and programs'],
        ['View relief notes', 'Read and write notes only staff see'],
        REPORTS_FILE,
      ],
    },
    'damage-and-needs': {
      what: 'Damage reports of homes, farms and buildings',
      words: 'disasters assessment',
      does: [
        ['Edit assessment', 'Write and change a damage report'],
        ['Submit assessment', 'Send it for checking'],
        ['Validate assessment', 'Confirm it, or send it back'],
        ['Consolidate assessments', 'Add up the reports of a disaster'],
        REPORTS_FILE,
      ],
    },
    'reports-and-executive': {
      also: 'Reports & executive',
      what: 'Reports, SitReps and Disasters',
      words: 'typhoon after action import',
      does: [
        ['Generate reports', 'Make a report or a SitRep'],
        REPORTS_FILE,
        ['Edit improvements', 'Write down what to do better next time'],
        ['Close improvements', 'Mark an improvement as done'],
        ['Manage disasters', 'Start, change and close a disaster'],
        ['Record casualties', 'Add the dead, injured and missing people of a disaster'],
        ['Check dead and injured', 'Check the dead and injured somebody else added'],
        ['Certify missing people', 'Check the missing people somebody else added'],
        ['Approve casualty list', 'Approve the checked people as the list a SitRep uses'],
        ['View casualty names', 'See the names and details, not only the numbers'],
        ['Import records', 'Add past disasters, reports and evacuee lists from a file'],
      ],
    },
  },
  payments: {
    transactions: {
      what: 'What residents paid. Taking payments comes with a Treasurer’s role, not with a tick',
      does: [['Refund', 'Give a payment back. This needs a Treasurer’s role too']],
    },
  },
  balita: {
    'balita-posts': { does: [['Write', 'Write and change posts'], SHOWN_IN_APP] },
    events: { does: [['Write', 'Write and change events'], SHOWN_IN_APP] },
    'categories-and-tags': { does: [['Write', 'Add, rename and remove them']] },
  },
  'app-content': {
    'home-banners': { does: [['Edit', 'Add and change banners'], SHOWN_IN_APP] },
    'tab-pop-up-posters': { does: [['Edit', 'Add and change posters'], SHOWN_IN_APP] },
    'welcome-screens': { does: [['Edit', 'Add and change screens'], SHOWN_IN_APP] },
  },
  notifications: {
    broadcasts: { does: [['Send', 'Send a message to residents’ phones']] },
    templates: { what: 'Messages that are ready to use', does: [['Send', 'Add and change them']] },
    'delivery-log': { what: 'Which messages arrived' },
  },
  directory: {
    'offices-and-heads': { does: [['Edit']] },
    'elected-officials': { does: [['Edit']] },
    'office-hours': { does: [['Edit']] },
    'barangay-halls': { does: [['Edit']] },
  },
  support: {
    'problem-reports': { does: [['Reply', 'Answer the resident'], ['Close']] },
    'help-and-faq': { what: 'Questions and answers in the app', does: [['Reply', 'Write and change the answers']] },
    'privacy-requests': {
      what: 'Residents who ask for their data, or to delete it',
      does: [
        ['Reply', 'Start checking a request'],
        ['Close', 'Complete or decline it'],
      ],
    },
  },
  access: {
    'admin-users': { what: 'The list of staff accounts' },
    roles: { what: 'What each role opens' },
    permissions: {
      what: 'Change what every other staff member may do',
      words: 'accounts staff offices',
      does: [
        ['Grant', 'Give access, and make accounts and roles'],
        ['Revoke', 'Take access away, and turn accounts off'],
      ],
    },
    'audit-log': { what: 'Who changed what, and when' },
  },
  settings: {
    barangays: { what: 'The 27 barangays' },
    'status-labels': {},
    branding: { what: 'Names, seal and colors' },
    'data-retention': { what: 'How long records are kept', does: [['Edit']] },
  },
};

/** Pages no link leads to: practice pages, and a review with a sample policy (sakuna-groups.ts, `unlinked`). */
const UNLINKED: Readonly<Record<string, readonly string[]>> = {
  sakuna: ['synthetic-arrival', 'synthetic-checkout', 'evacuation-planning', 'centre-administrative-review'],
};
/**
 * Actions the server lists that nothing asks for on a page of the live portal: those of the unlinked pages above, and
 * older ones. Named here so that a new page of the server's doesn't show them as its own.
 */
export const UNUSED_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  dashboard: ['Export'],
  payments: ['Reconcile'],
  sakuna: [
    'Check in',
    'Assist',
    'Transfer',
    'Receive',
    'Check out',
    'Request relief',
    'View checkout private',
    'Prepare checkout',
    'Observe checkout',
    'Execute checkout',
    'Recover checkout outcomes',
    'Close checkout commands',
    'View arrival private',
    'Prepare arrival',
    'Confirm arrival',
    'Execute arrival',
    'Recover arrival outcomes',
    'Close arrival commands',
    'View planning private',
    'Compare evacuation plans',
    'View review private',
    'View review history',
    'Edit review provenance',
    'Prepare administrative review',
    'Submit administrative review',
    'Decide administrative review',
    'Revoke administrative review',
  ],
};

/** The rows Dokyu and Tulong list apart from their pages, and what each tick on them does. */
const ROWS: Readonly<Record<string, { word: string; does: readonly Line[] }>> = {
  dokyu: {
    word: 'document',
    does: [
      ['View', 'see its requests'],
      ['Process', 'work on a request'],
      ['Approve', 'approve or reject it'],
      ['Release', 'hand it over'],
    ],
  },
  tulong: {
    word: 'program',
    does: [
      ['View', 'see its applications'],
      ['Process', 'work on an application'],
      ['Approve', 'approve or reject it'],
      ['Release', 'give the help'],
      ['Import past records', 'add earlier help from a file'],
    ],
  },
};

const actionNames = new Map(CONTACT_ACTIONS.map((a) => [a.action, a.title]));
/** An action as staff read it; the emergency contact ones as the Emergency contacts tab names them. */
export const actionName = (action: string) => (action === 'View' ? 'View' : (actionNames.get(action) ?? displayLabel(action)));

const toAction = ([key, what = '', needs = []]: Line): PageAction => ({ key, name: actionName(key), what, needs });

/** Whether a page can be ticked: it opens in the live portal and a link leads to it. */
export const isOffered = (tabKey: string, slug: string) => !apiHidden(tabKey, slug) && !(UNLINKED[tabKey]?.includes(slug) ?? false);

/** A page's name in the side menu: "Relief & logistics", "Verification › To review", "Evacuation centers › Evacuees". */
function menuName(tabKey: string, slug: string, label: string): string {
  const groups = tabKey === 'sakuna' ? SAKUNA_GROUPS : tabKey === 'residents' ? RESIDENT_GROUPS : [];
  for (const g of groups) {
    const tabs = g.tabs.filter((t) => t.mode !== 'local' && !t.unlinked);
    // A tab that several pages open (Disasters) is no page's own name.
    const t = tabs.find((x) => x.subs.length === 1 && x.subs[0] === slug);
    if (t) return tabs.length > 1 && t.label !== g.label ? g.label + ' › ' + t.label : g.label;
  }
  return displayLabel(label);
}
/** A page as staff read it, from its section and its saved name; for a page that isn't listed, the saved name. */
export function pageName(tabKey: string, slug: string, label = slug): string {
  return PAGES[tabKey]?.[slug]?.name ?? menuName(tabKey, slug, label);
}

/** Pages whose steps are ticked under another page's name; `only` keeps the ones that page has. */
const STEPS_AT: Readonly<Record<string, readonly (readonly [page: string, only?: readonly string[]])[]>> = {
  'waiting-for-resident': [['verification-queue']],
  'rejected-and-appeals': [['verification-queue']],
  hotlines: [['hotlines'], ['coordination-directory']],
  // The list holds the new reports; their steps are ticked under Command & response, not under the older app's row.
  'incident-reports': [['command-and-response']],
  'evacuation-centres': [
    ['centre-profiles', ['Edit centre profiles', 'Import centre profiles', 'Share centre profiles']],
    ['centre-configuration', ['Edit configuration inventory']],
    ['centre-readiness', ['Prepare centre readiness', 'Submit centre readiness', 'Approve centre readiness']],
  ],
  disasters: [
    [
      'reports-and-executive',
      [
        'Manage disasters',
        'Record casualties',
        'Check dead and injured',
        'Certify missing people',
        'Approve casualty list',
        'View casualty names',
        'Generate reports',
        'Export reports',
      ],
    ],
  ],
  'admin-users': [['permissions']],
  roles: [['permissions']],
};
/** Pages only the server registers (roles.ts, SERVER_SAKUNA_SUBS): the name Access control keeps their ticks under. */
const SERVER_PAGES: Readonly<Record<string, string>> = {
  'centre-profiles': 'Centre profiles',
  'centre-readiness': 'Centre readiness',
  'centre-configuration': 'Centre configuration',
  'coordination-directory': 'Coordination directory',
};
export interface PageRights {
  /** The row its ticks are saved under. */
  item: string;
  actions: PageAction[];
}
/**
 * What can be done on a page, for "Who can do what here" (pages/who-does.ts): opening it first, then its actions in the words above.
 * Empty where there is nothing to name: a page that only shows, or one whose access is ticked row by row.
 */
export function pageRights(tabKey: string, slug: string): PageRights[] {
  const tab = tabByKey(tabKey);
  return (STEPS_AT[slug] ?? [[slug]]).flatMap(([page, only], i) => {
    const line = PAGES[tabKey]?.[page],
      item = line?.item ?? tab?.subs.find((s) => s.slug === page)?.label ?? (tabKey === 'sakuna' ? SERVER_PAGES[page] : undefined),
      does = (line?.does ?? []).filter(([key]) => !only || only.includes(key));
    if (!does.length || !item) return [];
    const open: PageAction[] = i ? [] : [toAction(['View', 'Open this page and read it'])];
    return [{ item, actions: [...open, ...does.map(toAction)] }];
  });
}

function pageOf(tab: PermissionCatalogTab, slug: string, label: string, line: PageLine | undefined): AccessPage {
  const known = PAGES[tab.key] ?? {},
    claimed = new Set([
      'View',
      ...Object.values(known).flatMap((p) => (p.does ?? []).map((d) => d[0])),
      ...(UNUSED_ACTIONS[tab.key] ?? []),
    ]),
    // A page this list doesn't know yet: what no other page has is its own.
    does: readonly Line[] = line
      ? (line.does ?? [])
      : tab.item_groups.length
        ? []
        : tab.actions.filter((a) => !claimed.has(a)).map((a) => [a]);
  return {
    slug,
    name: pageName(tab.key, slug, label),
    also: line?.also ?? '',
    what: line?.what ?? '',
    words: line?.words ?? '',
    item: line?.item ?? (tab.item_groups.length ? null : label),
    actions: does.filter((d) => tab.actions.includes(d[0])).map(toAction),
  };
}

/** A document or a program by the name it has now. Its access stays under the name it was made with. */
export const itemName = (tab: PermissionCatalogTab | undefined, key: string): string => tab?.item_labels?.[key] || displayLabel(key);

/** One section as it is offered: its pages in the side menu's order, then any page this list doesn't know yet. */
export function accessSection(tab: PermissionCatalogTab): AccessSection {
  const known = PAGES[tab.key] ?? {},
    subs = tab.subs.filter((s) => isOffered(tab.key, s.slug)),
    at = (slug: string) => {
      const i = Object.keys(known).indexOf(slug);
      return i < 0 ? Number.MAX_SAFE_INTEGER : i;
    },
    pages = [...subs].sort((a, b) => at(a.slug) - at(b.slug)).map((s) => pageOf(tab, s.slug, s.label, known[s.slug])),
    rows = ROWS[tab.key];
  return {
    key: tab.key,
    label: displayLabel(tab.label),
    cluster: tab.cluster,
    wholeTown: tab.lgu_only,
    pages,
    rows: rows ? tab.item_groups.map((g) => ({ group: g.group, items: g.items.map((key) => ({ key, name: itemName(tab, key) })) })) : [],
    rowActions: rows ? rows.does.filter((d) => tab.actions.includes(d[0])).map(toAction) : [],
    rowWord: rows?.word ?? '',
    tab,
  };
}
/** Every section that has a page to tick, in the side menu's order. */
export const accessSections = (catalog: PermissionCatalog): AccessSection[] =>
  catalog.tabs.map(accessSection).filter((s) => s.pages.length > 0);

type Tabs = Readonly<Record<string, TabGrant>>;
/**
 * Whether someone can open a page: it is ticked and, for the Resident IDs, View on them too (the server adds that View by
 * itself only in a section without rows of its own).
 */
export function hasPage(section: AccessSection, page: AccessPage, tabs: Tabs): boolean {
  const g = tabs[section.key];
  if (!g?.subs.includes(page.slug)) return false;
  return !page.item || !section.tab.item_groups.length || (g.items[page.item]?.includes('View') ?? false);
}
/** The pages of a section that someone has, of those offered. */
export const pagesGiven = (section: AccessSection, tabs: Tabs): AccessPage[] => section.pages.filter((p) => hasPage(section, p, tabs));
/** "3 of 7 pages", "All 7 pages", "Its page", or "Not given": only pages that can be opened count. */
export function pagesText(section: AccessSection, tabs: Tabs): string {
  const n = pagesGiven(section, tabs).length,
    all = section.pages.length;
  if (!n) return 'Not given';
  return n < all ? `${n} of ${all} pages` : all === 1 ? 'Its page' : `All ${all} pages`;
}
/** The documents or programs of a section that someone may see. */
export const rowsGiven = (section: AccessSection, tabs: Tabs): AccessRow[] =>
  allRows(section).filter((i) => tabs[section.key]?.items[i.key]?.includes('View'));
export const allRows = (section: AccessSection): AccessRow[] => section.rows.flatMap((g) => g.items);

/** One line of a review, or of a plain list: a page, or documents with the same ticks, and what is ticked there. */
export interface AccessPart {
  section: AccessSection;
  name: string;
  /** The pages it stands for, or the documents. */
  slugs: readonly string[];
  items: readonly string[];
  /** As they are saved, in the order they are shown. */
  actions: readonly string[];
}
/** "All 21 documents", "All 9 of Civil registry", or their names. */
function rowNames(section: AccessSection, rows: readonly AccessRow[]): string {
  if (rows.length > 1 && rows.length === allRows(section).length) return `All ${rows.length} ${section.rowWord}s`;
  return section.rows
    .flatMap((g) => {
      const here = g.items.filter((i) => rows.includes(i));
      return here.length > 1 && here.length === g.items.length ? [`All ${here.length} of ${g.group}`] : here.map((i) => i.name);
    })
    .join(', ');
}
/**
 * Ticks (core/permission-draft.ts `permissionDiff`) as lines to read, one per page with everything ticked on it; documents
 * with the same ticks share a line. Ticks that aren't offered are left out.
 */
export function accessParts(sections: readonly AccessSection[], atoms: readonly string[]): AccessPart[] {
  const subs = new Set<string>(),
    ticks = new Map<string, Set<string>>();
  for (const a of atoms) {
    const [kind, key = '', ...rest] = a.split(':');
    if (kind === 'sub') subs.add(key + ':' + rest.join(':'));
    if (kind !== 'act') continue;
    const action = rest.pop() ?? '',
      id = key + ':' + rest.join(':');
    ticks.set(id, (ticks.get(id) ?? new Set()).add(action));
  }
  const out: AccessPart[] = [];
  for (const section of sections) {
    const plain = section.pages.filter((p) => !p.item && subs.has(section.key + ':' + p.slug));
    if (plain.length)
      out.push({ section, name: plain.map((p) => p.name).join(', '), slugs: plain.map((p) => p.slug), items: [], actions: ['View'] });
    for (const p of section.pages) {
      if (!p.item) continue;
      const has = ticks.get(section.key + ':' + p.item),
        view = subs.has(section.key + ':' + p.slug) || has?.has('View'),
        actions = [...(view ? ['View'] : []), ...p.actions.map((a) => a.key).filter((k) => has?.has(k))];
      if (actions.length) out.push({ section, name: p.name, slugs: [p.slug], items: [], actions });
    }
    const alike = new Map<string, AccessRow[]>();
    for (const row of allRows(section)) {
      const has = ticks.get(section.key + ':' + row.key),
        id = section.rowActions
          .map((a) => a.key)
          .filter((k) => has?.has(k))
          .join('|');
      if (id) alike.set(id, [...(alike.get(id) ?? []), row]);
    }
    for (const [id, rows] of alike)
      out.push({ section, name: rowNames(section, rows), slugs: [], items: rows.map((r) => r.key), actions: id.split('|') });
  }
  return out;
}
/** "Sakuna › Relief & logistics: View, Release relief". */
export const partText = (p: AccessPart) => `${p.section.label} › ${p.name}: ${p.actions.map(actionName).join(', ')}`;

export interface AccessGap {
  section: string;
  /** 'rows': no document ticked; 'page': documents without the page that lists them; 'users': access to give, but nobody to open. */
  kind: 'rows' | 'page' | 'users';
  text: string;
  /** The page to tick, for 'page' and 'users'. */
  slug: string;
}
/**
 * Ticks that lead nowhere yet (owner's polish, 26 Dec 2026): Dokyu without a document is an empty list day after day, and
 * documents without a page can't be opened. Said where the ticks are and in the review; it never stops a save.
 */
export function accessGaps(sections: readonly AccessSection[], tabs: Tabs, they = 'they'): AccessGap[] {
  const out: AccessGap[] = [];
  for (const s of sections) {
    const has = (slug: string) => tabs[s.key]?.subs.includes(slug) ?? false,
      list = s.pages[0];
    if (s.rows.length && list) {
      const pages = pagesGiven(s, tabs),
        rows = rowsGiven(s, tabs),
        work = rows.some((r) => ['Process', 'Release'].some((a) => tabs[s.key]!.items[r.key]!.includes(a)));
      if (pages.length && !rows.length)
        out.push({
          section: s.key,
          kind: 'rows',
          text: `${s.label}: no ${s.rowWord} is ticked, so ${they === 'they' ? 'they see' : 'its people see'} an empty list.`,
          slug: '',
        });
      else if (rows.length && (!pages.length || (work && !has(list.slug) && !has('release-and-pickup'))))
        out.push({
          section: s.key,
          kind: 'page',
          text: `${s.label}: ${list.name} isn’t ticked, so the ${s.rowWord}s ticked can’t be ${pages.length ? 'worked on' : 'opened'}.`,
          slug: list.slug,
        });
    }
    if (s.key === 'access' && has('permissions') && !has('admin-users') && s.pages.some((p) => p.slug === 'admin-users'))
      out.push({
        section: s.key,
        kind: 'users',
        text: 'Access control: without Admin users there is nobody to open and change.',
        slug: 'admin-users',
      });
  }
  return out;
}
