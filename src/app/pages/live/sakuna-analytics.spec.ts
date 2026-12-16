import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { AccessService } from '../../core/access';
import { BarangayIds } from '../../core/incident-register-api';
import {
  AdvisoryAnalytics,
  CentreAnalytics,
  IncidentAnalytics,
  SakunaAnalyticsApi,
  barRows,
  duration,
  last90,
  usable,
} from '../../core/sakuna-analytics-api';
import { AdvisorySummary } from './advisory-summary';
import { CentreSummary } from './centre-summary';
import { IncidentSummary } from './incident-summary';
import { BarList, TrendColumns } from './sakuna-charts';
import { until } from '../../../testing/until';

/** Sakuna v2 §3: analytics show server figures only; a block that cannot be read says why and is never a zero. */
const T0 = '2026-11-09T02:00:00.000Z';
/** The visible words, one space between text nodes (the templates put no spaces between cells). */
function words(el: Node): string {
  const out: string[] = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n.textContent ?? '');
  return out.join(' ').replace(/\s+/g, ' ').trim();
}
const ok = <T>(data: T) => ({ status: 'available' as const, reasons: [], complete: true, checked_at: T0, data });
const denied = (reason: string) => ({ status: 'denied' as const, reasons: [reason], complete: false, checked_at: T0, data: null });
const timing = (n: number, med: number | null, p90: number | null) => ({
  n,
  median_minutes: med,
  p90_minutes: p90,
  basis: 'server_recorded_at',
});

const INCIDENTS: IncidentAnalytics = {
  contract: 'sakuna-analytics-incidents-v1',
  range: { from: '2026-08-12', to: '2026-11-09', basis: 'server_received_at' },
  command: ok({
    total: 3,
    by_phase: { received: 2, closed: 1 },
    by_type: { flood: 2, fire: 1 },
    by_barangay: [{ barangay: 'Tawad', count: 3 }],
    by_source: { resident_app: 2, staff_intake: 1 },
    trend: {
      bucket: 'day',
      points: [
        { start: '2026-11-08', count: 1 },
        { start: '2026-11-09', count: 2 },
      ],
    },
    timings: { to_first_validation: timing(2, 42, 300), to_first_dispatch: timing(0, null, null), excluded_adopted_legacy: 0 },
  }),
  legacy: ok({
    total: 2,
    by_status: { New: 1, Closed: 1 },
    by_type: { flood: 1, landslide: 1 },
    by_barangay: [
      { barangay: 'Tawad', count: 1 },
      { barangay: 'Bacolod', count: 1 },
    ],
    trend: { bucket: 'day', points: [{ start: '2026-11-09', count: 2 }] },
    timings: {},
  }),
  not_available: [{ metric: 'incident_occurred_at', reason: 'Only the server receipt time is stored' }],
};

describe('Sakuna v2 §3 analytics helpers', () => {
  it('treats denied, unavailable and filter-excluded blocks as unreadable, never as zero', () => {
    expect(usable(denied('NO_ACCESS'))).toBeNull();
    expect(usable({ status: 'unavailable', reasons: ['ANALYTICS_LOCAL_LIMIT'], complete: false, checked_at: T0, data: null })).toBeNull();
    expect(usable(ok({ excluded_by_filter: true }))).toBeNull();
    expect(usable(ok({ total: 0 }))).toEqual({ total: 0 });
  });
  it('writes durations plainly and sorts bars biggest first', () => {
    expect(duration(42)).toBe('42 min');
    expect(duration(185)).toBe('3 h 5 min');
    expect(duration(2880)).toBe('2 d');
    expect(duration(null)).toBe('Not available');
    expect(barRows({ a: 1, b: 5, c: 0 }).map((r) => r.key)).toEqual(['b', 'a']);
  });
  it("defaults to the last 90 Manila days, the register's own range", () => {
    expect(last90(new Date('2026-11-09T17:00:00.000Z'))).toEqual({ from: '2026-08-13', to: '2026-11-10' });
  });
});

