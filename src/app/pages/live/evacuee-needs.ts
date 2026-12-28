import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { BarangayIds } from '../../core/incident-register-api';
import { plural, reasonText } from '../../core/overview';
import { CentreAnalytics, SakunaAnalyticsApi, SupportNeeds, blockState, last90, newField, usable } from '../../core/sakuna-analytics-api';
import { ServerClock } from '../../core/server-clock';
import { KpiCard } from '../kpi-card';
import { BOARD_STYLES } from '../board/board-kit';
import { num } from '../../core/money';

const fmt = (n: number) => num(n);
const VULNERABILITY = '/residents/household-vulnerability';
const EVACUEES = '/sakuna/evacuee-monitoring';
/** The needs that are groups on the families list's Group filter (FI-51). */
const GROUPS = ['senior', 'pwd', 'pregnant', 'infant'];

/**
 * Board 4 (owner, 30 Nov 2026) on Evacuee monitoring: four figures for the centres now, the recorded support needs of
 * the families checked in (from `GET /staff/sakuna-analytics/evacuation-centres`, `support_needs`), and the needs per
 * centre. This page lists family identities, not who is in a centre, so a need opens the vulnerability registry:
 * assisted evacuation on its own filter, the others on the registry. An older server says it needs the latest one.
 */
@Component({
  selector: 'app-evacuee-needs',
  imports: [RouterLink, KpiCard],
  template: `
    <section class="tiles4 kpirow" aria-label="Centers now" [attr.aria-busy]="busy()">
      @for (t of tiles(); track t.label) {
        <app-kpi-card class="fig" [label]="t.label" [icon]="t.icon" [tone]="t.tone" [value]="t.value" [say]="t.say" [note]="t.note" [chart]="false" [link]="t.link" [query]="t.query" />
      }
    </section>
    @if (!needsHidden()) {
    <section class="bcard" aria-labelledby="en-h">
      <div class="bhead"><h2 id="en-h">Family support needs</h2>@if (needs(); as n) { <span class="bnote">Recorded needs of the {{ families(n.families_sheltered) }} in the centers · a family can have more than one</span> }@if (registry() && needTiles().length) { <a class="more" [routerLink]="registry()">Open the vulnerability registry</a> }</div>
      @if (error()) {
        <p class="bempty" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></p>
      } @else if (busy() && !reply()) {
        <p class="bempty" role="status">Loading the families’ needs…</p>
      } @else if (needsNote()) {
        <p class="bempty" role="status">{{ needsNote() }}</p>
      } @else if (needs(); as n) {
        @if (needTiles().length) {
          <ul class="needs">@for (t of needTiles(); track t.key) {
            <li>@if (t.link) {
                <a [routerLink]="t.link" [queryParams]="t.query"><span class="l">{{ t.label }}</span><b>{{ fmtN(t.families) }}</b><span class="tr" aria-hidden="true"><i [style.width.%]="t.pct"></i></span></a>
              } @else {
                <div><span class="l">{{ t.label }}</span><b>{{ fmtN(t.families) }}</b><span class="tr" aria-hidden="true"><i [style.width.%]="t.pct"></i></span></div>
              }</li>
          }</ul>
        } @else { <p class="bempty">No needs are recorded for the families in the centers.</p> }
        @if (centreRows().length) {
          <div class="scroll-x" tabindex="0" role="region" aria-label="Needs per center; scroll sideways for every column"><table class="blist pc as-cards wide"><caption class="sr-only">Needs per center</caption>
            <thead><tr><th scope="col">Center</th><th scope="col" class="r">{{ capacityNote() ? 'Present' : 'Present / capacity' }}</th><th scope="col" class="r">Families</th>@for (k of needCols(); track k.key) { <th scope="col" class="r">{{ k.label }}</th> }</tr></thead>
            <tbody>@for (c of centreRows(); track c.id) {
              <tr><td>@if (c.link) { <a class="t" [routerLink]="c.link.path" [queryParams]="c.link.query">{{ c.name }}</a> } @else { <span class="t">{{ c.name }}</span> }@if (c.barangay) { <span class="s">Brgy. {{ c.barangay }}</span> }</td><td class="r" [attr.data-label]="capacityNote() ? 'Present' : 'Present / capacity'">{{ c.present }}</td><td class="r" data-label="Families">{{ c.families }}</td>
                @for (k of needCols(); track k.key) { <td class="r" [attr.data-label]="k.label">{{ c.needs[k.key] ?? 0 }}</td> }</tr>
            }</tbody>
          </table></div>
          @if (capacityNote()) { <p class="bnote">{{ capacityNote() }}</p> }
        }
        @if (unrecorded()) { <p class="bnote">Needs come from each family’s vulnerability record · families without a record count as not recorded ({{ fmtN(unrecorded()) }})</p> }
      }
    </section>
    }
  `,
  styles:
    BOARD_STYLES +
    `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .tiles4 { --kpi-h: 117.3px; }
    .needs { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); gap: var(--s-2); }
    .needs li > a, .needs li > div { display: flex; flex-direction: column; gap: var(--s-1); height: 100%; padding: var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); color: var(--text); text-decoration: none; font-size: var(--fs-sm); }
    .needs li > a:hover { background: var(--brand-wash); border-color: var(--brand-200); }
    .needs b { font-size: var(--fs-xl); font-weight: 600; color: var(--ink); font-variant-numeric: tabular-nums; }
    .needs .tr { display: block; height: 6px; border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; } .needs .tr i { display: block; height: 100%; background: var(--brand); border-radius: var(--r-pill); }
    .bhead .more { font-size: var(--fs-sm); color: var(--brand-700); font-weight: 500; }
    /* 29 Dec 2026: the names of the columns wrap; on one line the last ones stood outside the card. */
    .pc td.r { font-variant-numeric: tabular-nums; white-space: nowrap; } .pc th.r { vertical-align: bottom; }
    .pc tbody tr { cursor: default; }
  `,
})
export class EvacueeNeeds {
  private readonly access = inject(AccessService);
  private readonly api = inject(SakunaAnalyticsApi);
  private readonly ids = inject(BarangayIds);
  private readonly serverClock = inject(ServerClock);
  protected readonly reply = signal<CentreAnalytics | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private epoch = 0;
  protected fmtN(n: number) {
    return fmt(n);
  }

