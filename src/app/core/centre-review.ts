import { Injectable, computed, signal } from '@angular/core';
import { Person, can, canOpenSub } from './access';
import { BARANGAYS } from './barangays';
const CENTRE_SERVICES = [
  'Water supply',
  'Toilets & hygiene',
  'Medical station',
  'Generator power',
  'Food area',
  'Child-friendly space',
  'PWD-accessible zones',
  'Security post',
  'Relief distribution point',
] as const;
export interface CentreZone {
  id: string;
  name: string;
  capacity: number | null;
  accessible: 'Unknown' | 'Yes' | 'No';
  restrictions: string;
}
export interface CentreService {
  id: string;
  name: string;
  status: 'Not assessed' | 'Ready' | 'Being set up' | 'Attention' | 'Unavailable';
  checker: string;
  at: string;
  evidence: string;
  action: string;
  facility_revision: number | null;
}
export interface CentreProfile {
  name: string;
  barangay: string;
  address: string;
  manager: string;
  contact: string;
  capacity: number | null;
  status: 'Standby' | 'Open' | 'Full' | 'Closed';
  inspection: 'Not assessed' | 'Reviewed safe' | 'Restricted' | 'Unsafe';
  inspector: string;
  inspection_at: string;
  inspection_source: string;
  restrictions: string;
  proposed_lat: number | null;
  proposed_lng: number | null;
  location_source: string;
}
export interface OverflowProposal {
  target_id: string;
  arrivals: number | null;
  transport: string;
  route: string;
  receiver: string;
  family_access: string;
  source: string;
  reviewed: boolean;
  dependency: string | null;
}
export interface CentreOccupancy {
  people: number | null;
  families: number | null;
  reservedPeople?: number;
  reservedFamilies?: number;
  source: string;
  at: string | null;
}
export interface ExerciseCentre extends CentreProfile {
  id: string;
  version: number;
  facility_revision: number;
  occupancy: CentreOccupancy;
  zones: CentreZone[];
  services: CentreService[];
  overflow: OverflowProposal;
}
export type CentreResult = { ok: true; centre: ExerciseCentre } | { ok: false; code: 'denied' | 'conflict' | 'invalid'; errors: string[] };
export const centrePermission = (p: Person, action = 'View') =>
  canOpenSub(p, 'sakuna', 'evacuation-centres') && can(p, 'sakuna', 'Evacuation centres', action);
export const canReadCentre = (p: Person, c: ExerciseCentre) =>
  centrePermission(p) && (p.superAdmin || p.scope === 'lgu' || p.scope.includes(c.barangay));