describe('Sakuna v2 §3 charts', () => {
  it('prints every value beside its bar, and sums the rows it does not draw', () => {
    const f = TestBed.createComponent(BarList);
    f.componentRef.setInput('caption', 'By type');
    f.componentRef.setInput('rows', [
      { key: 'a', label: 'Flooding', value: 4 },
      { key: 'b', label: 'Fire', value: 2 },
      { key: 'c', label: 'Other', value: 1 },
    ]);
    f.componentRef.setInput('limit', 2);
    f.detectChanges();
    const t = words(f.nativeElement);
    expect(t).toContain('Flooding 4');
    expect(t).toContain('1 more row with 1 in all are not drawn');
  });
  it('a trend has a hover value per column and a table view', () => {
    const f = TestBed.createComponent(TrendColumns);
    f.componentRef.setInput('caption', 'Reports received');
    f.componentRef.setInput('points', [
      { start: '2026-11-08', count: 0 },
      { start: '2026-11-09', count: 3 },
    ]);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelectorAll('rect.col').length).toBe(1);
    expect(el.querySelector('rect.col title')?.textContent).toContain('9 Nov 2026: 3');
    expect(el.querySelectorAll('details tbody tr').length).toBe(2);
    expect(el.querySelector('svg')?.getAttribute('aria-label')).toContain('3 in all');
  });
});

describe('Sakuna v2 §3 Incident reports summary', () => {
  const render = (data: IncidentAnalytics) => {
    const f = TestBed.createComponent(IncidentSummary);
    f.componentRef.setInput('data', data);
    f.detectChanges();
    return words(f.nativeElement) as string;
  };
  it('adds both stores where both are readable, with stored status words and server timings', () => {
    const t = render(INCIDENTS);
    expect(t).toContain('12 Aug 2026 to 9 Nov 2026');
    expect(t).toContain('Received 2');
    expect(t).toContain('New (older app) 1');
    expect(t).toContain('Flooding 3');
    expect(t).toContain('Tawad 4');
    expect(t).toContain('Validation (app and staff) 42 min 5 h 2');
    expect(t).toContain('First dispatch No report has reached this step yet 0');
    expect(t).toContain('Only the server receipt time is stored');
    expect(t).not.toContain('Open'); // no invented grouping (Q-05)
  });
  it('names a store the person cannot read and counts only the other', () => {
    const t = render({ ...INCIDENTS, command: denied('COMMAND_OFFICE_UNASSIGNED') });
    expect(t).toContain('App and staff reports (Command & response) are not shown: no office is assigned to you');
    expect(t).not.toContain('Received 2');
    expect(t).toContain('Tawad 1');
  });
});

function stubs(api: Partial<SakunaAnalyticsApi>, me: object = { id: 'x', superAdmin: false, tabs: {} }) {
  const current = signal(me),
    scopeFilter = signal('ALL');
  TestBed.configureTestingModule({
    providers: [
      { provide: SakunaAnalyticsApi, useValue: api },
      { provide: AccessService, useValue: { current, scopeFilter, signedIn: signal(me) } },
      { provide: BarangayIds, useValue: { byName: async () => new Map([['Tawad', 'b-tawad']]) } },
    ],
  });
  return { current, scopeFilter };
}

const CENTRES: CentreAnalytics = {
  contract: 'sakuna-analytics-centres-v1',
  range: { from: '2026-08-12', to: '2026-11-09' },
  listing: ok({
    total: 3,
    sample: 3,
    by_reported_status: { Standby: 3 },
    manual_occupancy: { label: 'reported_manual_not_admissions', items: [] },
  }),
  profiles: ok({
    total: 3,
    sample_origin: 0,
    by_reported_status: { Open: 2, Standby: 1 },
    reported_capacity: { label: 'reported_not_approved', people: null, unknown_centres: 3 },
  }),
  roster: ok({
    scope: 'your_evacuation_offices_and_barangays',
    present_people: 5,
    by_centre: [{ centre_id: 'c1', name: 'Sample center A (test only)', present_people: 5, present_families: 2 }],
  }),
  managed: denied('READINESS_CENTRE_UNASSIGNED'),
  flows: ok({
    bucket: 'day',
    basis: 'server_recorded_history',
    points: [{ start: '2026-11-09', arrived_people: 5, checked_out_people: 1, transfer_departed_people: 0, transfer_received_people: 0 }],
  }),
  not_available: [],
};

