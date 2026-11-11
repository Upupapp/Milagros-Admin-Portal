/**
 * The colour bands of Kim's dashboard boards, decided 11 Nov 2026 (DASHBOARD-DECISIONS.md, Q-67 to Q-69; Q-70 is
 * `PLAIN_CHANGE_BELOW` in core/overview.ts). Each band is one constant, so a new answer changes only the number here.
 * Every band carries its word as well as its colour (never colour alone).
 */

export interface Band { word: string; tone: 'green' | 'gold' | 'rose' | 'slate' | 'brand'; fill: string; pill: string }

const B = {
  green: { tone: 'green', fill: 'var(--green)', pill: 'tone-green' },
  gold: { tone: 'gold', fill: 'var(--gold)', pill: 'tone-gold' },
  rose: { tone: 'rose', fill: 'var(--rose)', pill: 'tone-rose' },
  slate: { tone: 'slate', fill: 'var(--slate)', pill: 'tone-slate' },
  brand: { tone: 'brand', fill: 'var(--brand)', pill: 'tone-green' },
} as const;

/** Q-67: evacuation centre occupancy (people present plus places reserved, of approved capacity), in percent. */
export const OCCUPANCY_BANDS = { gold: 70, rose: 90 } as const;
export const OCCUPANCY_NOTE = 'Bands are a working guide until the MDRRMO confirms them.';
export function occupancyBand(usedPct: number): Band {
  if (usedPct > OCCUPANCY_BANDS.rose) return { word: 'over ' + OCCUPANCY_BANDS.rose + '%', ...B.rose };
  if (usedPct >= OCCUPANCY_BANDS.gold) return { word: OCCUPANCY_BANDS.gold + '–' + OCCUPANCY_BANDS.rose + '%', ...B.gold };
  return { word: 'under ' + OCCUPANCY_BANDS.gold + '%', ...B.green };
}

/** Q-68: days waiting for pickup (Dokyu Mark to Release, Tulong waiting for release): grey, then gold, then red. */
export const PICKUP_WAIT_DAYS = { gold: 3, rose: 4 } as const;
export function pickupBand(days: number): Band {
  const d = Math.floor(Math.max(0, days));
  if (d >= PICKUP_WAIT_DAYS.rose) return { word: PICKUP_WAIT_DAYS.rose + ' days or more', ...B.rose };
  if (d >= PICKUP_WAIT_DAYS.gold) return { word: PICKUP_WAIT_DAYS.gold + ' days', ...B.gold };
  return { word: 'under ' + PICKUP_WAIT_DAYS.gold + ' days', ...B.slate };
}

/** Q-68: days waiting for verification (Residents): today green, then gold, then red. */
export const VERIFY_WAIT_DAYS = { gold: 1, rose: 2 } as const;
export function verifyBand(days: number): Band {
  const d = Math.floor(Math.max(0, days));
  if (d >= VERIFY_WAIT_DAYS.rose) return { word: VERIFY_WAIT_DAYS.rose + ' days or more', ...B.rose };
  if (d >= VERIFY_WAIT_DAYS.gold) return { word: VERIFY_WAIT_DAYS.gold === 1 ? '1 day' : VERIFY_WAIT_DAYS.gold + ' days', ...B.gold };
  return { word: 'Today', ...B.brand };
}

/** Q-69: a service's median against its own published time: within, close (over by at most this many working days), over. */
export const CLOSE_WORKING_DAYS = 1;
export function targetBand(median: number, target: number): Band {
  if (median <= target) return { word: 'Within', ...B.green };
  if (median - target <= CLOSE_WORKING_DAYS) return { word: 'Close', ...B.gold };
  return { word: 'Over', ...B.rose };
}
