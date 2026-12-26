import { Injectable, Injector, computed, effect, WritableSignal, inject, linkedSignal, signal } from '@angular/core';
import { ApiClient } from './api-client';
import { AccessService, apiHiddenPage, can, canOpenSub } from './access';
import { feesInServices, hiddenInNav } from './guards';
import { BARANGAYS, barangayName } from './barangays';
import { TABS, TAB_ITEMS, Tab } from './nav';
import { displayLabel } from './display-text';
import { idTypeByShort } from './id-types';
import { ListSearches } from './list-search';
import { RECORD_SPECS } from './records';
import { drop } from './persist';
import { PageData } from './page-data';
import { PageStore } from './page-store';
import { pageFor } from './pages';
import { Entry, Hit, ResultType, didYouMean, index, search } from './search';
import { canOpenSakunaFaq } from './sakuna-groups';
import { FAQ_ITEMS } from './sakuna-faq';
import { sidebarPlace } from './resident-groups';
import { num } from './money';
import { noticeLinkOpens } from './staff-notices-api';
import { StaffPassword } from './staff-password';

export const TYPE_LABEL: Record<ResultType, string> = {
  page: 'Pages',
  action: 'Things to do',
  record: 'Records',
  service: 'Services and programs',
  person: 'People',
  barangay: 'Barangays',
};
export const TYPE_ORDER: ResultType[] = ['page', 'action', 'record', 'service', 'person', 'barangay'];

/** Old names that still find a page: Requirements & forms joined Services (owner, 7 Dec 2026). */
const ALSO_KNOWN_AS: Record<string, string> = { 'dokyu/services-catalogue': 'Requirements & forms, Fees' };

/** Actions on pages that have their own component rather than a PageConfig. */
const EXTRA_ACTIONS: Record<string, string> = { 'access/admin-users': 'Invite an admin', 'access/permissions': "Edit a person's access" };

/** One hit of `GET /staff/search`. */
interface ServerHit {
  type: string;
  title: string;
  subtitle: string;
  icon: string;
  link: string;
  open: string | null;
  score?: number;
}
/** One place that asks for records: what the server found, for which words and which person; null until it answers. */
interface Asker {
  found: WritableSignal<{ q: string; person: string; hits: Hit[]; at: number } | null>;
  /** The records are being asked for, and whether the last ask failed (the pages found stay either way). */
  asking: WritableSignal<boolean>;
  failed: WritableSignal<boolean>;
  pause?: ReturnType<typeof setTimeout>;
  n: number;
}
const asker = (): Asker => ({ found: signal(null), asking: signal(false), failed: signal(false), n: 0 });
/** How long typing pauses before the server is asked. */
export const RECORDS_PAUSE = 300;
/** The server's own limits: 1 to 100 characters. One letter alone would only list everything. */
const RECORDS_MIN = 2,
  RECORDS_MAX = 100;
/** How long an answer is taken for the same words without asking again. */
const ASK_AGAIN = 30_000;

/**
 * A record the server found, as a result that opens it (E2E 25 Dec 2026, dash-07). Its link names the list and `open` the
 * record; here they become the record's own page. A payment has none, so Transactions opens already searched for it.
 */
export function recordHit(h: ServerHit): Hit {
  const open = h.open ?? '';
  const own: Record<string, string[]> = {
    '/residents/resident-registry': ['/residents/resident', open],
    '/dokyu/request-queue': ['/requests', 'dokyu', open],
    '/tulong/applications': ['/requests', 'tulong', open],
    '/balita/balita-posts': ['/balita/balita-posts', open],
  };
  const page = open ? own[h.link] : undefined;
  // A post's id says nothing to anyone; the other numbers are the ones staff read.
  const ref = h.link === '/balita/balita-posts' ? '' : open;
  return {
    type: 'record',
    title: h.title,
    subtitle: [h.subtitle, ref].filter(Boolean).join(' · '),
    text: '',
    icon: h.icon,
    link: page ?? [h.link],
    params: page || !open ? undefined : h.link === '/payments/transactions' ? { q: open } : { open },
    score: h.score ?? 0,
  };
}