describe('Sakuna v2 §3 Evacuation centers summary', () => {
  it('shows each figure from the block that may show it, explains the missing readiness, and sends the barangay id', async () => {
    const centres = vi.fn().mockResolvedValue(CENTRES);
    const { scopeFilter } = stubs({ centres });
    const f = TestBed.createComponent(CentreSummary);
    f.detectChanges();
    await until(
      () => !!f.componentInstance.data(),
      () => f.detectChanges(),
    );
    const t = words(f.nativeElement);
    expect(t).toContain('3 Center profiles');
    expect(t).toContain('2 Reported status Open');
    expect(t).toContain('5 People recorded present');
    expect(t).toContain('— Capacity left, approved centers: no readiness center assigned');
    expect(t).toContain('Readiness and capacity are not shown: no center is assigned to you for readiness');
    expect(t).toContain('Sample center A (test only) · 2 families');
    expect(t).toContain('1 people checked out or transferred out');
    // The older centre list is a different dataset; it is not shown here (Q-16).
    expect(t).not.toContain('Standby 3');
    scopeFilter.set('Tawad');
    f.detectChanges();
    await until(
      () => centres.mock.calls.length === 2,
      () => f.detectChanges(),
    );
    expect(centres.mock.calls[1][0]).toMatchObject({ barangay_id: 'b-tawad' });
  });
  it('never fills "People recorded present" from another source: no roster, a dash and the reason (QA R1)', async () => {
    const managed = {
      status: 'partial' as const,
      reasons: ['SOME_CENTRES_UNKNOWN'],
      complete: false,
      checked_at: T0,
      data: {
        assigned_centres: 1,
        evaluated_centres: 0,
        reported_open_centres: 0,
        current_approved_centres: 0,
        unknown_centres: 1,
        present_people: 0,
        present_families: 0,
        reserved_people: 0,
        approved_capacity_people: null,
        capacity_residual_people: null,
        by_centre: [],
        excluded: [{ centre_id: 'c1', label: 'Sample center A (test only)', reasons: ['READINESS_MEMBER_SCOPE'] }],
      },
    };
    stubs({ centres: vi.fn().mockResolvedValue({ ...CENTRES, roster: denied('EVAC_OFFICE_UNASSIGNED'), managed }) });
    const f = TestBed.createComponent(CentreSummary);
    f.detectChanges();
    await until(
      () => !!f.componentInstance.data(),
      () => f.detectChanges(),
    );
    const t = words(f.nativeElement);
    expect(t).toContain('— People recorded present: no evacuation office assigned');
    expect(t).not.toContain('0 People recorded present');
    expect(t).toContain(
      'Capacity counts leave out 1 assigned center: Sample center A (test only) (some people recorded there are outside your access).',
    );
    expect(t).not.toContain('until their readiness is approved');
  });

  it('shows approved capacity in use as a meter (two parts are not a pie) only when every assigned center was read, and splits profiles by status in a donut', async () => {
    const managed = (status: 'available' | 'partial') => ({
      status,
      reasons: status === 'partial' ? ['SOME_CENTRES_UNKNOWN'] : [],
      complete: status === 'available',
      checked_at: T0,
      data: {
        assigned_centres: 2,
        evaluated_centres: 2,
        reported_open_centres: 2,
        current_approved_centres: 2,
        unknown_centres: 0,
        present_people: 30,
        present_families: 9,
        reserved_people: 5,
        approved_capacity_people: 80,
        capacity_residual_people: 45,
        by_centre: [],
        excluded:
          status === 'partial' ? [{ centre_id: 'c3', label: 'Sample center C (test only)', reasons: ['READINESS_NOT_APPROVED'] }] : [],
      },
    });
    const profiles = ok({
      total: 6,
      sample_origin: 0,
      by_reported_status: { Open: 3, Standby: 2, Full: 1 },
      reported_capacity: { label: 'reported_not_approved', people: null, unknown_centres: 0 },
    });
    stubs({ centres: vi.fn().mockResolvedValue({ ...CENTRES, profiles, managed: managed('available') }) });
    let f = TestBed.createComponent(CentreSummary);
    f.detectChanges();
    await until(
      () => !!f.componentInstance.data(),
      () => f.detectChanges(),
    );
    expect(words(f.nativeElement.querySelector('.meter')!)).toContain(
      '35 of 80 places in use (30 present, 5 reserved) · 45 left, 2 approved centers',
    );
    expect(Array.from(f.nativeElement.querySelectorAll('app-donut .legend li')).map((li) => words(li as Node))).toEqual([
      'Standby 2 33%',
      'Open 3 50%',
      'Full 1 17%',
    ]);
    TestBed.resetTestingModule();
    stubs({ centres: vi.fn().mockResolvedValue({ ...CENTRES, profiles, managed: managed('partial') }) });
    f = TestBed.createComponent(CentreSummary);
    f.detectChanges();
    await until(
      () => !!f.componentInstance.data(),
      () => f.detectChanges(),
    );
    expect(f.nativeElement.querySelector('.meter')).toBeNull();
  });

  it('as a bar (Profiles B): the figures in one row, the breakdown and the exports folded into two menus', async () => {
    stubs({ centres: vi.fn().mockResolvedValue(CENTRES) });
    const f = TestBed.createComponent(CentreSummary);
    f.componentRef.setInput('layout', 'bar');
    f.detectChanges();
    await until(
      () => !!f.componentInstance.data(),
      () => f.detectChanges(),
    );
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('section.card')).toBeNull();
    const nums = () => Array.from(el.querySelectorAll('.num')).map((n) => words(n));
    expect(nums()).toEqual(['3 Center profiles', '2 Reported open', '5 People present', '— Places left no readiness center assigned']);
    // One bar: the figures and the controls share it.
    expect(el.querySelector('.sbar .tools input[type="date"]')).not.toBeNull();
    const menus = Array.from(el.querySelectorAll('details.menu')) as HTMLDetailsElement[];
    expect(menus.map((m) => words(m.querySelector('summary')!))).toEqual(['Breakdown ▾', 'Export ▾']);
    expect(menus.every((m) => !m.open)).toBe(true);
    expect(menus[0].querySelector('app-bar-list')).not.toBeNull();
    expect(words(menus[0])).toContain('1 people checked out or transferred out');
    expect(words(menus[1])).toContain('This summary');
    menus[0].querySelector('summary')!.click();
    expect(menus[0].open).toBe(true);
    expect(el.querySelector('input[aria-label="Arrivals from"]')).not.toBeNull();
    expect(el.querySelector('input[aria-label="Arrivals to"]')).not.toBeNull();
  });

  it('as a bar: the centers left out of Places left sit behind a short line, grouped by the reason they share', async () => {
    const managed = (excluded: { centre_id: string; label: string; reasons: string[] }[]) => ({
      status: excluded.length ? ('partial' as const) : ('available' as const),
      reasons: [],
      complete: !excluded.length,
      checked_at: T0,
      data: {
        assigned_centres: 4,
        evaluated_centres: 4,
        reported_open_centres: 1,
        current_approved_centres: 1,
        unknown_centres: 0,
        present_people: 5,
        present_families: 2,
        reserved_people: 0,
        approved_capacity_people: 50,
        capacity_residual_people: 45,
        by_centre: [],
        excluded,
      },
    });
    const draw = async (m: ReturnType<typeof managed>) => {
      TestBed.resetTestingModule();
      stubs({ centres: vi.fn().mockResolvedValue({ ...CENTRES, managed: m }) });
      const f = TestBed.createComponent(CentreSummary);
      f.componentRef.setInput('layout', 'bar');
      f.detectChanges();
      await until(
        () => !!f.componentInstance.data(),
        () => f.detectChanges(),
      );
      return f.nativeElement as HTMLElement;
    };
    let el = await draw(
      managed([
        { centre_id: 'c2', label: 'Sample B', reasons: ['READINESS_NOT_APPROVED'] },
        { centre_id: 'c3', label: 'Sample C', reasons: ['READINESS_MEMBER_SCOPE'] },
        { centre_id: 'c4', label: 'Sample D', reasons: ['READINESS_NOT_APPROVED'] },
      ]),
    );
    const line = el.querySelector('details.why') as HTMLDetailsElement;
    expect(words(line.querySelector('summary')!)).toBe('3 centers not counted ▾');
    expect(line.open).toBe(false);
    expect(Array.from(line.querySelectorAll('li')).map((li) => [words(li.children[0]), words(li.children[1])])).toEqual([
      ['Sample B, Sample D', 'readiness not approved'],
      ['Sample C', 'some people recorded there are outside your access'],
    ]);
    el = await draw(managed([]));
    expect(el.querySelector('details.why')).toBeNull();
    expect(words(el.querySelector('.num:last-child')!)).toBe('45 Places left in approved centers');
  });

  it('a refused read shows a message, not figures', async () => {
    const { ApiError } = await import('../../core/api-client');
    stubs({ centres: vi.fn().mockRejectedValue(new ApiError(403, 'NO_ACCESS', 'no')) });
    const f = TestBed.createComponent(CentreSummary);
    f.detectChanges();
    await until(
      () => !!f.componentInstance.error(),
      () => f.detectChanges(),
    );
    expect(f.nativeElement.textContent).toContain('Your access does not include these figures.');
    expect(f.nativeElement.querySelector('.fig')).toBeNull();
  });
});

