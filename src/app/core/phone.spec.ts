import { describe, expect, it } from 'vitest';
import { localPhone } from './phone';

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
