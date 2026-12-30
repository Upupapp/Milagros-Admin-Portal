import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, Person, can, canOpenSub } from '../../core/access';
import { AlertsApi, CanonicalAlert, everyAdvisory, writtenBy } from '../../core/alerts-api';
import { ApiError } from '../../core/api-client';
import { bareBarangay, barangayShort } from '../../core/barangays';
import { CentreProfilesApi } from '../../core/centre-profiles-api';
import { CentreReadinessApi } from '../../core/centre-readiness-api';
import { CommandApi } from '../../core/command-api';
import { CoordinationApi, CoordinationContact, waitsForApp } from '../../core/coordination-api';
import { DamageApi, DamageAssessment, allDamageAssessments } from '../../core/damage-api';
import { ago, instant, manilaDay } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { Disaster, DisastersApi, PinnedDisasters, canReadDisasters } from '../../core/disasters-api';
import { EvacuationApi } from '../../core/evacuation-api';
import { BarangayIds, typeLabel } from '../../core/incident-register-api';
import { NormalTransferApi } from '../../core/normal-transfer-api';
import { NORMAL_TRANSFER_CONTRACT } from '../../core/normal-transfer-types';
import { BlockState } from '../../core/overview';
import { PreparednessApi } from '../../core/preparedness-api';
import { ReliefCoverageApi } from '../../core/relief-coverage-api';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { noTeamOutcome } from '../../core/status';
import { urgentCase } from '../live/arrival-alert';
import { Pager, pageOf } from '../pager';
import { ListReader, RunList } from './list-reader';
import { OverviewBlock } from './overview-block';

/**
 * FI-29 (24 Dec 2026): the Sakuna overview's "Waiting for me" part. Work that needs a second person sits on nine pages
 * (closures in the queue, advisories under Approvals, contacts in the directory, readiness on each center, handovers in
 * the Receiving inbox, preparedness behind a filter, damage per disaster, make-up packs under All, transfers in the
 * receiving inbox). This reads each list the person may act on, leaves out what they made themselves where the list says
 * who did, and lists the rest, oldest first, each row opening the page where it is done.
 *
 * DMG-4 (25 Dec 2026): damage reports returned for correction wait here too, for the staff who edit them: until one is fixed and
 * validated again its families are in no total. They are their own kind and group, so the Approvals figure still counts its own list.
 *
 * 28 Dec 2026: so do the reports nobody has checked yet, for the staff who validate: this list read "Incidents 0" while the
 * dashboard said that four reports wait for validation. Urgent ones stand above everything else.
 *
 * C10 (25 Dec 2026): so does help a family asked for in the app, for the staff who record assistance: it showed on that one family's
 * page only, so nobody was told.
 */
export type WaitingKind =
  | 'reports'
  | 'closures'
  | 'handovers'
  | 'advisories'
  | 'contacts'
  | 'readiness'
  | 'preparedness'
  | 'damage'
  | 'corrections'
  | 'casualties'
  | 'makeup'
  | 'transfers'
  | 'help';

/** Each list's name (the Show filter and the notes), and the short word a row carries. */
export const WAITING_KINDS: {
  key: WaitingKind;
  label: string;
  word: string;
  group: 'incidents' | 'approvals' | 'corrections' | 'evacuees';
}[] = [
  { key: 'reports', label: 'Reports to check', word: 'Incident report', group: 'incidents' },
  { key: 'closures', label: 'Incident closures to review', word: 'Closure review', group: 'incidents' },
  { key: 'handovers', label: 'Handovers sent to you', word: 'Handover', group: 'incidents' },
  { key: 'advisories', label: 'Advisories to review, approve or publish', word: 'Advisory', group: 'approvals' },
  { key: 'contacts', label: 'Contacts to put in the app', word: 'Contact', group: 'approvals' },
  { key: 'readiness', label: 'Center readiness to approve', word: 'Center readiness', group: 'approvals' },
  { key: 'preparedness', label: 'Preparedness to validate', word: 'Preparedness', group: 'approvals' },
  { key: 'damage', label: 'Damage reports to validate', word: 'Damage report', group: 'approvals' },
  { key: 'corrections', label: 'Damage reports to correct', word: 'Damage report', group: 'corrections' },
  { key: 'casualties', label: 'Dead, injured and missing to check', word: 'People list', group: 'approvals' },
  { key: 'makeup', label: 'Make-up packs to approve', word: 'Make-up pack', group: 'approvals' },
  { key: 'transfers', label: 'Families on their way to your center', word: 'Transfer', group: 'evacuees' },
  { key: 'help', label: 'Help asked in the app', word: 'Help asked', group: 'evacuees' },
];
const KIND = Object.fromEntries(WAITING_KINDS.map((k) => [k.key, k])) as Record<WaitingKind, (typeof WAITING_KINDS)[number]>;
/** At most this many centers' readiness records, and make-up packs' decisions, are read (one read each). */
export const WAITING_MAX_READS = 40;
/** The server lists the oldest first, 50 reports, 25 handovers, 20 relief or 50 help requests a page: read on until the newest are in, up to these. */
const REPORT_PAGES = 20,
  HANDOVER_PAGES = 20,
  REQUEST_PAGES = 25,
  HELP_PAGES = 20;
