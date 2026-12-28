import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { bareBarangay } from '../../core/barangays';
import { DamageApi } from '../../core/damage-api';
import type { DamageAssessment, DamageEvent } from '../../core/damage-api';
import { fmtDate } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { EvacuationApi } from '../../core/evacuation-api';
import { IncidentRegisterApi, recordRoute, statusLabel } from '../../core/incident-register-api';
import type { RegisterItem } from '../../core/incident-register-api';
import { NOT_IN_ACCESS, failedState } from '../../core/refused-read';
import { seesAllRelief } from '../../core/relief-catalogue-access';
import { ReliefDistributionApi } from '../../core/relief-distribution-api';
import { DAMAGE_STATUS } from '../../core/status';

/** Members checked in at a centre now: their stay reads present (as on Evacuees). */
const inside = (state: { stays: unknown[] }) => state.stays.filter((s) => (s as { state?: unknown } | null)?.state === 'present').length;
/** How many of each kind the card names; the rest are one press away on their own list. */
const SHOWN = 3;
/** Evacuee pages read (25 families each) before the count says "at least". */
const EVAC_PAGES = 4;
/** Earlier disasters checked for this barangay's own report, newest first. */
const EARLIER = 4;

type Part<T> = { state: 'reading' } | { state: 'failed' | 'denied' } | { state: 'read'; value: T };
type Incidents = { rows: RegisterItem[]; more: boolean };
type Evacuees = { families: { id: string; name: string; people: number }[]; people: number; more: boolean };
type Earlier = { event: DamageEvent; report: DamageAssessment }[];
type Relief = { releases: number; families: number };

/**
 * FI-34 (24 Dec 2026): damage review shows the barangay's other records, so a figure that doesn't fit its incidents,
 * its people in centres or its relief is caught before it counts in the Mayor's briefing. Only reads the portal already
 * makes elsewhere: the incident register for this disaster and barangay, the evacuee families, this barangay's damage
 * reports in earlier disasters, and the relief hand-outs report. Each part shows only to someone who can open where it
 * leads; each row opens its record.
 */
type ReliefLink = { link: string[]; query: Record<string, string>; words: string };