describe('Sakuna v2 §3 Advisories summary', () => {
  it('counts the readable store, names the one without an advisory office, and shows no scheduled or delivery figure', async () => {
    const data: AdvisoryAnalytics = {
      contract: 'sakuna-analytics-advisories-v1',
      range: { from: '2026-08-12', to: '2026-11-09' },
      managed: denied('ALERT_OFFICE_UNASSIGNED'),
      legacy: ok({
        created_in_range: 0,
        by_status: {},
        by_level: { info: 0, warning: 0, danger: 0 },
        in_effect_now: 0,
        notices_addressed: 0,
        published_trend: { bucket: 'day', points: [] },
      }),
      not_available: [{ metric: 'scheduled' }, { metric: 'category' }, { metric: 'delivery' }],
    };
    stubs({ advisories: vi.fn().mockResolvedValue(data) });
    const f = TestBed.createComponent(AdvisorySummary);
    f.detectChanges();
    await until(
      () => !!f.componentInstance.data(),
      () => f.detectChanges(),
    );
    const t = words(f.nativeElement);
    expect(t).toContain('— Created in range: not in your access');
    expect(t).toContain('Advisories are not shown: no advisory office is assigned to you');
    expect(t).not.toContain('scheduled publication');
  });

  it('QA-04 M3: counts the advisories the lists show, and only names the older-way ones in effect', async () => {
    const data: AdvisoryAnalytics = {
      contract: 'sakuna-analytics-advisories-v1',
      range: { from: '2026-08-12', to: '2026-11-09' },
      managed: ok({
        created_in_range: 2,
        by_state: { Published: 1, Draft: 1 },
        by_level: { info: 0, warning: 1, danger: 0 },
        by_audience: { municipality_public: 1 },
        in_effect_now: 1,
        expired_published: 0,
        published_trend: { bucket: 'day', points: [] },
      }),
      legacy: ok({
        created_in_range: 1,
        by_status: { Published: 1 },
        by_level: { info: 1, warning: 0, danger: 0 },
        in_effect_now: 1,
        notices_addressed: 2,
        published_trend: { bucket: 'day', points: [] },
      }),
      not_available: [],
    };
    stubs({ advisories: vi.fn().mockResolvedValue(data) });
    const f = TestBed.createComponent(AdvisorySummary);
    f.detectChanges();
    await until(
      () => !!f.componentInstance.data(),
      () => f.detectChanges(),
    );
    const t = words(f.nativeElement);
    expect(t).toContain('2 Created in range');
    expect(t).toContain('1 Published');
    expect(t).toContain('1 In effect now');
    expect(t).toContain('1 advisory sent the older way is in effect and not listed here.');
    expect(t).not.toContain('(older)');
  });
});

