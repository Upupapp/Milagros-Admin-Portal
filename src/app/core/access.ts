import { DestroyRef, Injectable, Injector, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ApiClient, ApiError } from './api-client';
import { load, save } from './persist';
import { TABS, TAB_ITEMS, Tab, tabByKey } from './nav';
import { StoredSession, isExpired, loadApiSession, newSessionId, saveApiSession, saveLastPerson } from './session';
import { REFRESH_SYNC, Rotation } from './refresh-sync';
import { refusalState } from './refusal';
import { LIST_TIMEOUT_MS } from './remote-list';

/**
 * A person's access, in the owner's four layers:
 * scope (whole LGU or chosen barangays) → tabs → sub functions and items → actions.
 * Access is granted per tab only; a cluster is a heading, never a grant.
 *
 * **Who decides.** With the backend configured (API mode) the server's access engine is the authority: it
 * sends the person's grants tree and sidebar (`GET /staff/me`) and refuses any call outside them
 * (`403 NO_ACCESS`, `MISSING_ACTION`, `OUT_OF_SCOPE`). The helpers in this file only read that tree to decide
 * what to *show*: which tabs, pills, rows and buttons appear. They grant nothing. In local mode (no backend,
 * the sample-data demo) the same helpers read the sample people below.
 */
export type Scope = 'lgu' | string[];

export interface TabGrant {
  /** Sub function slugs the person may open. */
  subs: string[];
  /** Item name → actions. For tabs without items, the key is the sub function label. */
  items: Record<string, string[]>;
}

export interface Person {
  id: string;
  name: string;
  role: string;
  /** The role last applied to them (see roles.ts). Their access may have been adjusted since. */
  roleKey?: string;
  superAdmin: boolean;
  scope: Scope;
  tabs: Record<string, TabGrant>;
  /** `tab/slug` of sub functions this build does not show, even to the Super Admin (API builds: {@link API_HIDDEN_SUBS}). */
  withheld?: string[];
  /** The staff account is turned off. Only in the staff list of an API build, for the search. */
  disabled?: boolean;
}

/** Any action also gives View; removing View removes everything. */
export function toggleAction(current: string[], action: string): string[] {
  const has = current.includes(action);
  if (has) return action === 'View' ? [] : current.filter((a) => a !== action);
  return Array.from(new Set([...current, action, 'View']));
}

export function canOpenTab(p: Person, tabKey: string): boolean {
  return p.superAdmin || tabKey in p.tabs;
}

export function canOpenSub(p: Person, tabKey: string, slug: string): boolean {
  if (p.withheld?.includes(tabKey + '/' + slug)) return false;
  if (p.superAdmin) return true;
  return p.tabs[tabKey]?.subs.includes(slug) ?? false;
}

export function can(p: Person, tabKey: string, item: string, action: string): boolean {
  if (p.superAdmin) return true;
  return p.tabs[tabKey]?.items[item]?.includes(action) ?? false;
}

/**
 * A person's barangays after a role is given (the server's `applyRoleTo`, Milagros-Backend access/grants.ts): a whole-LGU
 * role gives the whole LGU; a barangay role keeps the barangays they have, and a whole-LGU person starts with none.
 */
export function scopeAfterRole(scope: Scope, roleScope: 'lgu' | 'barangay' | undefined): Scope {
  if (roleScope !== 'barangay') return 'lgu';
  return scope === 'lgu' ? [] : [...scope];
}
/**
 * What a change of barangays adds and takes away, as the server counts it (access/grants.ts `accessDiff`): adding needs
 * Grant, taking away needs Revoke, on Permissions. Going to the whole LGU only adds; leaving it only takes it away.
 */
export function scopeChange(before: Scope, after: Scope): { adds: boolean; removes: boolean } {
  if (before === 'lgu') return { adds: false, removes: after !== 'lgu' };
  if (after === 'lgu') return { adds: true, removes: false };
  return { adds: after.some((x) => !before.includes(x)), removes: before.some((x) => !after.includes(x)) };
}

/**
 * Decided 26 Dec 2026: somebody limited to some barangays manages only staff limited to these barangays. Why this person isn't
 * one of them; '' when they may be changed. The server has the same rule.
 */
export function notMyStaff(me: Person, theirs: Scope): string {
  const mine = me.scope;
  if (me.superAdmin || mine === 'lgu') return '';
  return theirs === 'lgu' || theirs.some((b) => !mine.includes(b))
    ? `You manage only the staff of ${mine.join(' and ') || 'no barangay yet'}. Ask the Super Admin if something has to change here.`
    : '';
}

/**
 * Request chat (FE-12; the server's rule is BE-10's `request-chat/offices.ts`). A request's chat belongs to the request,
 * so no new grantable action is added: whoever can open the request (its queue, View on its item, its barangay) reads
 * the chat, and whoever works the item (one of its working actions) answers it. View alone reads without replying, as
 * View alone shows no action buttons anywhere. Barangay staff read, but do not answer, the chat of a service the
 * municipal office handles (the same "wrong level" rule as the request's steps). In API builds the server decides and
 * says so (`can_reply`); these helpers only decide what is shown.
 */
export const CHAT_REPLY_ACTIONS = ['Process', 'Approve', 'Release'] as const;
const CHAT_TABS: Record<'dokyu' | 'tulong', string> = { dokyu: 'request-queue', tulong: 'applications' };

/**
 * Incident report chat (owner, 23 Nov 2026; the backend's `request-chat/incident.ts`): the same chat on a Sakuna incident
 * report a resident filed in the app. Whoever opens the report in Command & response (the sub function and View) reads
 * it; the Respond action answers it. Like request chat, no new grantable action. Office, disaster and barangay limits
 * are the server's (it lists and opens only the reports the person can open). API builds only: the sample-data build's
 * Command & response is a practice exercise with no resident reports, so it has no incident chat.
 */
const INCIDENT_CHAT = { tab: 'sakuna', sub: 'command-and-response', item: 'Command & response', reply: 'Respond' } as const;

/** Reads incident report chats: Sakuna › Command & response, with View there. */
export function canReadIncidentChat(p: Person): boolean {
  return canOpenSub(p, INCIDENT_CHAT.tab, INCIDENT_CHAT.sub) && can(p, INCIDENT_CHAT.tab, INCIDENT_CHAT.item, 'View');
}

/** Answers incident report chats: reads them and holds Respond on Command & response. */
export function canReplyIncidentChat(p: Person): boolean {
  return canReadIncidentChat(p) && can(p, INCIDENT_CHAT.tab, INCIDENT_CHAT.item, INCIDENT_CHAT.reply);
}

/**
 * Opens some chat of a kind (owner, 23 Nov 2026: no access to a service, no chats of it). Dokyu or Tulong: its queue
 * (Request queue or Applications) and View on at least one of its items. Incident reports (`incident`, where the build
 * has them: API builds): Command & response with View. Which requests or reports exactly is per item and barangay.
 */
export function canOpenChatKind(p: Person, kind: string, incidents = false): boolean {
  if (kind === 'incident') return incidents && canReadIncidentChat(p);
  const sub = CHAT_TABS[kind as 'dokyu' | 'tulong'];
  if (!sub || !canOpenSub(p, kind, sub)) return false;
  return p.superAdmin || Object.values(p.tabs[kind]?.items ?? {}).some((a) => a.includes('View'));
}

