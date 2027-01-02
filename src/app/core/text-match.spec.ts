import { describe, expect, it } from 'vitest';
import { nameHas, textHas } from './text-match';

/** Edge matrix K2 (25 Dec 2026): what a list's search box finds. */
describe('textHas', () => {
  it('finds Niño and Peñaranda typed without the ñ, and with it', () => {
    for (const q of ['nino', 'Niño', 'NIÑO', 'penaranda', 'peñaranda'])
      expect(textHas('Tropical Storm Niño, Peñaranda St.', q), q).toBe(true);
    // Some phones send ñ as n and a mark.
    expect(textHas('Tropical Storm Niño', 'nin\u0303o')).toBe(true);
    expect(textHas('Tropical Storm Nin\u0303o', 'niño')).toBe(true);
  });
  it('takes no notice of capitals and of spaces before, after and between', () => {
    for (const q of ['habagat ', ' habagat', 'HABAGAT  flooding', '  habagat flooding  '])
      expect(textHas('Habagat flooding', q), q).toBe(true);
    expect(textHas('Habagat flooding', 'flooding habagat')).toBe(false);
  });
  it('finds any part of a reference number, with or without its dashes', () => {
    for (const q of ['IR-2026-0003', 'ir-2026', '0003', '26-00', 'ir 2026 0003']) expect(textHas('IR-2026-0003', q), q).toBe(true);
    expect(textHas('IR-2026-0003', '0004')).toBe(false);
  });
  it('an empty box finds everything; only signs are looked for as typed', () => {
    expect(textHas('Tawad', '')).toBe(true);
    expect(textHas(null, '  ')).toBe(true);
    expect(textHas(undefined, 'tawad')).toBe(false);
    expect(textHas('Tawad', '—')).toBe(false);
    expect(textHas('Tawad — Purok 2', '—')).toBe(true);
  });
});

/** The testers' note of 2 Jan 2027: "Keith Rosero" did not find Keith Santiago Rosero. */
describe('nameHas', () => {
  const name = 'Keith Santiago Rosero Jr';
  it('finds every word typed, in any order, with or without the middle name and the comma', () => {
    for (const q of ['Keith Rosero', 'Rosero Keith', 'Rosero, Keith', 'keith santiago rosero', 'ros kei', 'Rosero Jr.', ' rosero  keith '])
      expect(nameHas(name, q), q).toBe(true);
  });
  it('needs every word typed', () => {
    for (const q of ['Keith Cruz', 'Rosero, Maria', 'Keith Rosero Sr']) expect(nameHas(name, q), q).toBe(false);
  });
  it('takes no notice of accents and capitals', () => {
    for (const q of ['pena nino', 'PEÑA, NIÑO', 'Niño Peña']) expect(nameHas('Niño Santos Peña', q), q).toBe(true);
  });
  it('an empty box finds everybody; a box with only signs does not', () => {
    expect(nameHas(name, '  ')).toBe(true);
    expect(nameHas(null, '')).toBe(true);
    for (const q of [',', '.', ' , ', '—']) expect(nameHas(name, q), q).toBe(false);
    expect(nameHas(undefined, 'Keith')).toBe(false);
  });
});
