import { Injectable, signal, untracked } from '@angular/core';
import { manilaDay } from './dates';

/**
 * Now, by the server's clock (25 Dec 2026). The server refuses a time later than its own, with no margin, and an in-person
 * check at a center lasts two minutes. On an office computer whose clock runs a few minutes fast, every "now" the portal
 * filled in was refused, and such a check was over before anyone could use it. {@link ApiClient} tells this service the
 * `server_time` of each fresh read; until one came, it is this computer's own clock.
 *
 * Use it for a time the portal fills in itself, and where a server's time is compared with now to stop someone. A time that
 * somebody typed is sent as typed. Ages and lists on screen can keep the computer's clock ({@link Clock}).
 *
 * `today()` is the day by that clock, for a day the portal offers and for the latest day it takes (live check, 26 Dec 2026).
 * `near()` is the time that day is worked out from, for the days a list or a figure covers and for what is overdue or expired.
 */
@Injectable({ providedIn: 'root' })
export class ServerClock {
  /** The server's time less this computer's, in milliseconds; null until an answer said it. */
  private ahead: number | null = null;
  /** The same for `today()`, also from an answer that gives no time of its own; 0, this computer's clock, until one came. */
  private readonly dayAhead = signal(0);

  /**
   * An answer that was asked for at `sent` and began to arrive at `got`, both by this computer. The server wrote its time
   * somewhere in between; the later end is taken, so `now()` never runs ahead of the server. What was learned before stays
   * while it still fits, because a slow answer says less than a quick one. When it no longer fits, the answer was quicker,
   * or this computer's clock was set meanwhile.
   *
   * `date` is the answer's `Date` header. Every answer has one, also those without a `server_time` (the disasters ones). It
   * is cut to the second, which is enough for a day but not for a time that is sent, so only `today()` goes by it.
   */
  learn(answer: unknown, sent: number, got = Date.now(), date: string | null = null): void {
    const said = (answer as { server_time?: unknown } | null | undefined)?.server_time,
      at = typeof said === 'string' ? Date.parse(said) : NaN;
    if (!Number.isFinite(at)) {
      const dated = date ? Date.parse(date) : NaN;
      if (Number.isFinite(dated)) this.dayAhead.set(dated - got);
      return;
    }
    if (this.ahead === null || this.ahead < at - got || this.ahead > at - sent) this.ahead = at - got;
    this.dayAhead.set(this.ahead);
  }

  /** The time now in epoch milliseconds, or what the server's clock said at `here`, a time by this computer's clock. */
  now(here = Date.now()): number {
    return here + (this.ahead ?? 0);
  }

  /** Today in Milagros, "2026-12-26", or the day at `here`. Read in a computed, it follows when an answer says the time. */
  today(here = Date.now()): string {
    return manilaDay(here + this.dayAhead());
  }

  /**
   * About now, by the server's clock: for "the last 7 days", what is overdue and what has expired, and never for a time that is
   * sent (practice run, 26 Dec 2026: on a computer two days fast, "Last 7 days" went on two days past today and left two days
   * out). As `today()`, it also knows the time from an answer's `Date` header. Nothing that reads it is told when it changes.
   */
  near(here = Date.now()): number {
    return here + untracked(this.dayAhead);
  }
}
