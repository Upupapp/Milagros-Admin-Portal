import { projectAssessment } from './relief-operation-projections';
import type { OperationContext } from './relief-operations-types';

/** The read of What to give with one program, its operations given (made-up values; only what the projection reads). */
function read(operations: { id: string; closes_at: string; service?: number; window?: number }[], now = { service: 2, window: 1 }) {
  const reasons = { allowed: true, reasons: [] },
    publication = (service: number, window: number) => ({
      id: 'rule',
      revision: 1,
      material: { eligibility: { service_version: service, window_version: window }, items: [] },
    }),
    choices = operations.map((o, at) => ({
      publication: publication(o.service ?? now.service, o.window ?? now.window),
      cycle: { id: o.id, label: 'Sample ' + o.id, opens_at: '2026-12-01T00:00:00+08:00', closes_at: o.closes_at },
      items: [],
      latest: at === 0,
      family_last_pack: null,
    }));
  return {
    intake: { id: 'i1', version: 1, stage: 'under_review', need: 'Sample need', family_label: 'Sample family' },
    applicable_assignment: null,
    programs: [
      {
        ...choices[0],
        program: { key: 'floods', label: 'Sample floods' },
        eligibility: { service_version: now.service, window_version: now.window },
        operations: choices,
      },
    ],
    mapping: null,
    identity: { status: 'current', source_label: 'Sample record', checked_at: '2026-12-26T01:00:00.000Z', reasons: [] },
    coverage: { status: 'current', complete_family_and_centre: true, generation: 'g', checked_at: null, reasons: [], entries: [] },
    evaluation: null,
    capabilities: { map: reasons, evaluate: reasons },
    server_time: '2026-12-26T01:00:00.000Z',
  } as unknown as OperationContext;
}
const operations = (c: OperationContext) => projectAssessment(c, 'Sample reviewer').programs[0].operations!;

describe('What to give: which operations can really be chosen (26 Dec 2026)', () => {
  it('marks an operation past its closing day, which the server lists until someone closes it', () => {
    const [ended, open] = operations(
      read([
        { id: 'november', closes_at: '2026-12-25T23:59:59+08:00' },
        { id: 'december', closes_at: '2026-12-31T23:59:59+08:00' },
      ]),
    );
    expect(ended.ended_on).toBe('2026-12-25T23:59:59+08:00');
    expect([open.ended_on, ended.shut]).toEqual([undefined, undefined]);
    // Ended, it takes a request only to be declined, so a changed program doesn't matter there; an older server refuses it.
    const left = read([{ id: 'november', closes_at: '2026-12-25T23:59:59+08:00', service: 1 }]);
    expect(operations(left)[0].renew).toBeUndefined();
    delete left.programs[0].eligibility;
    expect(operations(left)[0].shut).toBe(true);
  });

  it('marks an allowance published before its program’s details or dates changed: the server takes no choice from it', () => {
    const open = '2026-12-31T23:59:59+08:00',
      [now, details, dates] = operations(
        read([
          { id: 'now', closes_at: open },
          { id: 'details', closes_at: open, service: 1 },
          { id: 'dates', closes_at: open, window: 0 },
        ]),
      );
    expect(now.renew).toBeUndefined();
    expect([details.renew, dates.renew]).toEqual([true, true]);
    // A server from before 26 Dec doesn't send the program as it is now: nothing is said about it.
    const older = read([{ id: 'details', closes_at: open, service: 1 }]);
    delete older.programs[0].eligibility;
    expect(operations(older)[0].renew).toBeUndefined();
  });
});
