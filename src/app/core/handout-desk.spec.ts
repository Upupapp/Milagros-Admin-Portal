import { countHandout, deskWarehouse, handoutsToday, keepProof, keepWarehouse, keptProof } from './handout-desk';

describe('FI-13: the hand-out desk’s count for the day and its proof', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  // 24 Dec 2026, 10:00 AM and 11:50 PM in Manila; then 25 Dec, 12:10 AM.
  const morning = Date.parse('2026-12-24T02:00:00Z'),
    late = Date.parse('2026-12-24T15:50:00Z'),
    nextDay = Date.parse('2026-12-24T16:10:00Z');

  it('counts each family once a day, per staff account, and starts again on a new Manila day', () => {
    expect(handoutsToday('staff-a', morning)).toBe(0);
    expect(countHandout('staff-a', 'intake-1', morning)).toBe(1);
    expect(countHandout('staff-a', 'intake-2', late)).toBe(2);
    expect(countHandout('staff-a', 'intake-2', late)).toBe(2);
    expect(handoutsToday('staff-b', late)).toBe(0);
    expect(handoutsToday('staff-a', nextDay)).toBe(0);
    expect(countHandout('staff-a', 'intake-3', nextDay)).toBe(1);
  });

  it('counts nothing without a staff account or a request', () => {
    expect(countHandout('', 'intake-1', morning)).toBe(0);
    expect(countHandout('staff-a', '', morning)).toBe(0);
    expect(handoutsToday('staff-a', morning)).toBe(0);
  });

  it('keeps the proof for this session per staff account, and forgets an empty one', () => {
    expect(keptProof('staff-a')).toBe('');
    keepProof('staff-a', 'Logbook page 12');
    expect(keptProof('staff-a')).toBe('Logbook page 12');
    expect(keptProof('staff-b')).toBe('');
    expect(localStorage.length).toBe(0);
    keepProof('staff-a', '  ');
    expect(keptProof('staff-a')).toBe('');
  });

  it('28 Dec 2026: starts from the warehouse this person last used here, and from the plan’s for another barangay', () => {
    expect(deskWarehouse('staff-a', null)).toBe('');
    expect(deskWarehouse('staff-a', 'plan-1')).toBe('plan-1');
    keepWarehouse('staff-a', 'store-1', null);
    expect(deskWarehouse('staff-a', null)).toBe('store-1');
    expect(deskWarehouse('staff-b', null)).toBe('');
    // A plan names its own warehouse, until this person hands out from another one instead of it.
    expect(deskWarehouse('staff-a', 'plan-1')).toBe('plan-1');
    keepWarehouse('staff-a', 'store-2', 'plan-1');
    expect(deskWarehouse('staff-a', 'plan-1')).toBe('store-2');
    expect(deskWarehouse('staff-a', 'plan-2')).toBe('plan-2');
    expect(deskWarehouse('staff-a', undefined)).toBe('store-2');
    keepWarehouse('staff-a', '', null);
    keepWarehouse('', 'store-3', null);
    expect(deskWarehouse('staff-a', null)).toBe('store-2');
  });
});
