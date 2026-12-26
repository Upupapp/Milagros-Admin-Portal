import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, it, expect, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { ApiClient, ApiError } from '../../core/api-client';
import { NeedsAction, RequestCharts } from '../overview/dashboard-blocks';
import { LiveWorkQueue, StaffWorkItem, StaffWorkQueue, phaseOf, workDestination } from './work-queue';

const person: Person = {
  id: 'staff-a',
  name: 'Synthetic staff A',
  role: 'Not authority',
  superAdmin: false,
  scope: 'lgu',
  tabs: { dashboard: { subs: ['my-work-queue'], items: {} } },
};
const item: StaffWorkItem = {
  kind: 'dokyu',
  id: 'request-1',
  ref: 'DOK-2026-0001',
  title: 'Synthetic request',
  who: 'Synthetic citizen',
  barangay: 'Tawad',
  status: 'Under Review',
  since: '2026-10-30T00:00:00Z',
  action: 'Approve',
  link: '/dokyu/request-queue?open=DOK-2026-0001',
};
const queue: StaffWorkQueue = { total: 1, counts: { dokyu: 1 }, items: [item] };
function setup(get = vi.fn().mockResolvedValue(queue)) {
  const current = signal(person),
    actor = signal<Person | null>(person);
  TestBed.configureTestingModule({
    imports: [LiveWorkQueue],
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current, signedIn: actor, scopeFilter: signal('ALL') } },
      { provide: ApiClient, useValue: { get } },
    ],
  });
  const fixture = TestBed.createComponent(LiveWorkQueue);
  fixture.detectChanges();
  return { fixture, page: fixture.componentInstance, current, actor, get };
}
async function settled(s: ReturnType<typeof setup>) {
  await Promise.resolve();
  await Promise.resolve();
  s.fixture.detectChanges();
}
describe('API work queue currentness and privacy', () => {
  it('loads canonical read-only work and uses the existing request detail route', async () => {
    const s = setup();
    await settled(s);
    expect(s.get).toHaveBeenCalledWith('/staff/work-queue', expect.objectContaining({ query: { limit: 500 } }));
    expect(s.fixture.nativeElement.textContent).toContain('Synthetic citizen');
    expect(s.fixture.nativeElement.querySelector('a[href="/requests/dokyu/request-1"]')).not.toBeNull();
    expect(s.fixture.nativeElement.textContent).toContain('Next: Approve');
  });
  it('P3-7 (26 Dec 2026): Refresh keeps the records while it reads and when it fails, and says from when they are', async () => {
    const s = setup(),
      el: HTMLElement = s.fixture.nativeElement;
    await settled(s);
    let reject!: (e: unknown) => void;
    s.get.mockImplementationOnce(() => new Promise((_r, j) => (reject = j)));
    const task = s.page.refresh();
    s.fixture.detectChanges();
    expect(el.textContent).toContain('Synthetic citizen');
    expect(el.textContent).not.toContain('Loading current work');
    reject(new ApiError(0, 'NETWORK', 'lost'));
    await task;
    // A quiet re-read that fails as well adds no second message.
    s.get.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await s.page.poll();
    s.fixture.detectChanges();
    expect(el.textContent).toContain('Synthetic citizen');
    expect(el.querySelector('.note.bad')!.textContent).toMatch(/What you see is from .+ [AP]M\.$/);
    expect(el.textContent).not.toMatch(/No saved queue|Could not update automatically/);
    s.get.mockResolvedValueOnce({ total: 1, counts: { dokyu: 1 }, items: [{ ...item, id: 'request-2', who: 'Synthetic newcomer' }] });
    await s.page.refresh();
    s.fixture.detectChanges();
    expect(el.textContent).toContain('Synthetic newcomer');
    expect(el.textContent).not.toContain('Synthetic citizen');
    expect(el.querySelector('.note.bad')).toBeNull();
  });
  it('a first read that fails shows no records and no zero', async () => {
    let reject!: (e: unknown) => void;
    const s = setup(vi.fn().mockImplementation(() => new Promise((_r, j) => (reject = j)))),
      el: HTMLElement = s.fixture.nativeElement;
    s.fixture.detectChanges();
    expect(el.textContent).toContain('Loading current work');
    reject(new ApiError(0, 'NETWORK', 'lost'));
    await settled(s);
    await settled(s);
    expect(s.page.result()).toBeNull();
    expect(s.page.waiting()).toBeNull();
    expect(el.textContent).toContain('No saved queue');
    expect(el.textContent).not.toContain('What you see is from');
  });
  it('refreshes after an action and shows canonical empty rather than a locally removed row', async () => {
    const s = setup();
    await settled(s);
    s.get.mockResolvedValueOnce({ total: 0, counts: {}, items: [] });
    await s.page.refresh();
    s.fixture.detectChanges();
    expect(s.fixture.nativeElement.textContent).toContain('Nothing is waiting');
    expect(s.fixture.nativeElement.textContent).not.toContain('Synthetic citizen');
  });
  it('keeps the four lanes, the search and the filters when nothing is waiting (owner, 18 Dec 2026)', async () => {
    const s = setup();
    await settled(s);
    s.get.mockResolvedValueOnce({ total: 0, counts: {}, items: [] });
    await s.page.refresh();
    s.fixture.detectChanges();
    const el: HTMLElement = s.fixture.nativeElement;
    const lanes = [...el.querySelectorAll('section.lane')];
    expect(lanes.map((l) => l.querySelector('h3')!.textContent!.trim())).toEqual([
      'To check',
      'To approve',
      'In progress',
      'Ready to release',
    ]);
    expect(lanes.map((l) => l.querySelector('.n')!.textContent!.trim())).toEqual(['0', '0', '0', '0']);
    expect(lanes.map((l) => l.querySelector('.nil strong')!.textContent!.trim())).toEqual([
      'Nothing to check',
      'Nothing to approve',
      'Nothing in progress',
      'Nothing to release',
    ]);
    expect(lanes.every((l) => l.querySelector('.nil app-icon') && /New records show here/.test(l.textContent!))).toBe(true);
    expect(el.querySelector('input[aria-label="Search my work"]')).not.toBeNull();
  });
  it('clears private records on permission loss without granting from a role title', async () => {
    const s = setup();
    await settled(s);
    s.current.set({ ...person, role: 'Super Admin', tabs: {} });
    s.fixture.detectChanges();
    expect(s.page.allowed()).toBe(false);
    expect(s.page.result()).toBeNull();
    expect(s.fixture.nativeElement.textContent).not.toContain('Synthetic citizen');
    expect(s.fixture.nativeElement.textContent).toContain('does not include this queue');
  });
  it('rejects a late old-account response after switching identities', async () => {
    let resolve!: (v: StaffWorkQueue) => void;
    const get = vi
      .fn()
      .mockImplementationOnce(() => new Promise((r) => (resolve = r)))
      .mockResolvedValue({ total: 0, counts: {}, items: [] });
    const s = setup(get);
    s.current.set({ ...person, id: 'staff-b' });
    s.actor.set({ ...person, id: 'staff-b' });
    s.fixture.detectChanges();
    resolve(queue);
    await settled(s);
    expect(s.fixture.nativeElement.textContent).not.toContain('Synthetic citizen');
    expect(s.page.result()?.items).toEqual([]);
  });
  it('handles a server denial by clearing the queue, not falling back to samples', async () => {
    const s = setup();
    await settled(s);
    s.get.mockRejectedValueOnce(new ApiError(403, 'NO_ACCESS', 'revoked'));
    await s.page.refresh();
    s.fixture.detectChanges();
    expect(s.page.denied()).toBe(true);
    expect(s.page.result()).toBeNull();
    expect(s.fixture.nativeElement.textContent).not.toContain('Synthetic citizen');
  });
  it('aborts and discards work when the component is destroyed', async () => {
    let resolve!: (v: StaffWorkQueue) => void;
    const s = setup(vi.fn().mockImplementation(() => new Promise((r) => (resolve = r))));
    const signal = s.get.mock.calls[0][1].signal as AbortSignal;
    s.fixture.destroy();
    resolve(queue);
    await Promise.resolve();
    await Promise.resolve();
    expect(signal.aborted).toBe(true);
    expect(s.page.result()).toBeNull();
  });
  it('opens a command incident on its own case page and keeps older incidents on their list', async () => {
    const id = '27dab834-0000-4000-8000-000000000001';
    const command: StaffWorkItem = {
      kind: 'command_incident',
      id,
      ref: 'IR-2026-0004',
      title: 'Synthetic flood report',
      who: 'Synthetic reporter',
      barangay: 'Tawad',
      status: 'received',
      since: '2026-11-08T00:00:00Z',
      action: 'Verify',
      link: '/sakuna/command-and-response/incident/' + id,
    };
    expect(workDestination(command)).toEqual({ commands: ['/sakuna/command-and-response/incident', id], exact: true });
    // A link that is not exactly the in-app case address is never followed; the case id is used instead.
    for (const link of [
      'https://example.test/x',
      '//evil.test/sakuna/command-and-response/incident/' + id,
      '/sakuna/command-and-response/incident/../../access',
      '/sakuna/command-and-response/incident/' + id + '?x=1',
      '',
    ])
      expect(workDestination({ ...command, link })).toEqual({ commands: ['/sakuna/command-and-response/incident', id], exact: true });
    expect(workDestination({ ...command, id: '' })).toBeNull();
    // An older-app report opens its own record page by id (Sakuna v2 §2); the server's link is never followed.
    expect(workDestination({ ...item, kind: 'incident', id: 'inc-1', link: 'https://example.test/x' })).toEqual({
      commands: ['/sakuna/incident-reports', 'inc-1'],
      exact: true,
    });
    expect(workDestination({ ...item, kind: 'incident', id: '../access' })).toEqual({
      commands: ['/sakuna/incident-reports'],
      exact: false,
    });
    const s = setup(vi.fn().mockResolvedValue({ total: 1, counts: { command_incident: 1 }, items: [command] }));
    await settled(s);
    const a = s.fixture.nativeElement.querySelector('a[href="/sakuna/command-and-response/incident/' + id + '"]');
    expect(a?.textContent).toContain('Open record');
    expect(s.fixture.nativeElement.textContent).not.toContain('This record type cannot be opened here yet');
  });
  it('opens barangay updates, advisories and support records on the record itself (dash-04, dash-17, IMP-01)', () => {
    const to = (kind: string) => workDestination({ ...item, kind, id: 'rec-1', link: 'https://example.test' });
    expect(to('barangay_update')).toEqual({ commands: ['/residents/barangay-updates', 'rec-1'], exact: true });
    expect(to('advisory_approval')).toEqual({ commands: ['/sakuna/advisories-and-alerts/review', 'rec-1'], exact: true });
    expect(to('problem_report')).toEqual({ commands: ['/support/problem-reports'], exact: true, query: { open: 'rec-1' } });
    expect(to('privacy_request')).toEqual({ commands: ['/support/privacy-requests'], exact: true, query: { open: 'rec-1' } });
    expect(phaseOf('Reply', 'New')).toBe('check'); // dash-27
    expect(phaseOf('Reply', 'Replied')).not.toBe('check');
  });
  it('shows a request sent back to the resident as waiting for them, and does not count it (dash-16)', async () => {
    const back: StaffWorkItem = { ...item, id: 'request-2', status: 'Waiting Requirements', waiting_for: 'resident' };
    const s = setup(vi.fn().mockResolvedValue({ total: 2, counts: { dokyu: 2 }, items: [item, back] }));
    await settled(s);
    expect(s.page.waiting()).toBe(1);
    expect(s.fixture.nativeElement.textContent).toContain('Waiting for the resident');
    expect(s.fixture.nativeElement.querySelector('[role=status].sr-only')?.textContent).toContain('1 waiting');
  });
  it('leaves it out of Needs action on the dashboard, and out of its count (dash-16)', async () => {
    const back: StaffWorkItem = { ...item, id: 'request-2', who: 'Waiting Resident', waiting_for: 'resident' };
    setup(vi.fn().mockResolvedValue({ total: 2, counts: { dokyu: 2 }, items: [back, item] }));
    const f = TestBed.createComponent(NeedsAction);
    await vi.waitFor(() => expect(f.componentInstance.state()).toBe('ok'));
    expect(f.componentInstance.caption()).toBe('1 for me · oldest first');
    expect(f.componentInstance.rows().map((r) => r.id)).toEqual(['request-1']);
  });
  it('Try again on the dashboard boxes shows that it is reading again, also when that fails too (26 Dec 2026)', async () => {
    const lost = new ApiError(0, 'NETWORK', 'lost');
    const s = setup(vi.fn().mockRejectedValue(lost));
    s.current.set({ ...person, tabs: { ...person.tabs, dokyu: { subs: ['request-queue'], items: {} } } });
    const boxes = [TestBed.createComponent(NeedsAction), TestBed.createComponent(RequestCharts)];
    for (const f of boxes) {
      f.detectChanges();
      await vi.waitFor(() => expect(f.componentInstance.state()).toBe('error'));
      let fail!: (e: unknown) => void;
      s.get.mockImplementationOnce(() => new Promise((_r, j) => (fail = j)));
      const again = f.componentInstance.load(false);
      expect(f.componentInstance.state()).toBe('loading');
      fail(lost);
      await again;
      expect(f.componentInstance.state()).toBe('error');
    }
  });
  it('says that the header barangay does not filter the queue (dash-10)', async () => {
    const s = setup();
    TestBed.inject(AccessService).scopeFilter.set('Tawad');
    await settled(s);
    expect(s.fixture.nativeElement.textContent).toContain(
      'Header barangay selection: Tawad. This selection does not filter the records shown here.',
    );
  });
  it('labels truncated lists and does not treat unknown destinations as connected records', async () => {
    const s = setup(vi.fn().mockResolvedValue({ ...queue, total: 150 }));
    await settled(s);
    expect(s.fixture.nativeElement.textContent).toContain('Showing the oldest 1 of 150 records. The newest are not listed here');
    expect(workDestination({ ...item, kind: 'unknown', link: 'https://example.test' })).toBeNull();
    expect(workDestination({ ...item, kind: 'duplicate', link: 'https://example.test' })).toEqual({
      commands: ['/residents/duplicate-accounts'],
      exact: true,
      query: { open: item.id },
    });
    expect(workDestination({ ...item, kind: 'verification' })?.commands).toEqual(['/residents/verification', 'request-1']);
    expect(workDestination({ ...item, kind: 'incident' })?.exact).toBe(true);
  });
  it('re-reads quietly: rows keep their place, new work is marked, and Mark as seen clears the marks', async () => {
    const s = setup();
    await settled(s);
    const el = s.fixture.nativeElement as HTMLElement;
    const first = el.querySelector('li.card-item');
    const fresh: StaffWorkItem = {
      ...item,
      kind: 'command_incident',
      id: 'case-2',
      ref: 'IR-2026-0009',
      title: 'Synthetic SOS report',
      link: '',
    };
    let resolve!: (v: StaffWorkQueue) => void;
    s.get.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    const task = s.page.poll();
    s.fixture.detectChanges();
    expect(el.textContent).toContain('Synthetic citizen');
    expect(el.textContent).not.toContain('Loading current work');
    resolve({ total: 2, counts: { dokyu: 1, command_incident: 1 }, items: [item, fresh] });
    expect(await task).toBe(true);
    s.fixture.detectChanges();
    expect(el.querySelector('li.card-item')).toBe(first); // the same row element: the place is kept
    expect(el.textContent).toContain('Synthetic SOS report');
    expect(el.textContent).toContain('1 new since you looked');
    expect(el.querySelectorAll('li.card-item')[1].querySelector('.pill')?.textContent).toBe('New');
    expect(el.querySelectorAll('li.card-item')[0].querySelector('.pill')).toBeNull();
    Array.from(el.querySelectorAll('button'))
      .find((b) => b.textContent!.includes('Mark as seen'))!
      .click();
    s.fixture.detectChanges();
    expect(el.querySelector('li.card-item .pill')).toBeNull();
    expect(el.textContent).not.toContain('new since you looked');
  });
  it('lists a new SOS when more than a hundred older records wait: the server sends the oldest first and cuts the end off', async () => {
    const old = Array.from({ length: 130 }, (_, i) => ({ ...item, id: 'request-' + i, ref: 'DOK-2026-' + (1000 + i) }));
    const sos: StaffWorkItem = { ...item, kind: 'command_incident', id: 'case-9', ref: 'IR-2026-0031', title: 'SOS', action: 'Verify' };
    const all = [...old, sos];
    const s = setup(
      vi.fn().mockImplementation(async (_path: string, o: { query: { limit: number } }) => ({
        total: all.length,
        counts: {},
        items: all.slice(0, o.query.limit),
      })),
    );
    await settled(s);
    const text = s.fixture.nativeElement.textContent as string;
    expect(text).toContain('IR-2026-0031');
    expect(text).not.toContain('Showing the oldest');
  });
  it('counts new work past the end of the list from the total', async () => {
    const s = setup(vi.fn().mockResolvedValue({ ...queue, total: 150 }));
    await settled(s);
    s.get.mockResolvedValueOnce({ ...queue, total: 153 });
    await s.page.poll();
    s.fixture.detectChanges();
    expect(s.page.freshCount()).toBe(3);
    expect(s.fixture.nativeElement.textContent).toContain('3 new since you looked');
  });
  it('keeps the list with a note when a quiet re-read fails, and clears it when access is lost', async () => {
    const s = setup();
    await settled(s);
    const el = s.fixture.nativeElement as HTMLElement;
    s.get.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    expect(await s.page.poll()).toBe(false);
    s.fixture.detectChanges();
    expect(el.textContent).toContain('Synthetic citizen');
    expect(el.textContent).toContain('Could not update automatically');
    s.get.mockRejectedValueOnce(new ApiError(401, 'SIGNED_OUT', 'expired'));
    await s.page.poll();
    s.fixture.detectChanges();
    expect(s.page.result()).toBeNull();
    expect(el.textContent).not.toContain('Synthetic citizen');
  });
});

