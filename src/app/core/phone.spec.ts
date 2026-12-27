import { describe, expect, it } from 'vitest';
import { localPhone, phoneHas, storedPhone } from './phone';

describe('localPhone (FE-05)', () => {
  it('shows Philippine mobiles and landlines in their local form', () => {
    expect(localPhone('+639632260916')).toBe('0963 226 0916');
    expect(localPhone('+63565782035')).toBe('(056) 578-2035');
    expect(localPhone('+63281234567')).toBe('(02) 8123-4567');
    expect(localPhone('+63 963 226 0916')).toBe('0963 226 0916');
  });
  it('leaves anything else as it is', () => {
    expect(localPhone('911')).toBe('911');
    expect(localPhone('+14155550100')).toBe('+14155550100');
    expect(localPhone('+6312345')).toBe('+6312345');
    expect(localPhone('0963 226 0916')).toBe('0963 226 0916');
    expect(localPhone(null)).toBe('');
  });
});

describe('phoneHas: a list’s search box holds a number (26 Dec 2026)', () => {
  it('finds a number however it is typed and however it was written down', () => {
    for (const written of ['0917 000 0025', '+639170000025', '0917-000-0025, captain', 'Hall 578 2035 / 0917 000 0025'])
      for (const typed of ['0917 000 0025', '09170000025', '+639170000025', '+63 917 000 0025', '639170000025', ' 0917-000 ', '000 0025'])
        expect(phoneHas(written, typed), written + ' | ' + typed).toBe(true);
    expect(phoneHas('(056) 578-2035', '0565782035')).toBe(true);
    expect(phoneHas('(056) 578-2035', '(056) 578')).toBe(true);
  });
  it('finds nothing for words, for signs alone, for another number and where no number is kept', () => {
    for (const typed of ['', ' ', '+', '(', 'Tawad', '0917 captain', '0918']) expect(phoneHas('0917 000 0025', typed), typed).toBe(false);
    expect(phoneHas('', '0917')).toBe(false);
    expect(phoneHas(null, '0917')).toBe(false);
  });
});

describe('storedPhone: the way a contact’s number is sent (27 Dec 2026)', () => {
  it('turns a Philippine number, however it is typed, into +63', () => {
    for (const typed of ['09170000001', '0917 000 0001', '0917-000-0001', '639170000001'])
      expect(storedPhone(typed), typed).toBe('+639170000001');
    expect(storedPhone('(056) 578-2035')).toBe('+63565782035');
    expect(storedPhone('(02) 8123-4567')).toBe('+63281234567');
  });
  it('leaves hotlines, other countries and anything unclear as typed', () => {
    for (const typed of ['911', '143', '+63 917 000 0001', '+14155550100', '578-2035', '0917 000 000', '0917 000 0001 local 5', ''])
      expect(storedPhone(typed), typed).toBe(typed);
    expect(storedPhone(null)).toBe(null);
  });
  it('reads back as it was typed', () => {
    for (const typed of ['0917 000 0001', '(056) 578-2035', '(02) 8123-4567']) expect(localPhone(storedPhone(typed)), typed).toBe(typed);
  });
});
