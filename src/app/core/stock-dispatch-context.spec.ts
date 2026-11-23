import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import { DeclareOpening, ReceiveStock, ReliefStockApi } from './relief-stock-api';

afterEach(() => vi.unstubAllGlobals());
const expired = () => new Response(JSON.stringify({ error: { code: 'TOKEN_EXPIRED', message: 'expired' } }), { status: 401 });
function setup() {
  TestBed.configureTestingModule({
    providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } }],
  });
  return { api: TestBed.inject(ReliefStockApi), client: TestBed.inject(ApiClient) };
}
const body = {
  client_uuid: 'synthetic-original-uuid',
  expected_version: 1,
  expected_item_version: 1,
  fields: {
    quantity: '1',
    damaged: '0',
    condition: 'usable',
    occurred_at: '2026-11-03T00:00:00Z',
    source: 'Synthetic fixture',
    provider: 'Synthetic provider',
    reason: '',
    follow_up: '',
  },
} as ReceiveStock;

it.each(['opening', 'receive'] as const)('does not replay the old %s payload after a 401 refresh changes actor', async (kind) => {
  const { api, client } = setup();
  let token = 'actor-a';
  client.token = () => token;
  client.refreshSession = vi.fn(async () => {
    token = 'actor-b';
    return true;
  });
  const requests: { authorization: string; body: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      requests.push({ authorization: (init.headers as Record<string, string>)['authorization'], body: String(init.body) });
      return requests.length === 1 ? expired() : new Response('{}');
    }),
  );
  await expect(kind === 'receive' ? api.receive('lot', body) : api.opening('lot', body as unknown as DeclareOpening)).rejects.toMatchObject(
    { status: 401 },
  );
  expect(requests).toHaveLength(1);
  expect(requests[0].authorization).toBe('Bearer actor-a');
  expect(client.refreshSession).not.toHaveBeenCalled();
});

it('does not dispatch the retained payload when its actor changes during pre-dispatch refresh', async () => {
  const { api, client } = setup();
  let actor = 'actor-a';
  let finish!: (ok: boolean) => void;
  client.token = () => actor;
  client.tokenExpiring = () => true;
  client.refreshSession = () => new Promise((resolve) => (finish = resolve));
  const fetch = vi.fn().mockResolvedValue(new Response('{}'));
  vi.stubGlobal('fetch', fetch);
  const send = api.receive.bind(api) as (id: string, b: ReceiveStock, guard?: () => boolean) => Promise<unknown>;
  const request = send('lot', body, () => actor === 'actor-a');
  actor = 'actor-b';
  finish(true);
  await expect(request).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetch).not.toHaveBeenCalled();
});
