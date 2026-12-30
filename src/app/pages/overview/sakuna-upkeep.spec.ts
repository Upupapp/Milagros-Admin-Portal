import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { AlertsApi } from '../../core/alerts-api';
import { ApiError } from '../../core/api-client';
import { API_CONFIG } from '../../core/api-config';
import { CentreProfilesApi } from '../../core/centre-profiles-api';
import { CentreReadinessApi } from '../../core/centre-readiness-api';
import { CommandApi } from '../../core/command-api';
import { CoordinationApi } from '../../core/coordination-api';
import { Clock } from '../../core/clock';
import { manilaDay } from '../../core/dates';
import { DisastersApi, PinnedDisasters } from '../../core/disasters-api';
import { BarangayIds } from '../../core/incident-register-api';
import { ReliefApi } from '../../core/relief-api';
import { ReliefStockApi } from '../../core/relief-stock-api';
import { RiskProfileApi } from '../../core/risk-profile-api';
import { SakunaOverviewApi } from '../../core/sakuna-analytics-api';
import { until } from '../../../testing/until';
import { SakunaOverview } from './sakuna-overview';
import { SakunaUpkeepList, UpkeepReader, dueWords, upkeepShown } from './sakuna-upkeep';

/**
 * FI-49 (24 Dec 2026): the overview's Upkeep part lists what is due between disasters from every list the person can
 * open, soonest first, each row opening its page; a list the person can't open is not read.
 */
const DAY = 86_400_000;
const day = (n: number) => manilaDay(Date.now() + n * DAY);
const iso = (n: number) => new Date(Date.now() + n * DAY).toISOString();