/** The receiving inbox gives at most 20 families a page, and refuses a call that asks for more. */
const INBOX_PAGE = 20,
  INBOX_PAGES = 10;
/** A disaster completed this recently still has its damage reports to validate. */
const DAMAGE_AFTER_DAYS = 30;
const DAY = 86_400_000;

export interface WaitingRow {
  /** Unique within the list (kind and record). */
  key: string;
  kind: WaitingKind;
  /** The record: an incident reference, an advisory's title, a center, a family. */
  item: string;
  /** What is asked of the person. */
  what: string;
  /** Where it is, as a person reads it: "Brgy. Tawad", a center, "Whole LGU". */
  where: string;
  /** Barangay names (bare), for the overview's barangay filter; empty for the whole LGU. */
  barangays: string[];
  /** Since when it has waited (an instant), or '' when the list does not say. */
  since: string;
  /** An unchecked SOS or critical report ("SOS", "Critical"): it stands above everything else. */
  urgent?: string;
  link: string[];
  query?: Record<string, string>;
  fragment?: string;
}
const plural = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many);
/** The first words of what a family wrote, on one line and cut at a word; its page has the rest. */
function firstWords(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return '“' + (line.length > 90 ? line.slice(0, 91).replace(/\s\S*$/, '') + '…' : line) + '”';
}
async function inBatches<T, R>(items: T[], size: number, run: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(run))));
  return out;
}

/** The open disasters' damage reports, and what could not be read. */
interface DamageRead {
  reports: { a: DamageAssessment; disaster: string }[];
  note: string;
}
/** One of the two damage lists: the reports sent for validation, or the ones returned for correction. */
function damageRows(kind: 'damage' | 'corrections', read: DamageRead): { rows: WaitingRow[]; note: string } {
  const { status, what, view } =
    kind === 'damage'
      ? { status: 'submitted', what: 'Report to validate', view: 'review' }
      : { status: 'correction', what: 'Returned: correct it and send it again', view: 'capture' };
  return {
    rows: read.reports
      .filter(({ a }) => a.status === status)
      .map(({ a, disaster }) => ({
        key: kind + ':' + a.id,
        kind,
        item: 'Barangay ' + bareBarangay(a.barangay) + ' · ' + disaster,
        what,
        where: barangayShort(a.barangay),
        barangays: [bareBarangay(a.barangay)],
        since: a.updated_at,
        link: ['/sakuna/damage-and-needs', view, a.id],
      })),
    note: read.note ? KIND[kind].label + ': ' + read.note + '.' : '',
  };
}

/** Which lists this person may act on: only those whose page they can open and whose action they hold. */
export function waitingAccess(me: Person, mode: 'api' | 'local'): Record<WaitingKind, boolean> {
  const sub = (s: string) => canOpenSub(me, 'sakuna', s),
    may = (item: string, ...actions: string[]) => can(me, 'sakuna', item, 'View') && actions.some((a) => can(me, 'sakuna', item, a));
  return {
    reports: sub('command-and-response') && may('Command & response', 'Verify'),
    closures: sub('command-and-response') && may('Command & response', 'Close'),
    handovers: sub('command-and-response') && may('Command & response', 'Respond'),
    advisories: sub('advisories-and-alerts') && may('Advisories & alerts', 'Review advisory', 'Approve advisory', 'Publish'),
    contacts: sub('coordination-directory') && may('Coordination directory', 'Publish coordination contacts'),
    readiness: sub('centre-readiness') && may('Centre readiness', 'Approve centre readiness'),
    preparedness:
      sub('barangay-preparedness') && may('Barangay preparedness', 'Publish') && can(me, 'sakuna', 'Barangay preparedness', 'Edit'),
    damage:
      sub('damage-and-needs') &&
      may('Damage & needs', 'Validate assessment') &&
      (me.superAdmin || me.scope === 'lgu') &&
      canReadDisasters(me),
    corrections: sub('damage-and-needs') && may('Damage & needs', 'Edit assessment') && canReadDisasters(me),
    casualties:
      mode === 'api' &&
      canReadDisasters(me) &&
      (me.superAdmin || me.scope === 'lgu') &&
      may('Reports & executive', 'Record casualties', 'Check dead and injured', 'Certify missing people', 'Approve casualty list'),
    makeup:
      sub('relief-and-logistics') &&
      may('Relief & logistics', 'Approve make-up packs') &&
      can(me, 'sakuna', 'Relief & logistics', 'Approve relief'),
    transfers: mode === 'api' && sub('evacuee-monitoring') && may('Evacuee monitoring', 'Receive evacuation'),
    help: mode === 'api' && sub('evacuee-monitoring') && may('Evacuee monitoring', 'Record evacuee assistance'),
  };
}

/**
 * The lists, read when the part opens (not with every overview read) and again while it stays open (list-reader.ts). Viewing
 * as someone else reads nothing: the lists are answered for the signed-in person, and no one acts for another.
 */