describe('Sakuna v2 §3 Advisories by level: colors that do not suggest the wrong severity', () => {
  it('gives Info the blue, Warning the gold and Danger the darkest neutral, whatever their counts', async () => {
    const data: AdvisoryAnalytics = {
      contract: 'sakuna-analytics-advisories-v1',
      range: { from: '2026-08-13', to: '2026-11-10' },
      managed: ok({
        created_in_range: 5,
        by_state: { Published: 5 },
        by_level: { info: 1, warning: 1, danger: 3 },
        by_audience: { municipality_public: 5 },
        in_effect_now: 2,
        expired_published: 0,
        published_trend: { bucket: 'day', points: [] },
      }),
      legacy: ok({
        created_in_range: 3,
        by_status: { Draft: 3 },
        by_level: { info: 1, warning: 0, danger: 2 },
        in_effect_now: 0,
        notices_addressed: 0,
        published_trend: { bucket: 'day', points: [] },
      }),
      not_available: [],
    };
    stubs({ advisories: vi.fn().mockResolvedValue(data) });
    const f = TestBed.createComponent(AdvisorySummary);
    f.detectChanges();
    await until(
      () => !!f.componentInstance.data(),
      () => f.detectChanges(),
    );
    const el = f.nativeElement as HTMLElement;
    const strokes = Array.from(el.querySelectorAll('app-donut svg circle')).map((c) => [
      c.querySelector('title')!.textContent!.split(':')[0],
      c.getAttribute('stroke'),
    ]);
    expect(strokes).toEqual([
      ['Info', 'var(--processing)'],
      ['Warning', 'var(--gold-600)'],
      ['Danger', 'var(--slate)'],
    ]);
  });
});
