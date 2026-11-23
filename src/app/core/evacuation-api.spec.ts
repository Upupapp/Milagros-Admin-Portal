import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { EvacuationApi } from './evacuation-api';
import { ApiClient } from './api-client';
describe('Independent S06 transport boundaries', () => {
  afterEach(() => vi.unstubAllGlobals());
  function setup() {
    TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }] });
    return TestBed.inject(EvacuationApi);
  }
  it('maps assistance to supported private/safe fields without silently sending local member/relief/source claims', async () => {
    const api = setup();
    let sent: unknown;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string);
      return new Response('{}');
    });
    const fields = {
      kind: 'Administrative support',
      provider: 'Synthetic provider',
      occurred_at: '2026-10-16T00:00:00Z',
      follow_up: 'Recheck',
      citizen_summary: 'Safe summary',
      private_note: 'Private note',
      member_ids: ['local-member'],
      relief_ref: 'unverified-stock',
      source: 'local-only',
    };
    await api.recordAssistance('family', fields, { client_uuid: 'stable-uuid', expected_version: 2 });
    expect(sent).toEqual({
      client_uuid: 'stable-uuid',
      expected_version: 2,
      fields: {
        kind: fields.kind,
        provider: fields.provider,
        occurred_at: fields.occurred_at,
        follow_up: fields.follow_up,
        citizen_summary: fields.citizen_summary,
        private_note: fields.private_note,
      },
    });
  });
  it('propagates withheld authority as unavailable without substituting an empty historical success', async () => {
    const api = setup(),
      requests: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      requests.push(url);
      return new Response('{"error":{"code":"EVAC_CENTRE_AUTHORITY_UNAVAILABLE","message":"Unavailable"}}', { status: 503 });
    });
    await expect(api.history('family', 'cursor')).rejects.toMatchObject({ status: 503, code: 'EVAC_CENTRE_AUTHORITY_UNAVAILABLE' });
    expect(requests).toEqual(['http://api.test/api/v1/staff/evacuation-families/family/history?limit=25&cursor=cursor']);
  });
  it('does not refresh or redispatch registry or assistance writes after an unauthorized response', async () => {
    const api = setup(),
      client = TestBed.inject(ApiClient),
      fetcher = vi
        .fn()
        .mockImplementation(async () => new Response('{"error":{"code":"TOKEN_EXPIRED","message":"Expired"}}', { status: 401 }));
    client.token = () => 'generated-expired-token';
    client.refreshSession = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('fetch', fetcher);
    const calls = [
      () => api.register('family', 'office', 'registry-uuid'),
      () =>
        api.recordAssistance(
          'family',
          {
            kind: 'Administrative support',
            provider: 'Generated',
            occurred_at: '2026-10-18T00:00:00Z',
            follow_up: 'Recheck',
            citizen_summary: 'Safe summary',
            private_note: '',
          },
          { client_uuid: 'aid-uuid', expected_version: 1 },
        ),
      () => api.completeAssistance('aid', 'Generated checked follow-up', { client_uuid: 'complete-uuid', expected_version: 1 }),
    ];
    for (const invoke of calls) {
      fetcher.mockClear();
      await expect(invoke()).rejects.toMatchObject({ status: 401 });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(client.refreshSession).not.toHaveBeenCalled();
    }
  });
});
