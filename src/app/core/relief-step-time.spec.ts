import { describe, expect, it } from 'vitest';
import { serverNow, stepFloor, stepLatest, stepStart } from './relief-step-time';

const now = Date.parse('2026-12-20T23:59:27.200Z');
const reserved = (at: string) => ({ reservation: { created_at: at } as never, release: null, delivery: null });

describe('the time a hand-out step starts at', () => {
  it('is a second ago when the step before it is older', () => {
    expect(stepStart(reserved('2026-12-20T23:50:00Z'), now)).toBe(now - 1000);
    expect(stepLatest(reserved('2026-12-20T23:50:00Z'), now)).toBe(now);
  });

  it('goes by the server’s clock and by how long the record has been here, whatever this computer’s clock says (25 Dec 2026)', () => {
    const c = { server_time: '2026-12-20T23:59:27.000Z' };
    for (const off of [0, 60_000, -60_000]) expect(serverNow(c, now + off, now + off + 5000)).toBe(Date.parse('2026-12-20T23:59:32.000Z'));
    // A clock set back meanwhile never takes the time before the server's own.
    expect(serverNow(c, now, now - 60_000)).toBe(Date.parse(c.server_time));
  });

  it('is never before the step it follows, even when the server clock runs ahead (live test, 21 Dec 2026)', () => {
    const c = reserved('2026-12-20T23:59:28.400Z');
    expect(stepFloor(c)).toBe(Date.parse('2026-12-20T23:59:29Z'));
    expect(stepStart(c, now)).toBe(Date.parse('2026-12-20T23:59:29Z'));
    expect(stepLatest(c, now)).toBe(Date.parse('2026-12-20T23:59:29Z'));
  });

  it('follows the release for a receipt, and has no floor with no step before it', () => {
    const c = {
      reservation: null,
      release: { occurred_at: '2026-12-20T23:59:30Z', recorded_at: '2026-12-20T23:59:31.5Z' } as never,
      delivery: null,
    };
    expect(stepStart(c, now)).toBe(Date.parse('2026-12-20T23:59:32Z'));
    expect(stepFloor({ reservation: null, release: null, delivery: null })).toBe(0);
  });
});
