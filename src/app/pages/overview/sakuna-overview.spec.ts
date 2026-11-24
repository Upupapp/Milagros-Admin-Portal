import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { CoordinationApi } from '../../core/coordination-api';
import { ApiError } from '../../core/api-client';
import { BarangayIds } from '../../core/incident-register-api';
import { SakunaOverviewApi } from '../../core/sakuna-analytics-api';
import { until } from '../../../testing/until';
import { SakunaOverview } from './sakuna-overview';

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
    by_centre: [{ centre_id: 'c1', name: 'Sample centre A (test only)', present_people: 982, present_families: 240 }],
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
    by_centre: [{ centre_id: 'c1', name: 'Sample centre A (test only)', present: 982, reserved: 10, capacity: 1000, residual: 8 }],
    excluded: [],
  }),
  flows: ok({
    bucket: 'day',
    basis: 'server_recorded_history',
    points: [{ start: '2026-11-10', arrived_people: 5, checked_out_people: 1, transfer_departed_people: 0, transfer_received_people: 2 }],
  }),
  summary: ['982 people are checked in at evacuation centres now, plus 268 reported by hand.'],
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
  summary: ['6 advisories are in effect now.'],
  compare: null,
};
const SUMMARY = {
  ...head,
  contract: 'sakuna-analytics-summary-v1',
  test_data_reasons: ['NON_PRODUCTION', 'TEST_STOCK'],
  damage: denied(),
  relief: ok({ basis: 'x', authority: 'test_only', releases_in_range: 4, by_warehouse: [] }),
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
  const tile = (label: string) =>
    words(Array.from(el.querySelectorAll('.tile')).find((t) => t.querySelector('.lab')?.textContent?.startsWith(label))!);
  const block = (h: string) =>
    words(Array.from(el.querySelectorAll('app-overview-block')).find((b) => b.querySelector('h2')?.textContent === h)!);
  return { f, el, api, tile, block, text: words(el) };
}

