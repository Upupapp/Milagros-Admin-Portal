import { TestBed } from '@angular/core/testing';
import { API_CONFIG } from './api-config';
import { ApiClient, ApiError } from './api-client';
import {
  allDamageEvents,
  DamageApi,
  DamageEvent,
  damageError,
  damageFacts,
  damageMoney,
  damageTotal,
  emptyDamageContent,
} from './damage-api';
function setup() {
  TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } }] });
  return { client: TestBed.inject(ApiClient), api: TestBed.inject(DamageApi) };
}
describe('S08 canonical API transport', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('keeps PHP/quantity strings exact and unknown distinct from zero', () => {
    expect(damageMoney(null)).toBe('Not recorded');
    expect(damageMoney('0')).toBe('₱0.00');
    expect(damageMoney('999999999999.99')).toBe('₱999,999,999,999.99');
    expect(damageMoney('1.1')).toBe('₱1.10');
    expect(damageMoney('1e8')).toBe('Invalid PHP');
    const d = emptyDamageContent();
    d.families = 0;
    d.people = null;
    d.observed_at = '2026-12-16T08:02:21.693Z';
    d.family_ids = ['synthetic-family-id'];
    d.evidence_ids = ['synthetic-file-id'];
    d.needs = [
      { description: 'Food packs', quantity: '50', unit: 'packs', owner_person_id: 'synthetic-owner-id', proposed_resource_ref: null },
    ];
    const none = () => '';
    const facts = damageFacts(d, { family: none, person: none, owner: (id) => (id === 'synthetic-owner-id' ? 'Synthetic Owner' : '') });
    const value = (label: string) => facts.find((f) => f.label === label)?.value;
    expect(value('Families affected')).toBe('0');
    expect(value('People affected')).toBe('Not recorded');
    // Plain words: a normal date, names or a count, never a record number (E2E review, 16 Dec 2026).
    expect(value('Date and time')).toBe('16 Dec 2026, 4:02 PM');
    expect(value('Families selected')).toBe('1 selected');
    expect(value('Need: Food packs')).toBe('50 packs · follow-up by Synthetic Owner');
    expect(value('Damage by category')).toBe('None recorded');
    expect(facts.map((f) => f.value).join()).not.toContain('synthetic-');
  });
  it('reads binary originals with Bearer/view-as and the existing one-refresh retry', async () => {
    const { client, api } = setup();
    let token = 'old';
    client.token = () => token;
    client.viewAs = () => 'viewer';
    client.refreshSession = async () => {
      token = 'new';
      return true;
    };
    const sent: RequestInit[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent.push(init);
      return sent.length === 1
        ? new Response(JSON.stringify({ error: { code: 'TOKEN_EXPIRED', message: 'expired' } }), { status: 401 })
        : new Response('ORIGINAL-BYTES', { headers: { 'content-type': 'application/pdf' } });
    });
    const bytes = await api.raw('assessment-id', 'file-id');
    expect(new TextDecoder().decode(await bytes.arrayBuffer())).toBe('ORIGINAL-BYTES');
    expect(bytes.type).toBe('application/pdf');
    expect(sent).toHaveLength(2);
    expect(new Headers(sent[0].headers).get('authorization')).toBe('Bearer old');
    expect(new Headers(sent[1].headers).get('authorization')).toBe('Bearer new');
    expect(new Headers(sent[1].headers).get('x-view-as')).toBe('viewer');
    expect(new Headers(sent[1].headers).get('accept')).toBe('application/octet-stream');
  });
  it('sends complete canonical content with exact decimal/null/zero values and command UUID/version', async () => {
    const { api } = setup();
    let sent: { url: string; init: RequestInit } | null = null;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      sent = { url, init };
      return new Response('{}', { headers: { 'content-type': 'application/json' } });
    });
    const data = emptyDamageContent();
    data.families = 0;
    data.people = null;
    data.categories[0].estimate_php = '999999999999.99';
    data.needs = [
      { description: 'Synthetic need', quantity: '0.10', unit: 'litres', owner_person_id: 'canonical-staff', proposed_resource_ref: null },
    ];
    await api.save('canonical-assessment', { client_uuid: 'stable-command', expected_version: 7, data });
    expect(sent!.url).toBe('http://api.test/api/v1/staff/damage-assessments/canonical-assessment');
    expect(JSON.parse(sent!.init.body as string)).toEqual({ client_uuid: 'stable-command', expected_version: 7, data });
  });
  it('uses multipart original upload without inventing a content-type boundary or signed URL', async () => {
    const { api } = setup();
    let sent: { url: string; init: RequestInit } | null = null;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      sent = { url, init };
      return new Response('{}', { headers: { 'content-type': 'application/json' } });
    });
    const file = new File(['SYNTHETIC'], 'synthetic.pdf', { type: 'application/pdf' });
    await api.upload(file);
    expect(sent!.url).toBe('http://api.test/api/v1/files?purpose=damage_evidence');
    expect(new Headers(sent!.init.headers).has('content-type')).toBe(false);
    const uploaded = (sent!.init.body as FormData).get('file') as File;
    expect(uploaded.name).toBe(file.name);
    expect(uploaded.type).toBe(file.type);
    expect(uploaded.size).toBe(file.size);
  });
  it('adds the amounts of every kind to the centavo, and gives nothing when no amount was given', () => {
    const kinds = (...v: (string | null)[]) => v.map((known_sum_php) => ({ known_sum_php }));
    expect(damageTotal(kinds('999999999999.99', '0.01', null, '5'))).toBe('1000000000005.00');
    expect(damageTotal(kinds('0.1', '0.20'))).toBe('0.30');
    expect(damageTotal(kinds(null, null))).toBeNull();
    expect(damageTotal([])).toBeNull();
  });
  it('says which date is wrong when the server names it, and keeps the general line on an older server', () => {
    const refusal = (details?: object) => damageError(new ApiError(400, 'INVALID_DAMAGE_CONTENT', 'x', details));
    expect(refusal({ field: 'observed_at', reason: 'IN_FUTURE' })).toBe(
      'Date and time can’t be later than now. Change it, then save again.',
    );
    expect(refusal({ field: 'observed_at', reason: 'BEFORE_DISASTER_STARTED', started_on: '2026-09-24' })).toBe(
      'Date and time can’t be before the disaster started (24 Sep 2026). Choose a time on or after that day, then save again.',
    );
    expect(refusal()).toContain('Some details of this damage report need fixing.');
  });
  it('reads every page of disaster events', async () => {
    const events = vi.fn(async (cursor?: string) => ({
      items: [{ id: cursor ?? 'first' } as DamageEvent],
      next_cursor: cursor ? null : 'second',
    }));
    expect((await allDamageEvents({ events })).map((e) => e.id)).toEqual(['first', 'second']);
  });
});