export class WaitingReader extends ListReader<WaitingKind, WaitingRow> {
  private readonly access = inject(AccessService);
  private readonly ids = inject(BarangayIds);
  private readonly command = inject(CommandApi);
  private readonly alerts = inject(AlertsApi);
  private readonly coordination = inject(CoordinationApi);
  private readonly readinessApi = inject(CentreReadinessApi);
  private readonly profiles = inject(CentreProfilesApi);
  private readonly preparedness = inject(PreparednessApi);
  private readonly damageApi = inject(DamageApi);
  private readonly pinned = inject(PinnedDisasters);
  private readonly disasters = inject(DisastersApi);
  private readonly intakes = inject(ReliefIntakeApi);
  private readonly coverage = inject(ReliefCoverageApi);
  private readonly transfersApi = inject(NormalTransferApi);
  private readonly evacuation = inject(EvacuationApi);
  private readonly serverClock = inject(ServerClock);

  /** When the lists were read, by the server's clock (for "waiting over a day"). */
  readonly now = signal(Date.now());
  /** Viewing as someone else: nothing is read. */
  readonly viewingAs = signal(false);

  constructor() {
    super(WAITING_KINDS);
  }
  protected allowed(): Record<WaitingKind, boolean> {
    const may = waitingAccess(this.access.current(), this.access.mode === 'local' ? 'local' : 'api');
    if (this.access.viewingAs()) for (const k of WAITING_KINDS) may[k.key] = false;
    return may;
  }
  protected who(): string {
    return this.access.current().id + (this.access.viewingAs() ? ':as' : '');
  }
  protected begin(now: number): void {
    this.now.set(this.serverClock.near(now));
    this.viewingAs.set(!!this.access.viewingAs());
  }
  protected readLists(s: AbortSignal, run: RunList<WaitingKind, WaitingRow>, on: (kind: WaitingKind) => boolean): void {
    const me = this.access.current();
    // The signed-in account's user id (lists that name the person who proposed or recorded by user id).
    const user = this.preparedness
      .identity(s)
      .then((r) => r.user?.id ?? '')
      .catch(() => '');
    const names = this.ids
      .byName()
      .then((m) => new Map([...m].map(([name, id]) => [id, name])))
      .catch(() => new Map<string, string>());
    run('reports', () => this.readReports(s));
    run('closures', () => this.readClosures(s, user));
    run('handovers', () => this.readHandovers(s));
    run('advisories', () => this.readAdvisories(s, me));
    run('contacts', () => this.readContacts(s, names));
    run('readiness', () => this.readReadiness(s, names, me));
    run('preparedness', () => this.readPreparedness(s, user));
    const reports = on('damage') || on('corrections') ? this.readDamage(s) : null;
    for (const kind of ['damage', 'corrections'] as const) run(kind, async () => damageRows(kind, await reports!));
    run('casualties', () => this.readCasualties(s));
    run('makeup', () => this.readMakeup(s));
    run('transfers', () => this.readTransfers(s));
    run('help', () => this.readHelp(s));
  }

  /**
   * The reports still to validate, as the dashboard and the Response figures count them: received, without those already
   * reviewed as a duplicate or not actionable, which only wait to be closed. Each opens on Check the report.
   */
  private async readReports(s: AbortSignal) {
    const rows: WaitingRow[] = [];
    let cursor: string | undefined,
      more = false;
    for (let page = 0; page < REPORT_PAGES; page++) {
      const p = await this.command.list({ phase: 'received', limit: 50, cursor }, s);
      for (const c of p.items) {
        if (c.phase !== 'received' || noTeamOutcome(c.triage?.decision)) continue;
        const type = c.assessment?.type ?? c.intake?.type;
        rows.push({
          key: 'reports:' + c.id,
          kind: 'reports',
          item: c.ref + ' · ' + typeLabel(type),
          what:
            c.triage?.decision === 'needs_information'
              ? 'Needs more information: check it again once they reply'
              : 'Check the report: is it real, and what is needed',
          where: c.barangay ? barangayShort(c.barangay) : 'Not recorded',
          barangays: c.barangay ? [bareBarangay(c.barangay)] : [],
          since: c.created_at,
          ...(urgentCase(c) ? { urgent: type === 'sos' ? 'SOS' : 'Critical' } : {}),
          link: ['/sakuna/command-and-response', 'validate', c.id],
        });
      }
      if (!p.next_cursor) break;
      cursor = p.next_cursor;
      more = page === REPORT_PAGES - 1;
    }
    return { rows, note: more ? 'Reports to check: only the oldest ' + REPORT_PAGES * 50 + ' were read.' : '' };
  }

  /** Closures proposed by someone else (the person who proposed one may not approve it). */
  private async readClosures(s: AbortSignal, user: Promise<string>) {
    const me = await user;
    const rows: WaitingRow[] = [];
    let cursor: string | undefined,
      more = false;
    for (let page = 0; page < 4; page++) {
      const p = await this.command.list({ phase: 'closure_review', cursor }, s);
      for (const c of p.items)
        if (!me || c.closure?.proposed_by_user_id !== me)
          rows.push({
            key: 'closures:' + c.id,
            kind: 'closures',
            item: c.ref + ' · ' + typeLabel(c.assessment?.type ?? c.intake?.type),
            what:
              'Closure to review' +
              (c.closure?.outcome === 'resolved' ? ' · resolved' : c.closure ? ' · ' + c.closure.outcome.replace(/_/g, ' ') : ''),
            where: c.barangay ? barangayShort(c.barangay) : 'Not recorded',
            barangays: c.barangay ? [bareBarangay(c.barangay)] : [],
            since: c.closure?.proposed_at ?? c.updated_at,
            link: ['/sakuna/command-and-response', 'closure-review', c.id],
          });
      if (!p.next_cursor) break;
      cursor = p.next_cursor;
      more = page === 3;
    }
    return { rows, note: more ? 'Incident closures to review: only the first 100 were read.' : '' };
  }

