import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { ServicesApi } from '../../core/services-api';
import { until } from '../../../testing/until';
import { DokyuQueueBoard } from '../board/dokyu-queue-board';

@Component({ template: '<h1>Request detail route reached</h1>' })
class DetailProbe {}

const id = '7006e064-1fc2-497b-adb1-bdf5278b35ec';
const person: Person = {
  id: 'staff',
  name: 'Synthetic',
  role: 'Descriptive',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: { tulong: { subs: ['applications'], items: { 'Food AICS': ['View', 'Process'] } } },
};
const row = (over: Record<string, unknown> = {}) => ({
  id,
  reference_no: 'TUL-2026-0002',
  kind: 'tulong',
  item: 'Food AICS',
  applicant_name: 'Synthetic FoodApplicantR3',
  type_name: 'Food / Relief Assistance',
  barangay: 'Tawad',
  submitted_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
  status: 'Submitted',
  source: 'Mobile App',
  open_flags: 0,
  can_work: true,
  ...over,
});

async function open(rows: unknown[], catalogue: unknown[] = []) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'tulong/applications', component: DokyuQueueBoard, data: { tab: 'tulong' } },
        { path: 'requests/:tab/:id', component: DetailProbe },
      ]),
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL') } },
      {
        provide: ServicesApi,
        useValue: {
          catalogue: vi.fn().mockResolvedValue({ tulong: catalogue, dokyu: [] }),
          requests: vi.fn((q: { limit?: number }) =>
            Promise.resolve(
              q.limit === 1 ? { items: [], total: 4, next_cursor: null } : { items: rows, total: rows.length, next_cursor: null },
            ),
          ),
          request: vi.fn().mockResolvedValue({ payment: { required: false }, requirements: [], steps: [] }),
        },
      },
    ],
  });
  const harness = await RouterTestingHarness.create('/tulong/applications');
  const el = harness.routeNativeElement as HTMLElement;
  await until(
    () => !!el.querySelector('tbody tr') && !!el.querySelector('aside a.btn'),
    () => harness.detectChanges(),
  );
  return { harness, el };
}

describe('UI review FE-18: Tulong › Applications uses the Request queue pattern', () => {
  it('opens the selected application from the preview panel at its exact request route', async () => {
    const { harness, el } = await open([row()]);
    const link = el.querySelector<HTMLAnchorElement>('aside a.btn')!;
    expect(link.textContent!.trim()).toBe('Open request');
    expect(link.getAttribute('href')).toBe('/requests/tulong/' + id);
    link.click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/requests/tulong/' + id);
    expect(harness.routeNativeElement!.textContent).toContain('Request detail route reached');
  });

  it('shows status chips with counts, a Waiting column and the walk-in starter', async () => {
    const { el, harness } = await open(
      [row(), row({ id: 'b', reference_no: 'TUL-2026-0003', submitted_at: new Date(Date.now() - 9 * 86_400_000).toISOString() })],
      [
        {
          key: 'tulong_food',
          kind: 'tulong',
          item: 'Food AICS',
          name: 'Food / Relief Assistance',
          status: 'Published',
          days: '5 working days',
          requirements: [],
        },
      ],
    );
    expect(el.querySelector('h1')!.textContent).toContain('Applications');
    await until(
      () => !!el.querySelector('app-board-tabs .n') && !!el.querySelector('.qrow .start') && !!el.querySelector('td.late'),
      () => harness.detectChanges(),
    );
    const chips = Array.from(el.querySelectorAll('app-board-tabs button')).map((b) => b.textContent!.replace(/\s+/g, ' ').trim());
    expect(chips[0]).toBe('All open4');
    expect(chips).toContain('Ready for pickup4');
    expect(Array.from(el.querySelectorAll('thead th')).map((t) => t.textContent!.trim())).toEqual([
      'Application',
      'Resident · barangay',
      'Waiting',
      'Status',
    ]);
    // Tulong: red only after the programme's published time (5 working days): 2 days is not late, 9 days (5+ working days) is.
    const waiting = Array.from(el.querySelectorAll('tbody tr')).map((r) => r.querySelectorAll('td')[2]);
    expect(waiting.map((td) => td.classList.contains('late'))).toEqual([false, true]);
    expect(el.querySelector('.qrow .start')!.textContent!.trim()).toBe('Start an application');
    expect(Array.from(el.querySelectorAll('button.filter')).map((b) => b.textContent!.trim())).toEqual(['Claimed by me', 'Imported']);
  });
});

describe('UI review FE-18: a service published processing time', () => {
  it('reads the days from the catalog words', async () => {
    const { publishedDays } = await import('../board/dokyu-queue-board');
    expect(publishedDays('5 working days')).toBe(5);
    expect(publishedDays('1 to 3 days · Sample: confirm with the office')).toBe(3);
    expect(publishedDays('Same day')).toBe(1);
    expect(publishedDays('2 weeks')).toBe(14);
    expect(publishedDays('Sample: confirm with the office')).toBeNull();
    expect(publishedDays(undefined)).toBeNull();
  });
});

describe('Waiting reads red (owner, 3 Dec 2026)', () => {
  // Thursday 3 Dec 2026, 10:00 Manila.
  const now = Date.parse('2026-12-03T02:00:00Z');
  const ago = (d: number) => new Date(now - d * 86_400_000).toISOString();
  it('keeps Dokyu at 3 days, whatever the service publishes', async () => {
    const { isLate } = await import('../board/dokyu-queue-board');
    expect(isLate('dokyu', ago(2.9), '5 working days', now)).toBe(false);
    expect(isLate('dokyu', ago(3), '5 working days', now)).toBe(true);
    expect(isLate('dokyu', ago(4), undefined, now)).toBe(true);
  });
  it('reads Tulong against the published time, counting working days Monday to Friday', async () => {
    const { isLate, workingDaysSince } = await import('../board/dokyu-queue-board');
    // Filed Thursday 26 Nov: Fri, Mon, Tue, Wed, Thu = 5 working days by Thursday 3 Dec.
    expect(workingDaysSince('2026-11-26T02:00:00Z', now)).toBe(5);
    // Filed Friday 27 Nov: Mon, Tue, Wed, Thu = 4 working days (the weekend does not count).
    expect(workingDaysSince('2026-11-27T02:00:00Z', now)).toBe(4);
    expect(isLate('tulong', '2026-11-27T02:00:00Z', '3-5 working days', now)).toBe(false);
    expect(isLate('tulong', '2026-11-26T02:00:00Z', '3-5 working days', now)).toBe(true);
    // A time that is not in working days counts every day; no published time falls back to 3 days.
    expect(isLate('tulong', ago(5), '1 to 5 days', now)).toBe(true);
    expect(isLate('tulong', ago(4), '1 to 5 days', now)).toBe(false);
    expect(isLate('tulong', ago(3), undefined, now)).toBe(true);
  });
});
