import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { ApiClient } from '../../core/api-client';
import { ServiceAnalyticsApi } from '../../core/service-analytics-api';
import { until } from '../../../testing/until';
import { DashboardSnapshot, LiveDashboard } from '../live/dashboard';
import { DashboardExtras, UrgentBanner, UrgentCandidate, urgentView } from './urgent-banner';

/** DB-41 and DB-42 (OVERVIEW-SPEC §7.6, Q-47 decided, Q-54): the urgent-task banner and the Merged dashboard. */
const NOW = Date.parse('2026-11-10T06:00:00.000Z');
const person = (tabs: Person['tabs'], superAdmin = false): Person => ({
  id: 'p',
  name: 'Synthetic staff',
  role: 'x',
  superAdmin,
  scope: 'lgu',
  tabs,
});
const desk = person({
  sakuna: { subs: ['incident-reports', 'command-and-response'], items: {} },
  dokyu: { subs: ['request-queue', 'release-and-pickup'], items: {} },
});
const item = (over: Partial<UrgentCandidate>): UrgentCandidate => ({
  kind: 'dokyu',
  id: 'r1',
  ref: 'DOK-2026-0001',
  title: 'Barangay Clearance',
  barangay: 'Tawad',
  status: 'Approved',
  since: '2026-11-08T06:00:00.000Z',
  days_waiting: 2,
  link: '/dokyu/request-queue?open=DOK-2026-0001',
  rank: 1,
  category: 'oldest_open',
  why: 'x',
  ...over,
});
const sos = item({
  kind: 'command_incident',
  id: 'c1',
  ref: 'IR-2026-0001',
  title: 'SOS: Sample report (test only)',
  status: 'received',
  since: '2026-11-10T05:18:00.000Z',
  category: 'safety',
  link: '/sakuna/command-and-response/incident/c1',
});
const sources = { safety: 'available', overdue: 'available', pickup: 'available', oldest_open: 'available' } as const;
const measured = { dokyu: { mark_to_release: 3, oldest_mark_to_release: null, overdue: { count: 2, reason: null, oldest: null } } };
const notMeasured = {
  dokyu: { mark_to_release: 3, oldest_mark_to_release: null, overdue: { count: null, reason: 'NO_PUBLISHED_TIME', oldest: null } },
};
const x = (
  candidates: UrgentCandidate[],
  over: Partial<DashboardExtras> = {},
  state: 'has_tasks' | 'all_clear' | 'partial' | 'no_sources' = candidates.length ? 'has_tasks' : 'all_clear',
): DashboardExtras => ({
  incidents: { unvalidated: 4, oldest_unvalidated: null, newest_unvalidated: null },
  requests: measured,
  urgent: { rule: 'r', state, sources: { ...sources }, candidates },
  ...over,
});

