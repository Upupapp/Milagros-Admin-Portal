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

  it('prints on A4 with the reason, the figures and the barangay rows, by role', () => {
    const sheet = closeReportSheet(base, 'MSWDO Staff 2');
    expect(sheet.title).toBe('Closing report: Sample typhoon relief');
    expect(sheet.lines).toContain('Why it closed: The hand-out is done.');
    expect(sheet.lines).toContain('Families handed out to: 12 families');
    expect(sheet.by).toBe('MSWDO Staff 2');
    expect(sheet.sections![0]!.rows[0]).toEqual(['Tawad', 'Family food pack', '8 packs', '8 families']);
  });
});
