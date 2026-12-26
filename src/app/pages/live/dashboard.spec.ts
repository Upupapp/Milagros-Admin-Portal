import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, it, expect, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { ApiClient, ApiError } from '../../core/api-client';
import { DashboardSnapshot, LiveDashboard, validDashboard } from './dashboard';

const person: Person = {
  id: 'staff-a',
  name: 'Synthetic staff A',
  role: 'Descriptive title',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: {
    dashboard: { subs: ['overview', 'my-work-queue'], items: { Overview: ['View'] } },
    support: { subs: ['problem-reports'], items: { 'Problem reports': ['View'] } },
  },
};
const data: DashboardSnapshot = {
  generated_at: '2026-10-30T01:00:00Z',
  figures: 'live',
  note: 'Assigned records',
  scope: ['Tawad'],
  cards: [
    { tab: 'support', key: 'open_problem_reports', label: 'Open problem reports', value: 2 },
    { tab: 'support', key: 'open_privacy_requests', label: 'Open privacy requests', value: 0 },
  ],
};
function setup(get = vi.fn().mockResolvedValue(data)) {
  const current = signal(person),
    actor = signal<Person | null>(person),
    scopeFilter = signal('ALL'),
    viewingAs = signal(false);
  TestBed.configureTestingModule({
    imports: [LiveDashboard],
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current, signedIn: actor, scopeFilter, viewingAs } },
      { provide: ApiClient, useValue: { get } },
    ],
  });
  const fixture = TestBed.createComponent(LiveDashboard);
  fixture.detectChanges();
  return { fixture, page: fixture.componentInstance, get, current, actor, scopeFilter, viewingAs };
}
async function settled(s: ReturnType<typeof setup>) {
  await Promise.resolve();
  await Promise.resolve();
  s.fixture.detectChanges();
}
describe('server dashboard totals', () => {
  it('renders actual card labels/values and scope with permitted section links', async () => {
    const s = setup();
    await settled(s);
    expect(s.get).toHaveBeenCalledWith('/staff/dashboard', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(s.fixture.nativeElement.querySelectorAll('dd')[0].textContent).toBe('2');
    expect(s.fixture.nativeElement.querySelectorAll('dd')[1].textContent).toBe('0');
    expect(s.fixture.nativeElement.textContent).toContain('Dashboard access scope: Tawad');
    // FE-16 (owner): no access-model or "Figures as of" notes on the page.
    expect(s.fixture.nativeElement.textContent).not.toContain('Each section follows its own assigned access');
    expect(s.fixture.nativeElement.textContent).not.toContain('Figures as of');
    expect(s.fixture.nativeElement.querySelector('a[href="/support/problem-reports"]')).not.toBeNull();
    expect(s.fixture.nativeElement.textContent).not.toContain('18%');
    expect(s.fixture.nativeElement.textContent).not.toContain('Requests this week');
  });
  it('offers Create staff account to exactly those who can finish it on that page (B7, 26 Dec 2026)', async () => {
    const s = setup();
    await settled(s);
    const offered = async (items: Record<string, string[]>) => {
      s.current.set({ ...person, tabs: { ...person.tabs, access: { subs: ['admin-users'], items } } });
      await settled(s);
      const a = (s.fixture.nativeElement as HTMLElement).querySelector('nav.quick a[href="/access/admin-users/create"]');
      return a ? a.textContent!.trim() : null;
    };
    const mayCreate = { 'Admin users': ['View'], Permissions: ['View', 'Grant'] };
    expect(await offered(mayCreate)).toBe('Create staff account');
    // Grant on Admin users alone does nothing on that page, nor on the server.
    expect(await offered({ 'Admin users': ['View', 'Grant'], Permissions: ['View'] })).toBeNull();
    // Seeing the portal as someone, no account is made.
    s.viewingAs.set(true);
    expect(await offered(mayCreate)).toBeNull();
  });
  it('links the command cards to the command queue only for someone who can open Command & response', async () => {
    const sakuna: DashboardSnapshot = {
      ...data,
      cards: [
        { tab: 'sakuna', key: 'new_incidents', label: 'New incident reports', value: 1 },
        { tab: 'sakuna', key: 'command_received', label: 'New command reports', value: 4 },
        { tab: 'sakuna', key: 'command_active', label: 'Active command incidents', value: 7 },
      ],
    };
    const s = setup(vi.fn().mockResolvedValue(sakuna));
    s.current.set({
      ...person,
      tabs: {
        ...person.tabs,
        sakuna: {
          subs: ['incident-reports', 'command-and-response'],
          items: { 'Incident reports': ['View'], 'Command & response': ['View'] },
        },
      },
    });
    s.fixture.detectChanges();
    await settled(s);
    const el = s.fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('a[href="/sakuna/command-and-response/queue"]')).toHaveLength(2);
    expect(el.querySelector('a[href="/sakuna/incident-reports"]')?.textContent).toContain('Open incident reports');
    expect(s.page.cardLink(sakuna.cards[0])).toBeNull();
    // v0.8: the cards count what is active now, and the tile says so.
    expect(s.page.kpis().find((k) => k.label === 'Active incidents')?.sub).toBe('7 open now');
    // Without Command & response the figures stay, with no link to a page the person cannot open.
    s.current.set({ ...person, tabs: { ...person.tabs, sakuna: { subs: ['incident-reports'], items: { 'Incident reports': ['View'] } } } });
    s.fixture.detectChanges();
    await settled(s);
    expect(el.textContent).toContain('Active command incidents');
    expect(el.querySelector('a[href="/sakuna/command-and-response/queue"]')).toBeNull();
    expect(el.querySelector('a[href="/sakuna/incident-reports"]')).not.toBeNull();
  });
  it('leaves out Active incidents when the person cannot see the command incidents, instead of a wrong 0 (dash-15)', async () => {
    const one = (key: string, value: number) => ({ tab: 'sakuna', key, label: key, value });
    const labels = async (cards: ReturnType<typeof one>[]) => {
      TestBed.resetTestingModule();
      const s = setup(vi.fn().mockResolvedValue({ ...data, cards }));
      await settled(s);
      return s.page.kpis().map((k) => k.label);
    };
    expect(await labels([one('open_incidents', 0)])).not.toContain('Active incidents');
    expect(await labels([one('open_incidents', 2)])).toContain('Active incidents');
    expect(await labels([one('command_active', 0), one('open_incidents', 0)])).toContain('Active incidents');
  });
  it.each([
    ['only Dokyu has some', 2, 0, ['/dokyu/release-and-pickup']],
    ['only Tulong has some', 0, 1, ['/tulong/applications?status=Mark%20to%20Release']],
    ['both have some', 2, 1, ['/dokyu/release-and-pickup', '/tulong/applications?status=Mark%20to%20Release']],
    ['none has any', 0, 0, ['/dokyu/release-and-pickup']],
  ])('Ready for pickup opens a list that shows what it counts: %s (O2)', async (_when, dokyu, tulong, hrefs) => {
    const s = setup(
      vi.fn().mockResolvedValue({
        ...data,
        cards: [
          { tab: 'dokyu', key: 'mark_to_release', label: 'Ready for pickup', value: dokyu },
          { tab: 'tulong', key: 'mark_to_release', label: 'Ready for pickup', value: tulong },
        ],
      }),
    );
    s.current.set({ ...person, superAdmin: true, scope: 'lgu' });
    s.fixture.detectChanges();
    await settled(s);
    const card = Array.from<HTMLElement>(s.fixture.nativeElement.querySelectorAll('app-kpi-card')).find((c) =>
      c.textContent!.includes('Ready for pickup'),
    )!;
    expect(card.querySelector('.val')!.textContent!.trim()).toBe(String(dokyu + tulong));
    expect(Array.from(card.querySelectorAll('a')).map((a) => a.getAttribute('href'))).toEqual(hrefs);
    expect(card.textContent).toContain('Dokyu ' + dokyu);
    expect(card.textContent).toContain('Tulong ' + tulong);
  });
  it('Ready for pickup shows a part as plain text when the person cannot open its list (O2)', async () => {
    const s = setup(
      vi.fn().mockResolvedValue({
        ...data,
        cards: [
          { tab: 'dokyu', key: 'mark_to_release', label: 'Ready for pickup', value: 2 },
          { tab: 'tulong', key: 'mark_to_release', label: 'Ready for pickup', value: 1 },
        ],
      }),
    );
    await settled(s);
    const pickup = s.page.kpis().find((k) => k.label === 'Ready for pickup')!;
    expect(pickup.link).toBeNull();
    expect(pickup.parts.map((p) => [p.text, p.link])).toEqual([
      ['Dokyu 2', null],
      ['Tulong 1', null],
    ]);
  });
  it('treats zero-valued cards separately from an empty response and never invents missing cards', async () => {
    const s = setup(vi.fn().mockResolvedValue({ ...data, cards: [] }));
    await settled(s);
    expect(s.fixture.nativeElement.textContent).toContain('No totals are available');
    expect(s.fixture.nativeElement.querySelector('dd')).toBeNull();
  });
  it('clears old figures for loading/failure and retry reads authoritative changed totals', async () => {
    const s = setup();
    await settled(s);
    let reject!: (e: unknown) => void;
    s.get.mockImplementationOnce(() => new Promise((_r, j) => (reject = j)));
    const task = s.page.refresh();
    s.fixture.detectChanges();
    expect(s.page.snapshot()).toBeNull();
    expect(s.fixture.nativeElement.querySelector('dd')).toBeNull();
    reject(new ApiError(0, 'NETWORK', 'lost'));
    await task;
    s.fixture.detectChanges();
    expect(s.fixture.nativeElement.textContent).toContain('No saved or sample totals');
    s.get.mockResolvedValueOnce({ ...data, cards: [{ ...data.cards[0], value: 1 }] });
    await s.page.refresh();
    s.fixture.detectChanges();
    expect(s.fixture.nativeElement.querySelector('dd').textContent).toBe('1');
  });
  it('clears data on authority loss regardless of role title and on server403', async () => {
    const s = setup();
    await settled(s);
    s.get.mockRejectedValueOnce(new ApiError(403, 'NO_ACCESS', 'revoked'));
    await s.page.refresh();
    s.fixture.detectChanges();
    expect(s.page.denied()).toBe(true);
    expect(s.page.snapshot()).toBeNull();
    s.current.set({ ...person, role: 'Super Admin', tabs: {} });
    s.fixture.detectChanges();
    expect(s.page.allowed()).toBe(false);
    expect(s.fixture.nativeElement.querySelector('dd')).toBeNull();
  });
  it('ignores late responses from another account and removes sections the new person cannot open', async () => {
    let resolve!: (v: DashboardSnapshot) => void;
    const s = setup(
      vi
        .fn()
        .mockImplementationOnce(() => new Promise((r) => (resolve = r)))
        .mockResolvedValue({ ...data, scope: ['Bacolod'], cards: [] }),
    );
    s.current.set({ ...person, id: 'staff-b', tabs: { dashboard: person.tabs['dashboard'] } });
    s.actor.set({ ...person, id: 'staff-b' });
    s.fixture.detectChanges();
    resolve(data);
    await settled(s);
    expect(s.page.snapshot()?.cards).toEqual([]);
    expect(s.page.sectionLink('support')).toBeNull();
    expect(s.fixture.nativeElement.textContent).not.toContain('Dashboard access scope: Tawad');
  });
  it('distinguishes the header selection from the server-assigned scope without making unsupported filter requests', async () => {
    const s = setup();
    await settled(s);
    s.scopeFilter.set('Bacolod');
    s.fixture.detectChanges();
    expect(s.fixture.nativeElement.textContent).toContain('This selection does not filter the section totals');
    expect(s.page.scopeLabel()).toBe('Dashboard access scope: Tawad');
    // The dashboard is read once; the Needs action list reads the work queue (DB-42). Nothing asks for a header barangay.
    expect(s.get.mock.calls.filter((c) => c[0] === '/staff/dashboard')).toHaveLength(1);
    expect(s.get.mock.calls.every((c) => !JSON.stringify(c[1] ?? {}).includes('Bacolod'))).toBe(true);
  });
  it('preserves server units and does not sum overlapping cards or navigate to unknown/sample destinations', async () => {
    const s = setup(
      vi.fn().mockResolvedValue({
        ...data,
        scope: null,
        cards: [{ tab: 'payments', key: 'paid_today_centavos', label: 'Collected today (centavos)', value: 12345 }],
      }),
    );
    // UX-11: money in pesos, never centavos.
    await settled(s);
    expect(s.fixture.nativeElement.querySelector('dt').textContent).toBe('Collected today');
    expect(s.fixture.nativeElement.querySelector('dd').textContent).toBe('₱123.45');
    expect(s.fixture.nativeElement.querySelectorAll('dd')).toHaveLength(1);
    expect(s.page.scopeLabel()).toBe('Dashboard access scope: whole LGU');
    expect(s.page.sectionLink('unknown')).toBeNull();
    expect(s.page.sectionLink('payments')).toBeNull();
  });
  it('rejects malformed responses instead of displaying fallback figures', async () => {
    expect(validDashboard({ ...data, generated_at: 'invalid' })).toBe(false);
    expect(validDashboard({ ...data, cards: [{ ...data.cards[0], value: NaN }] })).toBe(false);
    const s = setup(vi.fn().mockResolvedValue({ ...data, figures: 'sample' }));
    await settled(s);
    expect(s.page.snapshot()).toBeNull();
    expect(s.page.error()).not.toBe('');
  });
  it('aborts pending requests on destruction and rejects a late result after sign-out', async () => {
    let resolve!: (v: DashboardSnapshot) => void;
    const s = setup(vi.fn().mockImplementation(() => new Promise((r) => (resolve = r))));
    const pending = s.get.mock.calls[0][1].signal as AbortSignal;
    s.actor.set(null);
    s.fixture.detectChanges();
    resolve(data);
    await settled(s);
    expect(s.page.snapshot()).toBeNull();
    expect(pending.aborted).toBe(true);
    s.fixture.destroy();
  });
  it('re-reads quietly: keeps the totals on screen, marks what went up since the person looked, and Mark as seen clears it', async () => {
    const s = setup();
    await settled(s);
    const el = s.fixture.nativeElement as HTMLElement;
    expect(el.textContent).not.toContain('Updates by itself');
    let resolve!: (v: DashboardSnapshot) => void;
    s.get.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    const task = s.page.poll();
    s.fixture.detectChanges();
    expect(el.querySelectorAll('dd')[0].textContent).toBe('2'); // nothing is blanked while it reads
    expect(el.textContent).not.toContain('Loading current totals');
    resolve({ ...data, cards: [{ ...data.cards[0], value: 5 }, data.cards[1]] });
    expect(await task).toBe(true);
    s.fixture.detectChanges();
    expect(el.querySelectorAll('dd')[0].textContent).toBe('5');
    expect(el.textContent).toContain('+3 since you looked');
    expect(el.textContent).toContain('1 total went up since you looked');
    Array.from(el.querySelectorAll('button'))
      .find((b) => b.textContent!.includes('Mark as seen'))!
      .click();
    s.fixture.detectChanges();
    expect(el.textContent).not.toContain('since you looked');
    // A full refresh is also a look.
    s.get.mockResolvedValueOnce({ ...data, cards: [{ ...data.cards[0], value: 9 }, data.cards[1]] });
    await s.page.poll();
    s.fixture.detectChanges();
    expect(el.textContent).toContain('+4 since you looked');
    await s.page.refresh();
    s.fixture.detectChanges();
    expect(el.textContent).not.toContain('since you looked');
  });
  it('keeps the totals with a note when a quiet re-read fails, backs off, and clears them when access is lost', async () => {
    const s = setup();
    await settled(s);
    const el = s.fixture.nativeElement as HTMLElement;
    s.get.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    expect(await s.page.poll()).toBe(false);
    s.fixture.detectChanges();
    expect(el.querySelectorAll('dd')[0].textContent).toBe('2');
    expect(el.textContent).toContain('Could not update automatically');
    s.get.mockRejectedValueOnce(new ApiError(403, 'NO_ACCESS', 'revoked'));
    expect(await s.page.poll()).toBe(true);
    s.fixture.detectChanges();
    expect(s.page.denied()).toBe(true);
    expect(s.page.snapshot()).toBeNull();
    expect(el.querySelector('dd')).toBeNull();
  });
  it('does not re-read quietly while a full refresh is loading or without access', async () => {
    const s = setup();
    await settled(s);
    s.get.mockImplementationOnce(() => new Promise(() => {}));
    void s.page.refresh();
    const calls = s.get.mock.calls.length;
    expect(await s.page.poll()).toBe(true);
    expect(s.get.mock.calls.length).toBe(calls);
  });
});
