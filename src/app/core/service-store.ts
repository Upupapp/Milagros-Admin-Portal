import { Injectable, inject, signal } from '@angular/core';
import { TAB_ITEMS } from './nav';
import { PageStore } from './page-store';
import { load as read, save } from './persist';
import { pageFor } from './pages';
import { AccessService } from './access';
import { RequestStore } from './request-store';
import { STATUS_IN_CATALOGUE, ServiceDefinition, blankService, toKey } from './service-def';

const KEY = 'services.v1';
const HOME = { dokyu: 'services-catalogue', tulong: 'programs' } as const;

/**
 * Services added in the portal. Publishing one puts it in the catalogue, makes it an item
 * that access can be granted on, and makes it searchable. Kept in the browser until there is a backend.
 */
@Injectable({ providedIn: 'root' })
export class ServiceStore {
  private readonly pages = inject(PageStore);
  private readonly access = inject(AccessService);
  private readonly requests = inject(RequestStore);
  readonly all = signal<ServiceDefinition[]>(load());

  constructor() {
    for (const s of this.all()) this.apply(s);
  }

  byKey(key: string) {
    return this.all().find((s) => s.key === key);
  }
  byName(kind: string, name: string) {
    return this.all().find((s) => s.kind === kind && s.name === name);
  }

  /** A key no other service has. Two names can shorten to the same key; the second gets a number. */
  uniqueKey(kind: string, name: string) {
    const base = kind + '_' + toKey(name);
    let key = base;
    for (let n = 2; this.byKey(key); n++) key = base + '_' + n;
    return key;
  }

  /** A name no other item of the tab has. */
  uniqueName(kind: string, name: string) {
    const taken = (n: string) =>
      TAB_ITEMS[kind].some((g) => g.items.some((i) => i.toLowerCase() === n.toLowerCase())) ||
      this.all().some((s) => s.kind === kind && s.name.toLowerCase() === n.toLowerCase());
    let out = name;
    for (let n = 2; taken(out); n++) out = name + ' ' + n;
    return out;
  }

  /**
   * Saves a definition. `grant` is passed only when it is published from the builder: staff access is then
   * made to match the staff step exactly, given to those ticked and taken back from those unticked.
   * Pausing, resuming or archiving never touches anyone's access.
   */
  save(def: ServiceDefinition, opts: { grant?: boolean; author?: string } = {}) {
    const before = this.byKey(def.key);
    if (before && before.name !== def.name) this.rename(before, def.name);
    const next = opts.grant && def.status === 'Published' ? { ...def, granted: this.grant(def, before?.granted ?? []) } : def;
    this.all.update((list) => [next, ...list.filter((s) => s.key !== def.key)]);
    this.apply(next);
    // Whoever adds a service can open and manage what they added.
    if (opts.author && !this.access.person(opts.author)?.superAdmin) this.give(opts.author, next, ['View', 'Process', 'Approve']);
    this.persist();
  }

  private give(personId: string, def: ServiceDefinition, actions: string[]) {
    this.access.update(personId, (p) => {
      const tab = (p.tabs[def.kind] ??= { subs: [], items: {} });
      tab.items[def.name] = Array.from(new Set([...(tab.items[def.name] ?? []), ...actions]));
      const queue = def.kind === 'dokyu' ? 'request-queue' : 'applications';
      for (const slug of [queue, HOME[def.kind]]) if (!tab.subs.includes(slug)) tab.subs.push(slug);
      return p;
    });
  }

  /** Makes staff access match the staff step, and returns who holds it now. */
  private grant(def: ServiceDefinition, before: string[]): string[] {
    const now = def.staff.filter((g) => g.actions.length);
    for (const id of before) {
      if (now.some((g) => g.personId === id)) continue;
      this.access.update(id, (p) => {
        delete p.tabs[def.kind]?.items[def.name];
        return p;
      });
    }
    for (const g of now) {
      this.access.update(g.personId, (p) => {
        delete p.tabs[def.kind]?.items[def.name];
        return p;
      });
      this.give(g.personId, def, ['View', ...g.actions]);
    }
    return now.map((g) => g.personId);
  }

