import { addDays, addWorkingDays, finalReports, finalSitrep } from './final-reports';

// DR-74 (Sakuna data review, 24 Dec 2026): completing a disaster lists the final reports and their due dates.
describe('DR-74: the final reports of a completed disaster', () => {
  it('counts working days Monday to Friday, and calendar days', () => {
    // Thursday 24 Dec 2026: 14 working days later skips four weekends' days.
    expect(addWorkingDays('2026-12-24', 1)).toBe('2026-12-25');
    expect(addWorkingDays('2026-12-25', 1)).toBe('2026-12-28');
    expect(addWorkingDays('2026-12-24', 14)).toBe('2027-01-13');
    expect(addDays('2026-12-24', 14)).toBe('2027-01-07');
  });

  it('lists the final SitRep now, the DROMIC terminal report in 14 working days and the OCD report in 2 weeks', () => {
    const f = finalReports('2026-09-30');
    expect(f.map((x) => [x.key, x.title, x.to, x.due])).toEqual([
      ['sitrep', 'Final SitRep', 'NDRRMC, through the provincial DRRM office', null],
      ['dromic', 'DROMIC terminal report', 'DSWD', '2026-10-20'],
      ['ocd', 'Final report with lessons learned', 'OCD', '2026-10-14'],
    ]);
  });

  it('matrix S S7.21: a SitRep made on or after the day it was completed is the final SitRep, and the list stops asking for it', () => {
    const reports = [
      { number: 3, created_at: '2026-09-30T08:00:00Z', kind: 'sitrep' },
      { number: 2, created_at: '2026-09-29T15:59:00Z', kind: 'sitrep' },
      { number: 1, created_at: '2026-10-01T02:00:00Z', kind: 'report' },
    ];
    expect(finalSitrep('2026-09-30', reports)).toBe('SitRep 3');
    expect(finalReports('2026-09-30', reports)[0].made).toBe('SitRep 3');
    // 29 Sep 15:59 UTC is 29 Sep 11:59 PM in Manila: before the day it was completed. A report is not a SitRep.
    expect(finalSitrep('2026-09-30', reports.slice(1))).toBe('');
    expect(finalReports('2026-09-30', reports.slice(1))[0].made).toBeUndefined();
    expect(finalReports('2026-09-30')[0].made).toBeUndefined();
  });
});
