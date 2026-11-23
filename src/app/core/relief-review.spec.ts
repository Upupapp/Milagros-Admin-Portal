import { TestBed } from '@angular/core/testing';
import { Person } from './access';
import { ReliefCommand, ReliefReviewStore } from './relief-review';
const p: Person = {
  id: 'synthetic-relief-staff',
  name: 'Exercise staff',
  role: 'Staff',
  superAdmin: false,
  scope: ['Matanglad'],
  tabs: {
    sakuna: {
      subs: ['relief-and-logistics'],
      items: {
        'Relief & logistics': [
          'View',
          'Receive stock',
          'Adjust stock',
          'Request relief',
          'Approve relief',
          'Release relief',
          'Distribute relief',
          'Receive relief',
        ],
      },
    },
  },
};
const command = (s: ReliefReviewStore, key = crypto.randomUUID()): ReliefCommand => ({
  key,
  expected: s.state().version,
  at: new Date().toISOString(),
  source: 'Synthetic accountable evidence',
});
function setup() {
  const s = TestBed.inject(ReliefReviewStore);
  expect(
    s.stock(p, command(s), {
      item: 'WATER-EX',
      barangay: 'Matanglad',
      reference: 'EX-BATCH',
      expires: '2099-12-31',
      quantity: 20,
      mode: 'Receive',
      batch: '',
      physical: true,
    }).ok,
  ).toBe(true);
  return s;
}
function request(s: ReliefReviewStore, recipient = 'FAMILY-EX-A') {
  return s.request(p, command(s), { recipient, cycle: 'EX-CYCLE', item: 'WATER-EX', quantity: 5, overlapReviewed: true });
}
function approve(s: ReliefReviewStore) {
  return s.approve(p, command(s), { request: s.state().requests[0].id, batch: s.state().batches[0].id, reviewed: true });
}
describe('synthetic relief transaction ledger', () => {
  it('does not allocate unknown-expiry stock or accept approval/release before earlier stages', () => {
    const s = setup();
    expect(s.available({ ...s.state().batches[0], expires: '' })).toBe(0);
    request(s);
    const earlier = { ...command(s), at: new Date(Date.now() - 60000).toISOString() };
    expect(s.approve(p, earlier, { request: s.state().requests[0].id, batch: s.state().batches[0].id, reviewed: true }).ok).toBe(false);
    approve(s);
    expect(
      s.issue(
        p,
        { ...command(s), at: earlier.at },
        { request: s.state().requests[0].id, physical: true, transport: 'Synthetic driver', direct: false, qr: '' },
      ).ok,
    ).toBe(false);
    expect(s.state().batches[0].onHand).toBe(20);
  });
  it('receives stock once under a stable command; mismatched retries fail', () => {
    const s = TestBed.inject(ReliefReviewStore),
      c = command(s),
      b = {
        item: 'WATER-EX',
        barangay: 'Matanglad',
        reference: 'EX-BATCH',
        expires: '2099-12-31',
        quantity: 20,
        mode: 'Receive' as const,
        batch: '',
        physical: true,
      };
    expect(s.stock(p, c, b).ok).toBe(true);
    expect(s.stock(p, c, b)).toEqual({ ok: true, replayed: true });
    expect(s.state().batches[0].onHand).toBe(20);
    expect(s.stock(p, c, { ...b, quantity: 30 }).ok).toBe(false);
  });
  it('distinguishes approval holds, physical release and receipt variance without double stock movements', () => {
    const s = setup();
    request(s);
    expect(approve(s).ok).toBe(true);
    let b = s.state().batches[0];
    expect(b.onHand).toBe(20);
    expect(s.reserved(b.id)).toBe(5);
    expect(s.available(b)).toBe(15);
    const id = s.state().requests[0].id;
    expect(s.issue(p, command(s), { request: id, physical: true, transport: 'Synthetic driver/vehicle', direct: false, qr: '' }).ok).toBe(
      true,
    );
    b = s.state().batches[0];
    expect(b.onHand).toBe(15);
    expect(s.reserved(b.id)).toBe(0);
    expect(
      s.receive(p, command(s), { request: id, received: 4, damaged: 1, variance: 'Synthetic missing/damage follow-up', physical: true }).ok,
    ).toBe(true);
    expect(s.state().batches[0].onHand).toBe(15);
    expect(s.state().requests[0]).toMatchObject({ status: 'Received', received: 4, damaged: 1 });
  });
  it('blocks duplicate recipient cycles and family/centre overlap before allocation', () => {
    const s = setup();
    expect(request(s).ok).toBe(true);
    expect(request(s).ok).toBe(false);
    expect(request(s, 'CENTRE-EX-A').ok).toBe(false);
    expect(s.state().requests.length).toBe(1);
  });
  it('QR lookup cannot issue without physical confirmation and exact family identity', () => {
    const s = setup();
    request(s);
    approve(s);
    const id = s.state().requests[0].id,
      b = { request: id, transport: 'Synthetic physical handoff', direct: true, qr: 'EXERCISE-RELIEF-NOT-VALID-A', physical: false };
    expect(s.issue(p, command(s), b).ok).toBe(false);
    expect(s.issue(p, command(s), { ...b, physical: true, qr: 'wrong' }).ok).toBe(false);
    expect(s.state().batches[0].onHand).toBe(20);
    expect(s.issue(p, command(s), { ...b, physical: true }).ok).toBe(true);
    expect(s.state().requests[0].status).toBe('Distributed');
    expect(s.issue(p, command(s), { ...b, physical: true }).ok).toBe(false);
    expect(s.state().batches[0].onHand).toBe(15);
  });
  it('rejects stale commands, foreign scopes, missing action and negative reserved stock adjustments', () => {
    const s = setup(),
      old = command(s);
    request(s);
    expect(s.approve(p, old, { request: s.state().requests[0].id, batch: s.state().batches[0].id, reviewed: true }).ok).toBe(false);
    expect(
      s.approve({ ...p, scope: ['Tawad'] }, command(s), {
        request: s.state().requests[0].id,
        batch: s.state().batches[0].id,
        reviewed: true,
      }).ok,
    ).toBe(false);
    expect(
      s.approve({ ...p, tabs: {} }, command(s), { request: s.state().requests[0].id, batch: s.state().batches[0].id, reviewed: true }).ok,
    ).toBe(false);
    approve(s);
    expect(
      s.stock(p, command(s), {
        item: 'WATER-EX',
        barangay: 'Matanglad',
        reference: 'EX-ADJUST',
        expires: '',
        quantity: -16,
        mode: 'Adjust',
        batch: s.state().batches[0].id,
        physical: true,
      }).ok,
    ).toBe(false);
  });
  it('prevents expired release and invalid receipt/damage amounts', () => {
    const s = setup();
    request(s);
    approve(s);
    const id = s.state().requests[0].id;
    expect(s.receive(p, command(s), { request: id, received: 5, damaged: 0, variance: '', physical: true }).ok).toBe(false);
    expect(s.issue(p, command(s), { request: id, physical: true, transport: 'Synthetic vehicle', direct: false, qr: '' }).ok).toBe(true);
    expect(s.receive(p, command(s), { request: id, received: 6, damaged: 0, variance: '', physical: true }).ok).toBe(false);
    expect(s.receive(p, command(s), { request: id, received: 4, damaged: 5, variance: '', physical: true }).ok).toBe(false);
    expect(s.receive(p, command(s), { request: id, received: 4, damaged: 0, variance: '', physical: true }).ok).toBe(false);
    expect(s.available({ ...s.state().batches[0], expires: '2000-01-01' })).toBe(0);
  });
});
