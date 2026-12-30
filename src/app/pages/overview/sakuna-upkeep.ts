import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, Person, can, canOpenSub } from '../../core/access';
import { AlertsApi, CanonicalAlert, everyAdvisory } from '../../core/alerts-api';
import { API_CONFIG } from '../../core/api-config';
import { canManageAudiences } from '../../core/audiences';
import { bareBarangay, barangayShort } from '../../core/barangays';
import { CentreProfilesApi } from '../../core/centre-profiles-api';
import { CentreReadinessApi, RView, approvalCounts } from '../../core/centre-readiness-api';
import { centreAttentionText, centreStop, shutReasons } from '../../core/centre-readiness-copy';
import { CommandApi, CommandResourceBundle } from '../../core/command-api';
import { CoordinationApi, CoordinationContact } from '../../core/coordination-api';
import { dateShort, dayTime, fmtDate, instant, manilaDay } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { DisastersApi, PinnedDisasters, canReadDisasters } from '../../core/disasters-api';
import { BarangayIds } from '../../core/incident-register-api';
import { BlockState } from '../../core/overview';
import { ReliefApi } from '../../core/relief-api';
import { reliefCatalogueShown } from '../../core/relief-catalogue-access';
import { CHECK_AGAIN_MAX, checkAgainWords, readCheckAgain } from '../../core/relief-check-again';
import { ReliefStockApi, StockLot } from '../../core/relief-stock-api';
import { RiskProfileApi } from '../../core/risk-profile-api';
import { Pager, pageOf } from '../pager';
import { ListReader, RunList } from './list-reader';
import { OverviewBlock } from './overview-block';

/**
 * FI-49 (24 Dec 2026): the Sakuna overview's Upkeep part. In the weeks between disasters the dues sit on eight pages
 * (contacts, audiences, preparedness reviews, center readiness, center teams, response teams, stock and advisory
 * follow-ups); this reads each one the person can open and lists what is due, sorted by date, each row opening its page.
 */
export type UpkeepKind =
  'readiness' | 'ending' | 'teams' | 'resources' | 'contacts' | 'audiences' | 'preparedness' | 'stock' | 'catalogue' | 'followups';

/** Each list's name (the Show filter and the notes), and the short word a row carries. */
export const UPKEEP_KINDS: { key: UpkeepKind; label: string; word: string }[] = [
  { key: 'readiness', label: 'Centers not ready to take people', word: 'Center readiness' },
  { key: 'ending', label: 'Center approvals ending within a day', word: 'Approval ending' },
  { key: 'teams', label: 'Centers with no team for an open disaster', word: 'Center team' },
  { key: 'resources', label: 'Teams and equipment to check', word: 'Team check' },
  { key: 'contacts', label: 'Contacts to check again', word: 'Contact check' },
  { key: 'audiences', label: 'Advisory audiences ending', word: 'Audience' },
  { key: 'preparedness', label: 'Preparedness reviews due', word: 'Preparedness review' },
  { key: 'stock', label: 'Stock expiring', word: 'Stock expiry' },
  { key: 'catalogue', label: 'Items and warehouses to check again', word: 'Item or warehouse check' },
  { key: 'followups', label: 'Advisory follow-ups due', word: 'Advisory follow-up' },
];
const KIND = Object.fromEntries(UPKEEP_KINDS.map((k) => [k.key, k])) as Record<UpkeepKind, (typeof UPKEEP_KINDS)[number]>;

/** How far ahead each list looks. Centers, center teams and response teams are due now or not at all. */
export const UPKEEP_DAYS = { contacts: 30, audiences: 30, preparedness: 30, stock: 60, followups: 7, soon: 30 } as const;
/** At most this many centers' readiness records are read (one read each), as the centers board does. */
export const UPKEEP_MAX_CENTRES = 40;
const DAY = 86_400_000;

export interface UpkeepRow {
  /** Unique within the list (kind and record). */
  key: string;
  kind: UpkeepKind;
  /** The record: a center, a contact, a batch of stock. */
  item: string;
  /** What is due about it. */
  what: string;
  /** Where it is, as a person reads it: "Brgy. Tawad", a warehouse, "Whole LGU". */
  where: string;
  /** Barangay names (bare), for the overview's barangay filter; empty for the whole LGU. */
  barangays: string[];
  /** The Manila day it is due (today for something that blocks now). */
  due: string;
  link: string[];
  query?: Record<string, string>;
}
/** "Overdue since 3 Dec", "Due today", "In 12 days · 5 Jan". */
export function dueWords(due: string, today: string): { text: string; tone: string } {
  const days = Math.round(((instant(due) ?? 0) - (instant(today) ?? 0)) / DAY);
  if (days < 0) return { text: 'Overdue since ' + dateShort(due, instant(today) ?? Date.now()), tone: 'tone-rose' };
  if (days === 0) return { text: 'Due today', tone: 'tone-gold' };
  return { text: (days === 1 ? 'Tomorrow' : 'In ' + days + ' days') + ' · ' + dateShort(due, instant(today) ?? Date.now()), tone: '' };
}

