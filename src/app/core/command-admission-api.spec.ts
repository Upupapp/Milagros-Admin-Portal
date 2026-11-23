import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import { AdmissionConfirmation, CommandAdmissionApi } from './command-admission-api';
describe('prospective admission transport', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('uses paired own-source preview parameters and never automatically repeats confirmation after 401', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }] });
    const api = TestBed.inject(CommandAdmissionApi),
      client = TestBed.inject(ApiClient);
    let url = '';
    const fetcher = vi.fn().mockImplementation(async (u: string) => {
      url = u;
      return new Response('{}');
    });
    vi.stubGlobal('fetch', fetcher);
    await api.get('case', { source_contract: 'S06-ARRIVAL-1', original_command_uuid: 'original' });
    const query = new URL(url).searchParams;
    expect(query.get('mode')).toBe('source_preview');
    expect(query.get('source_contract')).toBe('S06-ARRIVAL-1');
    expect(query.get('original_command_uuid')).toBe('original');
    client.token = () => 'expired';
    client.refreshSession = vi.fn().mockResolvedValue(true);
    fetcher.mockImplementation(async () => new Response('{"error":{"code":"TOKEN_EXPIRED"}}', { status: 401 }));
    await expect(
      api.confirm('case', { client_uuid: 'frozen', expected_version: 5, ...({} as AdmissionConfirmation) }),
    ).rejects.toMatchObject({ status: 401 });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(client.refreshSession).not.toHaveBeenCalled();
  });
});
