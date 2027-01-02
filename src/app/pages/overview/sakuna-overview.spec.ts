import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { CoordinationApi } from '../../core/coordination-api';
import { ApiError } from '../../core/api-client';
import { BarangayIds } from '../../core/incident-register-api';
import { SakunaOverviewApi, openReportsLine } from '../../core/sakuna-analytics-api';
import { until } from '../../../testing/until';
import { dateShort } from '../../core/dates';
import { SakunaOverview } from './sakuna-overview';
import { PinnedDisasters } from '../../core/disasters-api';

/**
 * DB-13 (OVERVIEW-SPEC §7.1): the Sakuna overview from stored figures only. Checked-in and hand-reported people are
 * never summed, there is one dispatch definition, a denied source is a sentence (never 0), and a scoped person sees
 * only their barangays.
 */
const T0 = '2026-11-10T06:41:00.000Z';
const ok = <T>(data: T) => ({ status: 'available' as const, reasons: [], complete: true, checked_at: T0, data });
const denied = (r = 'NO_ACCESS') => ({ status: 'denied' as const, reasons: [r], complete: false, checked_at: T0, data: null });
const timing = (n: number, m: number | null) => ({
  n,
  median_minutes: m,
  p90_minutes: m === null ? null : m * 3,
  basis: 'server_recorded_at',
});
const head = {
  generated_at: T0,
  test_data: true,
  test_data_reasons: ['NON_PRODUCTION'],
  range: { from: '2026-11-04', to: '2026-11-10' },
  not_available: [],
};
const cmp = (blocks: Record<string, Record<string, number | null>>) => ({
  basis: 'previous_period',
  range: { from: '2026-10-28', to: '2026-11-03' },
  blocks: Object.fromEntries(Object.entries(blocks).map(([k, v]) => [k, ok(v)])),
});

const steps = [
  {
    step: 'received_to_validated',
    from_phase: 'received',
    to_phase: 'validated',
    n: 12,
    median_minutes: 40,
    p90_minutes: 190,
    basis: 'server_recorded_at',
  },
  {
    step: 'validated_to_dispatched',
    from_phase: 'validated',
    to_phase: 'dispatched',
    n: 4,
    median_minutes: null,
    p90_minutes: null,
    basis: 'server_recorded_at',
  },
];
const INCIDENTS = {
  ...head,
  contract: 'sakuna-analytics-incidents-v1',
  command: ok({
    total: 9,
    by_phase: { received: 3, validated: 2, closed: 4 },
    by_type: { sos: 6, flood: 3 },
    by_barangay: [
      { barangay: 'Tawad', count: 6 },
      { barangay: 'Bacolod', count: 3 },
    ],
    by_source: { resident_app: 5, staff_intake: 4 },
    resolution: { active: 5 },
    trend: {
      bucket: 'day',
      points: [
        { start: '2026-11-09', count: 4 },
        { start: '2026-11-10', count: 5 },
      ],
    },
    timings: { to_first_dispatch: timing(12, 28) },
    step_timings: steps,
    step_timings_min_n: 5,
    active_now: 4,
    active_now_reason: null,
  }),
  legacy: ok({
    total: 3,
    by_status: { New: 1, Acknowledged: 1, Closed: 1 },
    by_type: { flood: 3 },
    by_barangay: [
      { barangay: 'Tawad', count: 2 },
      { barangay: 'Bara', count: 1 },
    ],
    trend: { bucket: 'day', points: [{ start: '2026-11-10', count: 3 }] },
    timings: {},
    open_now: 3,
  }),
  // Sakuna dashboard additions (owner, 30 Nov 2026): the active incidents now, with their places.
  active: {
    total: 4,
    with_location: 3,
    items: [
      {
        id: 'i4',
        reference_no: 'IR-2026-0004',
        type: 'flood',
        barangay: 'Tawad',
        phase: 'received',
        lat: 0.02,
        lng: 0.01,
        updated_at: T0,
        sos: false,
      },
      {
        id: 'i3',
        reference_no: 'IR-2026-0003',
        type: 'sos',
        barangay: 'Bacolod',
        phase: 'responding',
        lat: 0.01,
        lng: 0.03,
        updated_at: T0,
        sos: true,
      },
      {
        id: 'i2',
        reference_no: 'IR-2026-0002',
        type: 'flood',
        barangay: 'Tawad',
        phase: 'received',
        lat: null,
        lng: null,
        updated_at: T0,
        sos: false,
      },
      {
        id: 'i1',
        reference_no: 'IR-2026-0001',
        type: 'rescue',
        barangay: 'Bara',
        phase: 'dispatched',
        lat: 0.015,
        lng: 0.02,
        updated_at: T0,
        sos: false,
      },
    ],
  },
  summary: ['7 incidents are active now: 4 in command and 3 from the older app.'],
  compare: cmp({
    command: { 'resolution.active': 1, 'by_type.sos': 2, 'timings.to_first_dispatch.median_minutes': 34, 'timings.to_first_dispatch.n': 9 },
    legacy: { 'by_status.New': 0, 'by_status.Acknowledged': 1 },
  }),
};
const CENTRES = {
  ...head,
  contract: 'sakuna-analytics-centres-v1',
  listing: ok({
    total: 2,
    sample: 2,
    by_reported_status: {},
    manual_occupancy: {
      label: 'reported_manual_not_admissions',
      items: [{ centre_id: 'l1', name: 'Sample listing A (test only)', capacity: 500, reported_occupancy: 268, is_sample: true }],
    },
  }),
  profiles: ok({ total: 1, by_reported_status: {}, reported_capacity: { label: 'x', people: null, unknown_centres: 0 } }),
  roster: ok({
    scope: 'x',
    present_people: 982,
    by_centre: [{ centre_id: 'c1', name: 'Sample center A (test only)', present_people: 982, present_families: 240 }],
  }),
  managed: ok({
    assigned_centres: 1,
    evaluated_centres: 1,
    reported_open_centres: 1,
    current_approved_centres: 1,
    unknown_centres: 0,
    present_people: 982,
    reserved_people: 10,
    approved_capacity_people: 1680,
    capacity_residual_people: 688,
    by_centre: [{ centre_id: 'c1', name: 'Sample center A (test only)', present: 982, reserved: 10, capacity: 1000, residual: 8 }],
    excluded: [],
  }),
  flows: ok({
    bucket: 'day',
    basis: 'server_recorded_history',
    points: [{ start: '2026-11-10', arrived_people: 5, checked_out_people: 1, transfer_departed_people: 0, transfer_received_people: 2 }],
  }),
  open_centres: 1,
  families_sheltered: 240,
  support_needs: {
    families_sheltered: 240,
    families_with_record: 229,
    needs: [
      { key: 'senior', label: 'Senior citizen', families: 28 },
      { key: 'infant', label: 'Infant', families: 34 },
      { key: 'assisted_evacuation', label: 'Help to evacuate', families: 0 },
    ],
    by_centre: [{ centre_id: 'c1', needs: { infant: 34, senior: 28, pwd: 0, medical: 0, mobility: 0, assisted_evacuation: 0 } }],
  },
  summary: ['982 people are checked in at evacuation centers now, plus 268 reported by hand.'],
  compare: null,
};
const ADVISORIES = {
  ...head,
  contract: 'sakuna-analytics-advisories-v1',
  managed: ok({
    created_in_range: 3,
    by_state: { published: 3 },
    by_level: {},
    by_audience: {},
    in_effect_now: 5,
    in_effect_by_level: { danger: 2, warning: 2, info: 1 },
    expired_published: 0,
    published_trend: { bucket: 'day', points: [] },
  }),
  legacy: ok({
    created_in_range: 0,
    by_status: {},
    by_level: {},
    in_effect_now: 1,
    in_effect_by_level: { danger: 0, warning: 1, info: 0 },
    notices_addressed: 0,
    published_trend: { bucket: 'day', points: [] },
  }),
  in_effect_items: [
    { id: 'a1', title: 'Sample flood advisory', level: 'danger', area_label: 'Tawad, Bacolod', published_at: T0, event_id: null },
    { id: 'a2', title: 'Sample evacuation guidance', level: 'warning', area_label: 'Whole LGU', published_at: T0, event_id: 'e1' },
  ],
  summary: ['6 advisories are in effect now.'],
  compare: null,
};
const SUMMARY = {
  ...head,
  contract: 'sakuna-analytics-summary-v1',
  test_data_reasons: ['NON_PRODUCTION', 'TEST_STOCK'],
  damage: denied(),
  relief: ok({
    basis: 'x',
    authority: 'test_only',
    releases_in_range: 4,
    by_warehouse: [],
    // 30 Nov 2026: inside the relief block's data.
    relief_by_barangay: [
      { barangay_id: 'b-tawad', barangay: 'Tawad', releases: 3, families: 5 },
      { barangay_id: 'b-bacolod', barangay: 'Bacolod', releases: 1, families: 2 },
    ],
    relief_by_item: [{ item: 'Sample food pack', quantity: '12.000', unit: 'pack' }],
  }),
  stock: ok({
    authority: 'test_only',
    lots: 14,
    low_stock_lots: 1,
    unknown_lots: 0,
    items_low: [
      {
        lot_id: 'l',
        lot_code: 'L1',
        item_id: 'i',
        item: 'Sample rice (test only)',
        warehouse_id: 'w',
        warehouse: 'Sample warehouse',
        available: '3.750',
        line: '4.000',
        unit_code: 'kg',
      },
    ],
  }),
  compare: null,
};

