import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { BarangayIds } from '../../core/incident-register-api';
import { QueueFigures, ServiceAnalyticsApi, releaseBuckets, waitDays } from '../../core/service-analytics-api';
import { ServiceTargets } from '../live/service-targets';
import { until } from '../../../testing/until';
import { dateShort } from '../../core/dates';
import { DokyuOverview } from './dokyu-overview';
import { TulongOverview } from './tulong-overview';

/** DB-22 and DB-23 (OVERVIEW-SPEC §7.2, §7.3) and the Q-58 / Q-49 staff inputs. */
const T0 = '2026-11-10T06:41:00.000Z';
const ok = <T>(data: T) => ({ status: 'available' as const, reasons: [], complete: true, checked_at: T0, data });
const denied = (r = 'NO_ACCESS') => ({ status: 'denied' as const, reasons: [r], complete: false, checked_at: T0, data: null });
const spread = (n: number, m: number | null) => ({ n, median_days: m, p90_days: m });
const item = (ref: string, d: number) => ({
  id: ref,
  reference_no: ref,
  type_name: 'Barangay Clearance',
  barangay: 'Tawad',
  since: T0,
  days_waiting: d,
});
const svc = (
  key: string,
  open: number,
  released: number,
  median: number | null,
  target: number | null,
  within: { n: number; count: number } | null,
) => ({
  service_key: key,
  item: key.replace('dokyu_', 'Sample '),
  status: 'Published',
  open,
  open_with_flags: 1,
  released_in_range: released,
  median_working_days: median,
  p90_working_days: median,
  target_working_days: target,
  within_target: within,
  overdue_open: target === null ? null : 0,
});
const QUEUE: QueueFigures = {
  by_status: { Submitted: 3, 'Under Verification': 9, Approved: 2, 'Mark to Release': 4, Released: 30 },
  open: 18,
  total: 48,
  filed_in_range: 25,
  filed_trend: {
    bucket: 'day',
    points: [
      { start: '2026-11-09', count: 10 },
      { start: '2026-11-10', count: 15 },
    ],
  },
  decided_in_range: { total: 20, approved: 17, rejected: 3 },
  time_to_decide: spread(20, 1.2),
  released_in_range: 12,
  turnaround: {
    ...spread(12, 2.6),
    median_working_days: 2,
    p90_working_days: 5,
    distribution_working_days: [
      { working_days: '0', count: 2 },
      { working_days: '2', count: 6 },
      { working_days: '8', count: 1 },
      { working_days: '11+', count: 3 },
    ],
  },
  within_published_time: { n: 8, count: 7, services_with_target: 1 },
  overdue_open: 1,
  stages: [
    { status: 'Submitted', open: 3, days_in_stage: spread(6, 0.5), oldest: item('DOK-2026-0001', 1) },
    { status: 'Under Verification', open: 9, days_in_stage: spread(3, 1), oldest: item('DOK-2026-0002', 4.2) },
    { status: 'Under Review', open: 0, days_in_stage: spread(0, null), oldest: null },
    { status: 'Approved', open: 2, days_in_stage: spread(5, 1), oldest: item('DOK-2026-0003', 2) },
  ],
  services: [svc('dokyu_clearance', 10, 8, 2, 3, { n: 8, count: 7 }), svc('dokyu_cedula', 8, 4, 1, null, null)],
  oldest_open: null,
  working_days_note: 'weekends_excluded_holidays_not_counted',
};
const head = {
  generated_at: T0,
  test_data: true,
  test_data_reasons: ['NON_PRODUCTION', 'MOCK_PAYMENTS'],
  range: { from: '2026-11-04', to: '2026-11-10' },
  not_available: [],
};
const cmp = (b: Record<string, Record<string, number | null>>) => ({
  basis: 'previous_period',
  range: { from: '2026-10-28', to: '2026-11-03' },
  blocks: Object.fromEntries(Object.entries(b).map(([k, v]) => [k, ok(v)])),
});
const DOKYU = {
  ...head,
  contract: 'service-analytics-v1',
  kind: 'dokyu',
  queue: ok(QUEUE),
  pickup: ok({ waiting: 4, oldest: [item('DOK-2026-0009', 3), item('DOK-2026-0008', 1)] }),
  fees: ok({
    basis: 'paid_at',
    authority: 'test_payments',
    payments: 12,
    gross_centavos: 1_200_00,
    refunded_centavos: 0,
    net_centavos: 1_200_00,
  }),
  compare: cmp({ queue: { released_in_range: 10 }, fees: { net_centavos: 1_000_00 } }),
};
const budget = (scope: 'whole_lgu' | 'your_barangays') => ({
  id: 'b1',
  version: 1,
  amount_centavos: 1_000_000_00,
  period: { from: '2026-01-01', to: '2026-12-31' },
  set_by: 'Synthetic staff',
  updated_at: T0,
  cash_released_centavos: 250_000_00,
  cash_released_scope: scope,
  set_aside_centavos: null,
  set_aside_reason: 'APPROVED_AMOUNTS_NOT_STORED',
  remaining_centavos: scope === 'whole_lgu' ? 750_000_00 : null,
  remaining_reason: scope === 'whole_lgu' ? null : 'SCOPED_TO_BARANGAYS',
});
const TULONG = (scope: 'whole_lgu' | 'your_barangays' = 'whole_lgu') => ({
  ...head,
  contract: 'service-analytics-v1',
  kind: 'tulong',
  queue: ok({ ...QUEUE, services: [svc('tulong_medical', 6, 2, 1, null, null)] }),
  pickup: ok({ waiting: 4, oldest: [item('TUL-2026-0001', 2)] }),
  cash: ok({
    basis: 'paid_at',
    cash_released_centavos: 71_500_00,
    cash_payouts: 9,
    cash_payouts_without_amount: 0,
    goods_payouts: 2,
    service_payouts: 1,
  }),
  classes: ok({
    basis: 'x',
    approved_applicants: 17,
    by_class: { 'Senior Citizen': 9, 'Solo Parent': 4, '4Ps Beneficiary': 6 },
    with_none_of_these: 3,
    profile_not_found: 0,
    note: 'a_person_may_be_in_more_than_one',
  }),
  budgets: ok({
    programmes: [
      { service_key: 'tulong_medical', item: 'Medical AICS', reason: null, budget: budget(scope) },
      { service_key: 'tulong_burial', item: 'Burial AICS', reason: 'NO_BUDGET_ENTERED', budget: null },
    ],
  }),
  compare: cmp({
    queue: { 'decided_in_range.total': 16, filed_in_range: 20 },
    cash: { cash_released_centavos: 0 },
    classes: { approved_applicants: 12 },
  }),
});

