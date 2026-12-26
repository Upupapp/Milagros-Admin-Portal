import { Injectable, computed, inject, signal, untracked } from '@angular/core';
import { AccessService, Person, can, canOpenSub } from './access';
import { ApiClient, ApiError } from './api-client';
import { LIST_TIMEOUT_MS } from './remote-list';

/**
 * Sakuna step 2 (Kim, 19 Nov 2026; Sakuna restructure Option A): disasters as the place staff work in. The server is
 * Milagros-Backend `GET/POST /staff/disasters`, `GET/PATCH /staff/disasters/:id`; a disaster is the record damage
 * assessments, incidents and relief cycles already point at, now with a hazard, a signal level and a state.
 */
export type Hazard = 'typhoon' | 'flood' | 'storm_surge' | 'earthquake' | 'landslide' | 'fire' | 'drought' | 'other';
export type Level = 'none' | 'signal_1' | 'signal_2' | 'signal_3' | 'signal_4' | 'signal_5';
export type DisasterState = 'active' | 'monitoring' | 'completed';
export interface Disaster {
  id: string;
  version: number;
  client_uuid: string;
  name: string;
  started_on: string;
  ended_on: string | null;
  /** The end date it had before it was opened again (server of 25 Dec 2026; absent on an older one, see `DisasterEnds`). */
  previous_ended_on?: string | null;
  /** When it was marked completed; a later correction doesn't move it. Null when not known, absent on an older server. */
  completed_at?: string | null;
  /** Where the record comes from; optional since 23 Nov 2026 (null when none was given). */
  source: string | null;
  hazard: Hazard;
  level: Level;
  state: DisasterState;
  created_at: string;
  updated_at: string;
}
export interface DisasterFigures {
  incidents: { total: number; open: number; by_barangay: { barangay: string; total: number; open: number }[] } | null;
  damage: {
    assessments: number;
    validated: number;
    families: number | null;
    people: number | null;
    houses_total: number | null;
    houses_partial: number | null;
    by_barangay: { barangay: string; families: number | null; people: number | null }[];
  } | null;
  relief: { cycles: number } | null;
  /** Families and people on the evacuee lists imported for this disaster (never live centre counts); null without access. */
  evacuees_recorded?: { families: number; people: number } | null;
  /**
   * S15: the approved list of dead, injured and missing, and what waits for this person. Null while nobody was recorded and
   * for barangay staff; absent on a server that doesn't keep the list yet.
   */
  casualties?: {
    dead: number;
    injured: number;
    missing: number;
    list_number: number | null;
    waiting: number;
    to_check: number;
    to_correct: number;
    to_approve: boolean;
  } | null;
}
/** Sakuna step 3 (Kim, 19 Nov 2026): when the disaster's next situation report is due; null without Reports & executive. */
export type SitrepTier = 'highest' | 'middle' | 'monitoring';
export interface DisasterSitrep {
  tier: SitrepTier | null;
  every_hours: number | null;
  count: number;
  last_at: string | null;
  next_due_at: string | null;
  overdue: boolean;
  reports: { id: string; number: number; created_at: string; kind: 'sitrep' | 'report' }[];
}
/**
 * Edge check R2 (25 Dec 2026): whether a SitRep is overdue at `now`. The server's answer is as old as the page, so once
 * the due time passes it is overdue without a reload.
 */
export const sitrepOverdue = (s: Pick<DisasterSitrep, 'next_due_at' | 'overdue'>, now = Date.now()) =>
  s.overdue || (!!s.next_due_at && Date.parse(s.next_due_at) < now);
