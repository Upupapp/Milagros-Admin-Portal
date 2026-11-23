import {
  emptyReadinessForm,
  openingTally,
  peopleValue,
  previewReadinessBasis,
  readinessBlockers,
  readinessErrors,
} from './centre-readiness-preview';

describe('sourced opening reconciliation', () => {
  it('keeps absent limits and remaining occupancy unknown, distinct from explicit zero', () => {
    const b = previewReadinessBasis(),
      f = emptyReadinessForm(b);
    expect(b.versions.counter).toBeNull();
    expect(peopleValue('')).toBeNull();
    expect(peopleValue('0')).toBe(0);
    expect(readinessBlockers(f, b)).toContain('Remaining present people is unknown; blank does not mean zero.');
    for (const value of ['-1', '1.2', '01', ' 0', '1e2', '9007199254740992']) expect(peopleValue(value)).toBeUndefined();
  });
  it('counts all canonical people and distinct families while keeping reservations separate', () => {
    const b = previewReadinessBasis();
    expect(openingTally(b)).toEqual({ present: 3, families: 2, reserved: 1, reserved_families: 1 });
    expect(openingTally(b, b.rooms[0].id)).toEqual({ present: 2, families: 1, reserved: 0, reserved_families: 0 });
    b.reservations[0].member_id = b.present[0].member_id;
    expect(readinessBlockers(emptyReadinessForm(b), b).some((s) => s.includes('overlap'))).toBe(true);
  });
  it('requires source and a start, without inventing a mandatory expiry', () => {
    const f = emptyReadinessForm(previewReadinessBasis());
    Object.assign(f, {
      source: 'Generated source',
      source_revision: 'r1',
      evidence_ref: 'Generated reference',
      opening_source: 'Generated reconciliation',
      evidence_revision: 'e1',
      effective: '2026-10-17T12:00',
    });
    expect(readinessErrors(f)).toEqual([]);
    f.expires = '2026-10-16T12:00';
    expect(readinessErrors(f).length).toBe(1);
  });
  it('prevents overcapacity and unreconciled external occupancy from being applicable', () => {
    const b = previewReadinessBasis(),
      f = emptyReadinessForm(b);
    Object.assign(f, {
      centre_limit: '3',
      remaining_present: '2',
      remaining_reserved: '0',
      ready: 'yes',
      basis_reviewed: true,
      non_overlap: true,
    });
    f.rooms = f.rooms.map((r) => ({ ...r, limit: '1', ready: 'yes', accessible: 'no', medical: 'no', assisted: 'no' }));
    const blockers = readinessBlockers(f, b);
    expect(blockers.some((s) => s.includes('are more than the centre limit'))).toBe(true);
    expect(blockers.some((s) => s.includes('are more than the room limit'))).toBe(true);
    expect(blockers.some((s) => s.includes('must be identified and matched'))).toBe(true);
  });
});
