import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import { DamageApi, emptyDamageContent } from './damage-api';

afterEach(() => vi.unstubAllGlobals());
function setup() {
  TestBed.configureTestingModule({
    providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } }],
  });
  return { api: TestBed.inject(DamageApi), client: TestBed.inject(ApiClient) };
}
const body = {
  client_uuid: 'synthetic-damage-original',
  event_id: 'synthetic-event',
  barangay_id: 'synthetic-barangay',
  office_id: 'synthetic-office',
  data: { ...emptyDamageContent(), source: 'SYNTHETIC actor-a reviewed damage' },
};

it.each(['create', 'save'] as const)('does not replay reviewed damage %s under a changed actor after 401', async (kind) => {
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
  await expect(
    kind === 'create' ? api.create(body) : api.save('assessment', { client_uuid: body.client_uuid, expected_version: 1, data: body.data }),
  ).rejects.toMatchObject({ status: 401 });
  expect(requests).toHaveLength(1);
  expect(client.refreshSession).not.toHaveBeenCalled();
});

it.each(['create', 'save'] as const)(
  'does not dispatch reviewed damage %s when actor changes during pre-dispatch refresh',
  async (kind) => {
    const { api, client } = setup();
    let actor = 'actor-a';
    let finish!: (ok: boolean) => void;
    client.token = () => actor;
    client.tokenExpiring = () => true;
    client.refreshSession = () => new Promise((resolve) => (finish = resolve));
    const fetch = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetch);
    const send = api.create.bind(api) as (b: typeof body, guard?: () => boolean) => Promise<unknown>;
    const save = api.save.bind(api) as (
      id: string,
      b: { client_uuid: string; expected_version: number; data: typeof body.data },
      guard?: () => boolean,
    ) => Promise<unknown>;
    const request =
      kind === 'create'
        ? send(body, () => actor === 'actor-a')
        : save('assessment', { client_uuid: body.client_uuid, expected_version: 1, data: body.data }, () => actor === 'actor-a');
    actor = 'actor-b';
    finish(true);
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).not.toHaveBeenCalled();
  },
);