  /**
   * Handovers other offices sent to this person, not yet confirmed and still current. The inbox keeps the confirmed ones too,
   * oldest first, so it is read to its end: after a person's first hundred, a new one never reached this list.
   */
  private async readHandovers(s: AbortSignal) {
    const rows: WaitingRow[] = [];
    let cursor: string | undefined,
      more = false;
    for (let page = 0; page < HANDOVER_PAGES; page++) {
      const p = await this.command.receiving(cursor, s);
      for (const h of p.items)
        if (h.state === 'pending' && h.current)
          rows.push({
            key: 'handovers:' + h.id,
            kind: 'handovers',
            item: h.incident_ref,
            what:
              'Confirm you received it' +
              (h.sender_name?.trim() ? ' from ' + h.sender_name.trim() : '') +
              (h.summary ? ' · ' + h.summary : ''),
            // Live test E2.38 (24 Dec 2026): the office that sent it, on a server that says.
            where: h.sender_office_name?.trim() ? 'From ' + h.sender_office_name.trim() : 'Sent to your office',
            barangays: [],
            since: h.created_at,
            link: ['/sakuna/command-and-response'],
            fragment: 'inbox',
          });
      if (!p.next_cursor) break;
      cursor = p.next_cursor;
      more = page === HANDOVER_PAGES - 1;
    }
    return { rows, note: more ? 'Handovers sent to you: only the oldest ' + HANDOVER_PAGES * 25 + ' were read.' : '' };
  }

  /**
   * Advisories at a step this person holds (as the board's To review, To approve and To publish split them, FI-37).
   * WA3 (25 Dec 2026): whoever wrote one does not approve it; whoever reviewed it may. One left "In review" because the
   * line dropped before the approval was listed for nobody. One past its end time waits for new dates, not for a step.
   */
  private async readAdvisories(s: AbortSignal, me: Person) {
    const signed = this.access.signedIn()?.id ?? me.id,
      may = (action: string) => can(me, 'sakuna', 'Advisories & alerts', action),
      review = may('Review advisory'),
      approve = may('Approve advisory'),
      publish = may('Publish');
    // Only the steps this person holds, each read whole: a list of every advisory starts with the oldest.
    const steps = [
      ...(review ? ['Draft' as const] : []),
      ...(approve ? ['In_review' as const] : []),
      ...(publish ? ['Approved' as const] : []),
    ];
    const lists = await Promise.all(steps.map((state) => everyAdvisory(this.alerts, { state }, s)));
    // One that moved a step between two reads is in both; it is listed once, at the later step.
    const all = new Map(lists.flat().map((a) => [a.id, a]));
    const reviewed = [...all.values()].filter((a) => a.state === 'In_review');
    const mine = await writtenBy(this.alerts, reviewed, signed, s);
    const step = (a: CanonicalAlert) => {
      if (Date.parse(a.content.expires_at) <= this.now()) return '';
      if (a.state === 'Draft' && review) return 'Advisory to review';
      if (a.state === 'Approved' && publish) return 'Approved, to publish';
      if (a.state !== 'In_review' || !approve || mine.has(a.id)) return '';
      return a.review?.acting_person_id === signed ? 'Advisory to approve · you reviewed it already' : 'Advisory to approve';
    };
    const rows: WaitingRow[] = [...all.values()]
      .filter((a) => !!step(a))
      .map((a) => ({
        key: 'advisories:' + a.id,
        kind: 'advisories',
        item: a.content.title || 'Untitled advisory',
        what: step(a),
        where: a.content.audience === 'municipality_public' ? 'Whole LGU' : 'Selected audiences',
        barangays: [],
        since: (a.state === 'In_review' ? a.review?.recorded_at : a.state === 'Approved' ? a.approval?.recorded_at : null) ?? a.updated_at,
        link: ['/sakuna/advisories-and-alerts', 'review', a.id],
      }));
    return { rows };
  }

  /**
   * WA1 (25 Dec 2026): emergency contacts that are checked and meant for residents, and not in their app. Saving a change
   * or checking a number again takes a contact out; staff may do that, and only the head may put it back, and nothing told
   * the head. One taken out on purpose is not listed (waitsForApp).
   */
  private async readContacts(s: AbortSignal, names: Promise<Map<string, string>>) {
    const all: CoordinationContact[] = [];
    let cursor: string | undefined,
      more = false;
    for (let page = 0; page < 6; page++) {
      const p = await this.coordination.list({ limit: 50, cursor }, s);
      all.push(...p.items);
      if (!p.next_cursor) break;
      cursor = p.next_cursor;
      more = page === 5;
    }
    const byId = await names;
    const rows = all
      .filter((c) => waitsForApp(c, this.now()))
      .map((c): WaitingRow => {
        const places = c.state.data.barangay_ids.map((id) => byId.get(id) ?? '').filter(Boolean);
        return {
          key: 'contacts:' + c.id,
          kind: 'contacts',
          item: c.state.data.name,
          what: 'Verified, to put in the app · residents don’t see it now',
          where:
            places.length === 1 ? barangayShort(places[0]) : places.length ? plural(places.length, 'barangay', 'barangays') : 'Whole LGU',
          barangays: places,
          since: c.state.verification?.recorded_at ?? c.updated_at,
          link: ['/sakuna/hotlines/verify', c.id],
        };
      });
    return { rows, note: more ? 'Contacts to put in the app: only the first ' + all.length + ' contacts were read.' : '' };
  }

