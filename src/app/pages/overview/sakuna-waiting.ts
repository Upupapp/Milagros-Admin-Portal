import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, Person, can, canOpenSub } from '../../core/access';
import { AlertsApi, CanonicalAlert, everyAdvisory, writtenBy } from '../../core/alerts-api';
import { ApiError, describeError } from '../../core/api-client';
import { bareBarangay, barangayShort } from '../../core/barangays';
import { CentreProfilesApi } from '../../core/centre-profiles-api';
import { CentreReadinessApi } from '../../core/centre-readiness-api';
import { CommandApi } from '../../core/command-api';
import { CoordinationApi, CoordinationContact, waitsForApp } from '../../core/coordination-api';
import { DamageApi, DamageAssessment, allDamageAssessments } from '../../core/damage-api';
import { ago, instant } from '../../core/dates';
import { PinnedDisasters, canReadDisasters } from '../../core/disasters-api';
import { BarangayIds, typeLabel } from '../../core/incident-register-api';
import { NormalTransferApi } from '../../core/normal-transfer-api';
import { NORMAL_TRANSFER_CONTRACT } from '../../core/normal-transfer-types';
import { BlockState } from '../../core/overview';
import { PreparednessApi } from '../../core/preparedness-api';
import { ReliefCoverageApi } from '../../core/relief-coverage-api';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { Pager, pageOf } from '../pager';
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
 */
export type WaitingKind =
  'closures' | 'handovers' | 'advisories' | 'contacts' | 'readiness' | 'preparedness' | 'damage' | 'corrections' | 'makeup' | 'transfers';

/** Each list's name (the Show filter and the notes), and the short word a row carries. */
export const WAITING_KINDS: {
  key: WaitingKind;
  label: string;
  word: string;
  group: 'incidents' | 'approvals' | 'corrections' | 'evacuees';
}[] = [
  { key: 'closures', label: 'Incident closures to review', word: 'Closure review', group: 'incidents' },
  { key: 'handovers', label: 'Handovers sent to you', word: 'Handover', group: 'incidents' },
  { key: 'advisories', label: 'Advisories to review, approve or publish', word: 'Advisory', group: 'approvals' },
  { key: 'contacts', label: 'Contacts to put in the app', word: 'Contact', group: 'approvals' },
  { key: 'readiness', label: 'Center readiness to approve', word: 'Center readiness', group: 'approvals' },
  { key: 'preparedness', label: 'Preparedness to validate', word: 'Preparedness', group: 'approvals' },
  { key: 'damage', label: 'Damage reports to validate', word: 'Damage report', group: 'approvals' },
  { key: 'corrections', label: 'Damage reports to correct', word: 'Damage report', group: 'corrections' },
  { key: 'makeup', label: 'Make-up packs to approve', word: 'Make-up pack', group: 'approvals' },
  { key: 'transfers', label: 'Families on their way to your center', word: 'Transfer', group: 'evacuees' },
];
const KIND = Object.fromEntries(WAITING_KINDS.map((k) => [k.key, k])) as Record<WaitingKind, (typeof WAITING_KINDS)[number]>;
/** At most this many centers' readiness records, and make-up packs' decisions, are read (one read each). */
export const WAITING_MAX_READS = 40;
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
  link: string[];
  query?: Record<string, string>;
  fragment?: string;
}
export type WaitingState = 'off' | 'loading' | 'ok' | 'partial' | 'denied' | 'error';
export interface WaitingKindState {
  state: WaitingState;
  /** Why the list is incomplete or missing, in a sentence. */
  note?: string;
}

const plural = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many);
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
    makeup: sub('relief-and-logistics') && may('Relief & logistics', 'Approve make-up packs'),
    transfers: mode === 'api' && sub('evacuee-monitoring') && may('Evacuee monitoring', 'Receive evacuation'),
  };
}

/**
 * The lists, read when the part opens (not with every overview read) and again on Try again. Each list fills in as it
 * arrives; one that fails says so and leaves the others standing. Viewing as someone else reads nothing: the lists are
 * answered for the signed-in person, and no one acts for another.
 */
export class WaitingReader {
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
  private readonly intakes = inject(ReliefIntakeApi);
  private readonly coverage = inject(ReliefCoverageApi);
  private readonly transfersApi = inject(NormalTransferApi);

  readonly rows = signal<WaitingRow[]>([]);
  readonly states = signal<Partial<Record<WaitingKind, WaitingKindState>>>({});
  /** When the lists were read (for "waiting over a day"). */
  readonly now = signal(Date.now());
  /** Viewing as someone else: nothing is read. */
  readonly viewingAs = signal(false);
  private abort: AbortController | null = null;
  private loadedFor = '';
  constructor() {
    inject(DestroyRef).onDestroy(() => this.abort?.abort());
  }