describe('My work queue by phase (Kim, 25 Nov 2026)', () => {
  it('puts each record in the lane of its next action', () => {
    expect(['Verify', 'Approve', 'Process', 'Dispatch', 'Respond', 'Reply', 'Release', 'Sign'].map((a) => phaseOf(a))).toEqual([
      'check',
      'decide',
      'work',
      'work',
      'work',
      'work',
      'release',
      'other',
    ]);
  });

  it('puts a new request (next: Start verification) under To check, and a fee at the counter under In progress (E2E 24 Dec 2026)', () => {
    for (const status of ['Submitted', 'Pending Review', 'Resubmitted']) expect(phaseOf('Process', status), status).toBe('check');
    for (const status of ['Approved', 'Under Verification', '']) expect(phaseOf('Process', status), status).toBe('work');
    expect(phaseOf('Mark paid', 'Pending')).toBe('work');
  });

  it('opens a fee at the counter, or money owed back, on Transactions searched for that payment', () => {
    const pay = { ...item, kind: 'payment', id: 'pay-1', ref: 'PAY-2026-0001' };
    expect(workDestination(pay)).toEqual({ commands: ['/payments/transactions'], exact: true, query: { q: 'PAY-2026-0001' } });
    expect(phaseOf('Refund', 'Paid')).toBe('work');
    expect(workDestination({ ...pay, action: 'Refund' })?.query).toEqual({ q: 'PAY-2026-0001' });
    // Without a number: every pending payment, or every one to refund (PAY-12).
    expect(workDestination({ ...pay, ref: '' })?.query).toEqual({ status: 'pending' });
    expect(workDestination({ ...pay, ref: '', action: 'Refund' })?.query).toEqual({ status: 'refund_due' });
  });

  it('says who an advisory is for, and never "No barangay supplied" on one', async () => {
    const advisory: StaffWorkItem = {
      ...item,
      kind: 'advisory_approval',
      id: 'adv-1',
      ref: '',
      who: null,
      barangay: null,
      status: 'In review',
    };
    const items = [
      { ...advisory, barangay: 'Whole LGU' },
      { ...advisory, id: 'adv-2' },
      { ...item, barangay: null },
    ];
    const s = setup(vi.fn().mockResolvedValue({ total: 3, counts: {}, items }));
    await settled(s);
    const lines = [...(s.fixture.nativeElement as HTMLElement).querySelectorAll('li.card-item > .muted')].map((x) => x.textContent!.trim());
    expect(lines).toEqual(['Whole LGU · In review', 'In review', 'No barangay supplied · Under Review']);
  });
});
