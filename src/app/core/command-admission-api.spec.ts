import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient } from './api-client';
import {
  AdmissionConfirmation,
  CommandAdmissionApi,
  RecentAdmission,
  admissionReference,
  parseAdmissionReference,
  recentAdmissions,
  rememberAdmission,
  reviewReasonWords,
} from './command-admission-api';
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
  it('S3.18: reads your own admissions since the trip from the incident’s admission sources', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }] });
    const api = TestBed.inject(CommandAdmissionApi);
    let url = '';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (u: string) => {
        url = u;
        return new Response('{"contract":"S03-TRANSPORT-ADMISSION-1","items":[],"complete":true}');
      }),
    );
    const s = await api.sources('case');
    expect(new URL(url).pathname).toBe('/api/v1/staff/command-incidents/case/admission/sources');
    expect(s.complete).toBe(true);
  });
  it('S3.19: says in everyday words why someone can’t approve a transport’s closure', () => {
    expect(reviewReasonWords('MDRRMO_ASSIGNMENT_SUPER_ADMIN')).toBe(
      'A Super Admin can’t hold the MDRRMO assignment, so an MDRRMO officer approves it.',
    );
    expect(reviewReasonWords('INDEPENDENT_ADMISSION_REVIEW_REQUIRED')).toBe(
      'You recorded the center admission, so someone else approves it.',
    );
    expect(reviewReasonWords('NEW_CODE' as never)).toBe('You can’t approve this closure.');
  });
});

// Live test E2.26 (24 Dec 2026): the server has no list of a person's own arrivals, so this browser keeps the newest few.
describe('admission references kept on this computer', () => {
  const uuid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const entry = (n: number, over: Partial<RecentAdmission> = {}): RecentAdmission => ({
    reference: admissionReference('arrival', uuid(n)),
    kind: 'arrival',
    recorded_at: '2026-12-24T02:00:00Z',
    centre_label: 'Sample hall',
    room_label: 'Main room',
    people: 2,
    ...over,
  });
  afterEach(() => localStorage.clear());
  it('forms the reference the admission step reads back', () => {
    expect(admissionReference('arrival', uuid(1))).toBe('ARRIVAL:' + uuid(1));
    expect(admissionReference('transfer', uuid(1))).toBe('TRANSFER:' + uuid(1));
    expect(parseAdmissionReference(admissionReference('transfer', uuid(1)))).toEqual({
      source_contract: 'S06-TRANSFER-1',
      original_command_uuid: uuid(1),
    });
    expect(parseAdmissionReference('ARRIVAL:not-a-uuid')).toBeNull();
  });
  it('keeps the newest eight per person, once each, and never another person’s', () => {
    for (let n = 1; n <= 10; n++) rememberAdmission('person-a', entry(n));
    rememberAdmission('person-a', entry(5, { people: 3 }));
    const kept = recentAdmissions('person-a');
    expect(kept.length).toBe(8);
    expect(kept[0]).toEqual(entry(5, { people: 3 }));
    expect(kept.filter((r) => r.reference === entry(5).reference).length).toBe(1);
    expect(kept.map((r) => r.reference)).not.toContain(entry(1).reference);
    expect(recentAdmissions('person-b')).toEqual([]);
    expect(recentAdmissions(null)).toEqual([]);
    expect(JSON.stringify(kept)).not.toMatch(/name|member/i);
  });
  it('skips a damaged saved list and a bad reference', () => {
    rememberAdmission('person-a', entry(1, { reference: 'OTHER:' + uuid(1) }));
    expect(recentAdmissions('person-a')).toEqual([]);
    localStorage.setItem('milagros-admin.admission-references.person-a', JSON.stringify([{ reference: 'x' }, entry(2)]));
    expect(recentAdmissions('person-a')).toEqual([entry(2)]);
    localStorage.setItem('milagros-admin.admission-references.person-a', '{"broken"');
    expect(recentAdmissions('person-a')).toEqual([]);
  });
});