/** Reads a few at a time, so a long list never sends dozens of requests at once. */
async function inBatches<T, R>(items: T[], size: number, run: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(run))));
  return out;
}
const amount = (v: string | null) => {
  const n = parseFloat(v ?? '');
  return Number.isFinite(n) ? n : 0;
};
const plural = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many);

/**
 * Which lists this person may read: only those whose page they can open, so every row leads somewhere. `editsCatalogue`:
 * whether the form of an item or a warehouse opens for them (`reliefCatalogueShown`).
 */
export function upkeepAccess(me: Person, mode: 'api' | 'local', editsCatalogue: boolean): Record<UpkeepKind, boolean> {
  const sub = (s: string) => canOpenSub(me, 'sakuna', s);
  return {
    readiness: sub('centre-readiness'),
    ending: sub('centre-readiness'),
    teams: canReadDisasters(me),
    resources: sub('command-and-response'),
    contacts: sub('coordination-directory'),
    audiences: canManageAudiences(me, mode),
    preparedness: sub('barangay-preparedness'),
    stock: sub('relief-and-logistics'),
    catalogue: editsCatalogue && sub('relief-and-logistics') && can(me, 'sakuna', 'Relief & logistics', 'View'),
    followups: sub('advisories-and-alerts') && can(me, 'sakuna', 'Advisories & alerts', 'View'),
  };
}

/** The upkeep lists, read when the Upkeep part opens (not with every overview read) and again while it stays open (list-reader.ts). */
export class UpkeepReader extends ListReader<UpkeepKind, UpkeepRow> {
  private readonly access = inject(AccessService);
  private readonly ids = inject(BarangayIds);
  private readonly readinessApi = inject(CentreReadinessApi);
  private readonly profiles = inject(CentreProfilesApi);
  private readonly disasters = inject(DisastersApi);
  private readonly pinned = inject(PinnedDisasters);
  private readonly command = inject(CommandApi);
  private readonly coordination = inject(CoordinationApi);
  private readonly alerts = inject(AlertsApi);
  private readonly risk = inject(RiskProfileApi);
  private readonly stockApi = inject(ReliefStockApi);
  private readonly relief = inject(ReliefApi);
  private readonly config = inject(API_CONFIG);

  private readonly serverClock = inject(ServerClock);

  /** The Manila day the lists were read for, by the server's clock. */
  readonly today = signal(this.serverClock.today());

  constructor() {
    super(UPKEEP_KINDS);
  }
  protected allowed(): Record<UpkeepKind, boolean> {
    return upkeepAccess(
      this.access.current(),
      this.access.mode === 'local' ? 'local' : 'api',
      reliefCatalogueShown(this.access, this.config),
    );
  }
  protected who(): string {
    return this.access.current().id;
  }
  protected begin(now: number): void {
    this.today.set(this.serverClock.today(now));
  }
  protected readLists(s: AbortSignal, run: RunList<UpkeepKind, UpkeepRow>, on: (kind: UpkeepKind) => boolean): void {
    const now = this.serverClock.near();
    // Barangay id → name, for lists that name barangays by id. Without it those rows say "Not recorded" for the place.
    const names = this.ids
      .byName()
      .then((m) => new Map([...m].map(([name, id]) => [id, name])))
      .catch(() => new Map<string, string>());
    const day = (days: number) => manilaDay(now + days * DAY);
    const today = manilaDay(now);
    const centres = on('readiness') ? this.readReadiness(s, names, today, now) : null;
    if (centres) {
      run('readiness', () => centres);
      run('ending', async () => ({ rows: (await centres).ending }));
    }
    run('teams', () => this.readTeams(s, today));
    run('resources', () => this.readResources(s, names, today));
    run('contacts', () => this.readContacts(s, names, today, day(UPKEEP_DAYS.contacts)));
    run('audiences', () => this.readAudiences(s, names, day(UPKEEP_DAYS.audiences)));
    run('preparedness', () => this.readPreparedness(s, day(UPKEEP_DAYS.preparedness)));
    run('stock', () => this.readStock(s, names, day(UPKEEP_DAYS.stock)));
    run('catalogue', () => this.readCatalogue(s, names, now));
    run('followups', () => this.readFollowups(s, today, day(UPKEEP_DAYS.followups), now));
  }

