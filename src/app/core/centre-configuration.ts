import { Injectable, signal } from '@angular/core';
import { Person, can } from './access';
export type EvidenceKind = 'capacity' | 'assessment' | 'service';
export interface ConfigZone {
  id: string;
  name: string;
  archived: boolean;
}
export interface ConfigRoom {
  id: string;
  zone_id: string;
  name: string;
  people: number | null;
  accessible: 'Unknown' | 'Yes' | 'No';
  restrictions: string;
  archived: boolean;
}
export interface ConfigEvidence {
  id: string;
  kind: EvidenceKind;
  subject: string;
  claimed_assessor: string;
  qualification_source: string;
  status: 'Not assessed' | 'Ready' | 'Being set up' | 'Attention' | 'Unavailable';
  room_id: string | null;
  limit: number | null;
  unit: 'people';
  source: string;
  source_revision: string;
  effective: string;
  expires: string;
  finding: string;
  action: string;
  authorization: 'Unverified';
  entered_by: string;
}
export interface ConfigPolicy {
  source: string;
  revision: string;
  receiving_office: string;
  requirements: string;
  proposed_roles: string;
  separation: 'Unset' | 'Proposed separate reviewer' | 'Proposed same-author review';
  effective: string;
  expires: string;
  approver_policy: 'Unconfigured';
}
export interface ConfigSnapshot {
  id: string;
  version: number;
  dependency_revision: number;
  profile_revision: number;
  name: string;
  barangay: string;
  reported_capacity: number | null;
  zones: ConfigZone[];
  rooms: ConfigRoom[];
  evidence: ConfigEvidence[];
  policy: ConfigPolicy;
  review: 'Draft' | 'Submitted' | 'Revoked';
}
export interface ConfigEvent {
  id: string;
  action: string;
  actor: string;
  at: string;
  snapshot: ConfigSnapshot;
}
export type ConfigResult =
  | { ok: true; receipt: { uuid: string; version: number }; current: ConfigSnapshot }
  | { ok: false; code: 'denied' | 'invalid' | 'conflict' | 'unknown'; errors: string[] };