  /** Centers sent for approval that this person may approve (the server's answer per center), not prepared by them. */
  private async readReadiness(s: AbortSignal, names: Promise<Map<string, string>>, me: Person) {
    const centres: { id: string; name: string; barangay: string }[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const p = await this.readinessApi.centres('', cursor, s);
      centres.push(...p.items.map((c) => ({ id: c.id, name: c.name, barangay: bareBarangay(c.barangay ?? '') })));
      if (!p.next_cursor) break;
      cursor = p.next_cursor;
    }
    // Someone who sees every center (Super Admin) has no assignment list: the center profiles name them instead.
    if (!centres.length) {
      const byId = await names;
      let c: string | undefined;
      for (let page = 0; page < 10; page++) {
        const p = await this.profiles.list(c, s);
        for (const m of p.items)
          centres.push({ id: m.id, name: m.state.profile.name, barangay: byId.get(m.state.profile.barangay_id) ?? '' });
        if (!p.next_cursor) break;
        c = p.next_cursor;
      }
    }
    const want = centres.slice(0, WAITING_MAX_READS);
    let unread = 0;
    const views = await inBatches(want, 6, (c) =>
      this.readinessApi.get(c.id, s).then(
        (v) => [c, v] as const,
        () => {
          unread++;
          return [c, null] as const;
        },
      ),
    );
    const rows: WaitingRow[] = [];
    for (const [c, v] of views) {
      const d = v?.declaration;
      if (!v || d?.state !== 'submitted' || !v.capabilities?.approve) continue;
      if (d.submission?.preparer_person_id === me.id) continue;
      rows.push({
        key: 'readiness:' + c.id,
        kind: 'readiness',
        item: c.name,
        // 28 Dec 2026: with a newer server the last approval stays in force meanwhile.
        what: 'Sent for your approval · ' + (v.applicability?.available ? 'check-in goes on meanwhile' : 'check-in waits for it'),
        where: c.barangay ? barangayShort(c.barangay) : 'Not recorded',
        barangays: c.barangay ? [c.barangay] : [],
        since: d.submission?.recorded_at ?? '',
        link: ['/sakuna/centre-readiness', c.id],
      });
    }
    const over = centres.length - want.length;
    const note = [
      over > 0 ? 'only the first ' + want.length + ' of ' + centres.length + ' centers were checked' : '',
      unread ? plural(unread, 'center’s readiness', 'centers’ readiness') + ' could not be read' : '',
    ]
      .filter(Boolean)
      .join('; ');
    return { rows, note: note ? 'Center readiness to approve: ' + note + '.' : '' };
  }

  /** Barangay assessments waiting for validation that this person did not record (they may not validate their own). */
  private async readPreparedness(s: AbortSignal, user: Promise<string>) {
    const me = await user;
    const p = await this.preparedness.list({ group: 'pending', limit: 50 }, s);
    const rows: WaitingRow[] = p.items
      .filter((b) => b.group === 'pending' && !(me && b.assessment.recorded_by_user_id === me))
      .map((b) => ({
        key: 'preparedness:' + b.assessment.id,
        kind: 'preparedness' as const,
        item: 'Barangay ' + bareBarangay(b.assessment.barangay),
        what: 'Assessment to validate',
        where: barangayShort(b.assessment.barangay),
        barangays: [bareBarangay(b.assessment.barangay)],
        since: b.assessment.updated_at,
        link: ['/sakuna/barangay-preparedness', 'edit', b.assessment.barangay_id],
        query: { step: '3' },
      }));
    return { rows, note: p.next_cursor ? 'Preparedness to validate: only the first 50 were read.' : '' };
  }

  /**
   * The damage reports of each disaster (the server lists them one disaster at a time), read once for both damage lists: the ones
   * to validate and the ones to correct.
   */
  private async readDamage(s: AbortSignal): Promise<DamageRead> {
    const open = await this.damageDisasters(),
      want = open.slice(0, WAITING_MAX_READS);
    let unread = 0,
      why: unknown;
    const read = await inBatches(want, 5, async (d) => {
      try {
        // A completed disaster takes no corrected report any more, so only the ones to validate are listed for it.
        const all = await allDamageAssessments(this.damageApi, d.id, s);
        return all.filter((a) => d.state !== 'completed' || a.status === 'submitted').map((a) => ({ a, disaster: d.name }));
      } catch (e) {
        unread++;
        why = e;
        return [];
      }
    });
    const reports: DamageRead['reports'] = read.flat();
    // None could be read: the lists didn't answer. As an empty answer it took away the reports already on the screen.
    if (unread && unread === want.length) throw why;
    const note = [
      open.length > want.length ? 'only the first ' + want.length + ' disasters were read' : '',
      unread ? plural(unread, 'disaster’s reports', 'disasters’ reports') + ' could not be read' : '',
    ]
      .filter(Boolean)
      .join('; ');
    return { reports, note };
  }

