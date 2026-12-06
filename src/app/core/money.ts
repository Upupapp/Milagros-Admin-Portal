/**
 * The portal's one money and number helper (standards batch 1, owner, 6 Dec 2026). Amounts read "₱1,234.00" (peso
 * sign, thousands commas, two decimals) everywhere they appear; the compact "₱12.3k" and "₱1.2M" are only for chart
 * axes and tiny chart labels. Counts read "12,345". The same on every device, whatever the browser's language.
 */

/** Digits grouped in threes with commas: "12345" → "12,345". */
const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** A count or measure with thousands commas: 12345 → "12,345"; `decimals` up to that many, trailing zeros dropped. */
export function num(n: number, decimals = 0): string {
  if (!Number.isFinite(n)) return String(n);
  const f = 10 ** decimals;
  const r = Math.round(Math.abs(n) * f) / f;
  const [whole, part = ''] = r.toFixed(decimals).split('.');
  const frac = part.replace(/0+$/, '');
  return (n < 0 && r !== 0 ? '-' : '') + group(whole) + (frac ? '.' + frac : '');
}

/**
 * An amount in centavos as "₱1,234.00". Takes integer centavos, or exact text centavos (a bigint or a digit string)
 * for amounts too large for a number.
 */
export function peso(centavos: number | bigint | string): string {
  let c: bigint;
  if (typeof centavos === 'bigint') c = centavos;
  else if (typeof centavos === 'string') {
    if (!/^-?\d+$/.test(centavos.trim())) return centavos;
    c = BigInt(centavos.trim());
  } else {
    if (!Number.isFinite(centavos)) return '';
    c = BigInt(Math.round(centavos));
  }
  const neg = c < 0n;
  const a = neg ? -c : c;
  return (neg ? '-' : '') + '₱' + group((a / 100n).toString()) + '.' + (a % 100n).toString().padStart(2, '0');
}

/** An amount in whole or decimal pesos as "₱1,234.00" (1234 → "₱1,234.00", 12.5 → "₱12.50"). */
export function pesoAmount(pesos: number): string {
  return Number.isFinite(pesos) ? peso(Math.round(pesos * 100)) : '';
}

/**
 * A peso decimal string as the server sends it ("1234.5", "1234.50") as "₱1,234.50", exactly, however large. Text
 * that is not such an amount is returned as it is.
 */
export function pesoText(pesos: string): string {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(pesos.trim());
  return m ? peso(m[1] + m[2] + (m[3] ?? '').padEnd(2, '0')) : pesos;
}

/**
 * Chart axes and tiny chart labels only: "₱950", "₱12.3k", "₱1.2M" (centavos in). Everywhere else use `peso`.
 */
export function pesoCompact(centavos: number): string {
  if (!Number.isFinite(centavos)) return '';
  const p = Math.abs(centavos) / 100,
    sign = centavos < 0 ? '-' : '';
  if (p >= 999_950) return sign + '₱' + num(p / 1_000_000, 1) + 'M';
  if (p >= 1_000) return sign + '₱' + num(p / 1_000, 1) + 'k';
  return sign + '₱' + num(p);
}