/**
 * The chat inbox (and the top bar's chat icon) opens for anyone who opens some chat: a Dokyu or Tulong item in its
 * queue, or, where the build has incident chat (`incidents`: API builds), Command & response.
 */
export function canOpenChats(p: Person, incidents = false): boolean {
  return ['dokyu', 'tulong', 'incident'].some((k) => canOpenChatKind(p, k, incidents));
}

/**
 * Reads a chat. A request's: its queue, and View on its item (barangay scope is the request's own: the list and the
 * server). An incident report's (`kind` `incident`, the item is ignored): Command & response with View.
 */
export function canReadChat(p: Person, kind: string, item: string): boolean {
  if (kind === 'incident') return canReadIncidentChat(p);
  const sub = CHAT_TABS[kind as 'dokyu' | 'tulong'];
  return !!sub && canOpenSub(p, kind, sub) && can(p, kind, item, 'View');
}

/**
 * Opens a request's own page (`/requests/:kind/:id`, the same check its page makes): its queue, View on its item, and
 * its barangay in the person's scope. A list that names a request (Payments › Transactions) links it only when this holds.
 */
export function canOpenRequest(p: Person, kind: string, item: string, barangay?: string | null): boolean {
  if (!(kind in CHAT_TABS) || !canReadChat(p, kind, item)) return false;
  return p.superAdmin || !barangay || !Array.isArray(p.scope) || p.scope.includes(barangay);
}

/** Holds a working action (Process, Approve or Release) on the item. */
export function worksItem(p: Person, kind: string, item: string): boolean {
  return CHAT_REPLY_ACTIONS.some((a) => can(p, kind, item, a));
}

/**
 * Answers a chat. A request's: reads it and works its item, at the right level (`wrongLevel`: a barangay role on a
 * municipal service). An incident report's: Respond on Command & response.
 */
export function canReplyChat(p: Person, kind: string, item: string, wrongLevel = false): boolean {
  if (kind === 'incident') return canReplyIncidentChat(p);
  return canReadChat(p, kind, item) && !wrongLevel && worksItem(p, kind, item);
}

/**
 * Might change some office's quick replies and automatic reply: works at least one Dokyu or Tulong item, or, where the
 * build has incident chat (`incidents`), holds Respond on Command & response (the MDRRMO's tools). Which offices exactly
 * is the server's answer (`GET /staff/chat-quick-replies`, `offices[].can_edit`).
 */
export function canManageChats(p: Person, incidents = false): boolean {
  if (p.superAdmin) return true;
  if (incidents && canReplyIncidentChat(p)) return true;
  return (['dokyu', 'tulong'] as const).some(
    (k) => canOpenSub(p, k, CHAT_TABS[k]) && Object.keys(p.tabs[k]?.items ?? {}).some((item) => worksItem(p, k, item)),
  );
}

/**
 * The cashier roles (backend `modules/payments/cashier.ts`, v1.1.6, COA): only the Treasurer's offices take money at
 * the counter and issue its receipt. A person counts by the role last applied to them (`roleKey`); per-person grants
 * cannot add this, and adjusting a Treasurer's tabs does not remove it.
 */
const CASHIER_ROLE_KEYS = ['treasurer', 'treasurer-staff', 'barangay-treasurer'] as const;

/**
 * Who may record a counter payment (Onsite cash, or GCash/Maya at the counter) or mark a pending one paid. The same rule
 * as the server's `assertCashierFor` (E2E2-02): the Super Admin; otherwise a cashier role, where a Barangay Treasurer
 * takes only barangay-handled fees (municipal ones are paid at the municipal Treasurer's Office, 403 WRONG_LEVEL), and
 * only in their barangays (403 OUT_OF_SCOPE). Pass what is known about the request; the server still has the last word.
 */
export function canRecordPayment(p: Person, where: { handledBy?: string | null; barangay?: string | null } = {}): boolean {
  if (p.superAdmin) return true;
  if (!(CASHIER_ROLE_KEYS as readonly string[]).includes(p.roleKey ?? '')) return false;
  // A Barangay Treasurer records barangay fees only; a municipal fee, or one whose level is not known, is not offered.
  if (p.roleKey === 'barangay-treasurer' && where.handledBy !== 'barangay') return false;
  if (where.barangay && Array.isArray(p.scope) && !p.scope.includes(where.barangay)) return false;
  return true;
}

/** Barangays whose data the person may see; `null` means all 27. */
export function visibleBarangays(p: Person, tab?: Tab): string[] | null {
  if (p.superAdmin || p.scope === 'lgu') return null;
  if (tab?.lguOnly) return null;
  return p.scope;
}

/** Items of a tab that a grant can name: its item groups, or its sub functions. */
export function itemsOf(tab: Tab): string[] {
  const groups = TAB_ITEMS[tab.key];
  return groups ? groups.flatMap((g) => g.items) : tab.subs.map((s) => s.label);
}

/**
 * Sub functions an API build does not show, although the server may still list and grant them (FE-21, QA-03 H3; a
 * lead decision of 17 Nov 2026, reversible). App content › App text & labels: the app never reads the texts, so an
 * edit there would change nothing residents see. Owner, 23 Nov 2026: an API build never passes sample data off as
 * live, so the sub functions with no server page yet are not shown either (their page was the generic sample list):
 * Dashboard › Reports & exports, Digital ID › Government ID wallet and ID card templates, Tulong › Payouts, Payments ›
 * Payment methods and Reconciliation, and Access control › Scopes. Hidden from the sidebar, search, links and typed
 * addresses (which go to Not found) until each works end to end. The sub functions stay in `nav.ts` and the roles, and
 * the sample-data build keeps its sample pages. Digital ID › QR scan log left the list on 14 Dec 2026: it reads the
 * server's log and checks a Resident ID's QR (`pages/live/id-scans.ts`).
 */
const API_HIDDEN_SUBS: Readonly<Record<string, readonly string[]>> = {
  dashboard: ['reports-and-exports'],
  'digital-id': ['government-id-wallet', 'id-card-templates'],
  tulong: ['payouts'],
  payments: ['payment-methods', 'reconciliation'],
  'app-content': ['app-text-and-labels'],
  access: ['scopes'],
};
/** Sakuna sub functions that only an API build has: their pages are not in the tab list, but they open and can be linked. */
export const API_SAKUNA_SUBS: readonly string[] = [
  'centre-profiles',
  'centre-configuration',
  'centre-administrative-review',
  'evacuation-planning',
  'synthetic-arrival',
  'synthetic-checkout',
  'evacuee-monitoring',
  'centre-readiness',
  'coordination-directory',
];
export const apiHidden = (tabKey: string, slug: string) => API_HIDDEN_SUBS[tabKey]?.includes(slug) ?? false;
const WITHHELD = Object.entries(API_HIDDEN_SUBS).flatMap(([tab, subs]) => subs.map((s) => tab + '/' + s));
/**
 * Sub functions whose own page an API build does not show, while the grant still opens live pages under it (owner,
 * 23 Nov 2026). None today: Access control › Audit log was one while its list was the portal's sample admin activity;
 * since 12 Dec 2026 it reads the server's audit log (`pages/live/audit-log.ts`).
 */
const API_HIDDEN_PAGES: Readonly<Record<string, readonly string[]>> = {};
export const apiHiddenPage = (tabKey: string, slug: string) =>
  apiHidden(tabKey, slug) || (API_HIDDEN_PAGES[tabKey]?.includes(slug) ?? false);

