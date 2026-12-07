import { Injectable, Signal, computed, inject } from '@angular/core';
import { AccessService, Person, can, canOpenSub } from './access';
import { BARANGAYS, barangayHall } from './barangays';
import { TAB_ITEMS, tabByKey } from './nav';
import { PageStore } from './page-store';
import { pageFor } from './pages';
import { QUEUE_SLUG, RequestStore } from './request-store';
import { RECORD_SPECS, RecordStore } from './records';
import { DUPLICATE_PAIRS, ResidentStore, secondOf } from './resident-store';
import { ServiceStore } from './service-store';
import { WorkflowStore, nextSteps } from './workflow';
import { num } from './money';

type Row = (string | number)[];
export interface DataRow {
  cells: Row;
  idx: number;
}

/** One open record in someone's work queue, and the page it opens on. */
export interface Work {
  id: string;
  what: string;
  tab: string;
  tabLabel: string;
  slug: string;
  barangay: string;
  status: string;
  canAct: boolean;
  /** The next action on it: the first step the person can take, else the first step. */
  action?: string;
  page: (string | number)[];
  query?: Record<string, string>;
}

/** The four pages whose rows are records that move through statuses. */
const QUEUES = [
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
  private readonly services = inject(ServiceStore);

  /** Pages whose rows are computed, so they cannot be added to or edited. */
  isDerived(key: string) {
    return key === 'access/scopes' || key === 'access/audit-log';
  }

  private readonly cache = new Map<string, Signal<DataRow[]>>();

  /**
   * A page's rows for the current person. Search, the work queue, the dashboard and the page itself all ask
   * for the same lists, so each list is worked out once and kept until something it reads changes.
   */
  rows(tabKey: string, slug: string): DataRow[] {
    const key = tabKey + '/' + slug;
    let rows = this.cache.get(key);
    if (!rows) this.cache.set(key, (rows = computed(() => this.build(tabKey, slug))));
    return rows();
  }

  private build(tabKey: string, slug: string): DataRow[] {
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
      source = [
        ...this.requests.filed(tabKey).map((r): Row => [r.item, r.id, r.resident, r.barangay, r.filedAt, this.requests.statusOf(r)]),
        ...source,
      ];
    }
    source = this.withResidents(key, source, col);
    // A program made in the portal shows how many applications it has.
    if (key === 'tulong/programs')
      source = source.map((r) => {
        const made = this.services.byName('tulong', String(r[0]));
        if (!made) return r;
        const c = [...r];
        c[col('apps')] = this.requests.countFor(made.key);
        return c;
      });
    source = this.withReleases(key, source);
    if (key === 'access/audit-log') {
      source = [...this.flow.log().map((e): Row => [e.who, e.text.replace(/\.$/, ''), 'This session', 'Just now']), ...source];
    }
    if (key === 'access/scopes') {
      // Who is scoped to each barangay, read from the live access settings.
      const people = this.access.all().filter((x) => !x.superAdmin && x.scope !== 'lgu');
      const max = Math.max(...BARANGAYS.map((b) => b.population));
      source = BARANGAYS.map((b) => {
        const n = people.filter((x) => (x.scope as string[]).includes(b.name)).length;
        return [b.name, num(b.population), n, n ? 'Active' : 'No staff', Math.round((b.population / max) * 100)];
      });
    }

    return source
      .map((cells, idx) => ({ cells, idx }))
      .filter(({ cells }) => {
        if (allowed && brgyCol >= 0 && !allowed.includes(String(cells[brgyCol]))) return false;
        if (hasItems && itemCol >= 0 && !can(person, tab.key, String(cells[itemCol]), 'View')) return false;
        // Lists without those two columns still belong to a barangay and an item.
        const where = this.scopeOf(key, (k) => String(cells[col(k)] ?? ''));
        if (allowed && where.barangay !== undefined && !allowed.includes(where.barangay)) return false;
        if (where.item !== undefined && !can(person, tab.key, where.item, 'View')) return false;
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

  /**
   * The barangay and the access item of a row on a list that has no `barangay` or `item` column.
   * A row about a resident belongs to that resident's barangay; one whose resident is unknown is shown
   * only to people who see the whole LGU.
   */
  private scopeOf(key: string, g: (k: string) => string): { barangay?: string; item?: string } {
    const home = (name: string) => this.residents.byName(name)?.barangay ?? '';
    switch (key) {
      case 'dokyu/release-and-pickup':
        return { barangay: home(g('name')), item: g('doc').split(' · ')[0] };
      case 'tulong/payouts':
        return { item: g('program').split(' · ')[0] };
      case 'digital-id/qr-scan-log':
        return { barangay: home(g('name')) };
      case 'support/privacy-requests':
        return { barangay: home(g('name')) };
      case 'digital-id/government-id-wallet':
        return { item: g('type') };
      case 'digital-id/resident-ids':
        return { item: 'Milagros Resident ID' };
      case 'dokyu/services-catalogue':
      case 'dokyu/requirements-and-forms':
      case 'dokyu/fees':
        return { item: g('service') };
      case 'tulong/programs':
      case 'tulong/windows-and-eligibility':
        return { item: g('program') };
      default:
        return {};
    }
  }

  /**
   * A request marked for release belongs on Release & pickup, and an approved application on Payouts,
   * even when the sample list did not have it. Only those statuses are listed there.
   */
  private withReleases(key: string, source: Row[]): Row[] {
    const tab = key === 'dokyu/release-and-pickup' ? 'dokyu' : key === 'tulong/payouts' ? 'tulong' : '';
    if (!tab) return source;
    const qp = pageFor(tab, QUEUE_SLUG[tab as 'dokyu' | 'tulong'])!;
    const qc = (k: string) => qp.cols!.findIndex((c) => c.key === k);
    const stages = tab === 'dokyu' ? ['Mark to Release', 'Released'] : ['Approved', 'Mark to Release', 'Released'];
    const refOf = (r: Row) => String(r[tab === 'dokyu' ? 1 : 1]).split(' · ')[1] ?? '';
    const listed = new Set(source.map(refOf));
    const queue: Row[] = [
      ...this.requests.filed(tab).map((r): Row => [r.item, r.id, r.resident, r.barangay, r.filedAt, this.requests.statusOf(r)]),
      ...this.pages.rows(tab + '/' + QUEUE_SLUG[tab as 'dokyu' | 'tulong'], qp.rows ?? []),
    ];
    const extra = queue
      .map((r) => ({
        r,
        ref: String(r[qc('ref')]),
        status: this.flow.statusOf(tab + '/' + QUEUE_SLUG[tab as 'dokyu' | 'tulong'] + '/' + String(r[qc('ref')]), String(r[qc('status')])),
      }))
      .filter((x) => stages.includes(x.status) && !listed.has(x.ref))
      .map(({ r, ref, status }): Row => {
        const name = String(r[qc('resident')]);
        const item = String(r[qc('item')]);
        const brgy = String(r[qc('barangay')]);
        // A barangay document is picked up at the barangay hall; the certified copies at the Civil Registrar, which issues them.
        const civil = (TAB_ITEMS['dokyu'] ?? []).find((g) => g.group === 'Civil registry')?.items.includes(item);
        return tab === 'dokyu'
          ? [name, item + ' · ' + ref, civil ? 'Civil Registrar' : barangayHall(brgy), 'Today', status]
          : [name, item + ' · ' + ref, brgy, 'Sample amount', status];
      });
    return [...extra, ...source];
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
    if (
      ![
        'residents/resident-registry',
        'residents/verification-queue',
        'residents/rejected-and-appeals',
        'residents/households',
        'digital-id/resident-ids',
      ].includes(key)
    )
      return source;
    const everyone = this.residents.everyone();
    const listed = new Set(source.map((r) => String(r[col('name')])));
    const by = (name: string) => everyone.find((r) => r.name === name);
    /** A seed row with some of its cells taken from the live record. */
    const live = (cells: Row, change: (r: NonNullable<ReturnType<typeof by>>) => Record<string, string | number>): Row => {
      const r = by(String(cells[col('name')]));
      if (!r) return cells;
      const copy = [...cells];
      for (const [k, v] of Object.entries(change(r))) if (col(k) >= 0) copy[col(k)] = v;
      return copy;
    };
    if (key === 'residents/resident-registry') {
      // Every account has a row here, including ones the sample registry did not list.
      const more = everyone.filter((r) => !listed.has(r.name)).map((r): Row => [r.name, r.barangay, r.joined, r.requests, r.status]);
      return [...source.map((c) => live(c, (r) => ({ status: r.status, barangay: r.barangay }))), ...more];
    }
    if (key === 'residents/households') return source.map((c) => live(c, (r) => ({ purok: r.purok, barangay: r.barangay })));
    if (key === 'residents/verification-queue') {
      // A resubmission comes back to the queue.
      // So does a second sign-up: on hold while its pair is open, waiting once cleared as a different person.
      const back = everyone
        .filter(
          (r) =>
            (r.queue === 'Resubmitted' || (r.duplicateOf && ['Under Review', 'Pending Review'].includes(r.queue))) && !listed.has(r.name),
        )
        .map((r): Row => [r.name, r.barangay, r.idShown.type, 'Today', r.queue]);
      // The queue is what is waiting: a decided verification leaves it, whether it was a sample row or not.
      const open = ['Pending Review', 'Resubmitted', 'Under Review'];
      return [
        ...back,
        ...source
          .filter((c) => open.includes(by(String(c[col('name')]))?.queue ?? String(c[col('status')])))
          .map((c) => live(c, (r) => ({ barangay: r.barangay }))),
      ];
    }
    if (key === 'residents/rejected-and-appeals') {
      // Anyone with a rejection on record that is still open: rejected, or resubmitted and waiting.
      const fresh = everyone
        .filter((r) => r.rejection && ['Rejected', 'Resubmitted'].includes(r.queue) && !listed.has(r.name))
        .map((r): Row => [r.name, r.barangay, r.rejection!.reason, r.rejection!.when, r.queue]);
      return [
        ...fresh,
        ...source.map((c) =>
          live(c, (r) => ({
            status: r.queue,
            barangay: r.barangay,
            ...(r.rejection ? { reason: r.rejection.reason, when: r.rejection.when } : {}),
          })),
        ),
      ];
    }
    const issued = everyone
      .filter((r) => r.card.status !== 'Not issued' && !listed.has(r.name))
      .map((r): Row => [r.name, r.card.number, r.barangay, r.card.until, r.card.status]);
    // A resident no longer verified has no card, so their row goes.
    return [
      ...issued,
      ...source
        .filter((c) => by(String(c[col('name')]))?.card.status !== 'Not issued')
        .map((c) => live(c, (r) => ({ status: r.card.status, until: r.card.until, no: r.card.number, barangay: r.barangay }))),
    ];
  }

  /** Open records across every list the person can open: what is waiting on them. */
  workQueue(): Work[] {
    const me = this.access.current();
    const out: Work[] = [];
    this.fromQueues(me, out);
    this.fromLists(me, out);
    this.fromDuplicates(me, out);
    return out;
  }

  /** The four queues: verifications, requests, applications and incidents. */
  private fromQueues(me: Person, out: Work[]) {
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
          id: String(cells[col(p.queue!.id)]),
          what: get('item') || get('title') || 'Resident verification: ' + get('name'),
          tab: q.tab,
          tabLabel: tab.label,
          slug: q.slug,
          barangay: get('barangay'),
          status,
          canAct: steps.some((s) => can(me, q.tab, item, s.action)),
          action: (steps.find((s) => can(me, q.tab, item, s.action)) ?? steps[0]).action,
          ...this.pageOf(q.tab, q.slug, String(cells[col(p.queue!.id)])),
        });
      }
    }
  }

  /** The other lists with open work, each on its record's own page. */
  private fromLists(me: Person, out: Work[]) {
    const more: { tab: string; slug: string; open: string[] }[] = [
      { tab: 'dokyu', slug: 'release-and-pickup', open: ['Mark to Release'] },
      { tab: 'tulong', slug: 'payouts', open: ['Approved', 'Mark to Release'] },
      { tab: 'payments', slug: 'transactions', open: ['Pending'] },
      { tab: 'payments', slug: 'reconciliation', open: ['Unmatched'] },
      { tab: 'support', slug: 'problem-reports', open: ['New'] },
      { tab: 'support', slug: 'privacy-requests', open: ['Pending Review', 'Under Verification'] },
    ];
    for (const q of more) {
      if (!canOpenSub(me, q.tab, q.slug)) continue;
      const p = pageFor(q.tab, q.slug)!;
      const spec = RECORD_SPECS[q.tab + '/' + q.slug];
      const tab = tabByKey(q.tab)!;
      const col = (k: string) => p.cols!.findIndex((c) => c.key === k);
      for (const { cells } of this.rows(q.tab, q.slug)) {
        const g = (k: string) => String(cells[col(k)] ?? '');
        if (!q.open.includes(g('status'))) continue;
        const id = g(spec.id);
        const ref = id.includes(' · ') ? id.split(' · ')[1] : id;
        // A request already listed from its queue is not listed a second time from the pickup or payout list.
        if (id !== ref && out.some((o) => o.id === ref)) continue;
        const item = spec.item?.(g) ?? p.sub;
        const steps = spec.steps(g('status'), g);
        out.push({
          id: ref,
          what: spec.title(g),
          tab: q.tab,
          tabLabel: tab.label,
          slug: q.slug,
          barangay: g('barangay') || this.scopeOf(q.tab + '/' + q.slug, g).barangay || '',
          status: g('status'),
          canAct: steps.some((s) => can(me, q.tab, item, s.action)),
          action: (steps.find((s) => can(me, q.tab, item, s.action)) ?? steps[0])?.action,
          page: ['/', q.tab, q.slug, id],
        });
      }
    }
  }

  /** Possible duplicates that nobody has settled. */
  private fromDuplicates(me: Person, out: Work[]) {
    if (canOpenSub(me, 'residents', 'duplicate-accounts')) {
      const allowed = this.access.barangaysFor(tabByKey('residents'));
      for (const pair of DUPLICATE_PAIRS) {
        if (
          (allowed && !allowed.includes(pair.barangay)) ||
          this.residents.outcomeOf(pair) ||
          this.residents.byName(secondOf(pair))?.queue !== 'Under Review'
        )
          continue;
        out.push({
          id: pair.ref,
          what: 'Possible duplicate: ' + pair.name,
          tab: 'residents',
          tabLabel: 'Residents',
          slug: 'duplicate-accounts',
          barangay: pair.barangay,
          status: 'Under Review',
          canAct: can(me, 'residents', 'Duplicate accounts', 'Verify'),
          action: 'Verify',
          page: ['/residents/duplicate-accounts'],
        });
      }
    }
  }
}
