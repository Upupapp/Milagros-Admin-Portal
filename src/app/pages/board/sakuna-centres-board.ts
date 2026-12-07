import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { CentreProfilesApi, ManagedCentre, normalizedReportedServices } from '../../core/centre-profiles-api';
import { CentreReadinessApi, RTotals } from '../../core/centre-readiness-api';
import { tabByKey } from '../../core/nav';
import { printSheet } from '../../core/print';
import { Icon } from '../../core/ui';
import { ListState } from '../live/live-bits';
import { PageFrame } from '../page-frame';
import { BOARD_STYLES, BoardTabs } from './board-kit';
import { SAKUNA_BOARD_STYLES, groupChips } from './sakuna-chips';
import { num } from '../../core/money';

/** The server's centre statuses, in the order the filter shows them. */
const STATUSES = ['Open', 'Standby', 'Full', 'Closed'] as const;
const STATUS_TONE: Record<string, string> = { Open: 'green', Standby: 'blue', Full: 'rose', Closed: 'slate' };
/** At most this many centre readiness records are read for the occupancy (one call each). */
const MAX_COUNTS = 40;

interface Card {
  id: string;
  name: string;
  barangay: string;
  status: string;
  capacity: number | null;
  /** The profile's manager and contact, as staff recorded them (blank when not recorded). */
  contact: string;
  /** From the centre's readiness record; null when the person cannot read it or it has none. */
  counts: RTotals | null;
  services: number;
  sample: boolean;
}

/**
 * FE-01 Sakuna › Evacuation centres board (API builds; `centresEntryGuard` still decides who lands here). The centres
 * are the managed centre profiles (`GET /staff/centre-profiles`, reported status, capacity and services); the people
 * inside and the places held come from each centre's readiness record (`GET /staff/centre-readiness/:id`) when the
 * person holds Centre readiness. A centre without one says so; nothing is estimated.
 */
