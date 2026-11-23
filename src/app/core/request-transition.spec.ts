import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import { ServicesApi } from './services-api';
afterEach(() => vi.unstubAllGlobals());
it('never refreshes and replays a rejected request transition', async () => {
  TestBed.configureTestingModule({
    providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } }],
  });
  const client = TestBed.inject(ApiClient),
    api = TestBed.inject(ServicesApi);
  client.token = () => 'old';
  client.refreshSession = vi.fn().mockResolvedValue(true);
  const fetch = vi.fn().mockResolvedValue(new Response('{"error":{"code":"TOKEN_EXPIRED","message":"expired"}}', { status: 401 }));
  vi.stubGlobal('fetch', fetch);
  await expect(api.transition('request', { to: 'Under Verification', version: 7 }, () => true)).rejects.toMatchObject({ status: 401 });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(client.refreshSession).not.toHaveBeenCalled();
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ to: 'Under Verification', version: 7 });
});
it('checks the captured dispatch context before issuing the transition', async () => {
  TestBed.configureTestingModule({
    providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } }],
  });
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  await expect(
    TestBed.inject(ServicesApi).transition('request', { to: 'Under Verification', version: 1 }, () => false),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetch).not.toHaveBeenCalled();
});