function words(el: Node) {
  const out: string[] = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n.textContent ?? '');
  return out.join(' ').replace(/\s+/g, ' ').trim();
}
async function render(page: typeof DokyuOverview | typeof TulongOverview, reply: unknown, me: Partial<Person> = {}, url = '') {
  const person: Person = { id: 'p', name: 'Synthetic staff', role: 'x', superAdmin: true, scope: 'lgu', tabs: {}, ...me };
  const get = vi.fn((_kind: string, ..._rest: unknown[]) => (reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply)));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ServiceAnalyticsApi, useValue: { get } },
      {
        provide: AccessService,
        useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL'), mode: 'api', tabs: signal([]) },
      },
      { provide: BarangayIds, useValue: { byName: async () => new Map([['Tawad', 'b-tawad']]) } },
    ],
  });
  if (url) await TestBed.inject(Router).navigateByUrl(url);
  const f = TestBed.createComponent(page as typeof DokyuOverview);
  f.detectChanges();
  await until(
    () => !f.nativeElement.querySelector('[aria-busy="true"]'),
    () => f.detectChanges(),
  );
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return {
    el,
    f,
    get,
    text: words(el),
    tile: (label: string) =>
      words(Array.from(el.querySelectorAll('.tile')).find((t) => t.querySelector('.lab')?.textContent?.startsWith(label))!),
    // UI review FE-17: the Tulong overview is in parts; a block that is not in the part on screen is looked for in the others.
    block: (h: string) => {
      const find = () => Array.from(el.querySelectorAll('app-overview-block')).find((b) => b.querySelector('h2')?.textContent === h);
      for (const b of [null, ...Array.from(el.querySelectorAll<HTMLButtonElement>('.parts button'))]) {
        if (b) {
          b.click();
          f.detectChanges();
        }
        const found = find();
        if (found) return words(found);
      }
      return words(find()!);
    },
    card: (t: string) => words(Array.from(el.querySelectorAll('.card-s')).find((c) => c.querySelector('.t')?.textContent?.trim() === t)!),
  };
}

describe('the wait in words', () => {
  it('uses the exact hours of the server, and the rounded days of an older one', () => {
    expect(waitDays(0.2, 3)).toBe('3 hours');
    expect(waitDays(0, 0)).toBe('under 1 hour');
    expect(waitDays(1, 23)).toBe('23 hours');
    expect(waitDays(1, 24)).toBe('1 day');
    expect(waitDays(1.9, 47)).toBe('1 day');
    expect(waitDays(0.2)).toBe('5 hours');
    expect(waitDays(2.4, null)).toBe('2 days');
  });
});

