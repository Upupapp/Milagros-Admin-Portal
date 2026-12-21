import type { CurrentRoundRow } from '../../core/relief-current-round';
import { closeCarriesOn, operationDates, operationStatus } from './relief-operations';

const old = '00000000-0000-4000-8000-0000000000c1',
  next = '00000000-0000-4000-8000-0000000000c2';
const row = (key: string, cycleId = next, open = true): CurrentRoundRow => ({
  program: { key, label: key },
  cycleId,
  label: cycleId === next ? 'Typhoon Kristine relief, Dec 2026' : 'Regular relief, Dec 2026–Mar 2027',
  opens_at: '2026-12-01T00:00:00Z',
  closes_at: '2027-03-01T00:00:00Z',
  office_id: 'office',
  open,
  canMove: true,
});

describe('Close operation: where its requests carry on (19 Dec 2026)', () => {
  it('names the other open operation when every program moved there, and says nothing when one would be left out', () => {
    const none = { cycle_id: old, programs: [] };
    expect(closeCarriesOn(none, [row('tulong_food'), row('tulong_medical')])).toBe('Typhoon Kristine relief, Dec 2026');
    expect(closeCarriesOn({ cycle_id: old, programs: [{ key: 'tulong_food', label: 'Food' }] }, [row('tulong_food', old)])).toBe('');
    expect(closeCarriesOn(none, [row('tulong_food'), row('tulong_medical', next, false)])).toBe('');
    expect(closeCarriesOn(none, [])).toBe('');
    expect(closeCarriesOn(none, null)).toBe('');
  });
});

describe('relief plan 4.1 and 5.10: the Operations list', () => {
  it('says the dates plainly: an open-ended operation runs until closed, a closed one to the day it closed', () => {
    const opens = '2026-12-01T00:00:00+08:00';
    expect(operationDates({ opens_at: opens, closes_at: '2027-03-01T00:00:00+08:00', closed_at: null, active: true })).toBe(
      '1 Dec 2026 to 1 Mar 2027',
    );
    expect(operationDates({ opens_at: opens, closes_at: '2027-12-01T00:00:00+08:00', closed_at: null, active: true })).toBe(
      '1 Dec 2026, until closed',
    );
    expect(
      operationDates({ opens_at: opens, closes_at: '2027-12-01T00:00:00+08:00', closed_at: '2026-12-18T05:00:00Z', active: false }),
    ).toBe('1 Dec 2026 to 18 Dec 2026');
  });
});

describe('relief stage C: a draft operation reads Draft (21 Dec 2026)', () => {
  it('words each status the server sends, and an older server by active and closed', () => {
    expect(operationStatus({ active: true, closed_at: null, status: 'draft' })).toEqual({ label: 'Draft', tone: 'tone-gold' });
    expect(operationStatus({ active: true, closed_at: null, status: 'scheduled' }).label).toBe('Scheduled');
    expect(operationStatus({ active: true, closed_at: null, status: 'open' }).label).toBe('Open');
    expect(operationStatus({ active: true, closed_at: '2026-12-20T00:00:00Z', status: 'closed' }).label).toBe('Closed');
    expect(operationStatus({ active: true, closed_at: null }).label).toBe('Open');
  });
});
