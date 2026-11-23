import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import { DamageApi } from './damage-api';

afterEach(() => vi.unstubAllGlobals());
function setup() {
  TestBed.configureTestingModule({
    providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } }],
  });
  return { api: TestBed.inject(DamageApi), client: TestBed.inject(ApiClient) };
}
const body = { client_uuid: 'synthetic-submit-original', expected_version: 2, source: 'SYNTHETIC reviewed submission' };
function send(api: DamageApi, kind: 'upload' | 'submit', guard?: () => boolean) {
  return kind === 'upload'
    ? (api.upload.bind(api) as (file: File, guard?: () => boolean) => Promise<unknown>)(
        new File(['SYNTHETIC ONLY'], 'synthetic.txt'),
        guard,
      )
    : (api.command.bind(api) as (id: string, kind: 'submit', b: typeof body, guard?: () => boolean) => Promise<unknown>)(
        'assessment',
        'submit',
        body,
        guard,
      );
}

it.each(['upload', 'submit'] as const)('does not replay reviewed damage %s under a changed actor after 401', async (kind) => {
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
  await expect(send(api, kind)).rejects.toMatchObject({ status: 401 });
  expect(requests).toHaveLength(1);
  expect(client.refreshSession).not.toHaveBeenCalled();
});

it.each(['upload', 'submit'] as const)(
  'does not dispatch reviewed damage %s after actor changes during pre-dispatch refresh',
  async (kind) => {
    const { api, client } = setup();
    let actor = 'actor-a';
    let finish!: (ok: boolean) => void;
    client.token = () => actor;
    client.tokenExpiring = () => true;
    client.refreshSession = () => new Promise((resolve) => (finish = resolve));
    const fetch = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetch);
    const request = send(api, kind, () => actor === 'actor-a');
    actor = 'actor-b';
    finish(true);
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).not.toHaveBeenCalled();
  },
);