@Component({
  selector: 'app-sakuna-centres-board',
  imports: [PageFrame, BoardTabs, RouterLink, Icon, ListState],
  template: `
    <app-page-frame [tab]="tab" active="evacuation-centres" title="Evacuation centers" [board]="true" [live]="true" icon="building" [desc]="desc()">
      @if (canUpload()) { <a inBanner class="btn light" routerLink="/sakuna/evacuation-centres/intake/bulk"><app-icon name="doc" [size]="16" />Upload center profiles</a> }
      @if (canCheckIn()) { <a inBanner class="btn light" routerLink="/sakuna/evacuee-monitoring/checkin"><app-icon name="qr" [size]="16" />Check in a family</a> }
      @if (!loading() && !error()) { <button inBanner type="button" class="btn light" [disabled]="counting()" (click)="print()"><app-icon name="doc" [size]="16" />Print list</button> }
      <div bannerAside class="meter" role="group" aria-label="Places used">
        <div class="mtop"><span>Places used</span>@if (totals().known) { <b>{{ fmt(totals().present) }}</b><span>of {{ fmt(totals().capacity) }}</span> } @else { <b>–</b> }</div>
        <span class="mbar" aria-hidden="true"><i class="used" [style.width.%]="totals().usedPct"></i><i class="held" [style.width.%]="totals().heldPct"></i></span>
        <div class="mfoot">@if (totals().known) { <span>{{ fmt(totals().families) }} families</span><span>{{ fmt(totals().reserved) }} places held for arrivals</span> } @else { <span>{{ totals().why }}</span> }</div>
      </div>
    </app-page-frame>
    <app-board-tabs label="Evacuation centers sections" [tabs]="chips()" [selected]="'/sakuna/evacuation-centres'" />
    <div class="bhead">
      <div class="seg" role="group" aria-label="Filter by status">
        <button type="button" [class.on]="status() === ''" [attr.aria-pressed]="status() === ''" (click)="status.set('')">All <span class="n">{{ cards().length }}</span></button>
        @for (s of statuses; track s) {
          <button type="button" [class.on]="status() === s" [attr.aria-pressed]="status() === s" (click)="status.set(s)">{{ s }} <span class="n">{{ countOf(s) }}</span></button>
        }
      </div>
      <div class="seg" role="group" aria-label="Sort">
        <button type="button" [class.on]="sort() === 'full'" [attr.aria-pressed]="sort() === 'full'" (click)="sort.set('full')">Fullest first</button>
        <button type="button" [class.on]="sort() === 'name'" [attr.aria-pressed]="sort() === 'name'" (click)="sort.set('name')">A to Z</button>
      </div>
    </div>
    @if (countsNote()) { <p class="notice warn" role="status">{{ countsNote() }}</p> }
    <app-list-state [loading]="loading()" [error]="error()" [count]="shown().length" what="evacuation centers"
      [empty]="status() ? 'No center has this status.' : 'No center profiles yet. Centers added under Center profiles show up here.'" (retry)="load()" />
    <div class="grid" [attr.aria-busy]="loading()">
      @for (c of shown(); track c.id) {
        <article class="ccard">
          <div class="chead">
            <div class="cname"><h2><a [routerLink]="['/sakuna/evacuation-centres/profile', c.id]">{{ c.name }}</a></h2>
              <p class="bnote">{{ c.barangay || 'Barangay not recorded' }} · {{ c.sample ? 'Sample record' : c.counts ? 'People checked in' : 'Reported by staff' }}</p></div>
            <div class="tags"><span [class]="'tag tone-' + tone(c.status)">{{ c.status }}</span><span [class]="'tag tone-' + bandTone(c)">{{ band(c) }}</span></div>
          </div>
          <span class="cbar" aria-hidden="true"><i [class]="'used tone-' + bandTone(c)" [style.width.%]="usedPct(c)"></i><i class="held" [style.width.%]="heldPct(c)"></i></span>
          <p class="facts">
            <!-- UI review FE-07 (3 Dec 2026): a centre with no count says so once, not as a row of dashes. -->
            @if (c.counts) {
              <span><b>{{ c.capacity ? pct(c) + '%' : '–' }}</b> used</span>
              <span><b>{{ fmt(c.counts.present) }}</b> / {{ c.capacity ? fmt(c.capacity) : 'Unknown' }} people</span>
              <span><b>{{ fmt(c.counts.present_families) }}</b> families</span>
            } @else {
              <span class="muted">No count reported yet</span>
            }
            <span><b>{{ c.services }}</b>/9 services</span>
          </p>
        </article>
      }
    </div>
    <p class="bnote">The hatched part of each bar is places held for families on their way.</p>
  `,
  styles:
    BOARD_STYLES +
    SAKUNA_BOARD_STYLES +
    `
    .meter { flex: 0 1 320px; min-width: 0; display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3) var(--s-4); border-radius: var(--r-lg); background: var(--on-brand-soft); border: 1px solid var(--on-brand-line); color: var(--white); }
    .mtop { display: flex; align-items: baseline; gap: var(--s-2); font-size: var(--fs-xs); }
    .mtop span:first-child { flex: 1; opacity: .85; }
    .mtop b { font-size: var(--fs-2xl); font-weight: 600; letter-spacing: -.4px; font-variant-numeric: tabular-nums; }
    .mbar { display: flex; height: var(--s-2); border-radius: var(--r-pill); background: var(--on-brand-line); overflow: hidden; }
    .mbar .used { background: var(--gold); }
    .mbar .held { background: repeating-linear-gradient(135deg, var(--gold) 0 3px, transparent 3px 6px); }
    .mfoot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--s-1) var(--s-3); font-size: var(--fs-xs); opacity: .85; }
    @media (max-width: 480px) { .meter { flex: 1 1 100%; } }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 420px), 1fr)); gap: var(--s-3); }
    .ccard { display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-4); border-radius: var(--r-xl); background: var(--white); border: 1px solid var(--line); box-shadow: var(--shadow-sm); min-width: 0; }
    .chead { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--s-2); }
    .cname { min-width: 0; flex: 1 1 200px; }
    .cname h2 { font-size: var(--fs-md); font-weight: 600; }
    .cname a { color: var(--ink); text-decoration: none; } .cname a:hover { color: var(--brand-700); text-decoration: underline; }
    .tags { display: flex; flex-wrap: wrap; gap: var(--s-1); align-items: flex-start; }
    .cbar { display: flex; height: var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; }
    .cbar .used.tone-green { background: var(--green); } .cbar .used.tone-gold { background: var(--gold); } .cbar .used.tone-rose { background: var(--rose); } .cbar .used.tone-slate { background: var(--slate); }
    .cbar .held { background: repeating-linear-gradient(135deg, var(--gold) 0 3px, transparent 3px 6px); }
    .facts { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-4); margin: 0; font-size: var(--fs-sm); color: var(--muted); }
    .facts b { color: var(--ink); font-weight: 500; font-variant-numeric: tabular-nums; }
  `,
})
export class SakunaCentresBoard {
  private readonly access = inject(AccessService);
  private readonly profiles = inject(CentreProfilesApi);
  private readonly readiness = inject(CentreReadinessApi);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly statuses = STATUSES;