export interface SitrepSchedule {
  highest_hours: number;
  middle_hours: number;
  monitoring_hours: number;
  version: number;
  levels: Record<SitrepTier, string[]>;
}
export interface DisasterItem {
  disaster: Disaster;
  figures: DisasterFigures;
  sitrep: DisasterSitrep | null;
}
/** Sakuna step 4 (Kim, 19 Nov 2026): a centre's team for one disaster; staff accounts for now, one leader and up to 4 members. */
export interface TeamMember {
  kind: 'staff';
  person_id: string;
  role: 'leader' | 'member';
  name: string;
  title: string;
}
export interface CentreTeam {
  id: string;
  version: number;
  members: TeamMember[];
  updated_at: string;
}
export interface CentreTeams {
  disaster: { id: string; name: string; state: DisasterState };
  can_assign: boolean;
  centres: { centre: { id: string; name: string; barangay: string; status: string }; team: CentreTeam | null }[];
  staff: { person_id: string; name: string; title: string }[];
}
export interface TeamChange {
  id: string;
  recorded_at: string;
  by: string;
  before: TeamMember[];
  after: TeamMember[];
}
export const MAX_TEAM = 5;

/** Sakuna step 5b (Kim, 19 Nov 2026): who a disaster affected (the families named in its validated damage assessments). */
export const SECTORS = ['seniors', 'pwd', 'solo_parents', 'four_ps', 'farmers', 'fisherfolk'] as const;
export type Sector = (typeof SECTORS)[number];
export const SECTOR_LABEL: Record<Sector, string> = {
  seniors: 'Senior citizens',
  pwd: 'PWD',
  solo_parents: 'Solo parents',
  four_ps: '4Ps',
  farmers: 'Farmers',
  fisherfolk: 'Fisherfolk',
};
/** A sector count, or "<5" for 1 to 4 (so nobody can be picked out). */
export type SectorCell = number | '<5';
export interface Affected {
  coverage: {
    assessments_validated: number;
    families_named: number;
    people_named: number;
    families_reported: number | null;
    people_reported: number | null;
  };
  by_barangay: ({ barangay: string; families: number; people: number } & Record<Sector, SectorCell>)[];
  totals: { families: number; people: number } & Record<Sector, SectorCell>;
  farmers_fisherfolk:
    { name: string; barangay: string; farmer: boolean; fisherfolk: boolean; rsbsa_no: string | null; fishr_no: string | null }[] | null;
}
export type SitrepFormat = 'pdf' | 'xlsx' | 'csv';
/** A disaster's own SitRep: its figures frozen at a cut-off. */
export interface DisasterSitrepSnapshot {
  id: string;
  event_id: string;
  number: number;
  by_name: string;
  from_at: string;
  cutoff_at: string;
  content: {
    disaster: { name: string; hazard: Hazard; level: Level; state: DisasterState; started_on: string; ended_on: string | null };
    every_hours: number | null;
    incidents: { total: number; open: number } | null;
    damage: {
      assessments: number;
      validated: number;
      families: number | null;
      people: number | null;
      houses_total: number | null;
      houses_partial: number | null;
    } | null;
    affected: { families: number; people: number; sectors: Record<string, SectorCell | null> } | null;
    teams: { centres: number; with_team: number; without_leader: number; officers: number };
    relief: { cycles: number } | null;
    /** Null on SitReps saved before evacuee lists could be imported, or when the person could not read them. */
    evacuees_recorded?: { families: number; people: number } | null;
    /**
     * Matrix S S2.51 (25 Dec 2026): the check-ins at the centers (whole municipality; test centers left out): inside at the
     * cut-off, and each person once from the disaster's first day (null past 5000). Not on older SitReps or servers.
     */
    evacuees_checked_in?: {
      inside_now: { people: number; families: number; centres: number };
      since_start: { people: number; families: number } | null;
    } | null;
    /** S15: the approved list's numbers when it was made; null while nobody was recorded, absent on older SitReps. */
    casualties?: { dead: number; injured: number; missing: number; list_number: number | null; waiting: number } | null;
  };
}
/**
 * Sakuna history imports (Kim, 20 Nov 2026): one person on an evacuee list imported for a disaster (the Pre-Disaster
 * Profile form). A record of who stayed where; live centre check-ins are counted separately.
 */
