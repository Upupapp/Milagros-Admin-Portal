/**
 * A family's heading on the relief pages. The server sends the household name ("Cailing"); on its own it reads like a
 * person's surname, so the heading says "Cailing family", as the review pages already do. A label that already ends in
 * "family" is kept as it is (live test, 21 Dec 2026).
 */
export function familyTitle(label: string | null | undefined): string {
  const name = (label ?? '').trim();
  if (!name) return '';
  return /\bfamily$/i.test(name) ? name : `${name} family`;
}
