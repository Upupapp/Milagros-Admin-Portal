import { Injectable } from '@angular/core';
export type PlanIntent = 'arrival' | 'reserve' | 'depart' | 'receive' | 'cancel' | 'checkout';
export type PlanScenario =
  | 'unknown'
  | 'configured'
  | 'source_present'
  | 'reserved'
  | 'zero_room'
  | 'shared_unknown'
  | 'shared_low'
  | 'needs_zero'
  | 'source_lost'
  | 'receiver_lost'
  | 'no_receive_action'
  | 'in_transit'
  | 'expired_hold';
export type PlanActor = 'planner' | 'receiver' | 'limited';
export interface PlanningMember {
  id: string;
  family_id: string;
  label: string;
  mobility: 'Not required' | 'Required' | 'Unknown';
}
export interface PlanningMapping {
  member_id: string;
  source_room_id: string;
  destination_room_id: string;
}
export interface PlanningCounts {
  source_present: number | null;
  destination_present: number | null;
  destination_reserved: number | null;
  rooms: Record<string, { present: number | null; reserved: number | null }>;
}
export interface PlanningManifest {
  provisional: true;
  fixture: 'S05-S06-P-NEW-LOCAL-ONLY';
  revision: number;
  clock: string;
  source: {
    purpose: string;
    qualified: boolean;
    revision: number;
    effective: string;
    expires: string;
  };
  centre_limit: number | null;
  room_limits: Record<string, number | null>;
  accessible: Record<string, boolean | null>;
  baseline: PlanningCounts;
  needs_revision: number;
  selected: { member: PlanningMember; mapping: PlanningMapping | null; current_state: string }[];
  actor: { user_id: string; person_id: string; receive_action: boolean };
  receiver: {
    user_id: string;
    person_id: string;
    centre_id: string;
    purpose: string;
    current: boolean;
    effective: string;
    expires: string;
  };
  transfer: {
    state: 'none' | 'reserved' | 'in_transit';
    member_ids: string[];
    source_room_id: string;
    destination_room_id: string;
    expires: string;
  };
  intent: PlanIntent;
}
export interface PlanningResult {
  pass: boolean;
  reasons: string[];
  proposed: PlanningCounts | null;
  proposed_movement: {
    selected_state: string;
    reservation_state: string;
    source_present_delta: number;
    destination_present_delta: number;
    destination_reserved_delta: number;
  } | null;
  selected_persons: number;
  selected_families: number;
  physical_operations: 'unavailable';
}
export interface PlanningComparison {
  local_id: string;
  manifest: PlanningManifest;
  result: PlanningResult;
}
const clone = <T>(x: T): T => structuredClone(x);
const freeze = <T>(x: T): T => {
  if (x && typeof x === 'object') {
    Object.values(x).forEach(freeze);
    Object.freeze(x);
  }
  return x;
};
export const PLANNING_MEMBERS: PlanningMember[] = Array.from({ length: 33 }, (_, i) => ({
  id: '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0'),
  family_id: 'fixture-family-A',
  label: 'SYNTHETIC member ' + (i + 1),
  mobility: i === 1 ? 'Required' : i === 2 ? 'Unknown' : 'Not required',
}));
@Injectable({ providedIn: 'root' })
export class EvacuationPlanning {
  readonly members = clone(PLANNING_MEMBERS);
  revision = 1;
  clock = Date.parse('2026-10-17T00:00:00Z');
  readonly expires = Date.parse('2026-10-17T01:00:00Z');
  scenario: PlanScenario = 'unknown';
  actor: PlanActor = 'planner';
  viewAs = false;
  superAdmin = false;
  intent: PlanIntent = 'arrival';
  selected: string[] = [];
  mappings: Record<string, PlanningMapping> = {};
  private comparisons: PlanningComparison[] = [];
  private serial = 0;
  private roomZero = false;
  private roomReduced = false;
  private sharedReduced = false;
  private authorized() {
    return this.actor !== 'limited' && !this.viewAs && !this.superAdmin;
  }
  private change() {
    this.revision++;
  }
  configure(s: PlanScenario) {
    this.scenario = s;
    this.roomZero = s === 'zero_room';
    this.roomReduced = false;
    this.sharedReduced = false;
    this.change();
  }
  select(id: string, selected: boolean) {
    this.selected = selected
      ? [...new Set([...this.selected, id])]
      : this.selected.filter((x) => x !== id);
    if (!selected) delete this.mappings[id];
    this.change();
  }
  map(id: string, room: string) {
    if (!this.selected.includes(id)) return;
    if (!room) delete this.mappings[id];
    else
      this.mappings[id] = {
        member_id: id,
        source_room_id: 'fixture-source-room',
        destination_room_id: room,
      };
    this.change();
  }
  setIntent(i: PlanIntent) {
    this.intent = i;
    this.change();
  }
  toggleRoom() {
    this.roomZero = !this.roomZero;
    this.change();
  }
  toggleReducedRoom() {
    this.roomZero = false;
    this.roomReduced = !this.roomReduced;
    this.change();
  }
  toggleReducedShared() {
    this.sharedReduced = !this.sharedReduced;
    this.change();
  }
  expire() {
    this.clock = Math.max(this.clock, this.expires);
    this.change();
  }
  clearPrivate() {
    this.selected = [];
    this.mappings = {};
    this.comparisons = [];
    this.serial = 0;
    this.intent = 'arrival';
    this.change();
  }
  memberState(id: string) {
    if (this.scenario === 'source_present') return 'present_at_source';
    if (id !== this.members[0].id) return 'not_present';
    return ['in_transit', 'expired_hold', 'receiver_lost', 'no_receive_action'].includes(
      this.scenario,
    )
      ? 'in_transit'
      : this.scenario === 'reserved'
        ? 'present_at_source'
        : 'not_present';
  }
  transferState(): 'none' | 'reserved' | 'in_transit' {
    return ['in_transit', 'expired_hold', 'receiver_lost', 'no_receive_action'].includes(
      this.scenario,
    )
      ? 'in_transit'
      : this.scenario === 'reserved'
        ? 'reserved'
        : 'none';
  }
  manifest(): PlanningManifest {
    const known = this.scenario !== 'unknown',
      effective = '2026-10-17T00:00:00Z',
      expires = new Date(this.expires).toISOString(),
      room = this.roomZero ? 0 : known ? (this.roomReduced ? 1 : 6) : null,
      n = known ? 1 : null;
    return {
      provisional: true,
      fixture: 'S05-S06-P-NEW-LOCAL-ONLY',
      revision: this.revision,
      clock: new Date(this.clock).toISOString(),
      source: {
        purpose: 'SYNTHETIC room-person-limit planning',
        qualified: known && this.scenario !== 'source_lost',
        revision: this.revision,
        effective,
        expires,
      },
      centre_limit:
        known && this.scenario !== 'shared_unknown'
          ? this.sharedReduced
            ? 1
            : this.scenario === 'shared_low'
              ? 2
              : 12
          : null,
      room_limits: { 'fixture-room-B1': room, 'fixture-room-B2': known ? 6 : null },
      accessible: {
        'fixture-room-B1': known ? false : null,
        'fixture-room-B2': known ? true : null,
      },
      baseline: {
        source_present: known ? 3 : null,
        destination_present: n,
        destination_reserved: n,
        rooms: {
          'fixture-room-B1': { present: n, reserved: n },
          'fixture-room-B2': { present: known ? 0 : null, reserved: known ? 0 : null },
        },
      },
      needs_revision: known && this.scenario !== 'needs_zero' ? 1 : 0,
      selected: this.selected.map((id) => ({
        current_state: this.memberState(id),
        member: clone(
          this.members.find((m) => m.id === id) ?? {
            id,
            family_id: 'unknown',
            label: 'Unknown member',
            mobility: 'Unknown',
          },
        ),
        mapping: this.mappings[id] ? clone(this.mappings[id]) : null,
      })),
      actor: {
        user_id: 'SYNTHETIC-user-' + this.actor,
        person_id: 'SYNTHETIC-person-' + this.actor,
        receive_action: this.actor === 'receiver' && this.scenario !== 'no_receive_action',
      },
      receiver: {
        user_id: 'SYNTHETIC-user-receiver',
        person_id: 'SYNTHETIC-person-receiver',
        centre_id: 'fixture-destination-B',
        purpose: 'SYNTHETIC receiving planning',
        current: known && this.scenario !== 'receiver_lost',
        effective,
        expires,
      },
      transfer: {
        state: this.transferState(),
        member_ids: this.transferState() === 'none' ? [] : [this.members[0].id],
        source_room_id: 'fixture-source-room',
        destination_room_id: 'fixture-room-B1',
        expires: this.scenario === 'expired_hold' ? effective : expires,
      },
      intent: this.intent,
    };
  }
  evaluate(m = this.manifest()): PlanningResult {
    const reasons: string[] = [],
      now = Date.parse(m.clock),
      recheckDestinationCapacity = ['arrival', 'reserve', 'receive'].includes(m.intent);
    if (!this.authorized())
      return {
        pass: false,
        reasons: ['Private planning access unavailable.'],
        proposed: null,
        proposed_movement: null,
        selected_persons: 0,
        selected_families: 0,
        physical_operations: 'unavailable',
      };
    if (JSON.stringify(m.actor) !== JSON.stringify(this.manifest().actor))
      reasons.push('Actual fixture identity/action mismatch.');
    if (
      !m.source.qualified ||
      now < Date.parse(m.source.effective) ||
      now >= Date.parse(m.source.expires)
    )
      reasons.push('Synthetic source purpose qualification or validity unavailable.');
    if (m.centre_limit === null) reasons.push('Centre/shared usable-person constraint unknown.');
    if (!m.needs_revision)
      reasons.push('Needs revision0 is an absent dependency, not absence of needs.');
    if (!m.selected.length || m.selected.length > 31)
      reasons.push('Choose1–31 canonical selected members; persons are not families or beds.');
    if (new Set(m.selected.map((s) => s.member.id)).size !== m.selected.length)
      reasons.push('Duplicate selected member.');
    const baseline = m.baseline;
    if (
      [
        baseline.source_present,
        baseline.destination_present,
        baseline.destination_reserved,
        ...Object.values(baseline.rooms).flatMap((r) => [r.present, r.reserved]),
      ].some((v) => v === null)
    )
      reasons.push('Verified starting occupancy/reservations unavailable; unknown is not zero.');
    for (const s of m.selected) {
      if (
        !this.members.some(
          (x) =>
            x.id === s.member.id &&
            x.family_id === s.member.family_id &&
            x.mobility === s.member.mobility,
        )
      )
        reasons.push('Canonical selected identity unavailable.');
      if (s.current_state !== this.memberState(s.member.id))
        reasons.push('Canonical selected current state mismatch.');
      const active = m.transfer.member_ids.includes(s.member.id) && m.transfer.state !== 'none';
      if (m.intent === 'arrival' && (s.current_state !== 'not_present' || active))
        reasons.push('Arrival blocked: selected person already present or in active transfer.');
      if (m.intent === 'reserve' && (s.current_state !== 'present_at_source' || active))
        reasons.push('Reserve requires currently present source members without active transfer.');
      if (
        ['depart', 'cancel', 'checkout'].includes(m.intent) &&
        s.current_state !== 'present_at_source'
      )
        reasons.push('Selected people must currently be present at source.');
      if (m.intent === 'receive' && s.current_state !== 'in_transit')
        reasons.push('Receipt requires exact selected in-transit members.');
      const map = s.mapping;
      if (
        !map ||
        map.member_id !== s.member.id ||
        map.source_room_id !== 'fixture-source-room' ||
        !Object.hasOwn(m.room_limits, map.destination_room_id)
      ) {
        reasons.push('Explicit selected-member→source/destination-room mapping required.');
        continue;
      }
      if (s.member.mobility === 'Unknown')
        reasons.push(s.member.label + ': selected need is unknown.');
      if (s.member.mobility === 'Required' && m.accessible[map.destination_room_id] !== true)
        reasons.push(
          s.member.label + ': destination accessibility is unavailable for selected need.',
        );
      if (m.room_limits[map.destination_room_id] === null)
        reasons.push('Selected room limit unknown.');
    }
    if (
      ['reserve', 'receive'].includes(m.intent) &&
      (!m.receiver.current ||
        m.receiver.purpose !== 'SYNTHETIC receiving planning' ||
        now < Date.parse(m.receiver.effective) ||
        now >= Date.parse(m.receiver.expires))
    )
      reasons.push('Current purpose-qualified destination receiver/assignment unavailable.');
    if (
      m.intent === 'receive' &&
      (!m.actor.receive_action ||
        m.actor.user_id !== m.receiver.user_id ||
        m.actor.person_id !== m.receiver.person_id ||
        m.receiver.centre_id !== 'fixture-destination-B')
    )
      reasons.push('Actual fixture receiver, destination assignment AND Receive action required.');
    if (['depart', 'receive', 'cancel'].includes(m.intent)) {
      if (
        m.selected.some(
          (s) =>
            !s.mapping ||
            s.mapping.source_room_id !== m.transfer.source_room_id ||
            s.mapping.destination_room_id !== m.transfer.destination_room_id,
        )
      )
        reasons.push(
          'Selected mapping must match the exact synthetic reservation source/destination rooms.',
        );
      if (now >= Date.parse(m.transfer.expires))
        reasons.push(
          'Expired reservation: preserve transit/holds; explicit reconciliation policy unavailable. No automatic return/arrival/release.',
        );
      if (
        JSON.stringify([...m.selected.map((s) => s.member.id)].sort()) !==
        JSON.stringify([...m.transfer.member_ids].sort())
      )
        reasons.push('Selection must exactly match the synthetic reservation members.');
      if (
        m.intent === 'receive' ? m.transfer.state !== 'in_transit' : m.transfer.state !== 'reserved'
      )
        reasons.push(
          'Transition unavailable: no post-departure cancel-to-return or fabricated receipt.',
        );
    }
    if (
      m.intent === 'checkout' &&
      m.selected.some((s) => m.transfer.member_ids.includes(s.member.id))
    )
      reasons.push('Resolve active transfer before checkout; no silent release.');
    let proposed: PlanningCounts | null = null;
    if (!reasons.length) {
      proposed = clone(baseline);
      const n = m.selected.length;
      const addRoom = (room: string, p: number, r: number) => {
        proposed!.rooms[room].present! += p;
        proposed!.rooms[room].reserved! += r;
      };
      if (m.intent === 'arrival' || m.intent === 'reserve') {
        for (const s of m.selected)
          addRoom(
            s.mapping!.destination_room_id,
            m.intent === 'arrival' ? 1 : 0,
            m.intent === 'reserve' ? 1 : 0,
          );
        if (m.intent === 'arrival') proposed.destination_present! += n;
        else proposed.destination_reserved! += n;
      } else if (m.intent === 'depart' || m.intent === 'checkout') proposed.source_present! -= n;
      else {
        for (const s of m.selected)
          addRoom(s.mapping!.destination_room_id, m.intent === 'receive' ? 1 : 0, -1);
        proposed.destination_reserved! -= n;
        if (m.intent === 'receive') proposed.destination_present! += n;
      }
      if (
        [
          proposed.source_present,
          proposed.destination_present,
          proposed.destination_reserved,
          ...Object.values(proposed.rooms).flatMap((r) => [r.present, r.reserved]),
        ].some((v) => v! < 0)
      )
        reasons.push('Proposed count underflow; no counter change made.');
      if (
        recheckDestinationCapacity &&
        proposed.destination_present! + proposed.destination_reserved! > m.centre_limit!
      )
        reasons.push('Proposed people exceed the synthetic centre/shared constraint.');
      if (recheckDestinationCapacity)
        for (const [id, r] of Object.entries(proposed.rooms))
          if (r.present! + r.reserved! > m.room_limits[id]!)
            reasons.push(
              'Proposed people exceed selected synthetic room limit (zero is a real limit).',
            );
      if (reasons.length) {
        if (m.intent === 'receive')
          reasons.push(
            'Receipt preview blocked by current destination limits; preserve the original in-transit hold for explicit reconciliation. No arrival, return or automatic release.',
          );
        proposed = null;
      }
    }
    return {
      pass: !reasons.length,
      reasons: [...new Set(reasons)],
      proposed,
      proposed_movement: proposed
        ? {
            selected_state:
              m.intent === 'depart'
                ? 'in_transit'
                : m.intent === 'checkout'
                  ? 'departed'
                  : m.intent === 'arrival' || m.intent === 'receive'
                    ? 'present_at_destination'
                    : 'present_at_source',
            reservation_state:
              m.intent === 'reserve'
                ? 'reserved'
                : m.intent === 'depart'
                  ? 'in_transit'
                  : m.intent === 'receive'
                    ? 'received'
                    : m.intent === 'cancel'
                      ? 'cancelled'
                      : 'unchanged',
            source_present_delta: proposed.source_present! - baseline.source_present!,
            destination_present_delta:
              proposed.destination_present! - baseline.destination_present!,
            destination_reserved_delta:
              proposed.destination_reserved! - baseline.destination_reserved!,
          }
        : null,
      selected_persons: m.selected.length,
      selected_families: new Set(m.selected.map((s) => s.member.family_id)).size,
      physical_operations: 'unavailable',
    };
  }
  compare() {
    if (!this.authorized()) throw Error('Private planning access unavailable');
    const manifest = this.manifest(),
      result = this.evaluate(manifest),
      c = freeze({
        local_id: 'volatile-comparison-' + ++this.serial,
        manifest: clone(manifest),
        result: clone(result),
      });
    this.comparisons = [...this.comparisons, c].slice(-20);
    return clone(c);
  }
  applicable(c: PlanningComparison) {
    return (
      this.authorized() &&
      c.result.pass &&
      c.manifest.revision === this.revision &&
      this.clock < Date.parse(c.manifest.source.expires)
    );
  }
  project() {
    if (!this.authorized())
      return { private_fields: 'withheld' as const, manifest: null, members: null, history: null };
    return {
      private_fields: 'included' as const,
      manifest: this.manifest(),
      members: clone(this.members.slice(0, 3)),
      history: clone(this.comparisons),
    };
  }
}