describe('DB-41 urgent-task ranking and words (Q-47)', () => {
  it('safety first: headline, oldest detail, main and second action, up next', () => {
    const v = urgentView(
      x([sos, item({ category: 'pickup', id: 'r2', ref: 'DOK-2026-0002' }), item({ id: 'r3', ref: 'DOK-2026-0003' })]),
      desk,
      { now: NOW },
    );
    expect(v.state).toBe('task');
    expect(v.tag).toBe('Safety');
    expect(v.headline).toBe('4 incident reports are waiting for validation');
    expect(v.detail).toBe('Oldest: IR-2026-0001 · SOS: Sample report (test only) · Tawad · 42 min ago');
    // CMD-2 (25 Dec 2026): the queue opens on the reports the banner counts.
    expect(v.main).toEqual({
      label: 'Open the incident queue',
      commands: ['/sakuna/command-and-response/queue'],
      query: { phase: 'received' },
    });
    expect(v.second?.commands).toEqual(['/sakuna/command-and-response/incident', 'c1']);
    // UX-12: each Up next item links to its record.
    expect(v.next).toEqual([
      {
        text: 'Ready for pickup: Barangay Clearance · DOK-2026-0002 · Tawad',
        link: { label: 'DOK-2026-0002', commands: ['/requests', 'dokyu', 'r2'], query: undefined },
      },
      {
        text: 'Oldest open: Barangay Clearance · DOK-2026-0003 · Tawad',
        link: { label: 'DOK-2026-0003', commands: ['/requests', 'dokyu', 'r3'], query: undefined },
      },
    ]);
  });
  it('overdue, pickup and oldest each have their headline, detail and action (FE-16: no "Why first" line)', () => {
    expect(urgentView(x([item({ category: 'overdue' })]), desk).headline).toBe('2 requests are past their published processing time');
    // QA2-09: singular "its".
    expect(
      urgentView(
        x([item({ category: 'overdue' })], {
          requests: { dokyu: { ...measured.dokyu, overdue: { count: 1, reason: null, oldest: null } } },
        }),
        desk,
      ).headline,
    ).toBe('1 request is past its published processing time');
    const p = urgentView(x([item({ category: 'pickup' })]), desk);
    expect([p.headline, p.detail, p.main?.label]).toEqual([
      '3 documents are ready for pickup',
      'Longest waiting 2 days',
      'Open Release & pickup',
    ]);
    // QA2-09 (v0.7): the overdue detail is in working days with the published time.
    expect(urgentView(x([item({ category: 'overdue', working_days_waiting: 6, target_working_days: 3 })]), desk).detail).toBe(
      'Oldest: DOK-2026-0001 · Barangay Clearance · 6 working days (published: 3 working days)',
    );
    // The safety detail names the report type (incident_type).
    expect(urgentView(x([{ ...sos, title: 'Sample report (test only)', incident_type: 'sos' }]), desk, { now: NOW }).detail).toBe(
      'Oldest: IR-2026-0001 · SOS · Tawad · 42 min ago',
    );
    const o = urgentView(x([item({})], { requests: notMeasured }), desk);
    // QA2-10: it is the oldest open request of the queue pages, which the work queue's own order may not put first.
    expect([o.headline, o.detail, o.main?.label]).toEqual([
      'The oldest open request',
      'Barangay Clearance · DOK-2026-0001 · waiting 2 days',
      'Open record',
    ]);
  });
  it('a Dokyu-only person ranks only what their own sources return: no incident task appears', () => {
    const clerk = person({ dokyu: { subs: ['request-queue'], items: {} } });
    const v = urgentView(
      x([item({})], {
        incidents: null,
        urgent: { rule: 'r', state: 'has_tasks', sources: { ...sources, safety: 'denied' }, candidates: [item({})] },
      }),
      clerk,
    );
    expect(v.tag).toBe('Oldest open');
    expect(JSON.stringify(v)).not.toMatch(/incident/i);
  });
  it('all clear says "Hamos sa Milagros!" and offers Post Balita only with the grant', () => {
    const v = urgentView(x([]), desk);
    expect(v.state).toBe('all_clear');
    expect(v.clear).toEqual({ body: 'No unvalidated safety reports, overdue work or pickups in your sections.', balita: false });
    expect(urgentView(x([], { requests: notMeasured }), person({}, true)).clear).toEqual({
      body: "No unvalidated safety reports or pickups in your sections; overdue work isn't measured until published processing times are entered.",
      balita: true,
    });
  });
  it('QA2-08: the all-clear names only the sources the person has (the desk sees safety only)', () => {
    const deskOnly = x([], { requests: {} });
    deskOnly.urgent!.sources = { safety: 'available', overdue: 'denied', pickup: 'denied', oldest_open: 'denied' };
    expect(urgentView(deskOnly, desk).clear?.body).toBe('No unvalidated safety reports in your sections.');
  });
  it('partial is never all clear; no sources leaves the banner out; loading and error have their own words', () => {
    const partial = x([], {}, 'partial');
    partial.urgent!.sources['overdue'] = 'unavailable';
    expect(urgentView(partial, desk)).toEqual({
      state: 'partial',
      note: 'Some sections could not be read, so this may not be the most urgent task.',
    });
    const allClearButUnreadable = x([]);
    allClearButUnreadable.urgent!.sources['pickup'] = 'unavailable';
    expect(urgentView(allClearButUnreadable, desk).state).toBe('partial');
    const withTask = x([sos]);
    withTask.urgent!.sources['pickup'] = 'unavailable';
    expect(urgentView(withTask, desk).note).toBe('Some sections could not be read, so this may not be the most urgent task.');
    expect(urgentView(x([], {}, 'no_sources'), desk).state).toBe('hidden');
    expect(urgentView(null, desk, { loading: true }).state).toBe('loading');
    expect(urgentView(null, desk, { error: true }).state).toBe('error');
  });
});

