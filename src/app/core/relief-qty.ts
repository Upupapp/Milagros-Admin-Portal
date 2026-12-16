/**
 * Flow 3 (16 Dec 2026): stock and relief amounts come from the server with fixed decimals ("47.000", "1.250"). Staff
 * read them as plain numbers: "47", "1.25". Only trailing zeros after the point are dropped; the value never changes.
 */
export function plainQty(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /^-?\d+\.\d+$/.test(text) ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}