  readonly kinds = computed(() => WAITING_KINDS.filter((k) => (this.states()[k.key]?.state ?? 'off') !== 'off'));
  readonly loading = computed(() => this.kinds().filter((k) => this.states()[k.key]?.state === 'loading'));
  readonly failed = computed(() => this.kinds().some((k) => this.states()[k.key]?.state === 'error'));
  readonly notes = computed(() =>
    this.kinds()
      .map((k) => this.states()[k.key]?.note ?? '')
      .filter(Boolean),
  );

  /** Reads every list once per signed-in person; `force` reads them again. */
  load(force = false): void {
    const me = this.access.current(),
      viewing = !!this.access.viewingAs();
    const who = me.id + (viewing ? ':as' : '');
    if (!force && this.loadedFor === who) return;
    this.loadedFor = who;
    this.abort?.abort();
    const ctl = new AbortController();
    this.abort = ctl;
    const s = ctl.signal;
    this.now.set(Date.now());
    this.rows.set([]);
    this.viewingAs.set(viewing);
    const may = waitingAccess(me, this.access.mode === 'local' ? 'local' : 'api');
    const on = (k: WaitingKind) => may[k] && !viewing;
    this.states.set(
      Object.fromEntries(
        WAITING_KINDS.map((k): [WaitingKind, WaitingKindState] => [k.key, { state: on(k.key) ? 'loading' : 'off' }]),
      ) as Partial<Record<WaitingKind, WaitingKindState>>,
    );
    if (viewing) return;
    // The signed-in account's user id (lists that name the person who proposed or recorded by user id).
    const user = this.preparedness
      .identity(s)
      .then((r) => r.user?.id ?? '')
      .catch(() => '');
    const names = this.ids
      .byName()
      .then((m) => new Map([...m].map(([name, id]) => [id, name])))
      .catch(() => new Map<string, string>());
    const run = (kind: WaitingKind, read: () => Promise<{ rows: WaitingRow[]; note?: string }>) => {
      if (!on(kind)) return;
      read().then(
        (r) => {
          if (s.aborted) return;
          this.rows.update((all) => [...all.filter((x) => x.kind !== kind), ...r.rows]);
          this.set(kind, r.note ? { state: 'partial', note: r.note } : { state: 'ok' });
        },
        (e) => {
          if (s.aborted) return;
          this.set(
            kind,
            e instanceof ApiError && e.status === 403
              ? { state: 'denied', note: KIND[kind].label + ' are not in your access.' }
              : { state: 'error', note: KIND[kind].label + ' could not be read. ' + describeError(e) },
          );
        },
      );
    };
    run('closures', () => this.readClosures(s, user));
    run('handovers', () => this.readHandovers(s));
    run('advisories', () => this.readAdvisories(s, me));
    run('contacts', () => this.readContacts(s, names));
    run('readiness', () => this.readReadiness(s, names, me));
    run('preparedness', () => this.readPreparedness(s, user));
    const reports = on('damage') || on('corrections') ? this.readDamage(s) : null;
    for (const kind of ['damage', 'corrections'] as const) run(kind, async () => damageRows(kind, await reports!));
    run('makeup', () => this.readMakeup(s));
    run('transfers', () => this.readTransfers(s));
  }
  private set(kind: WaitingKind, st: WaitingKindState) {
    this.states.update((all) => ({ ...all, [kind]: st }));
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

  /** Handovers other offices sent to this person, not yet confirmed and still current. */
  private async readHandovers(s: AbortSignal) {
    const rows: WaitingRow[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 4; page++) {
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
    }
    return { rows };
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
        what: 'Sent for your approval · check-in waits for it',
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
   * The damage reports of each open disaster (the server lists them one disaster at a time), read once for both damage lists: the ones
   * to validate and the ones to correct.
   */
  private async readDamage(s: AbortSignal): Promise<DamageRead> {
    await this.pinned.refresh();
    const open = this.pinned.items();
    const reports: DamageRead['reports'] = [];
    let unread = 0;
    for (const d of open.slice(0, 5)) {
      try {
        for (const a of await allDamageAssessments(this.damageApi, d.id, s)) reports.push({ a, disaster: d.name });
      } catch {
        unread++;
      }
    }
    const note = [
      open.length > 5 ? 'only the first 5 open disasters were read' : '',
      unread ? plural(unread, 'disaster’s reports', 'disasters’ reports') + ' could not be read' : '',
    ]
      .filter(Boolean)
      .join('; ');
    return { reports, note };
  }

  /**
   * Make-up packs waiting for a second approver. The queue has no make-up filter, so every stage is read and the
   * waiting ones kept; each one's decision says who asked for it (they may not approve their own).
   */
  private async readMakeup(s: AbortSignal) {
    const waiting: { id: string; family: string; program: string }[] = [];
    let cursor: string | undefined,
      more = false;
    for (let page = 0; page < 5; page++) {
      const p = await this.intakes.queue({ contract: 'S07-ASSESSMENT-1', stage: 'all', limit: 20, cursor }, s);
      for (const x of p.items)
        if ((x.intake.stage as string) === 'make_up_pending')
          waiting.push({ id: x.intake.id, family: x.family.family_name, program: x.program?.label ?? x.intake.program?.label ?? '' });
      if (!p.next_cursor) break;
      cursor = p.next_cursor;
      more = page === 4;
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
      more ? 'only the most recent requests were read' : '',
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
    let unread = 0;
    const pages = await inBatches(ctx.receiving_centre_ids.slice(0, 20), 4, (id) =>
      this.transfersApi.inbox({ contract: NORMAL_TRANSFER_CONTRACT, centre_id: id, state: 'in_transit', limit: 50 }, s).then(
        (p) => ({ id, items: p.items }),
        () => {
          unread++;
          return { id, items: [] };
        },
      ),
    );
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
    return { rows, note: unread ? 'Families on their way: ' + plural(unread, 'center', 'centers') + ' could not be read.' : '' };
  }
}

/** The rows a filter keeps: one barangay (rows for the whole LGU stay), and the Show choice; oldest first. */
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
    .sort((a, b) => (a.since || '9999').localeCompare(b.since || '9999') || a.kind.localeCompare(b.kind) || a.item.localeCompare(b.item));
}

/** The "Waiting for me" list on the overview: one card, oldest first, ten rows a page, each row opening its page. */
@Component({
  selector: 'app-sakuna-waiting',
  imports: [OverviewBlock, RouterLink, Pager],
  host: { style: 'display: contents' },
  template: `
    <app-overview-block heading="Waiting for me" span="full" subject="Work waiting for you" [state]="state()" [notes]="notes()" [filteredOut]="filteredOut()"
      aside="Waiting longest first" [emptyText]="emptyText()" (retry)="reader().load(true)">
      <span head class="show"><label>Show
        <select (change)="setShow($any($event.target).value)">
          <option value="" [selected]="show() === ''">Everything ({{ count('') }})</option>
          <option value="old" [selected]="show() === 'old'">Waiting over a day ({{ count('old') }})</option>
          @for (k of reader().kinds(); track k.key) { <option [value]="k.key" [selected]="show() === k.key">{{ k.label }} ({{ count(k.key) }})</option> }
        </select></label></span>
      @if (paged().rows.length) {
        <!-- FI-57: below 60rem each row is a short card (styles.css, table.as-cards.wide). -->
        <table class="as-cards wide wt">
          <caption class="sr-only">Work waiting for you, waiting longest first</caption>
          <thead><tr><th scope="col">Item</th><th scope="col">What is asked</th><th scope="col">Where</th><th scope="col">Waiting</th><th scope="col"><span class="sr-only">Open</span></th></tr></thead>
          <tbody>@for (r of paged().rows; track r.key) {
            <tr><td><span class="nm"><span class="it">{{ r.item }}</span><span class="kw">{{ word(r) }}</span></span></td>
              <td data-label="What is asked">{{ r.what }}</td><td data-label="Where">{{ r.where }}</td>
              <td data-label="Waiting">@if (r.since) { @if (old(r)) { <span class="pill plain tone-gold">{{ since(r) }}</span> } @else { {{ since(r) }} } } @else { <span class="muted">Now</span> }</td>
              <td class="act"><a class="btn small" [routerLink]="r.link" [queryParams]="r.query ?? null" [fragment]="r.fragment" [attr.aria-label]="'Open ' + r.item">Open</a></td></tr>
          }</tbody>
        </table>
        <app-pager [total]="shown().length" [(page)]="page" label="Pages of the waiting list" />
      }
      @if (reader().loading().length && state() !== 'loading') { <p class="muted" role="status">Still reading: {{ stillReading() }}.</p> }
      @if (reader().failed() && state() !== 'error') { <button type="button" class="btn small again" (click)="reader().load(true)">Try again</button> }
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
    .wt .kw { font-size: var(--fs-xs); color: var(--muted); }
    .wt td.act { text-align: right; white-space: nowrap; }
    .again { align-self: flex-start; }
  `,
})
export class SakunaWaitingList {
  readonly reader = input.required<WaitingReader>();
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
  }
  protected readonly shown = computed(() => waitingShown(this.reader().rows(), this.barangay(), this.show(), this.reader().now()));
  protected readonly paged = computed(() => pageOf(this.shown(), this.page()));
  protected readonly filteredOut = computed(() => !!this.show() && !this.shown().length && !!this.reader().rows().length);
  protected readonly notes = computed(() => this.reader().notes());
  protected readonly emptyText = computed(() =>
    this.reader().viewingAs()
      ? 'This list is the signed-in person’s own work. Stop viewing as someone else to see yours.'
      : 'Nothing is waiting for you. Every list you can act on is clear.',
  );
  protected readonly state = computed<BlockState>(() => {
    const r = this.reader(),
      kinds = r.kinds();
    if (r.viewingAs()) return 'empty';
    if (!kinds.length) return 'denied';
    if (r.loading().length === kinds.length) return 'loading';
    if (kinds.every((k) => r.states()[k.key]?.state === 'error')) return 'error';
    return this.shown().length ? 'ok' : 'empty';
  });
  protected count(show: string): number {
    return waitingShown(this.reader().rows(), this.barangay(), show, this.reader().now()).length;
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
