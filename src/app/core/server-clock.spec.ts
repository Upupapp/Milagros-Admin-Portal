import { computed } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ApiClient } from './api-client';
import { API_CONFIG } from './api-config';
import { ServerClock } from './server-clock';

// 25 Dec 2026: an office computer's clock can be minutes off, and the server refuses a time later than its own.
describe('now, by the server’s clock', () => {
  const at = (iso: string) => Date.parse(iso);
  const says = (iso: string) => ({ server_time: iso });
  /** 10:05 on this computer. */
  const here = at('2026-12-25T10:05:00Z');
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(here);
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  it('is this computer’s own clock until an answer says the server’s time', () => {
    const clock = new ServerClock();
    for (const answer of [undefined, null, 'text', { items: [] }, { server_time: 5 }, says('now')]) clock.learn(answer, here);
    expect(clock.now()).toBe(here);
  });

  it('is the server’s time on a computer that runs five minutes fast, or seven minutes slow', () => {
    for (const iso of ['2026-12-25T10:00:00Z', '2026-12-25T10:12:00Z']) {
      vi.setSystemTime(here);
      const clock = new ServerClock();
      clock.learn(says(iso), here);
      expect(clock.now()).toBe(at(iso));
      vi.setSystemTime(here + 30_000);
      expect(clock.now()).toBe(at(iso) + 30_000);
      expect(clock.now(here)).toBe(at(iso));
    }
  });

  it('never runs ahead of the server, and a slow answer does not undo what a quick one said', () => {
    const clock = new ServerClock();
    // Five minutes fast. The first answer was written at 10:00:05 there and came in at 10:05:20 here.
    clock.learn(says('2026-12-25T10:00:05Z'), here, here + 20_000);
    expect(clock.now(here + 20_000)).toBe(at('2026-12-25T10:00:05Z'));
    // A quick one: asked at 10:05:30, written at 10:00:31, here at 10:05:32.
    clock.learn(says('2026-12-25T10:00:31Z'), here + 30_000, here + 32_000);
    expect(clock.now(here + 32_000)).toBe(at('2026-12-25T10:00:31Z'));
    // A slow one again: asked at 10:06:00, written at 10:01:02, here at 10:06:30.
    clock.learn(says('2026-12-25T10:01:02Z'), here + 60_000, here + 90_000);
    expect(clock.now(here + 90_000)).toBe(at('2026-12-25T10:01:29Z'));
  });

  it('follows when this computer’s clock is set right while the page stays open', () => {
    for (const before of ['2026-12-25T10:00:00Z', '2026-12-25T10:12:00Z']) {
      const clock = new ServerClock(),
        right = at('2026-12-25T10:13:00Z');
      clock.learn(says(before), here);
      clock.learn(says('2026-12-25T10:13:00Z'), right, right);
      expect(clock.now(right)).toBe(right);
    }
  });

  it('learns from what is read, never from a save: one sent twice gets its first answer, with the time of then', async () => {
    TestBed.configureTestingModule({
      providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }],
    });
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(says('2026-12-25T10:00:00Z')), { status: 200 }));
    const api = TestBed.inject(ApiClient),
      clock = TestBed.inject(ServerClock);
    await api.post('/staff/relief/cycles', {});
    expect(clock.now()).toBe(here);
    await api.get('/staff/relief/cycles');
    expect(clock.now()).toBe(at('2026-12-25T10:00:00Z'));
  });

  // Live check, 26 Dec 2026: with a computer two days ahead, "Started on" offered 28 Dec on 26 Dec.
  describe('today, by the server’s clock', () => {
    /** 26 Dec, 11:59:30 PM in Milagros. */
    const night = '2026-12-26T15:59:30Z';

    it('is this computer’s day until an answer says the time, then the server’s, and it moves on at the server’s midnight', () => {
      vi.setSystemTime(at('2026-12-28T15:59:30Z'));
      const clock = new ServerClock(),
        today = computed(() => clock.today(at('2026-12-28T15:59:30Z')));
      clock.learn({ items: [] }, Date.now());
      expect([clock.today(), today()]).toEqual(['2026-12-28', '2026-12-28']);
      clock.learn(says(night), Date.now());
      // Read in a computed, it follows by itself.
      expect([clock.today(), today()]).toEqual(['2026-12-26', '2026-12-26']);
      vi.setSystemTime(at('2026-12-28T16:00:10Z'));
      expect(clock.today()).toBe('2026-12-27');
    });

    // Practice run, 26 Dec 2026: two days fast, "Last 7 days" ended on 28 Dec, and use-first stock went by that day too.
    it('about now, for the last 7 days and what has expired, is the server’s too, also when only the Date header says it', () => {
      const wrong = at('2026-12-28T02:00:00Z'),
        right = at('2026-12-26T02:00:00Z');
      vi.setSystemTime(wrong);
      const clock = new ServerClock();
      expect(clock.near()).toBe(wrong);
      clock.learn({ items: [] }, wrong, wrong, 'Sat, 26 Dec 2026 02:00:00 GMT');
      expect(clock.near()).toBe(right);
      expect(clock.near(wrong - 60_000)).toBe(right - 60_000);
      // A time that is sent still waits for an answer that gives one.
      expect(clock.now()).toBe(wrong);
      clock.learn(says('2026-12-26T02:00:00Z'), wrong, wrong);
      expect([clock.near(), clock.now()]).toEqual([right, right]);
    });

    it('a list worked out with it is not worked out again each time an answer comes in', () => {
      const clock = new ServerClock();
      let times = 0;
      const list = computed(() => ++times && clock.near());
      list();
      clock.learn(says('2026-12-24T10:05:00Z'), here);
      list();
      expect(times).toBe(1);
    });

    it('takes it from the Date header of a signed-in read when the answer gives no time; the time that is sent does not go by it', async () => {
      const wrong = at('2026-12-24T02:00:00Z');
      vi.setSystemTime(wrong);
      TestBed.configureTestingModule({
        providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }],
      });
      const headers: Record<string, string> = { date: 'Sat, 26 Dec 2026 02:00:00 GMT' };
      vi.stubGlobal('fetch', async () => new Response('{"items":[]}', { status: 200, headers }));
      const api = TestBed.inject(ApiClient),
        clock = TestBed.inject(ServerClock);
      // Not signed in, a cache may have kept the answer; a save sent twice may get its first answer back.
      await api.get('/public/announcements');
      api.token = () => 'synthetic';
      await api.post('/staff/disasters', {});
      expect(clock.today()).toBe('2026-12-24');
      await api.get('/staff/disasters');
      expect(clock.today()).toBe('2026-12-26');
      expect(clock.now()).toBe(wrong);
      // An answer without the header, or with one that can't be read, leaves what is known.
      for (const date of ['', 'soon']) {
        headers['date'] = date;
        await api.get('/staff/disasters');
        expect(clock.today()).toBe('2026-12-26');
      }
    });
  });
});