export interface EvacueeRecord {
  id: string;
  import_id: string;
  centre: string;
  family_key: string;
  is_head: boolean;
  name: string;
  last_name: string;
  first_name: string;
  middle_name: string | null;
  suffix: string | null;
  relationship: string | null;
  birthdate: string | null;
  sex: 'Male' | 'Female' | null;
  place_of_birth: string | null;
  civil_status: string | null;
  education: string | null;
  occupation: string | null;
  contact: string | null;
  address: string | null;
  pregnant: boolean;
  lactating: boolean;
  pwd: boolean;
  solo_parent: boolean;
  four_ps: boolean;
  person_link: { kind: 'individual' | 'member'; id: string } | null;
}
/** The whole disaster's imported lists (not narrowed by the centre or name filter). */
export interface EvacueeTotals {
  families: number;
  people: number;
  by_centre: { centre: string; families: number; people: number }[];
  sectors: { pwd: number; solo_parents: number; four_ps: number; pregnant: number; lactating: number; seniors: number };
}
export interface EvacueeRecords {
  items: EvacueeRecord[];
  next_cursor: string | null;
  totals: EvacueeTotals;
}
/** Generate a disaster SitRep: the server's canGenerateSitrep. */
export const canMakeSitrep = (p: Person) =>
  p.superAdmin ||
  (p.scope === 'lgu' &&
    (can(p, 'sakuna', 'Reports & executive', 'Generate reports') || can(p, 'sakuna', 'Reports & executive', 'Manage disasters')));
export interface NewDisaster {
  client_uuid: string;
  name: string;
  hazard: Hazard;
  level: Level;
  state: 'active' | 'monitoring';
  started_on: string;
  source?: string | null;
}

export const HAZARDS: Hazard[] = ['typhoon', 'flood', 'storm_surge', 'earthquake', 'landslide', 'fire', 'drought', 'other'];
export const HAZARD_LABEL: Record<Hazard, string> = {
  typhoon: 'Typhoon',
  flood: 'Flood',
  storm_surge: 'Storm surge',
  earthquake: 'Earthquake',
  landslide: 'Landslide',
  fire: 'Fire',
  drought: 'Drought',
  other: 'Other',
};
export const LEVELS: Level[] = ['none', 'signal_1', 'signal_2', 'signal_3', 'signal_4', 'signal_5'];
export const LEVEL_LABEL: Record<Level, string> = {
  none: 'No signal',
  signal_1: 'Signal no. 1',
  signal_2: 'Signal no. 2',
  signal_3: 'Signal no. 3',
  signal_4: 'Signal no. 4',
  signal_5: 'Signal no. 5',
};
export const LEVEL_TONE = (l: Level) => (l === 'none' ? 'tone-slate' : l === 'signal_1' || l === 'signal_2' ? 'tone-gold' : 'tone-rose');
/**
 * FI-41 (24 Dec 2026): PAGASA wind signals are raised for tropical cyclones only, so the signal level is asked for a
 * typhoon and the storm surge it brings. An earthquake, fire, flood, landslide, drought or other disaster is saved with
 * no signal (the server takes `none` for any kind).
 */
export const SIGNAL_HAZARDS: readonly Hazard[] = ['typhoon', 'storm_surge'];
export const usesSignal = (h: Hazard) => SIGNAL_HAZARDS.includes(h);
/** Whether a disaster's signal level is shown: its kind takes one, or one was set before (so it can still be cleared). */
export const showsLevel = (d: { hazard: Hazard; level: Level }) => usesSignal(d.hazard) || d.level !== 'none';

