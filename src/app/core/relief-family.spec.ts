import { familyTitle } from './relief-family';

describe('familyTitle', () => {
  it('adds "family" to a household name', () => {
    expect(familyTitle('Cailing')).toBe('Cailing family');
    expect(familyTitle('  Dela Cruz ')).toBe('Dela Cruz family');
  });

  it('keeps a label that already says family', () => {
    expect(familyTitle('Juan Dela Cruz family')).toBe('Juan Dela Cruz family');
    expect(familyTitle('SYNTHETIC Family')).toBe('SYNTHETIC Family');
  });

  it('gives nothing for an empty name', () => {
    expect(familyTitle('')).toBe('');
    expect(familyTitle(null)).toBe('');
  });
});
