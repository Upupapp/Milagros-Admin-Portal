import { num, peso, pesoAmount, pesoCompact, pesoText } from './money';

/** Standards batch 1 (owner, 6 Dec 2026): "₱1,234.00" everywhere; compact only on chart axes; counts with commas. */
describe('money: the one money and number helper', () => {
  it('writes amounts with the peso sign, thousands commas and two decimals', () => {
    expect(peso(123_400)).toBe('₱1,234.00');
    expect(peso(5000)).toBe('₱50.00');
    expect(peso(5)).toBe('₱0.05');
    expect(peso(0)).toBe('₱0.00');
    expect(peso(50_000_000)).toBe('₱500,000.00');
    expect(peso(-123_450)).toBe('-₱1,234.50');
    expect(peso(1_000_000_000_000n)).toBe('₱10,000,000,000.00');
    expect(peso('123456789012345678')).toBe('₱1,234,567,890,123,456.78');
    expect(pesoAmount(1234)).toBe('₱1,234.00');
    expect(pesoAmount(12.5)).toBe('₱12.50');
    expect(pesoText('1234.5')).toBe('₱1,234.50');
    expect(pesoText('99999999999999999')).toBe('₱99,999,999,999,999,999.00');
    expect(pesoText('Unknown')).toBe('Unknown');
  });

  it('keeps the compact form for chart labels: ₱950, ₱12.3k, ₱1.2M', () => {
    expect(pesoCompact(95_000)).toBe('₱950');
    expect(pesoCompact(1_230_000)).toBe('₱12.3k');
    expect(pesoCompact(100_000)).toBe('₱1k');
    expect(pesoCompact(120_000_000)).toBe('₱1.2M');
    expect(pesoCompact(99_999_900)).toBe('₱1M');
    expect(pesoCompact(0)).toBe('₱0');
  });

  it('writes counts with thousands commas, and up to the decimals asked', () => {
    expect(num(12345)).toBe('12,345');
    expect(num(1234567)).toBe('1,234,567');
    expect(num(999)).toBe('999');
    expect(num(0)).toBe('0');
    expect(num(-4200)).toBe('-4,200');
    expect(num(2.25, 1)).toBe('2.3');
    expect(num(2, 1)).toBe('2');
    expect(num(12345.67, 1)).toBe('12,345.7');
  });
});
