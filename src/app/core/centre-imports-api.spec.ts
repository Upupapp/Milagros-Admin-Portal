import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { CentreImportsApi } from './centre-imports-api';
describe('S05-A2 transport binding', () => {
  afterEach(() => vi.unstubAllGlobals());
  function setup() {
    TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }] });
    return TestBed.inject(CentreImportsApi);
  }
  it('sends preview source only in private POST body and commits exact one-row decision/UUID', async () => {
    const api = setup(),
      calls: { url: string; body: unknown; method: string | undefined }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, body: init.body ? JSON.parse(init.body as string) : null, method: init.method });
      return new Response('{}');
    });
    await api.preview('job', 'private CSV');
    const command = { client_uuid: 'uuid', row_token: 'private-ticket', decision: 'Update' as const, confirmed_update: true };
    await api.commit('job', '2', command);
    expect(calls).toEqual([
      { url: 'http://api.test/api/v1/staff/centre-import-preview', body: { job_id: 'job', csv: 'private CSV' }, method: 'POST' },
      { url: 'http://api.test/api/v1/staff/centre-imports/job/rows/2', body: command, method: 'POST' },
    ]);
    expect(calls.every((c) => !c.url.includes('private'))).toBe(true);
  });
  it('uses bounded explicit result paging and never converts an HTTP failure to Saved', async () => {
    const api = setup();
    const paths: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      paths.push(url);
      return new Response('{"error":{"code":"CENTRE_IMPORT_RESULT_EXPIRED","message":"Reconcile canonical records"}}', { status: 409 });
    });
    await expect(api.results('job', 'cursor')).rejects.toMatchObject({ status: 409, code: 'CENTRE_IMPORT_RESULT_EXPIRED' });
    expect(paths).toEqual(['http://api.test/api/v1/staff/centre-imports/job?limit=50&cursor=cursor']);
  });
  it('sends several rows in one batch request, each with its key and its own decision and UUID', async () => {
    const api = setup(),
      calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(init.body as string) });
      return new Response('{"job_id":"job","items":[]}');
    });
    const rows = [
      { key: '1', client_uuid: 'u1', row_token: 't1', decision: 'Create' as const, confirmed_update: false },
      { key: '2', client_uuid: 'u2', row_token: 't2', decision: 'Skip' as const, confirmed_update: false },
    ];
    await api.commitRows('job', rows);
    expect(calls).toEqual([{ url: 'http://api.test/api/v1/staff/centre-imports/job/rows', body: { rows } }]);
  });
});
