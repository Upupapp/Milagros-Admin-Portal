import { operationDates } from './relief-operations';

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