describe('DB-22 Dokyu overview', () => {
  it('shows the six KPIs from the queue, pickup and fees blocks, in working days', async () => {
    const { tile, get, text, el } = await render(DokyuOverview, DOKYU);
    // UX-01, UX-02, UX-09: no codes, no export status line, and no 'Open a section' row (the sidebar does that).
    expect(text).not.toMatch(/Q-d|programme|Export permission/i);
    // GF-03: the board's three section cards.
    expect(text).toContain(
      'Open a section Requests 18 Open across 3 stages Open Requests Document services 2 88% within their published time · 0 services miss their published time',
    );
    expect(get.mock.calls[0][0]).toBe('dokyu');
    expect(tile('Open requests')).toBe('Open requests 18 2 document services');
    expect(tile('Released')).toBe('Released 12 ↑ 2 Up 2 on the previous 7 days In range');
    expect(tile('Ready for pickup')).toBe('Ready for pickup 4 Longest waiting 3 days');
    expect(tile('Median turnaround')).toBe('Median turnaround 2 working days Request to Released · 12 requests');
    // UX-48: "1 service of 2 has …"
    // GF-30: the board's D-k5 is "Waiting requirements"; the share within published time (Q-48) is on the Document services card.
    expect(tile('Waiting requirements')).toContain('Residents asked for missing papers');
    // D08: the tile opens the list its requests are in; a flagged request waits as Under Review.
    expect(el.querySelector('a[href*="status=Under%20Review"]')).not.toBeNull();
    expect(el.querySelector('a[href*="Waiting%20Requirements"]')).toBeNull();
    expect(Array.from(el.querySelectorAll('.tile .lab .name')).map((n) => n.textContent)).toEqual([
      'Open requests',
      'Released',
      'Ready for pickup',
      'Median turnaround',
      'Waiting requirements',
      'Fees collected',
    ]);
    expect(tile('Fees collected')).toBe('Fees collected ₱1,200.00 ↑ 20% Up 20% on the previous 7 days Paid, net of refunds Test payments');
  });

  it('Q-56: follows the server’s can_export exactly when it sends one, else the portal rule (the Super Admin)', async () => {
    let o = await render(DokyuOverview, { ...(DOKYU as object), can_export: false });
    expect(Array.from(o.el.querySelectorAll('button')).some((x) => x.textContent!.trim() === 'Export summary')).toBe(false);
    TestBed.resetTestingModule();
    o = await render(DokyuOverview, { ...(DOKYU as object), can_export: true }, { superAdmin: false });
    expect(Array.from(o.el.querySelectorAll('button')).some((x) => x.textContent!.trim() === 'Export summary')).toBe(true);
    TestBed.resetTestingModule();
    o = await render(DokyuOverview, DOKYU);
    expect(Array.from(o.el.querySelectorAll('button')).some((x) => x.textContent!.trim() === 'Export summary')).toBe(true);
  });
  it('puts a chip only on a service with a published time; the other reads "Not entered"', async () => {
    const { block } = await render(DokyuOverview, DOKYU);
    const t = block('How each document service is doing');
    // The heading said it twice: "Ready for pickup, waiting for pickup" (25 Dec 2026).
    expect(block('Waiting for pickup')).toContain('4 documents, longest waiting first');
    expect(t).toContain('Sample clearance 10 2 working days 3 working days 88% within Within 1');
    expect(t).toContain('Sample cedula 8 Too few cases to measure Not entered Not measured 1');
    expect(t).toContain('Working days, Monday to Friday.');
    expect(t).not.toContain("Holidays aren't stored");
  });

  it('with no published time anywhere, "Within published time" is not recorded, never a 0%', async () => {
    const q = { ...QUEUE, within_published_time: null, services: [svc('dokyu_cedula', 8, 4, 1, null, null)] };
    const { card } = await render(DokyuOverview, { ...DOKYU, queue: ok(q) });
    expect(card('Document services')).toContain('No published times entered');
    expect(card('Document services')).not.toContain('0%');
  });

  it('draws the stage strip in workflow order with tags and "None waiting", and buckets releases to 7 or more', async () => {
    const { block } = await render(DokyuOverview, DOKYU);
    // UX-13: numbered stages, tags on their own line, no median line under five finished stays, half a day in hours.
    expect(block('Where open requests are')).toContain('1 · Submitted 3 Usually done in 12 hours Oldest · 1 day · DOK-2026-0001');
    // QA3-P05: waits in the server's words (whole days, hours under a day).
    expect(block('Where open requests are')).toContain('2 · Under Verification Largest 9 Oldest · 4 days · DOK-2026-0002');
    // GF-07 (D-1): Slowest is the highest median time in a stage (n of 5 or more), not the oldest item.
    expect(block('Where open requests are')).toContain('4 · Approved Slowest 2 Usually done in 1 day');
    expect(block('Where open requests are')).not.toContain('Longest wait');
    expect(block('Where open requests are')).not.toContain('Too few');
    expect(block('Where open requests are')).toContain('3 · Under Review None waiting');
    expect(releaseBuckets(QUEUE.turnaround.distribution_working_days).map((r) => r.value)).toEqual([2, 0, 6, 0, 0, 0, 0, 4]);
  });

  it('never offers a reminder to everyone (Q-06), and a denied fees block says so', async () => {
    const { text, tile } = await render(DokyuOverview, { ...DOKYU, fees: denied() });
    expect(text).not.toMatch(/reminder/i);
    expect(tile('Fees collected')).toBe('Fees collected Not in your access');
  });

  it('the banner says only what the page is for (owner, 9 Dec 2026)', async () => {
    const { el } = await render(DokyuOverview, DOKYU);
    expect(words(el.querySelector('.banner p')!)).toBe('Document requests, releases and pickups.');
  });

  it('v0.8 (UX-48): each tile names its end point from the server’s basis', async () => {
    const q = { ...QUEUE, to_ready: { basis: 'submitted_to_mark_to_release', n: 9, median_working_days: 1, p90_working_days: 2 } };
    const { tile } = await render(DokyuOverview, { ...DOKYU, queue: ok(q) });
    expect(tile('Median turnaround')).toContain('Request to Ready for pickup · 9 requests');
    TestBed.resetTestingModule();
    const r = await render(DokyuOverview, {
      ...DOKYU,
      queue: ok({ ...QUEUE, turnaround: { ...QUEUE.turnaround, basis: 'submitted_to_released' } }),
    });
    expect(r.tile('Median turnaround')).toContain('Request to Released · ');
  });

  it('v0.7: keeps the server summary out of the banner, measures published time to Mark to Release, and shows the median change with n in both periods', async () => {
    const q = {
      ...QUEUE,
      services: [{ ...svc('dokyu_clearance', 10, 8, 2, 3, { n: 0, count: 0 }), ready_in_range: 0, median_working_days_to_ready: null }],
      within_published_time: { basis: 'submitted_to_mark_to_release', n: 0, count: 0, services_with_target: 1 },
    };
    const reply = {
      ...DOKYU,
      summary: ['Server sentence one.', 'Server sentence two.'],
      queue: ok(q),
      compare: cmp({ queue: { released_in_range: 10, 'turnaround.median_working_days': 3, 'turnaround.n': 9 } }),
    };
    const { el, tile, block, card } = await render(DokyuOverview, reply);
    expect(el.querySelector('.banner p')?.textContent?.trim()).toBe('Document requests, releases and pickups.');
    expect(tile('Median turnaround')).toContain('1 working day faster than the previous 7 days');
    expect(card('Document services')).toContain('None to measure');
    expect(block('How each document service is doing')).toContain('3 working days None to measure');
  });

  it('QA2-04: an empty reply body shows the error state, never "Loading…" for good', async () => {
    const { text } = await render(DokyuOverview, {});
    expect(text).toContain('Could not load request figures. The figures arrived in an unexpected form. Try again.');
    expect(text).not.toContain('Loading');
  });

  it('a refused reply makes every block denied, not an error', async () => {
    const { text } = await render(DokyuOverview, new ApiError(403, 'NO_ACCESS', 'no'));
    // UX-20, UX-49: every row is denied, so the blocks fold into one line.
    expect(text).toContain('5 more figures are not in your access.');
    expect(text).not.toContain('Try again');
  });
});