describe('DB-13 Sakuna overview', () => {
  it('shows people checked in and people reported by hand apart, never summed', async () => {
    const { tile, text } = await render();
    // UX-01: no decision codes or British spellings in what staff read.
    expect(text).not.toMatch(/Q-d|programme/i);
    expect(text).not.toContain('server clock');
    expect(tile('People in centres')).toBe('People in centres 982 checked in plus 268 reported by hand, not checked in');
    expect(text).not.toContain('1,250');
  });

  it('v0.8: active incidents are now (active_now + open_now), whatever the dates, added only where both are readable', async () => {
    const { tile } = await render();
    // Not resolution.active (5, cases received in the range) nor New + Acknowledged in range (2); no change line.
    expect(tile('Active incidents')).toBe('Active incidents 7 Now · 4 command · 3 from the older app');
    // GF-02: the board's badge (arrow and short change), with the words for screen readers and the tooltip.
    expect(tile('SOS in range')).toContain('6 ↑ 4 Up 4 on the previous 7 days App and staff reports');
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
    const { el, block } = await render({
      incidents: { ...INCIDENTS, series, command: cmd, legacy: { ...INCIDENTS.legacy, data: { ...INCIDENTS.legacy.data, open_now: 0 } } },
    });
    const tile = (l: string) => Array.from(el.querySelectorAll('.tile')).find((t) => t.textContent?.includes(l))!;
    // The null day is a gap; each known day on its own is a dot (QA5-03), never joined across the gap.
    const sos = tile('SOS in range').querySelector('app-kpi-chart')!;
    expect(sos.querySelectorAll('.line').length).toBe(0);
    expect(sos.querySelectorAll('.lone, .dot').length).toBe(2);
    expect(tile('Active incidents').querySelector('app-kpi-chart .line')).not.toBeNull();
    // No series: the empty dashed line at the same height, so the charts in the row line up.
    expect(tile('Capacity left').querySelector('app-kpi-chart .line')).toBeNull();
    expect(tile('Capacity left').querySelector('app-kpi-chart svg.empty .none')).not.toBeNull();
    expect(block('Response times')).toContain('Report to responding, median 41 min');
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
      'Active incidents, day by day: 3 on 5 Nov to 7 on 7 Nov, highest 7',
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

  it('QA5-06 (BE 9cd38c6): SOS shows its change from zero when the previous period lists the key as 0', async () => {
    const prev = INCIDENTS.compare.blocks['command'].data as Record<string, number | null>;
    const withZero = {
      ...INCIDENTS,
      compare: { ...INCIDENTS.compare, blocks: { ...INCIDENTS.compare.blocks, command: ok({ ...prev, 'by_type.sos': 0 }) } },
    };
    const { tile } = await render({ incidents: withZero });
    expect(tile('SOS in range')).toContain('↑ 6 Up 6 on the previous 7 days');
  });

  it('uses one dispatch definition, with n, and calls a faster median faster', async () => {
    const { tile, block } = await render();
    expect(tile('Median time to dispatch')).toBe(
      'Median time to dispatch 28 min ↓ 6 min 6 min faster than the previous 7 days Report to first dispatch · n=12',
    );
    expect(tile('Median time to dispatch').match(/↓/)).toBeTruthy();
    // GF-06 (S-10): a dumbbell per step, each on its own scale.
    expect(block('Response times')).toContain('Received → Validated 40 min · p90 3 h 10 min n=12');
    expect(block('Response times')).toContain('Validated → Dispatched Too few cases to measure n=4');
  });

  it("shows capacity as not in the Desk's access, never 0, and leaves the centres block in place with its sentence", async () => {
    const { tile, block, text } = await render({ centres: { ...CENTRES, managed: denied('READINESS_CENTRE_UNASSIGNED') } });
    // UX-05: a denial with a reason says why, as the block does.
    expect(tile('Capacity left')).toBe('Capacity left Not shown No centre is assigned to you for readiness');
    // UX-49, QA4-P02: a denied row folds into one line, which keeps the block's own reason.
    expect(text).toContain('Evacuation centres: no centre is assigned to you for readiness.');
    expect(text).not.toContain('1 more figure is not in your access.');
    expect(text).not.toContain('of 1,680 approved places');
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
    expect(card('Evacuation centres')).toMatch(/Not shown\s*No centre is assigned to you for readiness/);
    expect(card('Barangay preparedness')).toContain('Not in your access');
    expect(card('Reports & executive')).toContain('Not in your access');
    expect(card('Damage & needs')).toContain('Not in your access');
  });

  it('lists centres fullest first with numbers only (no band words), and carries the Sample chip', async () => {
    const { block } = await render();
    expect(block('Evacuation centres')).toContain('Sample centre A (test only) 99% 982 / 1,000 10 240');
    expect(block('Evacuation centres')).toContain('Sample');
    expect(block('Evacuation centres')).not.toMatch(/\b(Critical|Nearly full|Full)\b/);
  });

  it('a scoped person sees only their barangay, never the others drawn as 0', async () => {
    const { block } = await render(
      {},
      { superAdmin: false, scope: ['Tawad'], tabs: { sakuna: { subs: ['incident-reports', 'command-and-response'], items: {} } } },
    );
    expect(block('Where it is happening')).toContain('Your barangay: Tawad · 8 reports');
    expect(block('Where it is happening')).not.toContain('Bacolod');
    expect(block('Where it is happening')).not.toContain('Bara');
  });

  it('v0.8: the banner is the server’s sentences only; a reply that failed adds none and nothing stands in', async () => {
    let r = await render();
    expect(words(r.el.querySelector('.banner p')!)).toBe(
      '7 incidents are active now: 4 in command and 3 from the older app. 982 people are checked in at evacuation centres now, plus 268 reported by hand. 6 advisories are in effect now.',
    );
    TestBed.resetTestingModule();
    // Under a filter the server leaves a sentence out (summary: []); the page never builds its own.
    r = await render({ incidents: { ...INCIDENTS, summary: [] }, advisories: new ApiError(503, 'UNAVAILABLE', 'down') });
    expect(words(r.el.querySelector('.banner p')!)).toBe('982 people are checked in at evacuation centres now, plus 268 reported by hand.');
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
    expect(block('Incident pipeline')).toContain('Command phases');
  });

  it('QA2-06: a partial median with fewer than 5 cases says so; n is never drawn as the median', async () => {
    const partialCmd = {
      ...INCIDENTS.command,
      status: 'partial',
      reasons: ['X'],
      complete: false,
      data: { ...INCIDENTS.command.data, timings: { to_first_dispatch: timing(3, 12) } },
    };
    const { tile } = await render({ incidents: { ...INCIDENTS, command: partialCmd } });
    expect(tile('Median time to dispatch')).toContain('Too few cases to measure');
    expect(tile('Median time to dispatch')).toContain('Partial data');
    expect(tile('Median time to dispatch')).not.toMatch(/Median time to dispatch Partial data 3\b/);
  });

  it('v0.7: names the events with active cases (events store no active state) and counts relief waiting for review', async () => {
    const cmd = {
      ...INCIDENTS.command,
      data: {
        ...INCIDENTS.command.data,
        active_events: [{ event_id: 'e1', name: 'Sample typhoon (test only)', started_on: '2026-11-08', active_cases: 4 }],
      },
    };
    const { el, block } = await render({
      incidents: { ...INCIDENTS, command: cmd },
      summary: { ...SUMMARY, relief: ok({ ...SUMMARY.relief.data, pending_review: 7, pending_review_reason: null }) },
    });
    expect(Array.from(el.querySelectorAll('.banner .pill')).map((p) => p.textContent?.trim())).toContain(
      'Event with active cases now: Sample typhoon (test only)',
    );
    expect(block('Relief and stock')).toContain('Waiting for review 7');
  });

  it('QA3-P01, UX-46: relief waiting for review shows even with no releases and no low stock', async () => {
    const { block } = await render({
      summary: {
        ...SUMMARY,
        relief: ok({ ...SUMMARY.relief.data, releases_in_range: 0, pending_review: 3, pending_review_reason: null }),
        stock: ok({ ...SUMMARY.stock.data, low_stock_lots: 0, items_low: [] }),
      },
    });
    expect(block('Relief and stock')).toContain('Waiting for review 3');
    expect(block('Relief and stock')).toContain('Releases in range 0');
    const none = await (TestBed.resetTestingModule(),
    render({
      summary: {
        ...SUMMARY,
        relief: ok({ ...SUMMARY.relief.data, releases_in_range: 0, pending_review: 0, pending_review_reason: null }),
        stock: ok({ ...SUMMARY.stock.data, low_stock_lots: 0, items_low: [] }),
      },
    }));
    expect(none.block('Relief and stock')).toContain(
      'No relief requests are waiting for review, no releases in this range and no stock below its low-stock line.',
    );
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
    );
    expect(api.summary).not.toHaveBeenCalled();
    expect(api.incidents).toHaveBeenCalled();
    expect(block('Incident trend')).not.toContain('Try again');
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
    const { block, tile } = await render({ summary: new ApiError(403, 'NO_ACCESS', 'no') });
    expect(block('Relief and stock')).toContain('Relief figures are not in your access.');
    expect(block('Relief and stock')).not.toContain('Try again');
    expect(tile('Advisories in effect')).toContain('5');
  });

  it('a failed endpoint is a block error with Try again, which re-reads only that endpoint', async () => {
    const { f, block, api } = await render({ advisories: new ApiError(503, 'UNAVAILABLE', 'down') });
    expect(block('Advisories')).toContain('Could not load advisory figures.');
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
    const { el, block } = await render({
      incidents: clean(INCIDENTS),
      centres: clean(CENTRES),
      advisories: clean(ADVISORIES),
      summary: clean(SUMMARY),
    });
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
    const { block, el, f } = await render({ incidents: monthly });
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
    const { el, block } = await render();
    expect(Array.from(el.querySelectorAll('.banner .pill')).map((p) => p.textContent?.trim())).toContain('Test data');
    expect(block('Relief and stock')).toContain('Test stock');
    // GF-06 (S-11): the board's low-stock list: item, on hand, its line.
    expect(block('Relief and stock')).toContain('Sample rice (test only) · Sample warehouse 3.750 on hand · line 4.000 kg');
  });
});
