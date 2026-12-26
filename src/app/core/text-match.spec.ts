import { describe, expect, it } from 'vitest';
import { textHas } from './text-match';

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