@Component({
  selector: 'app-damage-barangay-records',
  imports: [RouterLink],
  template: `
    <section class="card others" aria-labelledby="rv-o"><details [open]="open()">
      <summary><h2 id="rv-o">Other records for Barangay {{ place() }}</h2></summary>
      <!-- Two columns that end at one line (28 Dec 2026): the long list of incidents with the short relief line under it, beside the other two. -->
      <div class="parts"><ul>
        @if (canIncidents()) {
          <li>
            <div class="phead">
              <b>Incidents in this disaster</b>
              @if (incidents(); as p) {
                @if (p.state === 'read') {
                  <span class="fig">{{ p.value.rows.length }}{{ p.value.more ? '+' : '' }}</span>
                }
              }
            </div>
            @switch (incidents().state) {
              @case ('reading') {
                <p class="muted">Reading…</p>
              }
              @case ('failed') {
                <p class="muted">Couldn’t be read. <button type="button" class="linkbtn" (click)="readIncidents()">Try again</button></p>
              }
              @case ('denied') {
                <p class="muted">{{ denied }}.</p>
              }
              @default {
                @for (x of incidentRows(); track x.id) {
                  <p class="row">
                    @if (opens(x)) {
                      <a [routerLink]="route(x)">{{ x.ref }}</a>
                    } @else {
                      <span>{{ x.ref }}</span>
                    }
                    <span class="what">{{ x.title }} · {{ status(x) }}</span>
                  </p>
                } @empty {
                  <p class="muted">No incident recorded for this barangay in this disaster.</p>
                }
                @if (incidentCount() > shown && canIncidentList()) {
                  <a class="all" routerLink="/sakuna/incident-reports" [queryParams]="{ event: eventId() }">See all incidents in this disaster</a>
                }
              }
            }
          </li>
        }
        @if (reliefShown()) {
          <li>
            <div class="phead">
              <b>Relief in this disaster</b>
              @if (relief(); as p) {
                @if (p.state === 'read') {
                  <span class="fig">{{ p.value.families }} {{ p.value.families === 1 ? 'family' : 'families' }}</span>
                }
              }
            </div>
            @switch (relief().state) {
              @case ('reading') {
                <p class="muted">Reading…</p>
              }
              @case ('failed') {
                <p class="muted">Couldn’t be read. <button type="button" class="linkbtn" (click)="readRelief()">Try again</button></p>
              }
              @case ('denied') {
                <p class="muted">{{ denied }}.</p>
              }
              @default {
                @if (reliefValue(); as r) {
                  <p class="muted">
                    @if (r.releases) {
                      Handed out {{ r.releases }} {{ r.releases === 1 ? 'time' : 'times' }}
                    } @else {
                      <!-- D2 (25 Dec 2026): hand-outs are counted from the person's own warehouses; another office's may have given. -->
                      {{ ownRelief() ? 'No relief handed out from your warehouses in this barangay for this disaster yet.' : 'No relief handed out in this barangay for this disaster yet.' }}
                    }
                  </p>
                  @if (r.releases && reliefLink(); as l) {
                    <a class="all" [routerLink]="l.link" [queryParams]="l.query">{{ l.words }}</a>
                  }
                }
              }
            }
          </li>
        }
      </ul><ul>
        @if (canEvacuees()) {
          <li>
            <div class="phead">
              <b>In evacuation centers now</b>
              @if (evacuees(); as p) {
                @if (p.state === 'read') {
                  <span class="fig">{{ p.value.more ? 'at least ' : '' }}{{ p.value.families.length }} {{ p.value.families.length === 1 ? 'family' : 'families' }}</span>
                }
              }
            </div>
            @switch (evacuees().state) {
              @case ('reading') {
                <p class="muted">Reading…</p>
              }
              @case ('failed') {
                <p class="muted">Couldn’t be read. <button type="button" class="linkbtn" (click)="readEvacuees()">Try again</button></p>
              }
              @case ('denied') {
                <p class="muted">{{ denied }}.</p>
              }
              @default {
                @if (evacueeValue(); as v) {
                  @if (v.families.length) {
                    <p class="muted">{{ v.people }} {{ v.people === 1 ? 'person' : 'people' }} checked in</p>
                  }
                  @for (f of v.families.slice(0, shown); track f.id) {
                    <p class="row">
                      <a [routerLink]="['/sakuna/evacuee-monitoring/family', f.id]">{{ f.name }}</a><span class="what">{{ f.people }} inside</span>
                    </p>
                  } @empty {
                    <p class="muted">No family from this barangay is checked in now.</p>
                  }
                  @if (v.families.length > shown || v.more) {
                    <a class="all" routerLink="/sakuna/evacuee-monitoring" [queryParams]="{ barangay: barangay(), status: 'inside' }">See all of them</a>
                  }
                }
              }
            }
          </li>
        }
        <li>
          <div class="phead"><b>Its reports in earlier disasters</b></div>
          @switch (earlier().state) {
            @case ('reading') {
              <p class="muted">Reading…</p>
            }
            @case ('failed') {
              <p class="muted">Couldn’t be read. <button type="button" class="linkbtn" (click)="readEarlier()">Try again</button></p>
            }
            @case ('denied') {
              <p class="muted">{{ denied }}.</p>
            }
            @default {
              @for (e of earlierRows(); track e.report.id) {
                <p class="row">
                  <a [routerLink]="reportLink(e.report)">{{ e.event.name }}</a>
                  <span class="what">{{ day(e.event.started_on) }} · {{ statusWord(e.report) }} · {{ counts(e.report) }}</span>
                </p>
              } @empty {
                <p class="muted">No report from this barangay in the disasters before this one.</p>
              }
            }
          }
        </li>
      </ul></div></details>
    </section>
  `,
  styles: [
    `
      :host { display: block; min-width: 0; }
      .others { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; padding: var(--s-4) var(--s-5) var(--s-5); }
      .others h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; }
      summary { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); cursor: pointer; list-style: none; }
      summary::-webkit-details-marker { display: none; }
      summary::after { content: 'Show'; flex: none; font-size: var(--fs-sm); font-weight: 500; color: var(--brand-700); }
      details[open] > summary::after { content: 'Hide'; }
      /* 28 Dec 2026: a row each, what it is and how many at the left, the records beside it. As boxes in two columns their edges
         never lined up, or the short one stood half empty. */
      .parts { display: flex; flex-direction: column; margin: var(--s-3) 0 0; }
      .parts > ul { display: contents; }
      .parts li { display: grid; grid-template-columns: minmax(0, 20rem) minmax(0, 1fr); gap: 0 var(--s-6); min-width: 0; padding: var(--s-3) 0; border-top: 1px solid var(--line); list-style: none; }
      .parts li > * { grid-column: 2; } .parts li > .phead { grid-area: 1 / 1 / span 8; align-self: start; }
      @media (max-width: 760px) { .parts li { grid-template-columns: minmax(0, 1fr); } .parts li > *, .parts li > .phead { grid-area: auto / 1; } }
      .phead { display: flex; align-items: baseline; justify-content: space-between; gap: var(--s-2); }
      .phead b { font-weight: 500; color: var(--ink); }
      .fig { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); white-space: nowrap; }
      p { margin: 0; overflow-wrap: anywhere; }
      .muted { font-size: var(--fs-sm); color: var(--muted); }
      .row { display: flex; flex-wrap: wrap; gap: 0 var(--s-2); font-size: var(--fs-sm); }
      .row a, .all { color: var(--brand); }
      .row .what { color: var(--text); }
      .all { font-size: var(--fs-sm); font-weight: 500; }
      .linkbtn { padding: 0; border: 0; background: none; color: var(--brand); font: inherit; text-decoration: underline; cursor: pointer; }
    `,
  ],
})
export class DamageBarangayRecords {
  readonly eventId = input.required<string>();
  readonly barangayId = input.required<string>();
  /** The barangay's name as the report has it ("Tawad" or "Brgy. Tawad"). */
  readonly barangay = input.required<string>();
  /** Unfolded: the reviewer still has a report to compare them with. */
  readonly open = input(true);
  /** Every disaster the damage page knows: this one's start date, and the earlier ones. */
  readonly events = input<DamageEvent[]>([]);

