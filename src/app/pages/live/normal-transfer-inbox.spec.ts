import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { NormalTransferApi } from '../../core/normal-transfer-api';
import { NormalTransferInbox } from './normal-transfer-inbox';
import { ApiError } from '../../core/api-client';
import { RECEIVING_NEEDS } from '../../core/check-in-access';
import { missingAccessText } from '../../core/normal-transfer-presentation';
import { SuperAdminReceiving, type Receiving } from '../../core/super-admin-receiving';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../../../testing/until';
import type { Context, Inbox } from '../../core/normal-transfer-types';
const actor = { user_id: '00000000-0000-4000-8000-000000000080', person_id: 'generated-staff' },
  centre = '00000000-0000-4000-8000-000000000005';
const cap = { allowed: true, reasons: [] };
const context: Context = {
  contract: 'S06-TRANSFER-1',
  actor,
  office_ids: [],
  receiving_centre_ids: [centre],
  receiving_centres: [{ id: centre, label: 'Generated receiving center' }],
  capabilities: { view: cap, reserve: cap, depart: cap, receive: cap, cancel: cap },
  server_time: '2026-10-18T00:00:00Z',
};
const empty: Inbox = {
  contract: 'S06-TRANSFER-1',
  actor,
  centre_id: centre,
  items: [],
  next_cursor: null,
  complete_page: true,
  server_time: '2026-10-18T00:00:00Z',
};
describe('receiving inbox assignment and completeness', () => {
  async function setup(assign = true) {
    const p: Person = { id: actor.person_id, name: 'Generated staff', role: 'Test', superAdmin: true, scope: 'lgu', tabs: {} };
    const viewingAs = signal<string | null>(null),
      api = {
        context: vi
          .fn()
          .mockResolvedValue(assign ? structuredClone(context) : { ...context, receiving_centre_ids: [], receiving_centres: [] }),
        inbox: vi.fn().mockResolvedValue(structuredClone(empty)),
      };
    TestBed.configureTestingModule({
      imports: [NormalTransferInbox],
      providers: [
        provideRouter([]),
        {
          provide: AccessService,
          useValue: { current: signal(p), signedIn: signal<Person | null>(p), scopeFilter: signal('ALL'), viewingAs },
        },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: NormalTransferApi, useValue: api },
      ],
    }).overrideComponent(NormalTransferInbox, { set: { template: '', imports: [] } });
    const fixture = TestBed.createComponent(NormalTransferInbox);
    fixture.detectChanges();
    await fixture.whenStable();
    await vi.waitFor(() => expect(fixture.componentInstance.busy()).toBe(false));
    return { fixture, page: fixture.componentInstance, api, viewingAs };
  }
  it('does not interpret super admin as an implicit receiving assignment', async () => {
    const { page, api } = await setup(false);
    expect(page.context()?.receiving_centre_ids).toEqual([]);
    expect(api.inbox).not.toHaveBeenCalled();
    expect(page.page()).toBeNull();
  });
  it('loads a genuinely empty complete page only for an explicitly assigned center', async () => {
    const { page, api } = await setup();
    expect(page.page()?.items).toEqual([]);
    expect(page.error()).toBe('');
    expect(api.inbox).toHaveBeenCalledWith({ contract: 'S06-TRANSFER-1', centre_id: centre, limit: 20 }, expect.any(AbortSignal));
  });
  it('Edge matrix O10 (25 Dec 2026): the center and the stage chosen stay in the address, for Back and a reload', async () => {
    const other = '00000000-0000-4000-8000-000000000006',
      p: Person = { id: actor.person_id, name: 'Generated staff', role: 'Test', superAdmin: true, scope: 'lgu', tabs: {} };
    const api = {
      context: vi.fn().mockResolvedValue({
        ...structuredClone(context),
        receiving_centre_ids: [centre, other],
        receiving_centres: [...context.receiving_centres, { id: other, label: 'Generated second center' }],
      }),
      inbox: vi.fn().mockImplementation(async (q: { centre_id: string }) => ({ ...structuredClone(empty), centre_id: q.centre_id })),
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'receiving', component: NormalTransferInbox }]),
        {
          provide: AccessService,
          useValue: {
            current: signal(p),
            signedIn: signal<Person | null>(p),
            scopeFilter: signal('ALL'),
            viewingAs: signal<string | null>(null),
            mode: 'api',
          },
        },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: NormalTransferApi, useValue: api },
        { provide: SuperAdminReceiving, useValue: { ensure: async () => 'ready' } },
      ],
    });
    const h = await RouterTestingHarness.create(),
      page = await h.navigateByUrl('/receiving?center=' + other + '&stage=in_transit', NormalTransferInbox),
      router = TestBed.inject(Router);
    await until(
      () => !page.busy() && !!page.page(),
      () => h.detectChanges(),
    );
    expect(api.inbox).toHaveBeenLastCalledWith(expect.objectContaining({ centre_id: other, state: 'in_transit' }), expect.any(AbortSignal));
    expect(router.url).toBe('/receiving?center=' + other + '&stage=in_transit');
    await page.selectState('');
    await page.selectCentre(centre);
    await until(
      () => router.url === '/receiving?center=' + centre,
      () => h.detectChanges(),
    );
  });
  it('refuses to query a client-selected unassigned center', async () => {
    const { page, api } = await setup();
    api.inbox.mockClear();
    await page.selectCentre('unassigned-centre');
    expect(api.inbox).not.toHaveBeenCalled();
    expect(page.page()).toBeNull();
  });
  it.each(['wrong-centre', 'incomplete', 'wrong-actor'])('does not show %s as an empty queue', async (mode) => {
    const { page, api } = await setup();
    const value = structuredClone(empty);
    if (mode === 'wrong-centre') value.centre_id = 'other';
    if (mode === 'incomplete') value.complete_page = false as true;
    if (mode === 'wrong-actor') value.actor = { ...actor, user_id: 'other' };
    api.inbox.mockResolvedValue(value);
    await page.load();
    expect(page.page()).toBeNull();
    expect(page.error()).toContain('could not be verified');
  });
  // Live test D5.9 (24 Dec 2026): "Your access does not include this action." never said which one was missing.
  it('names the access a refusal is missing, from the server or from what the page needs', async () => {
    const { page, api } = await setup();
    api.inbox.mockRejectedValue(
      new ApiError(403, 'MISSING_ACTION', 'Needs the View evacuee needs action on Evacuee monitoring', {
        tab: 'sakuna',
        item: 'Evacuee monitoring',
        action: 'View evacuee needs',
      }),
    );
    await page.load();
    expect(page.error()).toBe(
      'This needs “View evacuee needs” in your Evacuee monitoring access. Ask the Super Admin to add it to your role.',
    );
    const bare = new ApiError(403, 'MISSING_ACTION', 'Denied');
    expect(missingAccessText(bare, RECEIVING_NEEDS, (a) => a === 'View')).toBe(
      'This needs “Receive evacuation” and “View evacuee needs” in your Evacuee monitoring access. Ask the Super Admin to add it to your role.',
    );
    expect(missingAccessText(bare, RECEIVING_NEEDS, () => true)).toBeNull();
    expect(missingAccessText(new ApiError(403, 'NO_ACCESS', 'Denied'), RECEIVING_NEEDS, () => false)).toBeNull();
  });
  it('clears previously visible receiving rows on viewed-as identity change', async () => {
    const { page, fixture, viewingAs } = await setup();
    expect(page.page()).not.toBeNull();
    viewingAs.set('other-person');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.context()).toBeNull();
    expect(page.page()).toBeNull();
  });
});

