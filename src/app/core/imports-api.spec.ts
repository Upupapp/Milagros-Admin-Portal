import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Person, TabGrant } from './access';
import { API_CONFIG } from './api-config';
import { ApiError } from './api-client';
import { tabByKey } from './nav';
import { roleByKey } from './roles';
import { ImportsApi, canImportResidents, canImportSakuna, canImportTulong, canLinkImported, fileToBase64 } from './imports-api';

const BASE = 'http://api.synthetic/api/v1';
const person = (tabs: Person['tabs']): Person => ({
  id: 'syn',
  name: 'Synthetic staff',
  role: 'Synthetic',
  superAdmin: false,
  scope: 'lgu',
  tabs,
});

function setup(
  reply: (url: string, init: RequestInit) => Response = () =>
    new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }),
) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (u, init) => {
    const url = String(u);
    calls.push({ url: url.replace(BASE, ''), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return reply(url, init ?? {});
  });
  TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: BASE } }] });
  return { api: TestBed.inject(ImportsApi), calls };
}

describe('ImportsApi (historical imports)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reads a file as base64 in the browser', async () => {
    expect(await fileToBase64(new Blob(['Last name,First name\nSample,Rosa\n']))).toBe(btoa('Last name,First name\nSample,Rosa\n'));
  });

  it('sends parse, check, start, rows, finish and undo to the server as the contract says', async () => {
    const { api, calls } = setup();
    const file = new File(['Last name\nSample\n'], 'synthetic.csv', { type: 'text/csv' });
    await api.parse('residents', file);
    const mapping = { fields: { last_name: 0 }, values: {} };
    await api.check('tulong_history', mapping, [{ row_no: 2, values: ['Sample'], choice: { link_to: 'none' } }]);
    await api.check('evacuees', mapping, [{ row_no: 2, values: ['Sample'] }], { event_id: 'd-1' });
    await api.start({ client_uuid: 'u-1', kind: 'residents', filename: 'synthetic.csv', columns: ['Last name'], mapping });
    await api.saveRows('imp-1', [{ row_no: 2, values: ['Sample'] }]);
    await api.finish('imp-1');
    await api.undo('imp-1', 'Wrong file', 3);
    await api.list({ kind: 'residents', limit: 20 });
    await api.rows('imp-1', { outcome: 'failed', limit: 50 });
    await api.linkResident('req-1', 4, 'acc-1');
    expect(calls.map((c) => c.method + ' ' + c.url)).toEqual([
      'POST /staff/imports/residents/parse',
      'POST /staff/imports/tulong_history/check',
      'POST /staff/imports/evacuees/check',
      'POST /staff/imports',
      'POST /staff/imports/imp-1/rows',
      'POST /staff/imports/imp-1/finish',
      'POST /staff/imports/imp-1/undo',
      'GET /staff/imports?kind=residents&limit=20',
      'GET /staff/imports/imp-1/rows?outcome=failed&limit=50',
      'POST /staff/requests/req-1/link-resident',
    ]);
    expect(calls[0].body).toEqual({ filename: 'synthetic.csv', content_base64: btoa('Last name\nSample\n') });
    expect(calls[1].body).toEqual({ mapping, rows: [{ row_no: 2, values: ['Sample'], choice: { link_to: 'none' } }] });
    expect(calls[2].body).toEqual({ mapping, rows: [{ row_no: 2, values: ['Sample'] }], context: { event_id: 'd-1' } });
    expect(calls[6].body).toEqual({ reason: 'Wrong file', expected_version: 3 });
    expect(calls[9].body).toEqual({ expected_version: 4, account_id: 'acc-1' });
  });

  it('downloads the template and the failed rows as files, and reads refusals by code', async () => {
    const { api, calls } = setup((url) =>
      url.endsWith('/check')
        ? new Response(JSON.stringify({ error: { code: 'MAPPING_INCOMPLETE', message: 'Choose the file’s column for Barangay.' } }), {
            status: 400,
            headers: { 'content-type': 'application/json' },
          })
        : new Response('a,b\n', {
            status: 200,
            headers: { 'content-disposition': 'attachment; filename="milagros-import-imp-2026-0001-failed-2026-11-09.csv"' },
          }),
    );
    const t = await api.template('tulong_history');
    const f = await api.rowsCsv('imp-1');
    expect(calls.map((c) => c.url)).toEqual(['/staff/imports/tulong_history/template', '/staff/imports/imp-1/rows.csv?outcome=failed']);
    // Read the bytes rather than check `instanceof Blob`: fetch's Blob and the test DOM's Blob can come from different realms.
    expect(await t.blob.text()).toBe('a,b\n');
    expect(f.headers.get('content-disposition')).toContain('milagros-import-imp-2026-0001-failed-2026-11-09.csv');
    const e = await api.check('residents', { fields: {} }, [{ row_no: 2, values: [] }]).catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).code).toBe('MAPPING_INCOMPLETE');
  });

  it('shows the imports only to people with the import action on the area', () => {
    const sa: Person = { ...person({}), superAdmin: true };
    expect([canImportResidents, canImportTulong, canImportSakuna].map((f) => f(sa))).toEqual([true, true, true]);
    const registry = person({ residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View', 'Import residents'] } } });
    expect(canImportResidents(registry)).toBe(true);
    expect(canImportResidents(person({ residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View'] } } }))).toBe(
      false,
    );
    const mswdo = person({
      tulong: { subs: ['applications'], items: { 'Medical AICS': ['View', 'Import past records'], 'Burial AICS': ['View'] } },
    });
    expect(canImportTulong(mswdo)).toBe(true);
    expect(canLinkImported(mswdo, 'Medical AICS')).toBe(true);
    expect(canLinkImported(mswdo, 'Burial AICS')).toBe(false);
    expect(canImportTulong(person({ tulong: { subs: [], items: { 'Medical AICS': ['View', 'Import past records'] } } }))).toBe(false);
    expect(
      canImportSakuna(
        person({
          sakuna: { subs: ['reports-and-executive'], items: { 'Reports & executive': ['View', 'Manage disasters', 'Import records'] } },
        }),
      ),
    ).toBe(true);
    expect(
      canImportSakuna(
        person({ sakuna: { subs: ['reports-and-executive'], items: { 'Reports & executive': ['View', 'Manage disasters'] } } }),
      ),
    ).toBe(false);
    // Imports QA (24 Nov 2026): the server's rule exactly: Import records and View on Reports & executive, its sub function open.
    for (const sakuna of <TabGrant[]>[
      { subs: ['centre-profiles'], items: { 'Centre profiles': ['View', 'Import records'] } },
      { subs: ['reports-and-executive'], items: { 'Reports & executive': ['Import records'] } },
      { subs: [], items: { 'Reports & executive': ['View', 'Import records'] } },
      {
        subs: ['reports-and-executive', 'centre-profiles'],
        items: { 'Reports & executive': ['View'], 'Centre profiles': ['Import records'] },
      },
    ])
      expect(canImportSakuna(person({ sakuna }))).toBe(false);
  });

  it('D4 (25 Dec 2026): someone limited to some barangays never imports: an upload covers every barangay', () => {
    const tabs: Person['tabs'] = {
      residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View', 'Import residents'] } },
      tulong: { subs: ['applications'], items: { 'Medical AICS': ['View', 'Import past records'] } },
      sakuna: { subs: ['reports-and-executive'], items: { 'Reports & executive': ['View', 'Import records'] } },
    };
    const may = (scope: Person['scope']) =>
      [canImportResidents, canImportTulong, canImportSakuna].map((f) => f({ ...person(tabs), scope }));
    expect(may('lgu')).toEqual([true, true, true]);
    expect(may(['Tawad', 'Bacolod'])).toEqual([false, false, false]);
    expect(may([])).toEqual([false, false, false]);
    // Linking a record that is already in stays with its programme's action, as before.
    expect(canLinkImported({ ...person(tabs), scope: ['Tawad'] }, 'Medical AICS')).toBe(true);
  });

  it('adds the import actions to the catalog and gives them to the MSWDO head and the whole MDRRMO', () => {
    expect(tabByKey('residents')!.actions).toContain('Import residents');
    expect(tabByKey('tulong')!.actions).toContain('Import past records');
    expect(tabByKey('sakuna')!.actions).toContain('Import records');
    expect(Object.values(roleByKey('mswdo')!.grant['tulong'].items).every((a) => a.includes('Import past records'))).toBe(true);
    expect(Object.values(roleByKey('mswdo-staff')!.grant['tulong'].items).some((a) => a.includes('Import past records'))).toBe(false);
    expect(roleByKey('mdrrmo')!.grant['sakuna'].items['Reports & executive']).toContain('Import records');
    // Owner, 15 Dec 2026: the MDRRMO has all of Sakuna, and importing is not a deciding action, so its staff import too.
    expect(roleByKey('mdrrmo-staff')!.grant['sakuna'].items['Reports & executive']).toContain('Import records');
  });
});