function words(el: Node) {
  const out: string[] = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n.textContent ?? '');
  return out.join(' ').replace(/\s+/g, ' ').trim();
}

async function render(
  over: Partial<Record<'incidents' | 'centres' | 'advisories' | 'summary', unknown>> = {},
  me: Partial<Person> = {},
  extra: unknown[] = [],
  part: 'response' | 'trends' | 'evacuation' = 'response',
) {
  const person: Person = { id: 'p', name: 'Synthetic staff', role: 'x', superAdmin: true, scope: 'lgu', tabs: {}, ...me };
  const reply = (k: keyof typeof over, d: unknown) =>
    vi.fn(() => (over[k] instanceof Error ? Promise.reject(over[k]) : Promise.resolve(over[k] ?? d)));
  const api = {
    incidents: reply('incidents', INCIDENTS),
    centres: reply('centres', CENTRES),
    advisories: reply('advisories', ADVISORIES),
    summary: reply('summary', SUMMARY),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SakunaOverviewApi, useValue: api },
      {
        provide: AccessService,
        useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL'), mode: 'api', tabs: signal([]) },
      },
      { provide: BarangayIds, useValue: { byName: async () => new Map([['Tawad', 'b-tawad']]) } },
      ...(extra as never[]),
    ],
  });
  const f = TestBed.createComponent(SakunaOverview);
  f.detectChanges();
  await until(
    () => !f.nativeElement.querySelector('[aria-busy="true"]'),
    () => f.detectChanges(),
  );
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  /** Opens a part of the overview by its button, as a person does. */
  const show = async (p: 'response' | 'trends' | 'evacuation') => {
    const label = { response: 'Response', trends: 'Trends and response times', evacuation: 'Evacuation and relief' }[p];
    (Array.from(el.querySelectorAll('.parts button')) as HTMLButtonElement[]).find((b) => b.textContent?.trim() === label)!.click();
    await until(
      () => el.querySelector('.parts button.on')?.textContent?.trim() === label,
      () => f.detectChanges(),
    );
    f.detectChanges();
  };
  if (part !== 'response') await show(part);
  const tile = (label: string) =>
    words(Array.from(el.querySelectorAll('.tile')).find((t) => t.querySelector('.lab')?.textContent?.startsWith(label))!);
  const block = (h: string) =>
    words(Array.from(el.querySelectorAll('app-overview-block')).find((b) => b.querySelector('h2')?.textContent === h)!);
  const kpiLabels = () => Array.from(el.querySelectorAll('.tile .lab')).map((l) => l.textContent?.trim());
  return { f, el, api, tile, block, kpiLabels, show, text: words(el) };
}

