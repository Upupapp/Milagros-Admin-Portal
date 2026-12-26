import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { fakeBackend } from '../../../testing/fake-api';
import { fakeAdmin } from '../../../testing/fake-admin';
import { until } from '../../../testing/until';
import { dateTime } from '../../core/dates';
import {
  Broadcast,
  BroadcastProgress,
  POLL_MAX,
  POLL_MIN,
  confirmText,
  isActive,
  manilaToIso,
  nextDelay,
  phaseOf,
  phoneText,
  progressText,
  reachedText,
} from './broadcasts-live';

describe('broadcast helpers', () => {
  const b = (o: Partial<Broadcast>) => ({ status: 'Scheduled', scheduled_at: '2026-10-04T12:00:00.000Z', ...o }) as Broadcast;
  const pr = (o: Partial<BroadcastProgress>) =>
    ({
      status: 'sending',
      total: 0,
      sent: 0,
      skipped: 0,
      failed: 0,
      pending: 0,
      chunks_total: 0,
      chunks_done: 0,
      chunks_failed: 0,
      percent: 0,
      ...o,
    }) as BroadcastProgress;
  const before = Date.parse('2026-10-04T11:59:00Z');
  const after = Date.parse('2026-10-04T12:00:01Z');
  it('without progress (older replies), shows a Scheduled broadcast past its time as Sending', () => {
    expect(phaseOf(b({}), after)).toBe('Sending');
    expect(phaseOf(b({}), before)).toBe('Scheduled');
    expect(phaseOf(b({ status: 'Sent' }))).toBe('Sent');
    expect(phaseOf(b({ status: 'Cancelled' }))).toBe('Cancelled');
  });
  it('with progress, follows the server: done is Sent, cancelled is Cancelled, sending is Sending, queued goes by the time', () => {
    expect(phaseOf(b({ progress: pr({ status: 'done' }) }), before)).toBe('Sent');
    expect(phaseOf(b({ progress: pr({ status: 'cancelled' }) }), after)).toBe('Cancelled');
    expect(phaseOf(b({ progress: pr({ status: 'sending' }) }), before)).toBe('Sending');
    expect(phaseOf(b({ progress: pr({ status: 'queued' }) }), after)).toBe('Sending');
    expect(phaseOf(b({ progress: pr({ status: 'queued' }) }), before - 3_600_000)).toBe('Scheduled');
  });
  it('counts a broadcast as active while it is queued or sending and due within a minute', () => {
    const hourBefore = before - 3_600_000;
    expect(isActive(b({ progress: pr({ status: 'sending' }) }), after)).toBe(true);
    expect(isActive(b({ progress: pr({ status: 'queued' }) }), after)).toBe(true);
    expect(isActive(b({ progress: pr({ status: 'queued' }) }), before)).toBe(true); // due in a minute
    expect(isActive(b({ progress: pr({ status: 'queued' }) }), hourBefore)).toBe(false);
    expect(isActive(b({ progress: pr({ status: 'done' }) }), after)).toBe(false);
    expect(isActive(b({ status: 'Scheduled', progress: pr({ status: 'cancelled' }) }), after)).toBe(false);
    // Without progress: a Scheduled one due within a minute.
    expect(isActive(b({}), after)).toBe(true);
    expect(isActive(b({}), hourBefore)).toBe(false);
    expect(isActive(b({ status: 'Sent' }), after)).toBe(false);
  });
  it('writes the progress line while a broadcast is going out, and nothing once it is over', () => {
    expect(progressText(pr({ total: 200, sent: 88, failed: 2, pending: 110, percent: 45 }))).toBe('45% · 90 of 200 done · 2 failed');
    expect(progressText(pr({ total: 6, sent: 2, pending: 4, percent: 33 }))).toBe('33% · 2 of 6 done');
    expect(progressText(pr({ status: 'queued' }))).toBe('Waiting to start');
    expect(progressText(pr({ status: 'sending' }))).toBe('Starting');
    expect(progressText(pr({ status: 'done', total: 6, sent: 6, percent: 100 }))).toBe('');
    expect(progressText(pr({ status: 'cancelled', total: 6, sent: 2, pending: 4, percent: 33 }))).toBe('');
    expect(progressText(undefined)).toBe('');
    expect(progressText(pr({ total: 11, sent: 1, skipped: 6, pending: 4, percent: 63 }))).toBe('63% · 7 of 11 done · 6 skipped');
  });
  // IG-42: the server skips residents who have not turned on Balita or Events entirely (no inbox item, no push);
  // advisories reach every inbox and only the phone alert follows the General advisories setting.
  it('says per channel who gets it, and never that opted-out residents still see a Balita or Events notice', () => {
    for (const cat of ['balita', 'events']) {
      const s = confirmText(cat, 'Fiesta', 'Barangay Tawad', ' now');
      expect(s).toContain(
        'goes now only to residents in Barangay Tawad who turned on ' + (cat === 'balita' ? 'Balita' : 'Events') + ' notices in the app.',
      );
      expect(s).toContain('Everyone else is skipped: it does not appear in their app inbox and their phone is not alerted.');
      expect(s).not.toMatch(/still (see|get)/);
    }
    const a = confirmText('advisories', 'Water interruption', 'the whole LGU', ' on 5 Oct 2026, 8:00 AM');
    expect(a).toBe(
      '"Water interruption" goes on 5 Oct 2026, 8:00 AM to the app inbox of every resident with an app account in the whole LGU. Residents who turned off General advisories in the app still get it in their inbox, but their phone is not alerted.',
    );
  });
  it('writes Reached from the server progress: reached, skipped for the opt-in channel, failed', () => {
    const sent = (o: Partial<Broadcast>, p: Partial<BroadcastProgress>) =>
      b({ status: 'Sent', recipients: p.sent ?? 0, delivery: {}, progress: pr({ status: 'done', ...p }), ...o });
    expect(reachedText(sent({ category: 'balita' }, { total: 11, sent: 1, skipped: 10 }))).toBe(
      '1 resident reached · 10 skipped (Balita notices off)',
    );
    expect(reachedText(sent({ category: 'events' }, { total: 11, sent: 0, skipped: 11 }))).toBe(
      '0 residents reached · 11 skipped (Events notices off)',
    );
    expect(reachedText(sent({ category: 'advisories' }, { total: 11, sent: 11 }))).toBe('11 residents reached');
    expect(reachedText(sent({ category: 'advisories' }, { total: 12, sent: 9, skipped: 1, failed: 2 }))).toBe(
      '9 residents reached · 1 skipped (opted out) · 2 failed',
    );
    // An older reply without progress still says how many were reached.
    expect(reachedText(b({ status: 'Sent', category: 'balita', recipients: 4, delivery: {} }))).toBe('4 residents reached');
    expect(phoneText({ sent: 3, no_device: 3, muted: 2, failed: 0 })).toBe('3 sent to a phone, 3 have no phone, 2 phone alert turned off');
  });
  it('backs off from 2 s to 30 s and resets when a count moves', () => {
    expect(nextDelay(POLL_MIN, false)).toBe(4000);
    expect(nextDelay(16000, false)).toBe(POLL_MAX);
    expect(nextDelay(POLL_MAX, false)).toBe(POLL_MAX);
    expect(nextDelay(16000, true)).toBe(POLL_MIN);
  });
  it('reads and writes Manila time', () => {
    expect(manilaToIso('2026-10-05T08:00')).toBe('2026-10-05T00:00:00.000Z');
    expect(dateTime('2026-10-05T00:00:00.000Z')).toBe('5 Oct 2026, 8:00 AM');
  });
});

