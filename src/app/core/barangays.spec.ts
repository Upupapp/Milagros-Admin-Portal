import { BARANGAYS, bareBarangay, barangayHall, barangayName, barangayShort, barangaysText, placeLine } from './barangays';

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

  it('says a place in one line, each part once', () => {
    const at = (address: string | null, purok: string | null = null) => placeLine({ barangay: 'Tawad', address, purok });
    expect(at('Purok 2, Barangay Tawad, Milagros, Masbate', 'Purok 2')).toBe('Purok 2, Barangay Tawad, Milagros, Masbate');
    expect(at('12 Rizal Street', 'Purok 2')).toBe('Brgy. Tawad · 12 Rizal Street · Purok 2');
    // "Purok 2" isn't in "Purok 21".
    expect(at('Purok 21, Tawad', 'Purok 2')).toBe('Purok 21, Tawad · Purok 2');
    expect(at('Sitio Ilaya')).toBe('Brgy. Tawad · Sitio Ilaya');
    expect(at(null)).toBe('Brgy. Tawad · Address not supplied · Purok not supplied');
    expect(placeLine({ barangay: 'Tawad', address: null, purok: null }, false)).toBe('Brgy. Tawad');
    expect(placeLine({ barangay: 'Tawad', address: '12 Rizal Street', purok: null }, false)).toBe('Brgy. Tawad · 12 Rizal Street');
    expect(placeLine({ barangay: 'Moises R. Espinosa', address: 'Purok 1, Moises R. Espinosa', purok: 'Purok 1' })).toBe(
      'Purok 1, Moises R. Espinosa',
    );
  });
});