  private readonly access = inject(AccessService);
  private readonly register = inject(IncidentRegisterApi);
  private readonly evacuation = inject(EvacuationApi);
  private readonly damage = inject(DamageApi);
  private readonly reliefApi = inject(ReliefDistributionApi);
  private readonly serverClock = inject(ServerClock);
  /** The last day the disaster's records are read for. */
  private readonly today = computed(() => this.serverClock.today());
  protected readonly shown = SHOWN;
  /** A part the server refuses says so, as Overview and Reports do, with no "Try again" (live run H2.TGT.2). */
  protected readonly denied = NOT_IN_ACCESS;

  readonly incidents = signal<Part<Incidents>>({ state: 'reading' });
  readonly evacuees = signal<Part<Evacuees>>({ state: 'reading' });
  readonly earlier = signal<Part<Earlier>>({ state: 'reading' });
  readonly relief = signal<Part<Relief>>({ state: 'reading' });

  protected readonly place = computed(() => bareBarangay(this.barangay()));
  private readonly me = computed(() => this.access.current());
  protected readonly ownRelief = computed(() => !seesAllRelief(this.access));
  readonly canIncidentList = computed(() => canOpenSub(this.me(), 'sakuna', 'incident-reports'));
  readonly canCommand = computed(() => canOpenSub(this.me(), 'sakuna', 'command-and-response'));
  readonly canIncidents = computed(() => this.canIncidentList() || this.canCommand());
  readonly canEvacuees = computed(() => canOpenSub(this.me(), 'sakuna', 'evacuee-monitoring'));
  private readonly canReports = computed(
    () => canOpenSub(this.me(), 'sakuna', 'reports-and-executive') && can(this.me(), 'sakuna', 'Reports & executive', 'View'),
  );
  private readonly canNeeds = computed(() => canOpenSub(this.me(), 'sakuna', 'relief-and-logistics'));
  /** The relief part hides when the person has no relief office: the server keeps those figures to relief staff. */
  private readonly reliefRefused = signal(false);
  readonly reliefShown = computed(() => (this.canReports() || this.canNeeds()) && !this.reliefRefused());