/** One sidebar entry of `GET /staff/me`: a tab the server lets the person open, with the subs it allows. */
export interface SidebarTab {
  key: string;
  label: string;
  cluster: string;
  lgu_only: boolean;
  actions: string[];
  subs: { label: string; slug: string }[];
  /** `null` = all 27 barangays. */
  visible_barangays: string[] | null;
}

/** `GET /staff/me`: the person whose access applies (the viewed-as person during view-as), and the real actor. */
export interface StaffMe {
  person: Person;
  sidebar: SidebarTab[];
  viewing_as: { person_id: string; name: string } | null;
  actor: { person_id: string; name: string };
}

/**
 * Sub functions merged into another (owner, 7 Dec 2026): Dokyu › Requirements & forms is part of Services catalogue
 * (shown as Services). A server that still sends the old slug in `GET /staff/me` opens the page it became.
 */
const MERGED_SUBS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  dokyu: { 'requirements-and-forms': 'services-catalogue' },
};
/** A tab's sub slugs as the portal names them today: a merged one becomes the one it joined, each listed once. */
function currentSubs(tabKey: string, slugs: readonly string[]): string[] {
  const to = MERGED_SUBS[tabKey];
  return to ? [...new Set(slugs.map((s) => to[s] ?? s))] : [...slugs];
}

/**
 * The person the UI works from, built only from what the server sent. Tabs and sub functions are the
 * sidebar's (a grant the server did not list is dropped); items and actions are the grants tree's.
 */
export function personFromServer(me: StaffMe): Person {
  const p = me.person;
  const sidebar = new Map(me.sidebar.map((t) => [t.key, t]));
  const tabs: Record<string, TabGrant> = {};
  if (p.superAdmin) {
    for (const t of me.sidebar) {
      const slugs = t.subs.map((s) => s.slug);
      tabs[t.key] = { subs: currentSubs(t.key, slugs), items: {} };
    }
  } else {
    for (const [key, g] of Object.entries(p.tabs ?? {})) {
      const side = sidebar.get(key);
      if (!side) continue;
      const listed = side.subs.map((s) => s.slug);
      const allowed = new Set(currentSubs(key, listed));
      tabs[key] = { subs: currentSubs(key, g.subs ?? []).filter((s) => allowed.has(s)), items: g.items ?? {} };
    }
  }
  for (const [key, g] of Object.entries(tabs)) {
    g.subs = g.subs.filter((s) => !apiHidden(key, s));
    if (!g.subs.length) delete tabs[key];
  }
  return {
    id: p.id,
    name: p.name,
    role: p.role,
    roleKey: p.roleKey,
    superAdmin: !!p.superAdmin,
    scope: p.scope ?? [],
    tabs,
    withheld: WITHHELD,
  };
}

/** The portal's tabs (icons, routes) for the sidebar entries the server sent, in the portal's order. */
export function tabsFromSidebar(sidebar: SidebarTab[]): Tab[] {
  const keys = new Set(sidebar.filter((t) => t.subs.some((s) => !apiHiddenPage(t.key, s.slug))).map((t) => t.key));
  return TABS.filter((t) => keys.has(t.key))
    .map((tab) =>
      API_HIDDEN_SUBS[tab.key] || API_HIDDEN_PAGES[tab.key]
        ? { ...tab, subs: tab.subs.filter((s) => !apiHiddenPage(tab.key, s.slug)) }
        : tab,
    )
    .map((t) => {
      const extra =
        t.key === 'sakuna'
          ? (sidebar
              .find((s) => s.key === t.key)
              ?.subs.filter(
                (s) =>
                  [
                    'centre-profiles',
                    'centre-configuration',
                    'centre-administrative-review',
                    'evacuation-planning',
                    'synthetic-arrival',
                    'synthetic-checkout',
                    'evacuee-monitoring',
                    'centre-readiness',
                    'coordination-directory',
                  ].includes(s.slug) && !t.subs.some((old) => old.slug === s.slug),
              )
              .map((s) => ({ ...s, label: s.label.replace(/^Synthetic /, 'Sample ') })) ?? [])
          : [];
      return extra.length ? { ...t, subs: [...t.subs, ...extra] } : t;
    });
}

/** Barangays a sidebar entry shows; `undefined` when the tab is not in the sidebar. */
function sidebarBarangays(sidebar: SidebarTab[], tabKey: string): string[] | null | undefined {
  const t = sidebar.find((x) => x.key === tabKey);
  return t ? t.visible_barangays : undefined;
}

const all = (tab: Tab, actions = tab.actions): TabGrant => ({
  subs: tab.subs.map((s) => s.slug),
  items: Object.fromEntries(itemsOf(tab).map((i) => [i, [...actions]])),
});
const t = (key: string) => tabByKey(key)!;
const grant = (key: string, subs: string[], items: Record<string, string[]>): TabGrant => {
  const tab = t(key);
  return { subs: tab.subs.filter((s) => subs.includes(s.label)).map((s) => s.slug), items };
};
const each = (names: string[], actions: string[]) => Object.fromEntries(names.map((n) => [n, actions]));

/**
 * The MDRRMO's Sakuna access, as roles.ts gives it (docs/ROLES.md). Owner, 15 Dec 2026: every Sakuna page and action; the
 * staff leave out the deciding ones, which stay the head's (19 Nov 2026). The Coordination directory, Centre profiles,
 * readiness, configuration, planning and administrative review are the backend's sub functions.
 */