/** Builds the search index from what the current person can open, and searches it. */
@Injectable({ providedIn: 'root' })
export class SearchService {
  private readonly access = inject(AccessService);
  private readonly data = inject(PageData);
  private readonly store = inject(PageStore);
  private readonly searches = inject(ListSearches);
  private readonly passwords = inject(StaffPassword);
  private readonly owner = computed(() => this.searches.who());
  /**
   * What the person looked for last. It can be a person's name and the municipality's computers are shared (25 Dec 2026), so
   * it is held as a list's search is (`core/list-search.ts`): in memory only, and signing out, another person taking over or
   * viewing the portal as someone else forgets it.
   */
  private readonly recents = linkedSignal<string, string[]>({ source: this.owner, computation: () => [] });
  readonly recent = this.recents.asReadonly();

  constructor() {
    // Read at every change of person, so signing out forgets them for the same person too.
    effect(() => void this.recents());
    // Saved in the browser until 25 Dec 2026.
    for (const saved of ['searches.v1', 'searches.v2']) drop(saved);
  }

  /**
   * Every findable thing, for this person only. Rebuilt when their access or the data changes. An API build indexes only
   * what is live (owner, 23 Nov 2026: sample data is never passed off as live): pages, the services and programs a grant
   * names, three tasks, the server's staff accounts and the barangays. The portal's sample rows, cards and page actions are
   * the sample-data build's only; its records come from the server's own search (`askRecords`).
   */
  private readonly entries = computed<Entry[]>(() => {
    const me = this.access.current();
    const api = this.access.mode === 'api';
    const out: Entry[] = [];
    const firstOpen = (t: Tab) => t.subs.find((s) => canOpenSub(me, t.key, s.slug));

    for (const t of TABS) {
      for (const s of t.subs) {
        if (feesInServices(me, t.key, s.slug)) continue;
        if (!canOpenSub(me, t.key, s.slug) || (api && apiHiddenPage(t.key, s.slug)) || (api && hiddenInNav(me, t.key, s.slug))) continue;
        const p = pageFor(t.key, s.slug);
        // Residents (owner, 23 Nov 2026): a page grouped in the sidebar says where ("People › Residents › Verification"),
        // and its sidebar name ("Duplicates") finds it too.
        const place = sidebarPlace(t.key, s.slug);
        const where = t.cluster + ' › ' + t.label + (place ? ' › ' + place.split(' › ')[0] : '');
        const link = ['/', t.key, s.slug];
        out.push({
          type: 'page',
          title: displayLabel(s.label),
          subtitle: where,
          text: [
            t.label,
            s.label,
            displayLabel(s.label),
            ALSO_KNOWN_AS[t.key + '/' + s.slug] ?? '',
            place,
            p?.desc ?? '',
            (p?.stats ?? []).map((x) => x[0]).join(' '),
          ].join(' '),
          icon: t.icon,
          link,
        });
        if (api) continue;

        const writes = me.superAdmin || Object.values(me.tabs[t.key]?.items ?? {}).some((a) => a.some((x) => x !== 'View'));
        const action = EXTRA_ACTIONS[t.key + '/' + s.slug] ?? p?.action;
        // "Publish changes" and "Run now" have no control on their pages, so they are not offered as things to do.
        if (action && !/^(Publish changes|Run now)$/.test(action) && (writes || /^(Export|Download)/.test(action))) {
          out.push({
            type: 'action',
            title: action,
            subtitle: 'In ' + t.label + ' › ' + displayLabel(s.label),
            text: s.label,
            icon: t.icon,
            link,
          });
        }

        // My work queue lists records that live on the four queues, so its own rows are not indexed twice.
        if (p?.cols && t.key + '/' + s.slug !== 'dashboard/my-work-queue') {
          const width = p.cols.length;
          const idCol = p.queue ? p.cols.findIndex((c) => c.key === p.queue!.id) : -1;
          const spec = RECORD_SPECS[t.key + '/' + s.slug];
          for (const { cells } of this.data.rows(t.key, s.slug)) {
            const extras = Object.values(this.store.extras(t.key + '/' + s.slug, String(cells[0]))).join(' ');
            out.push({
              type: 'record',
              title: String(cells[0]),
              subtitle: t.label + ' › ' + displayLabel(s.label),
              text: cells.slice(1, width).join(' · ') + (extras ? ' · ' + extras : ''),
              icon: t.icon,
              // A record with a page of its own opens on it.
              link: spec ? ['/', t.key, s.slug, String(cells[p.cols.findIndex((c) => c.key === spec.id)])] : link,
              params: spec ? undefined : idCol >= 0 ? { open: String(cells[idCol]) } : { q: String(cells[0]) },
            });
          }
        }
        for (const c of this.store.cards(t.key + '/' + s.slug, p?.cards ?? [])) {
          out.push({
            type: 'record',
            title: c.title,
            subtitle: t.label + ' › ' + displayLabel(s.label),
            text: [c.tag, c.sub, c.status, ...(c.lines ?? []), ...Object.values(c.extra ?? {})].filter(Boolean).join(' · '),
            icon: t.icon,
            link,
          });
        }
      }

      // The services, programs and ID types a grant can name.
      const open = firstOpen(t);
      if (open && TAB_ITEMS[t.key]) {
        const home = t.subs.find((s) => /catalogue|programs|wallet/.test(s.slug) && canOpenSub(me, t.key, s.slug)) ?? open;
        for (const g of TAB_ITEMS[t.key]) {
          for (const item of g.items) {
            if (!can(me, t.key, item, 'View')) continue;
            // The Resident ID is a list of its own; a wallet ID type has its own page.
            const idType = t.key === 'digital-id' ? idTypeByShort(item) : undefined;
            // An ID type's own page is a sample page, which an API build does not show.
            if (api && idType) continue;
            const to = idType
              ? { link: ['/digital-id/wallet', idType.key] }
              : item === 'Milagros Resident ID'
                ? { link: ['/digital-id/resident-ids'] }
                : { link: ['/', t.key, home.slug], params: { q: item } };
            if (item === 'Milagros Resident ID' && !canOpenSub(me, 'digital-id', 'resident-ids')) continue;
            out.push({
              type: 'service',
              title: displayLabel(item),
              subtitle: t.label + ' · ' + g.group,
              text: t.label + ' ' + g.group + ' ' + item,
              icon: t.icon,
              ...to,
            });
          }
        }
      }
    }

    // FE-17: the staff Sakuna FAQ, for anyone who can open a Sakuna page (the sidebar's rule); its questions are searchable.
    const sakuna = this.access.tabs().find((t) => t.key === 'sakuna');
    if (sakuna && canOpenSakunaFaq(me, this.access.mode === 'local' ? 'local' : 'api', sakuna.subs)) {
      out.push({
        type: 'page',
        title: 'Sakuna staff guide',
        subtitle: 'Services › Sakuna',
        text: FAQ_ITEMS.map(({ item }) => item.q).join(' '),
        icon: 'help',
        link: ['/sakuna/faq'],
      });
    }

    // Tasks with a page of their own, each by that page's own rule (B24, 26 Dec 2026: "create account" found nothing).
    if (api && !this.access.viewingAs()) {
      const task = (title: string, subtitle: string, text: string, icon: string, link: string[]) =>
        out.push({ type: 'action', title, subtitle, text, icon, link });
      const gives = can(me, 'access', 'Permissions', 'Grant');
      if (gives && canOpenSub(me, 'access', 'admin-users'))
        task('Create staff account', 'In Access control › Admin users', 'add new admin user colleague', 'users', [
          '/access/admin-users/create',
        ]);
      if (gives && canOpenSub(me, 'access', 'roles'))
        task('New role', 'In Access control › Roles', 'add create make a role', 'shield', ['/access/roles/new']);
      if (this.passwords.offered()) task('Change password', 'Your own account', 'new password', 'lock', ['/account/password']);
      if (!canOpenSub(me, 'settings', 'status-labels'))
        task('What each status means', 'A guide for staff', 'status labels meaning under review pending', 'info', [
          '/account/status-labels',
        ]);
    }

    if (canOpenSub(me, 'access', 'admin-users')) {
      const editor = canOpenSub(me, 'access', 'permissions');
      for (const p of this.access.all()) {
        const area = p.scope === 'lgu' ? 'Whole LGU' : p.scope.length ? 'Brgy. ' + p.scope.join(', ') : 'No barangays yet';
        out.push({
          type: 'person',
          title: p.name,
          subtitle: [p.role, area, p.disabled ? 'Turned off' : ''].filter(Boolean).join(' · '),
          text: Object.keys(p.tabs).join(' '),
          icon: 'users',
          // One page per person (owner, 18 Dec 2026): Admin users with this person open. A name led past it to the ticks of
          // what they can do, and one's own name to "can't be changed here" (B12). The sample build keeps its two pages.
          ...(api
            ? { link: ['/', 'access', 'admin-users'], params: { person: p.id } }
            : editor && !p.superAdmin
              ? { link: ['/', 'access', 'permissions'], params: { person: p.id } }
              : { link: ['/', 'access', 'admin-users'] }),
        });
      }
    }

    // Barangays the person may work in. Choosing one filters the whole portal to it.
    const scope = me.superAdmin || me.scope === 'lgu' ? null : me.scope;
    for (const b of BARANGAYS) {
      if (scope && !scope.includes(b.name)) continue;
      out.push({
        type: 'barangay',
        title: barangayName(b.name),
        subtitle: num(b.population) + ' people (2020) · filter the portal to this barangay',
        text: 'barangay',
        icon: 'pin',
        link: ['/'],
        scope: b.name,
      });
    }
    return out;
  });