  /**
   * A center that cannot take people now: no readiness, not approved yet, or an approval that no longer applies. And one that
   * still can, but whose approval ends within a day: said before check-in stops on the families at the door (25 Dec 2026).
   */
  private async readReadiness(s: AbortSignal, names: Promise<Map<string, string>>, today: string, now: number) {
    const centres: { id: string; name: string; barangay: string }[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const p = await this.readinessApi.centres('', cursor, s);
      centres.push(...p.items.map((c) => ({ id: c.id, name: c.name, barangay: bareBarangay(c.barangay ?? '') })));
      if (!p.next_cursor) break;
      cursor = p.next_cursor;
    }
    // Someone who sees every center (Super Admin) has no assignment list: the center profiles name them instead (a
    // closed center is not expected to take people).
    if (!centres.length) {
      const byId = await names;
      let c: string | undefined;
      for (let page = 0; page < 10; page++) {
        const p = await this.profiles.list(c, s);
        for (const m of p.items)
          if (m.state.profile.reported_status !== 'Closed')
            centres.push({ id: m.id, name: m.state.profile.name, barangay: byId.get(m.state.profile.barangay_id) ?? '' });
        if (!p.next_cursor) break;
        c = p.next_cursor;
      }
    }
    const want = centres.slice(0, UPKEEP_MAX_CENTRES);
    const views = await inBatches(want, 6, (c) =>
      this.readinessApi.get(c.id, s).then(
        (v) => [c, v] as const,
        () => [c, null] as const,
      ),
    );
    const rows: UpkeepRow[] = [];
    for (const [c, v] of views)
      // An approved center whose private details this person isn't shown is no center that can't take people (EC-4).
      if (v && !v.applicability.available && (!approvalCounts(v) || shutReasons(v).length))
        rows.push({
          key: 'readiness:' + c.id,
          kind: 'readiness',
          item: c.name,
          what: 'Not ready to take people · ' + readinessWhy(v),
          where: c.barangay ? barangayShort(c.barangay) : 'Not recorded',
          barangays: c.barangay ? [c.barangay] : [],
          due: today,
          link: ['/sakuna/centre-readiness', c.id],
        });
    // S6 (26 Dec 2026): the center stays open for others, so whoever needs another room is easily forgotten.
    for (const [c, v] of views)
      if (v?.applicability.available && centreAttentionText(v))
        rows.push({
          key: 'needs:' + c.id,
          kind: 'readiness',
          item: c.name,
          what: 'Someone inside needs another room, or a need recorded',
          where: c.barangay ? barangayShort(c.barangay) : 'Not recorded',
          barangays: c.barangay ? [c.barangay] : [],
          due: today,
          link: ['/sakuna/centre-readiness', c.id],
        });
    const ending: UpkeepRow[] = [];
    for (const [c, v] of views) {
      const ends = v?.applicability.available ? approvalEnds(v) : null;
      if (ends === null || ends > now + DAY) continue;
      ending.push({
        key: 'ending:' + c.id,
        kind: 'ending',
        item: c.name,
        what: 'Approval ends ' + dayTime(ends, now) + ' · check-in stops then unless it is approved again',
        where: c.barangay ? barangayShort(c.barangay) : 'Not recorded',
        barangays: c.barangay ? [c.barangay] : [],
        due: manilaDay(ends),
        link: ['/sakuna/centre-readiness', c.id],
      });
    }
    const unread = views.filter(([, v]) => !v).length,
      over = centres.length - want.length;
    const note = [
      over > 0 ? 'only the first ' + want.length + ' of ' + centres.length + ' centers were checked' : '',
      unread ? plural(unread, 'center’s readiness', 'centers’ readiness') + ' could not be read' : '',
    ]
      .filter(Boolean)
      .join('; ');
    return { rows, ending, note: note ? 'Centers not ready to take people: ' + note + '.' : '' };
  }