function apis() {
  const contact = (id: string, name: string, expires: number | null, extra: Record<string, unknown> = {}) => ({
    id,
    verification_current: expires !== null && expires > 0,
    publication_current: true,
    state: {
      data: { name, barangay_ids: id === 'k1' ? ['b-tawad'] : [] },
      verification: expires === null ? null : { expires_at: iso(expires) },
      revoked_at: null,
      ...extra,
    },
  });
  return {
    readiness: {
      centres: vi.fn(async () => ({
        items: [
          { id: 'c1', name: 'Sample Center A', barangay: 'Tawad', profile_revision: 1 },
          { id: 'c2', name: 'Sample Center B', barangay: 'Bacolod', profile_revision: 1 },
        ],
        next_cursor: null,
      })),
      get: vi.fn(async (id: string) =>
        id === 'c1'
          ? { applicability: { available: false, reasons: [] }, declaration: { state: 'submitted' } }
          : { applicability: { available: true, reasons: [] }, declaration: { state: 'approved' } },
      ),
    },
    profiles: { list: vi.fn(async () => ({ items: [], next_cursor: null })) },
    disasters: {
      teams: vi.fn(async () => ({
        disaster: { id: 'd1', name: 'Sample Typhoon', state: 'active' },
        can_assign: true,
        centres: [
          { centre: { id: 'c1', name: 'Sample Center A', barangay: 'Tawad', status: 'Open' }, team: null },
          {
            centre: { id: 'c2', name: 'Sample Center B', barangay: 'Bacolod', status: 'Open' },
            team: { id: 't', version: 1, updated_at: iso(-1), members: [{ role: 'leader', person_id: 'x', name: 'MSWDO Staff 2' }] },
          },
          { centre: { id: 'c3', name: 'Sample Center C', barangay: 'Bara', status: 'Closed' }, team: null },
        ],
        staff: [],
      })),
    },
    pinned: {
      refresh: vi.fn(async () => {}),
      items: signal([{ id: 'd1', name: 'Sample Typhoon', state: 'active' }]),
      ordered: signal([]),
      known: signal(true),
      failed: signal(null),
      open: vi.fn(async () => [{ id: 'd1', name: 'Sample Typhoon', state: 'active' }]),
    },
    command: {
      context: vi.fn(async () => ({ barangays: [{ id: 'b-tawad', name: 'Tawad' }] })),
      resources: vi.fn(async () => ({
        items: [
          { resource: { id: 'r1', name: 'Sample rescue team', barangay_ids: ['b-tawad'], readiness: null } },
          {
            resource: { id: 'r2', name: 'Sample boat', barangay_ids: ['b-tawad'], readiness: { state: 'available', checked_at: iso(-1) } },
          },
        ],
        next_cursor: null,
      })),
    },
    coordination: {
      list: vi.fn(async () => ({
        items: [
          contact('k1', 'Sample barangay responder', 10),
          contact('k2', 'Sample hospital desk', 200),
          contact('k3', 'Sample withdrawn line', -3, { revoked_at: iso(-3) }),
        ],
        next_cursor: null,
      })),
      publicList: vi.fn(async () => ({ items: [], next_cursor: null })),
    },
    alerts: {
      communities: vi.fn(async () => ({
        items: [
          { id: 'm1', name: 'Sample riverside purok', barangay_id: 'b-bacolod', active: true, provenance: { expires_at: iso(5) } },
          { id: 'm2', name: 'Sample archived audience', barangay_id: 'b-tawad', active: false, provenance: { expires_at: iso(2) } },
        ],
        next_cursor: null,
      })),
      list: vi.fn(async () => ({
        items: [{ id: 'a1', content: { title: 'Sample flood advisory', audience: 'municipality_public' }, published_at: iso(-4) }],
        next_cursor: null,
      })),
      tasks: vi.fn(async () => ({
        items: [
          { id: 'f1', state: 'open', due_on: day(-2), action: 'Call the barangay hall' },
          { id: 'f2', state: 'completed', due_on: day(-5), action: '' },
        ],
        next_cursor: null,
      })),
    },
    risk: {
      list: vi.fn(async () => ({
        as_of: iso(0),
        access: { people: true, incidents: true },
        items: [
          { barangay_id: 'b-bacolod', barangay: 'Bacolod', group: 'stale', expires_on: day(-10) },
          { barangay_id: 'b-bara', barangay: 'Bara', group: 'validated', expires_on: day(200) },
        ],
        trend: null,
      })),
    },
    stock: {
      context: vi.fn(async () => ({
        capabilities: { view_inventory: true },
        warehouses: [{ id: 'w1', name: 'Sample warehouse', barangay_id: 'b-tawad' }],
      })),
      inventory: vi.fn(async () => ({
        items: [
          {
            lot_id: 'l1',
            lot_code: 'L1',
            item: { name: 'Sample rice' },
            unit: { unit_code: 'kg' },
            warehouse: { name: 'Sample warehouse', barangay_id: 'b-tawad' },
            expiry_kind: 'known',
            expires_on: day(20),
            balance: { on_hand: '12.000' },
          },
          {
            lot_id: 'l2',
            lot_code: 'L2',
            item: { name: 'Sample canned fish' },
            unit: { unit_code: 'can' },
            warehouse: { name: 'Sample warehouse', barangay_id: 'b-tawad' },
            expiry_kind: 'known',
            expires_on: day(200),
            balance: { on_hand: '40' },
          },
          {
            lot_id: 'l3',
            lot_code: 'L3',
            item: { name: 'Sample noodles' },
            unit: { unit_code: 'pack' },
            warehouse: { name: 'Sample warehouse', barangay_id: 'b-tawad' },
            expiry_kind: 'known',
            expires_on: day(5),
            balance: { on_hand: '0' },
          },
        ],
        next_cursor: null,
      })),
    },
    ids: {
      byName: async () =>
        new Map([
          ['Tawad', 'b-tawad'],
          ['Bacolod', 'b-bacolod'],
        ]),
    },
  };
}
type Apis = ReturnType<typeof apis>;
const ADMIN: Person = { id: 'p', name: 'Synthetic staff', role: 'x', superAdmin: true, scope: 'lgu', tabs: {} };

function providers(a: Apis, person: Person) {
  return [
    provideRouter([]),
    {
      provide: AccessService,
      useValue: {
        current: signal(person),
        signedIn: signal(person),
        viewingAs: signal(null),
        scopeFilter: signal('ALL'),
        mode: 'api',
        tabs: signal([]),
      },
    },
    { provide: BarangayIds, useValue: a.ids },
    { provide: CentreReadinessApi, useValue: a.readiness },
    { provide: CentreProfilesApi, useValue: a.profiles },
    { provide: DisastersApi, useValue: a.disasters },
    { provide: PinnedDisasters, useValue: a.pinned },
    { provide: CommandApi, useValue: a.command },
    { provide: CoordinationApi, useValue: a.coordination },
    { provide: AlertsApi, useValue: a.alerts },
    { provide: RiskProfileApi, useValue: a.risk },
    { provide: ReliefStockApi, useValue: a.stock },
  ];
}

