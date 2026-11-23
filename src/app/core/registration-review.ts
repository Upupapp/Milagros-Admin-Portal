import { Injectable, computed, inject, signal } from '@angular/core';
import { Person, can, canOpenSub } from './access';
import { CentreOccupancy, CentreReviewStore, ExerciseCentre } from './centre-review';
export interface EvacMember {
  id: string;
  name: string;
  accessible: boolean;
  support: string;
}
export interface EvacIdentity {
  id: string;
  household_id: string;
  name: string;
  barangay: string;
  account_verified: boolean;
  exercise_qr: string;
  members: EvacMember[];
}
export const EVAC_IDENTITIES: EvacIdentity[] = [
  {
    id: 'FAMILY-EX-A',
    household_id: 'HOUSEHOLD-EX-A',
    name: 'Exercise Family A',
    barangay: 'Matanglad',
    account_verified: true,
    exercise_qr: 'EXERCISE-NOT-VALID-QR-A',
    members: [
      { id: 'MEMBER-EX-A1', name: 'Exercise member A1', accessible: true, support: 'Exercise accessible boarding support' },
      { id: 'MEMBER-EX-A2', name: 'Exercise member A2', accessible: false, support: '' },
    ],
  },
  {
    id: 'FAMILY-EX-B',
    household_id: 'HOUSEHOLD-EX-B',
    name: 'Exercise Family B',
    barangay: 'Matanglad',
    account_verified: false,
    exercise_qr: '',
    members: [
      { id: 'MEMBER-EX-B1', name: 'Exercise member B1', accessible: false, support: 'Verification pending; exercise support review' },
    ],
  },
  {
    id: 'FAMILY-EX-C',
    household_id: 'HOUSEHOLD-EX-C',
    name: 'Exercise Family C',
    barangay: 'Tawad',
    account_verified: true,
    exercise_qr: 'EXERCISE-NOT-VALID-QR-C',
    members: [{ id: 'MEMBER-EX-C1', name: 'Exercise member C1', accessible: false, support: '' }],
  },
];
export type Presence = 'Not arrived' | 'Present' | 'In transit' | 'Checked out';
export interface RegistrationEvent {
  id: string;
  type: string;
  occurred_at: string;
  recorded_at: string;
  actor: string;
  source: string;
  member_ids: string[];
}
export interface EvacAssistance {
  id: string;
  kind: string;
  member_ids: string[];
  provider: string;
  at: string;
  follow_up: string;
  relief_ref: string;
  source: string;
}
export interface EvacTransfer {
  id: string;
  stage: 'Reserved' | 'Departed' | 'Received' | 'Cancelled';
  target_id: string;
  zone_id: string;
  member_ids: string[];
  target_version: number;
  transport: string;
  route: string;
  receiver: string;
  family_access: string;
  source: string;
  reserved_at: string;
  departed_at: string | null;
  received_at: string | null;
}
export interface EvacRegistration {
  id: string;
  version: number;
  family_id: string;
  centre_id: string;
  zone_id: string;
  identity_method: 'Exercise QR reference' | 'Staff fallback';
  identity_source: string;
  identity_pending: boolean;
  arrival_at: string;
  placement_at: string;
  members: { member_id: string; state: Presence; arrived_at: string | null; departed_at: string | null; checked_out_at: string | null }[];
  assistance: EvacAssistance[];
  transfer: EvacTransfer | null;
  history: RegistrationEvent[];
}
export type EvacResult =
  | { ok: true; registration: EvacRegistration; replayed: boolean }
  | { ok: false; code: 'denied' | 'invalid' | 'conflict' | 'duplicate'; errors: string[] };
export interface CheckInWrite {
  key: string;
  family_id: string;
  member_ids: string[];
  centre_id: string;
  zone_id: string;
  expected_centre_version: number;
  method: EvacRegistration['identity_method'];
  qr_reference?: string;
  identity_source: string;
  physical_arrival: boolean;
  at: string;
  arrival_source: string;
  gaps_reviewed: boolean;
  existing_id?: string;
  expected_version?: number;
}
export interface TransferWrite {
  key: string;
  target_id: string;
  zone_id: string;
  expected_target_version: number;
  transport: string;
  route: string;
  receiver: string;
  family_access: string;
  source: string;
  gaps_reviewed: boolean;
}
export const registrationPermission = (p: Person, action = 'View') =>
  canOpenSub(p, 'sakuna', 'evacuee-monitoring') && can(p, 'sakuna', 'Evacuee monitoring', action);
