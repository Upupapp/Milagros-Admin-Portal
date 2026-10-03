import { Injectable, inject, signal } from '@angular/core';
import { TAB_ITEMS } from './nav';
import { PageStore } from './page-store';
import { pageFor } from './pages';
import { ServiceDefinition } from './service-def';

const KEY = 'milagros-admin.services.v1';
const HOME = { dokyu: 'services-catalogue', tulong: 'programs' } as const;

/**
 * Services added in the portal. Publishing one puts it in the catalogue, makes it an item
 * that access can be granted on, and makes it searchable. Kept in the browser until there is a backend.
 */
@Injectable({ providedIn: 'root' })
export class ServiceStore {
  private readonly pages = inject(PageStore);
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
    this.persist();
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
    const status = def.status === 'Published' ? 'Open' : 'Draft';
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
    return Array.isArray(v) ? v.filter((s) => s?.key && s?.formSpec?.steps) : [];
  } catch {
    return [];
  }
}