  /** A renamed service keeps its staff, its catalogue row and its requests. */
  private rename(before: ServiceDefinition, name: string) {
    for (const person of this.access.all()) {
      const held = person.tabs[before.kind]?.items[before.name];
      if (held)
        this.access.update(person.id, (p) => {
          p.tabs[before.kind].items[name] = held;
          delete p.tabs[before.kind].items[before.name];
          return p;
        });
    }
    for (const g of TAB_ITEMS[before.kind]) g.items = g.items.filter((i) => i !== before.name);
    const page = before.kind + '/' + HOME[before.kind];
    this.pages.setRows(
      page,
      this.pages.rows(page, pageFor(before.kind, HOME[before.kind])?.rows ?? []).filter((r) => r[0] !== before.name),
    );
    this.requests.renameItem(before.key, name);
  }

  setStatus(key: string, status: ServiceDefinition['status'], by: string) {
    const def = this.byKey(key);
    if (def) this.save({ ...def, status, history: [...def.history, { version: def.version, by, note: 'Status set to ' + status }] });
  }

  /** A copy to start a new service from. Nothing is saved until the builder saves it. */
  copyOf(key: string, by: string): ServiceDefinition | null {
    const def = this.byKey(key);
    return def
      ? {
          ...structuredClone(def),
          key: '',
          name: this.uniqueName(def.kind, def.name + ' (copy)'),
          status: 'Draft',
          version: 1,
          createdBy: by,
          history: [],
          staff: [],
          granted: [],
        }
      : null;
  }

  remove(key: string) {
    const def = this.byKey(key);
    if (!def) return;
    this.all.update((list) => list.filter((s) => s.key !== key));
    for (const g of TAB_ITEMS[def.kind]) g.items = g.items.filter((i) => i !== def.name);
    // Nobody keeps access to something that no longer exists; a later service of the same name starts clean.
    for (const person of this.access.all())
      if (person.tabs[def.kind]?.items[def.name])
        this.access.update(person.id, (p) => {
          delete p.tabs[def.kind].items[def.name];
          return p;
        });
    const page = def.kind + '/' + HOME[def.kind];
    this.pages.setRows(
      page,
      this.pages.rows(page, pageFor(def.kind, HOME[def.kind])?.rows ?? []).filter((r) => r[0] !== def.name),
    );
    this.persist();
  }

  /** Shows the service in its catalogue and among the items a grant can name. */
  private apply(def: ServiceDefinition) {
    const groups = TAB_ITEMS[def.kind];
    for (const g of groups) g.items = g.items.filter((i) => i !== def.name);
    // A draft is in the catalogue for whoever can see it, but is not yet something access can be given on.
    let group = def.status === 'Draft' ? undefined : groups.find((g) => g.group.toLowerCase() === def.group.toLowerCase());
    if (!group && def.status !== 'Draft') {
      group = { group: def.group, items: [] };
      groups.push(group);
    }
    group?.items.push(def.name);

    const page = def.kind + '/' + HOME[def.kind];
    const rows = this.pages.rows(page, pageFor(def.kind, HOME[def.kind])?.rows ?? []).filter((r) => r[0] !== def.name);
    const status = STATUS_IN_CATALOGUE[def.status];
    const row =
      def.kind === 'dokyu'
        ? [def.name, def.group, def.fee, def.days, status]
        : [def.name, def.group, def.description.slice(0, 70), 0, status, 0];
    this.pages.setRows(page, [row, ...rows]);
  }

  private persist() {
    save(KEY, this.all());
  }
}

function load(): ServiceDefinition[] {
  const v = read<ServiceDefinition[]>(KEY, []);
  // Older saved services lack the newer fields; fill them from a blank one.
  return Array.isArray(v)
    ? v.filter((s) => s?.key && s?.formSpec?.steps).map((s) => ({ ...blankService(s.kind, s.createdBy ?? '', s.group), ...s }))
    : [];
}
