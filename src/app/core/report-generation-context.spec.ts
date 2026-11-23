import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import { ExecutiveApi, ExecutiveParams } from './executive-api';
afterEach(() => vi.unstubAllGlobals());
const params: ExecutiveParams = {
  kind: 'damage',
  event_id: 'event',
  office_ids: ['office'],
  barangay_ids: ['barangay'],
  from: '2026-11-03T00:00:00Z',
  through: '2026-11-03T13:00:00Z',
  cutoff: null,
};
function setup() {
  TestBed.configureTestingModule({
    providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } }],
  });
  return { api: TestBed.inject(ExecutiveApi), client: TestBed.inject(ApiClient) };
}
it('does not replay report generation under a changed actor after 401', async () => {
  const { api, client } = setup();
  let token = 'actor-a';
  client.token = () => token;
  client.refreshSession = vi.fn(async () => {
    token = 'actor-b';
    return true;
  });
  const requests: RequestInit[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      requests.push(init);
      return requests.length === 1
        ? new Response(JSON.stringify({ error: { code: 'TOKEN_EXPIRED', message: 'expired' } }), { status: 401 })
        : new Response('{}');
    }),
  );
  await expect(api.generate(params, 'synthetic-original')).rejects.toMatchObject({ status: 401 });
  expect(requests).toHaveLength(1);
  expect(client.refreshSession).not.toHaveBeenCalled();
});
it('does not dispatch generation when the reviewed actor changes during pre-dispatch refresh', async () => {
  const { api, client } = setup();
  let actor = 'actor-a';
  let finish!: (ok: boolean) => void;
  client.token = () => actor;
  client.tokenExpiring = () => true;
  client.refreshSession = () => new Promise((resolve) => (finish = resolve));
  const fetch = vi.fn().mockResolvedValue(new Response('{}'));
  vi.stubGlobal('fetch', fetch);
  const request = (api.generate as (p: ExecutiveParams, k: string, g?: () => boolean) => Promise<unknown>).call(
    api,
    params,
    'synthetic-original',
    () => actor === 'actor-a',
  );
  actor = 'actor-b';
  finish(true);
  await expect(request).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetch).not.toHaveBeenCalled();
});