function mdrrmoSakuna(head: boolean): TabGrant {
  const drop = head
    ? []
    : [
        'Publish',
        'Close',
        'Approve advisory',
        'Send advisory',
        'Publish coordination contacts',
        'Revoke coordination contacts',
        'Share centre profiles',
        'Approve centre readiness',
        'Approve relief',
        'Approve make-up packs',
        'Validate assessment',
        'Consolidate assessments',
        'Manage disasters',
        'Approve casualty list',
        'Close improvements',
        'Decide administrative review',
        'Revoke administrative review',
      ];
  const keep = (a: string[]) => a.filter((x) => !drop.includes(x));
  return {
    subs: [
      'incident-reports',
      'hotlines',
      'evacuation-centres',
      'advisories-and-alerts',
      'barangay-preparedness',
      'command-and-response',
      'evacuee-monitoring',
      'relief-and-logistics',
      'damage-and-needs',
      'reports-and-executive',
      'coordination-directory',
      'centre-profiles',
      'centre-readiness',
      'centre-configuration',
      'evacuation-planning',
      'centre-administrative-review',
    ],
    items: {
      'Incident reports': keep(['View', 'Respond', 'Publish']),
      Hotlines: keep(['View', 'Respond', 'Publish']),
      'Evacuation centres': keep(['View', 'Respond', 'Publish']),
      'Advisories & alerts': keep([
        'View',
        'Respond',
        'Publish',
        'Edit advisory',
        'Review advisory',
        'Approve advisory',
        'Send advisory',
        'Manage advisory targeting',
        'Record outreach',
        'Manage advisory followup',
      ]),
      'Barangay preparedness': ['View', 'Edit'],
      'Command & response': keep(['View', 'Edit', 'Verify', 'Dispatch', 'Respond', 'Close']),
      'Evacuee monitoring': [
        'View',
        'Check in',
        'Assist',
        'Transfer',
        'Receive',
        'Check out',
        'Register evacuees',
        'Manage evacuation',
        'Receive evacuation',
        'Record evacuee assistance',
        'View evacuee needs',
        'Export reports',
      ],
      'Relief & logistics': keep([
        'View',
        'Receive stock',
        'Adjust stock',
        'Request relief',
        'Approve relief',
        'Release relief',
        'Distribute relief',
        'Receive relief',
        'Manage relief catalogue',
        'Declare opening stock',
        'View relief notes',
        'Approve make-up packs',
      ]),
      'Damage & needs': keep([
        'View',
        'Edit assessment',
        'Submit assessment',
        'Validate assessment',
        'Consolidate assessments',
        'Export reports',
      ]),
      'Reports & executive': keep([
        'View',
        'Generate reports',
        'Export reports',
        'Edit improvements',
        'Close improvements',
        'Manage disasters',
        'Import records',
        'Record casualties',
        'Approve casualty list',
        'View casualty names',
      ]),
      'Coordination directory': keep([
        'View',
        'Edit coordination contacts',
        'Verify coordination contacts',
        'Publish coordination contacts',
        'Revoke coordination contacts',
        'Report contact availability',
        'View coordination private',
        'View coordination audit',
      ]),
      'Centre profiles': keep([
        'View',
        'Edit centre profiles',
        'Share centre profiles',
        'View centre private',
        'View centre history',
        'Import centre profiles',
      ]),
      'Centre readiness': keep([
        'View',
        'View readiness private',
        'Prepare centre readiness',
        'Submit centre readiness',
        'Approve centre readiness',
        'View readiness history',
      ]),
      'Centre configuration': [
        'View',
        'Edit configuration inventory',
        'Record configuration evidence',
        'View private configuration evidence',
        'Edit configuration policy',
        'Submit configuration proposal',
        'View configuration history',
      ],
      'Evacuation planning': ['View', 'View planning private', 'Compare evacuation plans'],
      'Centre administrative review': keep([
        'View',
        'View review private',
        'View review history',
        'Edit review provenance',
        'Prepare administrative review',
        'Submit administrative review',
        'Decide administrative review',
        'Revoke administrative review',
      ]),
    },
  };
}
const mdrrmoTabs = (head: boolean): Record<string, TabGrant> => ({
  sakuna: mdrrmoSakuna(head),
  notifications: grant('notifications', ['Broadcasts', 'Delivery log'], each(['Broadcasts', 'Delivery log'], ['View', 'Send'])),
  dashboard: grant('dashboard', ['Overview', 'My work queue'], each(['Overview', 'My work queue'], ['View'])),
});

/**
 * Sample admin users, for local mode only (no backend). Names are roles, not real people. The backend seeds the first five;
 * the MSWDO Head (FE-19) and the two MDRRMO people (FE-22, with the MDRRMO role approved by the owner, 19 Nov 2026) are
 * local only until it does.
 */
export const PEOPLE: Person[] = [
  { id: 'sa', name: 'Super Admin', role: 'Super Admin', superAdmin: true, scope: 'lgu', tabs: {} },
  {
    id: 'mswdo2',
    name: 'MSWDO Staff 2',
    role: 'MSWDO staff',
    roleKey: 'mswdo-staff',
    superAdmin: false,
    scope: ['Tawad', 'Bacolod'],
    tabs: {
      tulong: grant(
        'tulong',
        ['Applications', 'Windows & eligibility'],
        each(['Medical AICS', 'Burial AICS'], ['View', 'Process', 'Approve']),
      ),
      // Kim, 25 Dec 2026: civil registry documents are the Civil Registrar's, not the MSWDO's (FE-19 of 17 Nov reversed), so
      // MSWDO staff have no Dokyu work here.
      residents: grant('residents', ['Resident registry', 'Households'], each(['Resident registry', 'Households'], ['View'])),
      dashboard: grant('dashboard', ['Overview', 'My work queue'], each(['Overview', 'My work queue'], ['View'])),
    },
  },
  {
    id: 'mswdo-head',
    name: 'MSWDO Head',
    role: 'Municipal Social Welfare and Development Officer',
    roleKey: 'mswdo',
    superAdmin: false,
    scope: 'lgu',
    tabs: {
      // Historical imports (20 Nov 2026): the head also brings in past Tulong records from a file (roles.ts).
      tulong: all(t('tulong'), ['View', 'Process', 'Approve', 'Release', 'Import past records']),
      dokyu: grant('dokyu', ['Request queue', 'Release & pickup'], each(['Senior Citizen ID'], ['View', 'Process', 'Approve', 'Release'])),
      residents: grant('residents', ['Resident registry', 'Households'], each(['Resident registry', 'Households'], ['View'])),
      dashboard: grant('dashboard', ['Overview', 'My work queue'], each(['Overview', 'My work queue'], ['View'])),
      // Decided 26 Dec 2026: the MSWDO head certifies the missing (S15) and approves relief, such as a list of families (S9).
      sakuna: grant('sakuna', ['Relief & logistics', 'Reports & executive'], {
        'Relief & logistics': ['View', 'Approve relief'],
        'Reports & executive': ['View', 'Certify missing people', 'View casualty names'],
      }),
    },
  },
  {
    id: 'tawad1',
    name: 'Brgy. Tawad Staff 1',
    role: 'Barangay Secretary',
    roleKey: 'barangay-secretary',
    superAdmin: false,
    scope: ['Tawad'],
    tabs: {
      // Sakuna step 7 (20 Nov 2026): the barangay secretary sends births, deaths and moves for the barangay (roles.ts).
      residents: grant('residents', ['Resident registry', 'Verification queue', 'Households', 'Barangay updates'], {
        ...each(['Resident registry', 'Verification queue', 'Households'], ['View', 'Verify']),
        'Barangay updates': ['View', 'Submit barangay updates'],
      }),
      dokyu: grant('dokyu', ['Request queue', 'Release & pickup'], each(TAB_ITEMS['dokyu'][0].items, ['View', 'Process', 'Release'])),
      sakuna: grant('sakuna', ['Incident reports'], each(['Incident reports'], ['View', 'Respond'])),
      dashboard: grant('dashboard', ['Overview', 'My work queue'], each(['Overview', 'My work queue'], ['View'])),
    },
  },
  {
    id: 'editor1',
    name: 'Content Editor 1',
    role: 'Content editor',
    roleKey: 'information-staff',
    superAdmin: false,
    scope: 'lgu',
    // FE-21 (QA-03 L3): the Content editor role (MIO staff) writes and edits but does not publish; the head does.
    tabs: {
      balita: all(t('balita'), ['View', 'Write']),
      'app-content': all(t('app-content'), ['View', 'Edit']),
      dashboard: grant('dashboard', ['Overview'], each(['Overview'], ['View'])),
    },
  },
  {
    id: 'viewer',
    name: 'Auditor',
    role: 'View-only auditor',
    roleKey: 'auditor',
    superAdmin: false,
    scope: 'lgu',
    tabs: Object.fromEntries(TABS.filter((x) => x.key !== 'access').map((x) => [x.key, all(x, ['View'])])),
  },
  {
    id: 'mdrrmo-head',
    name: 'MDRRMO Head',
    role: 'Local Disaster Risk Reduction and Management Officer',
    roleKey: 'mdrrmo',
    superAdmin: false,
    scope: 'lgu',
    tabs: mdrrmoTabs(true),
  },
  {
    id: 'mdrrmo1',
    name: 'MDRRMO Staff 1',
    role: 'MDRRMO staff',
    roleKey: 'mdrrmo-staff',
    superAdmin: false,
    scope: 'lgu',
    tabs: mdrrmoTabs(false),
  },
];

