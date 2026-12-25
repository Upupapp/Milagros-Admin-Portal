import { closeReport, closeReportSheet } from './relief-close-report';

// DR-48 (Sakuna data review, 24 Dec 2026): closing a relief operation gives its report. Sample data only.
describe('DR-48: the closing report of a relief operation', () => {
  const base = {
    name: 'Sample typhoon relief',
    code: 'RO-2026-0001',
    dates: '18 Dec 2026 to 22 Dec 2026',
    reason: 'The hand-out is done.',
    families: { n: 12, more: false },
    open: { approved: 2, under_review: 1, waiting: 3 },
    sites: [
      { barangay: 'Tawad', item: 'Family food pack', unit_code: 'pack', families: 8, quantity: '8' },
      { barangay: 'Bara', item: 'Family food pack', unit_code: 'pack', families: 4, quantity: '5' },
      { barangay: 'Bara', item: 'Hygiene kit', unit_code: 'kit', families: 0, quantity: '0' },
    ],
  };

  it('counts the families, what was given by item, and what was still open when it closed', () => {
    const r = closeReport(base);
    expect(r.families).toBe('12 families');
    expect(r.given).toBe('13 packs of Family food pack');
    expect(r.approved).toBe('2 families');
    expect(r.pending).toBe('4 families');
    expect(r.rows).toEqual([
      { barangay: 'Tawad', item: 'Family food pack', given: '8 packs', families: '8 families' },
      { barangay: 'Bara', item: 'Family food pack', given: '5 packs', families: '4 families' },
      { barangay: 'Bara', item: 'Hygiene kit', given: 'None', families: '0 families' },
    ]);
  });

  it('says what it could not count instead of showing a zero', () => {
    const r = closeReport({ ...base, families: null, open: null, sites: [] });
    expect(r).toMatchObject({ families: 'Not counted', approved: 'Not counted', pending: 'Not counted', given: 'Not by item: no plan' });
    expect(closeReport({ ...base, families: { n: 200, more: true } }).families).toBe('200 families or more');
  });

  it('26 Dec 2026: a plan that isn’t read yet is never “nothing” or “no plan”', () => {
    expect(closeReport({ ...base, sites: [], unread: 'reading' }).given).toBe('Reading…');
    expect(closeReport({ ...base, sites: [], unread: 'failed' }).given).toBe('Could not be read');
    expect(closeReport({ ...base, sites: [] }).given).toBe('Not by item: no plan');
    expect(closeReportSheet({ ...base, sites: [], unread: 'failed' }, 'MSWDO staff').sections![0]!.empty).toBe(
      'The plan by barangay could not be read when this was printed.',
    );
  });

  it('prints on A4 with the reason, the figures and the barangay rows, by role', () => {
    const sheet = closeReportSheet(base, 'MSWDO Staff 2');
    expect(sheet.title).toBe('Closing report: Sample typhoon relief');
    expect(sheet.lines).toContain('Why it closed: The hand-out is done.');
    expect(sheet.lines).toContain('Families handed out to: 12 families');
    // 25 Dec 2026: counted when it is printed, so it doesn't pass for the count on the day it closed.
    expect(sheet.lines).toContain('Approved, not collected when this was printed: 2 families');
    expect(sheet.lines).toContain('Under review or waiting when this was printed: 4 families');
    expect(sheet.by).toBe('MSWDO Staff 2');
    expect(sheet.sections![0]!.rows[0]).toEqual(['Tawad', 'Family food pack', '8 packs', '8 families']);
  });

  it('P3-7 (26 Dec 2026): figures that could not be read again never pass for the ones of the print', () => {
    const { lines } = closeReportSheet({ ...base, olderFrom: '26 Dec, 3:42 PM' }, 'MSWDO Staff 2');
    expect(lines).toContain('Not all figures could be read again when this was printed. The oldest are from 26 Dec, 3:42 PM.');
    expect(lines).toContain('Approved, not collected on 26 Dec, 3:42 PM: 2 families');
    expect(lines).toContain('Under review or waiting on 26 Dec, 3:42 PM: 4 families');
    expect(closeReportSheet(base, 'MSWDO Staff 2').lines!.join(' ')).not.toContain('could be read again');
  });

  it('D2 (25 Dec 2026): says whose families it counts when the person who prints it can’t open every request', () => {
    const line = 'Only families in the relief programs and barangays open to the person who printed this page are counted';
    expect(closeReportSheet({ ...base, families: { n: 0, more: false }, ownOnly: true }, 'MSWDO Staff 2').lines).toContain(line);
    expect(closeReportSheet({ ...base, ownOnly: false }, 'Super Admin').lines).not.toContain(line);
    // Nothing was counted, so there is nothing to explain.
    expect(closeReportSheet({ ...base, families: null, ownOnly: true }, 'MSWDO Staff 2').lines).not.toContain(line);
  });
});
