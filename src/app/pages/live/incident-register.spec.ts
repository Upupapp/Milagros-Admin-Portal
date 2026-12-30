import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { By } from '@angular/platform-browser';
import { SakunaIncidentsBoard } from '../board/sakuna-incidents-board';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { NavHistory } from '../../core/nav-history';
import { Toasts } from '../../core/toast';
import {
  PHASE_CHOICES,
  receivedSplit,
  recordRoute,
  residentStatus,
  sourceLabel,
  statusLabel,
  RegisterItem,
  RegisterPage,
} from '../../core/incident-register-api';
import { workDestination } from './work-queue';
import { Call, envelope, fakeBackend } from '../../../testing/fake-api';
import { until } from '../../../testing/until';

/**
 * Sakuna v2 §2 (API-CONTRACT §1): Incident reports lists resident app reports, staff entries and older-app reports
 * from `GET /staff/incident-register`, tells them apart, opens each on its own record, and never fills a store the
 * person cannot read with zeros. All rows are synthetic.
 */
const T0 = '2026-11-09T02:15:00.000Z';
const CMD_ID = '6d6ccf04-6fc6-49d9-8e79-c23872079698';
const row = (over: Partial<RegisterItem>): RegisterItem => ({
  kind: 'command',
  id: CMD_ID,
  ref: 'IR-2026-0002',
  title: 'TEST synthetic app flood report',
  type: 'flood',
  barangay_id: 'b-tawad',
  barangay: 'Tawad',
  location: { description: 'Sample landmark (test only)', lat: null, lng: null, mode: 'manual' },
  reported_urgency: 'moderate',
  reviewed_severity: null,
  phase: 'received',
  legacy_status: null,
  resolution: null,
  source: { channel: 'resident_app', staff_channel: null },
  reporter_name: 'Synthetic Resident A',
  evidence_count: 2,
  event_id: null,
  received_at: T0,
  adopted_at: null,
  updated_at: T0,
  version: 1,
  open: { route: '/sakuna/command-and-response/incident/' + CMD_ID },
  ...over,
});
const APP = row({});
const STAFF = row({
  id: '11111111-2222-4333-8444-555555555555',
  ref: 'IR-2026-0003',
  title: 'TEST synthetic hotline call',
  type: 'fire',
  source: { channel: 'staff_intake', staff_channel: 'hotline' },
  reporter_name: 'Synthetic caller',
  evidence_count: 0,
  open: { route: '/sakuna/command-and-response/incident/11111111-2222-4333-8444-555555555555' },
});
const LEGACY = row({
  kind: 'legacy',
  id: 'i1',
  ref: 'IR-2026-0001',
  title: 'TEST synthetic legacy flood report',
  phase: null,
  legacy_status: 'New',
  reported_urgency: 'medium',
  source: { channel: 'legacy_resident', staff_channel: null },
  evidence_count: 1,
  open: { route: '/sakuna/incident-reports/i1' },
});
const ok = (n: number) => ({ status: 'available' as const, reasons: [], complete: true, checked_at: T0, data: { matched: n } });
const denied = { status: 'denied' as const, reasons: ['NO_ACCESS'], complete: false, checked_at: T0, data: null };

const legacyRecord = (over: Record<string, unknown> = {}) => ({
  id: 'i1',
  ref: 'IR-2026-0001',
  type_key: 'flood',
  type: 'Flooding',
  title: 'TEST synthetic legacy flood report',
  severity: 'medium',
  barangay: 'Tawad',
  sitio: 'Sample sitio',
  description: 'Synthetic: water rising near the sample road.',
  lat: null,
  lng: null,
  photo_file_id: 'f-photo',
  status: 'New',
  office: 'MDRRMO',
  submitted_at: T0,
  updated_at: T0,
  reporter_name: 'Synthetic Resident B',
  reporter_mobile: '09000000000',
  source: 'Mobile App',
  version: 1,
  history: [{ status: 'New', by: 'Synthetic Resident B', at: T0, remarks: null }],
  ...over,
});