@Component({
  imports: [SakunaUpkeepList],
  template: `<app-sakuna-upkeep [reader]="reader" [barangay]="barangay()" />`,
})
class Host {
  readonly reader = new UpkeepReader();
  readonly barangay = signal('');
}

async function renderList(person: Person = ADMIN, a: Apis = apis()) {
  TestBed.configureTestingModule({ providers: providers(a, person) });
  const f = TestBed.createComponent(Host);
  f.componentInstance.reader.load();
  f.detectChanges();
  await until(
    () => f.componentInstance.reader.kinds().length > 0 && !f.componentInstance.reader.loading().length,
    () => f.detectChanges(),
  );
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const items = () => Array.from(el.querySelectorAll('tbody tr .it')).map((x) => x.textContent?.trim());
  const hrefs = () => Array.from(el.querySelectorAll('tbody td.act a')).map((x) => x.getAttribute('href'));
  return { f, el, a, items, hrefs };
}

describe('FI-49 upkeep list', () => {
  it('words a due date plainly', () => {
    const today = '2026-12-24';
    expect(dueWords('2026-12-20', today)).toEqual({ text: 'Overdue since 20 Dec', tone: 'tone-rose' });
    expect(dueWords('2026-12-24', today)).toEqual({ text: 'Due today', tone: 'tone-gold' });
    expect(dueWords('2026-12-25', today).text).toBe('Tomorrow · 25 Dec');
    expect(dueWords('2027-01-05', today).text).toBe('In 12 days · 5 Jan 2027');
  });

  it('EC-4 (25 Dec 2026): a center stopped by someone’s need hasn’t lost its approval; one with hidden details isn’t listed', async () => {
    const a = apis();
    a.readiness.get = vi.fn(async (id: string) => ({
      applicability: { available: false, reasons: [id === 'c1' ? 'PERSON_NEEDS_UNKNOWN' : 'READINESS_PRIVATE_REQUIRED'] },
      declaration: { state: 'approved' },
    })) as never;
    const { el, items } = await renderList(ADMIN, a);
    expect(el.textContent).toContain('Not ready to take people · check-in is stopped for now');
    expect(el.textContent).not.toContain('approval no longer applies');
    expect(items()).not.toContain('Sample Center B');
  });
  it('lists what is due from every list, soonest first, each row opening its own page', async () => {
    const { items, hrefs, el } = await renderList();
    expect(items()).toEqual([
      'Barangay Bacolod', // preparedness review expired 10 days ago
      'Sample flood advisory', // follow-up overdue 2 days
      'Sample Center A', // not ready now
      'Sample rescue team', // never checked
      'Sample Center A', // no team for the open disaster
      'Sample riverside purok', // audience ends in 5 days
      'Sample barangay responder', // contact check runs out in 10 days
      'Sample rice · batch L1', // expires in 20 days
    ]);
    expect(hrefs()).toEqual([
      '/sakuna/barangay-preparedness/edit/b-bacolod',
      '/sakuna/advisories-and-alerts/coverage/a1?step=Follow-up',
      '/sakuna/centre-readiness/c1',
      '/sakuna/command-and-response/resource-edit/r1',
      '/sakuna/disasters/d1/teams',
      '/sakuna/advisories-and-alerts/audiences',
      '/sakuna/hotlines/verify/k1',
      '/sakuna/relief-and-logistics/inventory/l1',
    ]);
    const text = el.textContent ?? '';
    expect(text).toContain('Not ready to take people · waiting for MDRRMO approval');
    expect(text).toContain('No team for Sample Typhoon');
    expect(text).toContain('Overdue since');
    // Left out: an approved center, a closed one, a team with a leader, a checked boat, a withdrawn contact, an archived
    // audience, a completed follow-up, an empty batch, and anything due after its list's window.
    for (const gone of ['Sample Center B', 'Sample Center C', 'Sample boat', 'Sample withdrawn line', 'Sample hospital desk'])
      expect(text).not.toContain(gone);
    for (const gone of ['Sample archived audience', 'Sample canned fish', 'Sample noodles', 'Barangay Bara'])
      expect(text).not.toContain(gone);
  });

  it('28 Dec 2026: a follow-up still to create after publishing is listed today, with the form of its community', async () => {
    const a = apis();
    const out = (id: string, title: string, ends: number) => ({
      id,
      state: 'Published',
      published_at: iso(-1),
      content: { title, audience: 'communities', expires_at: iso(ends) },
      publication: { followup_needed: [{ community_id: 'm1', residents: 14 }] },
    });
    a.alerts.list = vi.fn(async () => ({
      items: [out('n1', 'Sample surge warning', 1), out('n2', 'Sample past warning', -1)],
      next_cursor: null,
    })) as never;
    a.alerts.tasks = vi.fn(async () => ({ items: [], next_cursor: null })) as never;
    const { el, items, hrefs } = await renderList(ADMIN, a);
    expect(items()).toContain('Sample surge warning');
    expect(items()).not.toContain('Sample past warning');
    expect(el.textContent).toContain('Follow-up to create: 14 residents not reached');
    expect(hrefs()).toContain('/sakuna/advisories-and-alerts/coverage/n1?step=Follow-up&for=m1');
  });

  it('WA1 (25 Dec 2026): a contact changed since its check says so, and that residents don’t see it now', async () => {
    const a = apis();
    const [k1] = (await a.coordination.list()).items;
    const out = (id: string, name: string, content_revision: number, visibility = 'public') =>
      ({
        ...k1,
        id,
        verification_current: false,
        publication_current: false,
        state: { ...k1.state, content_revision, data: { ...k1.state.data, name, visibility }, verification: null },
      }) as unknown as typeof k1;
    a.coordination.list.mockImplementation(async () => ({
      items: [out('k4', 'Sample hospital', 3), out('k5', 'Sample new line', 1), out('k6', 'Sample staff number', 2, 'internal')],
      next_cursor: null,
    }));
    const { f } = await renderList(ADMIN, a);
    const what = (id: string) => f.componentInstance.reader.rows().find((r) => r.key === 'contacts:' + id)?.what;
    expect(what('k4')).toBe('Not checked since it was last changed · residents don’t see it');
    expect(what('k5')).toBe('Never checked · residents don’t see it');
    expect(what('k6')).toBe('Not checked since it was last changed');
  });

  it('keeps one barangay (and the whole-LGU rows) when the overview is filtered', async () => {
    const r = await renderList();
    r.f.componentInstance.barangay.set('Bacolod');
    await until(
      () => r.items().length === 3,
      () => r.f.detectChanges(),
    );
    expect(r.items()).toEqual(['Barangay Bacolod', 'Sample flood advisory', 'Sample riverside purok']);
  });

  it('Show narrows the list, and the choice stays in the address', async () => {
    const r = await renderList();
    const options = Array.from(r.el.querySelectorAll('select option')).map((o) => o.textContent?.trim());
    expect(options.slice(0, 3)).toEqual(['Everything (8)', 'Overdue or due today (5)', 'Due in the next 30 days (3)']);
    expect(options).toContain('Stock expiring (1)');
    const select = r.el.querySelector('select') as HTMLSelectElement;
    select.value = 'stock';
    select.dispatchEvent(new Event('change'));
    await until(
      () => r.items().length === 1,
      () => r.f.detectChanges(),
    );
    expect(r.items()).toEqual(['Sample rice · batch L1']);
    expect(TestBed.inject(Router).url).toContain('show=stock');
  });

  it('reads only the lists whose page the person can open', async () => {
    const a = apis();
    const stockOnly: Person = {
      ...ADMIN,
      superAdmin: false,
      tabs: { sakuna: { subs: ['relief-and-logistics'], items: {} } },
    };
    const r = await renderList(stockOnly, a);
    expect(r.items()).toEqual(['Sample rice · batch L1']);
    expect(a.readiness.centres).not.toHaveBeenCalled();
    expect(a.coordination.list).not.toHaveBeenCalled();
    expect(a.alerts.communities).not.toHaveBeenCalled();
    expect(a.command.context).not.toHaveBeenCalled();
    expect(a.risk.list).not.toHaveBeenCalled();
    const options = Array.from(r.el.querySelectorAll('select option')).map((o) => o.textContent?.trim());
    expect(options).toEqual(['Everything (1)', 'Overdue or due today (0)', 'Due in the next 30 days (1)', 'Stock expiring (1)']);
  });

  it('N3 (25 Dec 2026): lists the items and warehouses to check again, each row opening its form, for who can edit them', async () => {
    const days: Record<string, number> = { i1: -3, i2: 200, i3: 30, w1: 59 };
    const record = async (id: string) => {
      if (!(id in days)) throw new ApiError(500, 'SERVER_ERROR', 'x');
      return { id, name: 'Sample ' + id, barangay_id: id === 'w1' ? 'b-tawad' : undefined, provenance: { expires_at: iso(days[id]!) } };
    };
    const relief = {
      context: vi.fn(async () => ({
        inventory: {
          items: ['i1', 'i2', 'i3', 'i4'].map((id) => ({ id, active: true })),
          warehouses: [{ id: 'w1', active: true }],
        },
      })),
      item: vi.fn(record),
      warehouse: vi.fn(record),
    };
    const as = (actions: string[]): Person => ({
      ...ADMIN,
      superAdmin: false,
      tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
    });
    const open = (person: Person) => {
      TestBed.configureTestingModule({
        providers: [
          { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
          { provide: ReliefApi, useValue: relief },
        ],
      });
      return renderList(person);
    };
    const r = await open(as(['View', 'Manage relief catalogue']));
    expect(r.items()).toEqual(['Sample i1', 'Sample rice · batch L1', 'Sample i3', 'Sample w1']);
    expect(r.hrefs()).toEqual([
      '/sakuna/relief-and-logistics/items?edit=i1',
      '/sakuna/relief-and-logistics/inventory/l1',
      '/sakuna/relief-and-logistics/items?edit=i3',
      '/sakuna/relief-and-logistics/warehouses?edit=w1',
    ]);
    const rows = Array.from(r.el.querySelectorAll('tbody tr')).map((x) => x.textContent!);
    expect(rows[0]).toContain('Past its “Check again by” day. Check its details; relief goes on meanwhile');
    expect(rows[0]).toContain('Overdue since');
    expect(rows[3]).toContain('Check its details again by');
    expect(rows[3]).toContain('Brgy. Tawad');
    // One that could not be read is said, never left out as if it were fine.
    expect(r.el.textContent).toContain('Items and warehouses to check again: 1 could not be read.');
    TestBed.resetTestingModule();
    relief.context.mockClear();
    const other = await open(as(['View']));
    expect(other.items()).toEqual(['Sample rice · batch L1']);
    expect(relief.context).not.toHaveBeenCalled();
    expect(other.el.querySelector('select')!.textContent).not.toContain('Items and warehouses');
  });

  it('a list that fails says so, keeps the others, and Try again reads them afresh', async () => {
    const a = apis();
    a.risk.list.mockImplementationOnce(async () => {
      throw new ApiError(500, 'SERVER_ERROR', 'x');
    });
    const r = await renderList(ADMIN, a);
    expect(r.items()).not.toContain('Barangay Bacolod');
    expect(r.items()).toContain('Sample rice · batch L1');
    expect(r.el.textContent).toContain('Preparedness reviews due could not be read.');
    // 30 Dec 2026: behind its name in the Show box it said "(0)", and the counts of all lists together were too low.
    const choices = () => Array.from(r.el.querySelectorAll('option')).map((o) => o.textContent?.trim() ?? '');
    expect(choices()).toContain('Preparedness reviews due (not read)');
    expect(choices()[0]).toMatch(/^Everything \(\d+ so far\)$/);
    (Array.from(r.el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Try again') as HTMLButtonElement).click();
    await until(
      () => r.items().includes('Barangay Bacolod'),
      () => r.f.detectChanges(),
    );
    expect(r.el.textContent).not.toContain('could not be read');
    expect(choices().some((c) => /^Preparedness reviews due \(\d+\)$/.test(c))).toBe(true);
    expect(choices()[0]).toMatch(/^Everything \(\d+\)$/);
  });

  it('25 Dec 2026: a line that drops later leaves the centers with no team on the screen, and says since when', async () => {
    const a = apis(),
      r = await renderList(ADMIN, a),
      before = r.items();
    expect(before).toContain('Sample Center A');
    a.disasters.teams.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
    expect(await r.f.componentInstance.reader.again()).toBe(false);
    r.f.detectChanges();
    expect(r.items()).toEqual(before);
    expect(r.el.textContent).toContain('Could not update since ');
  });

  it('28 Dec 2026: a center goes on with its last approval while a newer version waits: listed only when that approval ends', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T06:00:00Z') }); // 2:00 PM in Milagros
    try {
      const a = apis(),
        // The newer version's own end is months away; what counts is the end of the approval in force.
        waits = (expires: string) => ({
          applicability: { available: true, reasons: [] },
          declaration: { state: 'submitted', material: { expires: '2027-06-30T00:00:00Z', evidence: [] } },
          in_force: { approved_at: '2026-12-01T00:00:00Z', expires, centre_limit: 80, rooms: [] },
          basis: null,
        });
      a.readiness.get = vi.fn(async (id: string) => waits(id === 'c1' ? '2026-12-28T13:00:00Z' : '2027-03-31T00:00:00Z')) as never;
      const { el, items } = await renderList(ADMIN, a);
      expect(items()).toContain('Sample Center A');
      expect(items()).not.toContain('Sample Center B');
      expect(el.textContent).toContain('Approval ends 28 Dec, 9:00 PM');
      expect(el.textContent).not.toContain('waiting for MDRRMO approval');
    } finally {
      vi.useRealTimers();
    }
  });
  it('C9 (25 Dec 2026): a center whose approval ends within a day is listed before check-in stops there, with the time', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T06:00:00Z') }); // 2:00 PM in Milagros
    try {
      const a = apis(),
        open = { available: true, reasons: [] },
        approved = (expires: string | null) => ({ state: 'approved', material: { expires, evidence: [{ id: 'e1', version: 1 }] } }),
        checks = (expires: string | null) => ({
          evidence: [
            { id: 'e1', expires },
            { id: 'unused', expires: '2026-12-25T07:00:00Z' },
          ],
        });
      const views: Record<string, object> = {
        c1: { applicability: open, declaration: approved('2026-12-25T13:00:00Z'), basis: checks(null) },
        c2: { applicability: open, declaration: approved('2026-12-30T13:00:00Z'), basis: checks('2026-12-26T01:30:00Z') },
        c3: { applicability: open, declaration: approved('2026-12-27T13:00:00Z'), basis: checks(null) },
        c4: { applicability: open, declaration: approved(null), basis: null },
      };
      const items = Object.keys(views).map((id) => ({ id, name: 'Sample ' + id, barangay: 'Tawad', profile_revision: 1 }));
      a.readiness.centres.mockResolvedValue({ items, next_cursor: null });
      a.readiness.get.mockImplementation((async (id: string) => views[id]) as never);
      const prep: Person = { ...ADMIN, superAdmin: false, tabs: { sakuna: { subs: ['centre-readiness'], items: {} } } };
      const r = await renderList(prep, a);
      expect(r.items()).toEqual(['Sample c1', 'Sample c2']);
      expect(r.el.textContent).toContain('Approval ends 25 Dec, 9:00 PM · check-in stops then unless it is approved again');
      expect(r.el.textContent).toContain('Approval ends 26 Dec, 9:30 AM');
      expect(r.hrefs()[0]).toBe('/sakuna/centre-readiness/c1');
      // They can still take people, so they are not counted with the centers that can't.
      const options = Array.from(r.el.querySelectorAll('select option')).map((o) => o.textContent?.trim());
      expect(options).toContain('Centers not ready to take people (0)');
      expect(options).toContain('Center approvals ending within a day (2)');
    } finally {
      vi.useRealTimers();
    }
  });

  it('O2 (25 Dec 2026): an empty list names what it covers, and never calls an unread list up to date', async () => {
    const prep: Person = { ...ADMIN, superAdmin: false, tabs: { sakuna: { subs: ['barangay-preparedness'], items: {} } } };
    const a = apis();
    a.risk.list.mockResolvedValue({ as_of: iso(0), access: { people: true, incidents: true }, items: [], trend: null });
    const r = await renderList(prep, a);
    expect(r.el.textContent).toContain('Nothing is due in the lists under Show.');
  });

  it('upkeepShown sorts by due date and splits overdue from the next 30 days', () => {
    const row = (key: string, due: string) => ({
      key,
      kind: 'stock' as const,
      item: key,
      what: '',
      where: '',
      barangays: [],
      due,
      link: ['/'],
    });
    const rows = [row('later', '2027-01-30'), row('late', '2026-12-01'), row('soon', '2026-12-30'), row('far', '2027-03-01')];
    expect(upkeepShown(rows, '', '', '2026-12-24').map((r) => r.key)).toEqual(['late', 'soon', 'later', 'far']);
    expect(upkeepShown(rows, '', 'late', '2026-12-24').map((r) => r.key)).toEqual(['late']);
    expect(upkeepShown(rows, '', 'soon', '2026-12-24').map((r) => r.key)).toEqual(['soon']);
  });
});

describe('FI-49 the overview’s Upkeep part', () => {
  it('opens on its own four figures and the list, read only once the part is opened', async () => {
    const a = apis();
    const no = () => Promise.reject(new ApiError(403, 'NO_ACCESS', 'Not in your access'));
    TestBed.configureTestingModule({
      providers: [
        ...providers(a, ADMIN),
        { provide: SakunaOverviewApi, useValue: { incidents: no, centres: no, advisories: no, summary: no } },
      ],
    });
    const f = TestBed.createComponent(SakunaOverview);
    f.detectChanges();
    await until(
      () => !f.nativeElement.querySelector('[aria-busy="true"]'),
      () => f.detectChanges(),
    );
    const el = f.nativeElement as HTMLElement;
    expect(a.risk.list).not.toHaveBeenCalled();
    (Array.from(el.querySelectorAll('.parts button')) as HTMLButtonElement[]).find((b) => b.textContent?.trim() === 'Upkeep')!.click();
    await until(
      () => el.querySelectorAll('app-sakuna-upkeep tbody tr').length === 8,
      () => f.detectChanges(),
    );
    const labels = Array.from(el.querySelectorAll('.tile .lab')).map((l) => l.textContent?.trim());
    expect(labels).toEqual(['Overdue or due today', 'Due in the next 30 days', 'Centers not ready', 'Stock expiring']);
    const tile = (label: string) =>
      Array.from(el.querySelectorAll('.tile')).find((t) => t.querySelector('.lab')?.textContent?.trim() === label)!;
    expect(tile('Overdue or due today').textContent).toContain('5');
    expect(tile('Centers not ready').textContent).toContain('1');
    const href = tile('Stock expiring').querySelector('a')?.getAttribute('href') ?? '';
    expect(href).toContain('/sakuna/overview');
    expect(href).toContain('part=upkeep');
    expect(href).toContain('show=stock');
    expect(a.risk.list).toHaveBeenCalledTimes(1);
  });

  it('Edge check R2 (25 Dec 2026): left open past midnight, the lists are read once more, for the new day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-24T15:50:00Z')); // 24 Dec, 11:50 PM in Milagros
      const a = apis();
      a.alerts.tasks.mockImplementation(async () => ({
        items: [{ id: 'f1', state: 'open', due_on: '2026-12-24', action: 'Call the barangay hall' }],
        next_cursor: null,
      }));
      const no = () => Promise.reject(new ApiError(403, 'NO_ACCESS', 'Not in your access'));
      TestBed.configureTestingModule({
        providers: [
          ...providers(a, ADMIN),
          { provide: SakunaOverviewApi, useValue: { incidents: no, centres: no, advisories: no, summary: no } },
        ],
      });
      const f = TestBed.createComponent(SakunaOverview),
        el = f.nativeElement as HTMLElement;
      f.detectChanges();
      await until(
        () => !el.querySelector('[aria-busy="true"]'),
        () => f.detectChanges(),
      );
      Array.from(el.querySelectorAll<HTMLButtonElement>('.parts button'))
        .find((b) => b.textContent?.trim() === 'Upkeep')!
        .click();
      const followUp = () =>
        Array.from(el.querySelectorAll('app-sakuna-upkeep tbody tr')).find((r) => r.textContent!.includes('Sample flood advisory'))
          ?.textContent ?? '';
      const shows = (words: string) =>
        until(
          () => followUp().includes(words),
          () => f.detectChanges(),
        );
      await shows('Due today');
      expect(a.alerts.tasks).toHaveBeenCalledTimes(1);
      const clock = TestBed.inject(Clock);
      vi.setSystemTime(new Date('2026-12-24T15:55:00Z'));
      clock.tick();
      f.detectChanges();
      expect(a.alerts.tasks).toHaveBeenCalledTimes(1);
      vi.setSystemTime(new Date('2026-12-24T16:05:00Z'));
      clock.tick();
      await shows('Overdue since 24 Dec');
      expect(a.alerts.tasks).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