const STORE_KEY = 'people.v1';
/** The barangay filter at the top of the portal, kept across a reload. */
const SCOPE_KEY = 'scope-filter';
const NOBODY: Person = { id: '', name: 'Signed out', role: '', superAdmin: false, scope: [], tabs: {} };
const SESSION_KEY = 'milagros-admin.session.v1';

function loadSession(): string | null {
  try {
    return sessionStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}
function saveSession(id: string | null) {
  try {
    if (id) sessionStorage.setItem(SESSION_KEY, id);
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Blocked storage only means signing in again after a reload.
  }
}

function loadPeople(): Person[] {
  const saved = load<Person[] | null>(STORE_KEY, null);
  // Keep saved access only if it still describes the same sample people.
  if (
    Array.isArray(saved) &&
    saved.length >= PEOPLE.length &&
    PEOPLE.every((p, i) => saved[i]?.id === p.id) &&
    saved.every((p) => p?.id && p.tabs)
  )
    return saved;
  return structuredClone(PEOPLE);
}

/** `POST /auth/sign-in` (backend 1.1; mock password auth behind the provider port today). */
interface SignInReply {
  token: string;
  token_type: string;
  expires_at?: string;
  refresh_token?: string;
  refresh_expires_at?: string;
  session_id?: string;
  /** `null` when the identity has no account yet. For staff, `person_id` is the portal person id. */
  user: { id: string; kind: string; display_name: string; person_id?: string } | null;
}

/** The server's no to this sign-in. No answer at all, or a server that is down or busy, is not a no. */
const refused = (e: unknown): e is ApiError => e instanceof ApiError && [400, 401, 403, 501].includes(e.status);
/** The server no longer shows the portal as that person: their account is gone, or the caller may not look any more. */
const viewRefused = (e: unknown) => e instanceof ApiError && (e.status === 403 || e.status === 404);
/** What the shell says when that happens. */
const viewGone = (name = 'that person') =>
  `You are back in your own view. The portal can't be shown as ${name} any more; their account may have been deleted.`;

/** A row of `GET /staff/users?include=access`: the list row plus the person's access tree. */
interface StaffUserRow {
  person_id: string;
  name: string;
  role: string;
  role_key: string | null;
  super_admin: boolean;
  scope: Scope;
  disabled_at: string | null;
  person?: Person;
}
/** The row as the portal's person. */
const fromRow = (u: StaffUserRow): Person => ({
  ...(u.person ?? {
    id: u.person_id,
    name: u.name,
    role: u.role,
    roleKey: u.role_key ?? undefined,
    superAdmin: u.super_admin,
    scope: u.scope,
    tabs: {},
  }),
  ...(u.disabled_at ? { disabled: true } : {}),
});

/**
 * B26: when someone sees a change made to their access. The portal reads their access again every 5 minutes
 * ({@link AccessService.REFRESH_MS}) and when they come back to its browser tab (ACCESS_MODEL A2); local mode applies a
 * change at once, which is sooner still. "They see the change " + this.
 */
export const ACCESS_CHANGE_SHOWS = 'within 5 minutes, or as soon as they come back to the portal';

/**
 * Who is signed in and what they may see.
 *
 * - **API mode** (a backend is configured): sign-in is `POST /auth/sign-in`, sign-out `POST /auth/sign-out`, the person and
 *   their sidebar come from `GET /staff/me`, view-as is `POST /staff/view-as/:id` plus the `X-View-As` header,
 *   and any 401 sends the person back to sign-in. Nothing is decided here; see the note at the top of this file.
 * - **Local mode** (no backend, or the `localMode` flag): the sample people above, chosen on the sign-in screen
 *   with no password, and access edits kept in this browser. This is the earlier demo, unchanged.
 */
@Injectable({ providedIn: 'root' })
export class AccessService {
  private readonly api = inject(ApiClient);
  private readonly injector = inject(Injector);
  readonly mode: 'api' | 'local' = this.api.enabled ? 'api' : 'local';
  private get isApi() {
    return this.mode === 'api';
  }

  private readonly people = signal<Person[]>(this.mode === 'local' ? loadPeople() : []);

  // API mode state.
  private session: StoredSession | null = this.mode === 'api' ? loadApiSession() : null;
  /** Coordinates refresh-token rotation with other tabs holding the same session. */
  private readonly sync = this.mode === 'api' ? inject(REFRESH_SYNC) : null;
  /** The last `GET /staff/me` (for the viewed-as person during view-as). */
  private readonly me = signal<StaffMe | null>(null);
  /** The signed-in person's own access, kept while they view the portal as someone else. */
  private readonly self = signal<Person | null>(null);
  /** The same as the server sent it: going back to one's own view needs no new answer. */
  private own: StaffMe | null = null;
  /** The person whose view was asked for and isn't there yet, for the button to say "Switching…". */
  readonly switchingTo = signal<string | null>(null);
  private switching: Promise<void> = Promise.resolve();
  /** Why the view of someone else ended by itself, for the shell to say; '' when it did not. */
  readonly viewEnded = signal('');
  private restoring: Promise<void> | null = null;
  /** Why the person was sent back to sign-in, for the sign-in screen to say. */
  readonly endedReason = signal<string | null>(null);
  /**
   * Set while the first check of a saved sign-in has no answer: asks the server again. No page opens until it has passed, so
   * the root says so and offers Try again (app.ts).
   */
  readonly unanswered = signal<(() => void) | null>(null);

  /** How often access is checked again with the server while someone is signed in (API mode). */
  static REFRESH_MS = 5 * 60_000;
  /** Coming back to the browser tab checks access again, but not more than once in this long. */
  static FOCUS_GAP_MS = 30_000;
  private refreshTimer: ReturnType<typeof setInterval> | null = null;
  private refreshing: Promise<boolean> | null = null;
  /** The search reads the staff list again when it is older than this. */
  static STAFF_OLD_MS = 60_000;
  /** When everyone was last read; 0 while the list is empty or holds its first page only. */
  private staffAt = 0;
  private readingStaff: Promise<void> | null = null;
  private lastRefresh = 0;
  private readonly onFocus = () => {
    if (Date.now() - this.lastRefresh >= AccessService.FOCUS_GAP_MS) void this.refresh();
  };

  constructor() {
    // A destroyed injector (tests, or an app torn down) must not leave the timer and focus listener running.
    inject(DestroyRef).onDestroy(() => this.stopRefresh());
    if (this.isApi) {
      this.api.token = () => this.session?.token ?? null;
      this.api.viewAs = () => this.session?.viewAs ?? null;
      this.api.onUnauthorized = (err) => this.sessionEnded(err);
      this.api.refreshSession = () => this.renewSession();
      // Renew a minute early, so a call is not sent with a token that expires on the way.
      this.api.tokenExpiring = () => !!this.session?.refreshToken && isExpired(this.session, Date.now(), 60_000);
      // Another tab with this session rotated the refresh token: move to the new tokens now, so this tab never
      // presents the spent one.
      const off = this.sync?.onRotated((m) => {
        const s = this.session;
        if (s && s.sessionId === m.sid && s.refreshToken === m.from) this.adopt(s, m);
      });
      inject(DestroyRef).onDestroy(() => {
        off?.();
        this.sync?.close();
      });
    } else {
      // Access edits are kept in this browser only in local mode.
      effect(() => save(STORE_KEY, this.people()));
    }
    effect(() => {
      const filter = this.scopeFilter();
      // M12: while the header shows a link's barangay, the person's own choice stays saved.
      if (this.linkScope?.name === filter) {
        save(SCOPE_KEY, this.linkScope.saved);
        return;
      }
      this.linkScope = null;
      save(SCOPE_KEY, filter);
    });
  }

  /** Adds a person with no access yet, and returns their id. API mode: in this page only; the server is not changed yet. */
  invite(): string {
    // A name not already taken, even after someone was removed.
    let n = this.people().length - (this.isApi ? 0 : PEOPLE.length) + 1;
    while (this.people().some((p) => p.name === 'New admin ' + n)) n++;
    const id = 'invited-' + Date.now().toString(36) + n;
    this.people.update((list) => [...list, { id, name: 'New admin ' + n, role: 'Custom', superAdmin: false, scope: 'lgu', tabs: {} }]);
    return id;
  }

  remove(id: string) {
    if (this.isApi) {
      if (id === this.self()?.id) return;
      this.people.update((list) => list.filter((p) => p.id !== id));
      return;
    }
    if (PEOPLE.some((p) => p.id === id)) return; // the sample people stay
    if (this.currentId() === id) this.currentId.set(this.signedInId() ?? 'sa');
    this.people.update((list) => list.filter((p) => p.id !== id));
    this.dropMissing();
  }

  /** Puts every sample person back to their starting access. API mode: reloads the roster from the server. */
  reset() {
    if (this.isApi) {
      void this.loadRoster();
      return;
    }
    this.people.set(structuredClone(PEOPLE));
    this.dropMissing();
  }

  /** Someone whose account no longer exists is signed out; they never fall through to another person's access. */
  private dropMissing() {
    const exists = (id: string | null) => !!id && this.people().some((p) => p.id === id);
    if (this.signedInId() && !exists(this.signedInId())) this.signOut();
    else if (!exists(this.currentId())) this.currentId.set(this.signedInId() ?? 'sa');
  }

  /** Who signed in (local mode). `null` shows the sign-in screen. Kept for the browser tab's session. */
  private readonly signedInId = signal<string | null>(this.mode === 'local' ? loadSession() : null);
  private readonly currentId = signal(this.signedInId() ?? 'sa');
  /**
   * The barangay filter at the top: 'ALL' or one barangay. Kept in this browser, so a reload keeps it; signing in,
   * signing out and viewing as someone else start again from 'ALL'. The shell drops a barangay the person can't see.
   */
  readonly scopeFilter = signal<string>(load<string>(SCOPE_KEY, 'ALL'));
  /** The barangay a link set in the header (see {@link scopeFromLink}), with the choice saved before it. */
  private linkScope: { name: string; saved: string } | null = null;
  /**
   * Edge matrix M12 (24 Dec 2026): a barangay that arrives in a link (`?barangay=`) filters the page it opens through
   * the header selection (D-5), but is not saved as the person's own choice: a reload of another page, or a new visit,
   * keeps the barangay they chose themselves. Returns how to put the header back when that page closes; it does so only
   * while the header still shows the link's barangay.
   */
  scopeFromLink(name: string): () => void {
    const mine = { name, saved: this.linkScope?.saved ?? this.scopeFilter() };
    this.linkScope = mine;
    this.scopeFilter.set(name);
    return () => {
      if (this.linkScope !== mine) return;
      this.linkScope = null;
      if (this.scopeFilter() === name) this.scopeFilter.set(mine.saved);
    };
  }

  /** Everyone the portal knows: the sample people (local), or the server's staff accounts when the person may list them (API). */
  readonly all = computed(() => this.people());
  /** The person whose access applies. An id that matches nobody gets no access at all, never the Super Admin's. */
  readonly current = computed(() => {
    if (this.isApi) {
      const me = this.me();
      return me ? personFromServer(me) : NOBODY;
    }
    return this.people().find((p) => p.id === this.currentId()) ?? NOBODY;
  });
  /** The tabs the sidebar lists: the server's sidebar (API), or the person's granted tabs (local). */
  readonly tabs = computed(() => {
    if (this.isApi) return tabsFromSidebar(this.me()?.sidebar ?? []);
    return TABS.filter((tab) => canOpenTab(this.current(), tab.key));
  });

  readonly signedIn = computed(() => (this.isApi ? this.self() : (this.people().find((p) => p.id === this.signedInId()) ?? null)));
  /**
   * Flow 4 (17 Dec 2026): the page the Super Admin was on when they started viewing the portal as someone, so "Back to
   * my own view" returns there (Admin users with that person open) instead of the Dashboard.
   */
  private readonly viewAsReturn = signal<string>(load('view-as-return', ''));
  rememberViewAsReturn(url: string) {
    this.viewAsReturn.set(url);
    save('view-as-return', url);
  }
  /** The page to go back to, once: it is forgotten as it is read. */
  takeViewAsReturn(): string {
    const url = this.viewAsReturn();
    this.viewAsReturn.set('');
    save('view-as-return', '');
    return url;
  }
  /** True while the Super Admin is looking at the portal as someone else. */
  readonly viewingAs = computed(() =>
    this.isApi ? !!this.me()?.viewing_as : !!this.signedInId() && this.signedInId() !== this.currentId(),
  );

  /** Who is acting, for histories and the audit log: the person signed in, even while they view the portal as someone else. */
  actor() {
    const me = this.signedIn();
    return me && this.viewingAs() ? me.name + ' (viewing as ' + this.current().name + ')' : this.current().name;
  }

  /** Local mode: sign in as a sample person (no password). Does nothing in API mode; use {@link signInWithPassword}. */
  signIn(id: string) {
    if (this.isApi) return;
    if (!this.people().some((p) => p.id === id)) return;
    this.signedInId.set(id);
    this.currentId.set(id);
    this.scopeFilter.set('ALL');
    saveSession(id);
  }

  /**
   * API mode: signs a staff member in with their email (or mobile) and password, then loads `GET /staff/me`.
   * Throws an {@link ApiError}: `INVALID_CREDENTIALS`, `RATE_LIMITED`, `NETWORK`, or `STAFF_ONLY` for a resident account.
   */
  async signInWithPassword(identifier: string, password: string): Promise<void> {
    if (!this.isApi) throw new ApiError(0, 'NO_API', 'This is not available in the sample version.');
    const reply = await this.api.post<SignInReply>(
      '/auth/sign-in',
      { method: 'password', identifier: identifier.trim(), password },
      { anonymous: true },
    );
    if (reply.user?.kind !== 'staff') throw new ApiError(403, 'STAFF_ONLY', 'This route is for LGU staff');
    this.setSession({
      token: reply.token,
      expiresAt: reply.expires_at ?? null,
      viewAs: null,
      refreshToken: reply.refresh_token ?? null,
      refreshExpiresAt: reply.refresh_expires_at ?? null,
      sessionId: reply.session_id ?? newSessionId(),
    });
    try {
      await this.loadSelf();
    } catch (e) {
      // A one-time password (26 Dec 2026): this sign-in is good for one thing, choosing their own (`pages/sign-in.ts`).
      if (!(e instanceof ApiError && e.code === 'PASSWORD_CHANGE_REQUIRED')) this.clear();
      throw e;
    }
    this.endedReason.set(null);
    this.scopeFilter.set('ALL');
    this.startRefresh();
  }

  /** API mode: resolves once a saved session has been checked against the server (immediately in local mode). */
  ready(): Promise<void> {
    if (!this.isApi) return Promise.resolve();
    this.restoring ??= this.restore();
    return this.restoring;
  }

  /**
   * Only the server's refusal ends a saved sign-in. Without an answer (a weak signal, the server restarting; 25 Dec 2026) it is
   * kept and the check waits for Try again ({@link unanswered}): one dropped request used to ask for the password again.
   */
  private async restore() {
    const viewAs = this.session?.viewAs ?? null;
    while (this.session) {
      try {
        this.setSession({ ...this.session, viewAs: null });
        await this.loadSelf(AbortSignal.timeout(LIST_TIMEOUT_MS));
        if (viewAs && viewAs !== this.self()?.id) await this.viewAgain(viewAs);
        this.startRefresh();
        return;
      } catch (e) {
        // A 401 has already cleared the session.
        if (!this.session) return;
        if (refused(e)) {
          this.clear();
          this.endedReason.set(e.code);
          return;
        }
        this.forget();
        this.setSession({ ...this.session, viewAs });
        await new Promise<void>((again) => this.unanswered.set(again));
        this.unanswered.set(null);
      }
    }
  }

  /**
   * The view a reload interrupted; one's own when that person is gone or may not be viewed any more. It has a time limit of
   * its own, as the check before it had, so the loading screen always ends in a page or in Try again (25 Dec 2026). It is
   * the same look going on, so it isn't started, and logged, again (26 Dec 2026).
   */
  private async viewAgain(id: string) {
    try {
      await this.show(id, AbortSignal.timeout(LIST_TIMEOUT_MS));
    } catch (e) {
      if (!this.session || !viewRefused(e)) throw e;
      this.setSession({ ...this.session, viewAs: null });
      this.viewEnded.set(viewGone());
    }
  }

  /** Loads the signed-in person's own access, and the admin users when they may see them. */
  private async loadSelf(signal?: AbortSignal) {
    const me = await this.api.get<StaffMe>('/staff/me', { signal });
    this.own = me;
    this.me.set(me);
    const self = personFromServer(me);
    this.self.set(self);
    saveLastPerson(self.id);
    await this.loadRoster(signal);
  }

  /**
   * The search is being used: everyone, also past the first 100, as of a minute ago at most (B12, 26 Dec 2026). An account
   * made since signing in was never found. What is here already is shown until then, and stays when no answer comes.
   */
  freshStaff() {
    if (!this.isApi || this.readingStaff || Date.now() - this.staffAt < AccessService.STAFF_OLD_MS) return;
    if (!canOpenSub(this.current(), 'access', 'admin-users')) return;
    this.readingStaff = this.loadRoster(undefined, true).finally(() => (this.readingStaff = null));
  }

  /**
   * The staff accounts, for the search at the top. Needs View on Access control › Admin users; anyone else sees only themself.
   * Signing in reads the first page and no more, so the first screen doesn't wait for a long list.
   */
  private async loadRoster(signal?: AbortSignal, everyone = false) {
    const self = this.self();
    if (!self) return;
    if (!canOpenSub(self, 'access', 'admin-users')) {
      this.people.set([self]);
      return;
    }
    try {
      const rows: StaffUserRow[] = [];
      let cursor: string | null = null;
      do {
        // One call with every person's access tree (backend 1.1, batched on the server).
        const page: { items: StaffUserRow[]; next_cursor?: string | null } = await this.api.get('/staff/users', {
          query: { include: 'access', limit: everyone ? 500 : 100, cursor },
          signal,
        });
        rows.push(...page.items);
        cursor = page.next_cursor ?? null;
      } while (everyone && cursor && rows.length < 10_000);
      // Signed out, or someone else signed in, while the answer was on its way.
      if (this.self()?.id !== self.id) return;
      this.people.set(rows.map((u) => (u.person_id === self.id ? self : fromRow(u))));
      this.staffAt = cursor ? 0 : Date.now();
    } catch {
      if (!this.people().length) this.people.set([self]);
      // Asked again soon, but not at every letter typed.
      if (everyone) this.staffAt = Date.now() - AccessService.STAFF_OLD_MS + 10_000;
    }
  }

  signOut() {
    if (this.isApi) {
      // Revokes this session on the server (`POST /auth/sign-out`); the request carries the token read before it
      // is dropped here. The person is signed out on this screen at once, whether or not the call gets through.
      if (this.session) void this.api.post('/auth/sign-out', {}).catch(() => {});
      this.clear();
      // A first check still waiting for an answer is over.
      this.unanswered()?.();
      saveLastPerson(null);
      this.endedReason.set(null);
      this.scopeFilter.set('ALL');
      return;
    }
    this.signedInId.set(null);
    this.currentId.set('sa');
    this.scopeFilter.set('ALL');
    saveSession(null);
  }

  /**
   * Only the Super Admin may look at the portal as another person. API mode asks the server
   * (`POST /staff/view-as/:id`, logged) and sends `X-View-As` from then on; choosing yourself ends it.
   *
   * 26 Dec 2026: the view changes as a whole or not at all. `X-View-As` used to change before the new access was read, so
   * when that answer was lost the page showed one person while everything read and saved went out as the other.
   */
  viewAs(id: string): Promise<void> {
    if (!this.signedIn()?.superAdmin) return Promise.resolve();
    if (!this.isApi) {
      this.currentId.set(id);
      this.scopeFilter.set('ALL');
      return Promise.resolve();
    }
    this.viewEnded.set('');
    // Pressed twice, or for a second person meanwhile: one look at a time, asked and logged once.
    if (this.switchingTo()) return this.switching;
    if (this.session!.viewAs) this.ownView();
    if (id === this.self()!.id) return Promise.resolve();
    this.switchingTo.set(id);
    this.switching = this.startView(id).finally(() => this.switchingTo.set(null));
    return this.switching;
  }

  private async startView(id: string) {
    await this.api.post('/staff/view-as/' + encodeURIComponent(id));
    await this.show(id);
  }

  /** The portal as that person sees it. Nothing changes here before their access has arrived. */
  private async show(id: string, signal?: AbortSignal) {
    const me = await this.api.get<StaffMe>('/staff/me', { headers: { 'x-view-as': id }, signal });
    // Signed out while the answer was on its way.
    if (!this.session) return;
    this.setSession({ ...this.session, viewAs: id });
    this.me.set(me);
    this.scopeFilter.set('ALL');
  }

  /** Back to one's own view, at once and also without a connection: it is still here, and is read again behind the page. */
  private ownView() {
    this.setSession({ ...this.session!, viewAs: null });
    this.me.set(this.own);
    this.scopeFilter.set('ALL');
    void this.refresh();
  }

  /**
   * Gives a person a role: its title, its access, and its level of access. A barangay role keeps the barangays
   * the person already had, and otherwise starts with none chosen. It replaces what they had before.
   */
  applyRole(id: string, role: { key: string; title: string; scope: 'lgu' | 'barangay'; grant: Record<string, TabGrant> }) {
    this.update(id, (p) => ({
      ...p,
      role: role.title,
      roleKey: role.key,
      tabs: structuredClone(role.grant),
      scope: role.scope === 'lgu' ? 'lgu' : p.scope === 'lgu' ? [] : p.scope,
    }));
  }

  person(id: string) {
    return this.people().find((p) => p.id === id);
  }

  /** Local mode: changes a sample person's access. API mode: changes this page's copy only (server writes come in a later phase). */
  update(id: string, change: (p: Person) => Person) {
    this.people.update((list) => list.map((p) => (p.id === id ? change(structuredClone(p)) : p)));
  }

  /** Barangays the current view is limited to, combining the person's scope (the server's, in API mode) and the filter. */
  barangaysFor(tab?: Tab): string[] | null {
    const fromServer = this.isApi && tab ? sidebarBarangays(this.me()?.sidebar ?? [], tab.key) : undefined;
    const scope = fromServer !== undefined ? fromServer : visibleBarangays(this.current(), tab);
    const filter = this.scopeFilter();
    if (tab?.lguOnly) return null;
    if (filter !== 'ALL') return scope && !scope.includes(filter) ? [] : [filter];
    return scope;
  }

  /**
   * `POST /auth/refresh` with the single-use refresh token: a new access token and a new refresh token, same
   * session. Only {@link ApiClient.refreshOnce} calls this, so concurrent expiries share one refresh (a refresh
   * token sent twice closes the session on the server: REFRESH_REUSED). False when it cannot renew; the caller
   * then ends the session. It fails when the server gave no answer: the session goes on here, and the next call asks
   * again. That renews it only when this request never arrived. When just the answer was lost, the server sees a spent
   * token and closes the session, so the person signs in again.
   */
  private async renewSession(): Promise<boolean> {
    const s = this.session;
    if (!s?.refreshToken) return false;
    const from = s.refreshToken;
    const call = async (): Promise<Rotation | null> => {
      try {
        const r = await this.api.post<SignInReply>('/auth/refresh', { refresh_token: from }, { anonymous: true });
        return {
          from,
          token: r.token,
          expiresAt: r.expires_at ?? null,
          refreshToken: r.refresh_token ?? null,
          refreshExpiresAt: r.refresh_expires_at ?? s.refreshExpiresAt ?? null,
        };
      } catch (e) {
        if (refused(e)) return null;
        throw e;
      }
    };
    // Across tabs: only one tab spends this refresh token; the others take its result.
    const r = this.sync && s.sessionId ? await this.sync.rotate(s.sessionId, from, call) : await call();
    if (!r) return false;
    const now = this.session;
    // Signed out (or signed in again) while the refresh was out: keep nothing from it.
    if (!now) return false;
    if (now.refreshToken === r.refreshToken && now.token === r.token) return true; // already taken from another tab's message
    if (now.refreshToken !== from) return false;
    this.adopt(now, r);
    return true;
  }

  private adopt(now: StoredSession, r: Rotation) {
    this.setSession({
      ...now,
      token: r.token,
      expiresAt: r.expiresAt,
      refreshToken: r.refreshToken,
      refreshExpiresAt: r.refreshExpiresAt ?? now.refreshExpiresAt ?? null,
    });
  }

  private setSession(s: StoredSession) {
    this.session = s;
    saveApiSession(s);
  }

  /**
   * API mode: asks the server for the current access again (`GET /staff/me`, with the view-as person when viewing as),
   * so a change made by the Super Admin applies without reloading the page. If the page open is no longer allowed,
   * the person is moved to the no-access page. A 401 ends the session as on any call; other failures keep the
   * access already shown and are tried again later. Resolves true when the server has answered.
   */
  refresh(): Promise<boolean> {
    if (!this.isApi) return Promise.resolve(true);
    if (!this.session || !this.self()) return Promise.resolve(false);
    this.refreshing ??= this.doRefresh().finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  private async doRefresh(): Promise<boolean> {
    this.lastRefresh = Date.now();
    const asked = this.session?.viewAs ?? null;
    let me: StaffMe;
    try {
      me = await this.api.get<StaffMe>('/staff/me');
    } catch (e) {
      // The person in view was deleted: every page would refuse from now on, without a word why (26 Dec 2026).
      if (asked && this.session?.viewAs === asked && viewRefused(e)) {
        const name = this.me()?.viewing_as?.name;
        this.ownView();
        this.viewEnded.set(viewGone(name));
        return true;
      }
      return false;
    }
    // Signed out, or switched who they view as, while the request was out: this reply is stale.
    if (!this.self() || (this.session?.viewAs ?? null) !== asked) return false;
    if (JSON.stringify(me) === JSON.stringify(this.me())) return true;
    this.me.set(me);
    if (!me.viewing_as) {
      this.own = me;
      const before = this.self();
      this.self.set(personFromServer(me));
      if (JSON.stringify(before) !== JSON.stringify(this.self())) await this.loadRoster();
    }
    this.leaveIfClosed();
    return true;
  }

  /** After access changed: the page open must still be one the person may open. No access then says that it was changed. */
  private leaveIfClosed() {
    let router: Router;
    try {
      router = this.injector.get(Router);
    } catch {
      return;
    }
    const [tab, sub] = router.url.split(/[?#]/)[0].split('/').filter(Boolean);
    const known = tab ? tabByKey(tab) : undefined;
    if (!known) return;
    const isSub = !!sub && known.subs.some((s) => s.slug === sub);
    const open = isSub ? canOpenSub(this.current(), tab, sub) : canOpenTab(this.current(), tab);
    if (!open)
      void router.navigate(['/no-access'], {
        // In place of the page that is closed now: Back leads to the one before it, not here again.
        replaceUrl: true,
        state: refusalState({ tab, sub: isSub ? sub : undefined, url: router.url, changed: true }),
      });
  }

  private startRefresh() {
    this.stopRefresh();
    this.lastRefresh = Date.now();
    this.refreshTimer = setInterval(() => void this.refresh(), AccessService.REFRESH_MS);
    if (typeof window !== 'undefined') window.addEventListener('focus', this.onFocus);
  }

  private stopRefresh() {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = null;
    if (typeof window !== 'undefined') window.removeEventListener('focus', this.onFocus);
  }

  private clear() {
    this.stopRefresh();
    this.session = null;
    saveApiSession(null);
    this.forget();
  }
  /** What the server said this person may see. */
  private forget() {
    this.me.set(null);
    this.self.set(null);
    this.own = null;
    this.viewEnded.set('');
    this.people.set([]);
    this.staffAt = 0;
  }

  /** A 401 on a signed-in call: drop the session and go back to sign-in, saying why. */
  private sessionEnded(err: ApiError) {
    const wasSignedIn = !!this.self();
    this.clear();
    this.endedReason.set(err.code);
    if (!wasSignedIn) return;
    try {
      // N31: the page they were on opens again after they sign in.
      const router = this.injector.get(Router);
      void router.navigate(['/sign-in'], { state: { next: router.url } });
    } catch {
      // No router (unit tests): the guards send the person to sign-in on the next navigation.
    }
  }
}
