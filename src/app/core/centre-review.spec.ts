import { CentreReviewStore, ExerciseCentre, pressure, profileOf, profileErrors } from './centre-review';
import { Person } from './access';
const actor: Person = {
  id: 'exercise-manager',
  name: 'Exercise manager',
  role: 'Staff',
  superAdmin: false,
  scope: ['Matanglad'],
  tabs: { sakuna: { subs: ['evacuation-centres'], items: { 'Evacuation centres': ['View', 'Publish'] } } },
};
function profile(store: CentreReviewStore, id = 'CENTRE-EX-A', capacity: number | null = 100) {
  const c = store.byId(id)!;
  return store.saveProfile(actor, id, c.version, { ...profileOf(c), manager: 'Synthetic accountable manager', capacity });
}
function proposal(target_id = 'CENTRE-EX-B') {
  return {
    target_id,
    arrivals: 20,
    transport: 'Synthetic transport coordination',
    route: 'Synthetic route review reference',
    receiver: 'Synthetic receiving manager agreement',
    family_access: 'Keep synthetic family groups together; review accessible spaces',
    source: 'Synthetic planning source',
    reviewed: false,
    dependency: null,
  };
}
describe('S05 centre evidence boundaries', () => {
  it('blocks a profile reduction below known zone totals, allows equal/above and preserves actual snapshot counts', () => {
    const store = new CentreReviewStore();
    profile(store);
    let c = store.byId('CENTRE-EX-A')!;
    store.saveZones(actor, c.id, c.version, [{ id: 'zone', name: 'Synthetic room', capacity: 50, accessible: 'Yes', restrictions: '' }]);
    c = store.byId(c.id)!;
    store.snapshot(actor, c.id, c.version, 95, 30);
    c = store.byId(c.id)!;
    const rejected = store.saveProfile(actor, c.id, c.version, { ...profileOf(c), capacity: 40 });
    expect(rejected).toMatchObject({ ok: false, code: 'invalid' });
    if (!rejected.ok) expect(rejected.errors.join(' ')).toContain('Review the zone capacities first');
    expect(store.byId(c.id)).toMatchObject({ capacity: 100, occupancy: { people: 95, families: 30 }, zones: [{ capacity: 50 }] });
    expect(store.saveProfile(actor, c.id, c.version, { ...profileOf(c), capacity: 50 }).ok).toBe(true);
    c = store.byId(c.id)!;
    expect(store.saveProfile(actor, c.id, c.version, { ...profileOf(c), capacity: 80 }).ok).toBe(true);
  });
  it('reconciles existing known zone capacity when facility capacity changes from unknown to known', () => {
    const store = new CentreReviewStore();
    profile(store, 'CENTRE-EX-A', null);
    let c = store.byId('CENTRE-EX-A')!;
    store.saveZones(actor, c.id, c.version, [
      { id: 'zone', name: 'Synthetic room', capacity: 50, accessible: 'Unknown', restrictions: '' },
    ]);
    c = store.byId(c.id)!;
    expect(store.saveProfile(actor, c.id, c.version, { ...profileOf(c), capacity: 40 }).ok).toBe(false);
    expect(store.byId(c.id)!.capacity).toBeNull();
    expect(store.saveProfile(actor, c.id, c.version, { ...profileOf(c), capacity: 50 }).ok).toBe(true);
  });
  it('keeps unknown counts distinct from zero and computes over-capacity/projected people without altering occupancy', () => {
    const store = new CentreReviewStore(),
      c = store.byId('CENTRE-EX-A')!;
    expect(pressure(c)).toMatchObject({ available: null, projected: null, shortfall: null });
    profile(store);
    let current = store.byId(c.id)!;
    store.snapshot(actor, c.id, current.version, 95, 30);
    current = store.byId(c.id)!;
    store.saveOverflow(actor, c.id, current.version, proposal());
    const after = store.byId(c.id)!;
    expect(pressure(after)).toMatchObject({ available: 5, projected: 115, shortfall: 15 });
    expect(after.occupancy.people).toBe(95);
  });
  it('requires explicit scope and expected version, never cross-scope replacement', () => {
    const store = new CentreReviewStore();
    expect(
      store.saveProfile(actor, 'CENTRE-EX-C', 1, {
        ...profileOf(store.byId('CENTRE-EX-C')!),
        barangay: 'Matanglad',
        manager: 'Synthetic manager',
      }),
    ).toMatchObject({ ok: false, code: 'denied' });
    profile(store);
    expect(
      store.saveProfile(actor, 'CENTRE-EX-A', 1, { ...profileOf(store.byId('CENTRE-EX-A')!), manager: 'Stale manager' }),
    ).toMatchObject({ ok: false, code: 'conflict' });
  });
  it('validates profile units/inspection/proposed coordinate pairs without creating authoritative points', () => {
    const c = new CentreReviewStore().byId('CENTRE-EX-A')!;
    expect(profileErrors({ ...profileOf(c), manager: 'Synthetic manager', capacity: -1 }).length).toBeGreaterThan(0);
    expect(profileErrors({ ...profileOf(c), manager: 'Synthetic manager', inspection: 'Restricted' }).length).toBeGreaterThan(0);
    expect(profileErrors({ ...profileOf(c), manager: 'Synthetic manager', proposed_lat: 12, proposed_lng: null }).length).toBeGreaterThan(
      0,
    );
    expect(c).not.toHaveProperty('verified_coordinates');
  });
  it('allows unknown zone capacity without claiming reconciliation but rejects known capacity excess and duplicate IDs', () => {
    const store = new CentreReviewStore();
    profile(store);
    let c = store.byId('CENTRE-EX-A')!;
    const zones = [{ id: 'zone-a', name: 'Synthetic accessible room', capacity: null, accessible: 'Unknown' as const, restrictions: '' }];
    expect(store.saveZones(actor, c.id, c.version, zones).ok).toBe(true);
    c = store.byId(c.id)!;
    expect(c.zones[0].capacity).toBeNull();
    expect(store.saveZones(actor, c.id, c.version, [{ ...zones[0], capacity: 101 }]).ok).toBe(false);
    expect(store.saveZones(actor, c.id, c.version, [zones[0], zones[0]]).ok).toBe(false);
  });
  it('requires all nine canonical service IDs and independently evidenced assessed states/gap actions', () => {
    const store = new CentreReviewStore();
    profile(store);
    let c = store.byId('CENTRE-EX-A')!;
    const services = structuredClone(c.services);
    services[0].status = 'Attention';
    expect(store.saveServices(actor, c.id, c.version, services).ok).toBe(false);
    Object.assign(services[0], {
      checker: 'Synthetic checker',
      at: new Date(Date.now() - 60000).toISOString(),
      evidence: 'Synthetic water inspection',
      action: 'Synthetic resupply followup',
    });
    expect(store.saveServices(actor, c.id, c.version, services).ok).toBe(true);
    c = store.byId(c.id)!;
    expect(c.services[0].facility_revision).toBe(c.facility_revision);
    expect(store.saveServices(actor, c.id, c.version, c.services.slice(0, 8)).ok).toBe(false);
  });
  it('invalidates service applicability after facility dependencies change while retaining useful evidence', () => {
    const store = new CentreReviewStore();
    profile(store);
    let c = store.byId('CENTRE-EX-A')!;
    const services = structuredClone(c.services);
    Object.assign(services[0], {
      status: 'Ready',
      checker: 'Synthetic checker',
      at: new Date(Date.now() - 60000).toISOString(),
      evidence: 'Synthetic inspection',
    });
    store.saveServices(actor, c.id, c.version, services);
    c = store.byId(c.id)!;
    store.saveProfile(actor, c.id, c.version, { ...profileOf(c), capacity: 90 });
    c = store.byId(c.id)!;
    expect(c.services[0]).toMatchObject({ status: 'Not assessed', facility_revision: null, evidence: 'Synthetic inspection' });
  });
  it('requires separate overflow save/review and invalidates an old source snapshot after receiving dependencies change', () => {
    const store = new CentreReviewStore();
    profile(store);
    profile(store, 'CENTRE-EX-B');
    let c = store.byId('CENTRE-EX-A')!;
    expect(store.saveOverflow(actor, c.id, c.version, { ...proposal(), reviewed: true }).ok).toBe(false);
    store.saveOverflow(actor, c.id, c.version, proposal());
    c = store.byId(c.id)!;
    store.saveOverflow(actor, c.id, c.version, { ...c.overflow, reviewed: true });
    const reviewed = structuredClone(store.byId(c.id)!);
    expect(store.overflowCurrent(reviewed)).toBe(true);
    const target = store.byId('CENTRE-EX-B')!;
    store.saveProfile(actor, target.id, target.version, { ...profileOf(target), capacity: 80 });
    expect(store.overflowCurrent(reviewed)).toBe(false);
    expect(reviewed.occupancy.people).toBeNull();
  });
  it('rejects invalid synthetic registration snapshots instead of editing actual family/people relationships', () => {
    const store = new CentreReviewStore(),
      c = store.byId('CENTRE-EX-A')!;
    expect(store.snapshot(actor, c.id, c.version, 2, 3).ok).toBe(false);
    expect(store.snapshot(actor, c.id, c.version, 0, 0).ok).toBe(true);
    expect(store.byId(c.id)!.occupancy.source).toContain('not from live registration');
  });
});