describe('a receiving inbox with nothing in it (Kim, 16 Dec 2026)', () => {
  async function render(assign: boolean, access?: Person['tabs'][string], refused?: ApiError) {
    const p: Person = {
      id: actor.person_id,
      name: 'Generated staff',
      role: 'Test',
      superAdmin: false,
      scope: 'lgu',
      tabs: { sakuna: { subs: ['evacuee-monitoring'], items: { 'Evacuee monitoring': ['View'] } }, ...(access && { access }) },
    };
    const api = {
      context: vi
        .fn()
        .mockResolvedValue(assign ? structuredClone(context) : { ...context, receiving_centre_ids: [], receiving_centres: [] }),
      inbox: vi.fn().mockResolvedValue(structuredClone(empty)),
    };
    if (refused) api.context.mockRejectedValue(refused);
    TestBed.configureTestingModule({
      imports: [NormalTransferInbox],
      providers: [
        provideRouter([]),
        {
          provide: AccessService,
          useValue: {
            current: signal(p),
            signedIn: signal<Person | null>(p),
            scopeFilter: signal('ALL'),
            viewingAs: signal<string | null>(null),
            mode: 'api',
          },
        },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: NormalTransferApi, useValue: api },
      ],
    });
    const fixture = TestBed.createComponent(NormalTransferInbox);
    const text = () => (fixture.nativeElement as HTMLElement).textContent!;
    await until(
      () => !fixture.componentInstance.busy() && text().includes(assign ? 'No transfers right now' : 'No receiving center yet'),
      () => fixture.detectChanges(),
    );
    return { fixture, api, el: fixture.nativeElement as HTMLElement };
  }
  afterEach(() => vi.restoreAllMocks());
  it('no center yet: an icon, one line, and who to ask', async () => {
    const { el } = await render(false);
    expect(el.querySelector('.empty .ring svg')).not.toBeNull();
    expect(el.querySelector('.empty p')!.textContent).toBe(
      'Families on their way to a center show here for the staff who receive them there. Being a center’s manager doesn’t set that. ' +
        'Ask the Super Admin to set your receiving center for Evacuees, in Admin users under Offices.',
    );
    expect(el.querySelector('.empty a')).toBeNull();
  });
  it('an assigned center that is no longer on record reads as no receiving center, never "that record no longer exists"', async () => {
    // Live run H2.DRRM.2 (25 Dec 2026): the server answered 404 to the MDRRMO and MSWDO accounts.
    const { el } = await render(false, undefined, new ApiError(404, 'NOT_FOUND', 'Not found'));
    expect(el.querySelector('.empty h2')!.textContent).toBe('No receiving center yet');
    expect(el.querySelector('.empty p')!.textContent).toContain('is no longer on record. Families on their way to a center show here');
    expect(el.querySelector('.empty p')!.textContent).toContain('Ask the Super Admin to set your receiving center');
    expect(el.textContent).not.toContain('no longer exists');
    expect(el.textContent).not.toContain('Refresh receiving access');
  });
  it('26 Dec 2026: someone who sets offices for others asks the Super Admin too: only they set receiving centers', async () => {
    const { el } = await render(false, {
      subs: ['admin-users', 'permissions'],
      items: { Permissions: ['View', 'Grant', 'Revoke'], 'Admin users': ['View'] },
    });
    expect(el.querySelector('.empty a, .empty button')).toBeNull();
    expect(el.querySelector('.empty p')!.textContent).toContain('Ask the Super Admin to set your receiving center');
  });
  it('no transfers: says so, and with a stage chosen says the others may be elsewhere', async () => {
    const { el, fixture } = await render(true);
    expect(el.querySelector('.empty .ring svg')).not.toBeNull();
    expect(el.textContent).toContain('Families on their way to this center will show here.');
    await fixture.componentInstance.selectState('reserved');
    fixture.detectChanges();
    expect(el.querySelector('.empty h3')!.textContent).toBe('No transfers at this stage');
  });
});

