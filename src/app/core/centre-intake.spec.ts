import { TestBed } from '@angular/core/testing';
import { Person } from './access';
import { CentreIntakeStore, INTAKE_COLUMNS, blankIntake, intakeErrors, parseCentreCsv } from './centre-intake';
const actor: Person = {
  id: 'intake-staff',
  name: 'Exercise staff',
  role: 'Staff',
  superAdmin: false,
  scope: ['Matanglad'],
  tabs: { sakuna: { subs: ['evacuation-centres'], items: { 'Evacuation centres': ['View', 'Publish'] } } },
};
const fields = () => ({
  ...blankIntake(),
  name: 'Synthetic intake facility',
  barangay: 'Matanglad',
  address: 'Synthetic address only',
  manager: 'Synthetic manager',
});
describe('administrator centre intake', () => {
  it('keeps insertion scoped and preserves the ledger projection when intake creates metadata', () => {
    const s = TestBed.inject(CentreIntakeStore),
      before = s.centres.all().length,
      rows = s.rows(actor, [{ fields: fields(), line: 1 }]);
    s.centres.bindRegistrationLedger(() => ({ people: 0, families: 0, source: 'Synthetic ledger', at: null }));
    s.commit(actor, rows);
    const c = s.centres.all().at(-1)!;
    expect(rows[0].result).toBe('Saved');
    expect(c.occupancy.people).toBe(0);
    expect(s.centres.create({ ...actor, tabs: {} }, { ...c, id: 'denied' }).ok).toBe(false);
    expect(s.centres.create({ ...actor, scope: ['Tawad'] }, { ...c, id: 'foreign' }).ok).toBe(false);
    expect(s.centres.create(actor, c).ok).toBe(false);
    expect(s.centres.all().length).toBe(before + 1);
  });
  it('invalidates old-site service and receiving overflow evidence on address-only update; retry/no-op/revert do not restore it', () => {
    const s = TestBed.inject(CentreIntakeStore),
      rows = s.rows(actor, [{ fields: fields(), line: 1 }]);
    s.commit(actor, rows);
    let target = s.centres.all().at(-1)!;
    const checks = structuredClone(target.services);
    checks[0] = {
      ...checks[0],
      status: 'Ready',
      checker: 'Synthetic checker',
      at: new Date(Date.now() - 60000).toISOString(),
      evidence: 'Old-site water evidence',
    };
    expect(s.centres.saveServices(actor, target.id, target.version, checks).ok).toBe(true);
    target = s.centres.byId(target.id)!;
    const origin = s.centres.byId('CENTRE-EX-A')!,
      proposal = {
        ...origin.overflow,
        target_id: target.id,
        arrivals: 1,
        transport: 'Synthetic transport',
        route: 'Synthetic route evidence',
        receiver: 'Synthetic receiver',
        family_access: 'Synthetic family plan',
        source: 'Synthetic proposal source',
      };
    expect(s.centres.saveOverflow(actor, origin.id, origin.version, proposal).ok).toBe(true);
    let source = s.centres.byId(origin.id)!;
    expect(s.centres.saveOverflow(actor, origin.id, source.version, { ...proposal, reviewed: true }).ok).toBe(true);
    source = s.centres.byId(origin.id)!;
    expect(s.centres.overflowCurrent(source)).toBe(true);
    const update = s.rows(actor, [
      {
        fields: { ...fields(), centre_id: target.id, expected_version: String(target.version), address: 'Synthetic changed site' },
        line: 1,
      },
    ]);
    update[0].confirmedUpdate = true;
    s.commit(actor, update);
    expect(update[0].result).toBe('Saved');
    const changed = s.centres.byId(target.id)!;
    expect(changed.address).toBe('Synthetic changed site');
    expect(changed.version).toBe(target.version + 1);
    expect(changed.facility_revision).toBe(target.facility_revision + 1);
    expect(changed.services[0].status).toBe('Not assessed');
    expect(changed.services[0].evidence).toBe('Old-site water evidence');
    expect(changed.occupancy).toEqual(target.occupancy);
    expect(s.centres.overflowCurrent(source)).toBe(false);
    s.commit(actor, update);
    expect(s.centres.byId(target.id)!.version).toBe(changed.version);
    const noop = s.rows(actor, [{ fields: { ...update[0].fields, expected_version: String(changed.version) }, line: 1 }]);
    noop[0].confirmedUpdate = true;
    s.commit(actor, noop);
    expect(s.centres.byId(target.id)!.version).toBe(changed.version);
    const revert = s.rows(actor, [{ fields: { ...fields(), centre_id: target.id, expected_version: String(changed.version) }, line: 1 }]);
    revert[0].confirmedUpdate = true;
    s.commit(actor, revert);
    expect(s.centres.byId(target.id)!.services[0].status).toBe('Not assessed');
    expect(s.centres.overflowCurrent(source)).toBe(false);
  });
  it('keeps supplied points unreviewed until explicit scoped evidence, and invalidates review on point changes', () => {
    const s = TestBed.inject(CentreIntakeStore),
      rows = s.rows(actor, [
        { fields: { ...fields(), latitude: '0', longitude: '0', location_source: 'Synthetic test coordinate, not a facility' }, line: 2 },
      ]);
    s.commit(actor, rows);
    const c = s.centres.all().at(-1)!;
    expect(s.locationCurrent(c)).toBe(false);
    expect(s.reviewLocation(actor, c.id, '')).toBe(false);
    expect(s.reviewLocation({ ...actor, scope: ['Tawad'] }, c.id, 'Synthetic test review')).toBe(false);
    expect(s.reviewLocation(actor, c.id, 'Synthetic exercise review only')).toBe(true);
    expect(s.locationCurrent(c)).toBe(true);
    expect(s.locationCurrent({ ...c, proposed_lat: 1 })).toBe(false);
  });
  it('parses quoted commas/newlines and rejects ambiguous or malformed input', () => {
    const csv = INTAKE_COLUMNS.join(',') + '\r\n,,"Synthetic, centre",Matanglad,"Line 1\nLine 2",Manager,,,Standby,,,\r\n';
    const rows = parseCentreCsv(csv);
    expect(rows[0].fields.name).toBe('Synthetic, centre');
    expect(rows[0].fields.address).toContain('\n');
    expect(() => parseCentreCsv('name,barangay\na,b')).toThrow();
    expect(() => parseCentreCsv(INTAKE_COLUMNS.join(',') + '\n"open')).toThrow();
  });
  it('allows address-only/unknown capacity and validates coordinate pairs, source and scope', () => {
    expect(intakeErrors(fields(), actor)).toEqual([]);
    expect(intakeErrors({ ...fields(), capacity: '0' }, actor)).toEqual([]);
    for (const changes of [
      { capacity: '-1' },
      { latitude: '12' },
      { latitude: '12', longitude: '124' },
      { latitude: '91', longitude: '124', location_source: 'supplied' },
      { barangay: 'Tawad' },
    ])
      expect(intakeErrors({ ...fields(), ...changes }, actor).length).toBeGreaterThan(0);
  });
  it('does not create during preview; explicit commit creates unknown occupancy and unassessed safety', () => {
    const s = TestBed.inject(CentreIntakeStore),
      before = s.centres.all().length,
      rows = s.rows(actor, [{ fields: fields(), line: 2 }]);
    expect(s.centres.all().length).toBe(before);
    s.commit(actor, rows);
    expect(rows[0].result).toBe('Saved');
    const c = s.centres.all().at(-1)!;
    expect(c.capacity).toBeNull();
    expect(c.occupancy.people).toBeNull();
    expect(c.inspection).toBe('Not assessed');
    expect(s.locations()[c.id].reviewed).toBe(false);
    s.commit(actor, rows);
    expect(s.centres.all().length).toBe(before + 1);
  });
  it('blocks file duplicates, name-only overwrites and foreign-scope references without exposing foreign matches', () => {
    const s = TestBed.inject(CentreIntakeStore),
      f = fields(),
      rows = s.rows(actor, [
        { fields: f, line: 2 },
        { fields: f, line: 3 },
      ]);
    expect(rows.every((r) => r.errors.length > 0)).toBe(true);
    s.commit(actor, rows);
    expect(rows.every((r) => r.result === 'Failed')).toBe(true);
    const known = s.rows(actor, [{ fields: { ...f, name: 'Exercise Centre A' }, line: 2 }]);
    s.commit(actor, known);
    expect(known[0].result).toBe('Failed');
    const hidden = s.rows(actor, [{ fields: { ...f, centre_id: 'CENTRE-EX-C', expected_version: '1' }, line: 2 }]);
    expect(hidden[0].matches).toEqual([]);
    expect(hidden[0].errors.join()).toContain('unavailable');
  });
  it('partial failure retry does not duplicate successes and skip is explicit', () => {
    const s = TestBed.inject(CentreIntakeStore),
      rows = s.rows(actor, [
        { fields: fields(), line: 2 },
        { fields: { ...fields(), name: 'Synthetic second' }, line: 3 },
        { fields: { ...fields(), name: 'Synthetic skipped' }, line: 4 },
      ]);
    rows[2].decision = 'Skip';
    const before = s.centres.all().length;
    s.commit(actor, rows, rows[0].key);
    expect(rows.map((r) => r.result)).toEqual(['Failed', 'Saved', 'Skipped']);
    s.commit(actor, rows);
    expect(rows.map((r) => r.result)).toEqual(['Saved', 'Saved', 'Skipped']);
    expect(s.centres.all().length).toBe(before + 2);
  });
  it('requires explicit stable-version update and refuses stale or missing Publish permission', () => {
    const s = TestBed.inject(CentreIntakeStore),
      c = s.centres.byId('CENTRE-EX-A')!,
      rows = s.rows(actor, [{ fields: { ...fields(), centre_id: c.id, expected_version: String(c.version) }, line: 2 }]);
    s.commit(actor, rows);
    expect(rows[0].result).toBe('Failed');
    rows[0].confirmedUpdate = true;
    s.commit(actor, rows);
    expect(rows[0].result).toBe('Saved');
    expect(s.centres.byId(c.id)!.name).toBe(fields().name);
    const stale = s.rows(actor, [{ fields: { ...fields(), centre_id: c.id, expected_version: '1' }, line: 2 }]);
    stale[0].confirmedUpdate = true;
    s.commit(actor, stale);
    expect(stale[0].result).toBe('Failed');
    expect(() => s.commit({ ...actor, tabs: {} }, [])).toThrow();
  });
});