describe('GF-30, GF-32 Dokyu board series (v0.9 §6)', () => {
  const day = (i: number) => '2026-11-' + String(5 + i).padStart(2, '0');
  const cardS = (vals: (number | null)[], kind = 'end_of_day', ago: number | null = 10) =>
    ok({
      card: 'D-k1',
      kind,
      unit: 'requests',
      basis: 'x',
      points: vals.map((value, i) => ({ date: day(i), value })),
      value_7d_ago: kind === 'end_of_day' ? ago : null,
      value_30d_ago: null,
      null_reasons: [],
    });
  const starts = ['2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09'];
  const weeks = starts.map((start, w) => ({
    start,
    days: Array.from({ length: 7 }, (_, d) => ({ date: start + '/' + d, weekday: d + 1, count: w === 5 && d > 2 ? null : w + d })),
  }));
  const series = {
    bucket: 'day',
    today: '2026-11-11',
    min_n: 5,
    cards: { open: cardS([12, 15, 18]), released: cardS([1, 0, 2], 'per_day') },
    filed_by_weekday_week: ok({
      basis: 'submitted_at',
      from: '2026-10-05',
      to: '2026-11-15',
      not_filtered_by_dates: true,
      weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
      weeks,
    }),
  };
  const dist = [
    { working_days: '0', count: 2, within: 2, over: 0, no_target: 0 },
    { working_days: '2', count: 6, within: 4, over: 1, no_target: 1 },
    { working_days: '11+', count: 3, within: 0, over: 3, no_target: 0 },
  ];
  const reply = { ...DOKYU, series, queue: ok({ ...QUEUE, turnaround: { ...QUEUE.turnaround, distribution_working_days: dist } }) };
  it('draws each card own daily series, with the change on 7 days ago for a point-in-time figure', async () => {
    const { el, tile } = await render(DokyuOverview, reply);
    const open = Array.from(el.querySelectorAll('.tile')).find((t) => t.textContent?.includes('Open requests'))!;
    expect(open.querySelector('app-kpi-chart svg[role="img"] .line')).not.toBeNull();
    expect(tile('Open requests')).toContain('↑ 8 Up 8 since 7 days ago');
    // QA5-09: the sparkline's label carries its figures.
    expect(open.querySelector('app-kpi-chart svg')?.getAttribute('aria-label')).toBe(
      `Open requests, day by day: 12 on ${dateShort('2026-11-05')} to 18 on ${dateShort('2026-11-07')}, highest 18`,
    );
    const mtr = Array.from(el.querySelectorAll('.tile')).find((t) => t.textContent?.includes('Ready for pickup'))!;
    expect(mtr.querySelector('app-kpi-chart .line')).toBeNull(); // no series sent: the empty dashed line
    expect(mtr.querySelector('app-kpi-chart svg.empty')).not.toBeNull();
  });
  it('D-4: the heatmap of the last six Monday weeks, whatever the dates; days not yet are empty cells', async () => {
    const { el, block } = await render(DokyuOverview, reply);
    expect(block('Requests by day')).toContain('Last 6 weeks; not filtered by the dates above');
    const cells = Array.from(el.querySelectorAll('app-heatmap .cell'));
    expect(cells.length).toBe(42);
    expect(cells.filter((c) => c.classList.contains('none')).length).toBe(4);
  });
  it('D-5: each bucket split within, over and without its own published time; the share within those with a time', async () => {
    const { block } = await render(DokyuOverview, reply);
    const b = block('How long releases take');
    expect(b).toContain('60% of 10 releases with a published time were within it');
    expect(b).toContain('Same day 2 0 0 2');
    expect(b).toContain('2 days 4 1 1 6');
    expect(b).toContain('7+ days 0 3 0 3');
  });
});

describe('QA5-02 Tulong waiting for release', () => {
  it('draws the line and the change on the card’s own measure, Approved + Mark to Release (BE 9cd38c6)', async () => {
    // TULONG() has 6 Approved + Mark to Release now; the series ends there and was 4 seven days ago.
    const waiting = ok({
      card: 'T-k6',
      kind: 'end_of_day',
      unit: 'applications',
      basis: 'status_history',
      points: [
        { date: '2026-11-10', value: 5 },
        { date: '2026-11-11', value: 6 },
      ],
      value_7d_ago: 4,
      value_30d_ago: null,
      null_reasons: [],
    });
    const { el, tile, card } = await render(TulongOverview, {
      ...TULONG(),
      series: { bucket: 'day', today: '2026-11-11', min_n: 5, cards: { waiting } },
    });
    const t = Array.from(el.querySelectorAll('.tile')).find((x) => x.textContent?.includes('Waiting for release'))!;
    expect(t.querySelector('app-kpi-chart svg')?.getAttribute('aria-label')).toBe(
      `Waiting for release, day by day: 5 on ${dateShort('2026-11-10')} to 6 on ${dateShort('2026-11-11')}, highest 6`,
    );
    expect(tile('Waiting for release')).toContain('↑ 2 Up 2 since 7 days ago');
    // T-s3: the Releases section card draws the same series, in rose.
    expect(el.querySelectorAll('.card-s app-sparkline svg').length).toBeGreaterThan(0);
    expect(card('Releases')).toContain('Approved or Ready for pickup, not yet released');
  });
});