describe('DB-41 banner component', () => {
  function mount(me: Person) {
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: AccessService, useValue: { current: signal(me) } }] });
    const f = TestBed.createComponent(UrgentBanner);
    f.detectChanges();
    return f;
  }
  it('marks the greeting as Masbateño and shows loading in a status region', () => {
    const f = mount(person({}, true));
    f.componentRef.setInput('loading', true);
    f.detectChanges();
    expect(f.nativeElement.querySelector('[role="status"]')?.textContent).toBe('Working out the most urgent task…');
    f.componentRef.setInput('loading', false);
    f.componentRef.setInput('data', x([]));
    f.detectChanges();
    const h = f.nativeElement.querySelector('[lang="msb"]');
    expect(h?.textContent).toBe('Hamos sa Milagros!');
    expect(f.nativeElement.textContent).toContain('Nothing urgent is waiting');
    expect(f.nativeElement.querySelector('a[href="/balita/balita-posts"]')?.textContent).toBe('Post Balita');
    expect(f.nativeElement.textContent).not.toMatch(/handled/i);
  });
  it('announces only when the top task changes, never on a re-read of the same task', () => {
    const f = mount(desk);
    f.componentRef.setInput('data', x([sos]));
    f.detectChanges();
    expect(f.componentInstance.announced()).toBe(''); // opening the page is not a change
    f.componentRef.setInput('data', x([{ ...sos }]));
    f.detectChanges();
    expect(f.componentInstance.announced()).toBe('');
    f.componentRef.setInput('data', x([item({ category: 'pickup' })]));
    f.detectChanges();
    expect(f.componentInstance.announced()).toBe('Most urgent now: 3 documents are ready for pickup.');
    expect(f.nativeElement.querySelector('[aria-live="polite"]')?.textContent).toBe('Most urgent now: 3 documents are ready for pickup.');
  });
});

