import { Injectable, inject } from '@angular/core';
import { AccessService, can, canOpenSub } from './access';
import { BARANGAYS } from './barangays';
import { TAB_ITEMS, tabByKey } from './nav';
import { PageStore } from './page-store';
import { pageFor } from './pages';
import { QUEUE_SLUG, RequestStore } from './request-store';
import { RECORD_SPECS, RecordStore } from './records';
import { ResidentStore } from './resident-store';
import { WorkflowStore, nextSteps } from './workflow';

type Row = (string | number)[];
export interface DataRow { cells: Row; idx: number }

/** The four pages whose rows are records that move through statuses. */
export const QUEUES = [
  { tab: 'residents', slug: 'verification-queue' },
  { tab: 'dokyu', slug: 'request-queue' },
  { tab: 'tulong', slug: 'applications' },
  { tab: 'sakuna', slug: 'incident-reports' },
];

/** A page's rows as the current person may see them: session edits, their barangays and items, live statuses. */
@Injectable({ providedIn: 'root' })
export class PageData {
  private readonly access = inject(AccessService);
  private readonly pages = inject(PageStore);
  private readonly flow = inject(WorkflowStore);
  private readonly requests = inject(RequestStore);
  private readonly residents = inject(ResidentStore);
  private readonly records = inject(RecordStore);

  /** Pages whose rows are computed, so they cannot be added to or edited. */
  isDerived(key: string) {
    return key === 'access/scopes' || key === 'access/audit-log';
  }

  rows(tabKey: string, slug: string): DataRow[] {
    const p = pageFor(tabKey, slug);
    const tab = tabByKey(tabKey);
    if (!p?.cols || !tab) return [];
    const key = tabKey + '/' + slug;
    const person = this.access.current();
    const col = (k: string) => p.cols!.findIndex((c) => c.key === k);
    const brgyCol = col('barangay');
    const itemCol = col('item');
    const statusCol = col('status');
    const idCol = p.queue ? col(p.queue.id) : -1;
    const allowed = this.access.barangaysFor(tab);
    const hasItems = !!TAB_ITEMS[tab.key];
    const spec = RECORD_SPECS[key];

    let source = this.pages.rows(key, p.rows ?? []);
    // Walk-in requests filed in the portal join the queue above the sample rows.
    if (key === 'dokyu/' + QUEUE_SLUG.dokyu || key === 'tulong/' + QUEUE_SLUG.tulong) {
      source = [...this.requests.filed(tabKey).map((r): Row => [r.item, r.id, r.resident, r.barangay, r.filedAt, this.requests.statusOf(r)]), ...source];
    }
    source = this.withResidents(key, source, col);
    if (key === 'access/audit-log') {
      source = [...this.flow.log().map((e): Row => [e.who, e.text.replace(/\.$/, ''), 'This session', 'Just now']), ...source];
    }
    if (key === 'access/scopes') {
      // Who is scoped to each barangay, read from the live access settings.
      const people = this.access.all().filter((x) => !x.superAdmin && x.scope !== 'lgu');
      const max = Math.max(...BARANGAYS.map((b) => b.population));
      source = BARANGAYS.map((b) => {
        const n = people.filter((x) => (x.scope as string[]).includes(b.name)).length;
        return [b.name, b.population.toLocaleString('en-PH'), n, n ? 'Active' : 'No staff', Math.round((b.population / max) * 100)];
      });
    }

    return source
      .map((cells, idx) => ({ cells, idx }))
      .filter(({ cells }) => {
        if (allowed && brgyCol >= 0 && !allowed.includes(String(cells[brgyCol]))) return false;
        if (hasItems && itemCol >= 0 && !can(person, tab.key, String(cells[itemCol]), 'View')) return false;
        return true;
      })
      .map(({ cells, idx }) => {
        // A record with its own page: what was typed there replaces the sample value, and its status may live with another page.
        if (spec) {
          const copy = [...cells];
          const g = (k: string) => String(cells[col(k)] ?? '');
          for (const [k, v] of Object.entries(this.records.fieldsOf(key + '/' + g(spec.id)))) {
            if (col(k) >= 0) copy[col(k)] = k === 'occ' ? v + '%' : v;
            if (k === 'occ') copy[copy.length - 1] = Number(v);
          }
          if (statusCol >= 0) copy[statusCol] = this.flow.statusOf(spec.statusKey?.(g) ?? key + '/' + g(spec.id), String(cells[statusCol]));
          return { cells: copy, idx };
        }
        if (idCol < 0 || statusCol < 0) return { cells, idx };
        const copy = [...cells];
        copy[statusCol] = this.flow.statusOf(key + '/' + String(cells[idCol]), String(cells[statusCol]));
        return { cells: copy, idx };
      });
  }

