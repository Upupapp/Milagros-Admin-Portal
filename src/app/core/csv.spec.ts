import { toCsv } from './csv';

describe('CSV export', () => {
  it('quotes commas, quotes and new lines', () => {
    expect(
      toCsv(
        ['Name', 'Note'],
        [
          ['Tawad, Purok 3', 'He said "ok"'],
          ['Plain', 7],
        ],
      ),
    ).toBe('Name,Note\n"Tawad, Purok 3","He said ""ok"""\nPlain,7\n');
  });
});
