import { Injectable } from '@angular/core';

/**
 * Now, by the server's clock (25 Dec 2026). The server refuses a time later than its own, with no margin, and an in-person
 * check at a center lasts two minutes. On an office computer whose clock runs a few minutes fast, every "now" the portal
 * filled in was refused, and such a check was over before anyone could use it. {@link ApiClient} tells this service the
 * `server_time` of each fresh read; until one came, it is this computer's own clock.
 *
 * Use it for a time the portal fills in itself, and where a server's time is compared with now to stop someone. A time that
 * somebody typed is sent as typed. Ages and lists on screen can keep the computer's clock ({@link Clock}).
 */
@Injectable({ providedIn: 'root' })
export class ServerClock {
  /** The server's time less this computer's, in milliseconds; null until an answer said it. */
  private ahead: number | null = null;

  /**
   * An answer that was asked for at `sent` and began to arrive at `got`, both by this computer. The server wrote its time
   * somewhere in between; the later end is taken, so `now()` never runs ahead of the server. What was learned before stays
   * while it still fits, because a slow answer says less than a quick one. When it no longer fits, the answer was quicker,
   * or this computer's clock was set meanwhile.
   */
  learn(answer: unknown, sent: number, got = Date.now()): void {
    const said = (answer as { server_time?: unknown } | null | undefined)?.server_time,
      at = typeof said === 'string' ? Date.parse(said) : NaN;
    if (!Number.isFinite(at)) return;
    if (this.ahead === null || this.ahead < at - got || this.ahead > at - sent) this.ahead = at - got;
  }

  /** The time now in epoch milliseconds, or what the server's clock said at `here`, a time by this computer's clock. */
  now(here = Date.now()): number {
    return here + (this.ahead ?? 0);
  }
}