  /** The page a waiting record opens on: its request, its resident, or its own record page. */
  private pageOf(tab: string, slug: string, id: string): { page: (string | number)[]; query?: Record<string, string> } {
    if (tab === 'dokyu' || tab === 'tulong') return { page: ['/requests', tab, id] };
    if (tab === 'residents') {
      const r = this.residents.byName(id);
      return r ? { page: ['/residents/resident', r.id], query: { view: 'verification' } } : { page: ['/', tab, slug] };
    }
    return { page: ['/', tab, slug, id] };
  }

  /** Keeps the Residents and Digital ID lists in step with what was decided on a resident's own page. */
  private withResidents(key: string, source: Row[], col: (k: string) => number): Row[] {
    if (!['residents/resident-registry', 'residents/verification-queue', 'residents/rejected-and-appeals', 'digital-id/resident-ids'].includes(key)) return source;
    const everyone = this.residents.everyone();
    const listed = new Set(source.map((r) => String(r[col('name')])));
    const status = col('status');
    const live = (cells: Row, value: (name: string) => string | undefined): Row => {
      const next = value(String(cells[col('name')]));
      if (!next) return cells;
      const copy = [...cells];
      copy[status] = next;
      return copy;
    };
    const by = (name: string) => everyone.find((r) => r.name === name);
    if (key === 'residents/resident-registry') return source.map((c) => live(c, (n) => by(n)?.status));
    if (key === 'residents/verification-queue') {
      // A resubmission comes back to the queue.
      // So does a second sign-up: on hold while its pair is open, waiting once cleared as a different person.
      const back = everyone.filter((r) => (r.queue === 'Resubmitted' || (r.duplicateOf && ['Under Review', 'Pending Review'].includes(r.queue))) && !listed.has(r.name)).map((r): Row => [r.name, r.barangay, r.idShown.type, 'Today', r.queue]);
      return [...back, ...source];
    }
    if (key === 'residents/rejected-and-appeals') {
      const fresh = everyone.filter((r) => r.rejection && r.queue === 'Rejected' && !listed.has(r.name)).map((r): Row => [r.name, r.barangay, r.rejection!.reason, r.rejection!.when, 'Rejected']);
      return [...fresh, ...source.map((c) => live(c, (n) => by(n)?.queue))];
    }
    const issued = everyone.filter((r) => r.card.status !== 'Not issued' && !listed.has(r.name) && r.card.issued !== r.joined).map((r): Row => [r.name, r.card.number, r.barangay, r.card.until, r.card.status]);
    return [...issued, ...source.map((c) => live(c, (n) => (by(n) ? (by(n)!.card.status === 'Not issued' ? 'Suspended' : by(n)!.card.status) : undefined)))];
  }

  /** Open records across every queue the person can open: what is waiting on them. */
  workQueue() {
    const me = this.access.current();
    const out: { id: string; what: string; tab: string; tabLabel: string; slug: string; barangay: string; status: string; canAct: boolean; page: (string | number)[]; query?: Record<string, string> }[] = [];
    for (const q of QUEUES) {
      if (!canOpenSub(me, q.tab, q.slug)) continue;
      const p = pageFor(q.tab, q.slug)!;
      const tab = tabByKey(q.tab)!;
      const col = (k: string) => p.cols!.findIndex((c) => c.key === k);
      for (const { cells } of this.rows(q.tab, q.slug)) {
        const get = (k: string) => (col(k) >= 0 ? String(cells[col(k)]) : '');
        const status = get('status');
        const steps = nextSteps(q.tab, status);
        if (!steps.length) continue; // finished records are not work
        const item = TAB_ITEMS[q.tab] ? get('item') : p.sub;
        out.push({
          id: String(cells[col(p.queue!.id)]), what: get('item') || get('title') || 'Resident verification: ' + get('name'),
          tab: q.tab, tabLabel: tab.label, slug: q.slug, barangay: get('barangay'), status, canAct: steps.some((s) => can(me, q.tab, item, s.action)),
          ...this.pageOf(q.tab, q.slug, String(cells[col(p.queue!.id)])),
        });
      }
    }
    return out;
  }
}