  /** For each open disaster, the centers in use or on standby that have no team or no leader. */
  private async readTeams(s: AbortSignal, today: string) {
    const open = await this.pinned.open();
    const all = await Promise.all(
      open.slice(0, 5).map((d) =>
        this.disasters.teams(d.id, s).then(
          (t) => ({ d, t, why: null as unknown }),
          (why: unknown) => ({ d, t: null, why }),
        ),
      ),
    );
    // None could be read: the list didn't answer. As an empty answer it took away the centers already on the screen.
    if (all.length && all.every((x) => !x.t)) throw all.at(-1)!.why;
    const rows: UpkeepRow[] = [];
    for (const { d, t } of all)
      for (const c of t?.centres ?? []) {
        if ((c.centre.status ?? '').toLowerCase() === 'closed') continue;
        const leader = c.team?.members.some((m) => m.role === 'leader');
        if (c.team && leader) continue;
        const b = bareBarangay(c.centre.barangay ?? '');
        rows.push({
          key: 'teams:' + d.id + ':' + c.centre.id,
          kind: 'teams',
          item: c.centre.name,
          what: (c.team ? 'No team leader for ' : 'No team for ') + d.name,
          where: b ? barangayShort(b) : 'Not recorded',
          barangays: b ? [b] : [],
          due: today,
          link: ['/sakuna/disasters', d.id, 'teams'],
        });
      }
    const missed = all.filter((x) => !x.t).length + Math.max(0, open.length - 5);
    return {
      rows,
      note: missed ? 'Centers with no team for an open disaster: ' + plural(missed, 'disaster', 'disasters') + ' could not be read.' : '',
    };
  }

  /** Response teams, vehicles and equipment never checked, or under maintenance or unavailable at their last check. */
  private async readResources(s: AbortSignal, names: Promise<Map<string, string>>, today: string) {
    const ctx = await this.command.context(s);
    const byId = new Map(ctx.barangays.map((b) => [b.id, b.name]));
    const seen = new Map<string, CommandResourceBundle>();
    let unread = 0,
      more = false;
    await inBatches(ctx.barangays, 6, async (b) => {
      try {
        let cursor: string | undefined;
        for (let page = 0; page < 4; page++) {
          const p = await this.command.resources(b.id, cursor, s);
          p.items.forEach((x) => seen.set(x.resource.id, x));
          if (!p.next_cursor) return;
          cursor = p.next_cursor;
        }
        more = true;
      } catch {
        unread++;
      }
    });
    const fallback = await names;
    const rows: UpkeepRow[] = [];
    for (const { resource: r } of seen.values()) {
      const rd = r.readiness;
      if (rd && rd.state === 'available') continue;
      const places = r.barangay_ids.map((id) => bareBarangay(byId.get(id) ?? fallback.get(id) ?? '')).filter(Boolean);
      rows.push({
        key: 'resources:' + r.id,
        kind: 'resources',
        item: r.name,
        what: !rd
          ? 'Never checked'
          : (rd.state === 'maintenance' ? 'Under maintenance' : 'Unavailable') + ' at its last check, ' + fmtDate(rd.checked_at),
        where:
          places.length === 1 ? barangayShort(places[0]) : places.length ? plural(places.length, 'barangay', 'barangays') : 'Not recorded',
        barangays: places,
        due: today,
        link: ['/sakuna/command-and-response/resource-edit', r.id],
      });
    }
    const note = [
      unread ? plural(unread, 'barangay', 'barangays') + ' could not be read' : '',
      more ? 'some barangays have more than were read' : '',
    ]
      .filter(Boolean)
      .join('; ');
    return { rows, note: note ? 'Teams and equipment to check: ' + note + '.' : '' };
  }

  /** Directory contacts whose check has run out or runs out within 30 days (the directory's "Check due in 30 days"). */
  private async readContacts(s: AbortSignal, names: Promise<Map<string, string>>, today: string, limit: string) {
    const all: CoordinationContact[] = [];
    let cursor: string | undefined,
      more = false;
    for (let page = 0; ; page++) {
      if (page === 6) {
        more = true;
        break;
      }
      const p = await this.coordination.list({ limit: 50, cursor }, s);
      all.push(...p.items);
      if (!p.next_cursor) break;
      cursor = p.next_cursor;
    }
    const byId = await names;
    const rows: UpkeepRow[] = [];
    for (const c of all) {
      // A withdrawn contact is no longer listed for anyone, so it needs no check.
      if (c.state.revoked_at) continue;
      const until = c.state.verification?.expires_at ? manilaDay(c.state.verification.expires_at) : '';
      // Not current (never checked, ran out, or changed since its check): due now, or since the day it ran out.
      const lapsed = !c.verification_current || !until || until < today;
      if (!lapsed && until > limit) continue;
      const places = c.state.data.barangay_ids.map((id) => byId.get(id) ?? '').filter(Boolean);
      // WA1 (25 Dec 2026): a change takes the check away and the contact out of the residents' app. "Never checked" was said
      // of a hospital's number corrected an hour before, and that residents had lost it was said nowhere.
      const what = c.state.verification
          ? lapsed
            ? 'Its check ran out'
            : 'Its check runs out'
          : (c.state.content_revision ?? 1) > 1
            ? 'Not checked since it was last changed'
            : 'Never checked',
        unseen = c.state.data.visibility === 'public' && !c.publication_current;
      rows.push({
        key: 'contacts:' + c.id,
        kind: 'contacts',
        item: c.state.data.name,
        what: what + (unseen ? ' · residents don’t see it' : ''),
        where:
          places.length === 1 ? barangayShort(places[0]) : places.length ? plural(places.length, 'barangay', 'barangays') : 'Whole LGU',
        barangays: places,
        due: lapsed ? (until && until < today ? until : today) : until,
        link: ['/sakuna/hotlines/verify', c.id],
      });
    }
    return { rows, note: more ? 'Contacts to check again: only the first ' + all.length + ' contacts were read.' : '' };
  }