describe('26 Dec 2026: the family on its way is found, whoever receives at several centers', () => {
  const [first, second, third] = [5, 6, 7].map((n) => '00000000-0000-4000-8000-00000000000' + n);
  /** A family that left another center for this one. */
  const coming = (to: string) =>
    ({
      aggregate_id: '00000000-0000-4000-8000-000000000009',
      aggregate_version: 1,
      family_id: 'family-1',
      display: { family_name: 'Generated family', members: [{ member_id: 'member-1', name: 'Generated head' }] },
      transfer: {
        id: '00000000-0000-4000-8000-000000000011',
        family_id: 'family-1',
        state: 'in_transit',
        member_ids: ['member-1'],
        source: { centre_id: 'from', centre_label: 'Generated old center', room_id: 'r1', room_label: 'Room 1' },
        destination: { centre_id: to, centre_label: 'Generated new center', room_id: 'r2', room_label: 'Room 2' },
        capabilities: { depart: cap, receive: cap, cancel: cap },
      },
    }) as unknown as Inbox['items'][number];

  /** `at`: what each center's list answers; nothing means no family. `receiving`: only for the Super Admin. */
  function open(o: { ids?: string[]; receiving?: Receiving; at?: (id: string) => Partial<Inbox> | Error }) {
    const p: Person = {
      id: actor.person_id,
      name: 'Generated staff',
      role: 'Test',
      superAdmin: !!o.receiving,
      scope: 'lgu',
      tabs: { sakuna: { subs: ['evacuee-monitoring'], items: { 'Evacuee monitoring': ['View'] } } },
    };
    const ids = o.ids ?? [],
      order: string[] = [];
    const api = {
      context: vi.fn(async () => {
        order.push('read');
        const receiving_centres = ids.map((id) => ({ id, label: 'Generated center ' + id.slice(-1) })).reverse();
        return { ...structuredClone(context), receiving_centre_ids: ids, receiving_centres };
      }),
      inbox: vi.fn(async (q: { centre_id: string }) => {
        const answer = o.at?.(q.centre_id) ?? {};
        if (answer instanceof Error) throw answer;
        return { ...structuredClone(empty), centre_id: q.centre_id, ...answer };
      }),
    };
    const ensure = vi.fn(async (): Promise<Receiving> => {
      order.push('every center');
      return o.receiving ?? 'skipped';
    });
    TestBed.configureTestingModule({
      imports: [NormalTransferInbox],
      providers: [
        provideRouter([]),
        {
          provide: AccessService,
          useValue: {
            current: signal(p),
            signedIn: signal<Person | null>(p),
            scopeFilter: signal('ALL'),
            viewingAs: signal<string | null>(null),
            mode: 'api',
          },
        },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: NormalTransferApi, useValue: api },
        { provide: SuperAdminReceiving, useValue: { ensure } },
      ],
    });
    const fixture = TestBed.createComponent(NormalTransferInbox),
      page = fixture.componentInstance,
      el = fixture.nativeElement as HTMLElement;
    const text = () => el.textContent!.replace(/\s+/g, ' ');
    const says = (words: string) =>
      until(
        () => !page.busy() && !page.looking() && text().includes(words),
        () => fixture.detectChanges(),
      );
    const options = () => Array.from(el.querySelectorAll('select')[0].options).map((x) => x.textContent!.trim());
    const button = (name: string) => Array.from(el.querySelectorAll('button')).find((b) => b.textContent!.trim() === name)!;
    return { page, el, api, ensure, order, text, says, options, button };
  }
  afterEach(() => vi.restoreAllMocks());

  it('the Super Admin gets every center before the list is read; the one with a family on its way opens by itself', async () => {
    const t = open({ receiving: 'ready', ids: [first, second, third], at: (id) => (id === second ? { items: [coming(id)] } : {}) });
    await t.says('Generated family');
    expect(t.order).toEqual(['every center', 'read']);
    expect(t.page.centre()).toBe(second);
    expect(t.options()).toEqual(['Choose a center', 'Generated center 5', 'Generated center 6 · 1 transfer', 'Generated center 7']);
    expect(t.text()).not.toContain('No receiving center yet');
  });

  it('counts the transfers of other offices too, and says when there are more than it lists', async () => {
    const t = open({
      ids: [first, second],
      at: (id) => (id === first ? { restricted_incoming: { families: 1, transfers: 2 } } : { items: [coming(id)], next_cursor: 'next' }),
    });
    await t.says('2 transfers from other offices');
    expect(t.options()).toEqual(['Choose a center', 'Generated center 5 · 2 transfers', 'Generated center 6 · 1+ transfers']);
  });

  it('nobody on the way anywhere: says so once, with no center to open one by one', async () => {
    const t = open({ ids: [first, second, third] });
    await t.says('None of your 3 centers has a family coming from another center.');
    expect(t.page.centre()).toBe('');
    expect(t.api.inbox).toHaveBeenCalledTimes(3);
  });

  it('a center that couldn’t be read is never "no families": it says so, and reads only that one again', async () => {
    let down = true;
    const t = open({ ids: [first, second, third], at: (id) => (id === third && down ? new ApiError(503, 'UNAVAILABLE', 'x') : {}) });
    await t.says('1 center couldn’t be read just now');
    expect(t.text()).not.toContain('No families on their way');
    expect(t.options()).toContain('Generated center 7 · couldn’t be read');
    down = false;
    t.api.inbox.mockClear();
    t.button('Check again').click();
    await t.says('No families on their way');
    expect(t.api.inbox).toHaveBeenCalledTimes(1);
  });

  it('someone who may not receive families reads what is missing, not an empty list', async () => {
    const t = open({ ids: [first, second], at: () => new ApiError(403, 'MISSING_ACTION', 'x') });
    await t.says('This needs “Receive evacuation”');
    expect(t.text()).not.toContain('No families on their way');
  });

  it('the Super Admin with no center at all is led to adding one, and one whose centers couldn’t be read can try again', async () => {
    const none = open({ receiving: 'no-centers' });
    await none.says('No center yet');
    expect(none.el.querySelector('.empty a')!.getAttribute('href')).toBe('/sakuna/centre-profiles/profile/new');
    expect(none.text()).not.toContain('Ask the Super Admin');
    TestBed.resetTestingModule();
    const failed = open({ receiving: 'failed' });
    await failed.says('The centers couldn’t be read');
    expect(failed.text()).not.toContain('Ask the Super Admin');
    failed.button('Try again').click();
    await until(() => failed.ensure.mock.calls.length === 2);
  });
});

