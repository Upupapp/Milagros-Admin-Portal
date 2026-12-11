import { plainRows, plainValue } from './plain-record';

describe('plainRows: saved records in plain words, not raw JSON (E2E 11 Dec 2026)', () => {
  it('says keys and values in words and leaves out ids, versions and hashes', () => {
    const rows = plainRows({
      id: '434b4ac6-0ac0-438e-b39e-413a77fac3f7',
      version: 4,
      owner_account_id: 'acct-1',
      name: 'Sample Centre: Bacolod',
      receiving_centre: 'Sample Centre: Tawad',
      status: 'needs_validation',
      shared: true,
      capacity: 120,
      note: '',
      updated_at: '2026-12-11T12:14:00Z',
      fingerprint: 'abc',
    });
    expect(rows.map((r) => [r.label, r.value])).toEqual([
      ['Name', 'Sample Centre: Bacolod'],
      ['Receiving center', 'Sample Centre: Tawad'],
      ['Status', 'Needs validation'],
      ['Shared', 'Yes'],
      ['Capacity', '120'],
      ['Note', 'Not recorded'],
      ['Last updated', expect.stringContaining('11 Dec 2026')],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/434b4ac6|acct-1|abc|"4"/);
  });
  it('nests groups and lists, names list items, and drops groups that hold only ids', () => {
    const rows = plainRows({
      contact: { phone: '0917 000 0000 (sample)', person_id: 'p-1' },
      ids_only: { office_id: 'o-1', centre_ids: ['c-1'] },
      rooms: [{ name: 'Room A', limit: 20 }, { limit: 5 }, { name: 'Room C', room_id: 'r-3' }],
      tags: ['walk_in', 'senior'],
      events: [],
    });
    expect(rows).toEqual([
      { label: 'Contact', value: '', depth: 0 },
      { label: 'Phone', value: '0917 000 0000 (sample)', depth: 1 },
      { label: 'Rooms', value: '', depth: 0 },
      { label: 'Room A', value: '', depth: 1 },
      { label: 'Limit', value: '20', depth: 2 },
      { label: 'Item 2', value: '', depth: 1 },
      { label: 'Limit', value: '5', depth: 2 },
      { label: 'Item 3', value: 'Room C', depth: 1 },
      { label: 'Tags', value: 'Walk-in, Senior', depth: 0 },
      { label: 'Events', value: 'None', depth: 0 },
    ]);
  });
  it('reads single values plainly and hides bare ids', () => {
    expect(plainValue(null)).toBe('Not recorded');
    expect(plainValue(false)).toBe('No');
    expect(plainValue('2026-12-11')).toContain('Dec 2026');
    expect(plainValue('93e396ae-8c3f-4390-8612-a68ca921478a')).toBeNull();
    expect(plainValue('Free text stays as it is.')).toBe('Free text stays as it is.');
    expect(plainRows(null)).toEqual([{ label: 'Value', value: 'Not recorded', depth: 0 }]);
  });
});