/** The pages whose holders may see disasters (the server's rule, `canReadDisasters`). */
export const DISASTER_SUBS = ['reports-and-executive', 'damage-and-needs', 'command-and-response', 'incident-reports'];
export const canReadDisasters = (p: Person) => DISASTER_SUBS.some((s) => canOpenSub(p, 'sakuna', s));
/** Kim, 19 Nov 2026: the MDRRMO head and the Super Admin set the SitRep schedule (the server's canSetSchedule). */
export const canSetSitrepSchedule = (p: Person) => p.superAdmin || can(p, 'sakuna', 'Reports & executive', 'Manage disasters');
/** Who sees SitReps and may open the situation report builder. */
export const opensReports = (p: Person) =>
  p.superAdmin || (canOpenSub(p, 'sakuna', 'reports-and-executive') && can(p, 'sakuna', 'Reports & executive', 'View'));
export const canGenerateSitrep = (p: Person) =>
  p.superAdmin || (opensReports(p) && can(p, 'sakuna', 'Reports & executive', 'Generate reports'));
/** "in 35 min", "in 2 h 10 min"; past times as "35 min ago". */
export function untilText(iso: string, now = Date.now()): string {
  const ms = Date.parse(iso) - now,
    abs = Math.abs(ms),
    m = Math.round(abs / 60000),
    h = Math.floor(m / 60),
    r = m % 60;
  const span = h ? (r ? `${h} h ${r} min` : `${h} h`) : `${Math.max(m, 1)} min`;
  return ms >= 0 ? 'in ' + span : span + ' ago';
}
/**
 * UI review FE-07 (3 Dec 2026): how late a due time is, never more than 48 hours in hours: "due 25 min ago",
 * "due 5 h ago", then "overdue by 9 days".
 */
export function lateText(iso: string, now = Date.now()): string {
  const m = Math.max(1, Math.round((now - Date.parse(iso)) / 60000));
  if (m < 60) return 'due ' + m + ' min ago';
  if (m < 48 * 60) return 'due ' + Math.floor(m / 60) + ' h ago';
  const d = Math.floor(m / 1440);
  return 'overdue by ' + d + (d === 1 ? ' day' : ' days');
}
export const TIER_LABEL: Record<SitrepTier, string> = {
  highest: 'Signal no. 3 to 5',
  middle: 'Signal no. 1 and 2',
  monitoring: 'No signal or monitoring',
};
/** Start, change or close a disaster: Manage disasters, or who could add a disaster event before; whole municipality. */
export const canManageDisasters = (p: Person) =>
  p.superAdmin ||
  (p.scope === 'lgu' &&
    (can(p, 'sakuna', 'Reports & executive', 'Manage disasters') || can(p, 'sakuna', 'Damage & needs', 'Consolidate assessments')));

/** L3 (25 Dec 2026): the end dates of the completed disasters this browser has shown, kept while the portal is open. */
@Injectable({ providedIn: 'root' })
export class DisasterEnds {
  private readonly seen = new Map<string, string>();
  remember(d: Disaster) {
    if (d.state === 'completed' && d.ended_on) this.seen.set(d.id, d.ended_on);
  }
  /**
   * The end date an open disaster had before it was opened again, or null. The server keeps it (`previous_ended_on`); an
   * older one erases it, so the date this browser showed is used.
   */
  before(d: Disaster): string | null {
    if (d.state === 'completed') return null;
    return d.previous_ended_on !== undefined ? d.previous_ended_on : (this.seen.get(d.id) ?? null);
  }
}

/** S15: whether the server keeps the list of dead, injured and missing people. Its tab shows only then. */
@Injectable({ providedIn: 'root' })
export class CasualtyListKept {
  readonly here = signal(false);
  seen(i: DisasterItem | undefined) {
    if (i?.figures && 'casualties' in i.figures && i.figures.casualties !== undefined) this.here.set(true);
  }
}