describe('A5 broadcasts and delivery log (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let fa: ReturnType<typeof fakeAdmin>;
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
    fa = fakeAdmin(api);
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    vi.useRealTimers();
  });
  /**
   * The page polls every 2 s or more. These tests run its timers on a fake clock that also moves with real time (so
   * `until` keeps working), and jump the clock a poll at a time instead of waiting seconds for it.
   */
  const fakeClock = () =>
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'], shouldAdvanceTime: true });
  async function open(url: string) {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean, ms?: number) => until(ready, () => harness.detectChanges(), ms);
    /** Waits for a condition, moving the fake clock one shortest poll interval at a time. */
    const poll = async (ready: () => boolean) =>
      until(ready, () => {
        vi.advanceTimersByTime(POLL_MIN);
        harness.detectChanges();
      });
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const click = (label: string, sel = 'button') => {
      const b = Array.from(body.querySelectorAll<HTMLElement>(sel)).find((x) => x.textContent!.trim() === label);
      if (!b) throw new Error('No button ' + label);
      b.click();
      harness.detectChanges();
    };
    const type = (label: string, v: string) => {
      const el = Array.from(body.querySelectorAll('label'))
        .find((l) => l.textContent!.includes(label))!
        .querySelector<HTMLInputElement>('input, textarea')!;
      el.value = v;
      el.dispatchEvent(new Event('input'));
      harness.detectChanges();
    };
    return { body, settle, poll, text, click, type };
  }
  const gets = () => api.calls.filter((c) => c.path === '/staff/broadcasts' && c.method === 'GET').length;
  const oneGets = (id?: string) =>
    api.calls.filter((c) => c.method === 'GET' && (id ? c.path === '/staff/broadcasts/' + id : /^\/staff\/broadcasts\/[^/]+$/.test(c.path)))
      .length;
  const row = (o: Record<string, unknown>) => ({
    title: 'Notice',
    body: 'Text.',
    category: 'advisories',
    level: 'info',
    audience_barangays: [],
    audience: 'Whole LGU',
    status: 'Scheduled',
    sent_at: null,
    recipients: 0,
    created_by: 'Super Admin',
    created_at: '2026-10-04T00:00:00.000Z',
    delivery: {},
    ...o,
  });

  it('lets the time and the buttons wrap, so the Delivery log buttons are not cut off at 1024 wide (dash-24)', async () => {
    api.on(
      (c) =>
        c.path === '/staff/broadcasts' && c.method === 'GET'
          ? { status: 200, body: { items: [row({ id: 'b1', scheduled_at: '2099-01-01T00:00:00.000Z' })] } }
          : undefined,
      true,
    );
    const { body, settle } = await open('/notifications/broadcasts');
    await settle(() => !!body.querySelector('.scroll-x tbody tr'));
    const cells = [...body.querySelectorAll<HTMLElement>('.scroll-x tbody tr td')];
    expect(cells[3].textContent).toContain('Goes out');
    expect(cells[3].classList.contains('nowrap')).toBe(false);
    expect(cells[5].querySelector('.wrap')!.textContent!.replace(/\s+/g, ' ')).toMatch(/Delivery log ?Cancel/);
    expect(cells[5].classList.contains('nowrap')).toBe(false);
  });

  it('sends after the confirm, polls while it is sending, and stops once it is Sent', async () => {
    fakeClock();
    const { body, settle, poll, text, click, type } = await open('/notifications/broadcasts');
    await settle(() => text().includes('No broadcasts yet.'));
    click('+ New broadcast');
    type('Title', 'Water interruption');
    type('Message', 'No water in Tawad from 1 to 5 PM.');
    click('Send broadcast');
    expect(api.calls.some((c) => c.path === '/staff/broadcasts' && c.method === 'POST')).toBe(false);
    click('Send now', '[role=alertdialog] button');
    await settle(() => text().includes('Sending. The list shows'));
    expect(api.calls.find((c) => c.path === '/staff/broadcasts' && c.method === 'POST')!.body).toEqual({
      title: 'Water interruption',
      body: 'No water in Tawad from 1 to 5 PM.',
      category: 'advisories',
      level: 'info',
      audience_barangays: [],
    });
    expect(body.querySelector('td .pill')!.textContent!.trim()).toBe('Sending');
    expect(text()).toContain('Waiting to start'); // from the create reply, without reading the list again
    expect(gets()).toBe(1);
    expect(text()).toContain('the list updates by itself');
    await poll(() => text().includes('33% · 2 of 6 done'));
    await poll(() => body.querySelector('td .pill')?.textContent?.trim() === 'Sent');
    expect(text()).toMatch(/6 residents reacheds*Phones: 3 sent to a phone, 3 have no phone/);
    expect(gets()).toBe(1); // only the single GET while sending
    const after = oneGets();
    expect(after).toBe(3);
    // Polling stopped: even the longest backoff passes, twice over, with no further read.
    await vi.advanceTimersByTimeAsync(POLL_MAX * 2);
    expect(oneGets()).toBe(after);
    expect(text()).not.toContain('the list updates by itself');
    // dash-26: the green bar says it is sent. dash-22: the title opens what was sent. dash-09: a new one starts empty.
    expect(text()).toContain('Sent: "Water interruption".');
    click('Water interruption');
    expect(text()).toContain('No water in Tawad from 1 to 5 PM.');
    click('+ New broadcast');
    // The Title box is a text area that grows with its text (owner, 27 Dec 2026).
    expect(body.querySelector<HTMLTextAreaElement>('[role=dialog] textarea[maxlength="120"]')!.value).toBe('');
  });

  it('while one is sending, re-reads only that one with its own GET, not the list or the finished and later ones', async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    fa.broadcasts.push(
      row({ id: 'bc-go', title: 'Going out now', scheduled_at: past }),
      row({
        id: 'bc-done',
        title: 'Already sent',
        status: 'Sent',
        scheduled_at: past,
        sent_at: past,
        recipients: 4,
        delivery: { sent: 4 },
      }),
      row({ id: 'bc-later', title: 'Next year', scheduled_at: '2099-01-01T00:00:00.000Z' }),
    );
    fakeClock();
    const { settle, poll, text } = await open('/notifications/broadcasts');
    await settle(() => text().includes('Next year') && text().includes('33% · 2 of 6 done'));
    expect(gets()).toBe(1);
    await poll(() => oneGets('bc-go') > 0);
    expect(oneGets()).toBe(oneGets('bc-go'));
    expect(gets()).toBe(1);
    await poll(() => text().includes('66% · 4 of 6 done'));
  });

  it('confirms a Balita broadcast with the opt-in wording and an advisory with the inbox wording', async () => {
    const { body, text, click, type } = await open('/notifications/broadcasts');
    click('+ New broadcast');
    type('Title', 'Sample fiesta notice');
    type('Message', 'Synthetic message for a test.');
    expect(text()).toContain('Every resident with an app account gets this in their app inbox.');
    click('Send broadcast');
    let dialog = body.querySelector('[role=alertdialog]')!.textContent!.replace(/\s+/g, ' ');
    expect(dialog).toContain('goes now to the app inbox of every resident with an app account in the whole LGU.');
    click('Cancel', '[role=alertdialog] button');
    const tile = Array.from(body.querySelectorAll<HTMLButtonElement>('[aria-label="Shown under"] button')).find(
      (t) => t.querySelector('b')!.textContent!.trim() === 'Balita',
    )!;
    tile.click();
    click('Send broadcast');
    expect(tile.getAttribute('aria-pressed')).toBe('true');
    dialog = body.querySelector('[role=alertdialog]')!.textContent!.replace(/\s+/g, ' ');
    expect(dialog).toContain(
      'goes now only to residents in the whole LGU who turned on Balita notices in the app. Everyone else is skipped',
    );
    expect(dialog).not.toContain('still see it in their app inbox');
    expect(text()).toContain('Only residents who turned on Balita notices in the app get this.');
  });

  it('cancels a scheduled broadcast only after the red confirm', async () => {
    fa.broadcasts.push({
      id: 'bc-s',
      title: 'Town fiesta',
      body: 'Parade at 8 AM.',
      category: 'events',
      level: 'info',
      audience_barangays: ['Tawad'],
      audience: 'Tawad',
      status: 'Scheduled',
      scheduled_at: '2099-01-01T00:00:00.000Z',
      sent_at: null,
      recipients: 0,
      created_by: 'Super Admin',
      created_at: '2026-10-04T00:00:00.000Z',
      delivery: {},
    });
    const { body, settle, text, click } = await open('/notifications/broadcasts');
    await settle(() => text().includes('Town fiesta'));
    expect(text()).toContain('Not sent yet');
    click('Town fiesta'); // its panel stays open beside the cancel
    click('Cancel');
    expect(body.querySelector('[role=alertdialog] .btn.danger')).not.toBeNull();
    // C24: only one of the two buttons starts with Cancel.
    expect(Array.from(body.querySelectorAll('[role=alertdialog] button')).map((b) => b.textContent!.trim())).toEqual([
      'Keep it',
      'Cancel broadcast',
    ]);
    click('Cancel broadcast', '[role=alertdialog] button');
    await settle(() => text().includes('The broadcast is cancelled.'));
    expect(body.querySelector('td .pill')!.textContent!.trim()).toBe('Cancelled');
    expect(body.querySelector('.read')!.textContent).not.toContain('Goes out');
    // dash-22: Copy to new fills the form with the words and the audience, to be sent now.
    click('Copy to new');
    expect(body.querySelector('.read')).toBeNull();
    click('Send broadcast');
    click('Send now', '[role=alertdialog] button');
    await settle(() => api.calls.some((c) => c.path === '/staff/broadcasts' && c.method === 'POST'));
    expect(api.calls.find((c) => c.path === '/staff/broadcasts' && c.method === 'POST')!.body).toEqual({
      title: 'Town fiesta',
      body: 'Parade at 8 AM.',
      category: 'events',
      level: 'info',
      audience_barangays: ['Tawad'],
    });
  });

  it('pages the whole delivery log ten rows at a time, reads on with the cursor, and finds a resident (QA-03 M6, dash-X03)', async () => {
    const row = (i: number) => ({
      id: 'd' + i,
      at: '2026-11-17T0' + (i % 10) + ':00:00Z',
      status: 'sent',
      transport: 'push',
      provider: 'mock',
      error: null,
      kind: 'broadcast',
      title: 'Sample notice ' + i,
      barangay: 'Tawad',
      broadcast_id: null,
    });
    // As the server: 230 rows, 100 a read, with its cursor; the resident and the request number are named (dash-X03).
    api.on((c) => {
      if (c.path !== '/staff/delivery-log') return undefined;
      const q = new URLSearchParams(c.search);
      const from = Number(q.get('cursor') ?? 0),
        limit = Number(q.get('limit') ?? 100);
      const all = q.get('q')
        ? [{ ...row(7), person: 'Sample Resident 07', reference: 'DOK-2026-0007' }]
        : Array.from({ length: 230 }, (_, i) => row(i));
      const items = all.slice(from, from + limit);
      return {
        status: 200,
        body: {
          summary: { sent: all.length },
          total: all.length,
          next_cursor: from + limit < all.length ? String(from + limit) : null,
          items,
        },
      };
    }, true);
    const reads = () => api.calls.filter((c) => c.path === '/staff/delivery-log').map((c) => new URLSearchParams(c.search));
    const { settle, text, click, body } = await open('/notifications/delivery-log');
    await settle(() => text().includes('Sample notice 0'));
    expect(body.querySelectorAll('tbody tr').length).toBe(10);
    expect(text()).toContain('1–10 of 230');
    expect(text()).not.toContain('Show more');
    const before = reads().length;
    for (let i = 0; i < 9; i++) click('Next');
    expect(text()).toContain('91–100 of 230');
    expect(reads().length).toBe(before); // still inside the first read
    click('Next');
    await settle(() => text().includes('Sample notice 100'));
    expect(text()).toContain('101–110 of 230');
    expect(reads().at(-1)!.get('cursor')).toBe('100');
    click('Sent to a phone · 230');
    await settle(() => text().includes('1–10 of 230'));
    const box = body.querySelector<HTMLInputElement>('app-live-delivery-log .search input')!;
    box.value = 'Sample Resident 07';
    box.dispatchEvent(new Event('change'));
    await settle(() => text().includes('DOK-2026-0007'));
    expect(reads().at(-1)!.get('q')).toBe('Sample Resident 07');
    expect(reads().at(-1)!.get('status')).toBeNull();
    expect(body.querySelector('thead')!.textContent).toContain('Resident');
  });

  it('filters the delivery log by result and by broadcast', async () => {
    const { settle, text, click } = await open('/notifications/delivery-log?broadcast=bc-old');
    await settle(() => text().includes('Water interruption'));
    expect(text()).toContain('Showing one broadcast.');
    expect(text()).not.toContain('Released');
    expect(new URLSearchParams(api.calls.filter((c) => c.path === '/staff/delivery-log').at(-1)!.search).get('broadcast_id')).toBe(
      'bc-old',
    );
    // dash-14: a result chosen for one broadcast is let go when all notifications are shown.
    click('No phone · 0');
    await settle(() => !text().includes('Water interruption'));
    click('Show all notifications', 'a');
    await settle(() => text().includes('Released'));
    expect(text()).toContain('Water interruption');
    click('No phone · 1');
    await settle(() => !text().includes('Water interruption'));
    expect(new URLSearchParams(api.calls.filter((c) => c.path === '/staff/delivery-log').at(-1)!.search).get('status')).toBe('no_device');
  });
});
