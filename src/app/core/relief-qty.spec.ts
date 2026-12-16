import { plainQty } from './relief-qty';

describe('Flow 3 (16 Dec 2026): amounts read as plain numbers', () => {
  it('drops only the trailing zeros after the point', () => {
    expect(plainQty('47.000')).toBe('47');
    expect(plainQty('1.250')).toBe('1.25');
    expect(plainQty('100')).toBe('100');
    expect(plainQty('10.05')).toBe('10.05');
    expect(plainQty(null)).toBe('');
  });
});