  /**
   * Make-up packs waiting for a second approver. The queue has no make-up filter, so the open requests are read (what the
   * server gives when no stage is asked for) and the waiting packs kept; each one's decision says who asked for it (they may
   * not approve their own). Every stage was read before, closed requests too: past the town's first hundred no pack came here.
   */
  private async readMakeup(s: AbortSignal) {
    const waiting: { id: string; family: string; program: string }[] = [];
    let cursor: string | undefined,
      more = false;
    for (let page = 0; page < REQUEST_PAGES; page++) {
      const p = await this.intakes.queue({ contract: 'S07-ASSESSMENT-1', limit: 20, cursor }, s);
      for (const x of p.items)
        if ((x.intake.stage as string) === 'make_up_pending')
          waiting.push({ id: x.intake.id, family: x.family.family_name, program: x.program?.label ?? x.intake.program?.label ?? '' });
      if (!p.next_cursor) break;
      cursor = p.next_cursor;
      more = page === REQUEST_PAGES - 1;
    }
    let unread = 0;
    const read = await inBatches(waiting.slice(0, WAITING_MAX_READS), 6, (w) =>
      this.coverage.decision(w.id, s).then(
        (d) => ({ w, d }),
        () => {
          unread++;
          return { w, d: null };
        },
      ),
    );
    const rows: WaitingRow[] = [];
    for (const { w, d } of read) {
      const made = d?.manual_decision,
        mine = !!made?.actor?.person_id && made.actor.person_id === d?.actor?.person_id;
      if (mine || made?.make_up?.approval) continue;
      rows.push({
        key: 'makeup:' + w.id,
        kind: 'makeup',
        item: w.family,
        what: 'Make-up pack to approve' + (w.program ? ' · ' + w.program : ''),
        where: 'Relief request',
        barangays: [],
        since: made?.recorded_at ?? '',
        link: ['/sakuna/relief-and-logistics/needs', w.id],
      });
    }
    const note = [
      more ? 'only the oldest ' + REQUEST_PAGES * 20 + ' open requests were read' : '',
      waiting.length > WAITING_MAX_READS ? 'only the first ' + WAITING_MAX_READS + ' waiting packs were checked' : '',
      unread ? plural(unread, 'pack', 'packs') + ' could not be read' : '',
    ]
      .filter(Boolean)
      .join('; ');
    return { rows, note: note ? 'Make-up packs to approve: ' + note + '.' : '' };
  }

  /** Families on their way to a center this person receives at, ready to be received. */
  private async readTransfers(s: AbortSignal) {
    const ctx = await this.transfersApi.context(s);
    if (!ctx.capabilities.receive.allowed || !ctx.receiving_centre_ids.length) return { rows: [] };
    const label = new Map(ctx.receiving_centres.map((c) => [c.id, c.label]));
    let unread = 0,
      more = false,
      why: unknown;
    // Every one of them, at most a hundred: the Super Admin receives at all centers (core/super-admin-receiving.ts).
    const pages = await inBatches(ctx.receiving_centre_ids, 5, async (id) => {
      const items: Awaited<ReturnType<NormalTransferApi['inbox']>>['items'] = [];
      let cursor: string | undefined;
      try {
        // 28 Dec 2026: this asked for 50 a page, the server refuses more than 20, and no family on its way was ever listed.
        for (let page = 0; page < INBOX_PAGES; page++) {
          const p = await this.transfersApi.inbox(
            { contract: NORMAL_TRANSFER_CONTRACT, centre_id: id, state: 'in_transit', limit: INBOX_PAGE, ...(cursor ? { cursor } : {}) },
            s,
          );
          items.push(...p.items);
          if (!p.next_cursor) break;
          cursor = p.next_cursor;
          more ||= page === INBOX_PAGES - 1;
        }
      } catch (e) {
        unread++;
        why = e;
      }
      return { id, items };
    });
    // No center answered: the list didn't answer, so the families already on the screen stay on it.
    if (unread && unread === ctx.receiving_centre_ids.length) throw why;
    const rows: WaitingRow[] = pages.flatMap(({ id, items }) =>
      items
        .filter((r) => r.transfer.state === 'in_transit' && r.transfer.capabilities.receive.allowed)
        .map((r) => ({
          key: 'transfers:' + r.transfer.id,
          kind: 'transfers' as const,
          item: r.display.family_name,
          what: 'Receive ' + plural(r.transfer.member_ids.length, 'person', 'people') + ' on the way',
          where: label.get(id) ?? 'Your center',
          barangays: [],
          since: '',
          link: ['/sakuna/evacuee-monitoring/transfer', r.aggregate_id],
          query: { transfer: r.transfer.id, phase: 'receive' },
        })),
    );
    const note = [
      more ? 'more are coming than are listed here' : '',
      unread ? plural(unread, 'center', 'centers') + ' could not be read' : '',
    ]
      .filter(Boolean)
      .join('; ');
    return { rows, note: note ? 'Families on their way: ' + note + '.' : '' };
  }

