import { Injectable, inject, signal } from '@angular/core';
import { TAB_ITEMS } from './nav';
import { PageStore } from './page-store';
import { pageFor } from './pages';
import { AccessService } from './access';
import { STATUS_IN_CATALOGUE, ServiceDefinition, blankService } from './service-def';

const KEY = 'milagros-admin.services.v1';
const HOME = { dokyu: 'services-catalogue', tulong: 'programs' } as const;

/**
 * Services added in the portal. Publishing one puts it in the catalogue, makes it an item
 * that access can be granted on, and makes it searchable. Kept in the browser until there is a backend.
 */
@Injectable({ providedIn: 'root' })
export class ServiceStore {
  private readonly pages = inject(PageStore);
  private readonly access = inject(AccessService);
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

  save(def: ServiceDefinition) {
    this.all.update((list) => [def, ...list.filter((s) => s.key !== def.key)]);
    this.apply(def);
    this.grant(def);
    this.persist();
  }

  /** Gives the chosen staff this service, so someone other than the Super Admin can work on it. */
  private grant(def: ServiceDefinition) {
    if (def.status !== 'Published') return;
    for (const g of def.staff) {
      if (!g.actions.length) continue;
      this.access.update(g.personId, (p) => {
        const tab = (p.tabs[def.kind] ??= { subs: [], items: {} });
        tab.items[def.name] = Array.from(new Set(['View', ...g.actions]));
        const queue = def.kind === 'dokyu' ? 'request-queue' : 'applications';
        for (const slug of [queue, HOME[def.kind]]) if (!tab.subs.includes(slug)) tab.subs.push(slug);
        return p;
      });
    }
  }

  setStatus(key: string, status: ServiceDefinition['status'], by: string) {
    const def = this.byKey(key);
    if (def) this.save({ ...def, status, history: [...def.history, { version: def.version, by, note: 'Status set to ' + status }] });
  }

  /** A copy to start a new service from. */
  copyOf(key: string, by: string): ServiceDefinition | null {
    const def = this.byKey(key);
    return def ? { ...structuredClone(def), key: '', name: def.name + ' (copy)', status: 'Draft', version: 1, createdBy: by, history: [], staff: [] } : null;
  }

  remove(key: string) {
    const def = this.byKey(key);
    if (!def) return;
    this.all.update((list) => list.filter((s) => s.key !== key));
    for (const g of TAB_ITEMS[def.kind]) g.items = g.items.filter((i) => i !== def.name);
    const page = def.kind + '/' + HOME[def.kind];
    this.pages.setRows(page, this.pages.rows(page, pageFor(def.kind, HOME[def.kind])?.rows ?? []).filter((r) => r[0] !== def.name));
    this.persist();
  }

  /** Shows the service in its catalogue and among the items a grant can name. */
  private apply(def: ServiceDefinition) {
    const groups = TAB_ITEMS[def.kind];
    for (const g of groups) g.items = g.items.filter((i) => i !== def.name);
    let group = groups.find((g) => g.group.toLowerCase() === def.group.toLowerCase());
    if (!group) { group = { group: def.group, items: [] }; groups.push(group); }
    group.items.push(def.name);

    const page = def.kind + '/' + HOME[def.kind];
    const rows = this.pages.rows(page, pageFor(def.kind, HOME[def.kind])?.rows ?? []).filter((r) => r[0] !== def.name);
    const status = STATUS_IN_CATALOGUE[def.status];
    const row = def.kind === 'dokyu' ? [def.name, def.group, def.fee, def.days, status] : [def.name, def.group, def.description.slice(0, 70), 0, status, 0];
    this.pages.setRows(page, [row, ...rows]);
  }

  private persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.all()));
    } catch {
      // Without storage the service lasts for this visit only.
    }
  }
}

function load(): ServiceDefinition[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    // Older saved services lack the newer fields; fill them from a blank one.
    return Array.isArray(v) ? v.filter((s) => s?.key && s?.formSpec?.steps).map((s) => ({ ...blankService(s.kind, s.createdBy ?? '', s.group), ...s })) : [];
  } catch {
    return [];
  }
}
