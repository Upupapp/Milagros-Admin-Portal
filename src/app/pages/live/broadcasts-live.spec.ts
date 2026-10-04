import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { fakeBackend } from '../../../testing/fake-api';
import { fakeAdmin } from '../../../testing/fake-admin';
import { until } from '../../../testing/until';
import { Broadcast, POLL_MAX, POLL_MIN, manilaDateTime, manilaToIso, nextDelay, phaseOf } from './broadcasts-live';

describe('broadcast helpers', () => {
  const b = (o: Partial<Broadcast>) => ({ status: 'Scheduled', scheduled_at: '2026-10-04T12:00:00.000Z', ...o }) as Broadcast;
  it('shows a Scheduled broadcast past its time as Sending (no chunk progress on the server)', () => {
    expect(phaseOf(b({}), Date.parse('2026-10-04T12:00:01Z'))).toBe('Sending');
    expect(phaseOf(b({}), Date.parse('2026-10-04T11:59:00Z'))).toBe('Scheduled');
    expect(phaseOf(b({ status: 'Sent' }))).toBe('Sent');
  });
  it('backs off from 2 s to 30 s and resets when a count moves', () => {
    expect(nextDelay(POLL_MIN, false)).toBe(4000);
    expect(nextDelay(16000, false)).toBe(POLL_MAX);
    expect(nextDelay(POLL_MAX, false)).toBe(POLL_MAX);
    expect(nextDelay(16000, true)).toBe(POLL_MIN);
  });
  it('reads and writes Manila time', () => {
    expect(manilaToIso('2026-10-05T08:00')).toBe('2026-10-05T00:00:00.000Z');
    expect(manilaDateTime('2026-10-05T00:00:00.000Z')).toBe('5 Oct 2026, 8:00 AM');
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
  });
  async function open(url: string) {
    TestBed.configureTestingModule({ providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }] });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = async (ready: () => boolean, ms?: number) => until(ready, () => harness.detectChanges(), ms);
    const text = () => body.textContent!.replace(/\s+/g, ' ');
    const click = (label: string, sel = 'button') => {
      const b = Array.from(body.querySelectorAll<HTMLElement>(sel)).find((x) => x.textContent!.trim() === label);
      if (!b) throw new Error('No button ' + label);
      b.click();
      harness.detectChanges();
    };
    const type = (label: string, v: string) => {
      const el = Array.from(body.querySelectorAll('label')).find((l) => l.textContent!.includes(label))!.querySelector<HTMLInputElement>('input, textarea')!;
      el.value = v;
      el.dispatchEvent(new Event('input'));
      harness.detectChanges();
    };
    return { body, settle, text, click, type };
  }
  const gets = () => api.calls.filter((c) => c.path === '/staff/broadcasts' && c.method === 'GET').length;

  it('sends after the confirm, polls while it is sending, and stops once it is Sent', async () => {
    const { body, settle, text, click, type } = await open('/notifications/broadcasts');
    await settle(() => text().includes('No broadcasts yet.'));
    type('Title', 'Water interruption');
    type('Message', 'No water in Tawad from 1 to 5 PM.');
    click('Send…');
    expect(api.calls.some((c) => c.path === '/staff/broadcasts' && c.method === 'POST')).toBe(false);
    click('Send now', '[role=alertdialog] button');
    await settle(() => text().includes('Sending. The list shows'));
    expect(api.calls.find((c) => c.path === '/staff/broadcasts' && c.method === 'POST')!.body).toEqual({ title: 'Water interruption', body: 'No water in Tawad from 1 to 5 PM.', category: 'advisories', level: 'info', audience_barangays: [] });
    expect(body.querySelector('td .pill')!.textContent!.trim()).toBe('Sending');
    expect(text()).toContain('the list updates by itself');
    await settle(() => body.querySelector('td .pill')?.textContent?.trim() === 'Sent', 15000);
    expect(text()).toContain('6 residents · 3 sent to a phone, 3 no phone registered');
    const after = gets();
    await new Promise((r) => setTimeout(r, POLL_MIN + 500));
    expect(gets()).toBe(after); // polling stopped
    expect(text()).not.toContain('the list updates by itself');
  }, 30000);

  it('cancels a scheduled broadcast only after the red confirm', async () => {
    fa.broadcasts.push({ id: 'bc-s', title: 'Town fiesta', body: 'Parade at 8 AM.', category: 'events', level: 'info', audience_barangays: ['Tawad'], audience: 'Tawad', status: 'Scheduled', scheduled_at: '2099-01-01T00:00:00.000Z', sent_at: null, recipients: 0, created_by: 'Super Admin', created_at: '2026-10-04T00:00:00.000Z', delivery: {} });
    const { body, settle, text, click } = await open('/notifications/broadcasts');
    await settle(() => text().includes('Town fiesta'));
    expect(text()).toContain('Not sent yet');
    click('Cancel');
    expect(body.querySelector('[role=alertdialog] .btn.danger')).not.toBeNull();
    click('Cancel broadcast', '[role=alertdialog] button');
    await settle(() => text().includes('The broadcast is cancelled.'));
    expect(body.querySelector('td .pill')!.textContent!.trim()).toBe('Cancelled');
  });

  it('filters the delivery log by result and by broadcast', async () => {
    const { settle, text, click } = await open('/notifications/delivery-log?broadcast=bc-old');
    await settle(() => text().includes('Water interruption'));
    expect(text()).toContain('Showing one broadcast.');
    expect(text()).not.toContain('Released');
    expect(new URLSearchParams(api.calls.filter((c) => c.path === '/staff/delivery-log').at(-1)!.search).get('broadcast_id')).toBe('bc-old');
    click('Show all notifications', 'a');
    await settle(() => text().includes('Released'));
    click('No phone registered · 1');
    await settle(() => !text().includes('Water interruption'));
    expect(new URLSearchParams(api.calls.filter((c) => c.path === '/staff/delivery-log').at(-1)!.search).get('status')).toBe('no_device');
  });
});
