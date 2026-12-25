import { Component, ElementRef, computed, input, output, viewChild } from '@angular/core';
import { timeOfDay } from '../../core/dates';

/**
 * Staff work pages re-read themselves so new work shows up without a reload (P1-PRE-05, IG-40): the Command &
 * response queue, the command overview, an incident's pages (FI-7), the dashboard and My work queue.
 *
 * **This is the setting.** Change the numbers here; every page that auto-refreshes reads them from this one place.
 * The queue and the overview play a short sound on a new incident, with a switch to turn it off (FI-5, arrival-alert.ts);
 * those two keep looking while another tab is in front, the other pages pause.
 * There is no push: who else is alerted, and how, waits on Q-08.
 */
export const AUTO_REFRESH = {
  /** Wait between quiet re-reads while the tab is visible. */
  intervalMs: 30_000,
  /** Wait while another tab is in front, on a page that sounds an alert; browsers slow a hidden tab to about this anyway. */
  hiddenIntervalMs: 60_000,
  /** After a failed re-read the wait doubles each time, up to this. */
  maxBackoffMs: 5 * 60_000,
  /** Coming back to the tab or window re-reads at once, unless the last read is newer than this. */
  minGapMs: 5_000,
  /** A list read in pages (the Command & response queue) is walked at most this many pages per re-read; a longer list is not watched. */
  maxPages: 10,
  /** A paged list up to this many pages is re-read whole every cycle, so cases that change or come back mid-list show. */
  fullReadPages: 3,
  /** A longer paged list has its last page read every cycle and is re-read whole every this many cycles. */
  fullReadEvery: 2,
};
export type AutoRefreshSettings = typeof AUTO_REFRESH;

/** The next wait: the interval after a good read, double the last wait (capped) after a failed one. */
export function nextRefreshDelay(previous: number, ok: boolean, settings: AutoRefreshSettings = AUTO_REFRESH): number {
  return ok ? settings.intervalMs : Math.min(settings.maxBackoffMs, Math.max(previous, settings.intervalMs) * 2);
}

/** Interval in plain words for the page: "30 seconds", "2 minutes". */
export function refreshEvery(ms: number = AUTO_REFRESH.intervalMs): string {
  const s = Math.round(ms / 1000);
  if (s % 60 === 0) return s === 60 ? '1 minute' : s / 60 + ' minutes';
  return s === 1 ? '1 second' : s + ' seconds';
}

/**
 * Runs `tick` every interval while the browser tab is visible; the tab being hidden pauses it, and coming back runs
 * it at once (`nudge`). `tick` returns `false` (or throws) when the read failed, which backs off. One tick runs at a
 * time. `stop()` (call it on destroy) clears the timer and the listener.
 *
 * R1 (25 Dec 2026): `whileHidden` is for a page that sounds an alert. It paused too, so the chime and the count in the tab
 * title came only once the officer was back on the page. It now looks every `hiddenIntervalMs` behind another tab, and a
 * failure there backs off as well, but never makes the person wait when they come back.
 */
export class AutoRefresh {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private delay: number;
  private running = false;
  private stopped = true;
  private lastRun = 0;
  /** The last run started behind another tab. */
  private ranHidden = false;

  constructor(
    private readonly tick: () => Promise<boolean | void>,
    private readonly settings: AutoRefreshSettings = AUTO_REFRESH,
    private readonly whileHidden = false,
  ) {
    this.delay = settings.intervalMs;
  }

  private readonly onVisibility = () => {
    if (this.stopped) return;
    // The wait set for the other side of the tab ends here: hidden starts the slow one, or none; visible reads at once.
    this.clearTimer();
    if (!document.hidden) this.nudge();
    else if (!this.running) this.schedule(this.delay);
  };

  get active(): boolean {
    return !this.stopped;
  }
  /** The wait before the next tick: the interval, or longer while backing off. */
  get currentDelay(): number {
    return this.delay;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.lastRun = Date.now();
    this.delay = this.settings.intervalMs;
    document.addEventListener('visibilitychange', this.onVisibility);
    this.schedule(this.delay);
  }