describe('DB-42 the Merged dashboard', () => {
  const me: Person = person({
    dashboard: { subs: ['overview', 'my-work-queue'], items: { Overview: ['View'] } },
    residents: { subs: ['resident-registry', 'verification-queue'], items: {} },
    dokyu: { subs: ['request-queue', 'release-and-pickup'], items: {} },
    balita: { subs: ['balita-posts'], items: { 'Balita posts': ['View'] } },
  });
  const snap: DashboardSnapshot = {
    generated_at: '2026-11-10T06:00:00.000Z',
    figures: 'live',
    note: 'n',
    scope: null,
    cards: [
      { tab: 'residents', key: 'registered', label: 'Registered residents', value: 10359, oldest_waiting_days: null },
      { tab: 'residents', key: 'pending_verification', label: 'Waiting for verification', value: 256, oldest_waiting_days: 2 },
      { tab: 'dokyu', key: 'open', label: 'Open requests', value: 31, oldest_waiting_days: 6.2 },
      { tab: 'dokyu', key: 'mark_to_release', label: 'Ready for pickup', value: 5, oldest_waiting_days: 1.5 },
    ],
    ...x([item({ category: 'pickup' })], { requests: { dokyu: { ...measured.dokyu, mark_to_release: 5 } } }),
  };
  const queue = {
    total: 34,
    counts: {},
    items: [
      {
        kind: 'dokyu',
        id: 'r9',
        ref: 'DOK-2026-0009',
        title: 'Residency',
        who: null,
        barangay: 'Tawad',
        status: 'Submitted',
        since: '2026-11-10T05:00:00.000Z',
        action: 'Review',
        link: '',
      },
    ],
  };
  const filed = (n: number) => ({
    contract: 'service-analytics-v1',
    kind: 'dokyu',
    generated_at: snap.generated_at,
    range: { from: '2026-11-04', to: '2026-11-10' },
    not_available: [],
    queue: {
      status: 'available',
      reasons: [],
      complete: true,
      checked_at: snap.generated_at,
      data: {
        by_status: { Submitted: 4, 'Mark to Release': 5, Released: 9 },
        released_in_range: 7,
        filed_trend: { bucket: 'day', points: [{ start: '2026-11-10', count: n }] },
      },
    },
    pickup: { status: 'available', reasons: [], complete: true, checked_at: snap.generated_at, data: { waiting: 5, oldest: [] } },
  });
  async function render() {
    const get = vi.fn((path: string) => Promise.resolve(path === '/staff/dashboard' ? snap : path === '/staff/work-queue' ? queue : null));
    TestBed.configureTestingModule({
      imports: [LiveDashboard],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current: signal(me), signedIn: signal(me), scopeFilter: signal('ALL') } },
        { provide: ApiClient, useValue: { get } },
        { provide: ServiceAnalyticsApi, useValue: { get: vi.fn().mockResolvedValue(filed(3)) } },
      ],
    });
    const f = TestBed.createComponent(LiveDashboard);
    f.detectChanges();
    await until(
      () => !f.nativeElement.querySelector('[aria-busy="true"]') && !!f.componentInstance.snapshot(),
      () => f.detectChanges(),
    );
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement, text: (f.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ') };
  }
  it('shows the banner, the key figures with "Registered residents" (no census share) and the oldest waits', async () => {
    const { el, text } = await render();
    expect(el.querySelector('app-urgent-banner')?.textContent).toContain('5 documents are ready for pickup');
    // UX-10: no second green banner; the urgent task is the first banner and the head is a plain row.
    expect(el.querySelector('.banner')).toBeNull();
    expect(el.querySelector('.plainhead h1')?.textContent).toBe('Dashboard');
    expect(text).not.toContain('connected backend');
    // UX-11: the old totals are folded at the bottom.
    expect(el.querySelector('details.all > summary')?.textContent).toBe('All current totals');
    expect(el.querySelector('details.all')?.hasAttribute('open')).toBe(false);
    const kpis = Array.from(el.querySelectorAll('.kpi')).map((k) => k.textContent!.replace(/\s+/g, ' ').trim());
    expect(kpis[0]).toContain('Registered residents');
    expect(kpis[0]).toContain('10,359');
    expect(kpis[1]).toContain('Oldest waiting 2 days');
    expect(kpis[2]).toContain('Dokyu · Oldest sent 6 days ago');
    expect(kpis[3]).toContain('Ready for pickup');
    expect(kpis[3]).toContain('Dokyu 5');
    expect(text).not.toMatch(/18%|57,538|census/);
    expect(text).not.toContain('Each card counts its own category');
  });
  it('lists Needs action above the charts, offers only granted quick actions, and keeps the full totals', async () => {
    const { el, text } = await render();
    const blocks = Array.from(el.querySelectorAll('.blocks h2')).map((h) => h.textContent!.trim());
    // Kim's Merged board order: the request charts and open work first, then Needs action beside the pipeline.
    expect(blocks.indexOf('Requests this week')).toBeLessThan(blocks.indexOf('Needs action'));
    expect(blocks.indexOf('Needs action')).toBeLessThan(blocks.indexOf('Request pipeline'));
    expect(blocks).toContain('Requests this week');
    // GF-04 (M-3): "Request pipeline" with the kinds at the right, and "Released this week" as the last bar.
    expect(blocks).toContain('Request pipeline');
    expect(text).toMatch(/Request pipeline\s*Dokyu/);
    expect(text).toContain('34 for me');
    expect(text).toMatch(/Released this week\s*7/);
    expect(el.querySelector('nav.quick')).toBeNull(); // Balita View only: no Post Balita
    expect(el.querySelectorAll('dd').length).toBe(4); // every card is still listed under Current totals
  });
});