  private readonly event = computed(() => this.events().find((e) => e.id === this.eventId()) ?? null);
  private readonly from = computed(() => this.event()?.started_on ?? '');
  protected readonly incidentRows = computed(() => {
    const p = this.incidents();
    return p.state === 'read' ? p.value.rows.slice(0, SHOWN) : [];
  });
  protected readonly incidentCount = computed(() => {
    const p = this.incidents();
    return p.state === 'read' ? p.value.rows.length + (p.value.more ? 1 : 0) : 0;
  });
  protected readonly evacueeValue = computed(() => {
    const p = this.evacuees();
    return p.state === 'read' ? p.value : null;
  });
  protected readonly earlierRows = computed(() => {
    const p = this.earlier();
    return p.state === 'read' ? p.value : [];
  });
  protected readonly reliefValue = computed(() => {
    const p = this.relief();
    return p.state === 'read' ? p.value : null;
  });
  /** Relief given opens Reports' Relief given on the disaster's days and this barangay; without Reports, the handed-out requests. */
  protected readonly reliefLink = computed<ReliefLink | null>(() => {
    if (this.canReports())
      return {
        link: ['/sakuna/reports-and-executive'],
        query: { period: 'custom', from: this.from() || this.today(), to: this.today(), event: this.eventId(), barangay: this.barangay() },
        words: 'See these hand-outs in Reports',
      };
    if (!this.canNeeds()) return null;
    const link: ReliefLink = {
      link: ['/sakuna/relief-and-logistics/needs'],
      query: { stage: 'given_out' },
      words: 'See the handed-out requests',
    };
    return link;
  });

  private controller: AbortController | null = null;

  constructor() {
    effect(() => {
      const key = [this.eventId(), this.barangayId(), this.from(), this.events().length, this.me().id].join('|');
      untracked(() => {
        void key;
        this.controller?.abort();
        this.controller = new AbortController();
        void this.readIncidents();
        void this.readEvacuees();
        void this.readEarlier();
        void this.readRelief();
      });
    });
    inject(DestroyRef).onDestroy(() => this.controller?.abort());
  }

  private get current() {
    return this.controller?.signal;
  }

  async readIncidents() {
    if (!this.canIncidents()) return;
    const signal = this.current;
    this.incidents.set({ state: 'reading' });
    try {
      const page = await this.register.list(
        { event_id: this.eventId(), barangay_id: this.barangayId(), ...(this.from() ? { from: this.from(), to: this.today() } : {}) },
        null,
        10,
        signal,
      );
      if (signal?.aborted) return;
      // Only this barangay's rows, even from a server that ignores the filter.
      const rows = page.items.filter((x) => x.barangay_id === this.barangayId());
      this.incidents.set({ state: 'read', value: { rows, more: !!page.next_cursor } });
    } catch (e) {
      if (!signal?.aborted) this.incidents.set(failedState(e));
    }
  }