@Injectable({ providedIn: 'root' })
export class DisastersApi {
  private readonly api = inject(ApiClient);
  private readonly kept = inject(CasualtyListKept);
  async list(signal?: AbortSignal) {
    const r = await this.api.get<{ items: DisasterItem[] }>('/staff/disasters', { signal });
    this.kept.seen(r?.items?.[0]);
    return r;
  }
  async get(id: string, signal?: AbortSignal) {
    const i = await this.api.get<DisasterItem>('/staff/disasters/' + encodeURIComponent(id), { signal });
    this.kept.seen(i);
    return i;
  }
  create(body: NewDisaster) {
    return this.api.post<Disaster>('/staff/disasters', body);
  }
  update(id: string, body: { expected_version: number; hazard?: Hazard; level?: Level; state?: DisasterState; ended_on?: string | null }) {
    return this.api.patch<Disaster>('/staff/disasters/' + encodeURIComponent(id), body);
  }
  teams(id: string, signal?: AbortSignal) {
    return this.api.get<CentreTeams>('/staff/disasters/' + encodeURIComponent(id) + '/teams', { signal });
  }
  setTeam(id: string, centre: string, body: { expected_version: number; members: { person_id: string; role: 'leader' | 'member' }[] }) {
    return this.api.put<CentreTeam>('/staff/disasters/' + encodeURIComponent(id) + '/teams/' + encodeURIComponent(centre), body);
  }
  teamHistory(id: string, centre: string, signal?: AbortSignal) {
    return this.api.get<{ items: TeamChange[] }>(
      '/staff/disasters/' + encodeURIComponent(id) + '/teams/' + encodeURIComponent(centre) + '/history',
      { signal },
    );
  }
  affected(id: string, signal?: AbortSignal) {
    return this.api.get<Affected>('/staff/disasters/' + encodeURIComponent(id) + '/affected', { signal });
  }
  evacueeRecords(id: string, q: { centre?: string; q?: string; cursor?: string | null; limit?: number } = {}) {
    return this.api.get<EvacueeRecords>('/staff/disasters/' + encodeURIComponent(id) + '/evacuee-records', {
      query: { centre: q.centre, q: q.q || undefined, cursor: q.cursor ?? undefined, limit: q.limit },
    });
  }
  exportAffected(id: string, part: 'sectors' | 'farmers') {
    return this.api.download('/staff/disasters/' + encodeURIComponent(id) + '/affected/export', { query: { part } });
  }
  /**
   * The same `client_uuid` sent again gives back the SitRep it made. `last_number` is the count the page shows: when another
   * was filed since, the server refuses (SITREP_ALREADY_MADE). A server before 25 Dec 2026 refuses the field itself (400).
   */
  createSitrep(id: string, body: { client_uuid: string; last_number?: number }) {
    return this.api.post<DisasterSitrepSnapshot>('/staff/disasters/' + encodeURIComponent(id) + '/sitreps', body);
  }
  sitrep(id: string, signal?: AbortSignal) {
    return this.api.get<DisasterSitrepSnapshot>('/staff/disaster-sitreps/' + encodeURIComponent(id), { signal });
  }
  /** A saved SitRep as a file: the written PDF report, an Excel workbook or a CSV (SitRep exports, Kim 20 Nov 2026). */
  exportSitrep(id: string, format: SitrepFormat = 'csv') {
    return this.api.download('/staff/disaster-sitreps/' + encodeURIComponent(id) + '/export', { query: { format } });
  }
  exportTeams(id: string) {
    return this.api.download('/staff/disasters/' + encodeURIComponent(id) + '/teams/export');
  }
  schedule(signal?: AbortSignal) {
    return this.api.get<SitrepSchedule>('/staff/sitrep-schedule', { signal });
  }
  setSchedule(body: { expected_version: number; highest_hours: number; middle_hours: number; monitoring_hours: number }) {
    return this.api.put<SitrepSchedule>('/staff/sitrep-schedule', body);
  }
}

/**
 * The disasters pinned in the Sakuna sidebar: active and monitoring ones, newest first. The frame asks again every few
 * minutes and when the person comes back to the tab, so a disaster a colleague starts or completes shows without a reload
 * (desk check O3, 25 Dec 2026). The pages that start or change one ask at once.
 */