const inScope = (p: Person, barangay: string) => p.superAdmin || p.scope === 'lgu' || p.scope.includes(barangay);
const fail = (code: 'denied' | 'invalid' | 'conflict' | 'duplicate', message: string): EvacResult => ({
  ok: false,
  code,
  errors: [message],
});
const validTime = (at: string, after?: string) =>
  Number.isFinite(Date.parse(at)) && Date.parse(at) <= Date.now() && (!after || Date.parse(at) >= Date.parse(after));
const pending = (r: EvacRegistration) => !!r.transfer && ['Reserved', 'Departed'].includes(r.transfer.stage);
export function registrationState(r: EvacRegistration) {
  return r.transfer?.stage === 'Departed'
    ? 'In transit'
    : r.transfer?.stage === 'Reserved'
      ? 'Reserved transfer'
      : r.members.some((m) => m.state === 'Present')
        ? 'Present'
        : 'Checked out';
}
@Injectable({ providedIn: 'root' })
export class RegistrationReviewStore {
  readonly centres = inject(CentreReviewStore);
  readonly all = signal<EvacRegistration[]>([]);
  readonly intakeDraft = signal<CheckInWrite | null>(null);
  readonly intakeOwner = signal('');
  private receipts = new Map<string, { fingerprint: string; id: string }>();
  readonly counts = computed(() => {
    const result = new Map<
      string,
      { people: number; families: Set<string>; reservedPeople: number; reservedFamilies: Set<string>; at: string | null }
    >();
    const row = (id: string) => {
      if (!result.has(id)) result.set(id, { people: 0, families: new Set(), reservedPeople: 0, reservedFamilies: new Set(), at: null });
      return result.get(id)!;
    };
    for (const r of this.all()) {
      const present = r.members.filter((m) => m.state === 'Present').length;
      if (present) {
        const c = row(r.centre_id);
        c.people += present;
        c.families.add(r.family_id);
      }
      if (pending(r)) {
        const c = row(r.transfer!.target_id);
        c.reservedPeople += r.transfer!.member_ids.length;
        c.reservedFamilies.add(r.family_id);
      }
      const events = r.history.filter((e) => e.type !== 'Assistance');
      const at =
        events
          .map((e) => e.recorded_at)
          .sort()
          .at(-1) ?? null;
      for (const id of [r.centre_id, ...(r.transfer ? [r.transfer.target_id] : [])]) {
        const c = row(id);
        if (at && (!c.at || at > c.at)) c.at = at;
      }
    }
    return result;
  });
  constructor() {
    this.centres.bindRegistrationLedger((id) => this.occupancy(id));
  }
  occupancy(id: string): CentreOccupancy {
    const c = this.counts().get(id);
    return {
      people: c?.people ?? 0,
      families: c?.families.size ?? 0,
      reservedPeople: c?.reservedPeople ?? 0,
      reservedFamilies: c?.reservedFamilies.size ?? 0,
      source: 'Sample registrations · no real admissions',
      at: c?.at ?? null,
    };
  }
  identity(id: string) {
    return EVAC_IDENTITIES.find((f) => f.id === id);
  }
  identitiesFor(p: Person) {
    return registrationPermission(p) ? EVAC_IDENTITIES.filter((f) => inScope(p, f.barangay)) : [];
  }
  byId(id: string) {
    return this.all().find((r) => r.id === id);
  }
  canRead(p: Person, r: EvacRegistration) {
    const family = this.identity(r.family_id),
      source = this.centres.byId(r.centre_id),
      target = pending(r) ? this.centres.byId(r.transfer!.target_id) : null;
    return (
      registrationPermission(p) &&
      !!family &&
      inScope(p, family.barangay) &&
      ((!!source && inScope(p, source.barangay)) || (!!target && inScope(p, target.barangay)))
    );
  }
  active(family_id: string) {
    return this.all().find(
      (r) => r.family_id === family_id && (pending(r) || r.members.some((m) => m.state === 'Present' || m.state === 'In transit')),
    );
  }
  zoneCounts(centre_id: string, zone_id: string, excludeReservation?: string) {
    let present = 0,
      reserved = 0;
    for (const r of this.all()) {
      if (r.centre_id === centre_id && r.zone_id === zone_id) present += r.members.filter((m) => m.state === 'Present').length;
      if (r.id !== excludeReservation && pending(r) && r.transfer!.target_id === centre_id && r.transfer!.zone_id === zone_id)
        reserved += r.transfer!.member_ids.length;
    }
    return { present, reserved };
  }
  private replay(p: Person, kind: string, key: string, logical: unknown): EvacResult | undefined {
    if (!key) return fail('invalid', 'A stable exercise action reference is required.');
    const old = this.receipts.get(p.id + ':' + kind + ':' + key);
    if (!old) return;
    const r = this.byId(old.id);
    if (old.fingerprint !== JSON.stringify(logical))
      return fail('invalid', 'This action reference was already used with different input; begin a deliberate new action.');
    return r && this.canRead(p, r)
      ? { ok: true, registration: structuredClone(r), replayed: true }
      : fail('denied', 'The prior receipt is unavailable in your scope.');
  }
  private commit(p: Person, r: EvacRegistration, kind: string, key: string, logical: unknown, at: string, source: string): EvacResult {
    r.version++;
    const affected = (logical as { member_ids?: string[] }).member_ids ?? r.transfer?.member_ids ?? [];
    r.history.push({
      member_ids: [...affected],
      id: crypto.randomUUID(),
      type: kind,
      occurred_at: at,
      recorded_at: new Date().toISOString(),
      actor: p.id,
      source,
    });
    this.all.update((rows) => [r, ...rows.filter((old) => old.id !== r.id)]);
    this.receipts.set(p.id + ':' + kind + ':' + key, { fingerprint: JSON.stringify(logical), id: r.id });
    return { ok: true, registration: structuredClone(r), replayed: false };
  }
  private guard(p: Person, id: string, expected: number, action: string): EvacRegistration | EvacResult {
    const r = this.byId(id);
    if (!r || !this.canRead(p, r) || !registrationPermission(p, action))
      return fail('denied', 'This registration/action is outside your dedicated staff access.');
    if (r.version !== expected)
      return fail('conflict', 'The family registration changed. Your input is kept; compare it with the latest version before acting.');
    return structuredClone(r);
  }
  private placement(
    p: Person,
    centre_id: string,
    zone_id: string,
    expected: number,
    members: EvacMember[],
    excludeReservation?: string,
  ): ExerciseCentre | EvacResult {
    const c = this.centres.byId(centre_id);
    if (!c || !inScope(p, c.barangay)) return fail('denied', 'The receiving facility is outside your scope.');
    if (c.version !== expected)
      return fail('conflict', 'Facility or zone evidence changed. Reload and deliberately review the current placement.');
    const z = c.zones.find((z) => z.id === zone_id);
    if (c.status !== 'Open' || c.inspection !== 'Reviewed safe' || c.capacity === null || !z || z.capacity === null)
      return fail(
        'invalid',
        'Exercise placement needs an open, inspected facility and a known-capacity zone; operational admission remains unavailable.',
      );
    if (members.some((m) => m.accessible) && z.accessible !== 'Yes')
      return fail('invalid', 'Selected support needs require a reviewed accessible zone.');
    const count = this.occupancy(c.id),
      own = excludeReservation ? this.byId(excludeReservation) : undefined;
    const held = own && pending(own) && own.transfer!.target_id === c.id ? own.transfer!.member_ids.length : 0;
    const zone = this.zoneCounts(c.id, z.id, excludeReservation);
    if (
      (count.people ?? 0) + (count.reservedPeople ?? 0) - held + members.length > c.capacity ||
      zone.present + zone.reserved + members.length > z.capacity
    )
      return fail('invalid', 'Current present people plus held reservations leave insufficient facility or zone capacity.');
    return c;
  }
  checkIn(p: Person, b: CheckInWrite): EvacResult {
    const f = this.identity(b.family_id),
      c = this.centres.byId(b.centre_id);
    if (!registrationPermission(p, 'Check in') || !f || !c || !inScope(p, f.barangay) || !inScope(p, c.barangay))
      return fail('denied', 'Scoped evacuation Check in authority is required.');
    const { expected_version, expected_centre_version, ...logical } = b;
    const replay = this.replay(p, 'Check in', b.key, logical);
    if (replay) return replay;
    if (
      !b.member_ids.length ||
      new Set(b.member_ids).size !== b.member_ids.length ||
      b.member_ids.some((id) => !f.members.some((m) => m.id === id))
    )
      return fail('invalid', 'Choose physically arrived members from the matched family roster only.');
    if (!b.physical_arrival || !b.arrival_source.trim() || !validTime(b.at) || !b.gaps_reviewed)
      return fail('invalid', 'Explicitly confirm physical arrival, time/source and reviewed facility/service gaps.');
    if (b.method === 'Exercise QR reference' && (!f.account_verified || b.qr_reference !== f.exercise_qr))
      return fail('invalid', 'An unverified exercise identity cannot be treated as a validated QR reference.');
    if (b.method === 'Staff fallback' && (!registrationPermission(p, 'Verify') || !b.identity_source.trim()))
      return fail(
        'invalid',
        'Staff fallback requires dedicated Verify and recorded identity evidence; account verification remains unchanged.',
      );
    const active = this.active(f.id);
    if (
      active &&
      (!b.existing_id ||
        b.existing_id !== active.id ||
        b.expected_version !== active.version ||
        active.members.some((m) => b.member_ids.includes(m.member_id) && ['Present', 'In transit'].includes(m.state)))
    )
      return fail(
        'duplicate',
        'An active family/member episode exists. Open it and explicitly review a late-arrival join; no occupancy was added.',
      );
    const members = f.members.filter((m) => b.member_ids.includes(m.id));
    const place = this.placement(p, b.centre_id, b.zone_id, b.expected_centre_version, members);
    if ('ok' in place) return place;
    let r: EvacRegistration;
    if (active) {
      if (b.existing_id !== active.id || b.expected_version !== active.version)
        return fail('duplicate', 'An active family episode already exists. Open it and explicitly review a late-arrival join.');
      if (!validTime(b.at, active.placement_at)) return fail('invalid', 'Late arrival cannot precede the current family placement.');
      if (active.centre_id !== b.centre_id || active.zone_id !== b.zone_id || pending(active))
        return fail('invalid', 'Join must keep the existing family placement; resolve transfer/placement changes first.');
      if (active.members.some((m) => b.member_ids.includes(m.member_id) && ['Present', 'In transit'].includes(m.state)))
        return fail('duplicate', 'One or more selected members are already active; no additional occupancy was recorded.');
      r = structuredClone(active);
      for (const m of r.members)
        if (b.member_ids.includes(m.member_id)) {
          m.state = 'Present';
          m.arrived_at = b.at;
          m.departed_at = null;
          m.checked_out_at = null;
        }
    } else {
      r = {
        id: crypto.randomUUID(),
        version: 0,
        family_id: f.id,
        centre_id: b.centre_id,
        zone_id: b.zone_id,
        identity_method: b.method,
        identity_source: b.identity_source,
        identity_pending: !f.account_verified,
        arrival_at: b.at,
        placement_at: b.at,
        members: f.members.map((m) => ({
          member_id: m.id,
          state: b.member_ids.includes(m.id) ? 'Present' : 'Not arrived',
          arrived_at: b.member_ids.includes(m.id) ? b.at : null,
          departed_at: null,
          checked_out_at: null,
        })),
        assistance: [],
        transfer: null,
        history: [],
      };
    }
    return this.commit(p, r, 'Check in', b.key, logical, b.at, b.arrival_source);
  }
  assistance(p: Person, id: string, expected: number, key: string, a: Omit<EvacAssistance, 'id'>): EvacResult {
    const original = this.byId(id);
    if (!original || !this.canRead(p, original) || !registrationPermission(p, 'Assist'))
      return fail('denied', 'Dedicated Assist access is required.');
    const replay = this.replay(p, 'Assistance', key, { id, ...a });
    if (replay) return replay;
    const r = this.guard(p, id, expected, 'Assist');
    if ('ok' in r) return r;
    if (
      !a.kind.trim() ||
      !a.provider.trim() ||
      !a.source.trim() ||
      !a.follow_up.trim() ||
      !validTime(a.at, r.placement_at) ||
      !a.member_ids.length ||
      a.member_ids.some(
        (id) =>
          !r.members.some(
            (m) => m.member_id === id && ['Present', 'In transit'].includes(m.state) && validTime(a.at, m.arrived_at ?? r.placement_at),
          ),
      )
    )
      return fail(
        'invalid',
        'Record active family members, assistance/provider/time/source and follow-up. Relief references do not prove distribution.',
      );
    r.assistance.push({ ...structuredClone(a), id: crypto.randomUUID() });
    return this.commit(p, r, 'Assistance', key, { id, ...a }, a.at, a.source);
  }
  reserve(p: Person, id: string, expected: number, b: TransferWrite): EvacResult {
    const original = this.byId(id);
    if (!original || !this.canRead(p, original) || !registrationPermission(p, 'Transfer'))
      return fail('denied', 'Dedicated Transfer access is required.');
    const origin = this.centres.byId(original.centre_id);
    if (!origin || !inScope(p, origin.barangay)) return fail('denied', 'Transfer planning requires the origin facility scope.');
    const { expected_target_version, ...logical } = b;
    const replay = this.replay(p, 'Reserve transfer', b.key, { id, ...logical });
    if (replay) return replay;
    const r = this.guard(p, id, expected, 'Transfer');
    if ('ok' in r) return r;
    const f = this.identity(r.family_id)!;
    const ids =
      r.transfer?.stage === 'Departed' ? r.transfer.member_ids : r.members.filter((m) => m.state === 'Present').map((m) => m.member_id);
    if (
      !ids.length ||
      b.target_id === r.centre_id ||
      !b.transport.trim() ||
      !b.route.trim() ||
      !b.receiver.trim() ||
      !b.family_access.trim() ||
      !b.source.trim() ||
      !b.gaps_reviewed
    )
      return fail(
        'invalid',
        'Review a different receiving facility, whole present-family group, transport/route/receiver/accessibility and service gaps.',
      );
    const target = this.placement(
      p,
      b.target_id,
      b.zone_id,
      b.expected_target_version,
      f.members.filter((m) => ids.includes(m.id)),
      r.id,
    );
    if ('ok' in target) return target;
    r.transfer = {
      id: r.transfer && pending(r) ? r.transfer.id : crypto.randomUUID(),
      stage: r.transfer?.stage === 'Departed' ? 'Departed' : 'Reserved',
      target_id: b.target_id,
      zone_id: b.zone_id,
      member_ids: ids,
      target_version: target.version,
      transport: b.transport,
      route: b.route,
      receiver: b.receiver,
      family_access: b.family_access,
      source: b.source,
      reserved_at: new Date(Math.floor(Date.now() / 1000) * 1000).toISOString(),
      departed_at: r.transfer?.stage === 'Departed' ? r.transfer.departed_at : null,
      received_at: null,
    };
    return this.commit(p, r, 'Reserve transfer', b.key, { id, ...logical }, r.transfer.reserved_at, b.source);
  }
  depart(p: Person, id: string, expected: number, key: string, at: string, source: string, physical: boolean): EvacResult {
    const original = this.byId(id);
    if (!original || !this.canRead(p, original) || !registrationPermission(p, 'Transfer'))
      return fail('denied', 'Dedicated Transfer access is required.');
    const logical = { id, at, source, physical };
    const replay = this.replay(p, 'Depart transfer', key, logical);
    if (replay) return replay;
    const r = this.guard(p, id, expected, 'Transfer');
    if ('ok' in r) return r;
    if (
      r.transfer?.stage !== 'Reserved' ||
      !physical ||
      !source.trim() ||
      !validTime(at, r.placement_at) ||
      !validTime(at, r.transfer.reserved_at) ||
      r.members.some((m) => m.state === 'Present' && !validTime(at, m.arrived_at ?? r.placement_at))
    )
      return fail('invalid', 'A held destination and explicit physical departure/time/source are required.');
    const f = this.identity(r.family_id)!,
      destination = this.placement(
        p,
        r.transfer.target_id,
        r.transfer.zone_id,
        r.transfer.target_version,
        f.members.filter((m) => r.transfer!.member_ids.includes(m.id)),
        r.id,
      );
    if ('ok' in destination) return destination;
    const origin = this.centres.byId(r.centre_id);
    if (!origin || !inScope(p, origin.barangay)) return fail('denied', 'Physical departure requires the origin facility scope.');
    r.transfer.stage = 'Departed';
    r.transfer.departed_at = at;
    for (const m of r.members)
      if (r.transfer.member_ids.includes(m.member_id)) {
        m.state = 'In transit';
        m.departed_at = at;
      }
    return this.commit(p, r, 'Depart transfer', key, logical, at, source);
  }
  receive(p: Person, id: string, expected: number, key: string, at: string, source: string, physical: boolean): EvacResult {
    const original = this.byId(id);
    if (!original || !this.canRead(p, original) || !registrationPermission(p, 'Receive'))
      return fail('denied', 'Dedicated Receive access is required.');
    const logical = { id, at, source, physical };
    const replay = this.replay(p, 'Receive transfer', key, logical);
    if (replay) return replay;
    const r = this.guard(p, id, expected, 'Receive');
    if ('ok' in r) return r;
    if (
      r.transfer?.stage !== 'Departed' ||
      !physical ||
      !source.trim() ||
      !validTime(at, r.transfer.departed_at ?? r.placement_at) ||
      !validTime(at, r.transfer.reserved_at)
    )
      return fail('invalid', 'Confirm actual destination arrival after departure with receipt time/source.');
    const t = r.transfer,
      f = this.identity(r.family_id)!;
    const target = this.placement(
      p,
      t.target_id,
      t.zone_id,
      t.target_version,
      f.members.filter((m) => t.member_ids.includes(m.id)),
      r.id,
    );
    if ('ok' in target) return target;
    r.centre_id = t.target_id;
    r.zone_id = t.zone_id;
    r.placement_at = at;
    t.stage = 'Received';
    t.received_at = at;
    for (const m of r.members)
      if (t.member_ids.includes(m.member_id)) {
        m.state = 'Present';
        m.arrived_at = at;
      }
    return this.commit(p, r, 'Receive transfer', key, logical, at, source);
  }
  cancelReservation(p: Person, id: string, expected: number, key: string, source: string): EvacResult {
    const original = this.byId(id);
    if (!original || !this.canRead(p, original) || !registrationPermission(p, 'Transfer'))
      return fail('denied', 'Dedicated Transfer access is required.');
    const logical = { id, source };
    const replay = this.replay(p, 'Cancel reservation', key, logical);
    if (replay) return replay;
    const r = this.guard(p, id, expected, 'Transfer');
    if ('ok' in r) return r;
    if (r.transfer?.stage !== 'Reserved' || !source.trim())
      return fail('invalid', 'Only a not-yet-departed reservation can be cancelled with evidence.');
    r.transfer.stage = 'Cancelled';
    return this.commit(p, r, 'Cancel reservation', key, logical, new Date().toISOString(), source);
  }
  checkout(
    p: Person,
    id: string,
    expected: number,
    key: string,
    member_ids: string[],
    at: string,
    destination: string,
    follow_up: string,
    physical: boolean,
  ): EvacResult {
    const original = this.byId(id);
    if (!original || !this.canRead(p, original) || !registrationPermission(p, 'Check out'))
      return fail('denied', 'Dedicated Check out access is required.');
    const logical = { id, member_ids: [...member_ids].sort(), at, destination, follow_up, physical };
    const replay = this.replay(p, 'Check out', key, logical);
    if (replay) return replay;
    const r = this.guard(p, id, expected, 'Check out');
    if ('ok' in r) return r;
    if (
      pending(r) ||
      !physical ||
      !destination.trim() ||
      !follow_up.trim() ||
      !validTime(at, r.placement_at) ||
      !member_ids.length ||
      new Set(member_ids).size !== member_ids.length ||
      member_ids.some(
        (id) => !r.members.some((m) => m.member_id === id && m.state === 'Present' && validTime(at, m.arrived_at ?? r.placement_at)),
      )
    )
      return fail('invalid', 'Confirm each departing present member, destination/time/follow-up; resolve any pending transfer first.');
    for (const m of r.members)
      if (member_ids.includes(m.member_id)) {
        m.state = 'Checked out';
        m.checked_out_at = at;
      }
    return this.commit(p, r, 'Check out', key, logical, at, destination + ' · ' + follow_up);
  }
}
