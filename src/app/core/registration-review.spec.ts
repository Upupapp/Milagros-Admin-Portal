import { TestBed } from '@angular/core/testing';
import { Person } from './access';
import { CentreReviewStore, profileOf, pressure } from './centre-review';
import { CheckInWrite, EVAC_IDENTITIES, RegistrationReviewStore, TransferWrite, registrationState } from './registration-review';
const actor: Person = {
  id: 'exercise-staff',
  name: 'Exercise staff',
  role: 'Staff',
  superAdmin: false,
  scope: ['Matanglad'],
  tabs: {
    sakuna: {
      subs: ['evacuation-centres', 'evacuee-monitoring'],
      items: {
        'Evacuation centres': ['View', 'Publish'],
        'Evacuee monitoring': ['View', 'Verify', 'Check in', 'Assist', 'Transfer', 'Receive', 'Check out'],
      },
    },
  },
};
const movement = () => new Date().toISOString();
const at = (minutes = 10) => new Date(Date.now() - minutes * 60000).toISOString();
function setup(capacity = 2) {
  TestBed.configureTestingModule({});
  const centres = TestBed.inject(CentreReviewStore),
    store = TestBed.inject(RegistrationReviewStore);
  for (const id of ['CENTRE-EX-A', 'CENTRE-EX-B']) {
    let c = centres.byId(id)!;
    const saved = centres.saveProfile(actor, id, c.version, {
      ...profileOf(c),
      manager: 'Synthetic manager',
      capacity,
      status: 'Open',
      inspection: 'Reviewed safe',
      inspector: 'Synthetic inspector',
      inspection_at: at(),
      inspection_source: 'Synthetic inspection only',
    });
    expect(saved.ok).toBe(true);
    c = centres.byId(id)!;
    expect(
      centres.saveZones(actor, id, c.version, [
        { id: id + '-zone', name: 'Synthetic accessible room', capacity, accessible: 'Yes', restrictions: '' },
      ]).ok,
    ).toBe(true);
  }
  return { centres, store };
}
function intake(centres: CentreReviewStore, changes: Partial<CheckInWrite> = {}): CheckInWrite {
  return {
    key: 'intake',
    family_id: 'FAMILY-EX-A',
    member_ids: ['MEMBER-EX-A1', 'MEMBER-EX-A2'],
    centre_id: 'CENTRE-EX-A',
    zone_id: 'CENTRE-EX-A-zone',
    expected_centre_version: centres.byId('CENTRE-EX-A')!.version,
    method: 'Exercise QR reference',
    qr_reference: EVAC_IDENTITIES[0].exercise_qr,
    identity_source: 'Synthetic reference match; not a real signed QR',
    physical_arrival: true,
    at: at(),
    arrival_source: 'Synthetic physically present confirmation',
    gaps_reviewed: true,
    ...changes,
  };
}
function transfer(centres: CentreReviewStore, changes: Partial<TransferWrite> = {}): TransferWrite {
  return {
    key: 'reserve',
    target_id: 'CENTRE-EX-B',
    zone_id: 'CENTRE-EX-B-zone',
    expected_target_version: centres.byId('CENTRE-EX-B')!.version,
    transport: 'Synthetic transport agreement',
    route: 'Synthetic route evidence; no safe-route claim',
    receiver: 'Synthetic receiving agreement',
    family_access: 'Synthetic accessible family grouping',
    source: 'Synthetic transfer coordination',
    gaps_reviewed: true,
    ...changes,
  };
}
describe('S06 synthetic registration ledger', () => {
  it('rejects physical departure recorded before the receiving reservation existed', () => {
    const { centres, store } = setup();
    store.checkIn(actor, intake(centres));
    let r = store.all()[0];
    store.reserve(actor, r.id, r.version, transfer(centres));
    r = store.byId(r.id)!;
    expect(store.depart(actor, r.id, r.version, 'early-depart', at(2), 'Synthetic departure evidence', true).ok).toBe(false);
    expect(store.occupancy('CENTRE-EX-A').people).toBe(2);
    expect(store.occupancy('CENTRE-EX-B').reservedPeople).toBe(2);
  });
  it('keeps per-member physical arrival and audit IDs, rejecting assistance/checkout before a late member arrived', () => {
    const { centres, store } = setup();
    store.checkIn(actor, intake(centres, { member_ids: ['MEMBER-EX-A1'] }));
    let r = store.all()[0];
    const lateAt = at(3);
    store.checkIn(
      actor,
      intake(centres, { key: 'late', member_ids: ['MEMBER-EX-A2'], existing_id: r.id, expected_version: r.version, at: lateAt }),
    );
    r = store.byId(r.id)!;
    expect(r.members.find((m) => m.member_id === 'MEMBER-EX-A2')!.arrived_at).toBe(lateAt);
    expect(r.history.at(-1)!.member_ids).toEqual(['MEMBER-EX-A2']);
    expect(
      store.checkout(actor, r.id, r.version, 'early-out', ['MEMBER-EX-A2'], at(5), 'Synthetic destination', 'Synthetic followup', true).ok,
    ).toBe(false);
    expect(
      store.assistance(actor, r.id, r.version, 'early-aid', {
        kind: 'Support',
        member_ids: ['MEMBER-EX-A2'],
        provider: 'Synthetic provider',
        at: at(5),
        follow_up: 'Synthetic followup',
        relief_ref: '',
        source: 'Synthetic evidence',
      }).ok,
    ).toBe(false);
  });
  it('reports an already present member as duplicate even when the facility is full', () => {
    const { centres, store } = setup();
    store.checkIn(actor, intake(centres));
    expect(store.checkIn(actor, intake(centres, { key: 'different-tap' }))).toMatchObject({ ok: false, code: 'duplicate' });
    expect(store.occupancy('CENTRE-EX-A').people).toBe(2);
  });
  it('held reservations prevent a different family consuming destination space and cancellation frees only the hold', () => {
    const { centres, store } = setup();
    store.checkIn(actor, intake(centres));
    let r = store.all()[0];
    store.reserve(actor, r.id, r.version, transfer(centres));
    r = store.byId(r.id)!;
    const other = intake(centres, {
      key: 'other',
      family_id: 'FAMILY-EX-B',
      member_ids: ['MEMBER-EX-B1'],
      centre_id: 'CENTRE-EX-B',
      zone_id: 'CENTRE-EX-B-zone',
      expected_centre_version: centres.byId('CENTRE-EX-B')!.version,
      method: 'Staff fallback',
      identity_source: 'Synthetic staff evidence',
      qr_reference: undefined,
    });
    expect(store.checkIn(actor, other).ok).toBe(false);
    store.cancelReservation(actor, r.id, r.version, 'cancel', 'Synthetic cancellation');
    expect(store.checkIn(actor, other).ok).toBe(true);
    expect(store.occupancy('CENTRE-EX-A').people).toBe(2);
    expect(store.occupancy('CENTRE-EX-B')).toMatchObject({ people: 1, reservedPeople: 0 });
  });
  it('cannot cancel after physical departure or receive against changed destination evidence without replan', () => {
    const { centres, store } = setup();
    store.checkIn(actor, intake(centres));
    let r = store.all()[0];
    store.reserve(actor, r.id, r.version, transfer(centres));
    r = store.byId(r.id)!;
    store.depart(actor, r.id, r.version, 'depart', movement(), 'Synthetic departure', true);
    r = store.byId(r.id)!;
    expect(store.cancelReservation(actor, r.id, r.version, 'cancel', 'Synthetic cancellation').ok).toBe(false);
    const target = centres.byId('CENTRE-EX-B')!;
    centres.saveProfile(actor, target.id, target.version, { ...profileOf(target), manager: 'Changed synthetic manager' });
    expect(store.receive(actor, r.id, r.version, 'receive', movement(), 'Synthetic receipt', true)).toMatchObject({
      ok: false,
      code: 'conflict',
    });
    expect(store.occupancy('CENTRE-EX-A').people).toBe(0);
    expect(store.occupancy('CENTRE-EX-B').reservedPeople).toBe(2);
    expect(store.reserve(actor, r.id, r.version, transfer(centres, { key: 'replan' })).ok).toBe(true);
    r = store.byId(r.id)!;
    expect(store.receive(actor, r.id, r.version, 'receive', movement(), 'Synthetic receipt', true).ok).toBe(true);
  });
  it('does not count lookup/scan as arrival and disables manual center snapshots once ledger-bound', () => {
    const { centres, store } = setup();
    expect(store.identity('FAMILY-EX-A')!.members).toHaveLength(2);
    expect(store.occupancy('CENTRE-EX-A').people).toBe(0);
    expect(centres.snapshot(actor, 'CENTRE-EX-A', centres.byId('CENTRE-EX-A')!.version, 5, 2).ok).toBe(false);
    expect(store.checkIn(actor, intake(centres, { physical_arrival: false })).ok).toBe(false);
    expect(store.all()).toHaveLength(0);
  });
  it('records one family and two people and replays the identical request without duplicate occupancy', () => {
    const { centres, store } = setup();
    const request = intake(centres);
    expect(store.checkIn(actor, request).ok).toBe(true);
    expect(store.checkIn(actor, request)).toMatchObject({ ok: true, replayed: true });
    expect(store.occupancy('CENTRE-EX-A')).toMatchObject({ people: 2, families: 1 });
    expect(store.all()).toHaveLength(1);
    expect(store.checkIn(actor, { ...request, member_ids: ['MEMBER-EX-A1'] })).toMatchObject({ ok: false, code: 'invalid' });
  });
  it('supports a deliberately reviewed late-arriving member in the same family/zone', () => {
    const { centres, store } = setup();
    store.checkIn(actor, intake(centres, { member_ids: ['MEMBER-EX-A1'] }));
    const r = store.all()[0];
    expect(
      store.checkIn(
        actor,
        intake(centres, { key: 'late', member_ids: ['MEMBER-EX-A2'], existing_id: r.id, expected_version: r.version, at: at(5) }),
      ).ok,
    ).toBe(true);
    expect(store.all()).toHaveLength(1);
    expect(store.occupancy(r.centre_id)).toMatchObject({ people: 2, families: 1 });
  });
  it('requires dedicated action/scope, valid roster and current facility evidence', () => {
    const { centres, store } = setup();
    expect(store.checkIn({ ...actor, tabs: {} }, intake(centres))).toMatchObject({ ok: false, code: 'denied' });
    expect(store.checkIn({ ...actor, scope: ['Tawad'] }, intake(centres))).toMatchObject({ ok: false, code: 'denied' });
    expect(store.checkIn(actor, intake(centres, { member_ids: ['foreign-member'] })).ok).toBe(false);
    expect(store.checkIn(actor, intake(centres, { expected_centre_version: 1 }))).toMatchObject({ ok: false, code: 'conflict' });
  });
  it('keeps staff-evidenced identity pending without upgrading global account verification', () => {
    const { centres, store } = setup();
    const b = intake(centres, {
      family_id: 'FAMILY-EX-B',
      member_ids: ['MEMBER-EX-B1'],
      method: 'Staff fallback',
      qr_reference: undefined,
      identity_source: 'Synthetic staff-evidenced fallback; policy pending',
    });
    expect(store.checkIn(actor, b).ok).toBe(true);
    expect(store.all()[0].identity_pending).toBe(true);
    expect(EVAC_IDENTITIES[1].account_verified).toBe(false);
  });
  it('rejects forged exercise QR proof and inaccessible placement', () => {
    const { centres, store } = setup();
    expect(store.checkIn(actor, intake(centres, { qr_reference: 'wrong' })).ok).toBe(false);
    let c = centres.byId('CENTRE-EX-A')!;
    centres.saveZones(
      actor,
      c.id,
      c.version,
      c.zones.map((z) => ({ ...z, accessible: 'No' })),
    );
    expect(store.checkIn(actor, intake(centres)).ok).toBe(false);
  });
  it('counts transfer reservation separately, releases source only at departure and adds destination only at receipt', () => {
    const { centres, store } = setup();
    store.checkIn(actor, intake(centres));
    let r = store.all()[0];
    store.reserve(actor, r.id, r.version, transfer(centres));
    r = store.byId(r.id)!;
    expect(store.occupancy('CENTRE-EX-A')).toMatchObject({ people: 2, reservedPeople: 0 });
    expect(store.occupancy('CENTRE-EX-B')).toMatchObject({ people: 0, reservedPeople: 2 });
    expect(pressure(centres.byId('CENTRE-EX-B')!).available).toBe(0);
    expect(store.receive(actor, r.id, r.version, 'early', at(4), 'Synthetic receipt', true).ok).toBe(false);
    store.depart(actor, r.id, r.version, 'depart', movement(), 'Synthetic physical departure', true);
    r = store.byId(r.id)!;
    expect(registrationState(r)).toBe('In transit');
    expect(store.occupancy('CENTRE-EX-A').people).toBe(0);
    expect(store.occupancy('CENTRE-EX-B')).toMatchObject({ people: 0, reservedPeople: 2 });
    const key = 'receive',
      receiptAt = movement();
    expect(store.receive(actor, r.id, r.version, key, receiptAt, 'Synthetic actual receiving confirmation', true).ok).toBe(true);
    expect(store.receive(actor, r.id, r.version, key, receiptAt, 'Synthetic actual receiving confirmation', true)).toMatchObject({
      ok: true,
      replayed: true,
    });
    expect(store.occupancy('CENTRE-EX-B')).toMatchObject({ people: 2, families: 1, reservedPeople: 0 });
  });
  it('requires receiving revalidation before departure when destination evidence changed', () => {
    const { centres, store } = setup();
    store.checkIn(actor, intake(centres));
    let r = store.all()[0];
    store.reserve(actor, r.id, r.version, transfer(centres));
    r = store.byId(r.id)!;
    const target = centres.byId('CENTRE-EX-B')!;
    centres.saveProfile(actor, target.id, target.version, { ...profileOf(target), manager: 'Changed synthetic receiving manager' });
    expect(store.depart(actor, r.id, r.version, 'depart', movement(), 'Synthetic departure', true)).toMatchObject({
      ok: false,
      code: 'conflict',
    });
    expect(store.occupancy('CENTRE-EX-A').people).toBe(2);
    expect(store.reserve(actor, r.id, r.version, transfer(centres, { key: 'revalidate' })).ok).toBe(true);
  });
  it('cancels only a not-yet-departed reservation without changing physical presence', () => {
    const { centres, store } = setup();
    store.checkIn(actor, intake(centres));
    let r = store.all()[0];
    store.reserve(actor, r.id, r.version, transfer(centres));
    r = store.byId(r.id)!;
    expect(store.cancelReservation(actor, r.id, r.version, 'cancel', 'Synthetic coordination cancelled').ok).toBe(true);
    expect(store.occupancy('CENTRE-EX-A').people).toBe(2);
    expect(store.occupancy('CENTRE-EX-B').reservedPeople).toBe(0);
  });
  it('preserves family count on partial member checkout, closes only after the last present member and retries safely', () => {
    const { centres, store } = setup();
    store.checkIn(actor, intake(centres));
    let r = store.all()[0];
    expect(
      store.checkout(actor, r.id, r.version, 'out1', ['MEMBER-EX-A1'], at(2), 'Synthetic destination', 'Synthetic followup', true).ok,
    ).toBe(true);
    expect(store.occupancy('CENTRE-EX-A')).toMatchObject({ people: 1, families: 1 });
    r = store.byId(r.id)!;
    const old = r.version,
      outAt = at(1);
    expect(store.checkout(actor, r.id, old, 'out2', ['MEMBER-EX-A2'], outAt, 'Synthetic destination', 'Synthetic followup', true).ok).toBe(
      true,
    );
    expect(
      store.checkout(actor, r.id, old, 'out2', ['MEMBER-EX-A2'], outAt, 'Synthetic destination', 'Synthetic followup', true),
    ).toMatchObject({ ok: true, replayed: true });
    expect(store.occupancy('CENTRE-EX-A')).toMatchObject({ people: 0, families: 0 });
  });
  it('records assistance once with provider/time/follow-up without changing occupancy or proving relief distribution', () => {
    const { centres, store } = setup();
    store.checkIn(actor, intake(centres));
    const r = store.all()[0],
      a = {
        kind: 'Accessibility support',
        member_ids: ['MEMBER-EX-A1'],
        provider: 'Synthetic provider',
        at: at(5),
        follow_up: 'Synthetic followup',
        relief_ref: 'Unverified exercise linkage',
        source: 'Synthetic assistance evidence',
      };
    expect(store.assistance(actor, r.id, r.version, 'aid', a).ok).toBe(true);
    expect(store.assistance(actor, r.id, r.version, 'aid', a)).toMatchObject({ ok: true, replayed: true });
    expect(store.byId(r.id)!.assistance).toHaveLength(1);
    expect(store.occupancy('CENTRE-EX-A').people).toBe(2);
  });
});