export const CONFIG_CENTRE = 'e526e0b9-6479-4e65-86a2-7a40e170af88';
export const blankEvidence = (kind: EvidenceKind): ConfigEvidence => ({
  id: crypto.randomUUID(),
  kind,
  subject: '',
  claimed_assessor: '',
  qualification_source: '',
  status: 'Not assessed',
  room_id: null,
  limit: null,
  unit: 'people',
  source: '',
  source_revision: '',
  effective: '',
  expires: '',
  finding: '',
  action: '',
  authorization: 'Unverified',
  entered_by: '',
});
export function configAccess(p: Person, write = false) {
  return (
    (p.superAdmin || p.scope === 'lgu' || p.scope.includes('Bacolod')) && can(p, 'sakuna', 'Centre configuration', write ? 'Edit' : 'View')
  );
}
const initial = (): ConfigSnapshot => ({
  id: CONFIG_CENTRE,
  version: 1,
  dependency_revision: 1,
  profile_revision: 1,
  name: 'Sample configuration centre',
  barangay: 'Bacolod',
  reported_capacity: null,
  zones: [],
  rooms: [],
  evidence: [],
  policy: {
    source: '',
    revision: '',
    receiving_office: '',
    requirements: '',
    proposed_roles: '',
    separation: 'Unset',
    effective: '',
    expires: '',
    approver_policy: 'Unconfigured',
  },
  review: 'Draft',
});
/** Local in-memory design adapter. Never registered as an API authority; refresh starts a new exercise. */
@Injectable({ providedIn: 'root' })
export class CentreConfigurationStore {
  private readonly record = signal(initial());
  private readonly events = signal<ConfigEvent[]>([]);
  private commands = new Map<string, { actor: string; body: string; version: number }>();
  read(p: Person) {
    if (!configAccess(p)) return null;
    const r = structuredClone(this.record());
    if (!can(p, 'sakuna', 'Centre configuration', 'View private evidence'))
      r.evidence = r.evidence.map((e) => ({
        ...e,
        source: 'Withheld',
        finding: 'Withheld',
        action: 'Withheld',
        claimed_assessor: 'Withheld',
        qualification_source: 'Withheld',
      }));
    return r;
  }
  history(p: Person) {
    return configAccess(p) && can(p, 'sakuna', 'Centre configuration', 'View private evidence') ? structuredClone(this.events()) : [];
  }
  receipt(p: Person, uuid: string) {
    if (!configAccess(p, true)) return null;
    const c = this.commands.get(uuid);
    return c?.actor === p.id ? { uuid, version: c.version } : null;
  }
  commit(
    p: Person,
    uuid: string,
    expected: number,
    action: 'rooms' | 'evidence' | 'policy' | 'submit' | 'revoke',
    input: unknown,
  ): ConfigResult {
    if (!configAccess(p, true)) return { ok: false, code: 'denied', errors: ['Scoped configuration edit permission is required.'] };
    const body = JSON.stringify({ expected, action, input }),
      previous = this.commands.get(uuid);
    if (!/^[0-9a-f-]{36}$/i.test(uuid)) return { ok: false, code: 'invalid', errors: ['A valid command reference is required.'] };
    if (previous)
      return previous.actor === p.id && previous.body === body
        ? { ok: true, receipt: { uuid, version: previous.version }, current: this.read(p)! }
        : { ok: false, code: 'conflict', errors: ['This reference belongs to a different command.'] };
    const current = this.record();
    if (current.version !== expected)
      return {
        ok: false,
        code: 'conflict',
        errors: ['Configuration changed. Compare the current version before you use it. Your changes are kept.'],
      };
    const next = structuredClone(current),
      errors: string[] = [];
    if (action === 'rooms') {
      const payload = structuredClone(input) as { zones: ConfigZone[]; rooms: ConfigRoom[] };
      const rooms = payload.rooms,
        zones = payload.zones;
      if (!Array.isArray(rooms) || !Array.isArray(zones)) return { ok: false, code: 'invalid', errors: ['Room list required.'] };
      if (new Set(zones.map((z) => z.id)).size !== zones.length || zones.some((z) => !z.id || !z.name.trim()))
        errors.push('Zones require stable unique references and names.');
      if (
        new Set(zones.filter((z) => !z.archived).map((z) => z.name.trim().toLowerCase())).size !== zones.filter((z) => !z.archived).length
      )
        errors.push('Active zone names must be unique.');
      if (current.zones.some((z) => !zones.some((n) => n.id === z.id))) errors.push('Archive zones instead of removing references.');
      if (zones.some((z) => z.archived && rooms.some((r) => r.zone_id === z.id && !r.archived)))
        errors.push('Archive active rooms before archiving their zone.');
      if (new Set(rooms.map((r) => r.id)).size !== rooms.length) errors.push('Room references must be unique.');
      for (const r of rooms)
        if (
          !r.id ||
          (!zones.some((z) => z.id === r.zone_id && !z.archived) && !r.archived) ||
          !r.name.trim() ||
          (r.people !== null && (!Number.isSafeInteger(r.people) || r.people < 0)) ||
          !['Unknown', 'Yes', 'No'].includes(r.accessible)
        )
          errors.push('Each room needs a zone, name and whole nonnegative person limit or Unknown.');
      if (current.rooms.some((r) => !rooms.some((n) => n.id === r.id))) errors.push('Archive existing rooms; do not remove their history.');
      if (
        new Set(rooms.filter((r) => !r.archived).map((r) => r.zone_id + '|' + r.name.trim().toLowerCase())).size !==
        rooms.filter((r) => !r.archived).length
      )
        errors.push('Active room names must be unique within a zone.');
      next.rooms = rooms;
      next.zones = zones;
    } else if (action === 'evidence') {
      if (!can(p, 'sakuna', 'Centre configuration', 'Manage evidence'))
        return { ok: false, code: 'denied', errors: ['Dedicated evidence permission is required.'] };
      const e = structuredClone(input) as ConfigEvidence;
      if (
        !['capacity', 'assessment', 'service'].includes(e.kind) ||
        !e.id ||
        !e.subject.trim() ||
        !e.source.trim() ||
        !e.source_revision.trim() ||
        !e.finding.trim()
      )
        errors.push('Record subject, evidence/source, source revision and finding.');
      const from = Date.parse(e.effective),
        until = Date.parse(e.expires);
      if (
        !/(Z|[+-]\d{2}:\d{2})$/.test(e.effective) ||
        !/(Z|[+-]\d{2}:\d{2})$/.test(e.expires) ||
        !Number.isFinite(from) ||
        !Number.isFinite(until) ||
        until <= from
      )
        errors.push('Record an effective time and a later expiry with timezone.');
      if (e.room_id && !next.rooms.some((r) => r.id === e.room_id && !r.archived))
        errors.push('Choose a current active room or centre-wide evidence.');
      if (e.unit !== 'people' || (e.kind === 'capacity' && (e.limit === null || !Number.isSafeInteger(e.limit) || e.limit < 0)))
        errors.push('Capacity evidence requires a whole person limit; beds and families are not converted.');
      if (e.kind === 'service' && !e.action.trim()) errors.push('Record the gap action, or explain that no action is proposed.');
      e.authorization = 'Unverified';
      e.entered_by = p.id;
      next.evidence = [...next.evidence.filter((old) => old.id !== e.id), e];
    } else if (action === 'policy') {
      const policy = structuredClone(input) as ConfigPolicy;
      if (!policy.source.trim() || !policy.revision.trim())
        errors.push('Record the policy source and revision; operational rules remain unverified.');
      for (const t of [policy.effective, policy.expires])
        if (t && (!/(Z|[+-]\d{2}:\d{2})$/.test(t) || !Number.isFinite(Date.parse(t))))
          errors.push('Proposed policy times require ISO dates with timezone.');
      if (policy.effective && policy.expires && Date.parse(policy.expires) <= Date.parse(policy.effective))
        errors.push('Proposed expiry must follow effective time.');
      policy.approver_policy = 'Unconfigured';
      next.policy = policy;
    } else if (action === 'submit') {
      if (!next.rooms.some((r) => !r.archived) || !next.evidence.length)
        errors.push('Record active rooms and source evidence before submitting configuration.');
      next.review = 'Submitted';
    } else {
      if (next.review !== 'Submitted') errors.push('Only submitted configuration can be withdrawn/revoked.');
      next.review = 'Revoked';
    }
    if (errors.length) return { ok: false, code: 'invalid', errors };
    if (['rooms', 'evidence', 'policy'].includes(action)) {
      next.dependency_revision++;
      next.review = 'Draft';
    }
    next.version++;
    this.record.set(next);
    this.commands.set(uuid, { actor: p.id, body, version: next.version });
    this.events.update((h) => [
      ...h,
      { id: crypto.randomUUID(), action, actor: p.id, at: new Date().toISOString(), snapshot: structuredClone(next) },
    ]);
    return { ok: true, receipt: { uuid, version: next.version }, current: this.read(p)! };
  }
}
