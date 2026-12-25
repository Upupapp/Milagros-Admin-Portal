import { ApiError } from './api-client';
import type { ExecutiveApi, ExecutiveKind } from './executive-api';
import { addDays, addWorkingDays, addedAfterDue, finalReports, finalSitrep, savedReports } from './final-reports';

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

  it('matrix S S7.21: a SitRep made after the disaster was marked completed is the final SitRep, and the list stops asking for it', () => {
    // Completed at 30 Sep 2:00 PM in Manila (06:00 UTC), its last change.
    const completed = '2026-09-30T06:00:00Z';
    const reports = [
      { number: 4, created_at: '2026-09-30T08:00:00Z', kind: 'sitrep' },
      { number: 3, created_at: '2026-09-30T01:00:00Z', kind: 'sitrep' },
      { number: 2, created_at: '2026-09-29T15:59:00Z', kind: 'sitrep' },
      { number: 1, created_at: '2026-10-01T02:00:00Z', kind: 'report' },
    ];
    expect(finalSitrep('2026-09-30', reports, completed)).toEqual({ made: 'SitRep 4' });
    expect(finalReports('2026-09-30', reports, completed)[0]).toMatchObject({
      made: 'SitRep 4',
      basis: 'Saves the disaster’s figures at the close.',
    });
    // Review (25 Dec 2026): SitRep 3 was the scheduled one that morning (9:00 AM in Manila), before it was completed: not the
    // final one, so the list doesn't say it was made.
    expect(finalSitrep('2026-09-30', reports.slice(1), completed)).toEqual({});
    expect(finalReports('2026-09-30', reports.slice(1), completed)[0].made).toBeUndefined();
    // 29 Sep 15:59 UTC is 29 Sep 11:59 PM in Manila: before the day it ended. A report is not a SitRep.
    expect(finalSitrep('2026-09-30', reports.slice(2), completed)).toEqual({});
    expect(finalReports('2026-09-30')[0].made).toBeUndefined();
  });

  it('review (25 Dec 2026): when the disaster changed again after it was completed, a SitRep from the day it ended is to check, not made', () => {
    // Its type was corrected on 2 Oct, so its last change is later than the SitRep made on the day it ended.
    const reports = [{ number: 3, created_at: '2026-09-30T08:00:00Z', kind: 'sitrep' }];
    expect(finalSitrep('2026-09-30', reports, '2026-10-02T03:00:00Z')).toEqual({ check: 'SitRep 3' });
    const [sitrep] = finalReports('2026-09-30', reports, '2026-10-02T03:00:00Z');
    expect(sitrep.made).toBeUndefined();
    expect(sitrep.check).toBe('SitRep 3');
    expect(sitrep.basis).toBe(
      'Saves the disaster’s figures at the close. SitRep 3 may have been made before it was marked completed. If so, make the final SitRep now.',
    );
    // Without the moment of its last change, only the day is known: never "made".
    expect(finalSitrep('2026-09-30', reports)).toEqual({ check: 'SitRep 3' });
  });

  it('goes by the moment it was completed when the server keeps it, whatever was corrected since (25 Dec 2026)', () => {
    const reports = [
      { number: 4, created_at: '2026-09-30T06:00:00Z', kind: 'sitrep' },
      { number: 3, created_at: '2026-09-30T01:00:00Z', kind: 'sitrep' },
    ];
    const corrected = '2026-10-02T03:00:00Z',
      completed = '2026-09-30T05:00:00Z';
    // The type was corrected on 2 Oct: SitRep 4 is still the final one, and there is nothing to check.
    expect(finalSitrep('2026-09-30', reports, corrected, completed)).toEqual({ made: 'SitRep 4' });
    expect(finalReports('2026-09-30', reports, corrected, completed)[0]).toMatchObject({ made: 'SitRep 4' });
    expect(finalSitrep('2026-09-30', reports.slice(1), corrected, completed)).toEqual({});
    expect(finalSitrep('2026-09-30', [{ number: 5, created_at: completed, kind: 'sitrep' }], corrected, completed)).toEqual({
      made: 'SitRep 5',
    });
    // Not known (completed before the server kept it): the rule above stays.
    expect(finalSitrep('2026-09-30', reports, corrected, null)).toEqual({ check: 'SitRep 4' });
  });

  describe('E6 (25 Dec 2026): the DSWD and OCD reports already made in Reports', () => {
    const at = (id: string, kind: ExecutiveKind, created_at: string) => ({ id, kind, created_at });
    // It ended on 30 Sep and was marked completed on 2 Oct at 1:00 PM in Manila.
    const finals = (...saved: ReturnType<typeof at>[]) => finalReports('2026-09-30', [], '', '2026-10-02T05:00:00Z', saved);

    it('are made once one was saved after the disaster was completed; one from between is to check', () => {
      const [, dromic, ocd] = finals(
        at('during', 'evacuation', '2026-09-29T02:00:00Z'),
        at('final', 'evacuation', '2026-10-02T17:00:00Z'),
        at('between', 'afteraction', '2026-10-01T02:00:00Z'),
        at('other', 'damage', '2026-10-03T02:00:00Z'),
      );
      expect(dromic).toMatchObject({ made: '3 Oct 2026', id: 'final', due: '2026-10-20' });
      expect(ocd).toMatchObject({ check: 'the one of 1 Oct 2026', id: 'between' });
      expect(ocd.made).toBeUndefined();
      expect(ocd.basis).toContain('Open the one of 1 Oct 2026 and check that it is the final one. If not, make a new one.');
    });
    it('are still asked for when the only ones are from before the end', () => {
      const [, dromic, ocd] = finals(at('that-day', 'evacuation', '2026-09-30T02:00:00Z'));
      expect([dromic.made, dromic.check, dromic.id, ocd.made]).toEqual([undefined, undefined, undefined, undefined]);
    });
    it('are not asked for when the disaster was added here after they were due', () => {
      expect(addedAfterDue('2024-08-14', '2026-12-24T02:00:00Z')).toBe(true);
      expect(addedAfterDue('2026-12-20', '2026-12-24T02:00:00Z')).toBe(false);
    });
    it('reads every page of the list, and says when it could not read them all', async () => {
      const page = (id: string, next_cursor: string | null) => ({
        items: [{ id, created_at: '2026-10-03T02:00:00Z', manifest: { kind: 'evacuation' } }],
        next_cursor,
      });
      const list = vi.fn();
      const offices = [{ id: 'o1', name: 'Sample office' }];
      const api = (has = offices) =>
        ({ context: async () => ({ offices: has, barangays: [{ id: 'b1', name: 'Bangad' }] }), list }) as unknown as Pick<
          ExecutiveApi,
          'context' | 'list'
        >;
      const ids = async () => {
        const { state, reports } = await savedReports(api(), 'd1');
        return [state, reports.map((r) => r.id)];
      };
      list.mockResolvedValueOnce(page('a', 'next')).mockResolvedValueOnce(page('b', null));
      expect(await ids()).toEqual(['read', ['a', 'b']]);
      expect(list.mock.calls).toEqual([
        [{ event_id: 'd1', office_ids: ['o1'], barangay_ids: ['b1'] }, undefined],
        [{ event_id: 'd1', office_ids: ['o1'], barangay_ids: ['b1'] }, 'next'],
      ]);
      list.mockResolvedValueOnce(page('a', 'next')).mockRejectedValueOnce(new ApiError(403, 'SOURCE_OFFICE_OUT_OF_SCOPE', 'x'));
      expect(await ids()).toEqual(['part', ['a']]);
      list.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
      expect(await ids()).toEqual(['failed', []]);
      list.mockClear();
      expect(await savedReports(api([]), 'd1')).toEqual({ state: 'none', reports: [] });
      expect(list).not.toHaveBeenCalled();
    });
  });
});