  /** Advisory audiences (still in use) whose Valid until has passed or comes within 30 days. */
  private async readAudiences(s: AbortSignal, names: Promise<Map<string, string>>, limit: string) {
    const rows: UpkeepRow[] = [];
    const byId = await names;
    let cursor: string | undefined,
      more = false;
    for (let page = 0; ; page++) {
      if (page === 6) {
        more = true;
        break;
      }
      const p = await this.alerts.communities(cursor, s);
      for (const c of p.items) {
        if (!c.active) continue;
        const due = manilaDay(c.provenance.expires_at);
        if (!due || due > limit) continue;
        const b = byId.get(c.barangay_id) ?? '';
        rows.push({
          key: 'audiences:' + c.id,
          kind: 'audiences',
          item: c.name,
          what: 'Valid until ' + fmtDate(c.provenance.expires_at) + '; check its residents again',
          where: b ? barangayShort(b) : 'Not recorded',
          barangays: b ? [b] : [],
          due,
          link: ['/sakuna/advisories-and-alerts/audiences'],
        });
      }
      if (!p.next_cursor) break;
      cursor = p.next_cursor;
    }
    return { rows, note: more ? 'Advisory audiences ending: only the first 300 audiences were read.' : '' };
  }

  /** Barangay preparedness reviews that expired, or end within 30 days (the board's "Reviews ending in 30 days"). */
  private async readPreparedness(s: AbortSignal, limit: string) {
    const r = await this.risk.list(s);
    const me = this.access.current();
    const edit = can(me, 'sakuna', 'Barangay preparedness', 'Edit');
    const rows: UpkeepRow[] = r.items
      .filter((x) => (x.group === 'validated' || x.group === 'stale') && !!x.expires_on && x.expires_on <= limit)
      .map((x) => ({
        key: 'preparedness:' + x.barangay_id,
        kind: 'preparedness' as const,
        item: 'Barangay ' + bareBarangay(x.barangay),
        what: x.group === 'stale' ? 'Review expired; renew the assessment' : 'Review ends; renew the assessment',
        where: barangayShort(x.barangay),
        barangays: [bareBarangay(x.barangay)],
        due: x.expires_on!,
        // As the preparedness board's Renew: the edit page for someone who can edit, the barangay's page otherwise.
        link: ['/sakuna/barangay-preparedness', edit ? 'edit' : 'profile', x.barangay_id],
      }));
    return { rows };
  }