  stop(): void {
    this.stopped = true;
    this.clearTimer();
    document.removeEventListener('visibilitychange', this.onVisibility);
  }

  /** The wait while the person looks: a failure met behind another tab counts for the next one, not for them. */
  private get wait(): number {
    return this.ranHidden && !document.hidden ? this.settings.intervalMs : this.delay;
  }

  /** Back on the page: re-read now unless the last read is very recent or a failure is backing off. */
  nudge(): void {
    if (this.stopped || this.running || document.hidden) return;
    const since = Date.now() - this.lastRun;
    if (this.wait > this.settings.intervalMs || since < this.settings.minGapMs) {
      if (!this.timer) this.schedule(Math.max(0, this.wait - since));
      return;
    }
    this.clearTimer();
    void this.run();
  }

  /** One tick now (also what the timer calls). */
  async run(): Promise<void> {
    if (this.stopped || this.running) return;
    this.running = true;
    this.lastRun = Date.now();
    this.ranHidden = document.hidden;
    let ok = true;
    try {
      ok = (await this.tick()) !== false;
    } catch {
      ok = false;
    } finally {
      this.running = false;
    }
    if (this.stopped) return;
    this.delay = nextRefreshDelay(this.delay, ok, this.settings);
    this.schedule(this.wait);
  }

  /** Sets the timer only; the backoff state is `delay`, changed by `run`. */
  private schedule(ms: number): void {
    this.clearTimer();
    if (this.stopped || (document.hidden && !this.whileHidden)) return;
    const after = document.hidden ? Math.max(ms, this.settings.hiddenIntervalMs) : ms;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, after);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

/** Keys in `now` that were not there when the person last looked. */
export function newSince(seen: ReadonlySet<string>, now: readonly string[]): string[] {
  return now.filter((k) => !seen.has(k));
}

/**
 * The strip under a page heading: "3 new since you looked" with Mark as seen, and a note when an automatic update failed.
 * Only the badge is a live region, so the clock ticking over is not read out every half minute. The region is always
 * rendered (only visually collapsed while empty) so screen readers already track it when the badge appears. Mark as
 * seen removes its own button, so focus moves to the strip rather than dropping to the page.
 */
@Component({
  selector: 'app-live-updates',
  template: `
    <div class="live-updates" #strip tabindex="-1" aria-label="Automatic updates">
      <span role="status" aria-live="polite" class="badge-slot" [class.empty]="!fresh()">
        @if (fresh()) { <span class="pill tone-gold new-badge">{{ fresh() }}</span> }
      </span>
      @if (fresh()) { <button type="button" class="btn small" (click)="markSeen()">Mark as seen</button> }
      @if (status()) { <span class="muted">{{ status() }}</span> }
    </div>
  `,
  styles: [
    `:host{display:block}.live-updates{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s-2)}.live-updates:focus{outline:none}.live-updates:focus-visible{outline:2px solid var(--brand);outline-offset:2px}.badge-slot.empty{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}`,
  ],
})
export class LiveUpdates {
  private readonly strip = viewChild.required<ElementRef<HTMLElement>>('strip');
  protected markSeen() {
    this.seen.emit();
    this.strip().nativeElement.focus();
  }
  /** The badge text, e.g. "3 new since you looked"; empty hides the badge and the button. */
  readonly fresh = input('');
  /** When the last quiet read finished (ISO), or null before the first. */
  readonly checkedAt = input<string | null>(null);
  /** The last quiet read failed; the page keeps what it had and says so. */
  readonly failing = input(false);
  readonly seen = output<void>();
  readonly status = computed(() => {
    const at = this.checkedAt();
    const when = at ? timeOfDay(at) : '';
    if (this.failing())
      return 'Could not update automatically' + (when ? '; showing what was read at ' + when : '') + '. Trying again shortly.';
    // FE-16 (owner): no timing note while updates work; only a failed update is said.
    return '';
  });
}