describe('DB-13 Sakuna overview', () => {
  it('shows people checked in and people reported by hand apart, never summed', async () => {
    const { tile, text } = await render({}, {}, [], 'evacuation');
    // UX-01: no decision codes or British spellings in what staff read.
    expect(text).not.toMatch(/Q-d|programme/i);
    expect(text).not.toContain('server clock');
    expect(tile('People in centers')).toBe('People in centers 982 checked in plus 268 reported by hand, not checked in');
    expect(text).not.toContain('1,250');
  });

  it('v0.8: active incidents are now (active_now + open_now), whatever the dates, added only where both are readable', async () => {
    const { tile } = await render();
    // Not resolution.active (5, cases received in the range) nor New + Acknowledged in range (2); no change line.
    expect(tile('Active incidents')).toBe('Active incidents 7 7 open now · 3 from the older app');
  });

  it('boards 1 and 2 (owner, 30 Nov 2026): two parts, each with a row of four key figures', async () => {
    const r = await render();
    expect(r.kpiLabels()).toEqual(['Active incidents', 'Awaiting validation', 'Responding', 'Advisories in effect']);
    // Awaiting validation and Responding count the active incidents now, by phase, and open the list on that phase.
    expect(r.tile('Awaiting validation')).toBe('Awaiting validation 2 Received, not yet validated');
    expect(r.tile('Responding')).toBe('Responding 1 A team is on the way or on site');
    const awaiting = Array.from(r.el.querySelectorAll('.tile')).find((t) => t.textContent?.includes('Awaiting validation'))!;
    expect(awaiting.querySelector('a')?.getAttribute('href')).toContain('phase=received');
    expect(Array.from(r.el.querySelectorAll('app-overview-block h2')).map((h) => h.textContent)).toEqual([
      'Incident map',
      'Incident pipeline',
      'Incident queue',
      'Advisories in effect',
    ]);
    // Owner, 1 Dec 2026: each part about one scroll. The trends and response times are a part of their own, with the
    // response figures, and the section cards fold into one "Open a section" row under the blocks.
    expect(r.el.querySelector('details.secs summary')?.textContent).toContain('Open a section');
    expect(r.el.querySelector('details.secs')?.hasAttribute('open')).toBe(false);
    expect(r.el.querySelectorAll('details.secs .card-s').length).toBeGreaterThan(0);
    await r.show('trends');
    expect(r.kpiLabels()).toEqual(['Active incidents', 'Awaiting validation', 'Responding', 'Advisories in effect']);
    expect(Array.from(r.el.querySelectorAll('app-overview-block h2')).map((h) => h.textContent)).toEqual([
      'Incident trend',
      'By type and source',
      'Where it is happening',
      'Response times',
    ]);
    TestBed.resetTestingModule();
    const e = await render({}, {}, [], 'evacuation');
    expect(e.kpiLabels()).toEqual(['Centers in use', 'Families sheltered', 'People in centers', 'Relief hand-outs']);
    expect(e.tile('Centers in use')).toBe('Centers in use 1 With people checked in');
    expect(e.tile('Families sheltered')).toBe('Families sheltered 240 In those centers now');
    expect(e.tile('Relief hand-outs')).toBe('Relief hand-outs 4 Recorded in this range');
    expect(Array.from(e.el.querySelectorAll('app-overview-block h2')).map((h) => h.textContent)).toEqual([
      'Evacuation center occupancy',
      'Family support needs',
      'Relief handed out by barangay',
      'Operational reports',
      'Evacuee flows',
      'Relief and stock',
    ]);
  });

  it('board 1: the incident map pins the active incidents with a place, and counts the ones without', async () => {
    const { el, block } = await render();
    const pins = Array.from(el.querySelectorAll('app-incident-map .pin')) as HTMLButtonElement[];
    expect(pins.map((p) => p.getAttribute('aria-label'))).toEqual([
      'IR-2026-0004, Flooding, Brgy. Tawad, Received',
      'IR-2026-0003, SOS, Brgy. Bacolod, Responding',
      'IR-2026-0001, Rescue, Brgy. Bara, Dispatched',
    ]);
    expect(block('Incident map')).toContain('3 of 4 active incidents have a location · 1 without one is in the queue');
    expect(block('Incident map')).toContain('Open incident reports');
  });

  it('FI-19: a figure counted now opens its list without the dates; the map and the queue open the open incidents', async () => {
    const { el } = await render();
    const href = (label: string) =>
      Array.from(el.querySelectorAll('.tile'))
        .find((t) => t.querySelector('.lab')?.textContent?.trim() === label)!
        .querySelector('a')
        ?.getAttribute('href') ?? '';
    for (const [label, phase] of [
      ['Awaiting validation', 'phase=received'],
      ['Responding', 'phase=responding'],
    ]) {
      expect(href(label)).toContain(phase);
      expect(href(label)).not.toContain('from=');
    }
    expect(href('Active incidents')).toContain('status=open');
    const blockLink = (h: string) =>
      Array.from(el.querySelectorAll('app-overview-block'))
        .find((b) => b.querySelector('h2')?.textContent === h)!
        .querySelector('a.open')
        ?.getAttribute('href') ?? '';
    for (const h of ['Incident map', 'Incident queue']) {
      expect(blockLink(h)).toContain('status=open');
      expect(blockLink(h)).not.toContain('from=');
    }
    // "Centers in use" opens the centers with people inside (the centers board reads ?status=in-use).
    TestBed.resetTestingModule();
    const e = await render({}, {}, [], 'evacuation');
    const centres = Array.from(e.el.querySelectorAll('.tile'))
      .find((t) => t.querySelector('.lab')?.textContent?.trim() === 'Centers in use')!
      .querySelector('a');
    expect(centres?.getAttribute('href')).toBe('/sakuna/evacuation-centres?status=in-use');
  });

  it('FI-19: each pipeline bar opens its phase, and a barangay tile with reports opens them for the range', async () => {
    const { el } = await render();
    const bars = Object.fromEntries(
      (Array.from(el.querySelectorAll('app-label-bars a.l')) as HTMLAnchorElement[]).map((a) => [
        a.textContent!.trim(),
        a.getAttribute('href') ?? '',
      ]),
    );
    // Open now: the phase without the dates; closed in the range: the phase with them.
    expect(bars['Received']).toContain('/sakuna/incident-reports?');
    expect(bars['Received']).toContain('phase=received');
    expect(bars['Received']).not.toContain('from=');
    expect(bars['Closed in this range']).toContain('phase=closed');
    expect(bars['Closed in this range']).toContain('from=');
    // FI-60: the map card is as tall as the pipeline beside it (not a "tight" block that ends short of the row).
    const map = Array.from(el.querySelectorAll('app-overview-block')).find((b) =>
      b.querySelector('h2')?.textContent?.includes('Incident map'),
    )!;
    expect(map.classList.contains('tight')).toBe(false);
    TestBed.resetTestingModule();
    const t = await render({}, {}, [], 'trends');
    const tiles = Array.from(t.el.querySelectorAll('.tiles li a')).map((a) => a.getAttribute('href') ?? '');
    expect(tiles.length).toBeGreaterThan(1);
    expect(tiles.length).toBe(t.el.querySelectorAll('.tiles li:not(.zero)').length);
    for (const href of tiles) {
      expect(href).toContain('/sakuna/incident-reports?');
      expect(href).toContain('from=');
    }
    expect(tiles.some((h) => h.includes('barangay=Tawad'))).toBe(true);
    // A tile with no reports is not a link.
    expect(t.el.querySelectorAll('.tiles li.zero a').length).toBe(0);
  });

  it('board 1: the queue lists the newest five active incidents with their phase, each opening its own record', async () => {
    const { el, block } = await render();
    expect(block('Incident queue')).toContain('IR-2026-0004 Flooding Tawad Received');
    expect(block('Incident queue')).toContain('IR-2026-0003 SOS Bacolod Responding');
    const links = Array.from(el.querySelectorAll('table.q a')).map((a) => a.getAttribute('href'));
    expect(links).toContain('/sakuna/command-and-response/incident/i4');
    expect(links).toContain('/sakuna/command-and-response/incident/i1');
    // Without Command & response the references are plain text, never a dead link.
    TestBed.resetTestingModule();
    const view = await render({}, { superAdmin: false, tabs: { sakuna: { subs: ['incident-reports'], items: {} } } });
    expect(view.el.querySelectorAll('table.q a').length).toBe(0);
    expect(view.block('Incident queue')).toContain('IR-2026-0004');
  });

  it('board 1: the advisories in effect are a list, each opening its advisory, with the board linked', async () => {
    const { el, block } = await render();
    expect(block('Advisories in effect')).toContain('Sample flood advisory Danger Tawad, Bacolod');
    expect(block('Advisories in effect')).toContain('Plus 1 older-app advisory in effect, counted separately.');
    const hrefs = Array.from(el.querySelectorAll('.advs a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['/sakuna/advisories-and-alerts/review/a1', '/sakuna/advisories-and-alerts/review/a2']);
    expect(block('Advisories in effect')).toContain('Open Advisories & alerts');
  });

  it('with a barangay chosen, the advisories figure says that it counts every barangay', async () => {
    expect((await render()).tile('Advisories in effect')).not.toContain('every barangay');
    TestBed.resetTestingModule();
    const person = { id: 'p', name: 'Synthetic staff', role: 'x', superAdmin: true, scope: 'lgu', tabs: {} };
    const tawad = { current: signal(person), signedIn: signal(person), scopeFilter: signal('Tawad'), mode: 'api', tabs: signal([]) };
    const one = await render({}, {}, [{ provide: AccessService, useValue: tawad }]);
    expect(one.tile('Advisories in effect')).toContain('Info · every barangay');
  });

  it('Edge matrix M8 (25 Dec 2026): staff limited to a barangay are told that town-wide advisories are not in the figure or the list', async () => {
    const me = { superAdmin: false, scope: ['Tawad'], tabs: { sakuna: { subs: ['advisories-and-alerts'], items: {} } } };
    const some = await render({}, me);
    expect(some.tile('Advisories in effect')).toContain('town-wide ones not counted');
    expect(some.block('Advisories in effect')).toContain('You see only the advisories that go to Barangay Tawad and nowhere else.');
    TestBed.resetTestingModule();
    const none = await render({ advisories: { ...ADVISORIES, in_effect_items: [] } }, me);
    expect(none.block('Advisories in effect')).toContain('No advisory that goes only to Barangay Tawad is in effect.');
    expect(none.block('Advisories in effect')).not.toContain('No advisories are in effect now.');
  });

  it('board 1: an older server without the new fields says so calmly, and the rest of the page works', async () => {
    const { active: _a, ...oldInc } = INCIDENTS;
    const { in_effect_items: _i, ...oldAdv } = ADVISORIES;
    const { tile, block } = await render({ incidents: oldInc, advisories: oldAdv });
    expect(block('Incident map')).toContain('Incident locations are not available: this needs the latest server.');
    expect(block('Incident queue')).toContain('this needs the latest server');
    expect(block('Advisories in effect')).toContain('this needs the latest server');
    expect(tile('Awaiting validation')).toBe('Awaiting validation Not available This needs the latest server');
    expect(tile('Active incidents')).toBe('Active incidents 7 7 open now · 3 from the older app');
    expect(block('Incident pipeline')).toContain('Received');
  });

  it('Awaiting validation leaves out the reports already found a duplicate or not actionable, with either server', async () => {
    const [first, ...rest] = INCIDENTS.active.items;
    // The server's own count covers every active report, also past the ones listed, so it is not "at least".
    const now = await render({ incidents: { ...INCIDENTS, active: { ...INCIDENTS.active, total: 260, awaiting_validation: 31 } } });
    expect(now.tile('Awaiting validation')).toBe('Awaiting validation 31 Received, not yet validated');
    expect(now.tile('Responding')).toContain('At least 1; the newest');
    TestBed.resetTestingModule();
    // No count sent: the received ones listed, less the ones reviewed.
    for (const decision of ['duplicate', 'not_actionable']) {
      const r = await render({ incidents: { ...INCIDENTS, active: { ...INCIDENTS.active, items: [{ ...first, decision }, ...rest] } } });
      expect(r.tile('Awaiting validation'), decision).toBe('Awaiting validation 1 Received, not yet validated');
      TestBed.resetTestingModule();
    }
    // One that needs more information, or has no decision yet, still waits.
    const more = await render({
      incidents: { ...INCIDENTS, active: { ...INCIDENTS.active, items: [{ ...first, decision: 'needs_information' }, ...rest] } },
    });
    expect(more.tile('Awaiting validation')).toBe('Awaiting validation 2 Received, not yet validated');
  });

  it('board 1: with nothing active the map and queue say so', async () => {
    const { block } = await render({ incidents: { ...INCIDENTS, active: { total: 0, with_location: 0, items: [] } } });
    expect(block('Incident map')).toContain('No incidents are active now.');
    expect(block('Incident queue')).toContain('No incidents are active now.');
  });

  it('30 Dec 2026: a card with nothing to show says so in the middle of its box, not above a blank area; an older-app advisory is still named', async () => {
    const look = (el: HTMLElement, h: string) => {
      const card = Array.from(el.querySelectorAll('app-overview-block')).find((b) => b.querySelector('h2')?.textContent === h)!;
      return { middle: card.querySelector('.say.none')?.textContent?.trim() ?? null, above: !!card.querySelector('.say.over') };
    };
    const noOlder = { ...ADVISORIES.legacy, data: { ...ADVISORIES.legacy.data, in_effect_now: 0 } };
    const none = await render({
      incidents: { ...INCIDENTS, active: { total: 0, with_location: 0, items: [] } },
      advisories: { ...ADVISORIES, in_effect_items: [], legacy: noOlder },
    });
    expect(look(none.el, 'Incident queue')).toEqual({ middle: 'No incidents are active now.', above: false });
    expect(look(none.el, 'Advisories in effect')).toEqual({ middle: 'No advisories are in effect now.', above: false });
    TestBed.resetTestingModule();
    const older = await render({ advisories: { ...ADVISORIES, in_effect_items: [] } });
    expect(look(older.el, 'Advisories in effect')).toEqual({ middle: null, above: true });
    expect(older.block('Advisories in effect')).toContain('Plus 1 older-app advisory in effect, counted separately.');
  });

  it('GF-30, GF-33 (v0.9): each card daily series, and report to responding as the third response tile', async () => {
    const pts = (v: (number | null)[]) => v.map((value, i) => ({ date: '2026-11-0' + (5 + i), value }));
    const series = {
      bucket: 'day',
      today: '2026-11-11',
      min_n: 5,
      cards: {
        active: ok({
          card: 'S-k1',
          kind: 'end_of_day',
          unit: 'cases',
          basis: 'x',
          points: pts([2, 3, 4]),
          value_7d_ago: 1,
          value_30d_ago: null,
          null_reasons: [],
        }),
        sos: ok({
          card: 'S-k2',
          kind: 'per_day',
          unit: 'reports',
          basis: 'x',
          points: pts([1, null, 5]),
          value_7d_ago: null,
          value_30d_ago: null,
          null_reasons: ['AFTER_TODAY'],
        }),
        legacy_open: ok({
          card: 'S-k1',
          kind: 'end_of_day',
          unit: 'reports',
          basis: 'x',
          points: pts([0, 0, 0]),
          value_7d_ago: 0,
          value_30d_ago: null,
          null_reasons: [],
        }),
      },
    };
    const cmd = {
      ...INCIDENTS.command,
      data: { ...INCIDENTS.command.data, timings: { to_first_dispatch: timing(12, 28), to_first_responding: timing(9, 41) } },
    };
    const { el, block, show } = await render({
      incidents: { ...INCIDENTS, series, command: cmd, legacy: { ...INCIDENTS.legacy, data: { ...INCIDENTS.legacy.data, open_now: 0 } } },
    });
    const tile = (l: string) => Array.from(el.querySelectorAll('.tile')).find((t) => t.textContent?.includes(l))!;
    expect(tile('Active incidents').querySelector('app-kpi-chart .line')).not.toBeNull();
    // No series: the empty dashed line at the same height, so the charts in the row line up.
    expect(tile('Awaiting validation').querySelector('app-kpi-chart .line')).toBeNull();
    expect(tile('Awaiting validation').querySelector('app-kpi-chart svg.empty .none')).not.toBeNull();
    await show('trends');
    expect(block('Response times')).toContain('Report to responding, median 41 min');
    TestBed.resetTestingModule();
    // The null day is a gap; each known day on its own is a dot (QA5-03), never joined across the gap.
    const present = { ...series, cards: { present: series.cards.sos } };
    const ev = await render({ centres: { ...CENTRES, series: present } }, {}, [], 'evacuation');
    const etile = (l: string) => Array.from(ev.el.querySelectorAll('.tile')).find((t) => t.textContent?.includes(l))!;
    const people = etile('People in centers').querySelector('app-kpi-chart')!;
    expect(people.querySelectorAll('.line').length).toBe(0);
    expect(people.querySelectorAll('.lone, .dot').length).toBe(2);
    expect(etile('Centers in use').querySelector('app-kpi-chart svg.empty .none')).not.toBeNull();
  });

  it('QA5-05 (BE 9cd38c6): Active incidents adds the command and older-app series; without the older-app one, no half line', async () => {
    const pts = (v: number[]) => v.map((value, i) => ({ date: '2026-11-0' + (5 + i), value }));
    const s = (key: string, v: number[], ago: number) => ({
      [key]: ok({
        card: 'S-k1',
        kind: 'end_of_day',
        unit: 'cases',
        basis: 'x',
        points: pts(v),
        value_7d_ago: ago,
        value_30d_ago: null,
        null_reasons: [],
      }),
    });
    const both = {
      bucket: 'day',
      today: '2026-11-11',
      min_n: 5,
      cards: { ...s('active', [2, 3, 4], 1), ...s('legacy_open', [1, 2, 3], 1) },
    };
    const r = await render({ incidents: { ...INCIDENTS, series: both } });
    const tile = (l: string) => Array.from(r.el.querySelectorAll('.tile')).find((t) => t.textContent?.includes(l))!;
    // The card is 4 command + 3 older app = 7; the line is the two series added (3, 5, 7), and the change 7 against 2.
    expect(tile('Active incidents').querySelector('app-kpi-chart svg')?.getAttribute('aria-label')).toBe(
      `Active incidents, day by day: 3 on ${dateShort('2026-11-05')} to 7 on ${dateShort('2026-11-07')}, highest 7`,
    );
    expect(r.tile('Active incidents')).toContain('↑ 5 Up 5 since 7 days ago');
    TestBed.resetTestingModule();
    const half = await render({ incidents: { ...INCIDENTS, series: { ...both, cards: s('active', [2, 3, 4], 1) } } });
    expect(
      Array.from(half.el.querySelectorAll('.tile'))
        .find((t) => t.textContent?.includes('Active incidents'))!
        .querySelector('app-kpi-chart .line'),
    ).toBeNull();
  });

  it('board 1: SOS in range is a chip on the pipeline that opens the SOS reports', async () => {
    const { el, block, kpiLabels } = await render();
    expect(kpiLabels()).not.toContain('SOS in range');
    expect(block('Incident pipeline')).toContain('6 SOS in range');
    const chip = el.querySelector('a.chipl')!;
    expect(chip.getAttribute('href')).toContain('/sakuna/incident-reports');
    expect(chip.getAttribute('href')).toContain('type=sos');
    // Without the list in access the chip is plain text, never a dead link.
    TestBed.resetTestingModule();
    const none = await render({}, { superAdmin: false, tabs: { sakuna: { subs: ['advisories-and-alerts'], items: {} } } });
    expect(none.el.querySelector('a.chipl')).toBeNull();
  });

  it('uses one dispatch definition, with n: the median is a line under the pipeline, and Response times keeps its figures', async () => {
    const { block, kpiLabels, show } = await render();
    expect(kpiLabels()).not.toContain('Median time to dispatch');
    expect(block('Incident pipeline')).toContain('Typical time to dispatch: 28 min (12 incidents).');
    // UI review FE-04: the open phases are the incidents active now (the queue's list); Closed is the date range.
    expect(block('Incident pipeline')).toContain('Open now, by phase');
    expect(block('Incident pipeline')).toContain('Closed in this range');
    expect(block('Incident pipeline')).not.toContain('(0 + ');
    await show('trends');
    expect(block('Response times')).toContain('Report to dispatch, median 28 min');
    // GF-06 (S-10): a dumbbell per step, each on its own scale.
    expect(block('Response times')).toContain('Received → Validated 40 min · p90 3 h 10 min n=12');
    expect(block('Response times')).toContain('Validated → Dispatched Too few cases to measure n=4');
  });

  it("shows capacity as not in the Desk's access, never 0, and leaves the centers block in place with its sentence", async () => {
    const { block, text, kpiLabels } = await render(
      { centres: { ...CENTRES, managed: denied('READINESS_CENTRE_UNASSIGNED') } },
      {},
      [],
      'evacuation',
    );
    // Board 2: capacity left is part of the occupancy block, which says why it can't show it (UX-05), never 0.
    expect(kpiLabels()).not.toContain('Capacity left');
    expect(block('Evacuation center occupancy')).toContain(
      'Evacuation center figures are not shown: no center is assigned to you for readiness.',
    );
    expect(text).not.toContain('1 more figure is not in your access.');
    expect(text).not.toContain('places left of 1,680 approved');
    // UX-49, QA4-P02: a row whose every block is denied folds into one line, which keeps the block's own reason.
    TestBed.resetTestingModule();
    const { support_needs: _n, ...rest } = CENTRES;
    const folded = await render(
      { centres: { ...rest, managed: denied('READINESS_CENTRE_UNASSIGNED'), roster: denied() } },
      {},
      [],
      'evacuation',
    );
    expect(folded.text).toContain('Evacuation center occupancy: no center is assigned to you for readiness.');
  });

  it('QA5-07, QA5-08: a section card that cannot read its source says why, never a blank or a wrong reason', async () => {
    const { el } = await render({
      centres: { ...CENTRES, managed: denied('READINESS_CENTRE_UNASSIGNED') },
      summary: new ApiError(403, 'NO_ACCESS', 'no'),
    });
    const card = (t: string) =>
      Array.from(el.querySelectorAll('.card-s'))
        .find((c) => c.querySelector('.t')?.textContent?.trim() === t)
        ?.textContent?.replace(/\s+/g, ' ')
        .trim() ?? '';
    expect(card('Evacuation centers')).toMatch(/Not shown\s*No center is assigned to you for readiness/);
    expect(card('Barangay preparedness')).toContain('Not in your access');
    expect(card('Reports')).toContain('Not in your access');
    expect(card('Damage & needs')).toContain('Not in your access');
  });

  it('the Relief card counts "batches", the word of the stock card and the Inventory page (25 Dec 2026)', async () => {
    const { el } = await render();
    const cards = [...el.querySelectorAll('.card-s')].map((c) => words(c));
    expect(cards.some((c) => c.includes('Requests pending · 1 batch low'))).toBe(true);
  });

  it('marks the occupancy as sample only while a center’s own record is one: a real head count reads as real (25 Dec 2026)', async () => {
    for (const [samples, marked] of [
      [0, false],
      [2, true],
    ] as const) {
      const profiles = ok({ ...CENTRES.profiles.data, sample_origin: samples });
      const { el, block } = await render({ centres: { ...CENTRES, profiles } }, {}, [], 'evacuation');
      const card = [...el.querySelectorAll('app-overview-block')].find(
        (b) => b.querySelector('h2')?.textContent === 'Evacuation center occupancy',
      )!;
      expect([...card.querySelectorAll('.head .pill')].some((p) => p.textContent?.trim() === 'Sample')).toBe(marked);
      expect(block('Evacuation center occupancy').includes('Center names are samples until the LGU confirms them.')).toBe(marked);
      expect(block('Evacuation center occupancy')).toContain('Used is people present plus places reserved');
      TestBed.resetTestingModule();
    }
  });

  it('lists centers fullest first with numbers only (no band words)', async () => {
    const { block, el, f } = await render({}, {}, [], 'evacuation');
    // Board 2: one bar per centre with its families, band and capacity left in the block's summary row.
    expect(block('Evacuation center occupancy')).toContain('Sample center A (test only) 240 families 982 / 1,000 99%');
    expect(block('Evacuation center occupancy')).toContain('688 places left of 1,680 approved');
    expect(block('Evacuation center occupancy')).not.toMatch(/\b(Critical|Nearly full|Full)\b/);
    // The table stays, behind "View as table".
    (Array.from(el.querySelectorAll('button')) as HTMLButtonElement[]).find((b) => b.textContent?.includes('View as table'))!.click();
    f.detectChanges();
    expect(block('Evacuation center occupancy')).toContain('Sample center A (test only) 99% 982 / 1,000 10 240');
  });

  it('LGU-wide occupancy (Super Admin, no assignment): the bars come from the server’s own families field', async () => {
    const lguWide = ok({
      ...CENTRES.managed.data,
      basis: 'lgu_wide',
      by_centre: [
        {
          centre_id: 'c2',
          name: 'Sample center B (test only)',
          barangay: 'Tawad',
          present: 40,
          present_families: 12,
          reserved: 0,
          capacity: 200,
          residual: 160,
        },
      ],
      excluded: [{ centre_id: 'c3', label: 'Sample center C (test only)', reasons: ['READINESS_SOURCE_UNAVAILABLE'] }],
    });
    const { block } = await render({ centres: { ...CENTRES, managed: lguWide, roster: denied() } }, {}, [], 'evacuation');
    expect(block('Evacuation center occupancy')).toContain('Sample center B (test only) Brgy. Tawad · 12 families 40 / 200');
    expect(block('Evacuation center occupancy')).toContain('Excludes 1 center: Sample center C (test only).');
    expect(block('Evacuation center occupancy')).not.toContain('assigned');
  });

  it('board 2: family support needs, most first, with the families that have no record said', async () => {
    const { block } = await render({}, {}, [], 'evacuation');
    expect(block('Family support needs')).toContain('240 families sheltered');
    expect(block('Family support needs')).toMatch(/Infant 34.*Senior citizen 28.*Help to evacuate 0/);
    expect(block('Family support needs')).toContain('11 families have no needs record yet.');
    expect(block('Family support needs')).toContain('Open the vulnerability registry');
    TestBed.resetTestingModule();
    const { support_needs: _n, ...older } = CENTRES;
    const old = await render({ centres: older }, {}, [], 'evacuation');
    expect(old.block('Family support needs')).toContain('this needs the latest server');
    expect(old.block('Evacuation center occupancy')).toContain('982 / 1,000');
    // Null: the roster could not be read, so the needs are not available (never 0).
    TestBed.resetTestingModule();
    const nul = await render(
      { centres: { ...CENTRES, support_needs: null, support_needs_reason: 'ROSTER_NOT_AVAILABLE' } },
      {},
      [],
      'evacuation',
    );
    expect(nul.block('Family support needs')).toContain('Family support needs are not available: the center roster could not be read.');
    // Without "View evacuee needs" the block is left out and occupancy takes the row.
    TestBed.resetTestingModule();
    const hidden = await render(
      { centres: { ...CENTRES, support_needs: null, support_needs_reason: 'NEEDS_NOT_GRANTED' } },
      {},
      [],
      'evacuation',
    );
    expect(Array.from(hidden.el.querySelectorAll('app-overview-block h2')).map((h) => h.textContent)).not.toContain('Family support needs');
    expect(hidden.el.querySelector('app-overview-block.span-full h2')?.textContent).toBe('Evacuation center occupancy');
  });

  it('board 1: a null field takes its block’s state (not in your access, never 0)', async () => {
    const { block, tile } = await render({ incidents: { ...INCIDENTS, command: denied(), active: null } });
    expect(block('Incident map')).not.toContain('latest server');
    expect(tile('Awaiting validation')).toContain('Not in your access');
    expect(tile('Awaiting validation')).not.toMatch(/Awaiting validation 0/);
  });

  it('board 2: relief releases by barangay, and the operational reports open the report each names', async () => {
    const { block, el } = await render({}, {}, [], 'evacuation');
    expect(block('Relief handed out by barangay')).toContain('4 hand-outs in range');
    expect(block('Relief handed out by barangay')).toMatch(/Tawad 3 5 families.*Bacolod 1 2 families/);
    expect(Array.from(el.querySelectorAll('.reps a')).map((a) => a.getAttribute('href'))).toEqual([
      // 25 Dec 2026: a SitRep is made on its disaster's page; the old address opened a new Incidents report.
      '/sakuna/disasters',
      '/sakuna/reports-and-executive/evacuation',
      '/sakuna/reports-and-executive/damage',
      '/sakuna/reports-and-executive/relief',
    ]);
    // Owner, 1 Dec 2026: Relief distribution has its report page now.
    expect(block('Operational reports')).toContain('Relief distribution Hand-outs by barangay and item View');
    // 30 Dec 2026 (no dead space): with figures the relief card is the wide one; without, the four reports are, two by two.
    const widths = (page: HTMLElement) =>
      ['Relief handed out by barangay', 'Operational reports']
        .map((h) => Array.from(page.querySelectorAll('app-overview-block')).find((b) => b.querySelector('h2')?.textContent === h)!)
        .map((c) => (c.classList.contains('span-two') ? 'wide' : c.classList.contains('span-one') ? 'narrow' : c.className))
        .concat(page.querySelector('.reps.duo') ? 'two by two' : 'one below the other');
    expect(widths(el)).toEqual(['wide', 'narrow', 'one below the other']);
    TestBed.resetTestingModule();
    const { relief_by_barangay: _r, relief_by_item: _i, ...olderRelief } = SUMMARY.relief.data;
    const old = await render({ summary: { ...SUMMARY, relief: ok(olderRelief) } }, {}, [], 'evacuation');
    expect(old.block('Relief handed out by barangay')).toContain('this needs the latest server');
    expect(widths(old.el)).toEqual(['narrow', 'wide', 'two by two']);
    TestBed.resetTestingModule();
    const nothing = await render(
      { summary: { ...SUMMARY, relief: ok({ ...SUMMARY.relief.data, relief_by_barangay: [] }) } },
      {},
      [],
      'evacuation',
    );
    expect(nothing.block('Relief handed out by barangay')).toContain('No relief was handed out in this range.');
    expect(widths(nothing.el)).toEqual(['narrow', 'wide', 'two by two']);
    expect(old.block('Relief and stock')).toContain('Hand-outs in range 4');
  });

  it('a scoped person sees only their barangay, never the others drawn as 0', async () => {
    const { block } = await render(
      {},
      { superAdmin: false, scope: ['Tawad'], tabs: { sakuna: { subs: ['incident-reports', 'command-and-response'], items: {} } } },
      [],
      'trends',
    );
    expect(block('Where it is happening')).toContain('Your barangay: Tawad · 8 reports');
    expect(block('Where it is happening')).not.toContain('Bacolod');
    expect(block('Where it is happening')).not.toContain('Bara');
  });

  it('the banner says only what the page is for (owner, 9 Dec 2026), whatever the replies hold', async () => {
    let r = await render();
    expect(words(r.el.querySelector('.banner p')!)).toBe('Incidents, evacuation centers and advisories.');
    TestBed.resetTestingModule();
    r = await render({ incidents: { ...INCIDENTS, summary: [] }, advisories: new ApiError(503, 'UNAVAILABLE', 'down') });
    expect(words(r.el.querySelector('.banner p')!)).toBe('Incidents, evacuation centers and advisories.');
    TestBed.resetTestingModule();
    r = await render({ incidents: { ...INCIDENTS, legacy: { ...INCIDENTS.legacy, status: 'partial', reasons: ['X'], complete: false } } });
    expect(r.tile('Active incidents')).toContain('Partial data');
    expect(r.tile('Active incidents')).toContain('At least 7 now; some records could not be read');
  });

  it('v0.8: past the bound the command count is not a number, and the older-app count is still said', async () => {
    const cmd = { ...INCIDENTS.command, data: { ...INCIDENTS.command.data, active_now: null, active_now_reason: 'ANALYTICS_LOCAL_LIMIT' } };
    const { tile, block } = await render({ incidents: { ...INCIDENTS, command: cmd } });
    expect(tile('Active incidents')).toBe(
      'Active incidents Not available Too many active cases to count here now; 3 older-app reports are open now',
    );
    expect(block('Incident pipeline')).toContain('Open now, by phase');
  });

  it('QA2-06: a partial median with fewer than 5 cases says so; n is never drawn as the median', async () => {
    const partialCmd = {
      ...INCIDENTS.command,
      status: 'partial',
      reasons: ['X'],
      complete: false,
      data: { ...INCIDENTS.command.data, timings: { to_first_dispatch: timing(3, 12) } },
    };
    const { block, show } = await render({ incidents: { ...INCIDENTS, command: partialCmd } });
    expect(block('Incident pipeline')).toContain('Not enough cases yet to show a typical time to dispatch.');
    expect(block('Incident pipeline')).not.toContain('n=3');
    expect(block('Incident pipeline')).toContain('Partial data');
    await show('trends');
    expect(block('Response times')).toContain('Report to dispatch, median Too few cases');
  });

  it('live run H3.4: the banner names the reports still open and their disasters, never an "active" event', () => {
    const e = (name: string, active_cases: number) => ({ name, active_cases });
    expect(openReportsLine([])).toBe('');
    expect(openReportsLine([e('Sample flood', 1)])).toBe('1 report still open: Sample flood');
    expect(openReportsLine([e('Sample typhoon', 3), e('Sample flood', 1), e('Sample landslide', 2)])).toBe(
      'Reports still open: Sample typhoon (3), Sample flood (1) and 1 more',
    );
  });

  it('v0.7: names the disasters with reports still open (events store no active state) and counts relief waiting for review', async () => {
    const cmd = {
      ...INCIDENTS.command,
      data: {
        ...INCIDENTS.command.data,
        active_events: [{ event_id: 'e1', name: 'Sample typhoon (test only)', started_on: '2026-11-08', active_cases: 4 }],
      },
    };
    const { el, block } = await render(
      {
        incidents: { ...INCIDENTS, command: cmd },
        summary: { ...SUMMARY, relief: ok({ ...SUMMARY.relief.data, pending_review: 7, pending_review_reason: null }) },
      },
      {},
      [],
      'evacuation',
    );
    expect(Array.from(el.querySelectorAll('.banner .pill')).map((p) => p.textContent?.trim())).toContain(
      '4 reports still open: Sample typhoon (test only)',
    );
    expect(block('Relief and stock')).toContain('Waiting for review 7');
  });

  it('QA3-P01, UX-46: relief waiting for review shows even with no releases and no low stock', async () => {
    const { block } = await render(
      {
        summary: {
          ...SUMMARY,
          relief: ok({ ...SUMMARY.relief.data, releases_in_range: 0, pending_review: 3, pending_review_reason: null }),
          stock: ok({ ...SUMMARY.stock.data, low_stock_lots: 0, items_low: [] }),
        },
      },
      {},
      [],
      'evacuation',
    );
    expect(block('Relief and stock')).toContain('Waiting for review 3');
    expect(block('Relief and stock')).toContain('Hand-outs in range 0');
    const none = await (TestBed.resetTestingModule(),
    render(
      {
        summary: {
          ...SUMMARY,
          relief: ok({ ...SUMMARY.relief.data, releases_in_range: 0, pending_review: 0, pending_review_reason: null }),
          stock: ok({ ...SUMMARY.stock.data, low_stock_lots: 0, items_low: [] }),
        },
      },
      {},
      [],
      'evacuation',
    ));
    expect(none.block('Relief and stock')).toContain(
      'No relief requests are waiting for review, no hand-outs in this range and no stock below its low-stock level.',
    );
  });

  it('D2 (25 Dec 2026): someone sent only their own warehouses reads whose releases and stock are none; the Super Admin, that there is none', async () => {
    const summary = {
      ...SUMMARY,
      relief: ok({
        ...SUMMARY.relief.data,
        releases_in_range: 0,
        relief_by_barangay: [],
        pending_review: 0,
        pending_review_reason: null,
      }),
      stock: ok({ ...SUMMARY.stock.data, lots: 0, low_stock_lots: 0, items_low: [] }),
    };
    const staff = { superAdmin: false, tabs: { sakuna: { subs: ['relief-and-logistics'], items: {} } } };
    const own = await render({ summary }, staff, [], 'evacuation');
    expect(own.tile('Relief hand-outs')).toContain('From your warehouses, in this range');
    expect(own.block('Relief handed out by barangay')).toContain('No relief was handed out from your warehouses in this range.');
    expect(own.block('Relief and stock')).toContain(
      'Your warehouses have no hand-outs in this range and no stock below its low-stock level.',
    );
    TestBed.resetTestingModule();
    const all = await render({ summary }, {}, [], 'evacuation');
    expect(all.tile('Relief hand-outs')).toContain('Recorded in this range');
    expect(all.block('Relief handed out by barangay')).toContain('No relief was handed out in this range.');
    const card = Array.from(all.el.querySelectorAll('app-overview-block')).find(
      (b) => b.querySelector('h2')?.textContent === 'Relief handed out by barangay',
    );
    expect(card?.querySelector('.say.none')?.textContent?.trim()).toBe('No relief was handed out in this range.');
    expect(card?.querySelector('.body')).toBeNull();
  });

  it('QA-04 M3: counts the advisories in effect the board lists, and names the older-app ones apart', async () => {
    const { tile } = await render();
    expect(tile('Advisories in effect')).toBe('Advisories in effect 5 2 Danger · 2 Warning · 1 Info · 1 older-app not counted');
  });

  it('QA-04 M3: without the listed advisories (no advisory office) the tile never counts older-app ones as in effect', async () => {
    const { tile } = await render({ advisories: { ...ADVISORIES, managed: denied('ALERT_OFFICE_UNASSIGNED') } });
    expect(tile('Advisories in effect')).not.toMatch(/Advisories in effect 1\b/);
    expect(tile('Advisories in effect')).not.toContain('older app only');
  });

  it('QA-04 L1: does not ask for the summary without a sub function it answers for', async () => {
    const { api, block } = await render(
      {},
      { superAdmin: false, tabs: { sakuna: { subs: ['incident-reports', 'hotlines', 'advisories-and-alerts'], items: {} } } },
      [],
      'trends',
    );
    expect(api.summary).not.toHaveBeenCalled();
    expect(api.incidents).toHaveBeenCalled();
    // Live run H2.TGT.4: nor for the center figures; the advisories are theirs, so they are asked for.
    expect(api.centres).not.toHaveBeenCalled();
    expect(api.advisories).toHaveBeenCalled();
    expect(block('Incident trend')).not.toContain('Try again');
  });

  it('live run H2.TGT.4: without incidents, centers or advisories in their access none is asked for, and nothing reads as an error', async () => {
    const { api, el } = await render({}, { superAdmin: false, tabs: { sakuna: { subs: ['relief-and-logistics'], items: {} } } });
    expect(api.summary).toHaveBeenCalled();
    for (const ask of [api.incidents, api.centres, api.advisories]) expect(ask).not.toHaveBeenCalled();
    expect(el.textContent).not.toContain('Try again');
  });

  it('QA-04 H5: the Hotlines card counts the contacts live in the app, from the list the app reads', async () => {
    const publicList = vi
      .fn()
      .mockResolvedValue({ items: [1, 2, 3, 4, 5, 6].map((i) => ({ id: 'c' + i })), next_cursor: null, availability: 'available' });
    const { el, f } = await render({}, { superAdmin: false, tabs: { sakuna: { subs: ['incident-reports', 'hotlines'], items: {} } } }, [
      { provide: CoordinationApi, useValue: { publicList } },
    ]);
    await until(
      () =>
        !!Array.from(el.querySelectorAll('app-section-cards a, app-section-cards li')).find((c) =>
          /Contacts live in the app/.test(c.textContent ?? ''),
        ),
      () => f.detectChanges(),
    );
    const card = words(
      Array.from(el.querySelectorAll('app-section-cards a, app-section-cards li')).find((c) =>
        /Contacts live in the app/.test(c.textContent ?? ''),
      )!,
    );
    expect(card).toContain('6');
    expect(card).toContain('Contacts live in the app, plus 911');
    expect(card).not.toContain('Sample');
    expect(publicList).toHaveBeenCalled();
  });

  it('an endpoint refused with 403 makes its blocks denied, not an error and not 0', async () => {
    const { block, tile } = await render({ summary: new ApiError(403, 'NO_ACCESS', 'no') }, {}, [], 'evacuation');
    expect(block('Relief and stock')).toContain('Relief figures are not in your access.');
    expect(block('Relief and stock')).not.toContain('Try again');
    expect(tile('People in centers')).toContain('982');
  });

  it('a failed endpoint is a block error with Try again, which re-reads only that endpoint', async () => {
    const { f, block, api } = await render({ advisories: new ApiError(503, 'UNAVAILABLE', 'down') });
    expect(block('Advisories in effect')).toContain('Could not load advisories in effect.');
    const before = api.incidents.mock.calls.length;
    (Array.from(f.nativeElement.querySelectorAll('app-overview-block button')) as HTMLButtonElement[])
      .find((b) => b.textContent?.includes('Try again'))!
      .click();
    await until(
      () => api.advisories.mock.calls.length === 2,
      () => f.detectChanges(),
    );
    expect(api.incidents.mock.calls.length).toBe(before);
  });

  it('shows no Test data badge or Test stock chip when the server turns the labels off', async () => {
    const clean = <T extends object>(r: T) => ({ ...r, test_data: false, test_data_reasons: [] });
    const { el, block } = await render(
      {
        incidents: clean(INCIDENTS),
        centres: clean(CENTRES),
        advisories: clean(ADVISORIES),
        summary: clean(SUMMARY),
      },
      {},
      [],
      'evacuation',
    );
    expect(Array.from(el.querySelectorAll('.banner .pill')).map((p) => p.textContent?.trim())).not.toContain('Test data');
    expect(block('Relief and stock')).not.toContain('Test stock');
  });

  it('a ten-year range draws the incident trend per month (Kim, 20 Nov 2026)', async () => {
    const monthly = {
      ...INCIDENTS,
      command: ok({
        ...(INCIDENTS.command as { data: object }).data,
        trend: {
          bucket: 'month',
          points: [
            { start: '2025-10-01', count: 4 },
            { start: '2025-11-01', count: 9 },
          ],
        },
      }),
    };
    const { block, el, f } = await render({ incidents: monthly }, {}, [], 'trends');
    (Array.from(el.querySelectorAll('button')) as HTMLButtonElement[]).find((x) => x.textContent?.includes('View as table'))!.click();
    f.detectChanges();
    const b = block('Incident trend');
    expect(b).toContain('Month Command Older app Total');
    expect(b).toContain('Oct 2025');
    expect(b).toContain('Nov 2025');
    expect(b).toContain('the most in one month was 9');
    expect(b).not.toContain('Day Command');
  });

  it('marks test data from the replies, and the stock as test stock', async () => {
    const { el, block } = await render({}, {}, [], 'evacuation');
    expect(Array.from(el.querySelectorAll('.banner .pill')).map((p) => p.textContent?.trim())).toContain('Test data');
    expect(block('Relief and stock')).toContain('Test stock');
    // GF-06 (S-11): the board's low-stock list: item, on hand, its line.
    expect(block('Relief and stock')).toContain('Sample rice (test only) · Sample warehouse 3.75 free to give · level 4 kg');
  });
});
describe('Sakuna review (23 Dec 2026): the open disasters lead the overview', () => {
  const disaster = (id: string, name: string, state: 'active' | 'monitoring', level: 'none' | 'signal_2', started_on: string) => ({
    id,
    version: 1,
    client_uuid: id,
    name,
    started_on,
    ended_on: null,
    source: null,
    hazard: 'typhoon',
    level,
    state,
    created_at: started_on,
    updated_at: started_on,
  });
  /** No disaster to show: because none is open (known), or because the list was not read. */
  const none = (known: boolean, failed: unknown = null) => ({
    items: signal([]),
    ordered: signal([]),
    known: signal(known),
    failed: signal(failed),
    refresh: async () => undefined,
  });
  it('names each open disaster, active first, linked to its page', async () => {
    const pinned = {
      items: signal([]),
      ordered: signal([
        disaster('d1', 'Typhoon Ben', 'active', 'signal_2', '2026-12-22'),
        disaster('d2', 'Typhoon Ada', 'monitoring', 'none', '2026-12-17'),
      ]),
      known: signal(true),
      failed: signal(null),
      refresh: async () => undefined,
    };
    const { el } = await render({}, {}, [{ provide: PinnedDisasters, useValue: pinned }]);
    const links = Array.from(el.querySelectorAll('.opendis a'));
    expect(links.map((a) => words(a))).toEqual(['Active Typhoon Ben Signal no. 2', 'Monitoring Typhoon Ada No signal']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/sakuna/disasters/d1', '/sakuna/disasters/d2']);
  });
  it('30 Dec 2026: the Disasters tile names the active ones, two at most', async () => {
    const tile = async (names: string[], watching = 0) => {
      const items = [
        ...names.map((n, i) => disaster('a' + i, n, 'active', 'none', '2026-12-22')),
        ...Array.from({ length: watching }, (_, i) => disaster('m' + i, 'Rain ' + i, 'monitoring', 'none', '2026-12-17')),
      ];
      const { el } = await render({}, {}, [
        { provide: PinnedDisasters, useValue: { ...none(true), items: signal(items), ordered: signal(items) } },
      ]);
      const card = Array.from(el.querySelectorAll('app-section-cards a')).find((a) => a.getAttribute('href') === '/sakuna/disasters')!;
      TestBed.resetTestingModule();
      return words(card);
    };
    expect(await tile(['Typhoon Ben'])).toContain('1 Active disaster: Typhoon Ben Open');
    expect(await tile(['Typhoon Ben', 'Typhoon Ada'], 1)).toContain('2 Active disasters: Typhoon Ben, Typhoon Ada · 1 monitoring');
    expect(await tile(['Typhoon Ben', 'Typhoon Ada', 'Flood'])).toContain('3 Active disasters: Typhoon Ben, Typhoon Ada and 1 more');
  });
  it('the SitRep row opens the SitReps of the one open disaster, and the list of disasters when there are more', async () => {
    const ben = disaster('d1', 'Typhoon Ben', 'active', 'signal_2', '2026-12-22'),
      row = async (open: unknown[]) => {
        const { el } = await render(
          {},
          {},
          [{ provide: PinnedDisasters, useValue: { ...none(true), ordered: signal(open) } }],
          'evacuation',
        );
        const li = el.querySelector('.reps li')!;
        return [words(li), li.querySelector('a')!.getAttribute('href')];
      };
    expect(await row([ben])).toEqual(['SitRep On the page of Typhoon Ben View', '/sakuna/disasters/d1?tab=sitreps']);
    TestBed.resetTestingModule();
    expect(await row([ben, disaster('d2', 'Typhoon Ada', 'monitoring', 'none', '2026-12-17')])).toEqual([
      'SitRep On each disaster’s own page View',
      '/sakuna/disasters',
    ]);
  });
  it('shows no line when no disaster is open', async () => {
    const { el } = await render({}, {}, [{ provide: PinnedDisasters, useValue: none(true) }]);
    expect(el.querySelector('.opendis')).toBeNull();
    expect(words(el.querySelector('app-section-cards')!)).toContain('0 Active disasters');
  });
  it('says the open disasters could not be read instead of "0 Active disasters" (desk check O3)', async () => {
    const { el, text } = await render({}, {}, [{ provide: PinnedDisasters, useValue: none(false, new Error('No line')) }]);
    expect(text).toContain('The open disasters could not be read. The page tries again by itself.');
    expect(words(el.querySelector('app-section-cards')!)).not.toContain('Active disaster');
  });
});