  async readEvacuees() {
    if (!this.canEvacuees()) return;
    const signal = this.current;
    this.evacuees.set({ state: 'reading' });
    try {
      const families: Evacuees['families'] = [];
      let cursor: string | undefined,
        more = false;
      for (let i = 0; i < EVAC_PAGES; i++) {
        const page = await this.evacuation.list(cursor, signal);
        if (signal?.aborted) return;
        for (const b of page.items) {
          if (b.aggregate.barangay_id !== this.barangayId()) continue;
          const people = inside(b.aggregate.state);
          if (people > 0) families.push({ id: b.aggregate.id, name: b.display.family_name, people });
        }
        if (!page.next_cursor) break;
        cursor = page.next_cursor;
        more = i === EVAC_PAGES - 1;
      }
      this.evacuees.set({ state: 'read', value: { families, people: families.reduce((n, f) => n + f.people, 0), more } });
    } catch (e) {
      if (!signal?.aborted) this.evacuees.set(failedState(e));
    }
  }

  async readEarlier() {
    const signal = this.current,
      start = this.from();
    this.earlier.set({ state: 'reading' });
    const before = this.events()
      .filter((e) => e.id !== this.eventId() && (!start || e.started_on <= start))
      .sort((a, b) => (a.started_on < b.started_on ? 1 : a.started_on > b.started_on ? -1 : 0))
      .slice(0, EARLIER);
    try {
      const found = await Promise.all(
        before.map(async (event) => {
          const page = await this.damage.list(event.id, undefined, signal);
          const report = page.items.find((a) => a.barangay_id === this.barangayId());
          return report ? { event, report } : null;
        }),
      );
      if (signal?.aborted) return;
      this.earlier.set({ state: 'read', value: found.filter((x): x is Earlier[number] => !!x) });
    } catch (e) {
      if (!signal?.aborted) this.earlier.set(failedState(e));
    }
  }

  async readRelief() {
    if (!this.canReports() && !this.canNeeds()) return;
    const signal = this.current;
    this.relief.set({ state: 'reading' });
    try {
      const r = await this.reliefApi.get(
        { from: this.from() || this.today(), to: this.today(), barangay_ids: this.barangayId(), event_id: this.eventId() },
        signal,
      );
      if (signal?.aborted) return;
      const row = r.by_barangay.find((b) => b.barangay_id === this.barangayId());
      this.relief.set({ state: 'read', value: { releases: row?.releases ?? 0, families: row?.families ?? 0 } });
    } catch (e) {
      if (signal?.aborted) return;
      if (e instanceof ApiError && e.code === 'RELIEF_OFFICE_UNASSIGNED') this.reliefRefused.set(true);
      else this.relief.set(failedState(e));
    }
  }

  /** A row links only where the person can open it: a case needs Command & response, an older report Incident reports. */
  opens(x: RegisterItem) {
    return x.kind === 'command' ? this.canCommand() : this.canIncidentList();
  }
  route(x: RegisterItem) {
    return recordRoute(x);
  }
  status(x: RegisterItem) {
    return statusLabel(x);
  }
  /** A sent report opens on its review; a draft or one returned for correction on its form. */
  reportLink(a: DamageAssessment) {
    return ['/sakuna/damage-and-needs', a.status === 'draft' || a.status === 'correction' ? 'capture' : 'review', a.id];
  }
  statusWord(a: DamageAssessment) {
    return DAMAGE_STATUS[a.status]?.label ?? a.status;
  }
  counts(a: DamageAssessment) {
    const d = a.data,
      n = (v: number | null, one: string, many: string) => (v === null ? '' : `${v.toLocaleString('en-PH')} ${v === 1 ? one : many}`);
    // Houses as the report shows them: totally and partly damaged.
    const houses =
      d.houses_total === null && d.houses_partial === null
        ? ''
        : `houses ${d.houses_total ?? 0} totally, ${d.houses_partial ?? 0} partly damaged`;
    return [n(d.families, 'family', 'families'), n(d.people, 'person', 'people'), houses].filter(Boolean).join(', ') || 'No counts';
  }
  day(on: string) {
    return fmtDate(on + 'T00:00:00+08:00');
  }
}
