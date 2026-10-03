import { Injectable, computed, effect, signal } from '@angular/core';
import { TABS, TAB_ITEMS, Tab, tabByKey } from './nav';

/**
 * A person's access, in the owner's four layers:
 * scope (whole LGU or chosen barangays) → tabs → sub functions and items → actions.
 * Access is granted per tab only; a cluster is a heading, never a grant.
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
  if (p.superAdmin) return true;
  return p.tabs[tabKey]?.subs.includes(slug) ?? false;
}

export function can(p: Person, tabKey: string, item: string, action: string): boolean {
  if (p.superAdmin) return true;
  return p.tabs[tabKey]?.items[item]?.includes(action) ?? false;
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

/** Sample admin users. Names are roles, not real people. */
export const PEOPLE: Person[] = [
  { id: 'sa', name: 'Super Admin', role: 'Super Admin', superAdmin: true, scope: 'lgu', tabs: {} },
  {
    id: 'mswdo2', name: 'MSWDO Staff 2', role: 'MSWDO staff', roleKey: 'mswdo-staff', superAdmin: false, scope: ['Tawad', 'Bacolod'],
    tabs: {
      tulong: grant('tulong', ['Applications', 'Windows & eligibility'], each(['Medical AICS', 'Burial AICS'], ['View', 'Process', 'Approve'])),
      dokyu: grant('dokyu', ['Request queue'], each(['Indigency'], ['View'])),
      residents: grant('residents', ['Resident registry', 'Households'], each(['Resident registry', 'Households'], ['View'])),
      dashboard: grant('dashboard', ['My work queue'], each(['My work queue'], ['View'])),
    },
  },
  {
    id: 'tawad1', name: 'Brgy. Tawad Staff 1', role: 'Barangay Secretary', roleKey: 'barangay-secretary', superAdmin: false, scope: ['Tawad'],
    tabs: {
      residents: grant('residents', ['Resident registry', 'Verification queue', 'Households'], each(['Resident registry', 'Verification queue', 'Households'], ['View', 'Verify'])),
      dokyu: grant('dokyu', ['Request queue', 'Release & pickup'], each(TAB_ITEMS['dokyu'][0].items, ['View', 'Process', 'Release'])),
      sakuna: grant('sakuna', ['Incident reports'], each(['Incident reports'], ['View', 'Respond'])),
      dashboard: grant('dashboard', ['My work queue'], each(['My work queue'], ['View'])),
    },
  },
  {
    id: 'editor1', name: 'Content Editor 1', role: 'Content editor', roleKey: 'information-staff', superAdmin: false, scope: 'lgu',
    tabs: { balita: all(t('balita')), 'app-content': all(t('app-content')) },
  },
  {
    id: 'viewer', name: 'Auditor', role: 'View-only auditor', roleKey: 'auditor', superAdmin: false, scope: 'lgu',
    tabs: Object.fromEntries(TABS.filter((x) => x.key !== 'access').map((x) => [x.key, all(x, ['View'])])),
  },
];

const STORE_KEY = 'milagros-admin.people.v1';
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
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as Person[] | null;
    // Keep saved access only if it still describes the same sample people.
    if (Array.isArray(saved) && saved.length >= PEOPLE.length && PEOPLE.every((p, i) => saved[i]?.id === p.id) && saved.every((p) => p?.id && p.tabs)) return saved;
  } catch {
    // Unreadable or blocked storage falls back to the samples.
  }
  return structuredClone(PEOPLE);
}

@Injectable({ providedIn: 'root' })
export class AccessService {
  private readonly people = signal<Person[]>(loadPeople());

