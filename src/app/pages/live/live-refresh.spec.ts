import { TestBed } from '@angular/core/testing';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { AUTO_REFRESH, AutoRefresh, LiveUpdates, newSince, nextRefreshDelay, refreshEvery } from './live-refresh';

const settings = { ...AUTO_REFRESH, intervalMs: 1000, maxBackoffMs: 8000, minGapMs: 100 };
function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}
async function flush() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe('auto-refresh setting and backoff', () => {
  afterEach(() => {
    vi.useRealTimers();
    setHidden(false);
  });
  it('keeps the interval in one setting that is sensible for a staff page', () => {
    expect(AUTO_REFRESH.intervalMs).toBeGreaterThanOrEqual(15_000);
    expect(AUTO_REFRESH.maxBackoffMs).toBeGreaterThan(AUTO_REFRESH.intervalMs);
    expect(refreshEvery()).toBe('30 seconds');
    expect(refreshEvery(60_000)).toBe('1 minute');
    expect(refreshEvery(120_000)).toBe('2 minutes');
  });
  it('doubles the wait after each failure up to the cap and returns to the interval after a good read', () => {
    expect(nextRefreshDelay(1000, false, settings)).toBe(2000);
    expect(nextRefreshDelay(4000, false, settings)).toBe(8000);
    expect(nextRefreshDelay(8000, false, settings)).toBe(8000);
    expect(nextRefreshDelay(8000, true, settings)).toBe(1000);
  });
  it('ticks on the interval, backs off on failure, and stops for good on stop()', async () => {
    vi.useFakeTimers();
    const results = [true, false, false, true];
    const tick = vi.fn(async () => results.shift() ?? true);
    const r = new AutoRefresh(tick, settings);
    r.start();
    await vi.advanceTimersByTimeAsync(999);
    expect(tick).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(tick).toHaveBeenCalledTimes(1); // ok
    await vi.advanceTimersByTimeAsync(1000);
    await flush();
    expect(tick).toHaveBeenCalledTimes(2); // fails
    expect(r.currentDelay).toBe(2000);
    await vi.advanceTimersByTimeAsync(1999);
    expect(tick).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(tick).toHaveBeenCalledTimes(3); // fails again
    expect(r.currentDelay).toBe(4000);
    await vi.advanceTimersByTimeAsync(4000);
    await flush();
    expect(tick).toHaveBeenCalledTimes(4); // ok
    expect(r.currentDelay).toBe(1000);
    r.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tick).toHaveBeenCalledTimes(4);
  });
  it('treats a thrown tick as a failure', async () => {
    vi.useFakeTimers();
    const r = new AutoRefresh(async () => {
      throw new Error('lost');
    }, settings);
    r.start();
    await vi.advanceTimersByTimeAsync(1000);
    await flush();
    expect(r.currentDelay).toBe(2000);
    r.stop();
  });
  it('pauses while the tab is hidden and re-reads at once on return', async () => {
    vi.useFakeTimers();
    const tick = vi.fn(async () => true);
    const r = new AutoRefresh(tick, settings);
    r.start();
    setHidden(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tick).not.toHaveBeenCalled();
    setHidden(false);
    await flush();
    expect(tick).toHaveBeenCalledTimes(1);
    // A second return straight after does not read again (minGapMs).
    setHidden(true);
    setHidden(false);
    await flush();
    expect(tick).toHaveBeenCalledTimes(1);
    r.stop();
  });
  describe('R1: a page that sounds an alert keeps looking behind another tab', () => {
    const behind = { ...settings, hiddenIntervalMs: 2000 };
    it('looks at the slower pace there, at once on return, then at the usual pace', async () => {
      vi.useFakeTimers();
      const tick = vi.fn(async () => true);
      const r = new AutoRefresh(tick, behind, true);
      r.start();
      setHidden(true);
      await vi.advanceTimersByTimeAsync(1999);
      expect(tick).toHaveBeenCalledTimes(0);
      await vi.advanceTimersByTimeAsync(1);
      await flush();
      expect(tick).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(2000);
      await flush();
      expect(tick).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(500);
      setHidden(false);
      await flush();
      expect(tick).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(1000);
      await flush();
      expect(tick).toHaveBeenCalledTimes(4);
      r.stop();
      setHidden(true);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(tick).toHaveBeenCalledTimes(4);
    });
    it('backs off after failures there, but the person who comes back never waits for them', async () => {
      vi.useFakeTimers();
      const tick = vi.fn(async () => false);
      const r = new AutoRefresh(tick, behind, true);
      r.start();
      setHidden(true);
      await vi.advanceTimersByTimeAsync(4000);
      await flush();
      expect(tick).toHaveBeenCalledTimes(2);
      expect(r.currentDelay).toBe(4000);
      await vi.advanceTimersByTimeAsync(3999);
      expect(tick).toHaveBeenCalledTimes(2);
      setHidden(false);
      await flush();
      expect(tick).toHaveBeenCalledTimes(3);
      // This one failed in front of the person: from here the back-off counts, also over a glance at the other tab.
      expect(r.currentDelay).toBe(8000);
      await vi.advanceTimersByTimeAsync(500);
      setHidden(true);
      setHidden(false);
      await vi.advanceTimersByTimeAsync(7499);
      expect(tick).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(1);
      await flush();
      expect(tick).toHaveBeenCalledTimes(4);
      r.stop();
    });
    it('coming back right after such a look goes on at the usual pace, not at the slower one', async () => {
      vi.useFakeTimers();
      const tick = vi.fn(async () => true);
      const r = new AutoRefresh(tick, behind, true);
      r.start();
      setHidden(true);
      await vi.advanceTimersByTimeAsync(2050);
      expect(tick).toHaveBeenCalledTimes(1);
      setHidden(false);
      await flush();
      expect(tick).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(950);
      await flush();
      expect(tick).toHaveBeenCalledTimes(2);
      r.stop();
    });
  });
  it('never runs two ticks at once', async () => {
    vi.useFakeTimers();
    let release!: () => void;
    const tick = vi.fn(
      () =>
        new Promise<boolean>((done) => {
          release = () => done(true);
        }),
    );
    const r = new AutoRefresh(tick, settings);
    r.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(tick).toHaveBeenCalledTimes(1);
    await r.run();
    r.nudge();
    expect(tick).toHaveBeenCalledTimes(1);
    release();
    await flush();
    r.stop();
  });
  it('finds keys that were not there when the person looked', () => {
    expect(newSince(new Set(['a', 'b']), ['a', 'c', 'b', 'd'])).toEqual(['c', 'd']);
  });
});

