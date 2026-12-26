import { describe, expect, it } from 'vitest';
import { exportFileName, fileSlug, nameFor, oneBarangay, templateFileName } from './file-names';

describe('Standards batch 4: export file names', () => {
  it('reads milagros-<what>[-<barangay>]-<Manila day>.<ext>, lowercase with hyphens', () => {
    // 7 Dec 2026, 1:30 a.m. in Manila is still 6 Dec in UTC: the Manila day names the file.
    const date = '2026-12-06T17:30:00Z';
    expect(exportFileName('Resident registry', 'csv', { date })).toBe('milagros-resident-registry-2026-12-07.csv');
    expect(exportFileName('dokyu/queue', 'csv', { date, barangay: 'Poblacion East' })).toBe(
      'milagros-dokyu-queue-poblacion-east-2026-12-07.csv',
    );
    expect(exportFileName('sakuna-overview', 'pdf', { date, barangay: null })).toBe('milagros-sakuna-overview-2026-12-07.pdf');
  });
  it('slugs accents, brackets and spaces, and gives templates no date', () => {
    expect(fileSlug('  Sample Typhoon Niño (2026) ')).toBe('sample-typhoon-nino-2026');
    expect(fileSlug('Moises R. Espinosa')).toBe('moises-r-espinosa');
    expect(templateFileName('centers', 'csv')).toBe('milagros-centers-template.csv');
    expect(templateFileName('tulong_history', 'xlsx')).toBe('milagros-tulong-history-template.xlsx');
  });
  it('P4 (25 Dec 2026): puts the disaster a file is for before the day, once', () => {
    expect(nameFor('milagros-relief-distribution-2026-12-25.pdf', 'Typhoon Ben')).toBe(
      'milagros-relief-distribution-typhoon-ben-2026-12-25.pdf',
    );
    expect(nameFor('report.xlsx', 'Typhoon Ben')).toBe('report-typhoon-ben.xlsx');
    expect(nameFor('milagros-relief-typhoon-ben-2026-12-25.pdf', 'Typhoon Ben')).toBe('milagros-relief-typhoon-ben-2026-12-25.pdf');
    expect(nameFor('milagros-relief-2026-12-25.pdf', '')).toBe('milagros-relief-2026-12-25.pdf');
  });
  it('names a barangay only when the list is limited to one', () => {
    expect(oneBarangay(['Tawad'])).toBe('Tawad');
    expect(oneBarangay(['Tawad', 'Bara'])).toBeNull();
    expect(oneBarangay(null)).toBeNull();
  });
});