  /** Stock batches with a known expiry within 60 days (or past it) that still have something on hand. */
  private async readStock(s: AbortSignal, names: Promise<Map<string, string>>, limit: string) {
    const ctx = await this.stockApi.context(s);
    if (!ctx || !ctx.capabilities.view_inventory)
      return { rows: [], note: 'Stock expiring: the stock lists are not open to you here, or not available now.' };
    const byId = await names;
    const lots: StockLot[] = [];
    let unread = 0,
      more = false;
    await inBatches(ctx.warehouses.slice(0, 20), 4, async (w) => {
      try {
        let cursor: string | undefined;
        for (let page = 0; page < 6; page++) {
          const p = await this.stockApi.inventory(w.id, undefined, cursor, s);
          lots.push(...p.items);
          if (!p.next_cursor) return;
          cursor = p.next_cursor;
        }
        more = true;
      } catch {
        unread++;
      }
    });
    const rows: UpkeepRow[] = lots
      .filter((l) => l.expiry_kind === 'known' && !!l.expires_on && l.expires_on <= limit && amount(l.balance.on_hand) > 0)
      .map((l) => {
        const b = byId.get(l.warehouse.barangay_id) ?? '';
        return {
          key: 'stock:' + l.lot_id,
          kind: 'stock' as const,
          item: l.item.name + ' · batch ' + l.lot_code,
          what:
            'Expires ' +
            fmtDate(l.expires_on) +
            ' · ' +
            amount(l.balance.on_hand).toLocaleString('en-PH', { maximumFractionDigits: 3 }) +
            ' ' +
            l.unit.unit_code +
            ' on hand',
          where: l.warehouse.name,
          barangays: b ? [b] : [],
          due: l.expires_on!,
          link: ['/sakuna/relief-and-logistics/inventory', l.lot_id],
        };
      });
    const note = [
      unread ? plural(unread, 'warehouse', 'warehouses') + ' could not be read' : '',
      more || ctx.warehouses.length > 20 ? 'some warehouses have more batches than were read' : '',
    ]
      .filter(Boolean)
      .join('; ');
    return { rows, note: note ? 'Stock expiring: ' + note + '.' : '' };
  }

  /** N3 (25 Dec 2026): items and warehouses in use whose "Check again by" has passed or comes within 60 days. */
  private async readCatalogue(s: AbortSignal, names: Promise<Map<string, string>>, now: number) {
    const { due, unread, over } = await readCheckAgain(this.relief, now, s);
    const byId = await names;
    const rows = due.map((d): UpkeepRow => {
      const b = byId.get(d.barangay_id ?? '') ?? '';
      return {
        key: 'catalogue:' + d.id,
        kind: 'catalogue',
        item: d.name,
        what: checkAgainWords(d, now),
        where: d.kind === 'item' ? 'All warehouses' : b ? barangayShort(b) : 'Not recorded',
        barangays: b ? [b] : [],
        due: manilaDay(d.expires_at),
        link: ['/sakuna/relief-and-logistics/' + d.kind + 's'],
        query: { edit: d.id },
      };
    });
    const note = [unread ? unread + ' could not be read' : '', over ? 'only the first ' + CHECK_AGAIN_MAX + ' were checked' : '']
      .filter(Boolean)
      .join('; ');
    return { rows, note: note ? 'Items and warehouses to check again: ' + note + '.' : '' };
  }

  /**
   * Open follow-ups that are overdue or due within 7 days. Test matrix F1.3 (24 Dec 2026): on every advisory, not only
   * published ones: a withdrawn or replaced advisory's open follow-ups can still be completed, and an approved draft's
   * are made before it is published. The 30 most recently changed advisories are read.
   */
  private async readFollowups(s: AbortSignal, today: string, limit: string, now: number) {
    const published = await everyAdvisory(this.alerts, {}, s);
    const changed = (a: CanonicalAlert) => a.updated_at ?? a.published_at ?? '';
    const want = [...published].sort((a, b) => changed(b).localeCompare(changed(a))).slice(0, 30);
    let unread = 0;
    const tasks = await inBatches(want, 6, (a) =>
      this.alerts.tasks(a.id, undefined, s).then(
        (r) => r.items.map((t) => ({ a, t })),
        () => {
          unread++;
          return [];
        },
      ),
    );
    const rows: UpkeepRow[] = tasks
      .flat()
      .filter(({ t }) => t.state === 'open' && !!t.due_on && manilaDay(t.due_on) <= limit)
      .map(({ a, t }) => ({
        key: 'followups:' + t.id,
        kind: 'followups' as const,
        item: a.content.title,
        what: 'Follow-up' + (manilaDay(t.due_on) < today ? ' overdue' : ' due') + (t.action ? ': ' + t.action : ''),
        where: a.content.audience === 'municipality_public' ? 'Whole LGU' : 'Selected audiences',
        barangays: [],
        due: manilaDay(t.due_on),
        link: ['/sakuna/advisories-and-alerts/coverage', a.id],
        query: { step: 'Follow-up' },
      }));
    // Owner (28 Dec 2026): an advisory goes out first; a community it can't fully reach waits here until somebody creates
    // its follow-up, or the advisory ends. An older server names none.
    const toCreate = published
      .filter((a) => a.state === 'Published' && Date.parse(a.content.expires_at) > now)
      .flatMap((a) =>
        (a.publication?.followup_needed ?? []).map((n): UpkeepRow => ({
          key: 'followups:new:' + a.id + ':' + n.community_id,
          kind: 'followups',
          item: a.content.title,
          what: 'Follow-up to create: ' + plural(n.residents, 'resident', 'residents') + ' not reached',
          where: 'Selected audiences',
          barangays: [],
          due: today,
          link: ['/sakuna/advisories-and-alerts/coverage', a.id],
          query: { step: 'Follow-up', for: n.community_id },
        })),
      );
    rows.unshift(...toCreate);
    const over = published.length - want.length;
    const note = [
      unread ? plural(unread, 'advisory', 'advisories') + ' could not be read' : '',
      over > 0 ? 'only the 30 most recently changed advisories were read' : '',
    ]
      .filter(Boolean)
      .join('; ');
    return { rows, note: note ? 'Advisory follow-ups due: ' + note + '.' : '' };
  }
}

