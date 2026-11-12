import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { Call, fakeBackend } from '../../../testing/fake-api';
import { until } from '../../../testing/until';

/** FE-01 Sakuna A boards (API mode): what each shows from the server, and where its controls lead. All rows are synthetic. */
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

describe('FE-01 Sakuna boards (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  beforeEach(() => { sessionStorage.clear(); localStorage.clear(); api = fakeBackend(); });
  afterEach(() => { TestBed.inject(AccessService).signOut(); api.restore(); sessionStorage.clear(); });

  async function open(url: string, handler: (c: Call) => { status: number; body: unknown } | undefined) {
    api.on(handler, true);
    TestBed.configureTestingModule({ providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }] });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => (body.querySelector('main')?.textContent ?? '').replace(/\s+/g, ' ');
    const hrefs = () => Array.from(body.querySelectorAll('main a[href]')).map((a) => a.getAttribute('href'));
    return { harness, body, settle, text, hrefs };
  }

  it('Advisories: live cards, the chosen one with its reach, no proven delivery, and links to its own page', async () => {
    const now = Date.now();
    const content = { office_id: 'o1', title: 'TEST synthetic flood advisory', authority: 'MDRRMO', authority_source: 'x', level: 'danger', audience: 'municipality_public', community_ids: [], body: 'Synthetic: move to higher ground.',
      protective_action: 'Leave low areas now.', assistance: 'Call the hotline for pickup.', assistance_source: 'x', source_url: null, issued_at: iso(now - HOUR), expires_at: iso(now + 5 * HOUR), push_text: 'Synthetic push', sms_text: 'unused' };
    const adv = { id: 'a1', version: 3, created_at: iso(now - 2 * HOUR), updated_at: iso(now - HOUR), advisory_id: 'a1', office_id: 'o1', content, content_revision: 1, state: 'Published', review: null, approval: null, published_at: iso(now - HOUR), published_by_user_id: 'u', withdrawal_reason: null, superseded_by: null, legacy_origin: null };
    const draft = { ...adv, id: 'a2', advisory_id: 'a2', state: 'In_review', content: { ...content, title: 'TEST synthetic draft', level: 'info' } };
    const t = await open('/sakuna/advisories-and-alerts', (c) => {
      if (c.path === '/staff/alert-advisories') return { status: 200, body: { items: [adv, draft], next_cursor: null } };
      if (c.path === '/staff/alert-advisories/a1') return { status: 200, body: { advisory: adv, audience: { captured_at: iso(now), fingerprint: 'f', current: true, complete_population: 'unknown', known_registered_eligible: 1590, unresolved_registered: 0, communities: [], template_paused: false, source: 's', provider: 'unavailable' }, approval_current: true, outreach: [], outreach_history_complete: true, provider: { state: 'unavailable', delivery_proven: false }, server_time: iso(now) } };
      return undefined;
    });
    await t.settle(() => t.text().includes('1,590 residents'));
    expect(t.text()).toContain('1 advisory is reaching residents right now');
    expect(t.text()).toContain('Delivery is not confirmed');
    expect(t.text()).not.toMatch(/SMS|focal/i);
    expect(t.hrefs()).toContain('/sakuna/advisories-and-alerts/review/a1');
    expect(t.hrefs()).toContain('/sakuna/advisories-and-alerts/compose');
    expect(Array.from(t.body.querySelectorAll('.bfigs .bfig')).map((x) => x.textContent!.trim())).toEqual(['Danger1', 'Warning0', 'Information0']);
    Array.from(t.body.querySelectorAll<HTMLButtonElement>('app-board-tabs button')).find((b) => b.textContent!.includes('Approvals'))!.click();
    await t.settle(() => t.text().includes('TEST synthetic draft'));
    expect(t.text()).not.toContain('TEST synthetic flood advisory');
  });

  it('Evacuation centres: one card per centre profile, with the readiness count and the Places used meter', async () => {
    const profile = (id: string, name: string, status: string, cap: number) => ({ id, version: 1, created_at: iso(0), updated_at: iso(0), state: { profile: { name, barangay_id: 'b-tawad', address: '', manager: '', contact: '', reported_capacity: cap, reported_status: status, latitude: null, longitude: null, location_source: '', source_evidence: '' }, content_revision: 1, supplied_by: null, supplied_at: iso(0), sample_origin: false, sharing: null }, sharing_current: false, location_review: 'unconfirmed', operational_authority: 'unavailable', server_time: iso(0) });
    const t = await open('/sakuna/evacuation-centres', (c) => {
      if (c.path === '/staff/centre-profiles') return { status: 200, body: { items: [profile('c1', 'TEST Centre One', 'Open', 200), profile('c2', 'TEST Centre Two', 'Standby', 100)], next_cursor: null } };
      if (c.path === '/barangays') return { status: 200, body: { items: [{ id: 'b-tawad', name: 'Tawad' }] } };
      if (c.path === '/staff/centre-readiness-centres') return { status: 200, body: { items: [{ id: 'c1', name: 'TEST Centre One', barangay: 'Tawad', profile_revision: 1 }], next_cursor: null } };
      if (c.path === '/staff/centre-readiness/c1') return { status: 200, body: { basis: { counts: { present: 190, present_families: 50, reserved: 4, reserved_families: 1, rooms: [] } } } };
      return undefined;
    });
    await t.settle(() => t.text().includes('95% used'));
    expect(t.text()).toContain('Over 90%');
    expect(t.text()).toContain('190 / 200 people');
    expect(t.text()).toContain('Not counted');
    expect(t.hrefs()).toContain('/sakuna/evacuation-centres/profile/c1');
    expect(t.body.querySelector('main nav.grouptabs')).toBeNull();
    expect(t.hrefs()).toContain('/sakuna/centre-readiness');
  });

  it('Hotlines: the switch hides a hotline with its version, and the phone is the app\'s Emergency contacts screen', async () => {
    const row = { id: 'h1', name: 'TEST hotline', office: 'Synthetic office', number: '911', kind: 'emergency', source: 'synthetic', shown: true, sort: 0, updated_at: iso(0), version: 4 };
    let shown = true;
    const t = await open('/sakuna/hotlines', (c) => {
      if (c.path === '/staff/hotlines' && c.method === 'GET') return { status: 200, body: { items: [{ ...row, shown }], next_cursor: null } };
      if (c.path === '/staff/hotlines/h1' && c.method === 'PATCH') { shown = (c.body as { shown: boolean }).shown; return { status: 200, body: { ...row, shown, version: 5 } }; }
      // FE-02: the app reads the public coordination contacts (connected_public_directory.dart), not /staff/hotlines.
      if (c.path === '/coordination-contacts') return { status: 200, body: { availability: 'available', next_cursor: null, items: [{ id: 'c1', name: 'TEST responder desk', organization: 'Synthetic MDRRMO', group: 'Responder', availability: '24 hours' }] } };
      return undefined;
    });
    await t.settle(() => (t.body.querySelector('.phone')?.textContent ?? '').includes('TEST responder desk') && !!t.body.querySelector('input[role=switch]'));
    const phone = t.body.querySelector('.phone')!.textContent!;
    for (const words of ['Emergency contacts', 'Public contacts', 'Life in danger? Call 911', 'Search office or service', 'Synthetic MDRRMO', 'Responders', 'View verified contact']) expect(phone).toContain(words);
    expect(phone).not.toContain('TEST hotline');
    const sw = t.body.querySelector<HTMLInputElement>('input[role=switch]')!;
    sw.checked = false; sw.dispatchEvent(new Event('change'));
    await t.settle(() => t.text().includes('is hidden from the app'));
    expect(api.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ shown: false, expected_version: 4 });
  });
});