  private readonly indexed = computed(() => index(this.entries()));

  private readonly injector = inject(Injector);
  /** The Search page and the box at the top ask apart, so typing a new word in the box leaves the page's results alone. */
  private readonly askers = { page: asker(), box: asker() };
  /** The Search page's own ask. */
  readonly asking = this.askers.page.asking.asReadonly();
  readonly recordsFailed = this.askers.page.failed.asReadonly();

  search(query: string): Hit[] {
    return [...search(this.indexed(), query), ...this.records(query)];
  }
  /** The first few under the search box: pages first, with room kept for the records found. */
  suggest(query: string, n = 6): Hit[] {
    const pages = search(this.indexed(), query),
      records = this.records(query);
    return [...pages.slice(0, Math.max(n - records.length, Math.ceil(n / 2))), ...records].slice(0, n);
  }
  private records(query: string): Hit[] {
    return this.answer(query)?.hits ?? [];
  }
  private answer(query: string) {
    const q = query.trim(),
      person = this.access.current().id;
    // The newest of the two answers.
    return (
      [this.askers.page.found(), this.askers.box.found()]
        .filter((f) => f?.q === q && f.person === person)
        .sort((a, b) => b!.at - a!.at)[0] ?? null
    );
  }

  /**
   * API builds: asks the server for the residents, requests, payments and posts that match, once typing pauses. It returns
   * only what this person may open. When it fails, the pages found are still shown.
   */
  askRecords(query: string, by: 'page' | 'box' = 'page') {
    if (this.access.mode !== 'api') return;
    if (query.trim().length >= RECORDS_MIN) this.access.freshStaff();
    // Enter in the box opens the page, which asks now; the box's own ask is not needed any more.
    if (by === 'page') {
      clearTimeout(this.askers.box.pause);
      this.askers.box.n++;
    }
    const a = this.askers[by];
    clearTimeout(a.pause);
    const n = ++a.n,
      q = query.trim(),
      person = this.access.current().id;
    a.failed.set(false);
    const had = this.answer(q);
    if (had) a.found.set(had);
    // After half a minute the same words are asked again: somebody added since has to be found (26 Dec 2026).
    if ((had && Date.now() - had.at < ASK_AGAIN) || q.length < RECORDS_MIN || q.length > RECORDS_MAX) {
      a.asking.set(false);
      return;
    }
    a.asking.set(true);
    a.pause = setTimeout(async () => {
      try {
        const r = await this.injector.get(ApiClient).get<{ items: ServerHit[] }>('/staff/search', { query: { q, limit: 50 } });
        if (n !== a.n) return;
        const me = this.access.current();
        // Pages and services are already found here; a link this person can't open is never offered.
        const hits = r.items.filter((h) => h.type === 'record' && noticeLinkOpens(me, h.link, 'api')).map(recordHit);
        a.found.set({ q, person, hits, at: Date.now() });
      } catch {
        if (n === a.n) a.failed.set(true);
      } finally {
        if (n === a.n) a.asking.set(false);
      }
    }, RECORDS_PAUSE);
  }

  suggestion(query: string): string {
    return didYouMean(this.indexed(), query);
  }

  /** How many things this person can search across. */
  size() {
    return this.entries().length;
  }

  remember(query: string) {
    const q = query.trim();
    if (q.length < 2) return;
    this.recents.update((list) => [q, ...list.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 6));
  }

  clearRecent() {
    this.recents.set([]);
  }
}