const unknownOverflow = (): OverflowProposal => ({
  target_id: '',
  arrivals: null,
  transport: '',
  route: '',
  receiver: '',
  family_access: '',
  source: '',
  reviewed: false,
  dependency: null,
});
export function exerciseCentre(id: string, name: string, barangay: string): ExerciseCentre {
  return {
    id,
    name,
    barangay,
    address: '',
    version: 1,
    facility_revision: 1,
    manager: '',
    contact: '',
    capacity: null,
    status: 'Standby',
    inspection: 'Not assessed',
    inspector: '',
    inspection_at: '',
    inspection_source: '',
    restrictions: '',
    proposed_lat: null,
    proposed_lng: null,
    location_source: '',
    occupancy: { people: null, families: null, source: 'Registration integration pending', at: null },
    zones: [],
    services: CENTRE_SERVICES.map((name, i) => ({
      id: id + '-service-' + i,
      name,
      status: 'Not assessed',
      checker: '',
      at: '',
      evidence: '',
      action: '',
      facility_revision: null,
    })),
    overflow: unknownOverflow(),
  };
}
function countError(value: number | null) {
  return value !== null && (!Number.isSafeInteger(value) || value < 0);
}
export function pressure(c: ExerciseCentre) {
  const occupied = c.occupancy.people,
    arrivals = c.overflow.arrivals;
  return {
    available: c.capacity === null || occupied === null ? null : Math.max(0, c.capacity - occupied - (c.occupancy.reservedPeople ?? 0)),
    overCapacity: c.capacity === null || occupied === null ? null : Math.max(0, occupied - c.capacity),
    projected: occupied === null || arrivals === null ? null : occupied + arrivals,
    shortfall: c.capacity === null || occupied === null || arrivals === null ? null : Math.max(0, occupied + arrivals - c.capacity),
  };
}
const profileKeys: (keyof CentreProfile)[] = [
  'name',
  'barangay',
  'address',
  'manager',
  'contact',
  'capacity',
  'status',
  'inspection',
  'inspector',
  'inspection_at',
  'inspection_source',
  'restrictions',
  'proposed_lat',
  'proposed_lng',
  'location_source',
];
export function profileOf(c: ExerciseCentre): CentreProfile {
  return Object.fromEntries(profileKeys.map((k) => [k, c[k]])) as unknown as CentreProfile;
}
export function profileErrors(c: CentreProfile) {
  const e: string[] = [];
  if (!BARANGAYS.some((b) => b.name === c.barangay)) e.push('Choose an existing registered barangay.');
  if (!c.name.trim() || !c.barangay.trim() || !c.manager.trim()) e.push('Record facility name, barangay and accountable manager.');
  if (countError(c.capacity)) e.push('People capacity must be a whole number of zero or more, or unknown.');
  if (
    c.inspection !== 'Not assessed' &&
    (!c.inspector.trim() ||
      !c.inspection_source.trim() ||
      !Number.isFinite(Date.parse(c.inspection_at)) ||
      Date.parse(c.inspection_at) > Date.now())
  )
    e.push('Record inspector, nonfuture inspection time and evidence for an assessed safety state.');
  if (c.inspection === 'Restricted' && !c.restrictions.trim()) e.push('Record restrictions for a restricted facility.');
  if (
    (c.proposed_lat === null) !== (c.proposed_lng === null) ||
    (c.proposed_lat !== null && (!Number.isFinite(c.proposed_lat) || Math.abs(c.proposed_lat) > 90)) ||
    (c.proposed_lng !== null && (!Number.isFinite(c.proposed_lng) || Math.abs(c.proposed_lng) > 180))
  )
    e.push('Record a valid latitude/longitude pair, or leave both unknown.');
  if (c.proposed_lat !== null && !c.location_source.trim())
    e.push('Record the proposed coordinate source; proposal is not authoritative verification.');
  return e;
}
@Injectable({ providedIn: 'root' })
export class CentreReviewStore {
  private readonly metadata = signal<ExerciseCentre[]>([
    exerciseCentre('CENTRE-EX-A', 'Exercise Center A', 'Matanglad'),
    exerciseCentre('CENTRE-EX-B', 'Exercise Center B', 'Matanglad'),
    exerciseCentre('CENTRE-EX-C', 'Exercise Center C', 'Tawad'),
  ]);
  private readonly ledger = signal<((id: string) => CentreOccupancy) | null>(null);
  readonly ledgerManaged = computed(() => !!this.ledger());
  readonly all = computed(() => this.metadata().map((c) => (this.ledger() ? { ...c, occupancy: this.ledger()!(c.id) } : c)));
  bindRegistrationLedger(reader: (id: string) => CentreOccupancy) {
    this.ledger.set(reader);
  }
  byId(id: string) {
    return this.all().find((c) => c.id === id);
  }
  create(p: Person, c: ExerciseCentre): CentreResult {
    if (!canReadCentre(p, c) || !centrePermission(p, 'Publish'))
      return { ok: false, code: 'denied', errors: ['Scoped center View/Publish authority is required.'] };
    if (this.byId(c.id)) return { ok: false, code: 'conflict', errors: ['This center reference already exists.'] };
    const errors = profileErrors(profileOf(c));
    if (errors.length) return { ok: false, code: 'invalid', errors };
    const saved = structuredClone(c);
    this.metadata.update((rows) => [...rows, saved]);
    return { ok: true, centre: structuredClone(saved) };
  }
  private guard(p: Person, id: string, expected: number): CentreResult | ExerciseCentre {
    const c = this.byId(id);
    if (!c || !canReadCentre(p, c) || !centrePermission(p, 'Publish'))
      return { ok: false, code: 'denied', errors: ['Scoped center View/Publish authority is required.'] };
    if (c.version !== expected)
      return {
        ok: false,
        code: 'conflict',
        errors: ['This exercise center changed. Draft retained; compare the latest version before replacing input.'],
      };
    return structuredClone(c);
  }
  private commit(c: ExerciseCentre): CentreResult {
    c.version++;
    this.metadata.update((rows) => rows.map((old) => (old.id === c.id ? c : old)));
    return { ok: true, centre: structuredClone(c) };
  }
  private invalidate(c: ExerciseCentre) {
    c.facility_revision++;
    c.services = c.services.map((s) => ({ ...s, status: 'Not assessed', facility_revision: null }));
    c.overflow = { ...c.overflow, reviewed: false, dependency: null };
  }
  saveProfile(p: Person, id: string, expected: number, profile: CentreProfile): CentreResult {
    const c = this.guard(p, id, expected);
    if ('ok' in c) return c;
    const errors = profileErrors(profile);
    const knownZoneTotal = c.zones.reduce((n, z) => n + (z.capacity ?? 0), 0);
    if (profile.capacity !== null && knownZoneTotal > profile.capacity)
      errors.push(
        'Recorded zones total ' +
          knownZoneTotal +
          ' people, exceeding proposed facility capacity ' +
          profile.capacity +
          '. Review the zone capacities first; your profile draft and actual occupancy are retained.',
      );
    if (!p.superAdmin && p.scope !== 'lgu' && !p.scope.includes(profile.barangay)) errors.push('Facility barangay is outside your scope.');
    if (errors.length) return { ok: false, code: 'invalid', errors };
    if (JSON.stringify(profileOf(c)) === JSON.stringify(profile)) return { ok: true, centre: c };
    const moved =
      c.address !== profile.address ||
      c.barangay !== profile.barangay ||
      c.proposed_lat !== profile.proposed_lat ||
      c.proposed_lng !== profile.proposed_lng;
    Object.assign(c, profile);
    if (moved) c.inspection = 'Not assessed';
    this.invalidate(c);
    return this.commit(c);
  }
  saveZones(p: Person, id: string, expected: number, zones: CentreZone[]): CentreResult {
    const c = this.guard(p, id, expected);
    if ('ok' in c) return c;
    const errors: string[] = [];
    if (new Set(zones.map((z) => z.id)).size !== zones.length || zones.some((z) => !z.id || !z.name.trim() || countError(z.capacity)))
      errors.push('Each zone needs a unique reference/name and whole people capacity, or unknown.');
    if (c.capacity !== null && zones.reduce((n, z) => n + (z.capacity ?? 0), 0) > c.capacity)
      errors.push('Zone people capacities cannot exceed facility people capacity.');
    if (errors.length) return { ok: false, code: 'invalid', errors };
    if (JSON.stringify(c.zones) === JSON.stringify(zones)) return { ok: true, centre: c };
    c.zones = structuredClone(zones);
    this.invalidate(c);
    return this.commit(c);
  }
  saveServices(p: Person, id: string, expected: number, services: CentreService[]): CentreResult {
    const c = this.guard(p, id, expected);
    if ('ok' in c) return c;
    const errors: string[] = [];
    if (
      services.length !== 9 ||
      new Set(services.map((s) => s.id)).size !== 9 ||
      services.some((s) => !c.services.some((old) => old.id === s.id && old.name === s.name))
    )
      errors.push('Use all nine returned service references without duplicates or replacements.');
    for (const s of services)
      if (
        s.status !== 'Not assessed' &&
        (!s.checker.trim() ||
          !s.evidence.trim() ||
          !Number.isFinite(Date.parse(s.at)) ||
          Date.parse(s.at) > Date.now() ||
          (s.status !== 'Ready' && !s.action.trim()))
      )
        errors.push(`${s.name}: record checker, nonfuture time, evidence and corrective action for any gap.`);
    if (errors.length) return { ok: false, code: 'invalid', errors };
    const next = services.map((s) => ({
      ...structuredClone(s),
      facility_revision: s.status === 'Not assessed' ? null : c.facility_revision,
    }));
    if (JSON.stringify(c.services) === JSON.stringify(next)) return { ok: true, centre: c };
    c.services = next;
    c.overflow = { ...c.overflow, reviewed: false, dependency: null };
    return this.commit(c);
  }
  dependency(c: ExerciseCentre, target: ExerciseCentre) {
    return JSON.stringify([
      c.facility_revision,
      c.occupancy,
      target.id,
      target.facility_revision,
      target.occupancy,
      target.services,
      c.overflow.arrivals,
    ]);
  }
  overflowCurrent(c: ExerciseCentre) {
    const current = this.byId(c.id),
      target = this.byId(c.overflow.target_id);
    return (
      !!current &&
      !!target &&
      current.overflow.reviewed &&
      c.overflow.reviewed &&
      c.overflow.dependency === this.dependency(current, target)
    );
  }
  saveOverflow(p: Person, id: string, expected: number, proposal: OverflowProposal): CentreResult {
    const c = this.guard(p, id, expected);
    if ('ok' in c) return c;
    const target = this.byId(proposal.target_id);
    const errors: string[] = [];
    if (countError(proposal.arrivals)) errors.push('Projected arrivals are whole people, or unknown.');
    if (proposal.target_id && (!target || target.id === c.id || !canReadCentre(p, target)))
      errors.push('Choose a different receiving facility within your scope.');
    const oldProposal = { ...c.overflow, reviewed: false, dependency: null };
    const incoming = { ...proposal, reviewed: false, dependency: null };
    if (proposal.reviewed && JSON.stringify(oldProposal) !== JSON.stringify(incoming))
      errors.push('Save changed proposal dependencies first, then review the saved proposal separately.');
    c.overflow = { ...structuredClone(proposal), dependency: null };
    if (
      proposal.reviewed &&
      (!target ||
        proposal.arrivals === null ||
        !proposal.transport.trim() ||
        !proposal.route.trim() ||
        !proposal.receiver.trim() ||
        !proposal.family_access.trim() ||
        !proposal.source.trim())
    )
      errors.push(
        'Exercise proposal review requires receiving facility, projected people, transport, route evidence, receiver, family/accessibility plan and source.',
      );
    if (errors.length) return { ok: false, code: 'invalid', errors };
    if (proposal.reviewed && target) c.overflow.dependency = this.dependency(c, target);
    return this.commit(c);
  }
  snapshot(p: Person, id: string, expected: number, people: number, families: number): CentreResult {
    if (this.ledgerManaged())
      return {
        ok: false,
        code: 'invalid',
        errors: ['Occupancy is managed by the exercise registration ledger; manual snapshots are disabled.'],
      };
    const c = this.guard(p, id, expected);
    if ('ok' in c) return c;
    if (countError(people) || countError(families) || families > people)
      return {
        ok: false,
        code: 'invalid',
        errors: ['Exercise snapshot requires valid people/family counts; families cannot exceed people.'],
      };
    c.occupancy = { people, families, source: 'Sample registration count · not from live registration', at: new Date().toISOString() };
    c.overflow = { ...c.overflow, reviewed: false, dependency: null };
    return this.commit(c);
  }
}
