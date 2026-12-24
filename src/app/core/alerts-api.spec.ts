import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient, ApiError } from './api-client';
import { AlertDelivery, AlertsApi, deliveryReason, emptyAlertContent, sendAgainTakes, sentCount, skippedNote } from './alerts-api';
function setup() {
  TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }] });
  return TestBed.inject(AlertsApi);
}
describe('S04 canonical advisory transport', () => {
  it('does not replay publication after a real signed-in 401', async () => {
    const api = setup(),
      client = TestBed.inject(ApiClient);
    let token = 'original',
      calls = 0;
    client.token = () => token;
    client.refreshSession = async () => {
      token = 'renewed';
      return true;
    };
    vi.stubGlobal('fetch', async () => {
      calls++;
      return new Response('{}', { status: 401 });
    });
    await expect(api.decision('a', 'publish', { client_uuid: 'one', expected_version: 3, reason: 'Synthetic' })).rejects.toMatchObject({
      status: 401,
    });
    expect(calls).toBe(1);
  });
  it('rechecks the reviewed command immediately after deferred token refresh', async () => {
    const api = setup(),
      client = TestBed.inject(ApiClient);
    let valid = true,
      release!: (v: boolean) => void,
      calls = 0;
    client.token = () => 'signed';
    client.tokenExpiring = () => true;
    client.refreshSession = () => new Promise<boolean>((r) => (release = r));
    vi.stubGlobal('fetch', async () => {
      calls++;
      return new Response('{}');
    });
    const pending = api.decision('a', 'withdraw', { client_uuid: 'one', expected_version: 3, reason: 'Synthetic' }, () => valid);
    const result = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    valid = false;
    release(true);
    await result;
    expect(calls).toBe(0);
  });
  afterEach(() => vi.unstubAllGlobals());
  it('keeps approval evidence distinct from publication reason and preserves the exact UUID/version', async () => {
    const api = setup(),
      requests: { url: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      requests.push({ url, body: JSON.parse(init.body as string) });
      return new Response('{}');
    });
    const key = { client_uuid: 'stable', expected_version: 7 },
      checks = { audience: true, action: true, equivalence: true } as const;
    await api.approve('advisory', { ...key, checks, source: 'Synthetic review' });
    await api.decision('advisory', 'publish', { ...key, reason: 'Explicit publication' });
    expect(requests[0]).toEqual({
      url: 'http://api.test/api/v1/staff/alert-advisories/advisory/approve',
      body: { ...key, checks, source: 'Synthetic review' },
    });
    expect(requests[1].body).toEqual({ ...key, reason: 'Explicit publication' });
  });
  it('does not convert unavailable provider503 into a queue or delivery success', async () => {
    const api = setup();
    let calls = 0;
    vi.stubGlobal('fetch', async () => {
      calls++;
      return new Response('{"error":{"code":"ADVISORY_PROVIDER_UNAVAILABLE","message":"Unavailable"}}', { status: 503 });
    });
    await expect(api.send('a', { client_uuid: 'key', expected_version: 2, channels: ['sms'] })).rejects.toMatchObject({
      status: 503,
      code: 'ADVISORY_PROVIDER_UNAVAILABLE',
    } satisfies Partial<ApiError>);
    expect(calls).toBe(1);
  });
  it('uses server filters/cursor and an explicit municipality-public content contract', async () => {
    const api = setup();
    let url = '',
      body: unknown;
    vi.stubGlobal('fetch', async (u: string, init: RequestInit) => {
      url = u;
      if (init.body) body = JSON.parse(init.body as string);
      return new Response('{}');
    });
    await api.list({ state: 'Approved', office_id: 'office', cursor: 'page2' });
    expect(new URL(url).searchParams.get('cursor')).toBe('page2');
    expect(new URL(url).searchParams.get('state')).toBe('Approved');
    await api.create({ client_uuid: 'key', content: { ...emptyAlertContent(), audience: 'municipality_public' } });
    expect(body).toMatchObject({ content: { audience: 'municipality_public', community_ids: [] } });
    // Owner (13 Dec 2026): the staff-only sources are no longer sent from a new draft.
    expect(Object.keys((body as { content: object }).content)).not.toEqual(
      expect.arrayContaining(['source_url', 'authority_source', 'assistance_source']),
    );
  });
  it('counts what a send queued: the server’s own number, or the list an older server gives whole (25 Dec 2026)', () => {
    const rows = (n: number) => Array.from({ length: n }, () => ({}) as AlertDelivery);
    expect(sentCount({ queued_count: 1234, deliveries: rows(200) })).toBe(1234);
    expect(sentCount({ queued_count: 0, deliveries: rows(3) })).toBe(0);
    expect(sentCount({ deliveries: rows(3) })).toBe(3);
  });
  it('knows which messages a new send takes up again, and says so in their reason (25 Dec 2026)', () => {
    const takes = (state: AlertDelivery['state'], error: string | null) => sendAgainTakes({ state, error });
    expect(takes('failed', 'SMS_DAILY_CAP_REACHED')).toBe(true);
    expect(takes('cancelled', 'ADVISORY_SENDER_REVOKED')).toBe(true);
    expect(takes('cancelled', 'MISSING_ACTION')).toBe(true);
    // Texted for another resident, out of the audience, or the advisory ended: these stay as they are.
    for (const error of ['SHARED_PHONE', 'LEFT_AUDIENCE', 'Advisory withdrawn or superseded'])
      expect(takes('cancelled', error)).toBe(false);
    expect(takes('failed', 'SEMAPHORE_REJECTED')).toBe(false);
    expect(takes('provider_accepted', null)).toBe(false);
    expect(deliveryReason('SMS_DAILY_CAP_REACHED', true)).toBe(
      'Daily SMS limit reached; nothing was sent. Send again takes it up once the limit starts over at midnight.',
    );
    expect(deliveryReason('MISSING_ACTION', true)).toBe('Not sent: the sender lost access before it went. Send again takes it up.');
    expect(deliveryReason('SMS_NO_VALID_NUMBER', true)).toContain('Once that changes, Send again takes it up.');
    // An older server leaves them out of a new send, so the reason only says what happened.
    expect(deliveryReason('MISSING_ACTION')).toBe('Not sent: the sender lost access before it went.');
    expect(deliveryReason('SMS_DAILY_CAP_REACHED')).toContain('retried tomorrow');
  });
  it('explains Semaphore, daily-cap and skip reasons in plain words (BE-17)', () => {
    expect(deliveryReason(null)).toBe('No failure recorded');
    expect(deliveryReason('SMS_DAILY_CAP_REACHED')).toContain('Daily SMS limit reached');
    expect(deliveryReason('SEMAPHORE_REJECTED:sendername')).toContain('sender name');
    expect(deliveryReason('SEMAPHORE_REJECTED:message,number')).toBe('Semaphore refused the message (text, number); nothing was sent.');
    expect(deliveryReason('SEMAPHORE_REJECTED')).toBe('Semaphore refused the message; nothing was sent.');
    expect(deliveryReason('FIREBASE_SMS_WRITE_REFUSED')).toContain('Firebase refused');
    expect(deliveryReason('Provider outcome uncertain; await authenticated receipt/reconciliation')).toBe(
      'Provider outcome uncertain; await authenticated receipt/reconciliation',
    );
    expect(skippedNote({ missing_phone: 2, invalid_phone: 1 })).toBe(
      'Not sent: no mobile number (2), mobile number is not a PH mobile (1).',
    );
    // FE-31 (BE-24): a shared family phone is texted once; the others read so in the delivery log.
    expect(deliveryReason('SHARED_PHONE')).toBe('Same number as another resident; texted once.');
    expect(skippedNote({ shared_phone: 1 })).toBe('Not sent: same number as another resident; texted once (1).');
    // Owner, 19 Nov 2026: a recipient removed from every targeted audience since publication is not texted again.
    expect(deliveryReason('LEFT_AUDIENCE')).toBe('No longer in this audience; not texted. The advisory stays in their app.');
    expect(skippedNote({ left_audience: 2 })).toBe('Not sent: no longer in this audience; not texted (2).');
    expect(skippedNote({})).toBe('');
    expect(skippedNote({ new_reason: 1 })).toBe('Not sent: new reason (1).');
  });
});