/** When this approval ends by itself: its own end, or the first of the checks it was approved on that runs out. Null for no end. */
function approvalEnds(v: RView): number | null {
  // While a newer version waits, the approval in force says when it ends itself (28 Dec 2026).
  const newer = !!v.in_force && v.declaration?.state !== 'approved',
    m = v.declaration?.material,
    used = new Set(newer ? [] : m?.evidence?.map((e) => e.id)),
    checks = (v.basis?.evidence ?? []).filter((e) => used.has(e.id)).map((e) => e.expires);
  const ends = [newer ? v.in_force!.expires : m?.expires, ...checks].map((x) => instant(x)).filter((t) => t !== null);
  return ends.length ? Math.min(...ends) : null;
}

/** Why a center can't take people now, in a few words. */
function readinessWhy(v: RView): string {
  const d = v.declaration;
  if (!d) return 'readiness not set up';
  // EC-4 (25 Dec 2026): one person's need, or a limit, stops check-in without ending the approval.
  if (centreStop(v)) return 'check-in is stopped for now';
  if (d.state === 'draft') return 'draft not sent for approval';
  if (d.state === 'submitted') return 'waiting for MDRRMO approval';
  if (d.state === 'changes_requested') return 'MDRRMO asked for changes';
  return 'approval no longer applies';
}

/** The rows a filter keeps: one barangay (rows for the whole LGU stay), and the Show choice. */
export function upkeepShown(rows: UpkeepRow[], barangay: string, show: string, today: string): UpkeepRow[] {
  const soon = manilaDay((instant(today) ?? Date.now()) + UPKEEP_DAYS.soon * DAY);
  return rows
    .filter((r) => !barangay || !r.barangays.length || r.barangays.includes(barangay))
    .filter((r) => (!show ? true : show === 'late' ? r.due <= today : show === 'soon' ? r.due > today && r.due <= soon : r.kind === show))
    .sort((a, b) => a.due.localeCompare(b.due) || a.kind.localeCompare(b.kind) || a.item.localeCompare(b.item));
}

