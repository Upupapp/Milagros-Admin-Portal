import { describe, it, expect } from 'vitest';
import { EvacuationPlanning, PlanIntent } from './evacuation-planning';
describe('pure synthetic planning invariants', () => {
  function receiving() {
    const p = setup();
    p.configure('in_transit');
    p.actor = 'receiver';
    p.setIntent('receive');
    return p;
  }
  it('UX001 receive rechecks a known zero room limit without releasing transit or baseline', () => {
    const p = receiving(),
      before = p.manifest().baseline;
    p.toggleRoom();
    const r = p.evaluate();
    expect(r.pass).toBe(false);
    expect(r.proposed).toBeNull();
    expect(r.proposed_movement).toBeNull();
    expect(r.reasons.join(' ')).toContain('explicit reconciliation');
    expect(p.manifest().transfer.state).toBe('in_transit');
    expect(p.manifest().baseline).toEqual(before);
  });
  it('UX001 receive rechecks reduced nonzero room capacity', () => {
    const p = receiving();
    p.toggleReducedRoom();
    expect(p.manifest().room_limits['fixture-room-B1']).toBe(1);
    expect(p.evaluate().pass).toBe(false);
    expect(p.manifest().baseline.destination_reserved).toBe(1);
  });
  it('UX001 receive rechecks reduced centre/shared capacity independently', () => {
    const p = receiving();
    p.toggleReducedShared();
    expect(p.manifest().centre_limit).toBe(1);
    expect(p.manifest().room_limits['fixture-room-B1']).toBe(6);
    expect(p.evaluate().pass).toBe(false);
    expect(p.evaluate().reasons.join(' ')).toContain('sample centre limit');
    expect(p.manifest().transfer.state).toBe('in_transit');
  });
  it('UX001 normal receive fits current limits but never mutates the starting hold', () => {
    const p = receiving(),
      before = p.manifest().baseline;
    const c = p.compare();
    expect(c.result.pass).toBe(true);
    expect(c.result.proposed?.destination_reserved).toBe(0);
    expect(c.result.proposed?.destination_present).toBe(2);
    expect(p.manifest().baseline).toEqual(before);
  });
  it('UX001 safe negative cancellation/checkout do not inherit positive destination-capacity checks', () => {
    const p = setup();
    p.configure('reserved');
    p.toggleRoom();
    p.toggleReducedShared();
    p.setIntent('cancel');
    expect(p.evaluate().pass).toBe(true);
    expect(p.evaluate().proposed?.destination_reserved).toBe(0);
    p.configure('source_present');
    p.toggleRoom();
    p.toggleReducedShared();
    p.setIntent('checkout');
    expect(p.evaluate().pass).toBe(true);
    expect(p.evaluate().proposed?.source_present).toBe(2);
  });
  it('arrival cannot duplicate a present or in-transit selected person', () => {
    const p = setup();
    p.configure('reserved');
    expect(p.evaluate().reasons.join(' ')).toContain('already present or in active transfer');
    p.configure('in_transit');
    expect(p.evaluate().pass).toBe(false);
    p.configure('source_present');
    expect(p.evaluate().pass).toBe(false);
    p.setIntent('reserve');
    expect(p.evaluate().pass).toBe(true);
  });
  it('checkout preview needs current source presence without an active transfer', () => {
    const p = setup();
    p.setIntent('checkout');
    expect(p.evaluate().pass).toBe(false);
    p.configure('source_present');
    const result = p.evaluate();
    expect(result.pass).toBe(true);
    expect(result.proposed_movement?.selected_state).toBe('departed');
    expect(p.manifest().baseline.source_present).toBe(3);
  });
  function setup() {
    const p = new EvacuationPlanning();
    p.configure('configured');
    p.select(p.members[0].id, true);
    p.map(p.members[0].id, 'fixture-room-B1');
    return p;
  }
  it('unknown defaults never invent zero baseline, limits or needs', () => {
    const p = new EvacuationPlanning(),
      m = p.manifest();
    expect(m.centre_limit).toBeNull();
    expect(m.baseline.source_present).toBeNull();
    expect(m.needs_revision).toBe(0);
    expect(p.evaluate().pass).toBe(false);
  });
  it('selected subset not family-wide mobility controls eligibility', () => {
    const p = setup();
    expect(p.members[1].mobility).toBe('Required');
    expect(p.evaluate().pass).toBe(true);
    p.select(p.members[1].id, true);
    p.map(p.members[1].id, 'fixture-room-B1');
    expect(p.evaluate().pass).toBe(false);
    p.map(p.members[1].id, 'fixture-room-B2');
    expect(p.evaluate().pass).toBe(true);
  });
  it('missing mapping and unknown selected needs block positive comparison', () => {
    const p = setup();
    p.map(p.members[0].id, '');
    expect(p.evaluate().reasons.join(' ')).toContain('mapping required');
    p.map(p.members[0].id, 'fixture-room-B1');
    p.select(p.members[2].id, true);
    p.map(p.members[2].id, 'fixture-room-B2');
    expect(p.evaluate().reasons.join(' ')).toContain('selected need is unknown');
  });
  it('needs revision0 cannot become no needs', () => {
    const p = setup();
    p.configure('needs_zero');
    expect(p.evaluate().pass).toBe(false);
    expect(p.evaluate().reasons.join(' ')).toContain('absent dependency');
  });
  it('zero room limit is known zero, not unavailable', () => {
    const p = setup();
    p.configure('zero_room');
    expect(p.manifest().room_limits['fixture-room-B1']).toBe(0);
    expect(p.evaluate().reasons.join(' ')).toContain('a limit of zero counts');
    expect(p.evaluate().reasons.join(' ')).not.toContain('Selected room limit unknown');
  });
  it('shared and room constraints apply independently', () => {
    const p = setup();
    p.configure('shared_low');
    expect(p.manifest().room_limits['fixture-room-B1']).toBe(6);
    expect(p.evaluate().reasons.join(' ')).toContain('sample centre limit');
    p.configure('shared_unknown');
    expect(p.evaluate().pass).toBe(false);
  });
  it('canonical selected need cannot be replaced by client boolean', () => {
    const p = setup();
    p.select(p.members[1].id, true);
    p.map(p.members[1].id, 'fixture-room-B1');
    const m = p.manifest();
    m.selected[1].member.mobility = 'Not required';
    expect(p.evaluate(m).reasons.join(' ')).toContain('A selected member could not be found');
  });
  it('more than31 and duplicate selections are blocked', () => {
    const p = setup();
    p.selected = p.members.slice(0, 32).map((m) => m.id);
    expect(p.evaluate().reasons.join(' ')).toContain('1–31');
    p.selected = [p.members[0].id, p.members[0].id];
    expect(p.evaluate().reasons.join(' ')).toContain('Duplicate');
  });
  it('receive requires actual separately designated receiver plus action and current assignment', () => {
    const p = setup();
    p.configure('in_transit');
    p.setIntent('receive');
    expect(p.evaluate().pass).toBe(false);
    p.actor = 'receiver';
    expect(p.evaluate().pass).toBe(true);
    p.configure('no_receive_action');
    expect(p.evaluate().pass).toBe(false);
    p.configure('in_transit');
    p.configure('receiver_lost');
    expect(p.evaluate().pass).toBe(false);
  });
  it('alternate actual actor cannot be forged in a manifest', () => {
    const p = setup(),
      m = p.manifest();
    m.actor.user_id = 'SYNTHETIC-user-receiver';
    expect(p.evaluate(m).pass).toBe(false);
  });
  it('source and receiving loss invalidate original comparisons monotonically', () => {
    const p = setup();
    const c = p.compare();
    expect(p.applicable(c)).toBe(true);
    p.configure('source_lost');
    expect(p.applicable(c)).toBe(false);
    p.configure('configured');
    expect(p.applicable(c)).toBe(false);
    expect(c.result.pass).toBe(true);
  });
  it('value revert cannot restore a previous comparison and expiry clock cannot rewind', () => {
    const p = setup(),
      c = p.compare();
    p.toggleRoom();
    p.toggleRoom();
    expect(p.manifest().room_limits['fixture-room-B1']).toBe(6);
    expect(p.applicable(c)).toBe(false);
    p.expire();
    const clock = p.clock;
    p.configure('configured');
    expect(p.clock).toBe(clock);
    expect(p.evaluate().pass).toBe(false);
  });
  it('expired departed reservation does not release holds or fabricate return/arrival', () => {
    const p = setup();
    p.actor = 'receiver';
    p.configure('expired_hold');
    const baseline = p.manifest().baseline;
    for (const intent of ['receive', 'cancel', 'depart'] as PlanIntent[]) {
      p.setIntent(intent);
      const r = p.evaluate();
      expect(r.pass).toBe(false);
      expect(r.proposed).toBeNull();
      expect(r.reasons.join(' ')).toContain('reconciliation');
      expect(p.manifest().baseline).toEqual(baseline);
    }
  });
  it('post-departure cancel is blocked without returning a family', () => {
    const p = setup();
    p.configure('in_transit');
    p.setIntent('cancel');
    expect(p.evaluate().reasons.join(' ')).toContain('no post-departure cancel');
  });
  it('reserve does not remove source people; depart holds destination reservation; receive converts hold', () => {
    const p = setup(),
      baseline = p.manifest().baseline;
    p.configure('source_present');
    p.setIntent('reserve');
    const reserve = p.evaluate().proposed!;
    expect(reserve.source_present).toBe(baseline.source_present);
    expect(reserve.destination_reserved).toBe(2);
    p.configure('reserved');
    p.setIntent('depart');
    const depart = p.evaluate().proposed!;
    expect(depart.source_present).toBe(2);
    expect(depart.destination_reserved).toBe(1);
    expect(p.evaluate().proposed_movement?.selected_state).toBe('in_transit');
    expect(p.evaluate().proposed_movement?.destination_reserved_delta).toBe(0);
    p.configure('in_transit');
    p.actor = 'receiver';
    p.setIntent('receive');
    const receive = p.evaluate().proposed!;
    expect(receive.destination_present).toBe(2);
    expect(receive.destination_reserved).toBe(0);
    expect(p.evaluate().proposed_movement?.selected_state).toBe('present_at_destination');
    p.map(p.members[0].id, 'fixture-room-B2');
    expect(p.evaluate().reasons.join(' ')).toContain('sample reservation’s source and destination rooms');
    p.map(p.members[0].id, 'fixture-room-B1');
    expect(p.manifest().baseline).toEqual(baseline);
  });
  it('predeparture cancel changes only proposed destination hold; checkout locked transfer denied', () => {
    const p = setup();
    p.configure('reserved');
    p.setIntent('cancel');
    expect(p.evaluate().proposed?.destination_reserved).toBe(0);
    p.setIntent('checkout');
    expect(p.evaluate().pass).toBe(false);
  });
  it('comparisons never save placement or mutate counts; returned copies cannot rewrite history', () => {
    const p = setup(),
      baseline = p.manifest().baseline,
      c = p.compare();
    c.result.pass = false;
    c.manifest.baseline.source_present = 999;
    expect(p.project().history?.[0].result.pass).toBe(true);
    expect(p.manifest().baseline).toEqual(baseline);
    expect(p.compare().result.selected_persons).toBe(1);
    expect(p.compare().result.selected_families).toBe(1);
  });
  it('limited/SA/viewas withhold all private views; no private reason in denied evaluation', () => {
    const p = setup();
    p.compare();
    p.actor = 'limited';
    expect(p.project()).toEqual({
      private_fields: 'withheld',
      manifest: null,
      members: null,
      history: null,
    });
    expect(p.evaluate().reasons).toEqual(['Private planning access unavailable.']);
    p.actor = 'planner';
    p.viewAs = true;
    expect(p.project().manifest).toBeNull();
    p.viewAs = false;
    p.superAdmin = true;
    expect(p.project().history).toBeNull();
  });
  it('clearing context removes all volatile selection/mapping/history; fresh instance has unknown defaults', () => {
    const p = setup();
    p.compare();
    p.clearPrivate();
    expect(p.selected).toEqual([]);
    expect(p.mappings).toEqual({});
    expect(p.project().history).toEqual([]);
    expect(new EvacuationPlanning().scenario).toBe('unknown');
  });
});