  /**
   * C10 (25 Dec 2026): help families asked for in the app, until assistance is recorded for them; each opens the family's page,
   * where that is done. A page can be empty with more behind it (answered ones are passed over), so only its end ends the
   * reading. An older server has no such list: null, never an empty one.
   */
  private async readHelp(s: AbortSignal) {
    const rows: WaitingRow[] = [];
    let cursor: string | undefined,
      more = false;
    try {
      for (let page = 0; page < HELP_PAGES; page++) {
        const p = await this.evacuation.openRequests(cursor, s);
        for (const r of p.items)
          rows.push({
            key: 'help:' + r.id,
            kind: 'help',
            item: r.family_name,
            what: firstWords(r.request),
            where: r.centre_names.join(' and ') || 'Not in a center now',
            barangays: [],
            since: r.created_at,
            link: ['/sakuna/evacuee-monitoring/family', r.aggregate_id],
          });
        if (!p.next_cursor) break;
        cursor = p.next_cursor;
        more = page === HELP_PAGES - 1;
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
    return { rows, note: more ? 'Help asked in the app: only the oldest ' + rows.length + ' were read.' : '' };
  }

  /** S15: what the lists of dead, injured and missing ask of this person, one row for each disaster and step. */
  private async readCasualties(s: AbortSignal) {
    const rows: WaitingRow[] = [];
    for (const i of (await this.disasters.list(s)).items) {
      const c = i.figures.casualties;
      if (!c) continue;
      const row = (step: string, what: string) =>
        rows.push({
          key: 'casualties:' + step + ':' + i.disaster.id,
          kind: 'casualties',
          item: i.disaster.name,
          what,
          where: 'Whole LGU',
          barangays: [],
          since: '',
          link: ['/sakuna/disasters', i.disaster.id, 'casualties'],
        });
      if (c.to_check) row('check', plural(c.to_check, 'person', 'people') + ' to check on the list of dead, injured and missing');
      if (c.to_correct) row('correct', plural(c.to_correct, 'entry', 'entries') + ' returned to you: correct and save again');
      if (c.to_approve) row('approve', 'Everybody on the list of dead, injured and missing is checked: approve it');
    }
    return { rows, note: '' };
  }

  /**
   * The disasters whose damage reports may wait: the open ones, then those completed in the last weeks. A report sent before
   * the end can still be validated after it, and left this list on the day its disaster was completed (O4, 25 Dec 2026).
   */
  private async damageDisasters(): Promise<Disaster[]> {
    const open = await this.pinned.open(),
      since = manilaDay(this.now() - DAMAGE_AFTER_DAYS * DAY);
    return [
      ...open,
      ...this.pinned.every().filter((d) => d.state === 'completed' && manilaDay(d.completed_at ?? d.ended_on ?? d.updated_at) >= since),
    ];
  }
}

/** The rows a filter keeps: one barangay (rows for the whole LGU stay), and the Show choice; urgent reports first, then the oldest. */
export function waitingShown(rows: WaitingRow[], barangay: string, show: string, now: number): WaitingRow[] {
  const group = WAITING_KINDS.find((k) => k.group === show) ? show : '';
  return rows
    .filter((r) => !barangay || !r.barangays.length || r.barangays.includes(barangay))
    .filter((r) =>
      !show
        ? true
        : show === 'old'
          ? !!r.since && now - (instant(r.since) ?? now) > DAY
          : group
            ? KIND[r.kind].group === group
            : r.kind === show,
    )
    .sort(
      (a, b) =>
        Number(!!b.urgent) - Number(!!a.urgent) ||
        (a.since || '9999').localeCompare(b.since || '9999') ||
        a.kind.localeCompare(b.kind) ||
        a.item.localeCompare(b.item),
    );
}

/** The "Waiting for me" list on the overview: one card, urgent reports and then the oldest first, ten rows a page, each row opening its page. */
@Component({
  selector: 'app-sakuna-waiting',
  imports: [OverviewBlock, RouterLink, Pager],
  host: { style: 'display: contents' },
  template: `
    <app-overview-block heading="Waiting for me" span="full" subject="Work waiting for you" [state]="state()" [notes]="notes()" [filteredOut]="filteredOut()"
      [aside]="anyUrgent() ? 'Urgent reports first, then waiting longest' : 'Waiting longest first'" [emptyText]="emptyText()" (retry)="reader().retry()">
      <span head class="show"><label>Show
        <select (change)="setShow($any($event.target).value)">
          <option value="" [selected]="show() === ''">Everything{{ tally('') }}</option>
          <option value="old" [selected]="show() === 'old'">Waiting over a day{{ tally('old') }}</option>
          @for (k of reader().kinds(); track k.key) { <option [value]="k.key" [selected]="show() === k.key">{{ k.label }}{{ tally(k.key) }}</option> }
        </select></label></span>
      @if (paged().rows.length) {
        <!-- FI-57: below 60rem each row is a short card (styles.css, table.as-cards.wide). -->
        <table class="as-cards wide wt">
          <caption class="sr-only">Work waiting for you, urgent reports first, then waiting longest</caption>
          <thead><tr><th scope="col">Item</th><th scope="col">What is asked</th><th scope="col">Where</th><th scope="col">Waiting</th><th scope="col"><span class="sr-only">Open</span></th></tr></thead>
          <tbody>@for (r of paged().rows; track r.key) {
            <tr><td><span class="nm"><span class="it">{{ r.item }}</span><span class="kw">{{ word(r) }}@if (r.urgent) { <span class="pill plain tone-rose">{{ r.urgent }}</span> }</span></span></td>
              <td data-label="What is asked"><span class="wd">{{ r.what }}</span></td><td data-label="Where">{{ r.where }}</td>
              <td data-label="Waiting">@if (r.since) { @if (old(r)) { <span class="pill plain tone-gold">{{ since(r) }}</span> } @else { {{ since(r) }} } } @else { <span class="muted">Now</span> }</td>
              <td class="act"><a class="btn small" [routerLink]="r.link" [queryParams]="r.query ?? null" [fragment]="r.fragment" [attr.aria-label]="'Open ' + r.item">Open</a></td></tr>
          }</tbody>
        </table>
        <app-pager [total]="shown().length" [(page)]="page" label="Pages of the waiting list" />
      }
      @if (reader().loading().length && state() !== 'loading') { <p class="muted" role="status">Still reading: {{ stillReading() }}.</p> }
      @if (reader().failed() && state() !== 'error') { <button type="button" class="btn small again" (click)="reader().retry()">Try again</button> }
    </app-overview-block>
  `,
  styles: `
    .show label { display: inline-flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--muted); }
    .show select { min-height: var(--ctl-sm); max-width: 100%; padding: 0 var(--s-2); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); color: var(--ink); font: inherit; font-size: var(--fs-sm); }
    .wt { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); }
    .wt th { text-align: left; font-size: var(--fs-xs); font-weight: 500; color: var(--muted); padding: var(--s-1) var(--s-2); }
    .wt td { text-align: left; padding: var(--s-2); border-top: 1px solid var(--slate-50); color: var(--text); vertical-align: top; }
    .wt .nm { display: flex; flex-direction: column; gap: var(--s-0); }
    .wt .it { font-weight: 500; color: var(--ink); }
    .wt .kw { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); }
    /* A family's own words can hold a long run without a space (a link). */
    .wt .wd { overflow-wrap: anywhere; }
    .wt td.act { text-align: right; white-space: nowrap; }
    .again { align-self: flex-start; }
  `,
})
export class SakunaWaitingList {
  readonly reader = input.required<WaitingReader>();
  /** The overview's barangay filter (a bare name), or '' for all. */
  readonly barangay = input('');
  private readonly access = inject(AccessService);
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
    // What is sent for a second person while the part is open shows up without a reload (O2, 25 Dec 2026).
    effect((onCleanup) => {
      const reader = this.reader();
      untracked(() => onCleanup(reader.watch()));
    });
  }
  protected readonly shown = computed(() => waitingShown(this.reader().rows(), this.barangay(), this.show(), this.reader().now()));
  protected readonly paged = computed(() => pageOf(this.shown(), this.page()));
  protected readonly filteredOut = computed(
    () => !this.shown().length && !!this.reader().rows().length && !this.reader().unread(this.show()),
  );
  protected readonly notes = computed(() => this.reader().notes());
  protected readonly anyUrgent = computed(() => this.shown().some((r) => !!r.urgent));
  /** Only what these lists cover is called clear: a team to send and a family's relief request wait on their own pages. */
  protected readonly emptyText = computed(() => {
    const r = this.reader(),
      me = this.access.current();
    if (r.viewingAs()) return 'This list is the signed-in person’s own work. Stop viewing as someone else to see yours.';
    if (r.unread(this.show())) return 'This list is not read yet.';
    if (r.loading().length || r.failed()) return 'Nothing is waiting for you in the lists read so far.';
    return (
      'Nothing is waiting for you in the lists under Show.' +
      (canOpenSub(me, 'sakuna', 'command-and-response')
        ? r.kinds().some((k) => k.key === 'reports')
          ? ' Teams to send are in Command & response.'
          : ' New SOS and reports, and teams to send, are in Command & response.'
        : '') +
      (canOpenSub(me, 'sakuna', 'relief-and-logistics') ? ' Relief requests are in Relief & logistics.' : '')
    );
  });
  protected readonly state = computed<BlockState>(() => {
    const r = this.reader(),
      kinds = r.kinds();
    if (r.viewingAs()) return 'empty';
    if (!kinds.length) return 'denied';
    if (r.loading().length === kinds.length && !r.rows().length) return 'loading';
    if (kinds.every((k) => r.states()[k.key]?.state === 'error')) return 'error';
    return this.shown().length ? 'ok' : 'empty';
  });
  protected tally(show: string): string {
    return this.reader().tally(show, waitingShown(this.reader().rows(), this.barangay(), show, this.reader().now()).length);
  }
  protected word(r: WaitingRow): string {
    return KIND[r.kind].word;
  }
  protected old(r: WaitingRow): boolean {
    return !!r.since && this.reader().now() - (instant(r.since) ?? this.reader().now()) > DAY;
  }
  protected since(r: WaitingRow): string {
    return ago(r.since, this.reader().now());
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