  protected readonly cards = signal<Card[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly countsNote = signal('');
  /** The people inside are still being read: printing waits for them. */
  protected readonly counting = signal(false);
  protected readonly status = signal('');
  protected readonly sort = signal<'full' | 'name'>('full');
  private epoch = 0;
  private abort: AbortController | null = null;

  protected readonly chips = computed(() =>
    groupChips('evacuation-centres', this.access.current(), { '/sakuna/evacuation-centres': this.loading() ? null : this.cards().length }),
  );
  protected readonly canCheckIn = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'evacuee-monitoring') &&
      can(this.access.current(), 'sakuna', 'Evacuee monitoring', 'Check in'),
  );
  /** QA (1 Dec 2026): the centre profile upload, for people who may import centre profiles (the upload page's own rule). */
  protected readonly canUpload = computed(() => {
    const p = this.access.current();
    return (
      !this.access.viewingAs() &&
      canOpenSub(p, 'sakuna', 'centre-profiles') &&
      ['View', 'Import centre profiles', 'Edit centre profiles', 'View centre private'].every((a) => can(p, 'sakuna', 'Centre profiles', a))
    );
  });
  private readonly canCount = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'centre-readiness') && can(this.access.current(), 'sakuna', 'Centre readiness', 'View'),
  );

  protected readonly shown = computed(() => {
    const s = this.status();
    const list = this.cards().filter((c) => !s || c.status === s);
    return [...list].sort(
      this.sort() === 'name'
        ? (a, b) => a.name.localeCompare(b.name)
        : (a, b) => this.ratio(b) - this.ratio(a) || a.name.localeCompare(b.name),
    );
  });
  /** The banner meter: only centres with both a capacity and a readiness count are added up. */
  protected readonly totals = computed(() => {
    const known = this.cards().filter((c) => c.counts && c.capacity);
    const present = known.reduce((n, c) => n + c.counts!.present, 0),
      reserved = known.reduce((n, c) => n + c.counts!.reserved, 0);
    const families = known.reduce((n, c) => n + c.counts!.present_families, 0),
      capacity = known.reduce((n, c) => n + (c.capacity ?? 0), 0);
    const why = this.loading()
      ? 'Loading…'
      : !this.canCount()
        ? 'People inside are counted under Center readiness, which your access does not include.'
        : 'No center has a readiness count yet.';
    return {
      known: known.length > 0,
      present,
      reserved,
      families,
      capacity,
      usedPct: capacity ? Math.min(100, (present / capacity) * 100) : 0,
      heldPct: capacity ? Math.min(100 - Math.min(100, (present / capacity) * 100), (reserved / capacity) * 100) : 0,
      why,
    };
  });
  protected readonly desc = computed(() => {
    const all = this.cards(),
      open = all.filter((c) => c.status === 'Open').length,
      t = this.totals();
    if (!all.length) return 'The evacuation centers on record, how full each one is and which services it reports.';
    const lead = (open === 1 ? '1 center is' : open + ' centers are') + ' reported open';
    return t.known
      ? lead +
          ' with ' +
          this.fmt(t.present) +
          ' people inside and ' +
          this.fmt(Math.max(0, t.capacity - t.present - t.reserved)) +
          ' places left in the centers with a count.'
      : lead + ' out of ' + all.length + ' on record.';
  });

  constructor() {
    effect(() => {
      this.access.current();
      this.access.signedIn();
      this.access.scopeFilter();
      untracked(() => void this.load());
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.abort?.abort();
    });
  }

  async load() {
    const epoch = ++this.epoch;
    this.abort?.abort();
    const abort = (this.abort = new AbortController());
    this.loading.set(true);
    this.error.set('');
    this.countsNote.set('');
    try {
      const [rows, refs] = await Promise.all([
        this.allProfiles(abort.signal),
        this.profiles.barangays(abort.signal).catch(() => ({ items: [] as { id: string; name: string }[] })),
      ]);
      if (epoch !== this.epoch) return;
      const names = new Map(refs.items.map((b) => [b.id, b.name]));
      const scope = this.access.scopeFilter();
      const cards = rows.map((r) => this.card(r, names)).filter((c) => scope === 'ALL' || c.barangay === scope);
      this.cards.set(cards);
      this.loading.set(false);
      if (this.canCount() && cards.length) {
        this.counting.set(true);
        await this.loadCounts(epoch, abort.signal);
      }
    } catch (e) {
      if (epoch !== this.epoch || abort.signal.aborted) return;
      this.cards.set([]);
      this.error.set(e instanceof ApiError && e.status === 403 ? 'Your access does not include the center profiles.' : describeError(e));
    } finally {
      if (epoch === this.epoch) {
        this.loading.set(false);
        this.counting.set(false);
      }
    }
  }

  private async allProfiles(signal: AbortSignal) {
    const out: ManagedCentre[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const p = await this.profiles.list(cursor, signal);
      out.push(...p.items);
      if (!p.next_cursor) break;
      cursor = p.next_cursor;
    }
    return out;
  }

  /** People inside and places held, from the readiness records of the centres assigned to this person. */
  private async loadCounts(epoch: number, signal: AbortSignal) {
    try {
      const ids = new Set<string>();
      let cursor: string | undefined;
      for (let page = 0; page < 5; page++) {
        const p = await this.readiness.centres('', cursor, signal);
        p.items.forEach((c) => ids.add(c.id));
        if (!p.next_cursor) break;
        cursor = p.next_cursor;
      }
      const want = this.cards()
        .filter((c) => ids.has(c.id))
        .slice(0, MAX_COUNTS);
      const got = await Promise.all(
        want.map(async (c) => {
          try {
            return [c.id, (await this.readiness.get(c.id, signal)).basis?.counts ?? null] as const;
          } catch {
            return [c.id, null] as const;
          }
        }),
      );
      if (epoch !== this.epoch) return;
      const by = new Map(got);
      this.cards.update((all) => all.map((c) => (by.get(c.id) ? { ...c, counts: by.get(c.id)! } : c)));
      const missing = this.cards().length - got.filter(([, n]) => !!n).length;
      if (missing > 0 && got.some(([, n]) => !!n))
        this.countsNote.set(
          missing === 1
            ? '1 center has no readiness count, so it is left out of the places used.'
            : missing + ' centers have no readiness count, so they are left out of the places used.',
        );
    } catch (e) {
      if (epoch === this.epoch && !signal.aborted) this.countsNote.set('The people inside could not be read. ' + describeError(e));
    }
  }

  private card(r: ManagedCentre, names: Map<string, string>): Card {
    const p = r.state.profile,
      svc = normalizedReportedServices(p.reported_services);
    return {
      id: r.id,
      name: p.name,
      barangay: names.get(p.barangay_id) ?? '',
      status: p.reported_status,
      capacity: p.reported_capacity && p.reported_capacity > 0 ? p.reported_capacity : null,
      counts: null,
      contact: [p.manager, p.contact]
        .map((x) => (x ?? '').trim())
        .filter(Boolean)
        .join(' · '),
      services: Object.values(svc).filter((v) => v === 'available').length,
      sample: r.state.sample_origin,
    };
  }

  /** FE-27: the centres shown (this status filter and order) as an A4 list. */
  protected print() {
    const s = this.status();
    printSheet({
      title: 'Evacuation centers',
      by: this.access.current().role,
      empty: s ? 'No center has this status.' : 'No center profiles yet.',
      lines: [(s ? 'Status: ' + s + ' · ' : '') + this.shown().length + (this.shown().length === 1 ? ' center' : ' centers')],
      heads: ['Center', 'Barangay', 'Status', 'Capacity', 'Present now', 'Contact'],
      rows: this.shown().map((c) => [
        c.name + (c.sample ? ' (sample record)' : ''),
        c.barangay || 'Not recorded',
        c.status,
        c.capacity ? this.fmt(c.capacity) : 'Unknown',
        c.counts
          ? this.fmt(c.counts.present) +
            ' people, ' +
            this.fmt(c.counts.present_families) +
            (c.counts.present_families === 1 ? ' family' : ' families')
          : 'Not counted',
        c.contact || 'Not recorded',
      ]),
    });
  }

  private ratio(c: Card) {
    return c.counts && c.capacity ? c.counts.present / c.capacity : -1;
  }
  protected pct(c: Card) {
    return Math.round(this.ratio(c) * 100);
  }
  protected usedPct(c: Card) {
    return c.counts && c.capacity ? Math.min(100, (c.counts.present / c.capacity) * 100) : 0;
  }
  protected heldPct(c: Card) {
    return c.counts && c.capacity ? Math.min(100 - this.usedPct(c), (c.counts.reserved / c.capacity) * 100) : 0;
  }
  protected band(c: Card) {
    if (!c.capacity) return 'No capacity on record';
    if (!c.counts) return 'Not counted';
    const r = this.ratio(c);
    return r > 0.9 ? 'Over 90%' : r >= 0.7 ? '70 to 90%' : 'Under 70%';
  }
  protected bandTone(c: Card) {
    if (!c.capacity || !c.counts) return 'slate';
    const r = this.ratio(c);
    return r > 0.9 ? 'rose' : r >= 0.7 ? 'gold' : 'green';
  }
  protected tone(s: string) {
    return STATUS_TONE[s] ?? 'slate';
  }
  protected countOf(s: string) {
    return this.cards().filter((c) => c.status === s).length;
  }
  protected fmt(n: number) {
    return num(n);
  }
}