describe('DB-23 Tulong overview', () => {
  it('leads with the queue; only cash carries pesos; budget used counts budgets only', async () => {
    const { tile, text, block, el, card } = await render(TulongOverview, TULONG());
    expect(text).not.toMatch(/Q-d|programme|Export permission/i);
    // UX-14b
    expect(block('Out of every 100 applications')).toContain(
      'All applications in your access, by status now; not filtered by the dates above.',
    );
    expect(tile('Cash released')).toBe(
      'Cash released ₱71,500.00 ↑ ₱71,500.00 Up ₱71,500.00 on the previous 30 days Cash payouts released in this range',
    );
    // UI review FE-09: the short line fits the card; the whole sentence is its tooltip.
    expect(
      Array.from(el.querySelectorAll('.tile'))
        .find((t) => t.querySelector('.lab')?.textContent?.startsWith('Cash released'))!
        .querySelector('.sub')!
        .getAttribute('title'),
    ).toBe('Cash payouts in range; goods and services have no peso value');
    expect(tile('Waiting for release')).toBe('Waiting for release 6 Approved or Ready for pickup');
    // T11: approved counts those ready for pickup and released too (2 + 4 + 30 of 48).
    expect(card('Applications')).toContain('Open · 75 of every 100 approved');
    // Budget used is read in Budget by program; open applications in Where open applications are.
    expect(block('Budget by program')).toContain('25% used');
    expect(block('Where open applications are')).toContain('2 · Under Verification Largest 9');
  });

  it('owner, 1 Dec 2026: the stage strip ends with the applications released in the range, linked to Released', async () => {
    const { el, block } = await render(TulongOverview, TULONG());
    const strip = el.querySelector('app-stage-strip ol')!;
    const last = strip.querySelector('li:last-child')!;
    expect(last.classList.contains('done')).toBe(true);
    expect(words(last)).toBe('Released 12 Released in this range View released applications');
    expect(last.querySelector('a')?.getAttribute('href')).toMatch(
      /^\/tulong\/applications\?from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d&status=Released$/,
    );
    expect(block('Where open applications are')).toContain('then those released in this range');
    // No open stage is marked done, and nothing released reads "None", not 0; without Applications there is no link.
    expect(strip.querySelectorAll('li.done').length).toBe(1);
    TestBed.resetTestingModule();
    const t = TULONG();
    const none = await render(
      TulongOverview,
      { ...t, queue: ok({ ...t.queue.data, released_in_range: 0 }) },
      { superAdmin: false, tabs: { tulong: { subs: ['programs'], items: { 'Medical AICS': ['View'] } } } },
    );
    const done = none.el.querySelector('app-stage-strip li.done')!;
    expect(words(done)).toBe('Released None Released in this range');
    expect(done.querySelector('a')).toBeNull();
  });

  it('Look check P2 (25 Dec 2026): five stages and Released are six cards that stay in one row or in rows of three', async () => {
    const strip = (el: HTMLElement) => el.querySelector('app-stage-strip ol')!;
    const five = await render(TulongOverview, TULONG());
    expect(strip(five.el).querySelectorAll('li').length).toBe(5);
    expect(strip(five.el).classList.contains('six')).toBe(false);
    TestBed.resetTestingModule();
    const t = TULONG(),
      last = { status: 'Mark to Release', open: 1, days_in_stage: spread(5, 1), oldest: null };
    const six = await render(TulongOverview, { ...t, queue: ok({ ...t.queue.data, stages: [...t.queue.data.stages, last] }) });
    expect(strip(six.el).querySelectorAll('li').length).toBe(6);
    expect(strip(six.el).classList.contains('six')).toBe(true);
  });

  it('owner, 30 Nov 2026: four cards in one row, filed, people served, cash released and waiting for release', async () => {
    const { el, tile } = await render(TulongOverview, TULONG());
    const cards = Array.from(el.querySelectorAll('section.kpis .tile'));
    expect(cards.map((c) => c.querySelector('.lab')?.textContent?.trim())).toEqual([
      'Applications filed',
      'People served',
      'Cash released',
      'Waiting for release',
    ]);
    expect(el.querySelector('section.kpis')?.classList.contains('four')).toBe(true);
    // The queue's filed_in_range and the classes' approved_applicants, each against the previous period.
    expect(tile('Applications filed')).toBe('Applications filed 25 ↑ 25% Up 25% on the previous 30 days Filed in this range, any program');
    expect(tile('People served')).toBe('People served 17 ↑ 5 Up 5 on the previous 30 days Different people with an approved application');
    for (const gone of ['Open applications', 'Decided', 'Budget used', 'Median days to decide'])
      expect(cards.some((c) => c.querySelector('.lab')?.textContent?.trim() === gone)).toBe(false);
    // Filed opens Applications for the same dates; cash and waiting open where releases are; people served is no link.
    const href = (label: string) =>
      cards
        .find((c) => c.querySelector('.lab')?.textContent?.trim() === label)!
        .querySelector('a')
        ?.getAttribute('href') ?? null;
    expect(href('Applications filed')).toMatch(/^\/tulong\/applications\?from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d$/);
    expect(href('Cash released')).toBe('/tulong/payouts');
    expect(href('Waiting for release')).toBe('/tulong/payouts');
    expect(href('People served')).toBeNull();
    // The filed line is the queue's own daily counts.
    const filed = cards[0].querySelector('app-kpi-chart svg')?.getAttribute('aria-label');
    expect(filed).toBe(`Applications filed, day by day: 10 on ${dateShort('2026-11-09')} to 15 on ${dateShort('2026-11-10')}, highest 15`);
  });

  it('without Payouts, Releases opens what waits for release and Cash released opens the released applications (T29)', async () => {
    const { el } = await render(TulongOverview, TULONG(), {
      superAdmin: false,
      tabs: { tulong: { subs: ['applications'], items: { 'Medical AICS': ['View'] } } },
    });
    const hrefs = [...el.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');
    expect(hrefs.filter((h) => h.endsWith('status=for-release')).length).toBeGreaterThan(1);
    const cash = Array.from(el.querySelectorAll('section.kpis .tile')).find((c) => c.textContent!.includes('Cash released'))!;
    expect(cash.querySelector('a')!.getAttribute('href')).toMatch(/&status=Released$/);
  });

  it('a new card with no previous figure shows no change, and a card links only where the person may go', async () => {
    const t = TULONG();
    const { tile, el } = await render(
      TulongOverview,
      { ...t, compare: cmp({ cash: { cash_released_centavos: 0 } }) },
      { superAdmin: false, tabs: { tulong: { subs: ['programs'], items: { 'Medical AICS': ['View'] } } } },
    );
    expect(tile('Applications filed')).toBe('Applications filed 25 Filed in this range, any program');
    expect(tile('People served')).toBe('People served 17 Different people with an approved application');
    expect(el.querySelector('section.kpis a[href^="/tulong/applications"]')).toBeNull();
  });

  it('says the median days to decide in Out of every 100, with the n ≥ 5 rule the card had', async () => {
    const t = TULONG();
    const { block } = await render(TulongOverview, t);
    expect(block('Out of every 100 applications')).toContain('Typical time to decide: 1.2 days (20 applications).');
    TestBed.resetTestingModule();
    const few = await render(TulongOverview, { ...t, queue: ok({ ...t.queue.data, time_to_decide: spread(4, 2) }) });
    expect(few.block('Out of every 100 applications')).toContain('Not enough cases yet to show a typical time to decide.');
    expect(few.block('Out of every 100 applications')).not.toContain('Median 2 days');
  });

  it('Assistance by program: released in range per program, largest first, only above 0, with the total and a link', async () => {
    const t = TULONG();
    const services = [
      svc('tulong_burial', 1, 18, 1, null, null),
      svc('tulong_medical', 6, 72, 1, null, null),
      svc('tulong_solo', 2, 0, null, null, null),
      svc('tulong_edu', 3, 54, 2, null, null),
    ].map((x) => ({ ...x, item: x.service_key.replace('tulong_', 'Sample ') }));
    const { el, block, f } = await render(TulongOverview, { ...t, queue: ok({ ...t.queue.data, services }) });
    const b = block('Assistance by program');
    expect(b).toBe(
      'Assistance by program 144 released in this range Applications released in this range, by program Sample medical 72 Sample edu 54 Sample burial 18 Open applications',
    );
    const blk = Array.from(el.querySelectorAll('app-overview-block')).find(
      (x) => x.querySelector('h2')?.textContent === 'Assistance by program',
    )!;
    expect(Array.from(blk.querySelectorAll<HTMLElement>('.ht > span')).map((x) => x.style.width)).toEqual(['100%', '75%', '25%']);
    expect(blk.querySelector('a.open')?.getAttribute('href')).toMatch(/^\/tulong\/applications\?from=/);
    // The block sits first after the key figures, beside People served by age.
    // UI review FE-17: the overview is in three parts, each with the four key figures on top.
    const headings = () => Array.from(el.querySelectorAll('app-overview-block h2')).map((h) => h.textContent);
    const show = (label: string) => {
      Array.from(el.querySelectorAll<HTMLButtonElement>('.parts button'))
        .find((b) => b.textContent!.trim() === label)!
        .click();
      f.detectChanges();
    };
    expect(Array.from(el.querySelectorAll('.parts button')).map((b) => b.textContent!.trim())).toEqual([
      'Applications',
      'Money and budget',
      'Who we helped',
    ]);
    show('Applications');
    expect(headings()).toEqual([
      'Assistance by program',
      'People served by age',
      'Where open applications are',
      'Approved, waiting for release',
    ]);
    show('Money and budget');
    expect(headings()).toEqual(['Budget by program', 'Cash released in this range']);
    expect(el.querySelectorAll('.kpis .tile')).toHaveLength(4);
    show('Who we helped');
    expect(headings()).toEqual(['Who received assistance', 'Out of every 100 applications']);
    expect(el.querySelectorAll('.kpis .tile')).toHaveLength(4);
  });

  it('UI review FE-17: opens the part named in the address', async () => {
    const { el } = await render(TulongOverview, TULONG(), {}, '/?part=money');
    expect(Array.from(el.querySelectorAll('app-overview-block h2')).map((h) => h.textContent)).toEqual([
      'Budget by program',
      'Cash released in this range',
    ]);
    expect(el.querySelector('.parts button.on')!.textContent!.trim()).toBe('Money and budget');
  });

  it('Assistance by program follows the Program filter, says when nothing was released, and has no link without Applications', async () => {
    const t = TULONG();
    const services = [svc('tulong_medical', 6, 7, 1, null, null), svc('tulong_burial', 1, 3, 1, null, null)].map((x) => ({
      ...x,
      item: x.service_key.replace('tulong_', 'Sample '),
    }));
    const one = await render(TulongOverview, { ...t, queue: ok({ ...t.queue.data, services }) }, {}, '/?service=tulong_burial');
    // The server already narrows the queue to the Program chosen; the page draws only that program either way.
    expect(one.get.mock.calls.at(-1)?.[1]).toMatchObject({ service_key: 'tulong_burial' });
    expect(one.block('Assistance by program')).toContain('3 released in this range');
    expect(one.block('Assistance by program')).toContain('Sample burial 3');
    expect(one.block('Assistance by program')).not.toContain('medical');
    expect(one.tile('Applications filed')).toContain('Filed in this range, this program');
    TestBed.resetTestingModule();
    const none = await render(
      TulongOverview,
      { ...t, queue: ok({ ...t.queue.data, services: [svc('tulong_medical', 6, 0, 1, null, null)] }) },
      { superAdmin: false, tabs: { tulong: { subs: ['programs'], items: { 'Medical AICS': ['View'] } } } },
    );
    const b = none.block('Assistance by program');
    expect(b).toContain('No applications were released in this range.');
    expect(b).not.toContain('released in this range Applications');
    expect(b).not.toContain('Open applications');
  });

  it('People served by age: a card for each band from classes.by_age, with protected counts as the server sends them', async () => {
    const t = TULONG();
    const shown = (band: string, count: number) => ({ band, count, display: String(count), suppressed: null, range: null });
    const few = { count: null, display: 'fewer than 5', suppressed: 'under_5', range: null };
    const read = async (by_age: unknown[]) => {
      TestBed.resetTestingModule();
      const { el } = await render(TulongOverview, {
        ...t,
        classes: ok({ ...t.classes.data, by_age, by_age_hidden_table: false, by_age_sentence: null }),
      });
      const blk = Array.from(el.querySelectorAll('app-overview-block')).find(
        (x) => x.querySelector('h2')?.textContent === 'People served by age',
      )!;
      return { cards: Array.from(blk.querySelectorAll('.ages li')).map((x) => words(x)), all: words(blk) };
    };
    const range = await read([
      shown('0-17', 3),
      shown('18-59', 8),
      { band: '60+', count: null, display: '5–6', suppressed: 'range', range: { min: 5, max: 6 } },
      shown('not_recorded', 0),
    ]);
    expect(range.cards).toEqual(['3 Children 0–17', '8 Adults 18–59', '5–6 Seniors 60 and over', '0 No age']);
    expect(range.all).toContain("A count that can't be shown exactly shows as a range.");
    // Owner, 30 Nov 2026: a band of 1 to 4 people is "<5", never a 0 and never worked out.
    const small = await read([{ band: '0-17', ...few }, shown('18-59', 9), shown('60+', 6), { band: 'not_recorded', ...few }]);
    expect(small.cards).toEqual(['<5 Children 0–17', '9 Adults 18–59', '6 Seniors 60 and over', '<5 No age']);
    expect(small.all).toContain('a group of 1 to 4 people shows as "<5".');
  });

  it('People served by age: too few to show safely, and an older server with no by_age', async () => {
    const t = TULONG();
    const hidden = (
      await render(TulongOverview, {
        ...t,
        classes: ok({
          ...t.classes.data,
          by_age: ['0-17', '18-59', '60+', 'not_recorded'].map((band) => ({
            band,
            count: null,
            display: 'hidden',
            suppressed: 'hidden',
            range: null,
          })),
          by_age_hidden_table: true,
          by_age_sentence: 'Too few residents in this selection to show safely',
        }),
      })
    ).block('People served by age');
    expect(hidden).toContain('– Hidden Children 0–17');
    expect(hidden).toContain('Too few people to show their ages safely.');
    TestBed.resetTestingModule();
    const old = await render(TulongOverview, t);
    expect(old.block('People served by age')).toBe('People served by age Age figures are not available: ages need the latest server.');
    // The classes themselves still show, and the People served card still counts.
    expect(old.block('Who received assistance')).toContain('Senior citizen 9');
    expect(old.tile('People served')).toContain('People served 17');
    TestBed.resetTestingModule();
    const zero = ['0-17', '18-59', '60+', 'not_recorded'].map((band) => ({ band, count: 0, display: '0', suppressed: null, range: null }));
    const empty = await render(TulongOverview, {
      ...t,
      classes: ok({ ...t.classes.data, approved_applicants: 0, by_age: zero, by_age_hidden_table: false, by_age_sentence: null }),
    });
    // Kim, 18 Dec 2026: no one served keeps the cards, at 0.
    expect(empty.block('People served by age')).toContain('0 people 0 Children 0–17 0 Adults 18–59 0 Seniors 60 and over 0 No age');
    TestBed.resetTestingModule();
    // Sent, the age fields must have the contract's form; a malformed one is the classes block's "not available".
    const bad = await render(TulongOverview, {
      ...t,
      classes: ok({
        ...t.classes.data,
        by_age: zero.map((z) => ({ ...z, count: '0' })),
        by_age_hidden_table: false,
        by_age_sentence: null,
      }),
    });
    expect(bad.block('People served by age')).toContain('Age figures are not available: the figures arrived in an unexpected form');
    expect(bad.block('Who received assistance')).toContain('Class figures are not available');
  });

  it('shows each programme\'s budget, "Not recorded" for earmarked, and "No budget entered" with Enter a budget for managers', async () => {
    const { block } = await render(TulongOverview, TULONG());
    const b = block('Budget by program');
    // UX-14a: budgeted programs as rows, the rest in one line, one Enter a budget link for managers.
    // GF-08 (T-1), Kim-approved substitute 4: rows with the released bar, no set-aside segment and no year marker.
    expect(b).toContain('Budget period 1 Jan to 31 Dec 2026 · ₱1,000,000.00 entered');
    expect(b).toContain('Medical AICS ₱1,000,000.00 budget 25% used ₱250,000.00 released Earmarked: not recorded');
    expect(b).not.toMatch(/set aside|set-aside/i);
    expect(b).toContain('No budget entered for 1 program: Burial AICS.');
    expect(b).toContain('Enter a budget');
    expect(b).toContain('Budgets entered by program staff · each counts within its own budget period, not the dates above');
    expect(b).not.toMatch(/programme|Q-\d/);
    // UI review FE-07: the earmarked note is the hint on "Earmarked", not a line on the card.
    expect(b).not.toContain('Earmarked amounts');
    expect(b).not.toMatch(/pace|projection|at risk/i);
  });

  it('a barangay-scoped viewer gets no remaining and no budget-used share', async () => {
    const { block, tile } = await render(TulongOverview, TULONG('your_barangays'), {
      superAdmin: false,
      scope: ['Tawad'],
      tabs: { tulong: { subs: ['programs'], items: { 'Medical AICS': ['View'] } } },
    });
    expect(block('Budget by program')).toContain('Share used: shown to LGU-wide staff only ₱250,000.00 (your barangays) released');
    expect(block('Budget by program')).not.toContain('25% used');
    expect(block('Budget by program')).not.toContain('Enter a budget');
    expect(tile('Cash released')).toContain('Cash released ₱71,500.00');
  });

  it('lists who received assistance by class, saying a person may be in more than one', async () => {
    const { block } = await render(TulongOverview, TULONG());
    const b = block('Who received assistance');
    // GF-08 (T-4), Kim-approved substitute 5: the pictogram with the recorded classes, "of N approved", never a share of 100.
    expect(b).toContain('= 1 person');
    expect(b).toContain(
      'Senior citizen 9 · of 17 approved Person with disability (PWD) 0 · of 17 approved None Solo parent 4 · of 17 approved 4Ps beneficiary 6 · of 17 approved No class recorded 3 · of 17 approved',
    );
    expect(b).toContain('A person can be in more than one class, so the rows add up to more than 17.');
    expect(b).not.toMatch(/Students|Others/);
  });

  it('QA2-07: cash payouts with no stored amount are said beside the peso figure', async () => {
    const t = TULONG();
    const { tile } = await render(TulongOverview, { ...t, cash: ok({ ...t.cash.data, cash_payouts_without_amount: 2 }) });
    expect(tile('Cash released')).toContain('2 payouts with no amount');
  });

  it('UX-15 (v0.7): lists every application waiting for release, oldest approval first, with no amount invented', async () => {
    const t = TULONG();
    const awaiting = {
      statuses: ['Approved', 'Mark to Release'],
      total: 4,
      items: [
        { ...item('TUL-2026-0001', 4), status: 'Approved', amount_approved_centavos: 150000 },
        { ...item('TUL-2026-0002', 2), status: 'Mark to Release', amount_approved_centavos: null },
        { ...item('TUL-2026-0003', 1), status: 'Approved' },
      ],
    };
    const { block } = await render(TulongOverview, { ...t, queue: ok({ ...t.queue.data, awaiting_release: awaiting }) });
    const b = block('Approved, waiting for release');
    // GF-08 (T-5), Kim-approved substitute 6: references, "Amount: not recorded" and the decided day pills (Q-68).
    expect(b).toContain('TUL-2026-0001 Barangay Clearance · Tawad · Approved Amount approved: ₱1,500.00 4 days');
    expect(b).toContain('TUL-2026-0002 Barangay Clearance · Tawad · Ready for pickup Amount: not recorded 2 days');
    // An older server does not send the amount: no line about it.
    expect(b).toContain('TUL-2026-0003 Barangay Clearance · Tawad · Approved 1 day');
    expect(b).toContain('1 more is waiting.');
    expect(b).toContain('4 applications · the payout is recorded at release');
  });
});

describe('Q-58 / Q-49 staff inputs on a program page', () => {
  function mount(api: Record<string, ReturnType<typeof vi.fn>>, kind: 'dokyu' | 'tulong' = 'tulong') {
    TestBed.configureTestingModule({ providers: [{ provide: ServiceAnalyticsApi, useValue: api }] });
    const f = TestBed.createComponent(ServiceTargets);
    f.componentRef.setInput('key', 'tulong_medical');
    f.componentRef.setInput('kind', kind);
    f.detectChanges();
    return f;
  }
  const pd = { service_key: 'tulong_medical', kind: 'tulong', processing_days_max: null, version: 0, set_by: null, updated_at: null };
  it('saves the processing time in whole working days, with the version, and refuses other values', async () => {
    const api = {
      processingDays: vi.fn().mockResolvedValue(pd),
      budgets: vi.fn().mockResolvedValue({ items: [] }),
      setProcessingDays: vi.fn().mockResolvedValue({ ...pd, processing_days_max: 3, version: 1 }),
    };
    const f = mount(api);
    await until(
      () => !!f.componentInstance.pd(),
      () => f.detectChanges(),
    );
    f.componentInstance.days.set('2.5');
    await f.componentInstance.saveDays(pd as never);
    expect(api.setProcessingDays).not.toHaveBeenCalled();
    expect(f.componentInstance.pdError()).toBe('Enter a whole number of working days from 0 to 365, or leave it blank.');
    f.componentInstance.days.set('3');
    await f.componentInstance.saveDays(pd as never);
    expect(api.setProcessingDays).toHaveBeenCalledWith('tulong_medical', 3, 0);
    expect(f.componentInstance.done()).toBe('Processing time saved: 3 working days.');
    f.detectChanges();
    expect(words(f.nativeElement)).toContain('No budget entered for this program.');
  });
  it('says the number is for the overviews, and that residents read the processing time above', async () => {
    for (const [kind, what] of [
      ['tulong', "program's"],
      ['dokyu', "document's"],
    ] as const) {
      TestBed.resetTestingModule();
      const f = mount({ processingDays: vi.fn().mockResolvedValue(pd), budgets: vi.fn().mockResolvedValue({ items: [] }) }, kind);
      await until(
        () => !!f.componentInstance.pd(),
        () => f.detectChanges(),
      );
      f.detectChanges();
      const t = words(f.nativeElement);
      expect(t).toContain('Processing time for the overviews');
      expect(t).toContain('The overviews use this number to measure lateness.');
      expect(t).toContain('Residents still read the ' + what + ' own processing time above.');
      expect(t).toContain('No number entered for the overviews.');
      expect(t).not.toContain('Published processing time');
      expect(t).not.toContain('Not entered.');
    }
  });
  it('saves a budget in centavos and explains an overlapping period', async () => {
    const api = {
      processingDays: vi.fn().mockResolvedValue(pd),
      budgets: vi.fn().mockResolvedValue({ items: [] }),
      setBudget: vi
        .fn()
        .mockRejectedValueOnce(new ApiError(409, 'BUDGET_PERIOD_OVERLAP', 'overlap'))
        .mockResolvedValue({}),
    };
    const f = mount(api);
    await until(
      () => !!f.componentInstance.budgets(),
      () => f.detectChanges(),
    );
    f.componentInstance.amount.set('0');
    await f.componentInstance.saveBudget();
    expect(f.componentInstance.bdError()).toBe('Enter an amount above ₱0.00.');
    f.componentInstance.amount.set('1250.50');
    f.componentInstance.from.set('2026-01-01');
    f.componentInstance.to.set('2026-12-31');
    await f.componentInstance.saveBudget();
    expect(f.componentInstance.bdError()).toBe(
      "This program already has a budget for part of that period. Choose dates that don't overlap it.",
    );
    await f.componentInstance.saveBudget();
    expect(api.setBudget).toHaveBeenLastCalledWith('tulong_medical', {
      period_from: '2026-01-01',
      period_to: '2026-12-31',
      amount_centavos: 125050,
    });
    expect(f.componentInstance.done()).toBe('Budget saved for 1 Jan 2026 to 31 Dec 2026.');
  });
  it('QA2-05, QA2-19: no sub-centavo amount and no amount above the limit is sent', async () => {
    const api = { processingDays: vi.fn().mockResolvedValue(pd), budgets: vi.fn().mockResolvedValue({ items: [] }), setBudget: vi.fn() };
    const f = mount(api);
    await until(
      () => !!f.componentInstance.budgets(),
      () => f.detectChanges(),
    );
    f.componentInstance.amount.set('0.001');
    await f.componentInstance.saveBudget();
    expect(f.componentInstance.bdError()).toBe('Enter the amount in pesos and centavos, with at most two decimals.');
    f.componentInstance.amount.set('1e15');
    await f.componentInstance.saveBudget();
    expect(f.componentInstance.bdError()).toBe('Enter ₱10,000,000,000.00 or less.');
    f.componentInstance.amount.set('20000000000');
    await f.componentInstance.saveBudget();
    expect(f.componentInstance.bdError()).toBe('Enter ₱10,000,000,000.00 or less.');
    expect(api.setBudget).not.toHaveBeenCalled();
  });
  it('QA2-18 (v0.7): sends the note and lists the change history', async () => {
    const hist = [
      {
        action: 'set',
        at: '2026-11-10T06:00:00.000Z',
        by: 'Synthetic staff',
        period: { from: '2026-01-01', to: '2026-12-31' },
        from_centavos: 25_000_000,
        to_centavos: 27_500_000,
        note: 'Sample correction (test only)',
      },
    ];
    const api = {
      processingDays: vi.fn().mockResolvedValue(pd),
      budgets: vi.fn().mockResolvedValue({ items: [], history: hist }),
      setBudget: vi.fn().mockResolvedValue({}),
    };
    const f = mount(api);
    await until(
      () => !!f.componentInstance.budgets(),
      () => f.detectChanges(),
    );
    f.detectChanges();
    expect(words(f.nativeElement)).toContain(
      '10 Nov 2026 · Synthetic staff · 1 Jan 2026 to 31 Dec 2026 · ₱250,000.00 → ₱275,000.00 · Note: Sample correction (test only)',
    );
    f.componentInstance.amount.set('100');
    f.componentInstance.note.set('  Sample note (test only) ');
    await f.componentInstance.saveBudget();
    expect(api.setBudget.mock.calls[0][1]).toMatchObject({ amount_centavos: 10000, note: 'Sample note (test only)' });
  });
  it('QA3-P04: removing a budget asks first', async () => {
    const b = {
      id: 'b1',
      version: 2,
      service_key: 'tulong_medical',
      amount_centavos: 50_000_000,
      period: { from: '2026-01-01', to: '2026-12-31' },
      note: null,
      set_by: 'Synthetic staff',
      updated_at: '2026-11-10T06:00:00.000Z',
    };
    const api = {
      processingDays: vi.fn().mockResolvedValue(pd),
      budgets: vi.fn().mockResolvedValue({ items: [b], history: [] }),
      removeBudget: vi.fn().mockResolvedValue({ removed: true }),
    };
    const f = mount(api);
    await until(
      () => !!f.componentInstance.budgets(),
      () => f.detectChanges(),
    );
    f.detectChanges();
    (Array.from(f.nativeElement.querySelectorAll('button')) as HTMLButtonElement[])
      .find((x) => x.textContent?.startsWith('Remove'))!
      .click();
    f.detectChanges();
    expect(api.removeBudget).not.toHaveBeenCalled();
    expect(words(f.nativeElement)).toContain('Remove this budget?');
    await f.componentInstance.removeBudget(b);
    expect(api.removeBudget).toHaveBeenCalledWith('tulong_medical', '2026-01-01', 2);
    expect(f.componentInstance.toRemove()).toBeNull();
  });
  it('a Dokyu service has no budget section', async () => {
    const api = { processingDays: vi.fn().mockResolvedValue({ ...pd, kind: 'dokyu' }), budgets: vi.fn() };
    const f = mount(api, 'dokyu');
    await until(
      () => !!f.componentInstance.pd(),
      () => f.detectChanges(),
    );
    expect(f.nativeElement.textContent).not.toContain('Budget');
    expect(api.budgets).not.toHaveBeenCalled();
  });
});
