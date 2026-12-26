import { TestBed } from '@angular/core/testing';
import { Clock } from './clock';

// Edge checks J1 and R2 (25 Dec 2026): one clock for a page left open.
describe('the shared clock', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] }));
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  it('moves to the next Manila day by itself while the page stays open', () => {
    // 24 Dec 2026, 11:59:50 PM in Milagros.
    vi.setSystemTime(new Date('2026-12-24T15:59:50Z'));
    const clock = TestBed.inject(Clock);
    expect(clock.today()).toBe('2026-12-24');
    vi.advanceTimersByTime(Clock.TICK_MS);
    expect(clock.today()).toBe('2026-12-25');
    expect(clock.now()).toBe(Date.parse('2026-12-24T16:00:20Z'));
  });

  it('is read again when the person comes back to the tab, and when a form asks', () => {
    vi.setSystemTime(new Date('2026-12-24T15:00:00Z'));
    const clock = TestBed.inject(Clock);
    vi.setSystemTime(new Date('2026-12-24T18:30:00Z'));
    expect(clock.today()).toBe('2026-12-24');
    window.dispatchEvent(new Event('focus'));
    expect(clock.today()).toBe('2026-12-25');
    vi.setSystemTime(new Date('2026-12-25T16:00:01Z'));
    expect(clock.tick()).toBe('2026-12-26');
  });
});