@Injectable({ providedIn: 'root' })
export class PinnedDisasters {
  /** An answer newer than this is not asked for again. */
  static readonly FRESH_MS = 3 * 60_000;
  private readonly api = inject(DisastersApi);
  private readonly access = inject(AccessService);
  /** Until `known` is true an empty list means "not read yet", never "no disaster is open". */
  readonly items = signal<Disaster[]>([]);
  /** Every disaster, ended ones too, newest start first: reports are mostly made after one ends (N7, 25 Dec 2026). */
  readonly every = signal<Disaster[]>([]);
  /** The server answered for this person. A later read that fails keeps the list there was. */
  readonly known = signal(false);
  /** Why the last read brought nothing; null when it went well. */
  readonly failed = signal<unknown>(null);
  /** Whose list it is: the person signed in or viewed as, or '-' for somebody who can't read disasters. */
  private who = '';
  private readAt = 0;
  /** Reads sent, and the newest one whose answer is shown: an older answer that comes late never replaces it. */
  private sent = 0;
  private taken = 0;
  private reading: { who: string; done: Promise<void> } | null = null;

  /**
   * Reads the list (API builds only) for a new person, when the last answer is not fresh any more, and with `force` after
   * a disaster is started or changed. Whoever asks while a read is out waits for that one.
   */
  async refresh(force = false): Promise<void> {
    const me = this.access.current(),
      who = this.access.mode === 'api' && canReadDisasters(me) ? me.id : '-';
    // Somebody else's list never stays on screen.
    if (this.who !== who) this.forget(who);
    if (who === '-') return this.known.set(true);
    if (!force) {
      if (this.reading?.who === who) return this.reading.done;
      if (Math.abs(Date.now() - this.readAt) < PinnedDisasters.FRESH_MS) return;
    }
    const reading = { who, done: this.read(who) };
    this.reading = reading;
    await reading.done;
    if (this.reading === reading) this.reading = null;
  }
  /** The open disasters, for a list that goes through them. It fails when they could not be read, so that list says so too. */
  async open(): Promise<Disaster[]> {
    await this.refresh();
    if (!this.known()) throw this.failed() ?? new ApiError(0, 'NETWORK', 'No answer');
    return this.items();
  }
  private async read(who: string): Promise<void> {
    const mine = ++this.sent;
    try {
      const all = (await this.api.list(AbortSignal.timeout(LIST_TIMEOUT_MS))).items.map((i) => i.disaster);
      if (mine > this.taken && who === this.access.current().id) this.take(mine, who, all);
    } catch (e) {
      if (mine !== this.sent || who !== this.access.current().id) return;
      this.readAt = 0;
      this.failed.set(e);
    }
  }
  /** The Disasters page has just read the whole list. */
  set(all: Disaster[]) {
    this.take(++this.sent, this.access.current().id, all);
  }
  private take(read: number, who: string, all: Disaster[]) {
    this.taken = read;
    this.who = who;
    this.readAt = Date.now();
    this.failed.set(null);
    this.known.set(true);
    this.show(all);
  }
  private forget(who: string) {
    this.who = who;
    this.readAt = 0;
    this.failed.set(null);
    this.known.set(false);
    if (untracked(this.items).length || untracked(this.every).length) this.show([]);
  }
  private show(all: Disaster[]) {
    this.items.set(all.filter((d) => d.state !== 'completed'));
    this.every.set([...all].sort((a, b) => b.started_on.localeCompare(a.started_on)));
  }
  /** Open disasters for the sidebar (designer, 9 Dec 2026): active first, then monitoring; newest start first in each. */
  readonly ordered = computed(() =>
    [...this.items()].sort((a, b) => (a.state === b.state ? b.started_on.localeCompare(a.started_on) : a.state === 'active' ? -1 : 1)),
  );
  /** The few pinned under Disasters, so the sidebar stays the same length however many disasters are open. */
  readonly shown = computed(() => this.ordered().slice(0, PINNED_LIMIT));
}
/** How many open disasters the sidebar pins; the rest are one link away ("All N open disasters"). */
export const PINNED_LIMIT = 3;