  constructor() {
    // Access edits are kept in this browser only, until there is a backend.
    effect(() => {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(this.people()));
      } catch {
        // Private windows may refuse storage; the session copy still works.
      }
    });
  }

  /** Adds a person with no access yet, and returns their id. */
  invite(): string {
    // A name not already taken, even after someone was removed.
    let n = this.people().length - PEOPLE.length + 1;
    while (this.people().some((p) => p.name === 'New admin ' + n)) n++;
    const id = 'invited-' + Date.now().toString(36) + n;
    this.people.update((list) => [...list, { id, name: 'New admin ' + n, role: 'Custom', superAdmin: false, scope: 'lgu', tabs: {} }]);
    return id;
  }

  remove(id: string) {
    if (PEOPLE.some((p) => p.id === id)) return; // the sample people stay
    if (this.currentId() === id) this.currentId.set(this.signedInId() ?? 'sa');
    this.people.update((list) => list.filter((p) => p.id !== id));
    this.dropMissing();
  }

  /** Puts every sample person back to their starting access. */
  reset() {
    this.people.set(structuredClone(PEOPLE));
    this.dropMissing();
  }

  /** Someone whose account no longer exists is signed out; they never fall through to another person's access. */
  private dropMissing() {
    const exists = (id: string | null) => !!id && this.people().some((p) => p.id === id);
    if (this.signedInId() && !exists(this.signedInId())) this.signOut();
    else if (!exists(this.currentId())) this.currentId.set(this.signedInId() ?? 'sa');
  }

  /** Who signed in. `null` shows the sign-in screen. Kept for the browser tab's session. */
  private readonly signedInId = signal<string | null>(loadSession());
  private readonly currentId = signal(this.signedInId() ?? 'sa');
  /** The Super Admin's own dashboard filter: 'ALL' or one barangay. */
  readonly scopeFilter = signal<string>('ALL');

  readonly all = this.people.asReadonly();
  /** The person whose access applies. An id that matches nobody gets no access at all, never the Super Admin's. */
  readonly current = computed(() => this.people().find((p) => p.id === this.currentId()) ?? NOBODY);
  readonly tabs = computed(() => TABS.filter((tab) => canOpenTab(this.current(), tab.key)));

  readonly signedIn = computed(() => this.people().find((p) => p.id === this.signedInId()) ?? null);
  /** True while the Super Admin is looking at the portal as someone else. */
  readonly viewingAs = computed(() => !!this.signedInId() && this.signedInId() !== this.currentId());

  /** Who is acting, for histories and the audit log: the person signed in, even while they view the portal as someone else. */
  actor() {
    const me = this.signedIn();
    return me && this.viewingAs() ? me.name + ' (viewing as ' + this.current().name + ')' : this.current().name;
  }

  signIn(id: string) {
    if (!this.people().some((p) => p.id === id)) return;
    this.signedInId.set(id);
    this.currentId.set(id);
    this.scopeFilter.set('ALL');
    saveSession(id);
  }

  signOut() {
    this.signedInId.set(null);
    this.currentId.set('sa');
    this.scopeFilter.set('ALL');
    saveSession(null);
  }

  /** Only the Super Admin may look at the portal as another person. */
  viewAs(id: string) {
    if (!this.signedIn()?.superAdmin) return;
    this.currentId.set(id);
    this.scopeFilter.set('ALL');
  }

  /**
   * Gives a person a role: its title, its access, and its level of access. A barangay role keeps the barangays
   * the person already had, and otherwise starts with none chosen. It replaces what they had before.
   */
  applyRole(id: string, role: { key: string; title: string; scope: 'lgu' | 'barangay'; grant: Record<string, TabGrant> }) {
    this.update(id, (p) => ({ ...p, role: role.title, roleKey: role.key, tabs: structuredClone(role.grant), scope: role.scope === 'lgu' ? 'lgu' : p.scope === 'lgu' ? [] : p.scope }));
  }

  person(id: string) {
    return this.people().find((p) => p.id === id);
  }

  update(id: string, change: (p: Person) => Person) {
    this.people.update((list) => list.map((p) => (p.id === id ? change(structuredClone(p)) : p)));
  }

  /** Barangays the current view is limited to, combining the person's scope and the filter. */
  barangaysFor(tab?: Tab): string[] | null {
    const scope = visibleBarangays(this.current(), tab);
    const filter = this.scopeFilter();
    if (tab?.lguOnly) return null;
    if (filter !== 'ALL') return scope && !scope.includes(filter) ? [] : [filter];
    return scope;
  }
}
