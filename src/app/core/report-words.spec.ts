import { describe, expect, it } from 'vitest';
import { ExecutiveMetric } from './executive-api';
import { reportFigures, reportGaps, reportNote, reportNotes, sourceNotes } from './report-words';
const metric = (over: Partial<ExecutiveMetric>): ExecutiveMetric => ({
  domain: 'damage',
  metric: 'families',
  label: 'Reported affected families',
  kind: 'Snapshot',
  unit: 'families',
  validation: 'Validated',
  value: '73',
  known: 2,
  unknown: 0,
  coverage: ['a', 'b'],
  qualification:
    'Current atomic S08 validation and source/byte eligibility verified at generation; reported totals may overlap; no combined economic-loss or deduplicated population claim',
  ...over,
});
const gap = (domain: string) =>
  metric({
    domain,
    metric: domain + '_source',
    label: domain + ' source unavailable',
    unit: 'unavailable',
    validation: 'Unknown',
    value: null,
    unknown: 5,
    qualification: 'Ungated operational source/historical contract unavailable; no S03–S07 implementation triggered',
  });
describe('a saved report in plain words (owner, 16 Dec 2026)', () => {
  it('says once which parts of the system gave no data, and never shows the server note', () => {
    const r = {
      metrics: [gap('situation'), gap('vulnerability'), gap('relief'), metric({})],
      dependencies: [{ domain: 'situation', reason: gap('situation').qualification }],
    };
    expect(reportGaps(r)).toBe('No data yet for this disaster from situation, vulnerability and preparedness and relief.');
    expect(reportFigures(r.metrics)).toHaveLength(1);
    expect(reportNotes(r)).toEqual(['From validated assessments. Families reported by more than one source may be counted twice.']);
  });
  it('puts each figure on one row: validated, not validated yet, and who gave none', () => {
    const rows = reportFigures([
      metric({}),
      metric({ validation: 'Preliminary', value: '25' }),
      metric({ validation: 'Unknown', value: null, unknown: 1 }),
      metric({ metric: 'housing', label: 'Housing estimate', unit: 'PHP', value: '150000.00' }),
    ]);
    expect(rows.map(({ label, validated, preliminary, missing }) => [label, validated, preliminary, missing])).toEqual([
      ['Reported affected families', '73', '25', '1 barangay'],
      ['Housing estimate', '₱150,000.00', '–', '–'],
    ]);
  });
  it('never turns a missing value into zero', () => {
    expect(reportFigures([metric({ value: null })])[0].validated).toBe('No data');
    expect(reportGaps({ metrics: [metric({})], dependencies: [] })).toBe('');
  });
  it('shows an unlisted note as a sentence, without underscores', () => {
    expect(reportNote('evidence_unavailable')).toBe('Evidence unavailable');
  });
});