/** The upkeep list on the overview: one card, sorted by due date, ten rows a page, each row opening its page. */
@Component({
  selector: 'app-sakuna-upkeep',
  imports: [OverviewBlock, RouterLink, Pager],
  host: { style: 'display: contents' },
  template: `
    <app-overview-block heading="Upkeep list" span="full" subject="Upkeep lists" [state]="state()" [notes]="notes()" [filteredOut]="filteredOut()"
      aside="Soonest first" [emptyText]="emptyText()" (retry)="reader().retry()">
      <span head class="show"><label>Show
        <select (change)="setShow($any($event.target).value)">
          <option value="" [selected]="show() === ''">Everything{{ tally('') }}</option>
          <option value="late" [selected]="show() === 'late'">Overdue or due today{{ tally('late') }}</option>
          <option value="soon" [selected]="show() === 'soon'">Due in the next 30 days{{ tally('soon') }}</option>
          @for (k of reader().kinds(); track k.key) { <option [value]="k.key" [selected]="show() === k.key">{{ k.label }}{{ tally(k.key) }}</option> }
        </select></label></span>
      @if (paged().rows.length) {
        <div class="scroll-x fit" tabindex="0" role="region" aria-label="Upkeep list; scroll sideways for every column"><table class="as-cards up">
          <caption class="sr-only">Upkeep due, soonest first</caption>
          <thead><tr><th scope="col">Item</th><th scope="col">What is due</th><th scope="col">Where</th><th scope="col">Due</th><th scope="col"><span class="sr-only">Open</span></th></tr></thead>
          <tbody>@for (r of paged().rows; track r.key) {
            <tr><td><span class="nm"><span class="it">{{ r.item }}</span><span class="kw">{{ word(r) }}</span></span></td>
              <td data-label="What is due">{{ r.what }}</td><td data-label="Where">{{ r.where }}</td>
              <td data-label="Due">@if (due(r); as d) { @if (d.tone) { <span [class]="'pill plain ' + d.tone">{{ d.text }}</span> } @else { {{ d.text }} } }</td>
              <td class="act"><a class="btn small" [routerLink]="r.link" [queryParams]="r.query ?? null" [attr.aria-label]="'Open ' + r.item">Open</a></td></tr>
          }</tbody>
        </table></div>
        <app-pager [total]="shown().length" [(page)]="page" label="Pages of the upkeep list" />
      }
      @if (reader().loading().length && state() !== 'loading') { <p class="muted" role="status">Still reading: {{ stillReading() }}.</p> }
      @if (reader().failed() && state() !== 'error') { <button type="button" class="btn small again" (click)="reader().retry()">Try again</button> }
    </app-overview-block>
  `,
  styles: `
    .show label { display: inline-flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--muted); }
    .show select { min-height: var(--ctl-sm); max-width: 100%; padding: 0 var(--s-2); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); color: var(--ink); font: inherit; font-size: var(--fs-sm); }
    .up { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); }
    .up th { text-align: left; font-size: var(--fs-xs); font-weight: 500; color: var(--muted); padding: var(--s-1) var(--s-2); }
    .up td { text-align: left; padding: var(--s-2); border-top: 1px solid var(--slate-50); color: var(--text); vertical-align: top; }
    .up .nm { display: flex; flex-direction: column; gap: var(--s-0); }
    .up .it { font-weight: 500; color: var(--ink); }
    .up .kw { font-size: var(--fs-xs); color: var(--muted); }
    .up td.act { text-align: right; white-space: nowrap; }
    .again { align-self: flex-start; }
  `,
})
export class SakunaUpkeepList {
  readonly reader = input.required<UpkeepReader>();
  /** The overview's barangay filter (a bare name), or '' for all. */
  readonly barangay = input('');
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  /** `?show=` keeps the choice in the address, so a key figure above can open the list on it, and Back returns to it. */
  protected readonly show = toSignal(this.route.queryParamMap.pipe(map((m) => m.get('show') ?? '')), {
    initialValue: this.route.snapshot?.queryParamMap?.get('show') ?? '',
  });
  protected readonly page = signal(0);
  constructor() {
    // A new choice starts on the first page (an effect: a computed never writes).
    effect(() => {
      this.show();
      this.barangay();
      untracked(() => this.page.set(0));
    });
    // Left open, the lists are read again every few minutes (O2, 25 Dec 2026).
    effect((onCleanup) => {
      const reader = this.reader();
      untracked(() => onCleanup(reader.watch()));
    });
  }
  protected readonly shown = computed(() => upkeepShown(this.reader().rows(), this.barangay(), this.show(), this.reader().today()));
  protected readonly paged = computed(() => pageOf(this.shown(), this.page()));
  protected readonly filteredOut = computed(
    () => !this.shown().length && !!this.reader().rows().length && !this.reader().unread(this.show()),
  );
  protected readonly notes = computed(() => this.reader().notes());
  protected readonly emptyText = computed(() =>
    this.reader().unread(this.show())
      ? 'This list is not read yet.'
      : this.reader().loading().length || this.reader().failed()
        ? 'Nothing is due in the lists read so far.'
        : 'Nothing is due in the lists under Show.',
  );
  protected readonly state = computed<BlockState>(() => {
    const r = this.reader(),
      kinds = r.kinds();
    if (!kinds.length) return 'denied';
    if (r.loading().length === kinds.length && !r.rows().length) return 'loading';
    if (kinds.every((k) => r.states()[k.key]?.state === 'error')) return 'error';
    return this.shown().length ? 'ok' : 'empty';
  });
  protected tally(show: string): string {
    return this.reader().tally(show, upkeepShown(this.reader().rows(), this.barangay(), show, this.reader().today()).length);
  }
  protected word(r: UpkeepRow): string {
    return KIND[r.kind].word;
  }
  protected due(r: UpkeepRow) {
    return dueWords(r.due, this.reader().today());
  }
  protected stillReading(): string {
    return this.reader()
      .loading()
      .map((k) => k.label.toLowerCase())
      .join(', ');
  }
  protected setShow(v: string) {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { show: v || null },
      queryParamsHandling: 'merge',
      state: { ovOwn: true },
    });
  }
}
