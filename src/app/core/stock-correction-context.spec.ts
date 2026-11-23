import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import { StockCorrectionApi } from './stock-correction-api';
afterEach(() => vi.unstubAllGlobals());
const body = {
  client_uuid: 'synthetic-original',
  expected_version: 5,
  expected_item_version: 1,
  fields: {
    counted_on_hand: '1',
    occurred_at: '2026-11-03T00:00:00Z',
    source: 'SYNTHETIC software count',
    reason: 'SYNTHETIC count discrepancy',
  },
};
function setup() {
  TestBed.configureTestingModule({
    providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } }],
  });
  return { api: TestBed.inject(StockCorrectionApi), client: TestBed.inject(ApiClient) };
}
it('does not replay a reviewed correction under a changed actor after401', async () => {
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
  await expect(api.correct('lot', body)).rejects.toMatchObject({ status: 401 });
  expect(requests).toHaveLength(1);
  expect(client.refreshSession).not.toHaveBeenCalled();
});
it('does not dispatch correction if reviewed actor changes during pre-dispatch refresh', async () => {
  const { api, client } = setup();
  let actor = 'actor-a';
  let finish!: (ok: boolean) => void;
  client.token = () => actor;
  client.tokenExpiring = () => true;
  client.refreshSession = () => new Promise((resolve) => (finish = resolve));
  const fetch = vi.fn().mockResolvedValue(new Response('{}'));
  vi.stubGlobal('fetch', fetch);
  const request = (api.correct as (lot: string, b: typeof body, g?: () => boolean) => Promise<unknown>).call(
    api,
    'lot',
    body,
    () => actor === 'actor-a',
  );
  actor = 'actor-b';
  finish(true);
  await expect(request).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetch).not.toHaveBeenCalled();
});
