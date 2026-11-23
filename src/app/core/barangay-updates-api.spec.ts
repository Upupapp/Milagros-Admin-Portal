import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_CONFIG } from './api-config';
import { ApiError } from './api-client';
import { BarangayUpdatesApi, SUBMIT_LABELS, updateProblem } from './barangay-updates-api';

function setup() {
  TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }] });
  const sent: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return new Response(JSON.stringify({ items: [], next_cursor: null, counts: { all: 0, born: 0, died: 0, moved_in: 0, moved_out: 0 } }), {
      headers: { 'content-type': 'application/json' },
    });
  });
  return { api: TestBed.inject(BarangayUpdatesApi), sent };
}

describe('barangay updates client (Sakuna step 7)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists with the status, kind, barangay and cursor, leaving out what is not set', async () => {
    const { api, sent } = setup();
    await api.list({ status: 'Pending Review', kind: 'died', barangay_id: 'brgy-1', cursor: 'c2', limit: 20 });
    const u = new URL(sent[0].url);
    expect(u.pathname).toBe('/api/v1/staff/barangay-updates');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      status: 'Pending Review',
      kind: 'died',
      barangay_id: 'brgy-1',
      cursor: 'c2',
      limit: '20',
    });
    await api.list({});
    expect(new URL(sent[1].url).search).toBe('');
  });

  it('reads one update, its proof bytes, and searches people and families in a barangay', async () => {
    const { api, sent } = setup();
    await api.get('u-1');
    await api.proof('u-1', 'f-1');
    await api.people('brgy-1', 'synthetic');
    await api.families('brgy-1', '');
    expect(sent.map((s) => new URL(s.url).pathname + new URL(s.url).search)).toEqual([
      '/api/v1/staff/barangay-updates/u-1',
      '/api/v1/staff/barangay-updates/u-1/proof/f-1',
      '/api/v1/staff/barangay-updates/people?barangay_id=brgy-1&q=synthetic',
      '/api/v1/staff/barangay-updates/families?barangay_id=brgy-1',
    ]);
    expect(new Headers(sent[1].init.headers).get('accept')).toBe('application/octet-stream');
  });

  it('sends an update and a decision as JSON, and uploads proof with its purpose', async () => {
    const { api, sent } = setup();
    const body = {
      client_uuid: '00000000-0000-4000-8000-000000000001',
      kind: 'died' as const,
      barangay_id: 'brgy-1',
      event_on: '2026-11-18',
      person: { kind: 'member' as const, id: 'm-1' },
      proof_kind: 'death_certificate' as const,
      proof_file_ids: ['f-1'],
    };
    await api.submit(body);
    await api.decide('u-1', { expected_version: 2, decision: 'reject', reason: 'Synthetic reason' });
    await api.upload(new File(['SYNTHETIC'], 'synthetic.pdf', { type: 'application/pdf' }));
    expect(sent[0].init.method).toBe('POST');
    expect(JSON.parse(sent[0].init.body as string)).toEqual(body);
    expect(new URL(sent[1].url).pathname).toBe('/api/v1/staff/barangay-updates/u-1/decision');
    expect(JSON.parse(sent[1].init.body as string)).toEqual({ expected_version: 2, decision: 'reject', reason: 'Synthetic reason' });
    expect(sent[2].url).toBe('http://api.test/api/v1/files?purpose=barangay_update_proof');
    expect(((sent[2].init.body as FormData).get('file') as File).name).toBe('synthetic.pdf');
  });

  it('says refusals plainly: the server sentence for a missing action, field labels for a form problem', () => {
    expect(
      updateProblem(
        new ApiError(403, 'MISSING_ACTION', 'Deciding a death needs the Approve births and deaths action (the Civil Registrar’s office).'),
      ),
    ).toContain('Approve births and deaths');
    expect(updateProblem(new ApiError(400, 'PROOF_REQUIRED', 'Attach the registered death certificate (Municipal Form 103).'))).toBe(
      'Attach the registered death certificate (Municipal Form 103).',
    );
    expect(
      updateProblem(
        new ApiError(400, 'VALIDATION_FAILED', 'bad', [{ path: '/moved_to', message: 'Say where the person moved to.' }]),
        SUBMIT_LABELS,
      ),
    ).toContain('Moved to: say where the person moved to.');
  });
});
