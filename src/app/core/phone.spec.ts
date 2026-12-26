import { describe, expect, it } from 'vitest';
import { localPhone, phoneHas } from './phone';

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