  private readonly managed = computed(() => usable(this.reply()?.managed));
  private readonly roster = computed(() => usable(this.reply()?.roster));
  private readonly needsSrc = computed(() =>
    newField<SupportNeeds>(this.reply(), 'support_needs', ['roster', 'managed'], this.reply()?.support_needs_reason),
  );
  /** Without "View evacuee needs" the server sends none (NEEDS_NOT_GRANTED): the needs are left out, never a dead state. */
  protected readonly needsHidden = computed(() => !!this.needsSrc()?.reasons.includes('NEEDS_NOT_GRANTED'));
  protected readonly needs = computed(() => {
    const s = this.needsSrc();
    return s && (s.status === 'available' || s.status === 'partial') ? s.data : null;
  });
  /** Why the needs can't be shown: an older server, or a block the person can't read (never a zero). */
  protected readonly needsNote = computed(() => {
    const s = this.needsSrc();
    if (!s || this.needs()) return '';
    return 'Family support needs are not shown: ' + (s.reasons.map(reasonText).join('; ') || 'not in your access') + '.';
  });
  /**
   * A figure's place while the first read is on its way stays blank (the row is aria-busy): E2E round 9 (11 Dec 2026), the
   * evacuees page read "Loading…" in every figure beside "Loading the families’ needs…". The needs card below says it once.
   */
  private num(field: string): { value: string; say: string } {
    const s = newField<number>(this.reply(), field, ['roster', 'managed']);
    if (!this.reply()) return { value: '', say: this.error() ? 'Could not load' : '' };
    if (s?.data !== null && s?.data !== undefined && typeof s.data === 'number') return { value: fmt(s.data), say: '' };
    if (field === 'families_sheltered' && typeof this.managed()?.present_families === 'number')
      return { value: fmt(this.managed()!.present_families!), say: '' };
    return { value: '', say: s?.reasons.includes('NEEDS_LATEST_SERVER') ? 'Not available' : 'Not in your access' };
  }
  protected readonly tiles = computed(() => {
    const m = this.managed(),
      r = this.roster(),
      loading = !this.reply();
    const wait = loading ? (this.error() ? 'Could not load' : '') : 'Not in your access';
    const open = this.num('open_centres'),
      fam = this.num('families_sheltered');
    const people = r ? { value: fmt(r.present_people), say: '' } : { value: '', say: wait };
    const left =
      m && m.capacity_residual_people !== null
        ? { value: fmt(m.capacity_residual_people), say: '' }
        : { value: '', say: m ? 'Not recorded' : !loading && blockState(this.reply()?.managed) === 'unavailable' ? 'Not available' : wait };
    const latest = 'This needs the latest server';
    // Staff of a barangay read their own barangay's figures; without its name they read as the whole town's.
    const mine = this.access.current().scope,
      own = Array.isArray(mine) && mine.length ? (mine.length === 1 ? mine[0]! : 'your barangays') : '';
    const inside = canOpenSub(this.access.current(), 'sakuna', 'evacuee-monitoring')
      ? { link: EVACUEES as string | null, query: { status: 'inside' } as Record<string, string> | null }
      : { link: null, query: null };
    return [
      {
        label: 'Centers in use',
        icon: 'home',
        tone: 'tone-brand-soft',
        ...open,
        note: open.say === 'Not available' ? latest : own ? 'With people checked in, in ' + own : 'With people checked in',
        // FI-19 (24 Dec 2026): the centers with people inside, as counted (the board's ?status=in-use). The board opens
        // with Center profiles only (centresEntryGuard; live run H2.ADM.2, 25 Dec 2026).
        link: canOpenSub(this.access.current(), 'sakuna', 'centre-profiles') ? '/sakuna/evacuation-centres' : null,
        query: { status: 'in-use' } as Record<string, string> | null,
      },
      {
        label: 'Families sheltered',
        icon: 'users',
        tone: 'tone-brand-soft',
        ...fam,
        note: fam.say === 'Not available' ? latest : 'In those centers now',
        // FI-19: the families list below, on those with someone checked in (FI-51's status filter).
        ...inside,
      },
      { label: 'People in centers', icon: 'users', tone: 'tone-brand-soft', ...people, note: 'Present now', ...inside },
      {
        label: 'Capacity left',
        icon: 'home',
        tone: 'tone-gold',
        ...left,
        note: own ? 'Places left in the approved centers of ' + own : 'Places left in all approved centers',
        // FI-19: the centers that can take people now (FI-50's filter on the board).
        link: canOpenSub(this.access.current(), 'sakuna', 'centre-profiles') ? '/sakuna/evacuation-centres' : null,
        query: { status: 'can-take' } as Record<string, string> | null,
      },
    ];
  });
  protected readonly registry = computed(() =>
    canOpenSub(this.access.current(), 'residents', 'household-vulnerability') ? VULNERABILITY : null,
  );
  /** Each need as a tile, most first; assisted evacuation opens the registry's own filter, the others the registry. */
  protected readonly needTiles = computed(() => {
    // A need no family has is left out (owner, 16 Dec 2026): five zeros each repeated the same link.
    const n = (this.needs()?.needs ?? []).filter((x) => x.families > 0);
    const max = Math.max(1, ...n.map((x) => x.families));
    const reg = canOpenSub(this.access.current(), 'residents', 'household-vulnerability'),
      listed = canOpenSub(this.access.current(), 'sakuna', 'evacuee-monitoring');
    return [...n]
      .sort((a, b) => b.families - a.families)
      .map((x) => {
        const assisted = /assist/.test(x.key),
          // FI-19 (24 Dec 2026): a group (senior citizens, PWD, infants) opens the families in the centers who have one.
          group = GROUPS.includes(x.key) && listed;
        return {
          ...x,
          pct: x.families ? Math.max(3, (x.families / max) * 100) : 0,
          link: group ? EVACUEES : reg ? (assisted ? VULNERABILITY + '/assisted' : VULNERABILITY) : null,
          query: group ? { status: 'inside', group: x.key } : null,
        };
      });
  });
  /**
   * Capacity comes from the readiness block (`managed`). When it can't be read the table drops the capacity half instead
   * of "1 / Not recorded" beside a "Not in your access" tile (E2E 10 Dec 2026, MSWDO Staff), and says why.
   */
  protected readonly capacityNote = computed(() => {
    if (!this.reply() || this.managed()) return '';
    return blockState(this.reply()?.managed) === 'unavailable'
      ? 'Capacity per center is not available right now.'
      : 'Capacity per center is not in your access.';
  });
  /** "1 family", "40 families". */
  protected families(n: number) {
    return plural(n, 'family', 'families');
  }
  protected readonly needCols = computed(() => [...(this.needs()?.needs ?? [])].sort((a, b) => b.families - a.families));
  protected readonly centreRows = computed(() => {
    const n = this.needs();
    if (!n) return [];
    const m = new Map((this.managed()?.by_centre ?? []).map((c) => [c.centre_id, c]));
    const r = new Map((this.roster()?.by_centre ?? []).map((c) => [c.centre_id, c]));
    const show = (v: number | null | undefined) => (v === null || v === undefined ? 'Not recorded' : fmt(v));
    const capacity = !this.capacityNote(),
      listed = canOpenSub(this.access.current(), 'sakuna', 'evacuee-monitoring');
    return n.by_centre.map((c) => {
      const mc = m.get(c.centre_id),
        rc = r.get(c.centre_id);
      return {
        id: c.centre_id,
        name: mc?.name ?? rc?.name ?? 'Center',
        barangay: mc?.barangay ?? '',
        present: show(mc?.present ?? rc?.present_people) + (capacity ? ' / ' + show(mc?.capacity) : ''),
        families: show(mc?.families_present ?? rc?.present_families),
        needs: c.needs,
        // FI-19: a center's row opens the families checked in there (FI-51's center filter).
        link: listed ? { path: EVACUEES, query: { center: c.centre_id, status: 'inside' } } : null,
      };
    });
  });
  protected readonly unrecorded = computed(() => {
    const n = this.needs();
    return n ? Math.max(0, n.families_sheltered - n.families_with_record) : 0;
  });

  constructor() {
    effect(() => {
      this.access.current();
      this.access.scopeFilter();
      untracked(() => void this.load());
    });
    inject(DestroyRef).onDestroy(() => this.epoch++);
  }

  async load() {
    const epoch = ++this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      const scope = this.access.scopeFilter();
      const barangay_id = scope && scope !== 'ALL' ? (await this.ids.byName()).get(scope) : undefined;
      if (scope && scope !== 'ALL' && !barangay_id) throw new ApiError(0, 'BARANGAY_UNKNOWN', 'Barangay not found');
      const r = await this.api.centres({ ...last90(this.serverClock.near()), barangay_id });
      if (epoch === this.epoch) this.reply.set(r);
    } catch (e) {
      if (epoch === this.epoch) {
        this.reply.set(null);
        this.error.set(e instanceof ApiError && e.status === 403 ? 'Your access does not include these figures.' : describeError(e));
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
}
