import type { B2Context } from './relief-physical-types';

type Steps = Pick<B2Context, 'reservation' | 'release' | 'delivery'>;

/**
 * The earliest a hand-out step (release, delivery, receipt) can be dated: the step before it, to the next whole second
 * (the form is to the second). Live test, 21 Dec 2026: the server's clock ran 2 s ahead of the staff computer, so a
 * release recorded right after the reservation, dated a second before "now" here, was refused as earlier than it.
 */
export function stepFloor(c: Steps): number {
  const times = [c.reservation?.created_at, c.release?.occurred_at, c.release?.recorded_at, c.delivery?.occurred_at]
    .map((v) => (v ? Date.parse(v) : NaN))
    .filter((t) => !Number.isNaN(t));
  return times.length ? Math.ceil(Math.max(...times) / 1000) * 1000 : 0;
}

/**
 * Now, by the server's clock: its time on the record, and how long this computer has had the record (`since`). By a
 * computer's own clock that is a few seconds fast, every step would be dated in the future, and the server refuses that.
 */
export const serverNow = (c: Pick<B2Context, 'server_time'>, since: number, now = Date.now()): number =>
  Date.parse(c.server_time) + Math.max(0, now - since);

/** Where "When it happened" starts (owner, 17 Dec 2026, "fill in what can be"): a second ago, never before the step it follows. */
export function stepStart(c: Steps, now = Date.now()): number {
  return Math.max(now - 1000, stepFloor(c));
}

/** The latest a step can be dated: now here, or the step before it when the server's clock runs ahead. */
export function stepLatest(c: Steps, now = Date.now()): number {
  return Math.max(now, stepFloor(c));
}
