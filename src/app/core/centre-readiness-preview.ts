import { CONFIG_CENTRE } from './centre-configuration';
import { fromManilaInput } from './dates';

export type Fact = 'unknown' | 'yes' | 'no';
export interface ReadinessRoom {
  id: string;
  name: string;
  active: boolean;
}
export interface OpeningPerson {
  member_id: string;
  family_id: string;
  label: string;
  room_id: string;
}
export interface OpeningReservation extends OpeningPerson {
  transfer_id: string;
}
export interface ReadinessBasis {
  centre_id: string;
  centre_name: string;
  configuration_id: string;
  versions: {
    profile: number;
    configuration: number;
    inventory: number;
    dependency: number;
    membership: number;
    needs: number;
    counter: number | null;
  };
  rooms: ReadinessRoom[];
  present: OpeningPerson[];
  reservations: OpeningReservation[];
  checked_at: string;
}
export interface RoomDeclaration {
  room_id: string;
  limit: string;
  ready: Fact;
  accessible: Fact;
  medical: Fact;
  assisted: Fact;
}
export interface ReadinessForm {
  source: string;
  source_revision: string;
  evidence_ref: string;
  evidence_revision: string;
  effective: string;
  expires: string;
  centre_limit: string;
  ready: Fact;
  rooms: RoomDeclaration[];
  remaining_present: string;
  remaining_reserved: string;
  basis_reviewed: boolean;
  non_overlap: boolean;
  opening_source: string;
}
export function previewReadinessBasis(): ReadinessBasis {
  return {
    centre_id: CONFIG_CENTRE,
    centre_name: 'Generated centre A',
    configuration_id: 'b0a7d772-d81c-4a84-93b9-92f3ca674c81',
    versions: { profile: 3, configuration: 7, inventory: 4, dependency: 6, membership: 5, needs: 2, counter: null },
    rooms: [
      { id: '7b511601-c3bc-441e-8694-c405755785d3', name: 'Generated room A', active: true },
      { id: 'f762d75e-e6cd-48c0-89cb-b2c44f13c8ca', name: 'Generated room B', active: true },
    ],
    present: [
      { member_id: 'member-a', family_id: 'family-a', label: 'Generated member A', room_id: '7b511601-c3bc-441e-8694-c405755785d3' },
      { member_id: 'member-b', family_id: 'family-a', label: 'Generated member B', room_id: '7b511601-c3bc-441e-8694-c405755785d3' },
      { member_id: 'member-c', family_id: 'family-b', label: 'Generated member C', room_id: 'f762d75e-e6cd-48c0-89cb-b2c44f13c8ca' },
    ],
    reservations: [
      {
        member_id: 'member-d',
        family_id: 'family-c',
        label: 'Generated incoming member D',
        room_id: 'f762d75e-e6cd-48c0-89cb-b2c44f13c8ca',
        transfer_id: 'generated-transfer-d',
      },
    ],
    checked_at: '2026-10-17T12:00:00Z',
  };
}
export function emptyReadinessForm(basis: ReadinessBasis): ReadinessForm {
  return {
    source: '',
    source_revision: '',
    evidence_ref: '',
    evidence_revision: '',
    effective: '',
    expires: '',
    centre_limit: '',
    ready: 'unknown',
    rooms: basis.rooms.map((r) => ({
      room_id: r.id,
      limit: '',
      ready: 'unknown',
      accessible: 'unknown',
      medical: 'unknown',
      assisted: 'unknown',
    })),
    remaining_present: '',
    remaining_reserved: '',
    basis_reviewed: false,
    non_overlap: false,
    opening_source: '',
  };
}
/** Unknown is null; malformed/rounded/negative input is invalid, never silently coerced. */
export function peopleValue(text: string): number | null | undefined {
  if (text === '') return null;
  if (!/^(0|[1-9]\d*)$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : undefined;
}
export function openingTally(basis: ReadinessBasis, room?: string) {
  const present = basis.present.filter((p) => !room || p.room_id === room),
    reserved = basis.reservations.filter((p) => !room || p.room_id === room);
  return {
    present: present.length,
    families: new Set(present.map((p) => p.family_id)).size,
    reserved: reserved.length,
    reserved_families: new Set(reserved.map((p) => p.family_id)).size,
  };
}
export function readinessErrors(form: ReadinessForm): string[] {
  const errors: string[] = [];
  for (const [key, label] of [
    ['source', 'Source'],
    ['source_revision', 'Source revision'],
    ['evidence_ref', 'Evidence reference'],
    ['evidence_revision', 'Evidence revision'],
    ['opening_source', 'Opening reconciliation source'],
  ] as const) {
    if (!form[key].trim()) errors.push(label + ' is required.');
    else if (form[key].length > 2000) errors.push(label + ' must be at most 2,000 characters.');
  }
  // Typed times are Manila time whatever the browser's zone.
  const from = fromManilaInput(form.effective),
    until = form.expires ? fromManilaInput(form.expires) : null;
  if (!from) errors.push('Enter the source applicability start.');
  if (form.expires && (!until || !from || Date.parse(until) <= Date.parse(from)))
    errors.push('A sourced applicability end must be valid and after its start.');
  for (const [text, label] of [
    [form.centre_limit, 'Centre person limit'],
    [form.remaining_present, 'Remaining present people'],
    [form.remaining_reserved, 'Remaining reserved people'],
    ...form.rooms.map((r) => [r.limit, 'Room person limit']),
  ])
    if (peopleValue(text) === undefined) errors.push(label + ' must be a whole nonnegative safe integer, or blank for unknown.');
  return errors;
}
export function readinessBlockers(form: ReadinessForm, basis: ReadinessBasis): string[] {
  const reasons: string[] = [];
  if (peopleValue(form.centre_limit) === null) reasons.push('Centre person limit is unknown.');
  if (form.ready === 'unknown') reasons.push('Centre readiness is unknown.');
  if (form.ready === 'no') reasons.push('Centre is declared not ready.');
  const members = [...basis.present.map((p) => p.member_id), ...basis.reservations.map((p) => p.member_id)];
  if (new Set(members).size !== members.length)
    reasons.push('Some people are both present and reserved, or listed twice. Match the records.');
  for (const p of [...basis.present, ...basis.reservations])
    if (!basis.rooms.some((r) => r.id === p.room_id && r.active))
      reasons.push('A current person or reservation refers to an inactive or missing room.');
  if (!form.basis_reviewed) reasons.push('Present members and active reservations have not been reviewed.');
  if (!form.non_overlap) reasons.push('Complete non-overlap reconciliation has not been affirmed.');
  for (const [text, label] of [
    [form.remaining_present, 'Remaining present people'],
    [form.remaining_reserved, 'Remaining reserved people'],
  ]) {
    const n = peopleValue(text);
    if (n === null) reasons.push(label + ' is unknown; blank does not mean zero.');
    else if (n !== 0) reasons.push(label + ' must be identified and matched before this opening can be used.');
  }
  const centre = peopleValue(form.centre_limit),
    total = openingTally(basis);
  if (typeof centre === 'number' && total.present + total.reserved > centre)
    reasons.push('Present and reserved people are more than the centre limit.');
  for (const room of basis.rooms) {
    const r = form.rooms.find((d) => d.room_id === room.id);
    if (!r || !room.active) {
      reasons.push(room.name + ' is missing or inactive.');
      continue;
    }
    const limit = peopleValue(r.limit),
      count = openingTally(basis, room.id);
    if (limit === null) reasons.push(room.name + ': person limit is unknown.');
    if (r.ready !== 'yes') reasons.push(room.name + ': readiness is unknown or not ready.');
    if ([r.accessible, r.medical, r.assisted].includes('unknown')) reasons.push(room.name + ': one or more support facts are unknown.');
    if (typeof limit === 'number' && count.present + count.reserved > limit)
      reasons.push(room.name + ': present and reserved people are more than the room limit.');
  }
  return [...new Set(reasons)];
}
