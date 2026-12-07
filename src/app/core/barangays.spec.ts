import { BARANGAYS, bareBarangay, barangayHall, barangayName, barangayShort, barangaysText } from './barangays';

/** Standards batch 2 (owner, 6 Dec 2026): "Barangay Tawad" in prose, "Brgy. Tawad" in tight places, "Barangay Tawad Hall". */
describe('barangays: how a barangay is written', () => {
  it('lists the 27 barangays', () => {
    expect(BARANGAYS.length).toBe(27);
  });

  it('writes the full name, the short name and the hall', () => {
    expect(barangayName('Tawad')).toBe('Barangay Tawad');
    expect(barangayShort('Tawad')).toBe('Brgy. Tawad');
    expect(barangayHall('Poblacion East')).toBe('Barangay Poblacion East Hall');
  });

  it('accepts a name already written with Brgy., Brgy or Barangay', () => {
    for (const v of ['Brgy. Tawad', 'Brgy Tawad', 'Barangay Tawad', 'barangay Tawad', ' Tawad ']) {
      expect(bareBarangay(v)).toBe('Tawad');
      expect(barangayName(v)).toBe('Barangay Tawad');
    }
    expect(bareBarangay('Moises R. Espinosa')).toBe('Moises R. Espinosa');
  });

  it('names one or several barangays in a sentence', () => {
    expect(barangaysText(['Tawad'])).toBe('Barangay Tawad');
    expect(barangaysText(['Tawad', 'Bacolod'])).toBe('Barangays Tawad and Bacolod');
    expect(barangaysText(['Tawad', 'Bacolod', 'Bara'])).toBe('Barangays Tawad, Bacolod and Bara');
    expect(barangaysText([])).toBe('');
  });
});