describe('Sakuna v2 §2: the Incident reports register (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let register: (c: Call) => { status: number; body: unknown; after?: Promise<unknown> };
  let legacy = legacyRecord();
  /** The server fails on Acknowledge and Close. */
  let failing = false;
  let counts: (c: Call) => { status: number; body: unknown } = () => envelope(404, 'NOT_FOUND') as { status: number; body: unknown };
  let analytics: (c: Call) => { status: number; body: unknown } = () => envelope(404, 'NOT_FOUND') as { status: number; body: unknown };

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
    legacy = legacyRecord();
    failing = false;
    counts = () => envelope(404, 'NOT_FOUND') as { status: number; body: unknown };
    analytics = () => envelope(404, 'NOT_FOUND') as { status: number; body: unknown };
    register = () => ({
      status: 200,
      body: { items: [APP, STAFF, LEGACY], next_cursor: null, sources: { command: ok(2), legacy: ok(1) } } satisfies RegisterPage,
    });
    api.on((c) => {
      if (c.method === 'GET' && c.path === '/staff/incident-register') return register(c);
      if (c.method === 'GET' && c.path === '/staff/incident-register/summary') return counts(c);
      if (c.method === 'GET' && c.path === '/staff/sakuna-analytics/incidents') return analytics(c);
      if (c.method === 'GET' && c.path === '/barangays')
        return {
          status: 200,
          body: {
            items: [
              { id: 'b-tawad', name: 'Tawad' },
              { id: 'b-bacolod', name: 'Bacolod' },
            ],
          },
        };
      if (c.method === 'GET' && (c.path === '/staff/incidents/i1' || c.path === '/staff/incidents/IR-2026-0001'))
        return { status: 200, body: legacy };
      if (c.method === 'GET' && c.path === '/staff/incidents/i1/photo')
        return { status: 200, body: 'synthetic-bytes', headers: { 'content-type': 'image/png' } };
      if (c.method === 'POST' && c.path === '/staff/incidents/i1/transition') {
        const b = c.body as { to: string; version: number; remarks?: string };
        if (failing) return envelope(500, 'INTERNAL');
        if (b.version !== legacy.version) return envelope(409, 'STALE', 'Someone else changed this report');
        legacy = {
          ...legacy,
          status: b.to,
          version: legacy.version + 1,
          history: [...(legacy.history as object[]), { status: b.to, by: 'Brgy. Tawad Staff 1', at: T0, remarks: b.remarks ?? null }],
        } as typeof legacy;
        return { status: 200, body: legacy };
      }
      return undefined;
    }, true);
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  async function open(who: string, url: string) {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    const access = TestBed.inject(AccessService);
    await access.signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => body.querySelector('main')?.textContent?.replace(/\s+/g, ' ') ?? body.textContent!.replace(/\s+/g, ' ');
    const router = TestBed.inject(Router);
    const calls = (path: string, method = 'GET') => api.calls.filter((c) => c.path === path && c.method === method);
    const button = (label: string, root: ParentNode = body) =>
      Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === label);
    return { harness, body, settle, text, router, access, calls, button };
  }

  it('lists app, staff and older-app reports together, each labeled and linked to its own record', async () => {
    const t = await open('sa', '/sakuna/incident-reports');
    await t.settle(() => t.text().includes('IR-2026-0001'));
    // "List only" is today's list (board 3); the map and list show the same reports.
    t.button('List only')!.click();
    await t.settle(() => t.text().includes('Resident (older app)'));
    const rows = Array.from(t.body.querySelectorAll('tbody tr')).map((r) => r.textContent!.replace(/\s+/g, ' '));
    expect(rows[0]).toContain('Resident (app)');
    expect(rows[0]).toContain('Report received');
    expect(rows[1]).toContain('Staff · hotline');
    expect(rows[2]).toContain('Resident (older app)');
    expect(rows[2]).toContain('New');
    expect(t.body.querySelector(`a[href="/sakuna/command-and-response/incident/${CMD_ID}"]`)?.textContent).toContain('IR-2026-0002');
    expect(t.body.querySelector('a[href="/sakuna/incident-reports/i1"]')?.textContent).toContain('IR-2026-0001');
    expect(t.text()).toContain('3 reports');
    expect(t.calls('/staff/incident-register')[0].search).toContain('limit=10');
  });

  it('lets the selected report’s file count open the report with its files shown (E2E 10 Dec 2026)', async () => {
    const t = await open('sa', '/sakuna/incident-reports');
    await t.settle(() => t.text().includes('IR-2026-0001'));
    // The redesigned register shows the Selected report panel in the List only layout, with nothing selected at first:
    // switch to it and pick the report with files.
    t.button('List only')!.click();
    await t.settle(() => !!t.body.querySelector('aside[aria-label="Selected report"]'));
    Array.from(t.body.querySelectorAll<HTMLTableRowElement>('tbody tr'))
      .find((r) => r.textContent!.includes('IR-2026-0002'))!
      .querySelector<HTMLButtonElement>('button.rowpick')!
      .click();
    await t.settle(() => !!t.body.querySelector('aside[aria-label="Selected report"] a[href*="files=1"]'));
    const link = t.body.querySelector<HTMLAnchorElement>('aside[aria-label="Selected report"] a[href*="files=1"]')!;
    expect(link.getAttribute('href')).toBe(`/sakuna/command-and-response/incident/${CMD_ID}?files=1`);
    expect(link.textContent!.trim()).toBe('2 files · View');
  });

  it('N3a2 (25 Dec 2026): after Back the details show the report that was opened, not the first of the list', async () => {
    const t = await open('sa', '/sakuna/incident-reports');
    await t.settle(() => t.text().includes('IR-2026-0001'));
    t.button('List only')!.click();
    const panel = () => t.body.querySelector('aside[aria-label="Selected report"]')?.textContent ?? '';
    await t.settle(() => panel().includes('IR-2026-0002'));
    // Opened by the link in its row, which picks nothing on the way.
    await t.harness.navigateByUrl('/sakuna/incident-reports/i1');
    await t.settle(() => !t.body.querySelector('aside[aria-label="Selected report"]'));
    expect(TestBed.inject(NavHistory).back()).toBe(true);
    // Until the list is read again the panel only asks to select a report.
    await t.settle(() => t.router.url === '/sakuna/incident-reports' && /IR-2026-\d/.test(panel()));
    expect(panel()).toContain('IR-2026-0001');
    expect(t.body.querySelector('.rowpick[aria-pressed="true"]')!.closest('tr')!.textContent).toContain('IR-2026-0001');
    // Opened from the menu instead, the list starts on its first report again.
    await t.harness.navigateByUrl('/sakuna/incident-reports/i1');
    await t.harness.navigateByUrl('/sakuna/incident-reports');
    await t.settle(() => /IR-2026-\d/.test(panel()));
    expect(panel()).toContain('IR-2026-0002');
  });

  it('Edge cases L9: a report already found a duplicate says so and is offered for closing, not for validating again', async () => {
    const decided = row({ decision: 'duplicate' });
    register = () => ({
      status: 200,
      body: { items: [decided, STAFF], next_cursor: null, sources: { command: ok(2), legacy: ok(0) } } satisfies RegisterPage,
    });
    const t = await open('sa', '/sakuna/incident-reports');
    await t.settle(() => t.text().includes('IR-2026-0002'));
    t.button('List only')!.click();
    const panel = () => t.body.querySelector('aside[aria-label="Selected report"]');
    const pick = (ref: string) =>
      Array.from(t.body.querySelectorAll<HTMLTableRowElement>('tbody tr'))
        .find((r) => r.textContent!.includes(ref))!
        .querySelector<HTMLButtonElement>('button.rowpick')!
        .click();
    await t.settle(() => !!panel());
    pick('IR-2026-0002');
    await t.settle(() => !!panel()!.textContent!.includes('IR-2026-0002'));
    const link = (words: string) => Array.from(panel()!.querySelectorAll('a')).find((a) => a.textContent!.trim().startsWith(words));
    expect(link('Validate report')).toBeUndefined();
    expect(link('Close the incident')!.getAttribute('href')).toBe('/sakuna/command-and-response/closure/' + CMD_ID);
    expect(panel()!.textContent).toContain('Duplicate');
    // A report nobody reviewed yet, or a server that doesn't send the decision, still offers validating.
    pick('IR-2026-0003');
    await t.settle(() => !!panel()!.textContent!.includes('IR-2026-0003'));
    expect(link('Validate report')).toBeDefined();
    expect(link('Close the incident')).toBeUndefined();
  });

  it('sends the filters and the top-bar barangay (as its server id) to the server', async () => {
    const t = await open('sa', '/sakuna/incident-reports');
    await t.settle(() => t.text().includes('IR-2026-0001'));
    // One bar per page (owner, 11 Dec 2026): Source is a dropdown beside Phase.
    const source = t.body.querySelector<HTMLSelectElement>('select[aria-label="Filter by source"]')!;
    source.value = 'resident';
    source.dispatchEvent(new Event('change'));
    await t.settle(() => t.calls('/staff/incident-register').some((c) => c.search.includes('source=resident')));
    const status = t.body.querySelector<HTMLSelectElement>('.toolbar select')!;
    status.value = 'phase:validated';
    status.dispatchEvent(new Event('change'));
    await t.settle(() => t.calls('/staff/incident-register').some((c) => c.search.includes('phase=validated')));
    t.access.scopeFilter.set('Tawad');
    await t.settle(() => t.calls('/staff/incident-register').some((c) => c.search.includes('barangay_id=b-tawad')));
    const last = new URLSearchParams(t.calls('/staff/incident-register').at(-1)!.search);
    expect(last.get('source')).toBe('resident');
    expect(last.get('phase')).toBe('validated');
    expect(last.get('legacy_status')).toBeNull();
  });

  it('opens on imported reports over the dates an import link gives (`?source=imported&from=&to=`, owner 23 Nov 2026)', async () => {
    const t = await open('sa', '/sakuna/incident-reports?source=imported&from=2016-11-26&to=2026-11-23');
    await t.settle(() => t.calls('/staff/incident-register').length > 0 && t.text().includes('IR-2026-0001'));
    const first = new URLSearchParams(t.calls('/staff/incident-register')[0].search);
    expect(first.get('source')).toBe('imported');
    expect(first.get('from')).toBe('2016-11-26');
    expect(first.get('to')).toBe('2026-11-23');
    const source = t.body.querySelector<HTMLSelectElement>('select[aria-label="Filter by source"]')!;
    expect(source.selectedOptions[0]?.textContent?.trim()).toBe('Imported');
  });

  it('N11 (25 Dec 2026): a link’s filters that can’t be used are said, never hidden behind "All sources" or left to break the page', async () => {
    const t = await open('sa', '/sakuna/incident-reports?source=legacy&phase=bogus&from=2026-13-40&to=2026-12-32');
    await t.settle(() => t.text().includes('IR-2026-0001'));
    const first = new URLSearchParams(t.calls('/staff/incident-register')[0].search);
    expect(['source', 'phase', 'from', 'to'].map((k) => first.get(k))).toEqual([null, null, null, null]);
    expect(t.body.querySelector<HTMLSelectElement>('select[aria-label="Filter by source"]')!.selectedOptions[0]?.textContent?.trim()).toBe(
      'All sources',
    );
    const note = "The source, phase and dates in this link can't be used, so the list is not filtered by them.";
    expect(t.text()).toContain(note);
    // The person's own filter takes over: the line about the link goes.
    const status = t.body.querySelector<HTMLSelectElement>('.toolbar select')!;
    status.value = 'phase:validated';
    status.dispatchEvent(new Event('change'));
    await t.settle(() => t.calls('/staff/incident-register').some((c) => c.search.includes('phase=validated')));
    expect(t.text()).not.toContain(note);
    // Another link opened on the same list is read afresh, and its bad part is said.
    await t.harness.navigateByUrl('/sakuna/incident-reports?phase=bogus');
    await t.settle(() => t.text().includes("The phase in this link can't be used, so the list is not filtered by it."));
    await t.settle(() => t.router.url === '/sakuna/incident-reports');
  });

  it('N11: a link with a From date only lists the reports from that day', async () => {
    const t = await open('sa', '/sakuna/incident-reports?from=2026-11-04');
    await t.settle(() => t.text().includes('IR-2026-0001'));
    const first = new URLSearchParams(t.calls('/staff/incident-register')[0].search);
    expect(first.get('from')).toBe('2026-11-04');
    expect(first.get('to')).toBeNull();
    expect(t.text()).not.toContain("can't be used");
  });

  it('T2 (25 Dec 2026): under 1300 px a tap on a report brings its panel into view; on a wide screen the page stays put', async () => {
    let narrow = false;
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: narrow && q.includes('1300px'),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const t = await open('sa', '/sakuna/incident-reports');
    await t.settle(() => t.text().includes('IR-2026-0001'));
    t.button('List only')!.click();
    await t.settle(() => !!t.body.querySelector('aside[aria-label="Selected report"]'));
    const shown = vi.fn();
    t.body.querySelector<HTMLElement>('aside[aria-label="Selected report"]')!.scrollIntoView = shown;
    const tap = (ref: string) =>
      Array.from(t.body.querySelectorAll<HTMLTableRowElement>('tbody tr'))
        .find((r) => r.textContent!.includes(ref))!
        .querySelector<HTMLButtonElement>('button.rowpick')!
        .click();
    tap('IR-2026-0002');
    expect(shown).not.toHaveBeenCalled();
    narrow = true;
    tap('IR-2026-0001');
    expect(shown).toHaveBeenCalledTimes(1);
    await t.settle(() => !!t.body.querySelector('aside[aria-label="Selected report"]')?.textContent?.includes('IR-2026-0001'));
  });

  it('Test matrix F6.9 (24 Dec 2026): choosing Imported with no dates looks back 10 years, so past imported reports show', async () => {
    const t = await open('sa', '/sakuna/incident-reports');
    await t.settle(() => t.text().includes('IR-2026-0001'));
    const source = t.body.querySelector<HTMLSelectElement>('select[aria-label="Filter by source"]')!;
    source.value = 'imported';
    source.dispatchEvent(new Event('change'));
    await t.settle(() => t.calls('/staff/incident-register').some((c) => c.search.includes('source=imported')));
    const call = new URLSearchParams(t.calls('/staff/incident-register').find((c) => c.search.includes('source=imported'))!.search);
    expect(call.get('from')).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(Date.parse(call.get('to')!) - Date.parse(call.get('from')!)).toBe(3659 * 86400000);
  });

  it('board 3: "Map and list" pins the reports on the page; a pin selects its row and shows a card that opens it; the choice is remembered', async () => {
    const at = (lat: number, lng: number) => ({ description: 'Sample place (test only)', lat, lng, mode: 'manual' });
    register = () => ({
      status: 200,
      body: {
        items: [{ ...APP, location: at(0.01, 0.02) }, STAFF, { ...LEGACY, location: at(0.02, 0.01) }],
        next_cursor: null,
        sources: { command: ok(2), legacy: ok(1) },
      } satisfies RegisterPage,
    });
    const t = await open('sa', '/sakuna/incident-reports');
    await t.settle(() => t.body.querySelectorAll('app-incident-map .pin').length === 2);
    expect(t.body.querySelector<HTMLSelectElement>('select[aria-label="Filter by source"]')!.selectedOptions[0]?.textContent?.trim()).toBe(
      'All sources',
    );
    expect(t.button('Map and list')!.getAttribute('aria-pressed')).toBe('true');
    expect(t.text()).toContain('2 of 3 reports on this page have a location');
    // The row without a place says so; it is still listed.
    expect(Array.from(t.body.querySelectorAll('tbody tr')).find((r) => r.textContent!.includes('IR-2026-0003'))!.textContent).toContain(
      'no location',
    );
    const pins = Array.from(t.body.querySelectorAll<HTMLButtonElement>('app-incident-map .pin'));
    // Pins are buttons with their report in words, so they are reached with Tab and read aloud.
    expect(pins.every((p) => p.tagName === 'BUTTON' && p.type === 'button')).toBe(true);
    expect(pins.map((p) => p.getAttribute('aria-label'))).toEqual([
      'IR-2026-0002, Flooding, Brgy. Tawad, Received',
      'IR-2026-0001, Flooding, Brgy. Tawad, New',
    ]);
    pins[1].click();
    await t.settle(() => !!t.body.querySelector('app-incident-map .card')?.textContent?.includes('IR-2026-0001'));
    expect(t.body.querySelector('tbody tr.on')?.textContent).toContain('IR-2026-0001');
    expect(t.body.querySelector('app-incident-map .card a')?.getAttribute('href')).toBe('/sakuna/incident-reports/i1');
    // A row picked in the list selects its pin.
    Array.from(t.body.querySelectorAll<HTMLButtonElement>('tbody button.rowpick'))
      .find((b) => b.textContent!.includes('IR-2026-0002'))!
      .click();
    await t.settle(() => !!t.body.querySelector('app-incident-map .pin.on')?.getAttribute('aria-label')?.startsWith('IR-2026-0002'));
    t.button('List only')!.click();
    await t.settle(() => !t.body.querySelector('app-incident-map') && t.body.querySelectorAll('tbody td.disaster').length === 3);
    expect(Object.entries(localStorage).some(([k, v]) => k.includes('incident-reports.layout') && v === '"list"')).toBe(true);
  });

  it('board 3: with no report to map, the empty map is dropped and the list takes the row (15 Dec 2026)', async () => {
    register = () => ({
      status: 200,
      body: { items: [], next_cursor: null, sources: { command: ok(0), legacy: ok(0) } } satisfies RegisterPage,
    });
    const t = await open('sa', '/sakuna/incident-reports?phase=responding');
    if (t.button('Map and list')!.getAttribute('aria-pressed') !== 'true') t.button('Map and list')!.click();
    await t.settle(() => t.text().includes('No reports match these filters.'));
    expect(t.body.querySelector('app-incident-map')).toBeNull();
    expect(t.body.querySelector('.mapsplit.solo')).not.toBeNull();
    // The phase the list is narrowed to is said beside a way back to every report (test matrix E5.3).
    expect(t.text()).toContain('Only reports in the Responding phase.');
    expect(t.text()).not.toContain('No incident reports yet');
    // "List only" with no report: no panel asking to select one (live run H1.14, 25 Dec 2026).
    t.button('List only')!.click();
    await t.settle(() => !!t.body.querySelector('.bsplit.few'));
    expect(t.body.querySelector('aside[aria-label="Selected report"]')).toBeNull();
  });

  it('live run H1.13: with no location on the page the map is left out and the list says so', async () => {
    register = () => ({
      status: 200,
      body: { items: [APP, STAFF, LEGACY], next_cursor: null, sources: { command: ok(2), legacy: ok(1) } } satisfies RegisterPage,
    });
    const t = await open('sa', '/sakuna/incident-reports');
    if (t.button('Map and list')!.getAttribute('aria-pressed') !== 'true') t.button('Map and list')!.click();
    await t.settle(() => t.text().includes('0 of 3 reports on this page have a location, so there is no map to show.'));
    expect(t.body.querySelector('app-incident-map')).toBeNull();
    expect(t.body.querySelectorAll('.mapsplit.solo tbody tr').length).toBe(3);
  });

  const pickRow = (body: HTMLElement, ref: string) =>
    Array.from(body.querySelectorAll<HTMLButtonElement>('tbody button.rowpick'))
      .find((b) => b.textContent!.includes(ref))!
      .click();

  it('live run L2.9: in "Map and list" with no map, one click on a report opens its details beside the list', async () => {
    const items = Array.from({ length: 6 }, (_, i) => ({ ...STAFF, id: STAFF.id.slice(0, -1) + i, ref: 'IR-2026-001' + i }));
    register = () => ({
      status: 200,
      body: { items, next_cursor: null, sources: { command: ok(6), legacy: ok(0) } } satisfies RegisterPage,
    });
    const t = await open('sa', '/sakuna/incident-reports');
    if (t.button('Map and list')!.getAttribute('aria-pressed') !== 'true') t.button('Map and list')!.click();
    await t.settle(() => t.text().includes('so there is no map to show.'));
    const panel = () => t.body.querySelector('.bsplit:not(.few) > aside[aria-label="Selected report"]');
    // The first report is open at once, as in "List only".
    expect(panel()!.querySelector('.ref')!.textContent).toBe('IR-2026-0010');
    pickRow(t.body, 'IR-2026-0014');
    await t.settle(() => panel()!.querySelector('.ref')!.textContent === 'IR-2026-0014');
    expect(Array.from(panel()!.querySelectorAll('a')).some((a) => a.textContent!.trim().startsWith('Open report'))).toBe(true);
    // There is no map to go back to, so no button for it.
    expect(panel()!.querySelector('button.px')).toBeNull();
  });

  it('live run L2.9: beside the map, one click on a report opens its details over it, with or without a location; × brings the map back', async () => {
    const location = { description: 'Sample place (test only)', lat: 0.01, lng: 0.02, mode: 'manual' };
    const items = Array.from({ length: 6 }, (_, i) => ({
      ...STAFF,
      id: STAFF.id.slice(0, -1) + i,
      ref: 'IR-2026-001' + i,
      location: i === 4 ? null : location,
    }));
    register = () => ({
      status: 200,
      body: { items, next_cursor: null, sources: { command: ok(6), legacy: ok(0) } } satisfies RegisterPage,
    });
    const t = await open('sa', '/sakuna/incident-reports');
    if (t.button('Map and list')!.getAttribute('aria-pressed') !== 'true') t.button('Map and list')!.click();
    await t.settle(() => t.body.querySelectorAll('.mapsplit tbody tr').length === 6);
    const panel = () => t.body.querySelector('.mapside > aside[aria-label="Selected report"]');
    expect(panel()).toBeNull();
    pickRow(t.body, 'IR-2026-0014');
    await t.settle(() => panel()?.querySelector('.ref')?.textContent === 'IR-2026-0014');
    expect(t.body.querySelector('.mapside app-incident-map')).not.toBeNull();
    // N3r (25 Dec 2026): with the map under them the details are taller than a laptop's window; a report further down the
    // list opened with its number above it.
    const shown = vi.fn();
    Object.assign(panel()!, { scrollIntoView: shown, getBoundingClientRect: () => ({ top: -173, bottom: 406 }) });
    // A report with a place is marked on the map as before; its details are in the panel, not twice.
    pickRow(t.body, 'IR-2026-0012');
    await t.settle(() => panel()?.querySelector('.ref')?.textContent === 'IR-2026-0012');
    await t.settle(() => shown.mock.calls.length > 0);
    expect(shown).toHaveBeenLastCalledWith({ block: 'start' });
    expect(t.body.querySelector('app-incident-map .pin.on')?.getAttribute('aria-label')).toContain('IR-2026-0012');
    expect(t.body.querySelector('app-incident-map .card')).toBeNull();
    panel()!.querySelector<HTMLButtonElement>('button.px')!.click();
    await t.settle(() => !panel());
    expect(t.body.querySelector('app-incident-map .card')?.textContent).toContain('IR-2026-0012');
    // The button went away with the details: the keyboard is back on the report they were of, not at the top of the page.
    await t.settle(() => !!document.activeElement?.matches('.rowpick'));
    expect(document.activeElement!.closest('tr')!.textContent).toContain('IR-2026-0012');
  });

  for (const [n, few] of [
    [2, true],
    [5, false],
  ] as const) {
    it(`live run H1.13 and H1.14: ${n} reports ${few ? 'have the map above and the panel under them' : 'stand beside the map and the panel'}`, async () => {
      const location = { description: 'Sample place (test only)', lat: 0.01, lng: 0.02, mode: 'manual' };
      const items = Array.from({ length: n }, (_, i) => ({ ...STAFF, id: STAFF.id.slice(0, -1) + i, ref: 'IR-2026-001' + i, location }));
      register = () => ({
        status: 200,
        body: { items, next_cursor: null, sources: { command: ok(n), legacy: ok(0) } } satisfies RegisterPage,
      });
      const t = await open('sa', '/sakuna/incident-reports');
      if (t.button('Map and list')!.getAttribute('aria-pressed') !== 'true') t.button('Map and list')!.click();
      await t.settle(() => t.body.querySelectorAll('.mapsplit tbody tr').length === n);
      expect(t.body.querySelector('.mapsplit app-incident-map')).not.toBeNull();
      expect(!!t.body.querySelector('.mapsplit.few')).toBe(few);
      t.button('List only')!.click();
      await t.settle(() => t.body.querySelectorAll('.bsplit tbody tr').length === n);
      expect(t.body.querySelector('aside[aria-label="Selected report"] .ref')).not.toBeNull();
      expect(!!t.body.querySelector('.bsplit.few')).toBe(few);
    });
  }

  it('test matrix E5.3: with none open, `?status=open` says no report is open (not "none yet") and "Show all reports" brings them back', async () => {
    register = (c) => {
      const open = new URLSearchParams(c.search).get('open_only') === 'true';
      const items = open ? [] : [APP, STAFF, LEGACY];
      return {
        status: 200,
        body: { items, next_cursor: null, sources: { command: ok(open ? 0 : 2), legacy: ok(open ? 0 : 1) } } satisfies RegisterPage,
      };
    };
    const t = await open('sa', '/sakuna/incident-reports?status=open');
    await t.settle(() => t.text().includes('No open reports right now.'));
    expect(new URLSearchParams(t.calls('/staff/incident-register')[0].search).get('open_only')).toBe('true');
    expect(t.text()).not.toContain('No incident reports yet');
    expect(t.text()).toContain('Only open reports (not closed yet).');
    expect(t.body.querySelector<HTMLSelectElement>('.toolbar select')!.value).toBe('open');
    // Open-only is a filter like the others: Clear filters is offered, and the figures say they count every report.
    expect(t.button('Clear filters')).toBeTruthy();
    expect(t.text()).toContain('The status, disaster and search filters narrow the list below, not the figures.');
    // With another filter on as well, the line says none of the open ones match.
    t.harness.detectChanges();
    const board = t.harness.fixture.debugElement.query(By.directive(SakunaIncidentsBoard)).componentInstance as SakunaIncidentsBoard;
    board.set({ type: 'flood' });
    await t.settle(() => t.text().includes('No open reports match these filters.'));
    // "Show all reports" drops only the open-only filter: the type stays, and the reports come back.
    t.button('Show all reports')!.click();
    await t.settle(() => t.text().includes('IR-2026-0002') && t.text().includes('IR-2026-0001'));
    const last = new URLSearchParams(t.calls('/staff/incident-register').at(-1)!.search);
    expect(last.get('open_only')).toBeNull();
    expect(last.get('type')).toBe('flood');
    expect(t.body.querySelector<HTMLSelectElement>('.toolbar select')!.value).toBe('');
    expect(t.text()).not.toContain('Only open reports');
    expect(t.button('Show all reports')).toBeUndefined();
  });

  it('Edge matrix Q3 (25 Dec 2026): open reports with no dates are listed from any day, as the Overview counts them', async () => {
    register = () => ({
      status: 200,
      body: {
        items: [APP],
        next_cursor: null,
        range: { from: '2000-01-01', to: null, defaulted: false },
        sources: { command: ok(1), legacy: ok(0) },
      },
    });
    const t = await open('sa', '/sakuna/incident-reports?status=open');
    const asked = () => new URLSearchParams(t.calls('/staff/incident-register').at(-1)!.search);
    await t.settle(() => t.text().includes('Reports received on any day.'));
    expect([asked().get('open_only'), asked().get('from'), asked().get('to')]).toEqual(['true', '2000-01-01', null]);
    // The address keeps only what the person chose.
    expect(t.router.url).toBe('/sakuna/incident-reports?status=open');
    const status = t.body.querySelector<HTMLSelectElement>('.toolbar select')!;
    // One step of the open ones too, and never the closed ones or a list with no status: those keep the last 90 days.
    for (const [value, from] of [
      ['phase:received', '2000-01-01'],
      ['phase:closed', null],
    ] as const) {
      status.value = value;
      status.dispatchEvent(new Event('change'));
      await t.settle(() => asked().get('phase') === value.slice(6));
      expect(asked().get('from'), value).toBe(from);
    }
  });

  it('board 3: the Awaiting validation and Responding figures open the list on their phase (`?phase=`)', async () => {
    const t = await open('sa', '/sakuna/incident-reports?phase=responding');
    await t.settle(() => t.calls('/staff/incident-register').length > 0);
    expect(new URLSearchParams(t.calls('/staff/incident-register')[0].search).get('phase')).toBe('responding');
    expect(t.body.querySelector<HTMLSelectElement>('.toolbar select')!.value).toBe('phase:responding');
  });

  it("ignores a source in the address that is not one of the filter's", async () => {
    const t = await open('sa', '/sakuna/incident-reports?source=everything');
    await t.settle(() => t.calls('/staff/incident-register').length > 0);
    expect(new URLSearchParams(t.calls('/staff/incident-register')[0].search).get('source')).toBeNull();
  });

  it('names a store the person cannot read instead of showing it as empty (barangay staff: older-app reports only)', async () => {
    register = () => ({ status: 200, body: { items: [LEGACY], next_cursor: null, sources: { command: denied, legacy: ok(1) } } });
    const t = await open('tawad1', '/sakuna/incident-reports');
    await t.settle(() => t.text().includes('IR-2026-0001'));
    expect(t.text()).toContain(
      'Reports from the app and from staff are handled in Command & response, and your access does not include them',
    );
    // RG16a (25 Dec 2026): no Record a report for them, so the page says who does it.
    expect(t.text()).toContain('To add a report, call the MDRRMO: they record it.');
    // The total counts only the store the person can read; the other is named above, never counted as zero.
    expect(t.text()).toContain('1 report');
    expect(t.text()).not.toContain('IR-2026-0002');
  });

  it('shows a source the server could not fully read, the empty state, and a retryable error', async () => {
    register = () => ({
      status: 200,
      body: {
        items: [],
        next_cursor: null,
        sources: {
          command: { status: 'unavailable', reasons: ['REGISTER_LOCAL_LIMIT'], complete: false, checked_at: T0, data: null },
          legacy: ok(0),
        },
      },
    });
    const t = await open('sa', '/sakuna/incident-reports');
    await t.settle(() => t.text().includes('could not be listed'));
    expect(t.text()).toContain('choose a shorter date range');
    expect(t.text()).toContain('No incident reports yet');
    register = () => envelope(500, 'INTERNAL', 'boom') as { status: number; body: unknown };
    t.button('Clear filters')?.click();
    t.access.scopeFilter.set('Bacolod');
    await t.settle(() => !!t.button('Try again'));
    expect(t.text()).not.toContain('IR-2026');
    register = () => ({ status: 200, body: { items: [APP], next_cursor: null, sources: { command: ok(1), legacy: ok(0) } } });
    t.button('Try again')!.click();
    await t.settle(() => t.text().includes('IR-2026-0002'));
  });

  it('says so when the server refuses the barangay or the whole register, and shows no rows', async () => {
    register = () => envelope(403, 'OUT_OF_SCOPE') as { status: number; body: unknown };
    const t = await open('sa', '/sakuna/incident-reports');
    await t.settle(() => t.text().includes("You don't have access"));
    expect(t.body.querySelectorAll('tbody tr').length).toBe(0);
  });

  it('shows the range the server applied (the last 90 days by default), and why a store is not listed (contract v1.1)', async () => {
    register = () => ({
      status: 200,
      body: {
        items: [LEGACY],
        next_cursor: null,
        range: { from: '2026-08-12', to: '2026-11-09', defaulted: true },
        sources: { command: { ...denied, reasons: ['COMMAND_OFFICE_UNASSIGNED'] }, legacy: ok(1) },
      },
    });
    const t = await open('sa', '/sakuna/incident-reports');
    await t.settle(() => t.text().includes('IR-2026-0001'));
    expect(t.text()).toContain('Reports received 12 Aug 2026 to 9 Nov 2026 (the last 90 days; choose dates to see older reports)');
    expect(t.text()).toContain('no office is assigned to you in Command & response');
    // A store the person's own filter rules out is not a warning.
    register = () => ({
      status: 200,
      body: {
        items: [APP],
        next_cursor: null,
        range: { from: null, to: null, defaulted: false },
        sources: { command: ok(1), legacy: { ...ok(0), data: { matched: 0, excluded_by_filter: true } } },
      },
    });
    const status = t.body.querySelector<HTMLSelectElement>('.toolbar select')!;
    status.value = 'phase:received';
    status.dispatchEvent(new Event('change'));
    await t.settle(() => t.text().includes('IR-2026-0002'));
    expect(t.text()).not.toContain('are not listed');
    expect(t.text()).not.toContain('handled in Command & response');
  });

  it('shows four figures and a Summary from the analytics over the same filters, and dashes for a store not in access (§3)', async () => {
    const blk = (data: unknown) => ({ status: 'available', reasons: [], complete: true, checked_at: T0, data });
    analytics = () => ({
      status: 200,
      body: {
        contract: 'sakuna-analytics-incidents-v1',
        range: { from: '2026-08-12', to: '2026-11-09', basis: 'server_received_at' },
        command: blk({
          total: 2,
          by_phase: { received: 1 },
          received_decided: { duplicate: 1, not_actionable: 0 },
          by_type: { flood: 1, fire: 1 },
          by_barangay: [{ barangay: 'Tawad', count: 2 }],
          by_source: { resident_app: 1, staff_intake: 1 },
          trend: { bucket: 'day', points: [{ start: '2026-11-09', count: 2 }] },
          timings: {},
        }),
        legacy: blk({
          total: 1,
          by_status: { New: 1 },
          by_type: { flood: 1 },
          by_barangay: [{ barangay: 'Tawad', count: 1 }],
          trend: { bucket: 'day', points: [{ start: '2026-11-09', count: 1 }] },
          timings: {},
        }),
        not_available: [],
      },
    });
    const t = await open('sa', '/sakuna/incident-reports');
    // FE-01: the four figures are the board banner's cards (label, then value).
    await t.settle(() => t.body.querySelectorAll('.bfigs .bfig').length === 4);
    const figs = Array.from(t.body.querySelectorAll('.bfigs .bfig')).map((x) => x.textContent!.replace(/\s+/g, ' ').trim());
    expect(figs).toEqual(['Reports in range3', 'From residents (app)1', 'Entered by staff1', 'From the older app1']);
    // No dates chosen: the figures use the register's own 90 days, so they match the list.
    const q = new URLSearchParams(t.calls('/staff/sakuna-analytics/incidents')[0].search);
    expect(q.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    t.button('Summary')!.click();
    t.harness.detectChanges();
    await t.settle(() => t.text().includes('By status'));
    expect(t.text()).toContain('New (older app)');
    // A reviewed report that only needs closing is its own row, so the rows still add up to the total.
    expect(t.text()).toContain('Reviewed, ready to close');
    analytics = () => ({
      status: 200,
      body: {
        contract: 'x',
        range: { from: '2026-08-12', to: '2026-11-09' },
        command: { status: 'denied', reasons: ['NO_ACCESS'], complete: false, checked_at: T0, data: null },
        legacy: blk({ total: 1, by_status: { New: 1 }, by_type: {}, by_barangay: [], trend: { bucket: 'day', points: [] }, timings: {} }),
        not_available: [],
      },
    });
    t.access.scopeFilter.set('Tawad');
    await t.settle(() => t.text().includes('From residents (app): not in your access'));
    expect(t.text()).toContain('Reports in range (your access)');
  });

  it('says in one line when the figures could not be loaded, instead of showing nothing (Kim 20 Nov 2026)', async () => {
    analytics = () => envelope(400, 'VALIDATION_FAILED', 'Choose a range of at most 3660 days') as { status: number; body: unknown };
    const t = await open('sa', '/sakuna/incident-reports');
    await t.settle(() => t.text().includes('IR-2026-0001') && t.text().includes('The figures could not be loaded.'));
    expect(t.body.querySelectorAll('p[role="status"]').length).toBeGreaterThan(0);
  });

  describe('P3-7 (26 Dec 2026): Refresh', () => {
    const list = (...items: RegisterItem[]) => ({
      status: 200,
      body: { items, next_cursor: null, sources: { command: ok(items.length), legacy: ok(0) } } satisfies RegisterPage,
    });
    const figures = (total: number) => {
      const blk = (data: unknown) => ({ status: 'available', reasons: [], complete: true, checked_at: T0, data });
      const none = { by_type: {}, by_barangay: [], trend: { bucket: 'day', points: [] }, timings: {} };
      return {
        status: 200,
        body: {
          contract: 'x',
          range: { from: '2026-08-12', to: '2026-11-09' },
          command: blk({ total, by_phase: { received: total }, by_source: { resident_app: total }, ...none }),
          legacy: blk({ total: 0, by_status: {}, ...none }),
          not_available: [],
        },
      };
    };
    const down = () => envelope(500, 'INTERNAL', 'boom') as { status: number; body: unknown };
    const parts = (t: Awaited<ReturnType<typeof open>>) => ({
      refs: () => Array.from(t.body.querySelectorAll('.blist tbody .t')).map((x) => x.textContent!.trim()),
      figs: () => Array.from(t.body.querySelectorAll('.bfigs .bfig dd')).map((x) => x.textContent!.trim()),
      again: () => t.body.querySelector<HTMLButtonElement>('app-as-of button'),
      tries: () => Array.from(t.body.querySelectorAll('button')).filter((b) => b.textContent!.trim() === 'Try again'),
    });

    it('a new report comes in; when it fails the reports and the figures stay, with the time they are from and one Try again', async () => {
      register = () => list(APP);
      analytics = () => figures(1);
      const t = await open('sa', '/sakuna/incident-reports'),
        { refs, figs, again, tries } = parts(t);
      await t.settle(() => refs().length === 1 && figs()[0] === '1' && again()?.disabled === false);
      expect(again()!.getAttribute('aria-label')).toBe('Refresh the reports');
      expect(t.text()).toMatch(/As of \d{1,2}:\d\d [AP]M/);
      // The hotline takes a call while the page stays open.
      register = () => list(STAFF, APP);
      analytics = () => figures(2);
      again()!.click();
      await t.settle(() => refs().length === 2 && figs()[0] === '2' && again()?.disabled === false);
      expect(refs()).toEqual(['IR-2026-0003', 'IR-2026-0002']);
      register = analytics = down;
      again()!.click();
      await t.settle(() => tries().length > 0 && again()?.disabled === false);
      expect(refs()).toEqual(['IR-2026-0003', 'IR-2026-0002']);
      expect(figs()[0]).toBe('2');
      expect(t.body.querySelector('.state.bad')!.textContent).toMatch(/What you see is from .+ [AP]M\./);
      // Both reads failed: one message, one button, and it reads both.
      expect(tries()).toHaveLength(1);
      expect(t.text()).not.toContain('The figures could not be loaded');
      register = () => list(STAFF);
      analytics = () => figures(3);
      tries()[0].click();
      await t.settle(() => refs().length === 1 && figs()[0] === '3');
      expect(tries()).toHaveLength(0);
    });

    it('another filter takes the reports of the old one away at once, and shows none of them when it can’t be read', async () => {
      register = () => list(STAFF, APP);
      analytics = () => figures(2);
      const t = await open('sa', '/sakuna/incident-reports'),
        { refs, figs, tries } = parts(t);
      await t.settle(() => refs().length === 2 && figs()[0] === '2');
      let answer!: () => void;
      const after = new Promise<void>((done) => (answer = done));
      register = () => ({ ...down(), after });
      const phase = t.body.querySelector<HTMLSelectElement>('.toolbar select')!;
      phase.value = 'phase:closed';
      phase.dispatchEvent(new Event('change'));
      await t.settle(() => t.text().includes('Loading incident reports'));
      expect(refs()).toEqual([]);
      // The figures don't follow the phase, so they stay.
      expect(figs()[0]).toBe('2');
      answer();
      await t.settle(() => tries().length === 1);
      expect(refs()).toEqual([]);
      expect(t.text()).not.toMatch(/What you see is from|No reports match/);
    });

    it('only the figures fail: the line says so with its own Try again, and the Summary keeps its charts', async () => {
      register = () => list(APP);
      analytics = () => figures(1);
      const t = await open('sa', '/sakuna/incident-reports'),
        { refs, figs, again, tries } = parts(t);
      await t.settle(() => refs().length === 1 && figs()[0] === '1' && again()?.disabled === false);
      analytics = down;
      again()!.click();
      await t.settle(() => tries().length === 1);
      expect(t.text()).toMatch(/The figures could not be loaded\..+What you see is from .+ [AP]M\./);
      expect([refs().length, figs()[0]]).toEqual([1, '1']);
      t.button('Summary')!.click();
      await t.settle(() => t.text().includes('By status'));
      expect(again()!.getAttribute('aria-label')).toBe('Refresh the summary');
      expect(t.body.querySelector('.state.bad')!.textContent).toMatch(/What you see is from .+ [AP]M\./);
      analytics = () => figures(4);
      tries()[0].click();
      await t.settle(() => figs()[0] === '4' && !t.body.querySelector('.state.bad'));
    });

    it('the next page that doesn’t come leaves the page shown, and the pager on it', async () => {
      const two = (c: Call) =>
        new URLSearchParams(c.search).get('cursor')
          ? down()
          : { status: 200, body: { items: [APP], next_cursor: 'c2', sources: { command: ok(12), legacy: ok(0) } } };
      register = two;
      analytics = () => figures(12);
      const t = await open('sa', '/sakuna/incident-reports'),
        { refs, tries } = parts(t);
      await t.settle(() => refs().length === 1);
      t.button('Next')!.click();
      await t.settle(() => t.body.querySelector('.state.bad') !== null);
      expect(refs()).toEqual(['IR-2026-0002']);
      expect(tries()).toHaveLength(1);
      expect(t.body.querySelector('app-cursor-pager .range')!.textContent).toContain('1–10 of 12');
      expect(t.button('Next')!.disabled).toBe(false);
    });
  });

  it('pages with the server cursor, forwards and back', async () => {
    register = (c) => {
      const cur = new URLSearchParams(c.search).get('cursor');
      return {
        status: 200,
        body: { items: cur ? [LEGACY] : [APP], next_cursor: cur ? null : 'c2', sources: { command: ok(1), legacy: ok(1) } },
      };
    };
    const t = await open('sa', '/sakuna/incident-reports');
    await t.settle(() => t.text().includes('IR-2026-0002'));
    t.button('Next')!.click();
    await t.settle(() => t.text().includes('IR-2026-0001') && !t.text().includes('IR-2026-0002'));
    // The pager sits on the list's top row and gives the range ("21–40 of 45"); here the server's total is 2.
    expect(t.body.querySelector('.bhead app-cursor-pager')!.textContent).toContain('of 2');
    expect(t.button('Previous')!.disabled).toBe(false);
    t.button('Previous')!.click();
    await t.settle(() => t.text().includes('IR-2026-0002'));
  });

  it('edge matrix O2: a report opened from page 2 of a filtered list leads back to that page, with the filters and the search', async () => {
    register = (c) => {
      const cur = new URLSearchParams(c.search).get('cursor');
      return {
        status: 200,
        body: { items: cur ? [LEGACY] : [APP], next_cursor: cur ? null : 'c2', sources: { command: ok(1), legacy: ok(1) } },
      };
    };
    const t = await open('sa', '/sakuna/incident-reports');
    await t.settle(() => t.text().includes('IR-2026-0002'));
    const source = t.body.querySelector<HTMLSelectElement>('select[aria-label="Filter by source"]')!;
    source.value = 'resident';
    source.dispatchEvent(new Event('change'));
    const box = () => t.body.querySelector<HTMLInputElement>('input[type="search"][placeholder^="Reference"]')!;
    const search = box();
    search.value = 'Samplename';
    search.dispatchEvent(new Event('input'));
    search.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }));
    await t.settle(() => t.calls('/staff/incident-register').some((c) => c.search.includes('q=Samplename')));
    await t.settle(() => t.button('Next')?.disabled === false);
    t.button('Next')!.click();
    await t.settle(() => t.router.url.endsWith('&page=2') && t.text().includes('IR-2026-0001'));
    // Staff look for a reporter by name: the filters and the page are in the address, the search only in memory (25 Dec 2026).
    const list = t.router.url;
    expect(list).toBe('/sakuna/incident-reports?source=resident&page=2');
    await t.harness.navigateByUrl('/sakuna/incident-reports/i1');
    await t.settle(() => t.text().includes('Synthetic: water rising'));
    const stored = JSON.stringify([Object.entries(sessionStorage), Object.entries(localStorage)]);
    expect(stored).not.toContain('Samplename');
    const before = t.calls('/staff/incident-register').length;
    expect(TestBed.inject(NavHistory).back()).toBe(true);
    await t.settle(() => !!box());
    expect(box().value).toBe('Samplename');
    await t.settle(() => t.text().includes('IR-2026-0001') && t.button('Previous')?.disabled === false);
    const asked = t.calls('/staff/incident-register').slice(before);
    expect(asked.length).toBe(1);
    const q = new URLSearchParams(asked[0].search);
    expect([q.get('source'), q.get('q'), q.get('cursor')]).toEqual(['resident', 'Samplename', 'c2']);
    expect(t.router.url).toBe(list);
    // The side menu's plain link, pressed while the list is open, clears it.
    await t.harness.navigateByUrl('/sakuna/incident-reports');
    await t.settle(() => t.text().includes('IR-2026-0002'));
    expect(t.router.url).toBe('/sakuna/incident-reports');
    expect(box().value).toBe('');
  });
  it('an older link with a name searched for works once, then the name is taken out of the address (25 Dec 2026)', async () => {
    const t = await open('sa', '/sakuna/incident-reports?phase=received&q=Samplename');
    await t.settle(() => t.router.url === '/sakuna/incident-reports?phase=received' && t.text().includes('IR-2026-0002'));
    const q = new URLSearchParams(t.calls('/staff/incident-register').at(-1)!.search);
    expect([q.get('phase'), q.get('q')]).toEqual(['received', 'Samplename']);
    expect(t.body.querySelector<HTMLInputElement>('input[type="search"][placeholder^="Reference"]')!.value).toBe('Samplename');
  });
  it('the received list says how many await validation and how many only need closing, as the tile counts them; nothing on an older server', async () => {
    const page = (items: RegisterItem[]) => ({
      status: 200,
      body: { items, next_cursor: null, sources: { command: ok(items.length), legacy: ok(0) } } satisfies RegisterPage,
    });
    register = () => page([row({ decision: 'duplicate' }), row({ ...STAFF, decision: null })]);
    counts = () => ({
      status: 200,
      body: {
        sources: { command: { ...ok(5), data: { by_phase: { received: 3 }, received_decided: { duplicate: 1, not_actionable: 1 } } } },
      },
    });
    const t = await open('sa', '/sakuna/incident-reports?phase=received');
    await t.settle(() => t.text().includes('5 received: 3 awaiting validation, 2 reviewed and ready to close.'));
    // The same filters as the list: received on any day.
    const asked = (path: string) => {
      const q = new URLSearchParams(t.calls(path).at(-1)!.search);
      q.delete('limit');
      return q.toString();
    };
    expect(asked('/staff/incident-register/summary')).toBe(asked('/staff/incident-register'));
    // Another step's list says nothing about it.
    const status = t.body.querySelector<HTMLSelectElement>('.toolbar select')!;
    status.value = 'phase:validated';
    status.dispatchEvent(new Event('change'));
    await t.settle(() => t.router.url.includes('phase=validated') && !t.text().includes('awaiting validation,'));
    // An older server sends no decision with its rows: it is not asked, and nothing more is said.
    const before = t.calls('/staff/incident-register/summary').length;
    register = () => page([APP, STAFF]);
    await t.harness.navigateByUrl('/sakuna/incident-reports?phase=received');
    await t.settle(() => t.text().includes('Only reports in the Received phase.') && t.text().includes('IR-2026-0002'));
    expect(t.calls('/staff/incident-register/summary').length).toBe(before);
    expect(t.text()).not.toContain('awaiting validation,');
  });
  it('edge matrix O2: a copied link to page 2 opens the first page, and drops the page it never read', async () => {
    const t = await open('sa', '/sakuna/incident-reports?phase=received&page=2');
    await t.settle(() => t.text().includes('IR-2026-0002') && t.router.url === '/sakuna/incident-reports?phase=received');
    const q = new URLSearchParams(t.calls('/staff/incident-register').at(-1)!.search);
    expect([q.get('phase'), q.get('cursor')]).toEqual(['received', null]);
  });
  it('edge matrix O5: a page of reports with no location has one line and no empty map', async () => {
    const t = await open('sa', '/sakuna/incident-reports');
    if (t.button('Map and list')!.getAttribute('aria-pressed') !== 'true') t.button('Map and list')!.click();
    await t.settle(() => t.text().includes('IR-2026-0002'));
    expect(t.body.querySelector('app-incident-map')).toBeNull();
    expect(t.text()).toContain('0 of 3 reports on this page have a location, so there is no map to show.');
  });

  it('opens an older-app report on its own page, with its photo, and acknowledges then closes it with the version', async () => {
    const t = await open('tawad1', '/sakuna/incident-reports/i1');
    await t.settle(() => t.text().includes('Synthetic: water rising'));
    expect(t.text()).toContain('Resident (older app)');
    expect(t.text()).toContain('Synthetic Resident B');
    expect(t.text()).not.toContain('09000000000'); // the mobile number is not shown
    await t.settle(() => !!t.body.querySelector('img.photo'));
    expect(t.calls('/staff/incidents/i1/photo').length).toBe(1);
    t.button('Acknowledge')!.click();
    await t.settle(() => t.text().includes('Acknowledged. The resident sees'));
    expect(t.calls('/staff/incidents/i1/transition', 'POST')[0].body).toEqual({ to: 'Acknowledged', version: 1 });
    // The page's own Close: the side menu, folded on a phone, has one too.
    t.button('Close', t.body.querySelector('main')!)!.click();
    t.harness.detectChanges();
    const dialog = t.body.querySelector('[role=alertdialog]')!;
    expect(t.button('Close', dialog)!.disabled).toBe(true);
    const box = dialog.querySelector('textarea')!;
    box.value = 'Synthetic: pumped out; road open again.';
    box.dispatchEvent(new Event('input'));
    t.harness.detectChanges();
    t.button('Close', dialog)!.click();
    await t.settle(() => t.text().includes('The report is closed.'));
    expect(t.calls('/staff/incidents/i1/transition', 'POST')[1].body).toEqual({
      to: 'Closed',
      remarks: 'Synthetic: pumped out; road open again.',
      version: 2,
    });
  });

  it('says in its window why the report could not be closed, and brings the reason for Acknowledge into view (26 Dec 2026)', async () => {
    const t = await open('tawad1', '/sakuna/incident-reports/i1');
    await t.settle(() => !!t.button('Acknowledge'));
    failing = true;
    const reason = () => t.body.querySelector<HTMLElement>('app-live-incident-legacy [role=alert]');
    t.button('Acknowledge')!.click();
    await t.settle(() => !!reason() && document.activeElement === reason());
    t.button('Close', t.body.querySelector('main')!)!.click();
    t.harness.detectChanges();
    expect(reason()).toBeNull(); // it was about the press before
    const dialog = t.body.querySelector('[role=alertdialog]')!;
    const box = dialog.querySelector('textarea')!;
    box.value = 'Synthetic: pumped out; road open again.';
    box.dispatchEvent(new Event('input'));
    t.harness.detectChanges();
    t.button('Close', dialog)!.click();
    await t.settle(() => !!dialog.querySelector('[role=alert]')?.textContent?.trim());
    expect(t.body.querySelectorAll('app-live-incident-legacy [role=alert]')).toHaveLength(1);
    failing = false;
    t.button('Close', dialog)!.click();
    await t.settle(() => t.text().includes('The report is closed.'));
  });

  it('reloads instead of overwriting when someone else changed the report', async () => {
    const t = await open('tawad1', '/sakuna/incident-reports/i1');
    await t.settle(() => !!t.button('Acknowledge'));
    legacy = { ...legacy, version: 2 } as typeof legacy;
    t.button('Acknowledge')!.click();
    await t.settle(() => t.text().includes('Someone else changed this report'));
    expect(t.calls('/staff/incidents/i1').length).toBe(2);
  });

  it('a viewer without Respond sees the report but no actions; a missing photo is said plainly', async () => {
    legacy = legacyRecord({ photo_file_id: null });
    const t = await open('viewer', '/sakuna/incident-reports/i1');
    await t.settle(() => t.text().includes('Synthetic: water rising'));
    expect(t.button('Acknowledge')).toBeUndefined();
    expect(t.text().replace(/\s+/g, ' ')).toContain(
      'You can read this report, but not answer it. Who can acknowledge it and close it: the MDRRMO.',
    );
    expect(t.text()).toContain('No photo was sent with this report.');
    expect(t.calls('/staff/incidents/i1/photo').length).toBe(0);
  });

  it('a report handled under Command & response opens its case there', async () => {
    api.on(
      (c) => (c.method === 'GET' && c.path === '/staff/incidents/' + CMD_ID ? envelope(409, 'COMMAND_ENDPOINT_REQUIRED') : undefined),
      true,
    );
    api.on((c) => (c.path.startsWith('/staff/command') ? envelope(403, 'NO_ACCESS') : undefined), true);
    const t = await open('sa', '/sakuna/incident-reports/' + CMD_ID);
    await t.settle(() => t.router.url === '/sakuna/command-and-response/incident/' + CMD_ID);
  });

  it('a work-queue ref for a report now handled in Command & response opens the case, found through the register (QA F-a)', async () => {
    api.on(
      (c) => (c.method === 'GET' && c.path === '/staff/incidents/IR-2026-0002' ? envelope(409, 'COMMAND_ENDPOINT_REQUIRED') : undefined),
      true,
    );
    api.on((c) => (c.path.startsWith('/staff/command') ? envelope(403, 'NO_ACCESS') : undefined), true);
    const t = await open('sa', '/sakuna/incident-reports?open=IR-2026-0002');
    await t.settle(() => t.router.url === '/sakuna/command-and-response/incident/' + CMD_ID);
    const lookup = t
      .calls('/staff/incident-register')
      .map((c) => new URLSearchParams(c.search))
      .find((q) => q.get('q') === 'IR-2026-0002');
    expect(lookup).toBeTruthy();
  });

  it('a ref the person cannot see under Command & response says so instead of guessing', async () => {
    api.on(
      (c) => (c.method === 'GET' && c.path === '/staff/incidents/IR-2026-0009' ? envelope(409, 'COMMAND_ENDPOINT_REQUIRED') : undefined),
      true,
    );
    register = () => ({ status: 200, body: { items: [], next_cursor: null, sources: { command: denied, legacy: ok(0) } } });
    const t = await open('tawad1', '/sakuna/incident-reports/IR-2026-0009');
    await t.settle(() => t.text().includes('your access does not include it there'));
    expect(t.router.url).toBe('/sakuna/incident-reports/IR-2026-0009');
  });

  it("says a figure is ruled out by the person's own filter, not by access, and that status and search do not narrow the figures (QA R2, R3)", async () => {
    const blk = (data: unknown) => ({ status: 'available', reasons: [], complete: true, checked_at: T0, data });
    analytics = (c) => {
      const src = new URLSearchParams(c.search).get('source');
      return {
        status: 200,
        body: {
          contract: 'sakuna-analytics-incidents-v1',
          range: { from: '2026-08-12', to: '2026-11-09', basis: 'server_received_at' },
          command: blk({
            total: 1,
            by_phase: { received: 1 },
            by_type: {},
            by_barangay: [],
            by_source: { resident_app: 1 },
            trend: { bucket: 'day', points: [] },
            timings: {},
          }),
          legacy:
            src === 'resident'
              ? blk({ excluded_by_filter: true })
              : blk({ total: 1, by_status: { New: 1 }, by_type: {}, by_barangay: [], trend: { bucket: 'day', points: [] }, timings: {} }),
          not_available: [],
        },
      };
    };
    const t = await open('sa', '/sakuna/incident-reports');
    await t.settle(() => t.body.querySelectorAll('.bfigs .bfig').length === 4);
    const source = t.body.querySelector<HTMLSelectElement>('select[aria-label="Filter by source"]')!;
    source.value = 'resident';
    source.dispatchEvent(new Event('change'));
    await t.settle(() => t.text().includes('From the older app: not included by your filter'));
    expect(t.text()).toContain('Entered by staff: not included by your filter');
    expect(t.text()).not.toContain('not in your access');
    expect(t.text()).not.toContain('(your access)');
    expect(t.text()).not.toContain('narrow the list below');
    const status = t.body.querySelector<HTMLSelectElement>('.toolbar select')!;
    status.value = 'phase:received';
    status.dispatchEvent(new Event('change'));
    await t.settle(() => t.text().includes('The status, disaster and search filters narrow the list below, not the figures.'));
  });

  describe('Sakuna step 6: the Disaster filter and column', () => {
    const OLD = 'a1a1a1a1-0000-4000-8000-000000000001',
      NEW = 'b2b2b2b2-0000-4000-8000-000000000002',
      GONE = 'c3c3c3c3-0000-4000-8000-000000000003';
    let events: (c: Call) => { status: number; body: unknown };
    beforeEach(() => {
      // Two pages of disaster names; the older one comes first so the newest-first order is the page's own.
      events = (c) =>
        new URLSearchParams(c.search).get('cursor')
          ? {
              status: 200,
              body: { items: [{ id: NEW, version: 1, name: 'Sample typhoon (test)', started_on: '2026-11-01' }], next_cursor: null },
            }
          : {
              status: 200,
              body: { items: [{ id: OLD, version: 1, name: 'Sample flood (test)', started_on: '2026-09-24' }], next_cursor: 'p2' },
            };
      api.on((c) => (c.method === 'GET' && c.path === '/staff/command-events' ? events(c) : undefined), true);
      register = (c) => {
        const e = new URLSearchParams(c.search).get('event_id');
        const items =
          e === 'none'
            ? [{ ...STAFF, event_id: null }, LEGACY]
            : e === NEW
              ? [{ ...APP, event_id: NEW }]
              : [{ ...APP, event_id: NEW }, { ...STAFF, event_id: GONE }, LEGACY];
        return {
          status: 200,
          body: {
            items,
            next_cursor: null,
            sources: {
              command: ok(items.length - (items.includes(LEGACY) ? 1 : 0)),
              legacy: e && e !== 'none' ? { ...ok(0), data: { matched: 0, excluded_by_filter: true } } : ok(1),
            },
          },
        };
      };
    });
    const disasterSelect = (body: HTMLElement) =>
      Array.from(body.querySelectorAll<HTMLLabelElement>('.toolbar label.fp'))
        .find((l) => l.querySelector('span.pl')?.textContent?.trim() === 'Disaster')!
        .querySelector('select')!;

    it("names each report's disaster, filters by a disaster or by not linked, and clears", async () => {
      const t = await open('sa', '/sakuna/incident-reports');
      await t.settle(() => t.text().includes('Sample typhoon (test)') && t.text().includes('IR-2026-0001'));
      t.button('List only')!.click();
      await t.settle(() => t.body.querySelectorAll('tbody td.disaster').length === 3);
      // Names are read page by page (both pages here), newest first, after "All reports" and "Not linked to a disaster".
      expect(t.calls('/staff/command-events').length).toBe(2);
      const select = disasterSelect(t.body);
      expect(Array.from(select.options).map((o) => o.textContent!.trim())).toEqual([
        'All reports',
        'Not linked to a disaster',
        'Sample typhoon (test)',
        'Sample flood (test)',
      ]);
      // The column: a known disaster by name, one not in the names as "Linked" (never its id), an older-app report as "Not linked".
      expect(Array.from(t.body.querySelectorAll('tbody td.disaster')).map((d) => d.textContent!.trim())).toEqual([
        'Sample typhoon (test)',
        'Linked',
        'Not linked',
      ]);
      expect(t.text()).not.toContain(GONE);
      select.value = 'none';
      select.dispatchEvent(new Event('change'));
      await t.settle(() => t.calls('/staff/incident-register').some((c) => new URLSearchParams(c.search).get('event_id') === 'none'));
      await t.settle(() => t.body.querySelectorAll('tbody td.disaster').length === 2);
      expect(t.text()).not.toContain('IR-2026-0002');
      expect(Array.from(t.body.querySelectorAll('tbody td.disaster')).map((d) => d.textContent!.trim())).toEqual([
        'Not linked',
        'Not linked',
      ]);
      // The figures do not use the disaster filter, and say so.
      expect(t.text()).toContain('The status, disaster and search filters narrow the list below, not the figures.');
      // Sakuna review (23 Dec 2026): the unlinked list says how to link a report to a disaster.
      expect(t.body.querySelector('.link-how')?.textContent).toContain('choose the disaster in its Disaster box');
      select.value = NEW;
      select.dispatchEvent(new Event('change'));
      await t.settle(() => t.calls('/staff/incident-register').some((c) => new URLSearchParams(c.search).get('event_id') === NEW));
      await t.settle(() => t.text().includes('IR-2026-0002') && !t.text().includes('IR-2026-0001'));
      t.button('Clear filters')!.click();
      await t.settle(() => t.text().includes('IR-2026-0001'));
      expect(new URLSearchParams(t.calls('/staff/incident-register').at(-1)!.search).get('event_id')).toBeNull();
      expect(disasterSelect(t.body).value).toBe('');
    });

    it('linking the ticked reports to a disaster says so in the corner, also when one could not be linked (30 Dec 2026)', async () => {
      const two = { ...STAFF, id: '33333333-2222-4333-8444-555555555555', ref: 'IR-2026-0009', event_id: null };
      register = () => ({
        status: 200,
        body: { items: [{ ...STAFF, event_id: null }, two], next_cursor: null, sources: { command: ok(2), legacy: ok(0) } },
      });
      let answer: (() => ReturnType<typeof envelope>) | null = () => envelope(409, 'VERSION_CONFLICT');
      api.on((c) => {
        if (c.method !== 'POST' || !c.path.endsWith('/disaster')) return undefined;
        return answer && c.path.includes(two.id) ? answer() : { status: 200, body: {} };
      }, true);
      const t = await open('sa', '/sakuna/incident-reports?event=none&link_to=' + NEW);
      const ticks = () => Array.from(t.body.querySelectorAll<HTMLInputElement>('input[aria-label^="Tick IR-"]'));
      const link = () => t.button('Link the ticked reports to Sample typhoon (test)');
      const said = () =>
        TestBed.inject(Toasts)
          .list()
          .map((x) => x.text);
      await t.settle(() => ticks().length === 2 && !!link());
      for (const box of ticks()) box.click();
      await t.settle(() => link()!.disabled === false);
      link()!.click();
      await t.settle(() => said().length === 1);
      expect(said()[0]).toBe('1 report is linked to Sample typhoon (test). 1 could not be linked. See above the list.');
      // No answer isn't a no: it may be linked, so it isn't called "not linked".
      answer = () => envelope(503, 'UNAVAILABLE');
      await t.settle(() => link()?.disabled === false);
      link()!.click();
      await t.settle(() => said().length === 2);
      expect(said()[1]).toBe('For 1 no answer came back. See above the list.');
      expect(t.text()).toContain('No answer came back for IR-2026-0009. If it still says Not linked below, link it again.');
      expect(t.text()).not.toContain('Not linked: IR-2026-0009');
      // The one that could not be linked keeps its tick, so one more press is enough.
      answer = null;
      await t.settle(() => link()?.disabled === false);
      link()!.click();
      await t.settle(() => said().length === 3);
      expect(said()[2]).toBe('1 report is linked to Sample typhoon (test).');
    });

    it('test matrix E5.4: the "Map and list" table has a Disaster column too, naming each report\'s disaster', async () => {
      const t = await open('sa', '/sakuna/incident-reports');
      if (t.button('Map and list')!.getAttribute('aria-pressed') !== 'true') t.button('Map and list')!.click();
      await t.settle(
        () => t.body.querySelectorAll('.mapsplit tbody td.disaster').length === 3 && t.text().includes('Sample typhoon (test)'),
      );
      expect(Array.from(t.body.querySelectorAll('.mapsplit thead th')).map((h) => h.textContent!.trim())).toEqual([
        'Reference',
        'Type · barangay',
        'Urgency',
        'Disaster',
        'Step',
        'Updated',
      ]);
      // DR-17: each report's urgency shows here too, as in "List only".
      expect(t.body.querySelectorAll('.mapsplit tbody td.sev').length).toBe(3);
      expect(t.body.querySelector('.mapsplit tbody td.sev .tag')?.textContent?.trim()).toBeTruthy();
      // A known disaster by name, one not among the names read as "Linked" (never its id), an older-app report as "Not linked".
      expect(Array.from(t.body.querySelectorAll('.mapsplit tbody td.disaster')).map((d) => d.textContent!.trim())).toEqual([
        'Sample typhoon (test)',
        'Linked',
        'Not linked',
      ]);
      expect(t.text()).not.toContain(GONE);
      // The Disaster filter is there in this layout as well (in the Filters panel).
      expect(Array.from(disasterSelect(t.body).options).map((o) => o.textContent!.trim())).toContain('Sample typhoon (test)');
    });

    it('opens on a disaster from a `?event=` link, and its exports carry the same filter', async () => {
      const t = await open('sa', '/sakuna/incident-reports?event=' + NEW);
      await t.settle(() => t.text().includes('IR-2026-0002') && t.text().includes('Sample typhoon (test)'));
      const first = new URLSearchParams(t.calls('/staff/incident-register')[0].search);
      expect(first.get('event_id')).toBe(NEW);
      expect(t.calls('/staff/incident-register').every((c) => new URLSearchParams(c.search).get('event_id') === NEW)).toBe(true);
      expect(disasterSelect(t.body).value).toBe(NEW);
      expect(t.button('Clear filters')).toBeTruthy();
      t.harness.detectChanges();
      const board = t.harness.fixture.debugElement.query(By.directive(SakunaIncidentsBoard)).componentInstance as SakunaIncidentsBoard;
      expect(board.exportQuery().event_id).toBe(NEW);
    });

    it('opens on reports not linked to a disaster (`?event=none`), and still filters when the names cannot be read', async () => {
      events = () => envelope(403, 'FORBIDDEN') as { status: number; body: unknown };
      const t = await open('sa', '/sakuna/incident-reports?event=none');
      await t.settle(() => t.text().includes('IR-2026-0001'));
      expect(new URLSearchParams(t.calls('/staff/incident-register')[0].search).get('event_id')).toBe('none');
      const select = disasterSelect(t.body);
      expect(Array.from(select.options).map((o) => o.textContent!.trim())).toEqual(['All reports', 'Not linked to a disaster']);
      expect(select.value).toBe('none');
    });

    it('FI-39 (24 Dec 2026): from a disaster, ticked app reports are linked to it at once', async () => {
      const linked: string[] = [];
      api.on((c) => {
        if (c.method === 'POST' && c.path === '/staff/command-incidents/' + STAFF.id + '/disaster') {
          linked.push((c.body as { event_id: string }).event_id);
          return { status: 200, body: {} };
        }
        return undefined;
      }, true);
      const t = await open('sa', '/sakuna/incident-reports?event=none&link_to=' + NEW);
      const label = 'Link the ticked reports to Sample typhoon (test)';
      await t.settle(() => !!t.button(label));
      expect(t.button(label)!.disabled).toBe(true);
      // Older-app reports have no tick box: they are linked on their own pages.
      const boxes = Array.from(t.body.querySelectorAll<HTMLInputElement>('td.tk input[type=checkbox]'));
      expect(boxes.map((b) => b.getAttribute('aria-label'))).toEqual(['Tick IR-2026-0003']);
      boxes[0].click();
      await t.settle(() => !t.button(label)!.disabled);
      t.button(label)!.click();
      await t.settle(() => t.text().includes('1 report linked to Sample typhoon (test).'));
      expect(linked).toEqual([NEW]);
    });

    it('R4 (25 Dec 2026): ticks stay after looking into a report and coming back, and on a report that could not be linked', async () => {
      const LATER = { ...STAFF, id: '11111111-2222-4333-8444-666666666666', ref: 'IR-2026-0004' };
      const linked: string[] = [];
      register = () => ({
        status: 200,
        body: {
          items: [STAFF, LATER, LEGACY].filter((x) => !linked.includes(x.id)),
          next_cursor: null,
          sources: { command: ok(2), legacy: ok(1) },
        } satisfies RegisterPage,
      });
      api.on((c) => {
        if (c.method !== 'POST' || !c.path.endsWith('/disaster')) return undefined;
        if (c.path.includes(LATER.id))
          return envelope(409, 'STALE', 'Someone else changed this report') as { status: number; body: unknown };
        linked.push(STAFF.id);
        return { status: 200, body: {} };
      }, true);
      const t = await open('sa', '/sakuna/incident-reports?event=none&link_to=' + NEW);
      const label = 'Link the ticked reports to Sample typhoon (test)';
      const boxes = () => Array.from(t.body.querySelectorAll<HTMLInputElement>('td.tk input[type=checkbox]'));
      const ticked = () =>
        boxes()
          .filter((b) => b.checked)
          .map((b) => b.getAttribute('aria-label'));
      await t.settle(() => !!t.button(label) && boxes().length === 2);
      for (const b of boxes()) b.click();
      await t.settle(() => t.text().includes('2 ticked'));
      // One report is looked into before they are linked.
      await t.harness.navigateByUrl('/sakuna/incident-reports/i1');
      await t.settle(() => t.text().includes('Synthetic: water rising'));
      expect(TestBed.inject(NavHistory).back()).toBe(true);
      await t.settle(() => !!t.button(label) && boxes().length === 2);
      expect(ticked()).toEqual(['Tick IR-2026-0003', 'Tick IR-2026-0004']);
      // One is linked; the other was changed by someone else, and stays ticked to press again.
      t.button(label)!.click();
      await t.settle(() => boxes().length === 1 && !!t.button(label));
      expect(t.text()).toContain('1 report linked to Sample typhoon (test). Not linked: IR-2026-0004: ');
      expect(ticked()).toEqual(['Tick IR-2026-0004']);
      expect(t.button(label)!.disabled).toBe(false);
    });
  });

  it('follows a work-queue `?open=<ref>` link to the record, and the work queue opens the record by id', async () => {
    const t = await open('tawad1', '/sakuna/incident-reports?open=IR-2026-0001');
    await t.settle(() => t.router.url === '/sakuna/incident-reports/IR-2026-0001');
    await t.settle(() => t.text().includes('Synthetic: water rising'));
    expect(
      workDestination({
        kind: 'incident',
        id: 'i1',
        ref: 'IR-2026-0001',
        title: 'x',
        who: null,
        barangay: 'Tawad',
        status: 'New',
        since: T0,
        action: 'Acknowledge',
        link: '/sakuna/incident-reports?open=IR-2026-0001',
      }),
    ).toEqual({ commands: ['/sakuna/incident-reports', 'i1'], exact: true });
  });

  it('never follows an outside or odd server link, and keeps the existing status words (Q-05)', () => {
    expect(recordRoute({ ...APP, open: { route: 'https://evil.test/x' } })).toEqual(['/sakuna/command-and-response/incident', CMD_ID]);
    expect(recordRoute({ ...LEGACY, open: { route: '/sakuna/incident-reports/../access' } })).toEqual(['/sakuna/incident-reports', 'i1']);
    expect(recordRoute({ ...LEGACY, open: null })).toEqual(['/sakuna/incident-reports', 'i1']);
    expect(statusLabel({ kind: 'command', phase: 'closure_review', legacy_status: null })).toBe('Closure review');
    expect(statusLabel({ kind: 'legacy', phase: null, legacy_status: 'Acknowledged' })).toBe('Acknowledged');
    expect(sourceLabel({ source: { channel: 'legacy_adopted', staff_channel: null } })).toBe('Older app report, adopted');
    expect(sourceLabel({ source: { channel: 'staff_intake', staff_channel: 'walk_in' } })).toBe('Staff · walk-in');
  });

  it('Improvements (14 Dec 2026): a report from the app shows the word the resident sees; staff and older-app rows do not', () => {
    const row = (channel: RegisterItem['source']['channel'], phase: string | null, kind: RegisterItem['kind'] = 'command') => ({
      kind,
      phase,
      source: { channel, staff_channel: null },
    });
    expect(residentStatus(row('resident_app', 'responding'))).toBe('Processing');
    expect(residentStatus(row('resident_app', 'closure_review'))).toBe('Under Verification');
    expect(residentStatus(row('resident_app', 'closed'))).toBe('Completed');
    // Edge cases L9: a report found a duplicate reads Under Review in the app until it is closed.
    expect(residentStatus({ ...row('resident_app', 'received'), decision: 'duplicate' })).toBe('Under Review');
    expect(residentStatus({ ...row('resident_app', 'received'), decision: 'validate' })).toBe('Submitted');
    expect(residentStatus(row('staff_intake', 'responding'))).toBeNull();
    // The received reports split as the Awaiting validation tile counts them; nothing on an older server, or with none reviewed.
    const split = (received: number | undefined, decided?: { duplicate: number; not_actionable: number }) =>
      receivedSplit({
        sources: {
          command: {
            status: 'available',
            reasons: [],
            complete: true,
            checked_at: '',
            data: { by_phase: received === undefined ? {} : { received }, received_decided: decided },
          },
        },
      });
    expect(split(3, { duplicate: 1, not_actionable: 1 })).toBe('5 received: 3 awaiting validation, 2 reviewed and ready to close.');
    expect(split(undefined, { duplicate: 0, not_actionable: 2 })).toBe(
      '2 received: none awaiting validation, 2 reviewed and ready to close.',
    );
    expect([split(3, { duplicate: 0, not_actionable: 0 }), split(3), receivedSplit(null)]).toEqual(['', '', '']);
    expect(residentStatus(row('legacy_resident', null, 'legacy'))).toBeNull();
    expect(PHASE_CHOICES.find(([k]) => k === 'responding')![1]).toBe('Responding');
    expect(PHASE_CHOICES.find(([k]) => k === 'closed')![1]).toBe('Closed');
    expect(PHASE_CHOICES.map(([k]) => k)).not.toContain('legacy_closed');
  });
});

describe('Sakuna v2 D1: Evacuation centers for someone without Center profiles', () => {
  let api: ReturnType<typeof fakeBackend>;
  beforeEach(() => {
    sessionStorage.clear();
    api = fakeBackend();
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  it('explains instead of ending on "no access", and offers the Sakuna pages the person can open', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('viewer@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/sakuna/evacuation-centres');
    const router = TestBed.inject(Router);
    expect(router.url).toBe('/sakuna/evacuation-centres/not-available');
    const text = harness.routeNativeElement!.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('The center directory is not available to you');
    expect(text).toContain('Center profiles');
    const links = Array.from(harness.routeNativeElement!.querySelectorAll('nav[aria-label="Sakuna pages you can open"] a')).map((a) =>
      a.getAttribute('href'),
    );
    expect(links).toContain('/sakuna/incident-reports');
    expect(links).not.toContain('/sakuna/evacuation-centres');
  });

  it('someone with no Sakuna center access at all still gets "no access"', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('tawad1@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/sakuna/evacuation-centres');
    expect(TestBed.inject(Router).url).toBe('/no-access');
  });
});