describe('live updates strip', () => {
  it('shows the badge and Mark as seen only when something is new, and says nothing about timing until an update fails', () => {
    TestBed.configureTestingModule({ imports: [LiveUpdates] });
    const f = TestBed.createComponent(LiveUpdates);
    f.componentRef.setInput('checkedAt', '2026-11-09T01:05:00Z');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.textContent!.trim()).toBe('');
    expect(el.querySelector('button')).toBeNull();
    f.componentRef.setInput('fresh', '2 new incidents since you looked');
    f.detectChanges();
    expect(el.querySelector('[role=status] .pill')?.textContent).toContain('2 new incidents since you looked');
    const seen = vi.fn();
    f.componentInstance.seen.subscribe(seen);
    el.querySelector('button')!.click();
    expect(seen).toHaveBeenCalled();
    f.componentRef.setInput('failing', true);
    f.detectChanges();
    expect(el.textContent).toContain('Could not update automatically; showing what was read at 9:05 AM');
  });
  it('keeps the live region rendered while empty (hidden only visually) so the badge is announced when it appears', () => {
    TestBed.configureTestingModule({ imports: [LiveUpdates] });
    const f = TestBed.createComponent(LiveUpdates);
    f.detectChanges();
    document.body.appendChild(f.nativeElement);
    const region = (f.nativeElement as HTMLElement).querySelector<HTMLElement>('[role=status]')!;
    expect(region).not.toBeNull();
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(getComputedStyle(region).display).not.toBe('none');
    expect(region.classList.contains('empty')).toBe(true);
    f.componentRef.setInput('fresh', '1 new incident since you looked');
    f.detectChanges();
    expect(region.classList.contains('empty')).toBe(false);
    expect(region.textContent).toContain('1 new incident since you looked');
    f.nativeElement.remove();
  });
  it('moves focus to the strip when Mark as seen removes itself, not to the page body', () => {
    TestBed.configureTestingModule({ imports: [LiveUpdates] });
    const f = TestBed.createComponent(LiveUpdates);
    document.body.appendChild(f.nativeElement);
    f.componentRef.setInput('fresh', '2 new since you looked');
    f.detectChanges();
    f.componentInstance.seen.subscribe(() => {
      f.componentRef.setInput('fresh', '');
    });
    const button = (f.nativeElement as HTMLElement).querySelector('button')!;
    button.focus();
    button.click();
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('button')).toBeNull();
    expect(document.activeElement).toBe((f.nativeElement as HTMLElement).querySelector('.live-updates'));
    f.nativeElement.remove();
  });
});
