import { Injectable, signal } from '@angular/core';
import { Person, can, canOpenSub } from './access';
import { BARANGAYS } from './barangays';

export type IncidentStage = 'Received' | 'Validated' | 'Dispatched' | 'Responding' | 'Closure review' | 'Closed';
export interface ReviewMedia {
  name: string;
  type: string;
  size: number;
  url: string;
}
export interface CommandResource {
  id: string;
  version: number;
  name: string;
  kind: 'Team' | 'Vehicle' | 'Equipment';
  lead: string;
  roster: string;
  shift: string;
  capabilities: string;
  status: 'Needs check' | 'Available' | 'Unavailable' | 'Maintenance';
  rosterReady: boolean;
  equipmentReady: boolean;
  commsReady: boolean;
  notes: string;
  checkedAt: string;
  assignedTo: string | null;
}
export interface Assignment {
  team: string;
  vehicle: string;
  equipment: string;
  versions: Record<string, number>;
  lead: string;
  destination: string;
  instructions: string;
  suitable: boolean;
}
export interface ResponseAction {
  action: string;
  at: string;
  recordedAt?: string;
  kind?: 'response' | 'audit';
  notes: string;
  people: number | null;
  destination: string;
  receiver: string;
  reference: string;
  confirmed: boolean;
  media: ReviewMedia[];
}
export interface IncidentClosure {
  outcome: string;
  summary: string;
  people: number | null;
  destination: string;
  receiver: string;
  reference: string;
  handoffRequired: boolean;
  handoffConfirmed: boolean;
  noHandoffReason: string;
  evidence: ReviewMedia[];
  exception: string;
  followup: string;
}
export interface CommandIncident {
  id: string;
  version: number;
  title: string;
  source: string;
  reporter: string;
  barangay: string;
  category: string;
  severity: string;
  location: string;
  latitude: number | null;
  longitude: number | null;
  people: number | null;
  households: number | null;
  reportedRelation: { kind: 'None' | 'Household' | 'Family'; id: string; source: string };
  notes: string;
  media: ReviewMedia[];
  stage: IncidentStage;
  decision: string;
  verificationSource: string;
  verificationNotes: string;
  locationConfirmed: boolean;
  sourceChecked: boolean;
  needsReviewed: boolean;
  duplicatesChecked: boolean;
  duplicateOf: string;
  assignment: Assignment;
  timeline: ResponseAction[];
  closure: IncidentClosure;
  evidenceReviewed: boolean;
  handoffReviewed: boolean;
  evidenceArchive?: { at: string; reason: string; items: ReviewMedia[] }[];
  createdAt: string;
  updatedAt: string;
}
export const SEVERITIES = ['Critical', 'High', 'Moderate', 'Low', 'Unknown'];
export const RESPONSE_ACTIONS = [
  'En route',
  'Arrived on scene',
  'Assistance started',
  'Departed with evacuees',
  'Handoff complete',
  'Needs escalation',
];
const blankAssignment = (): Assignment => ({
  team: '',
  vehicle: '',
  equipment: '',
  versions: {},
  lead: '',
  destination: '',
  instructions: '',
  suitable: false,
});
const blankClosure = (): IncidentClosure => ({
  outcome: 'Resolved',
  summary: '',
  people: null,
  destination: '',
  receiver: '',
  reference: '',
  handoffRequired: true,
  handoffConfirmed: false,
  noHandoffReason: '',
  evidence: [],
  exception: '',
  followup: '',
});
export function newIncident(): CommandIncident {
  const now = new Date().toISOString();
  return {
    id: '',
    version: 0,
    title: '',
    source: 'Hotline',
    reporter: '',
    barangay: '',
    category: 'Rescue request',
    severity: 'Unknown',
    location: '',
    latitude: null,
    longitude: null,
    people: null,
    households: null,
    reportedRelation: { kind: 'None', id: '', source: '' },
    notes: '',
    media: [],
    stage: 'Received',
    decision: 'Needs more information',
    verificationSource: '',
    verificationNotes: '',
    locationConfirmed: false,
    sourceChecked: false,
    needsReviewed: false,
    duplicatesChecked: false,
    duplicateOf: '',
    assignment: blankAssignment(),
    timeline: [],
    closure: blankClosure(),
    evidenceReviewed: false,
    handoffReviewed: false,
    createdAt: now,
    updatedAt: now,
  };
}
export function commandPermission(p: Person, action: string): boolean {
  return canOpenSub(p, 'sakuna', 'command-and-response') && can(p, 'sakuna', 'Command & response', action);
}
export function canReadIncident(p: Person, i: CommandIncident): boolean {
  return commandPermission(p, 'View') && (p.superAdmin || p.scope === 'lgu' || p.scope.includes(i.barangay));
}
export function resourceAvailable(r: CommandResource): boolean {
  return (
    !r.assignedTo &&
    r.status === 'Available' &&
    r.rosterReady &&
    r.equipmentReady &&
    r.commsReady &&
    !!(r.lead.trim() && r.roster.trim() && r.shift.trim() && r.capabilities.trim() && r.notes.trim() && r.checkedAt)
  );
}
export function incidentActive(i: CommandIncident): boolean {
  return i.stage !== 'Closed' && !['Duplicate report', 'Not actionable'].includes(i.decision);
}
export function prioritizeIncidents(rows: CommandIncident[]): CommandIncident[] {
  return [...rows].sort(
    (a, b) =>
      SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}
/** Legacy acknowledgement is not proof of validation or dispatch. Historical closure is not new closure evidence. */
export function legacyIncidentStage(value: string): { stage: IncidentStage; notice: string } {
  return value === 'Closed'
    ? { stage: 'Closed', notice: 'Closed in the older app. Check the response and handoff records.' }
    : {
        stage: 'Received',
        notice:
          value === 'Acknowledged'
            ? 'Acknowledged in the older app. Not yet validated.'
            : 'New in the older app. Received and waiting for validation.',
      };
}
export function intakeErrors(i: CommandIncident): string[] {
  const e: string[] = [];
  if (!i.title.trim() || !i.reporter.trim() || !i.location.trim() || !i.notes.trim())
    e.push('Enter title, reporter/source contact, location description and immediate needs.');
  if (!BARANGAYS.some((b) => b.name === i.barangay)) e.push('Choose a registered barangay.');
  if (
    !['Citizen app', 'Barangay', 'Hotline', 'Responder', 'Walk-in'].includes(i.source) ||
    !['SOS alert', 'Rescue request', 'Flooding', 'Medical emergency', 'Fire', 'Road incident', 'Other'].includes(i.category) ||
    !SEVERITIES.includes(i.severity)
  )
    e.push('Choose a valid report source, category and severity.');
  if (i.people !== null && (!Number.isInteger(i.people) || i.people < 0))
    e.push('Affected people must be a whole number of zero or more, or unknown.');
  if (i.households !== null && (!Number.isInteger(i.households) || i.households < 0))
    e.push('Reported households must be a whole number of zero or more, or unknown.');
  if (
    !['None', 'Household', 'Family'].includes(i.reportedRelation.kind) ||
    (i.reportedRelation.kind !== 'None' && (!i.reportedRelation.id.trim() || !i.reportedRelation.source.trim()))
  )
    e.push('A reported household or family reference needs an ID and its source; no lookup is made.');
  if (i.reportedRelation.kind === 'None' && (i.reportedRelation.id.trim() || i.reportedRelation.source.trim()))
    e.push('Clear the reported reference or choose its household/family kind.');
  if ((i.latitude === null) !== (i.longitude === null)) e.push('Supply both GPS coordinates, or leave both unknown.');
  if (
    (i.latitude !== null && (!Number.isFinite(i.latitude) || i.latitude < -90 || i.latitude > 90)) ||
    (i.longitude !== null && (!Number.isFinite(i.longitude) || i.longitude < -180 || i.longitude > 180))
  )
    e.push('GPS latitude/longitude are outside valid bounds.');
  return e;
}
export function closureErrors(i: CommandIncident): string[] {
  const c = i.closure,
    e: string[] = [];
  if (
    !['Resolved', 'Referred', 'Unable to complete'].includes(c.outcome) ||
    !c.summary.trim() ||
    c.people === null ||
    !Number.isInteger(c.people) ||
    c.people < 0
  )
    e.push('Record closure outcome, response summary and a valid assisted-person count.');
  if (!c.evidence.length && !i.timeline.some((t) => t.media.length) && !c.exception.trim())
    e.push('Attach response evidence or explain the justified evidence exception.');
  if (c.handoffRequired && (!c.handoffConfirmed || !c.destination.trim() || !c.receiver.trim() || !c.reference.trim()))
    e.push('Confirm the receiving destination, staff and handoff reference.');
  if (!c.handoffRequired && !c.noHandoffReason.trim()) e.push('Explain why evacuee handoff does not apply.');
  if (c.outcome === 'Unable to complete' && !c.followup.trim())
    e.push('Record the unresolved need and follow-up owner before closure review.');
  return e;
}
export function invalidateResource(before: CommandResource, after: CommandResource) {
  if (
    JSON.stringify([before.name, before.kind, before.lead, before.roster, before.shift, before.capabilities, before.notes]) !==
    JSON.stringify([after.name, after.kind, after.lead, after.roster, after.shift, after.capabilities, after.notes])
  ) {
    after.status = 'Needs check';
    after.rosterReady = after.equipmentReady = after.commsReady = false;
  }
}
export interface CommandResult {
  ok: boolean;
  errors: string[];
  conflict?: boolean;
  id?: string;
}
const fail = (...errors: string[]): CommandResult => ({ ok: false, errors });

/** Isolated memory-only simulator for frontend review. No real dispatch or API fallback. */
@Injectable({ providedIn: 'root' })
export class CommandReviewStore {
  private readonly mediaUrls = new Set<string>();
  createMedia(file: File): ReviewMedia {
    const url = URL.createObjectURL(file);
    this.mediaUrls.add(url);
    return { name: file.name, type: file.type, size: file.size, url };
  }
  /** Submitted evidence remains referenced; only unreferenced local draft previews are released. */
  releaseUnusedMedia(drafts: ReviewMedia[] = []) {
    const used = new Set(
      [
        ...drafts,
        ...this.incidents().flatMap((i) => [
          ...i.media,
          ...i.closure.evidence,
          ...i.timeline.flatMap((t) => t.media),
          ...(i.evidenceArchive ?? []).flatMap((a) => a.items),
        ]),
      ].map((m) => m.url),
    );
    for (const url of this.mediaUrls)
      if (!used.has(url)) {
        URL.revokeObjectURL(url);
        this.mediaUrls.delete(url);
      }
  }
  readonly resources = signal<CommandResource[]>(
    ['Team', 'Vehicle', 'Equipment'].flatMap((kind, k) =>
      ['A', 'B'].map((suffix, j) => ({
        id: `RESOURCE-EX-${k}-${j}`,
        version: 1,
        name: `Exercise ${kind} ${suffix}`,
        kind: kind as CommandResource['kind'],
        lead: `Exercise custodian ${suffix}`,
        roster: 'Sample duty roster',
        shift: 'Exercise shift only',
        capabilities: 'Exercise assisted response',
        status: 'Available' as const,
        rosterReady: true,
        equipmentReady: true,
        commsReady: true,
        notes: 'Sample readiness inspection',
        checkedAt: new Date().toISOString(),
        assignedTo: j === 1 ? 'INC-EX-003' : null,
      })),
    ),
  );
  readonly incidents = signal<CommandIncident[]>(
    [0, 1, 2].map((n) => {
      const i = newIncident();
      i.id = `INC-EX-00${n + 1}`;
      i.version = 1;
      i.title = ['Exercise assisted evacuation', 'Exercise road obstruction', 'Exercise response in progress'][n];
      i.reporter = 'Sample caller';
      i.barangay = n === 1 ? 'Bangad' : 'Tawad';
      i.severity = SEVERITIES[n];
      i.location = 'Exercise location description';
      i.notes = 'Sample support request; no actual emergency';
      i.people = 3;
      i.createdAt = new Date(Date.now() - 3600000 + n * 60000).toISOString();
      if (n > 0) {
        i.stage = n === 1 ? 'Validated' : 'Responding';
        i.decision = 'Validated';
        i.verificationSource = 'Exercise barangay focal';
        i.verificationNotes = 'Sample field confirmation';
        i.locationConfirmed = i.sourceChecked = i.needsReviewed = i.duplicatesChecked = true;
      }
      if (n === 2) {
        i.assignment = {
          team: 'RESOURCE-EX-0-1',
          vehicle: 'RESOURCE-EX-1-1',
          equipment: 'RESOURCE-EX-2-1',
          versions: {},
          lead: 'Exercise custodian B',
          destination: 'Exercise receiving point · not a real center',
          instructions: 'Exercise response only',
          suitable: true,
        };
        i.timeline = [
          {
            action: 'En route',
            at: new Date(Date.now() - 1800000).toISOString(),
            notes: 'Sample response update',
            people: 0,
            destination: '',
            receiver: '',
            reference: '',
            confirmed: false,
            media: [],
          },
        ];
      }
      return i;
    }),
  );
  private readonly intakeKeys = new Map<string, string>();
  create(d: CommandIncident, key: string, p: Person): CommandResult {
    if (!canReadIncident(p, d) || !commandPermission(p, 'Edit'))
      return fail('Incident intake is outside your permission or barangay scope.');
    const known = this.intakeKeys.get(p.id + ':' + key);
    if (known) return { ok: true, errors: [], id: known };
    const e = intakeErrors(d);
    if (e.length) return { ok: false, errors: e };
    const i = structuredClone(d);
    i.id = 'INC-EX-' + crypto.randomUUID().slice(0, 8);
    i.version = 1;
    i.stage = 'Received';
    i.createdAt = i.updatedAt = new Date().toISOString();
    i.timeline = [this.audit('Report received', p)];
    this.incidents.update((rows) => [i, ...rows]);
    this.intakeKeys.set(p.id + ':' + key, i.id);
    return { ok: true, errors: [], id: i.id };
  }
  saveResource(d: CommandResource, p: Person): CommandResult {
    if (!commandPermission(p, 'View') || !commandPermission(p, 'Edit') || !(p.superAdmin || p.scope === 'lgu'))
      return fail('Resource management requires LGU-wide resource permission.');
    const current = this.resources().find((r) => r.id === d.id);
    if (current && current.version !== d.version)
      return { ok: false, conflict: true, errors: ['Resource readiness changed. Reload before saving.'] };
    if (current?.assignedTo) return fail('Assigned resources cannot be edited until the response is closed.');
    if (!d.name.trim() || !d.lead.trim() || !d.roster.trim() || !d.shift.trim() || !d.capabilities.trim() || !d.notes.trim())
      return fail('Supply resource name, lead/custodian, roster, shift, capabilities and inspection notes.');
    const next = structuredClone(d);
    next.id = current?.id || 'RESOURCE-EX-' + crypto.randomUUID().slice(0, 8);
    next.version = (current?.version ?? 0) + 1;
    next.assignedTo = null;
    next.checkedAt = new Date().toISOString();
    if (next.status === 'Available' && !resourceAvailable(next))
      return fail('Available requires current roster, equipment and communications checks.');
    this.resources.update((rows) => (current ? rows.map((r) => (r.id === next.id ? next : r)) : [...rows, next]));
    return { ok: true, errors: [], id: next.id };
  }
  act(
    d: CommandIncident,
    action: 'validate' | 'dispatch' | 'response' | 'propose closure' | 'close' | 'return',
    p: Person,
    event?: ResponseAction,
    reviewNote = '',
  ): CommandResult {
    const current = this.incidents().find((i) => i.id === d.id);
    const need = {
      validate: 'Verify',
      dispatch: 'Dispatch',
      response: 'Respond',
      'propose closure': 'Respond',
      close: 'Close',
      return: 'Close',
    }[action];
    if (!current || !canReadIncident(p, current) || !commandPermission(p, need))
      return fail('This incident/action is outside your permission or scope.');
    if (current.version !== d.version)
      return { ok: false, conflict: true, errors: ['Incident changed. Keep your draft and review the latest version.'] };
    const next = structuredClone(current);
    let resources = this.resources();
    if (action === 'validate') {
      if (!['Received', 'Validated'].includes(current.stage))
        return fail('Only received or validated reports can be revalidated before dispatch.');
      if (!d.verificationSource.trim() || !d.verificationNotes.trim() || !d.duplicatesChecked)
        return fail('Record verification source, notes and duplicate-report review.');
      if (d.decision === 'Validated' && (!d.locationConfirmed || !d.sourceChecked || !d.needsReviewed || d.severity === 'Unknown'))
        return fail('Validation requires confirmed location/source, reviewed needs and assessed severity.');
      if (
        d.decision === 'Duplicate report' &&
        (!d.duplicateOf || d.duplicateOf === d.id || !this.incidents().some((i) => i.id === d.duplicateOf && canReadIncident(p, i)))
      )
        return fail('Choose a different, accessible incident as the duplicate reference.');
      if (!['Validated', 'Needs more information', 'Duplicate report', 'Not actionable'].includes(d.decision))
        return fail('Choose a validation decision.');
      Object.assign(next, {
        decision: d.decision,
        verificationSource: d.verificationSource,
        verificationNotes: d.verificationNotes,
        severity: d.severity,
        people: d.people,
        households: d.households,
        location: d.location,
        locationConfirmed: d.locationConfirmed,
        sourceChecked: d.sourceChecked,
        needsReviewed: d.needsReviewed,
        duplicatesChecked: d.duplicatesChecked,
        duplicateOf: d.decision === 'Duplicate report' ? d.duplicateOf : '',
        stage: d.decision === 'Validated' ? 'Validated' : 'Received',
      });
      const e = intakeErrors(next);
      if (e.length) return { ok: false, errors: e };
    }
    if (action === 'dispatch') {
      if (current.stage !== 'Validated' || current.decision !== 'Validated' || !current.locationConfirmed)
        return fail('Dispatch requires a validated incident and confirmed location.');
      const a = d.assignment;
      if (!a.instructions.trim() || !a.suitable)
        return fail('Record instructions and confirm resource suitability for the reviewed needs.');
      const selected = [
        ['Team', a.team],
        ['Vehicle', a.vehicle],
        ['Equipment', a.equipment],
      ] as const;
      for (const [kind, id] of selected) {
        const r = resources.find((r) => r.id === id);
        if (!r || r.kind !== kind || !resourceAvailable(r)) return fail(`${kind} is not currently available. Select a ready resource.`);
        if (a.versions[id] !== r.version)
          return { ok: false, conflict: true, errors: [`${kind} readiness changed. Re-select after reviewing current readiness.`] };
      }
      const team = resources.find((r) => r.id === a.team)!;
      if (a.lead !== team.lead) return fail('Lead responder must match the selected team roster.');
      next.assignment = structuredClone(a);
      next.stage = 'Dispatched';
      resources = resources.map((r) =>
        [a.team, a.vehicle, a.equipment].includes(r.id) ? { ...r, assignedTo: d.id, version: r.version + 1 } : r,
      );
    }
    if (action === 'response') {
      if (
        !['Dispatched', 'Responding'].includes(current.stage) ||
        !event ||
        !RESPONSE_ACTIONS.includes(event.action) ||
        !event.notes.trim()
      )
        return fail('A dispatched response and action notes are required.');
      const at = Date.parse(event.at),
        latest = Date.parse(current.timeline.filter((t) => RESPONSE_ACTIONS.includes(t.action)).at(-1)?.at ?? current.createdAt);
      if (!Number.isFinite(at) || at < latest || at > Date.now())
        return fail('Action time must follow the latest event and cannot be in the future.');
      if (event.people !== null && (!Number.isInteger(event.people) || event.people < 0))
        return fail('People assisted must be a whole number of zero or more, or unknown.');
      if (
        event.action === 'Handoff complete' &&
        (!event.confirmed || !event.receiver.trim() || !event.reference.trim() || !event.destination.trim() || event.people === null)
      )
        return fail('Handoff requires confirmed receiver, destination, reference and person count.');
      next.stage = 'Responding';
      next.timeline.push({
        ...structuredClone(event),
        at: new Date(at).toISOString(),
        recordedAt: new Date().toISOString(),
        kind: 'response',
      });
    }
    if (action === 'propose closure') {
      if (current.stage !== 'Responding' || !current.timeline.some((t) => RESPONSE_ACTIONS.includes(t.action)))
        return fail('Record at least one response action before proposing closure.');
      next.closure = structuredClone(d.closure);
      next.evidenceReviewed = next.handoffReviewed = false;
      const replaced = current.closure.evidence.filter((old) => !next.closure.evidence.some((m) => m.url === old.url));
      if (replaced.length)
        next.evidenceArchive = [
          ...(next.evidenceArchive ?? []),
          {
            at: new Date().toISOString(),
            reason: 'Superseded closure-proposal evidence retained read-only',
            items: structuredClone(replaced),
          },
        ];
      const e = closureErrors(next);
      if (e.length) return { ok: false, errors: e };
      next.stage = 'Closure review';
    }
    if (action === 'close' || action === 'return') {
      if (current.stage !== 'Closure review') return fail('Submit a closure proposal before final review.');
      if (action === 'close') {
        const e = closureErrors(current);
        if (!d.evidenceReviewed) e.push('Review response evidence or its justified exception.');
        if (current.closure.handoffRequired && !d.handoffReviewed) e.push('Verify the receiving confirmation before closing.');
        if (e.length) return { ok: false, errors: e };
        next.stage = 'Closed';
        next.evidenceReviewed = true;
        next.handoffReviewed = d.handoffReviewed;
        resources = resources.map((r) =>
          r.assignedTo === d.id
            ? {
                ...r,
                assignedTo: null,
                status: 'Needs check',
                rosterReady: false,
                equipmentReady: false,
                commsReady: false,
                version: r.version + 1,
              }
            : r,
        );
      } else {
        if (!reviewNote.trim()) return fail('Record the correction reason before returning the proposal.');
        next.stage = 'Responding';
        next.evidenceReviewed = next.handoffReviewed = false;
        next.closure.handoffConfirmed = false;
      }
    }
    const audit = this.audit(action === 'response' ? 'Response recorded' : action, p);
    if (action === 'return') audit.notes += ' · Correction: ' + reviewNote.trim();
    next.timeline.push(audit);
    next.version++;
    next.updatedAt = new Date().toISOString();
    this.resources.set(resources);
    this.incidents.update((rows) => rows.map((i) => (i.id === next.id ? next : i)));
    return { ok: true, errors: [], id: next.id };
  }
  private audit(action: string, p: Person): ResponseAction {
    const now = new Date().toISOString();
    return {
      action,
      at: now,
      recordedAt: now,
      kind: 'audit',
      notes: `Exercise action by ${p.name}`,
      people: null,
      destination: '',
      receiver: '',
      reference: '',
      confirmed: false,
      media: [],
    };
  }
}
