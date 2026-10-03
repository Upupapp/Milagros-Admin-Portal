import { Injectable, inject } from '@angular/core';
import { AccessService, can, canOpenSub } from './access';
import { BARANGAYS } from './barangays';
import { TAB_ITEMS, tabByKey } from './nav';
import { PageStore } from './page-store';
import { pageFor } from './pages';
import { QUEUE_SLUG, RequestStore } from './request-store';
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

    let source = this.pages.rows(key, p.rows ?? []);
    // Walk-in requests filed in the portal join the queue above the sample rows.
    if (key === 'dokyu/' + QUEUE_SLUG.dokyu || key === 'tulong/' + QUEUE_SLUG.tulong) {
      source = [...this.requests.filed(tabKey).map((r): Row => [r.item, r.id, r.resident, r.barangay, r.filedAt, this.requests.statusOf(r)]), ...source];
    }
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
        if (idCol < 0 || statusCol < 0) return { cells, idx };
        const copy = [...cells];
        copy[statusCol] = this.flow.statusOf(key + '/' + String(cells[idCol]), String(cells[statusCol]));
        return { cells: copy, idx };
      });
  }

  /** Open records across every queue the person can open: what is waiting on them. */
  workQueue() {
    const me = this.access.current();
    const out: { id: string; what: string; tab: string; tabLabel: string; slug: string; barangay: string; status: string; canAct: boolean }[] = [];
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
        });
      }
    }
    return out;
  }
}