describe('Test matrix F4.10 (24 Dec 2026): All figures in staff words', () => {
  it('names the evacuation and vulnerability figures plainly, and gives an unknown key a readable name', () => {
    const rows = reportFigures([
      metric({ domain: 'evacuation', metric: 'approved_capacity_people', label: 'Approved capacity people', unit: 'people' }),
      metric({ domain: 'evacuation', metric: 'capacity_residual_people', label: 'capacity_residual_people', unit: 'people' }),
      metric({
        domain: 'evacuation',
        metric: 'comparable_current_approved_centres',
        label: 'Comparable current approved centres',
        unit: 'centres',
      }),
      metric({ domain: 'vulnerability', metric: 'assisted_none_families', label: 'Assisted none families', unit: 'families' }),
      metric({
        domain: 'vulnerability',
        metric: 'current_pickup_checked_families',
        label: 'Current pickup checked families',
        unit: 'families',
      }),
      metric({ domain: 'evacuation', metric: 'standby_centres', label: 'Standby centres', unit: 'centres' }),
    ]);
    expect(rows.map((r) => r.label)).toEqual([
      'Places in approved centers',
      'Places left in approved centers',
      'Approved centers counted',
      'Families not helped yet',
      'Families whose pick-up point was checked',
      'Standby (centers)',
    ]);
  });

  it('matrix S S2.84, S7-DATA-2 (25 Dec 2026): the check-ins in the period and the needs are said in plain words', () => {
    const rows = reportFigures([
      metric({ domain: 'evacuation', metric: 'people_checked_in_in_period', label: 'people checked in in period', unit: 'persons' }),
      metric({ domain: 'evacuation', metric: 'families_checked_in_in_period', label: 'families checked in in period', unit: 'families' }),
    ]);
    expect(rows.map((r) => r.label)).toEqual(['People checked in during this time', 'Families checked in during this time']);
    expect(
      reportNote(
        'Flow counts, historical canonical population deduplication and combined economic loss are unavailable; needs add up only for the same need in the same unit; no invented aggregate',
      ),
    ).toBe(
      'Totals add up what each barangay reported. People are not matched between reports, and losses are not added together. A need adds up only with the same need in the same unit.',
    );
    expect(
      reportNote('Needs stated on the damage assessments; the same need in the same unit is added up; not checked against relief given'),
    ).toBe('The needs written on the damage reports. The same need in the same unit is added up. Not checked against relief given.');
  });
});

describe('25 Dec 2026: what a source could not count, in sentences', () => {
  it('has a sentence for every code the servers send, and one for a code it does not know', () => {
    const general = 'Some records could not be read or counted when this report was made.';
    for (const code of [
      'RESOURCE_CENTRE_HANDOFF_READINESS_UNAVAILABLE',
      'PREPAREDNESS_ASSESSMENT_MISSING',
      'SUPPORT_ASSESSMENT_MISSING_OR_INCONSISTENT',
      'STOCK_OPENING_UNKNOWN',
      'OPENING_UNKNOWN',
      'EXPIRY_UNKNOWN',
      'EXPIRED',
      'UNIT_CHANGED',
      'REFERENCE_INACTIVE',
      'CENTRE_SOURCE_NOT_COMPARABLE',
      'OVERVIEW_CAPACITY_INCONSISTENT',
      'OVERVIEW_COUNT_OUT_OF_RANGE',
      'CHECK_INS_TOO_MANY_TO_COUNT',
      'CURRENT_REPORT_SOURCE_LIMIT',
    ]) {
      expect(reportNote(code)).toMatch(/^[A-Z][a-z ].*\.$/);
      expect(reportNote(code)).not.toBe(general);
    }
    expect(reportNote('SOMETHING_NEW')).toBe(general);
  });
  it('says each reason once, uses the center’s own words for its readiness, and says only that access is missing', () => {
    expect(
      sourceNotes({ source: 'relief_inventory', status: 'partial', reasons: ['OPENING_UNKNOWN', 'STOCK_OPENING_UNKNOWN', 'EXPIRED'] }),
    ).toEqual([
      'A batch has no starting count, so it is not in these totals.',
      'A batch has expired. Don’t give it out. It is still counted in these totals.',
    ]);
    expect(sourceNotes({ source: 'centre_readiness', status: 'partial', reasons: ['EVIDENCE_WITHDRAWN'] })).toEqual([
      'The evidence was withdrawn. Tick current evidence before sending again.',
    ]);
    expect(sourceNotes({ source: 'command', status: 'denied', reasons: ['COMMAND_OFFICE_UNASSIGNED'] })).toEqual([
      'Some records are left out: whoever made this report has no access to them.',
    ]);
  });
  it('leaves a source’s reasons to its own row, so the notes don’t repeat them', () => {
    const dependencies = [{ domain: 'preparedness', reason: 'PREPAREDNESS_ASSESSMENT_MISSING' }];
    expect(reportNotes({ metrics: [], dependencies, current_sources: [] })).toEqual([]);
    expect(reportNotes({ metrics: [], dependencies })).toEqual(['Some barangays have no preparedness record yet.']);
  });
});