describe("I-13 other offices' incoming transfers on the receiving inbox", () => {
  async function render(page: Inbox) {
    const p: Person = {
      id: actor.person_id,
      name: 'Generated staff',
      role: 'Test',
      superAdmin: false,
      scope: 'lgu',
      tabs: { sakuna: { subs: ['evacuee-monitoring'], items: { 'Evacuee monitoring': ['View'] } } },
    };
    const api = { context: vi.fn().mockResolvedValue(structuredClone(context)), inbox: vi.fn().mockResolvedValue(page) };
    TestBed.configureTestingModule({
      imports: [NormalTransferInbox],
      providers: [
        provideRouter([]),
        {
          provide: AccessService,
          useValue: {
            current: signal(p),
            signedIn: signal<Person | null>(p),
            scopeFilter: signal('ALL'),
            viewingAs: signal<string | null>(null),
            mode: 'api',
          },
        },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: NormalTransferApi, useValue: api },
      ],
    });
    const fixture = TestBed.createComponent(NormalTransferInbox);
    await until(
      () => !fixture.componentInstance.busy() && !!fixture.componentInstance.page(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { el, note: el.querySelector('.restricted') };
  }
  afterEach(() => vi.restoreAllMocks());
  it('says how many transfers from other offices are held back, with no names and no link', async () => {
    const { el, note } = await render({ ...structuredClone(empty), restricted_incoming: { families: 1, transfers: 2 } });
    expect(note?.textContent?.trim()).toBe('2 transfers from other offices (details restricted)');
    expect(note?.querySelector('a')).toBeNull();
    expect(el.textContent).toContain('No transfers right now');
  });
  it('uses the singular for one transfer', async () => {
    const { note } = await render({ ...structuredClone(empty), restricted_incoming: { families: 1, transfers: 1 } });
    expect(note?.textContent?.trim()).toBe('1 transfer from other offices (details restricted)');
  });
  it('shows nothing when the count is zero or the backend does not send it', async () => {
    const zero = await render({ ...structuredClone(empty), restricted_incoming: { families: 0, transfers: 0 } });
    expect(zero.note).toBeNull();
    TestBed.resetTestingModule();
    const older = await render(structuredClone(empty));
    expect(older.note).toBeNull();
    expect(older.el.textContent).not.toContain('other offices');
  });
});
