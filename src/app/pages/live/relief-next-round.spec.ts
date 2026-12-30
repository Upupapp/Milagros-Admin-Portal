import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { DamageApi, type DamageEvent } from '../../core/damage-api';
import { DisastersApi, PinnedDisasters } from '../../core/disasters-api';
import { Clock } from '../../core/clock';
import { ServerClock } from '../../core/server-clock';
import { manilaDay } from '../../core/dates';
import type { ReliefContext, ReliefCycle } from '../../core/relief-api';
import { ReliefStockApi, type StockLot } from '../../core/relief-stock-api';
import { ReliefApi } from '../../core/relief-api';
import { CurrentRound, type CurrentRoundRow } from '../../core/relief-current-round';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { ReliefRuleModel } from '../../core/relief-rule-model';
import type { ProgramRuleSummary } from '../../core/relief-program-summary';
import { routes } from '../../app.routes';
import { apiMode } from '../../core/guards';
import { Toasts } from '../../core/toast';
import { ReliefNextRoundPage, disasterRoundName, regularRoundName } from './relief-next-round';
import { leaveNextRound } from './relief-next-round-leave';
import { until } from '../../../testing/until';

describe('Start the next round names', () => {
  it('names a regular round by its months', () => {
    const opens = Date.parse('2027-01-01T00:00:00+08:00'),
      closes = Date.parse('2027-04-01T00:00:00+08:00');
    expect(regularRoundName(opens, closes)).toBe('Regular relief, Jan–Mar 2027');
    expect(regularRoundName(Date.parse('2026-12-17T09:00:00+08:00'), Date.parse('2027-03-17T09:00:00+08:00'))).toBe(
      'Regular relief, Dec 2026–Mar 2027',
    );
    // Owner, 22 Dec 2026: one left open until it is closed is named from its first month.
    expect(regularRoundName(Date.parse('2026-12-22T09:00:00+08:00'), null)).toBe('Regular relief from Dec 2026');
  });
  it('names a disaster operation by the disaster and month, never "round" (relief plan 5.10)', () => {
    const dec = Date.parse('2026-12-18T02:00:00Z');
    expect(disasterRoundName('Typhoon Kristine', 'Regular relief, Jan–Mar 2027', dec)).toBe('Typhoon Kristine relief, Dec 2026');
    expect(disasterRoundName('Typhoon Kristine', 'Typhoon Kristine relief, Dec 2026', dec)).toBe('Typhoon Kristine relief, Dec 2026 (2)');
    expect(disasterRoundName('', 'Anything', dec)).toBe('Typhoon relief, Dec 2026');
  });
});

const office = '00000000-0000-4000-8000-0000000000a1',
  other = '00000000-0000-4000-8000-0000000000a2';
const person = (actions = ['View', 'Manage relief catalogue']): Person => ({
  id: 'staff-person',
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
/** Relief catalogue plus Damage & needs with Consolidate assessments, for the whole municipality. */
const recorder = (): Person => ({
  ...person(),
  scope: 'lgu',
  tabs: {
    sakuna: {
      subs: ['relief-and-logistics', 'damage-and-needs'],
      items: { 'Relief & logistics': ['View', 'Manage relief catalogue'], 'Damage & needs': ['View', 'Consolidate assessments'] },
    },
  },
});
const newEvent = '00000000-0000-4000-8000-0000000000e9';
const damageEvent = (id: string, name: string, started_on: string): DamageEvent => ({
  id,
  version: 1,
  name,
  started_on,
  source: 'Sample record (synthetic)',
  created_at: started_on + 'T01:00:00.000Z',
  updated_at: started_on + 'T01:00:00.000Z',
});
const context = (over: Partial<ReliefContext> = {}): ReliefContext => ({
  offices: [{ id: office, name: 'Sample office' }],
  inventory: { warehouses: [], items: [] },
  office_ids: [office],
  warehouse_ids: [],
  policy: 'unavailable',
  submission: 'unavailable',
  stock: 'unavailable',
  centre_dependency: 'unavailable',
  server_time: new Date().toISOString(),
  ...over,
});

const W_A = '00000000-0000-4000-8000-00000000000a',
  ITEM = '00000000-0000-4000-8000-0000000000f1',
  TAWAD = '00000000-0000-4000-8000-0000000000b1',
  BARA = '00000000-0000-4000-8000-0000000000b2';
const stockContext = {
  contract: 'S07-STOCK-1',
  capabilities: { view_inventory: true },
  warehouses: [{ id: W_A, version: 1, office_id: office, name: 'Sample warehouse A', barangay_id: TAWAD }],
  items: [{ id: ITEM, version: 1, office_id: office, name: 'Family food pack', unit_code: 'pack', precision: 0, active: true }],
};
const sampleLot = (available: string) =>
  ({
    lot_id: '00000000-0000-4000-8000-0000000000c1',
    lot_version: 1,
    warehouse: stockContext.warehouses[0],
    item: stockContext.items[0],
    lot_code: 'SAMPLE-1',
    unit: { unit_code: 'pack', precision: 0, item_version: 1 },
    expiry_kind: 'known',
    expires_on: '2099-01-01',
    opening: { state: 'declared', declaration: {} },
    balance: { on_hand: available, reserved: '0', quarantined: '0', available, low_stock: false },
    receive: { allowed: true, reasons: [] },
    server_time: new Date().toISOString(),
  }) as unknown as StockLot;

/** A relief program this person can open that gives no relief yet. */
const unstarted: ProgramRuleSummary = { key: 'tulong_food', label: 'Food / Relief Assistance', state: 'none', summary: '', cycleId: null };
async function setup(
  opts: {
    who?: Person;
    ctx?: ReliefContext;
    complete?: boolean;
    events?: DamageEvent[];
    rows?: CurrentRoundRow[];
    /** Relief stage C on the server: its operations carry `draft`. */
    stageC?: boolean;
    /** A draft opened with ?draft=<id>. */
    draft?: ReliefCycle;
    free?: string;
    /** The disaster register's states by disaster id (matrix G: ended ones are marked). */
    states?: Record<string, 'active' | 'monitoring' | 'completed'>;
    /** The disaster register's hazards by disaster id (matrix S S7.14: an operation's code starts with it). */
    hazards?: Record<string, string>;
    /** The address's query (`?kind=disaster&event=…`, `?draft=…`). */
    query?: Record<string, string>;
    /** Operations already made, for the cycles list. */
    cycles?: object[];
    /** What reading the draft does instead of returning it. */
    draftFails?: Error;
    /** What reading the operations does instead of listing them. */
    cyclesFail?: Error;
    /**
     * Each program this person can open, as CurrentRound read it (matrix S S7.11: a move left unfinished). Left out, with
     * no program giving relief: one that gives nothing yet, as on a new system.
     */
    summaries?: ProgramRuleSummary[];
  } = {},
) {
  const who = opts.who ?? person();
  const rows = signal<CurrentRoundRow[] | null>(opts.rows ?? []);
  const current = {
    rows,
    summaries: signal<ProgramRuleSummary[]>(opts.summaries ?? (opts.rows?.length ? [] : [unstarted])),
    complete: signal(opts.complete ?? true),
    load: vi.fn().mockResolvedValue(undefined),
  };
  const api = {
    context: vi.fn().mockResolvedValue(opts.ctx ?? context()),
    offices: vi.fn().mockResolvedValue([]),
    officeChoices: vi.fn(),
    cycles: vi.fn().mockResolvedValue({
      items: [
        ...(opts.stageC
          ? [{ id: 'old', draft: false, code: 'SAMPLE-2026-1', name: 'Sample earlier operation', opens_at: '2026-01-01T00:00:00Z' }]
          : []),
        ...(opts.cycles ?? []),
      ],
      next_cursor: null,
    }),
    cycle: opts.draftFails ? vi.fn().mockRejectedValue(opts.draftFails) : vi.fn().mockResolvedValue(opts.draft),
    editCycle: vi.fn(async (id: string, b: { data: Record<string, unknown> }) => ({ id, version: 2, ...b.data })),
    barangays: vi.fn().mockResolvedValue([
      { id: TAWAD, name: 'Tawad' },
      { id: BARA, name: 'Bara' },
    ]),
    createCycle: vi.fn(async (b: { client_uuid: string; data: { name: string; opens_at: string; closes_at: string } }) => ({
      id: b.client_uuid,
      ...b.data,
    })),
  };
  if (opts.cyclesFail) api.cycles.mockRejectedValue(opts.cyclesFail);
  api.officeChoices.mockImplementation(() => ReliefApi.prototype.officeChoices.call(api as never));
  const intakes = {
    queue: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
  };
  const stock = {
    context: vi.fn().mockResolvedValue(stockContext),
    inventory: vi.fn().mockResolvedValue({ items: [sampleLot(opts.free ?? '200')], next_cursor: null }),
  };
  const damage = {
    events: vi.fn().mockResolvedValue({ items: opts.events ?? [], next_cursor: null }),
    createEvent: vi.fn(async (b: { client_uuid: string; name: string; started_on: string; source?: string | null }) =>
      damageEvent(newEvent, b.name, b.started_on),
    ),
  };
  TestBed.configureTestingModule({
    imports: [ReliefNextRoundPage],
    providers: [
      provideRouter([]),
      {
        provide: AccessService,
        useValue: { current: signal(who), signedIn: signal({ id: who.id, name: who.name }), viewingAs: signal(null) },
      },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: CurrentRound, useValue: current },
      { provide: ReliefApi, useValue: api },
      { provide: ReliefIntakeApi, useValue: intakes },
      { provide: ReliefOperationsApi, useValue: {} },
      { provide: DamageApi, useValue: damage },
      { provide: ReliefStockApi, useValue: stock },
      {
        provide: DisastersApi,
        useValue: {
          list: vi.fn().mockResolvedValue({
            items: Object.keys({ ...opts.states, ...opts.hazards }).map((id) => ({
              disaster: { id, state: opts.states?.[id] ?? 'active', hazard: opts.hazards?.[id] ?? 'other' },
            })),
          }),
        },
      },
      ...(opts.draft || opts.query
        ? [
            {
              provide: ActivatedRoute,
              useValue: {
                snapshot: { queryParamMap: convertToParamMap({ ...(opts.draft ? { draft: opts.draft.id } : {}), ...opts.query }) },
              },
            },
          ]
        : []),
    ],
  });
  const fixture = TestBed.createComponent(ReliefNextRoundPage);
  fixture.detectChanges();
  await fixture.whenStable();
  const page = fixture.componentInstance,
    el = fixture.nativeElement as HTMLElement;
  const render = () => {
    fixture.detectChanges();
    return el.textContent ?? '';
  };
  return { page, api, intakes, damage, stock, el, render, current };
}

describe('New relief operation with no relief program yet (19 Dec 2026)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('makes the first operation in the only office and points to giving a program its allowance', async () => {
    const { page, api, intakes, el, render } = await setup();
    await vi.waitFor(() => expect(page.office()).toBe(office));
    let text = render();
    expect(text).toContain('Office');
    expect(text).not.toContain('Now:');
    expect(text).not.toContain('Programs that move to it');
    page.choose('regular');
    render();
    expect(page.problem()).toBe('');
    await page.start();
    expect(api.createCycle).toHaveBeenCalledTimes(1);
    expect(api.createCycle.mock.calls[0]![0].data).toMatchObject({ office_id: office, kind: 'regular', active: true });
    expect(intakes.queue).not.toHaveBeenCalled();
    text = render();
    expect(page.error()).toBe('');
    expect(text).toContain('None yet');
    expect(text).not.toContain('The earlier operation is still open');
    // Owner, 22 Dec 2026: no Programs tab; a program is given its allowance from the operation's own page (Add a program).
    const next = [...el.querySelectorAll('a')].find((a) => a.textContent?.includes('Next: give a program its allowance'));
    expect(next?.getAttribute('href')).toBe('/sakuna/relief-and-logistics/operations/' + api.createCycle.mock.calls[0]![0].client_uuid);
  });

  it('asks for the office when there is more than one, and starts nothing until one is chosen', async () => {
    const { page, api } = await setup({
      ctx: context({
        office_ids: null,
        offices: [
          { id: office, name: 'Sample office' },
          { id: other, name: 'Other office' },
        ],
      }),
    });
    await vi.waitFor(() => expect(page.offices()?.length).toBe(2));
    page.choose('regular');
    expect(page.office()).toBe('');
    expect(page.problem()).toBe('Choose the office the operation belongs to.');
    await page.start();
    expect(api.createCycle).not.toHaveBeenCalled();
    page.office.set(other);
    expect(page.problem()).toBe('');
  });

  it('keeps its message for someone without Manage relief catalogue and reads no office', async () => {
    const { api, render } = await setup({ who: person(['View']) });
    expect(render()).toContain('Starting a relief operation needs Manage relief catalogue');
    expect(api.context).not.toHaveBeenCalled();
  });

  it('stops someone who can open no relief program, assigned to one or not (staging, 22 Dec 2026)', async () => {
    const none = await setup({ summaries: [] });
    const text = none.render();
    // 25 Dec 2026: nothing can be started: no program would join it, so nobody could send a request to it.
    expect(text).toContain('You can’t open any relief program yet, so a new operation would get no requests. Ask the Super Admin.');
    expect(text).not.toContain('gives relief yet');
    expect(text).not.toContain('What is the new operation for?');
    none.page.office.set(office);
    none.page.choose('regular');
    await none.page.start();
    expect(none.api.createCycle).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    // They can open one that gives nothing yet: the first operation is started for it.
    const some = await setup();
    expect(some.render()).toContain('No program you can see gives relief yet. Start an operation');
    expect(some.render()).toContain('What is the new operation for?');
    TestBed.resetTestingModule();
    // The Super Admin is sent every program, so an empty list is a new system.
    const all = await setup({ who: { ...person(), superAdmin: true }, summaries: [] });
    expect(all.render()).toContain('No program gives relief yet. Start an operation');
  });

  it('keeps the "Operation started" card when reading the programs again fails (25 Dec 2026)', async () => {
    const { page, current, render } = await setup();
    await vi.waitFor(() => expect(page.office()).toBe(office));
    page.choose('regular');
    // As a read that fails leaves it.
    current.load.mockImplementation(async () => {
      current.complete.set(false);
      current.rows.set([]);
    });
    await page.start();
    const text = render();
    // Where the programs give relief was just changed, so an older answer is not kept when this read fails.
    expect(current.load).toHaveBeenCalledWith(true, true);
    expect(text).toContain('Operation started: ');
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toContainEqual(expect.stringContaining(' is started.'));
    expect(text).not.toContain('Starting a relief operation needs');
  });

  it('29 Dec 2026: an operation that opens on a later day is not called started', async () => {
    const { page, render } = await setup();
    await vi.waitFor(() => expect(page.office()).toBe(office));
    page.choose('regular');
    page.opens.set(new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 16));
    page.closes.set(new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 16));
    await page.start();
    expect(render()).toContain('Operation saved: ');
    expect(render()).not.toContain('Operation started: ');
    // A day is only promised as far as it holds: without a program nothing comes in yet.
    expect(render()).toMatch(
      page.done()!.programs ? /It takes requests from .+ on\./ : /It takes requests from .+ on, once a program has its allowance\./,
    );
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toContainEqual(expect.stringContaining(' is saved. It opens on '));
  });

  it('does not offer the first operation when the programs could not all be read', async () => {
    const { api, render } = await setup({ complete: false });
    const text = render();
    expect(text).toContain('The relief programs could not all be read');
    expect(text).not.toContain('Start the operation');
    expect(api.createCycle).not.toHaveBeenCalled();
  });
});

describe('A regular operation that stays open until it is closed (owner, 22 Dec 2026)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('closes on a date by default, or when staff close it, named and reviewed that way', async () => {
    const { page, api, el, render } = await setup({ stageC: true });
    await vi.waitFor(() => expect(page.office()).toBe(office));
    page.choose('regular');
    let text = render();
    expect(text).toContain('Lasts 3 months, or until you close it.');
    const radios = () => [...el.querySelectorAll<HTMLInputElement>('input[name="round-ends"]')];
    expect(radios().map((r) => [r.parentElement!.textContent!.trim(), r.checked])).toEqual([
      ['On a date', true],
      ['When you close it', false],
    ]);
    expect(el.querySelector('input[name="round-closes"]')).not.toBeNull();
    const days = () => (Date.parse(page.closes()) - Date.parse(page.opens())) / 86400_000;
    expect(days()).toBeLessThan(100);

    radios()[1]!.click();
    text = render();
    expect(page.endless()).toBe(true);
    expect(el.querySelector('input[name="round-closes"]')).toBeNull();
    expect(text).toContain('Stays open until you close it.');
    expect(days()).toBeGreaterThan(200);
    expect(page.name()).toMatch(/^Regular relief from [A-Z][a-z]{2} \d{4}$/);
    expect(page.problem()).toBe('');
    // The far-off end follows a new opening, so it still reads "until closed".
    page.setTime('opens', '2027-01-05T08:00');
    expect(days()).toBeGreaterThan(200);

    [...el.querySelectorAll<HTMLAnchorElement>('app-page-parts .steps a')].find((a) => a.textContent?.includes('Review'))?.click();
    await vi.waitFor(() => expect(render()).toContain('until it is closed'));
    await page.start();
    expect(page.error()).toBe('');
    expect(api.createCycle.mock.calls[0]![0].data).toMatchObject({ kind: 'regular', event_id: null });
    const facts = render();
    expect(facts).toContain('When you close it');

    TestBed.resetTestingModule();
    const again = await setup();
    await vi.waitFor(() => expect(again.page.office()).toBe(office));
    again.page.choose('regular');
    again.page.setEndless(true);
    again.page.setEndless(false);
    expect((Date.parse(again.page.closes()) - Date.parse(again.page.opens())) / 86400_000).toBeLessThan(100);
    expect(again.page.name()).toMatch(/^Regular relief, /);
  });
});

describe('New relief operation for a disaster (19 Dec 2026)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('records a new disaster first, then makes the operation with kind disaster and that event', async () => {
    const read = vi.spyOn(PinnedDisasters.prototype, 'refresh').mockResolvedValue();
    const { page, api, damage, render } = await setup({ who: recorder() });
    await vi.waitFor(() => expect(page.office()).toBe(office));
    page.choose('disaster');
    await vi.waitFor(() => expect(page.disasters()).toEqual([]));
    // DR-1: the shared "Start a disaster" fields; the kind is required and nothing is chosen first.
    const first = render();
    expect(first).toContain('Name*');
    expect(first).toContain('Kind*');
    expect(first).toContain('Started on*');
    expect(page.problem()).toBe('Enter the disaster’s name.');
    page.setEvent('Typhoon Kristine');
    expect(page.name()).toContain('Typhoon Kristine relief');
    expect(page.problem()).toBe('Choose what kind of disaster it is.');
    page.setNewEvent({ ...page.newEvent(), hazard: 'typhoon' });
    expect(page.problem()).toBe('');
    await page.start();
    expect(page.error()).toBe('');
    expect(damage.createEvent).toHaveBeenCalledTimes(1);
    expect(damage.createEvent.mock.calls[0]![0]).toMatchObject({ name: 'Typhoon Kristine', hazard: 'typhoon', started_on: manilaDay() });
    expect(api.createCycle).toHaveBeenCalledTimes(1);
    expect(api.createCycle.mock.calls[0]![0].data).toMatchObject({ kind: 'disaster', event_id: newEvent });
    expect(damage.createEvent.mock.invocationCallOrder[0]).toBeLessThan(api.createCycle.mock.invocationCallOrder[0]!);
    // The menu and the overview read the open disasters again (desk check O3).
    expect(read).toHaveBeenCalledWith(true);
    read.mockRestore();
  });

  it('Edge check J1 (25 Dec 2026): left open past midnight, a new disaster starts on the new day and nothing counts as typed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-24T15:50:00Z')); // 24 Dec, 11:50 PM in Milagros
      const { page, damage, render } = await setup({ who: recorder() });
      await until(() => page.office() === office, render);
      page.choose('disaster');
      await until(() => page.disasters()?.length === 0, render);
      expect(page.newEvent().started_on).toBe('2026-12-24');
      expect(page.eventTried()).toBe(false);
      vi.setSystemTime(new Date('2026-12-24T16:05:00Z'));
      TestBed.inject(Clock).tick();
      await until(() => page.newEvent().started_on === '2026-12-25', render);
      expect(page.eventTried()).toBe(false);
      page.setEvent('Sample typhoon');
      page.setNewEvent({ ...page.newEvent(), hazard: 'typhoon' });
      expect(page.eventTried()).toBe(true);
      await page.start();
      expect(page.error()).toBe('');
      expect(damage.createEvent.mock.calls[0]![0]).toMatchObject({ name: 'Sample typhoon', started_on: '2026-12-25' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('FI-41: asks the signal level only for a typhoon, and records an earthquake with no signal', async () => {
    const { page, damage, render } = await setup({ who: recorder() });
    await vi.waitFor(() => expect(page.office()).toBe(office));
    page.choose('disaster');
    await vi.waitFor(() => expect(page.disasters()).toEqual([]));
    expect(render()).not.toContain('Signal level');
    page.setNewEvent({ ...page.newEvent(), hazard: 'typhoon', level: 'signal_3' });
    expect(render()).toContain('Signal level');
    const quake = page.newEvent();
    page.setNewEvent({ ...quake, hazard: 'earthquake', level: 'none' });
    expect(render()).not.toContain('Signal level');
    page.setEvent('Sample earthquake');
    await page.start();
    expect(damage.createEvent.mock.calls[0]![0]).toMatchObject({ hazard: 'earthquake', level: 'none' });
  });

  it('sends a chosen recorded disaster without recording a new one', async () => {
    const older = damageEvent('00000000-0000-4000-8000-0000000000e1', 'Typhoon Ofel', '2026-11-10'),
      newer = damageEvent('00000000-0000-4000-8000-0000000000e2', 'Typhoon Pepito', '2026-11-16');
    const { page, api, damage, render } = await setup({ who: recorder(), events: [older, newer] });
    await vi.waitFor(() => expect(page.office()).toBe(office));
    page.choose('disaster');
    await vi.waitFor(() => expect(page.disasters()?.map((e) => e.name)).toEqual(['Typhoon Pepito', 'Typhoon Ofel']));
    const text = render();
    expect(text).toContain('Which disaster?');
    expect(text).toContain('A new disaster');
    expect(page.problem()).toBe('Choose which disaster the operation is for.');
    page.setDisaster(older.id);
    expect(page.name()).toContain('Typhoon Ofel relief');
    expect(page.problem()).toBe('');
    await page.start();
    expect(page.error()).toBe('');
    expect(damage.createEvent).not.toHaveBeenCalled();
    expect(api.createCycle.mock.calls[0]![0].data).toMatchObject({ kind: 'disaster', event_id: older.id });
  });

  it('matrix G: lists the disasters still going on first and marks the ended ones, naming the operation from the chosen one', async () => {
    const carina = damageEvent('00000000-0000-4000-8000-0000000000e3', 'Typhoon Carina', '2026-12-01'),
      ben = damageEvent('00000000-0000-4000-8000-0000000000e4', 'Typhoon Ben', '2026-11-20');
    const { page, render, el } = await setup({
      who: recorder(),
      events: [carina, ben],
      states: { [carina.id]: 'completed', [ben.id]: 'active' },
    });
    await vi.waitFor(() => expect(page.office()).toBe(office));
    page.choose('disaster');
    await vi.waitFor(() => expect(page.disasters()?.map((e) => e.name)).toEqual(['Typhoon Ben', 'Typhoon Carina']));
    render();
    const options = [...el.querySelectorAll<HTMLOptionElement>('select[name="round-disaster"] option')].map((o) => o.textContent!.trim());
    expect(options).toEqual(['Choose the disaster', 'Typhoon Ben · 20 Nov 2026', 'Typhoon Carina (ended) · 1 Dec 2026', 'A new disaster']);
    // G-DATA-12: no generic "Typhoon relief" before a disaster is chosen.
    expect(page.name()).toBe('');
    page.setDisaster(ben.id);
    expect(page.name()).toMatch(/^Typhoon Ben relief, /);
  });

  it('FI-32: from a disaster’s link, starts on that disaster; a second operation for it is numbered (matrix G)', async () => {
    const ben = damageEvent('00000000-0000-4000-8000-0000000000e4', 'Typhoon Ben', '2026-11-20');
    const { page } = await setup({
      who: recorder(),
      events: [ben],
      query: { kind: 'disaster', event: ben.id },
      cycles: [{ id: 'ben-1', event_id: ben.id, draft: false, code: 'X', name: 'Typhoon Ben Relief', opens_at: '2026-11-21T00:00:00Z' }],
    });
    await vi.waitFor(() => expect(page.disaster()).toBe(ben.id));
    expect(page.kind()).toBe('disaster');
    expect(page.name()).toMatch(/^Typhoon Ben relief, .* \(2\)$/);
  });

  it('R6 (25 Dec 2026): a disaster’s needs open the plan of the operation already running for it, else a new operation', async () => {
    const ben = damageEvent('00000000-0000-4000-8000-0000000000e4', 'Typhoon Ben', '2026-11-20'),
      made = { event_id: ben.id, code: 'X', name: 'Typhoon Ben Relief', active: true, closed_at: null },
      go = vi.spyOn(Router.prototype, 'navigate').mockResolvedValue(true);
    try {
      const query = { kind: 'disaster', event: ben.id, plan: '1' };
      await setup({
        who: recorder(),
        events: [ben],
        query,
        cycles: [
          { ...made, id: 'ben-1', draft: false, status: 'open', opens_at: '2026-11-21T00:00:00Z' },
          { ...made, id: 'ben-2', draft: false, status: 'open', opens_at: '2026-11-25T00:00:00Z' },
          { ...made, id: 'ben-3', draft: true, status: 'draft', opens_at: '2026-11-28T00:00:00Z' },
        ],
      });
      await vi.waitFor(() => expect(go).toHaveBeenCalled());
      expect(go.mock.calls[0]).toEqual([
        ['/sakuna/relief-and-logistics/operations', 'ben-2'],
        { queryParams: { plan: 1 }, replaceUrl: true },
      ]);
      TestBed.resetTestingModule();
      go.mockClear();
      const ended = {
        ...made,
        id: 'ben-1',
        draft: false,
        status: 'closed',
        closed_at: '2026-11-30T00:00:00Z',
        opens_at: '2026-11-21T00:00:00Z',
      };
      const { page } = await setup({ who: recorder(), events: [ben], query, cycles: [ended] });
      await vi.waitFor(() => expect(page.disaster()).toBe(ben.id));
      expect(page.looking()).toBe(false);
      expect(go).not.toHaveBeenCalled();
    } finally {
      go.mockRestore();
    }
  });

  it('25 Dec 2026: when the running operations can’t be read, no second operation is offered until they are', async () => {
    const ben = damageEvent('00000000-0000-4000-8000-0000000000e4', 'Typhoon Ben', '2026-11-20'),
      go = vi.spyOn(Router.prototype, 'navigate').mockResolvedValue(true);
    try {
      const { page, el, render, api } = await setup({
        who: recorder(),
        events: [ben],
        query: { kind: 'disaster', event: ben.id, plan: '1' },
        cyclesFail: new ApiError(0, 'NETWORK', 'x'),
      });
      await vi.waitFor(() => expect(page.lookFailed()).not.toBe(''));
      expect(render()).toContain('The relief operations already running couldn’t be read, so we can’t tell if this disaster has one.');
      expect(el.querySelector('.nr')).toBeNull();
      const running = { id: 'ben-1', event_id: ben.id, code: 'X', name: 'Typhoon Ben Relief', active: true, closed_at: null };
      api.cycles.mockResolvedValue({
        items: [{ ...running, draft: false, status: 'open', opens_at: '2026-11-21T00:00:00Z' }],
        next_cursor: null,
      });
      [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Try again')!.click();
      await vi.waitFor(() => expect(go).toHaveBeenCalled());
      expect(go.mock.calls[0]![0]).toEqual(['/sakuna/relief-and-logistics/operations', 'ben-1']);
    } finally {
      go.mockRestore();
    }
  });

  it('30 Dec 2026: one failed read doesn’t turn the three steps into the short form of an older server', async () => {
    const { page, el, render, api } = await setup({ who: recorder(), cyclesFail: new ApiError(503, 'SERVICE_UNAVAILABLE', 'x') });
    await vi.waitFor(() => expect(render()).toContain('The relief operations couldn’t be read, so a new one can’t be planned yet.'));
    expect(el.querySelector('.nr')).toBeNull();
    // Being read again: neither form until it is known.
    let answer!: (v: object) => void;
    api.cycles.mockReturnValue(new Promise((done) => (answer = done)));
    const again = () => [...el.querySelectorAll('button')].filter((b) => b.textContent!.trim() === 'Try again');
    again()[0]!.click();
    expect(render()).toContain('Reading the current relief operation…');
    expect(el.querySelector('.nr')).toBeNull();
    answer({
      items: [{ id: 'old', draft: false, code: 'X', name: 'Sample earlier operation', opens_at: '2026-01-01T00:00:00Z' }],
      next_cursor: null,
    });
    await vi.waitFor(() => {
      render();
      expect(el.querySelector('.nr')).not.toBeNull();
    });
    page.choose('regular');
    expect(render()).toContain('Where goods come from');
    expect(again()).toHaveLength(0);
  });

  it('30 Dec 2026: with the operations and the running one both unread there is one message, and one press reads both', async () => {
    const ben = damageEvent('00000000-0000-4000-8000-0000000000e4', 'Typhoon Ben', '2026-11-20');
    const { page, el, render, api } = await setup({
      who: recorder(),
      events: [ben],
      query: { kind: 'disaster', event: ben.id, plan: '1' },
      cyclesFail: new ApiError(503, 'SERVICE_UNAVAILABLE', 'x'),
    });
    await vi.waitFor(() => expect(page.lookFailed()).not.toBe(''));
    render();
    const again = () => [...el.querySelectorAll('button')].filter((b) => b.textContent!.trim() === 'Try again');
    expect(again()).toHaveLength(1);
    api.cycles.mockResolvedValue({
      items: [{ id: 'old', draft: false, code: 'X', name: 'Sample earlier operation', opens_at: '2026-01-01T00:00:00Z' }],
      next_cursor: null,
    });
    again()[0]!.click();
    await vi.waitFor(() => {
      render();
      expect(el.querySelector('.nr')).not.toBeNull();
    });
    expect(again()).toHaveLength(0);
    expect(render()).toContain('Where goods come from');
  });

  it('matrix G N23.b: a draft link that can’t be read says so with the way back, not a blank form', async () => {
    const { page, render } = await setup({ query: { draft: 'bogus' }, draftFails: new ApiError(400, 'VALIDATION_FAILED', 'x') });
    await vi.waitFor(() => expect(page.draftError()).not.toBe(''));
    const text = render();
    expect(text).toContain('That draft isn’t here. It may have been started or removed, or the link may be wrong.');
    expect(text).toContain('Back to Operations');
    expect(text).not.toContain('What is the new operation for?');
    expect(text).not.toContain('Try again');
  });

  it('matrix S S2.79, S7.14 (25 Dec 2026): the code starts with the disaster’s hazard, numbered within its month, not always FLOOD', async () => {
    const m = new Date(Date.now() + 8 * 3600 * 1000),
      stem = (w: string) => `${w}-${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, '0')}-R`;
    const flood = { id: 'f14', draft: false, code: 'FLOOD-2026-12-R14', name: 'Sample flood relief', opens_at: '2026-12-24T00:00:00Z' };
    const dry = damageEvent('00000000-0000-4000-8000-0000000000e7', 'Sample dry spell', '2026-12-01');
    const x = await setup({
      who: recorder(),
      events: [dry],
      hazards: { [dry.id]: 'drought' },
      cycles: [
        flood,
        { id: 'd2', draft: false, code: stem('DROUGHT') + '2', name: 'Sample drought relief', opens_at: '2026-12-02T00:00:00Z' },
      ],
    });
    await vi.waitFor(() => expect(x.page.office()).toBe(office));
    x.page.choose('disaster');
    await vi.waitFor(() => expect(x.page.disasters()?.length).toBe(1));
    x.page.setDisaster(dry.id);
    await x.page.start();
    expect(x.api.createCycle.mock.calls[0]![0].data).toMatchObject({ code: stem('DROUGHT') + '3' });
    TestBed.resetTestingModule();
    // A regular operation's code says so.
    const regular = await setup({ who: recorder(), cycles: [flood] });
    await vi.waitFor(() => expect(regular.page.office()).toBe(office));
    regular.page.choose('regular');
    await regular.page.start();
    expect(regular.api.createCycle.mock.calls[0]![0].data).toMatchObject({ code: stem('REGULAR') + '1' });
    TestBed.resetTestingModule();
    // A disaster recorded on this page gives its own hazard.
    const typhoon = await setup({ who: recorder(), cycles: [flood] });
    await vi.waitFor(() => expect(typhoon.page.office()).toBe(office));
    typhoon.page.choose('disaster');
    await vi.waitFor(() => expect(typhoon.page.disasters()).toEqual([]));
    typhoon.page.setNewEvent({ ...typhoon.page.newEvent(), name: 'Sample typhoon', hazard: 'typhoon' });
    await typhoon.page.start();
    expect(typhoon.api.createCycle.mock.calls[0]![0].data).toMatchObject({ code: stem('TYPHOON') + '1' });
  });

  it('starts on a computer five minutes fast: its times are the server’s, which takes none later than its own (25 Dec 2026)', async () => {
    const { page, api } = await setup({ who: recorder() });
    await vi.waitFor(() => expect(page.office()).toBe(office));
    const server = Date.now() - 300_000;
    TestBed.inject(ServerClock).learn({ server_time: new Date(server).toISOString() }, Date.now());
    page.choose('regular');
    await page.start();
    const sent = api.createCycle.mock.calls[0]![0].data as unknown as { opens_at: string; provenance: { checked_at: string } };
    expect(Date.parse(sent.provenance.checked_at)).toBeLessThanOrEqual(server);
    expect(Date.parse(sent.opens_at)).toBeLessThanOrEqual(server);
  });

  it('keeps a regular operation as before: kind regular, no disaster, nothing read from Damage & needs', async () => {
    const { page, api, damage } = await setup({ who: recorder() });
    await vi.waitFor(() => expect(page.office()).toBe(office));
    page.choose('regular');
    await page.start();
    expect(api.createCycle.mock.calls[0]![0].data).toMatchObject({ kind: 'regular', event_id: null });
    expect(damage.events).not.toHaveBeenCalled();
    expect(damage.createEvent).not.toHaveBeenCalled();
  });

  it('says plainly when the disaster cannot be recorded, offers Damage & needs and makes no operation', async () => {
    const { page, api, damage, el, render } = await setup({ who: recorder() });
    damage.createEvent.mockRejectedValueOnce(new ApiError(403, 'OFFICE_OUT_OF_SCOPE', 'Synthetic'));
    await vi.waitFor(() => expect(page.office()).toBe(office));
    page.choose('disaster');
    await vi.waitFor(() => expect(page.disasters()).toEqual([]));
    page.setNewEvent({ ...page.newEvent(), name: 'Typhoon Kristine', hazard: 'typhoon' });
    await page.start();
    expect(page.error()).toContain('You cannot record a new disaster');
    expect(api.createCycle).not.toHaveBeenCalled();
    render();
    const link = [...el.querySelectorAll('a')].find((a) => a.textContent?.includes('Open Damage & needs'));
    expect(link?.getAttribute('href')).toBe('/sakuna/damage-and-needs');
  });

  it('without Damage & needs, offers no new disaster and reads nothing', async () => {
    const { page, damage, render } = await setup();
    await vi.waitFor(() => expect(page.office()).toBe(office));
    page.choose('disaster');
    const text = render();
    expect(text).toContain('your account cannot open it');
    expect(text).not.toContain('Open Damage & needs');
    expect(page.problem()).toBe('Choose which disaster the operation is for.');
    expect(damage.events).not.toHaveBeenCalled();
  });
});

describe('New relief operation: families still to collect (19 Dec 2026)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('counts them 20 a page, the most the server lists, so the count is not refused', async () => {
    const row: CurrentRoundRow = {
      program: { key: 'tulong_food', label: 'Food / Relief Assistance' },
      cycleId: '00000000-0000-4000-8000-0000000000c1',
      label: 'Regular relief, Dec 2026–Mar 2027',
      opens_at: '2026-12-01T00:00:00Z',
      closes_at: '2027-03-01T00:00:00Z',
      office_id: office,
      open: true,
      canMove: true,
    };
    const { page, intakes, render } = await setup({ rows: [row] });
    await vi.waitFor(() => expect(page.waitingPacks()).toBe(0));
    expect(intakes.queue).toHaveBeenCalled();
    expect(intakes.queue.mock.calls.every(([q]) => q.stage === 'approved' && q.limit <= 20 && q.program_key === 'tulong_food')).toBe(true);
    page.choose('regular');
    expect(render()).not.toContain('could not be counted');
  });
});

describe('Choosing the programs that move (Ella, 22 Dec 2026)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });
  const row = (key: string, label: string): CurrentRoundRow => ({
    program: { key, label },
    cycleId: '00000000-0000-4000-8000-0000000000c1',
    label: 'Regular relief, Dec 2026–Mar 2027',
    opens_at: '2026-12-01T00:00:00Z',
    closes_at: '2027-03-01T00:00:00Z',
    office_id: office,
    open: true,
    canMove: true,
  });

  it('ticks every program to start, and moves only the ones left ticked', async () => {
    const { page, intakes, render, el } = await setup({
      rows: [row('tulong_food', 'Food / Relief Assistance'), row('tulong_hygiene', 'Hygiene kits')],
    });
    await vi.waitFor(() => expect(page.waitingPacks()).toBe(0));
    page.choose('regular');
    let text = render();
    expect(text).toContain('Programs that move to it');
    expect(text).toContain('Now in Regular relief, Dec 2026–Mar 2027');
    expect(text).not.toContain('A saved draft doesn’t remember');
    expect(page.moving().map((p) => p.program.key)).toEqual(['tulong_food', 'tulong_hygiene']);
    // A tester's screenshot showed one unticked: each box is ticked in the page itself before anyone clicks.
    const boxes = [...el.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name^="move-"]')];
    expect(boxes.map((b) => [b.name, b.checked])).toEqual([
      ['move-tulong_food', true],
      ['move-tulong_hygiene', true],
    ]);
    expect(
      [...el.querySelectorAll('label.pick')]
        .filter((l) => l.querySelector('input[type="checkbox"]'))
        .every((l) => l.classList.contains('on')),
    ).toBe(true);

    intakes.queue.mockClear();
    page.toggleProgram('tulong_hygiene', false);
    await vi.waitFor(() => expect(page.waitingPacks()).toBe(0));
    expect(intakes.queue).toHaveBeenCalled();
    expect(intakes.queue.mock.calls.every(([q]) => q.program_key === 'tulong_food')).toBe(true);
    expect(page.programNames()).toBe('Food / Relief Assistance');
    text = render();
    expect(text).toContain('Ticked programs take new requests in the new operation.');

    const init = vi.spyOn(ReliefRuleModel.prototype, 'initialize').mockRejectedValue(new Error('stop here'));
    await page.start();
    expect(init.mock.calls.map((c) => c[1])).toEqual(['tulong_food']);
  });

  it('matrix G G3.6: Start asks first when it moves a program out of the operation giving it, naming that operation', async () => {
    const { page, render, api } = await setup({ rows: [row('tulong_food', 'Food / Relief Assistance')] });
    await vi.waitFor(() => expect(page.waitingPacks()).toBe(0));
    page.choose('regular');
    page.askStart();
    const text = render();
    expect(page.confirming()).toBe(true);
    expect(text).toContain('Regular relief, Dec 2026–Mar 2027 stops taking new requests for Food / Relief Assistance');
    expect(api.createCycle).not.toHaveBeenCalled();
    page.confirming.set(false);
    // Nothing moves: no question.
    page.toggleProgram('tulong_food', false);
    const init = vi.spyOn(ReliefRuleModel.prototype, 'initialize');
    page.askStart();
    expect(page.confirming()).toBe(false);
    await vi.waitFor(() => expect(api.createCycle).toHaveBeenCalled());
    expect(init).not.toHaveBeenCalled();
  });

  it('says so in Review when no program is ticked', async () => {
    const { page, el, render } = await setup({ rows: [row('tulong_food', 'Food / Relief Assistance')], stageC: true });
    await vi.waitFor(() => expect(page.waitingPacks()).toBe(0));
    page.choose('regular');
    page.toggleProgram('tulong_food', false);
    render();
    expect(page.moving()).toEqual([]);
    [...el.querySelectorAll<HTMLAnchorElement>('app-page-parts .steps a')].find((a) => a.textContent?.includes('Review'))?.click();
    await vi.waitFor(() => expect(render()).toContain('None ticked: each program stays in its operation'));
    expect(render()).not.toContain('families are approved');
  });
});

describe('New relief operation in steps, with a distribution plan (relief stage C, 21 Dec 2026)', () => {
  afterEach(() => TestBed.resetTestingModule());
  const planned = (page: ReliefNextRoundPage, q: string, barangay = TAWAD) =>
    page.rows.set([
      {
        id: '00000000-0000-4000-8000-0000000000d1',
        barangay_id: barangay,
        warehouse_id: W_A,
        item_id: ITEM,
        planned_quantity: q,
        from: '2026-12-22',
        to: '',
      },
    ]);

  it('keeps the one-card form, sending no draft or plan, on a server without stage C', async () => {
    const { page, api, render } = await setup();
    await vi.waitFor(() => expect(page.office()).toBe(office));
    page.choose('regular');
    const text = render();
    expect(page.stageC()).toBe(false);
    expect(text).not.toContain('Where goods come from');
    expect(text).toContain('Start the operation');
    await page.start();
    expect(api.createCycle.mock.calls[0]![0].data).not.toHaveProperty('draft');
    expect(api.createCycle.mock.calls[0]![0].data).not.toHaveProperty('sites');
  });

  it('shows Details, Where goods come from and Review, with the stock free to give in each warehouse', async () => {
    const { page, render, stock, el } = await setup({ stageC: true });
    await vi.waitFor(() => expect(page.stageC()).toBe(true));
    await vi.waitFor(() => expect(page.office()).toBe(office));
    page.choose('regular');
    render();
    await vi.waitFor(() => expect(page.plan.giveable()?.size).toBe(1));
    planned(page, '150');
    const text = render();
    expect(text).toContain('Where goods come from');
    expect(text).toContain('Review');
    expect(text).not.toContain('Save as a draft');
    const review = [...el.querySelectorAll<HTMLAnchorElement>('app-page-parts .steps a')].find((a) => a.textContent?.includes('Review'));
    review!.click();
    await vi.waitFor(() => expect(render()).toContain('Save as a draft'));
    expect(el.querySelector('app-page-parts .pager')?.textContent).toContain('Start the operation');
    // Every page of the warehouse's batches is read (readAllLots: warehouse, item, cursor, signal).
    expect(stock.inventory).toHaveBeenCalledWith(W_A, undefined, undefined, undefined);
    expect(page.planProblem()).toBe('');
    expect(page.planLines()).toEqual(['Tawad: 150 packs of Family food pack from Sample warehouse A, 22 Dec 2026']);
  });

  it('holds a plan that asks for more than the warehouse can give, and says how much is free', async () => {
    const { page, api } = await setup({ stageC: true, free: '50' });
    await vi.waitFor(() => expect(page.stageC()).toBe(true));
    await vi.waitFor(() => expect(page.office()).toBe(office));
    page.choose('regular');
    await vi.waitFor(() => expect(page.plan.giveable()).not.toBeNull());
    planned(page, '60');
    expect(page.planProblem()).toBe(
      'Sample warehouse A has 50 packs of Family food pack free to give, and the plan asks for 60. Lower the quantities or choose another warehouse.',
    );
    expect(await page.leave(true, 'Where goods come from')).toBe(false);
    expect(await page.leave(false, 'Where goods come from')).toBe(true);
    await page.start(true);
    expect(api.createCycle).not.toHaveBeenCalled();
  });

  it('saves a draft with its plan and moves no program; the server words a short plan', async () => {
    const { page, api, render } = await setup({ stageC: true });
    await vi.waitFor(() => expect(page.stageC()).toBe(true));
    await vi.waitFor(() => expect(page.office()).toBe(office));
    page.choose('regular');
    await vi.waitFor(() => expect(page.plan.giveable()).not.toBeNull());
    planned(page, '150');
    await page.start(true);
    const data = api.createCycle.mock.calls[0]![0].data as unknown as Record<string, unknown>;
    expect(data).toMatchObject({
      office_id: office,
      draft: true,
      sites: [{ barangay_id: TAWAD, warehouse_id: W_A, item_id: ITEM, planned_quantity: '150' }],
    });
    expect(page.done()).toMatchObject({ draft: true, plan: '1 barangay' });
    expect(render()).toContain('Draft saved');
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toContainEqual(expect.stringContaining('is saved as a draft. It isn’t started yet.'));

    TestBed.resetTestingModule();
    const again = await setup({ stageC: true });
    await vi.waitFor(() => expect(again.page.stageC()).toBe(true));
    await vi.waitFor(() => expect(again.page.office()).toBe(office));
    again.page.choose('regular');
    await vi.waitFor(() => expect(again.page.plan.giveable()).not.toBeNull());
    planned(again.page, '150');
    again.api.createCycle.mockRejectedValueOnce(
      new ApiError(409, 'RELIEF_SITE_SHORT', 'short', { warehouse_id: W_A, item_id: ITEM, planned: '150', giveable: '120', site_ids: [] }),
    );
    await again.page.start();
    expect(again.page.error()).toBe(
      'Sample warehouse A has only 120 packs of Family food pack free to give, and the plan asks for 150. Lower the quantities or choose another warehouse.',
    );
  });

  /** A draft as the server has it; its check day is its closing date, as the portal starts one. */
  const draft = {
    id: '00000000-0000-4000-8000-0000000000dd',
    version: 3,
    created_at: '2026-12-21T00:00:00Z',
    updated_at: '2026-12-21T00:00:00Z',
    office_id: office,
    code: 'SAMPLE-2026-12-D',
    name: 'Sample draft operation',
    opens_at: '2026-12-22T00:00:00.000Z',
    closes_at: '2027-03-22T00:00:00.000Z',
    event_id: null,
    active: true,
    kind: 'regular',
    provenance: { source: 'Sample (synthetic)', checked_at: '2026-12-21T00:00:00Z', expires_at: '2027-03-22T00:00:00Z' },
    status: 'draft',
    draft: true,
    sites: [
      {
        id: '00000000-0000-4000-8000-0000000000d1',
        barangay_id: BARA,
        warehouse_id: W_A,
        item_id: ITEM,
        planned_quantity: '40',
        starts_at: null,
        ends_at: null,
      },
    ],
  } as ReliefCycle;

  it('finishes a draft: fills the steps from it and starts it by editing, keeping its code', async () => {
    const { page, api } = await setup({ draft });
    await vi.waitFor(() => expect(page.draftOf()?.id).toBe(draft.id));
    expect(page.name()).toBe('Sample draft operation');
    expect(page.rows()[0]).toMatchObject({ barangay_id: BARA, planned_quantity: '40' });
    await vi.waitFor(() => expect(page.plan.giveable()).not.toBeNull());
    await page.start();
    expect(api.createCycle).not.toHaveBeenCalled();
    expect(api.editCycle).toHaveBeenCalledTimes(1);
    const [id, body] = api.editCycle.mock.calls[0]! as unknown as [string, { expected_version: number; data: Record<string, unknown> }];
    expect(id).toBe(draft.id);
    expect(body.expected_version).toBe(3);
    expect(body.data).toMatchObject({ code: 'SAMPLE-2026-12-D', draft: false, sites: [{ barangay_id: BARA, planned_quantity: '40' }] });
    expect(page.done()).toMatchObject({ draft: false });
  });

  it('says a saved draft forgets which programs were unticked, before it is started (25 Dec 2026)', async () => {
    const { page, render } = await setup({
      draft,
      rows: [
        {
          program: { key: 'tulong_food', label: 'Food / Relief Assistance' },
          cycleId: '00000000-0000-4000-8000-0000000000c1',
          label: 'Regular relief, Dec 2026–Mar 2027',
          opens_at: '2026-12-01T00:00:00Z',
          closes_at: '2027-03-01T00:00:00Z',
          office_id: office,
          open: true,
          canMove: true,
        },
      ],
    });
    await vi.waitFor(() => expect(page.draftOf()?.id).toBe(draft.id));
    await vi.waitFor(() =>
      expect(render()).toContain('A saved draft doesn’t remember what you unticked: untick again the programs that stay where they are.'),
    );
  });

  it('a draft whose closing date is moved later can still be started, and approves until the new date (25 Dec 2026)', async () => {
    const { page, api } = await setup({ draft });
    await vi.waitFor(() => expect(page.draftOf()?.id).toBe(draft.id));
    await vi.waitFor(() => expect(page.plan.giveable()).not.toBeNull());
    page.closes.set('2027-05-30T00:00:00.000Z');
    await page.start();
    const [, body] = api.editCycle.mock.calls[0]! as unknown as [string, { data: Record<string, unknown> }];
    expect(body.data).toMatchObject({
      closes_at: '2027-05-30T00:00:00.000Z',
      provenance: { ...draft.provenance, expires_at: '2027-05-30T00:00:00.000Z' },
    });
  });
});

describe('Desk check X3 (25 Dec 2026): Start pressed again after a lost answer never makes a second operation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });
  const lost = () => new ApiError(0, 'NETWORK', 'Network error');
  /** The page with Start pressed once and its answer lost. */
  const cutOff = async () => {
    const s = await setup();
    await vi.waitFor(() => expect(s.page.office()).toBe(office));
    s.page.choose('regular');
    s.api.createCycle.mockRejectedValueOnce(lost());
    await s.page.start();
    expect(s.page.done()).toBeNull();
    expect(s.page.error()).toContain('this operation may already be made');
    return { ...s, sent: s.api.createCycle.mock.calls[0]![0] };
  };

  it('carries on with the operation that was made, read by its reference', async () => {
    const { page, api, sent } = await cutOff();
    api.cycle.mockResolvedValueOnce({ id: sent.client_uuid, version: 1, ...sent.data });
    await page.start();
    expect(api.cycle).toHaveBeenCalledWith(sent.client_uuid);
    expect(api.createCycle).toHaveBeenCalledTimes(1);
    expect(page.done()).toMatchObject({ id: sent.client_uuid });
    expect(page.error()).toBe('');
  });

  it('sends the very same request again when it wasn’t made', async () => {
    const { page, api, sent } = await cutOff();
    api.cycle.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'x'));
    await page.start();
    expect(api.createCycle).toHaveBeenCalledTimes(2);
    expect(api.createCycle.mock.calls[1]![0]).toEqual(sent);
    expect(page.done()).toMatchObject({ id: sent.client_uuid });
  });

  it('saves details changed since on that same operation', async () => {
    const { page, api, sent } = await cutOff();
    api.cycle.mockResolvedValueOnce({ id: sent.client_uuid, version: 1, ...sent.data });
    page.name.set('Sample relief, second name');
    await page.start();
    expect(api.createCycle).toHaveBeenCalledTimes(1);
    expect(api.editCycle).toHaveBeenCalledWith(
      sent.client_uuid,
      expect.objectContaining({ expected_version: 1, data: expect.objectContaining({ name: 'Sample relief, second name' }) }),
    );
    expect(page.done()).toMatchObject({ id: sent.client_uuid, name: 'Sample relief, second name' });
  });

  it('asks before leaving while it isn’t clear, and a definite no starts a new request', async () => {
    const { page, api, sent } = await cutOff();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(page.leavePage()).toBe(false);
    expect(ask.mock.calls[0]![0]).toContain('it never makes a second one');
    api.cycle.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'x'));
    api.createCycle.mockRejectedValueOnce(new ApiError(422, 'RELIEF_CYCLE_WINDOW', 'Cycle closing must follow opening'));
    await page.start();
    expect(page.done()).toBeNull();
    await page.start();
    expect(api.createCycle).toHaveBeenCalledTimes(3);
    expect(api.createCycle.mock.calls[2]![0].client_uuid).not.toBe(sent.client_uuid);
  });
});

describe('Leaving New operation mid-step (end-to-end run, 22 Dec 2026)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('asks before a reload once a kind or plan is in, and not after the operation is made', async () => {
    const { page } = await setup({ stageC: true });
    await vi.waitFor(() => expect(page.office()).toBe(office));
    const asks = () => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(asks()).toBe(false);
    page.choose('regular');
    expect(page.name()).not.toBe('');
    expect(asks()).toBe(true);
    page.done.set({
      id: 'op-1',
      name: page.name(),
      kind: 'regular',
      opens: '',
      closes: '',
      programs: '',
      draft: false,
      later: false,
      plan: '',
    });
    expect(asks()).toBe(false);
  });

  // Review (25 Dec 2026): Back asked "isn’t started or saved… discard it?" on a saved draft opened as it was, and on a
  // page whose name the disaster's link filled in.
  const asks = () => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  };
  it('a saved draft opened and left as it is leaves without asking; a change to its plan or name asks, naming the draft', async () => {
    const draft = {
      id: '00000000-0000-4000-8000-0000000000dd',
      version: 3,
      created_at: '2026-12-21T00:00:00Z',
      updated_at: '2026-12-21T00:00:00Z',
      office_id: office,
      code: 'SAMPLE-2026-12-D',
      name: 'Sample draft operation',
      opens_at: '2026-12-22T00:00:00.000Z',
      closes_at: '2027-03-22T00:00:00.000Z',
      event_id: null,
      active: true,
      kind: 'regular',
      provenance: { source: 'Sample (synthetic)', checked_at: '2026-12-21T00:00:00Z', expires_at: '2027-03-22T00:00:00Z' },
      status: 'draft',
      draft: true,
      sites: [
        {
          id: '00000000-0000-4000-8000-0000000000d1',
          barangay_id: BARA,
          warehouse_id: W_A,
          item_id: ITEM,
          planned_quantity: '40',
          starts_at: null,
          ends_at: null,
        },
      ],
    } as ReliefCycle;
    const { page } = await setup({ draft });
    await vi.waitFor(() => expect(page.draftOf()?.id).toBe(draft.id));
    await vi.waitFor(() => expect(page.plan.giveable()).not.toBeNull());
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(page.unsaved()).toBe(false);
    expect(page.leavePage()).toBe(true);
    expect(asks()).toBe(false);
    expect(ask).not.toHaveBeenCalled();
    // A quantity changed in the plan: Back asks, naming the draft.
    page.rows.update((rows) => rows.map((r) => ({ ...r, planned_quantity: '60' })));
    expect(page.leavePage()).toBe(false);
    expect(ask.mock.calls[0]![0]).toBe('Your changes to Sample draft operation aren’t saved. Leave this page and discard them?');
    expect(asks()).toBe(true);
    // Put back as it was, nothing is left to lose; a new name is.
    page.rows.update((rows) => rows.map((r) => ({ ...r, planned_quantity: '40' })));
    expect(page.unsaved()).toBe(false);
    page.name.set('Sample draft operation, renamed');
    expect(page.unsaved()).toBe(true);
  });
  it('a page opened from a disaster’s link, its name filled in, leaves without asking; a name typed or a choice made asks', async () => {
    const ben = damageEvent('00000000-0000-4000-8000-0000000000e4', 'Typhoon Ben', '2026-11-20');
    const { page } = await setup({ who: recorder(), events: [ben], query: { kind: 'disaster', event: ben.id } });
    await vi.waitFor(() => expect(page.disaster()).toBe(ben.id));
    expect(page.name()).toMatch(/^Typhoon Ben relief, /);
    const filled = page.name();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    expect(page.leavePage()).toBe(true);
    expect(asks()).toBe(false);
    expect(ask).not.toHaveBeenCalled();
    page.name.set('Sample: Typhoon Ben relief for Tawad');
    expect(page.leavePage()).toBe(true);
    expect(ask.mock.calls[0]![0]).toBe('The new operation isn’t started or saved. Leave this page and discard it?');
    // The name as it was filled in, but another opening time chosen: that counts too.
    page.name.set(filled);
    expect(page.unsaved()).toBe(false);
    page.setTime('opens', '2026-12-26T08:00');
    expect(page.unsaved()).toBe(true);
  });
});

describe('Matrix S S7.11 (25 Dec 2026): a start left part way never leaves a program half moved unseen', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });
  const row = (key: string, label: string): CurrentRoundRow => ({
    program: { key, label },
    cycleId: '00000000-0000-4000-8000-0000000000c1',
    label: 'El Niño drought relief, first round',
    opens_at: '2026-12-01T00:00:00Z',
    closes_at: '2027-12-01T00:00:00Z',
    office_id: office,
    open: true,
    canMove: true,
  });
  const HASH = 'a'.repeat(64);
  const head = (cycle: string) => ({
    id: 'head',
    version: 3,
    draft: { version: 2, form: { cycle_id: cycle }, preview: { material_hash: HASH } },
  });

  it('the route asks before leaving New operation', () => {
    const shell = routes.find((r) => r.path === '' && r.children)!;
    const own = shell.children!.find((r) => r.path === 'sakuna/relief-and-logistics/next-round' && r.canMatch?.includes(apiMode))!;
    expect(own.canDeactivate).toEqual([leaveNextRound]);
  });

  it('asks before leaving while Start runs, naming the step still to do; a reload asks too', async () => {
    const { page } = await setup({ rows: [row('tulong_food', 'Food / Relief Assistance')] });
    await vi.waitFor(() => expect(page.waitingPacks()).toBe(0));
    page.choose('regular');
    page.name.set('El Niño drought relief, January round');
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    page.busy.set(true);
    page.progress.set([
      { label: 'Make the new operation', done: true },
      { label: 'Move Food / Relief Assistance', done: false },
    ]);
    expect(page.leavePage()).toBe(false);
    expect(ask.mock.calls[0]![0]).toBe(
      'Starting El Niño drought relief, January round isn’t finished (still to do: Move Food / Relief Assistance). If you leave now, a program can be left half moved and take no requests. Leave anyway?',
    );
    expect(TestBed.runInInjectionContext(() => leaveNextRound(page, null!, null!, null!))).toBe(false);
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    page.busy.set(false);
    ask.mockClear().mockReturnValue(true);
    expect(page.leavePage()).toBe(true);
    expect(ask.mock.calls[0]![0]).toBe('The new operation isn’t started or saved. Leave this page and discard it?');
    ask.mockClear();
    page.done.set({
      id: 'op-1',
      name: page.name(),
      kind: 'regular',
      opens: '',
      closes: '',
      programs: '',
      draft: false,
      later: false,
      plan: '',
    });
    expect(page.leavePage()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it('says to stay on the page while the steps run', async () => {
    const { page, render } = await setup({ rows: [row('tulong_food', 'Food / Relief Assistance')] });
    await vi.waitFor(() => expect(page.waitingPacks()).toBe(0));
    page.choose('regular');
    page.busy.set(true);
    page.progress.set([{ label: 'Make the new operation', done: false }]);
    expect(render()).toContain('Stay on this page until every step has a tick.');
  });

  it('checks a change left unconfirmed first, publishes an allowance already saved with the new operation without saving it again, and says started before reading the programs again', async () => {
    const { page, api, current } = await setup({ rows: [row('tulong_food', 'Food / Relief Assistance')] });
    await vi.waitFor(() => expect(page.waitingPacks()).toBe(0));
    page.choose('regular');
    api.createCycle.mockImplementationOnce(async (b) => ({ id: 'round-new', ...b.data }));
    vi.spyOn(ReliefRuleModel.prototype, 'initialize').mockImplementation(async function (this: ReliefRuleModel) {
      this.pending.set({ program_key: 'tulong_food' } as never);
      this.context.set({ head: head('round-new') } as never);
    });
    const recover = vi.spyOn(ReliefRuleModel.prototype, 'recover').mockImplementation(async function (this: ReliefRuleModel) {
      this.pending.set(null);
      return true;
    });
    const save = vi.spyOn(ReliefRuleModel.prototype, 'save');
    const publish = vi.spyOn(ReliefRuleModel.prototype, 'publish').mockResolvedValue(true);
    current.load.mockClear();
    let doneWhenRead: unknown = 'not read';
    current.load.mockImplementation(async () => void (doneWhenRead = page.done()));
    await page.start();
    expect(recover).toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledWith(3, 2, HASH);
    expect(page.done()).toMatchObject({ id: 'round-new', programs: 'Food / Relief Assistance', draft: false });
    // Where the programs give relief was just changed, so an older answer is not kept when this read fails.
    expect(current.load).toHaveBeenCalledWith(true, true);
    expect(doneWhenRead).toMatchObject({ id: 'round-new' });
  });

  it('on a server that moves a program in one step, moves each in one call, saving and publishing nothing apart', async () => {
    const { page, api } = await setup({ rows: [row('tulong_food', 'Food / Relief Assistance')] });
    await vi.waitFor(() => expect(page.waitingPacks()).toBe(0));
    page.choose('regular');
    api.createCycle.mockImplementationOnce(async (b) => ({ id: 'round-new', ...b.data }));
    vi.spyOn(ReliefRuleModel.prototype, 'initialize').mockImplementation(async function (this: ReliefRuleModel) {
      this.context.set({ head: head('round-1'), draft_pending: null } as never);
    });
    vi.spyOn(ReliefRuleModel.prototype, 'canMoveInOneStep').mockReturnValue(true);
    const move = vi.spyOn(ReliefRuleModel.prototype, 'move').mockResolvedValue(true);
    const save = vi.spyOn(ReliefRuleModel.prototype, 'save');
    const publish = vi.spyOn(ReliefRuleModel.prototype, 'publish');
    await page.start();
    expect(move).toHaveBeenCalledWith('round-new');
    expect(save).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(page.done()).toMatchObject({ id: 'round-new', programs: 'Food / Relief Assistance' });
    expect(page.progress().every((p) => p.done)).toBe(true);
  });

  it.each([1, 2])(
    'a new disaster, and program %i can’t be moved: Start again carries on with the same operation and its own code',
    async (stops) => {
      const { page, api, damage } = await setup({
        who: recorder(),
        rows: [row('tulong_food', 'Food / Relief Assistance'), row('tulong_hygiene', 'Hygiene kits')],
      });
      await vi.waitFor(() => expect(page.waitingPacks()).toBe(0));
      page.choose('disaster');
      await vi.waitFor(() => expect(page.disasters()).toEqual([]));
      page.setNewEvent({ ...page.newEvent(), name: 'Bagyong Sample', hazard: 'typhoon' });
      vi.spyOn(ReliefRuleModel.prototype, 'initialize').mockImplementation(async function (this: ReliefRuleModel) {
        this.context.set({ head: head('round-1'), draft_pending: null } as never);
      });
      vi.spyOn(ReliefRuleModel.prototype, 'canMoveInOneStep').mockReturnValue(true);
      const move = vi.spyOn(ReliefRuleModel.prototype, 'move').mockResolvedValue(true);
      for (let i = 1; i < stops; i++) move.mockResolvedValueOnce(true);
      move.mockResolvedValueOnce(false);
      await page.start();
      expect(page.done()).toBeNull();
      const made = api.createCycle.mock.calls[0]![0] as unknown as { client_uuid: string; data: { code: string } };
      expect(made.data.code).toMatch(/^TYPHOON-/);
      // The disaster just recorded is the chosen one now.
      expect(page.disaster()).toBe(newEvent);
      expect(page.newDisaster()).toBe(false);
      await page.start();
      expect(page.error()).toBe('');
      expect(page.done()).toMatchObject({ id: made.client_uuid });
      expect(damage.createEvent).toHaveBeenCalledTimes(1);
      expect(api.createCycle).toHaveBeenCalledTimes(1);
      expect(api.editCycle).not.toHaveBeenCalled();
      // A detail changed before the third press would be saved on it with the same code, never DISASTER-.
      expect(page['disasterHazards']().get(newEvent)).toBe('typhoon');
    },
  );

  it('a refused one-step move names the program and the change waiting, in plain words', async () => {
    const { page } = await setup({ rows: [row('tulong_food', 'Food / Relief Assistance')] });
    await vi.waitFor(() => expect(page.waitingPacks()).toBe(0));
    page.choose('regular');
    vi.spyOn(ReliefRuleModel.prototype, 'initialize').mockImplementation(async function (this: ReliefRuleModel) {
      this.context.set({ head: head('round-1'), draft_pending: null } as never);
    });
    vi.spyOn(ReliefRuleModel.prototype, 'canMoveInOneStep').mockReturnValue(true);
    vi.spyOn(ReliefRuleModel.prototype, 'move').mockImplementation(async function (this: ReliefRuleModel) {
      this.error.set(
        "A change to what families get is saved but not published. Open the program's allowance, publish the change or put it back, then try again.",
      );
      return false;
    });
    await page.start();
    expect(page.done()).toBeNull();
    expect(page.error()).toBe(
      "Food / Relief Assistance: A change to what families get is saved but not published. Open the program's allowance, publish the change or put it back, then try again.",
    );
  });

  it('stops with the way to check it when a change left unconfirmed can’t be confirmed, saving and publishing nothing', async () => {
    const { page } = await setup({ rows: [row('tulong_food', 'Food / Relief Assistance')] });
    await vi.waitFor(() => expect(page.waitingPacks()).toBe(0));
    page.choose('regular');
    vi.spyOn(ReliefRuleModel.prototype, 'initialize').mockImplementation(async function (this: ReliefRuleModel) {
      this.pending.set({ program_key: 'tulong_food' } as never);
      this.context.set({ head: head('other') } as never);
    });
    vi.spyOn(ReliefRuleModel.prototype, 'recover').mockResolvedValue(false);
    const save = vi.spyOn(ReliefRuleModel.prototype, 'save');
    const publish = vi.spyOn(ReliefRuleModel.prototype, 'publish');
    await page.start();
    expect(save).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(page.done()).toBeNull();
    expect(page.error()).toBe(
      'Food / Relief Assistance: your last change to its allowance could not be confirmed yet. Try again in a moment. If this stays, open its allowance and choose Check if it was saved.',
    );
  });

  /** 30 Dec 2026: the unconfirmed change was in another program, and the page said to check this one, which had nothing to check. */
  it('checks the program whose change is unconfirmed before it moves this one, and names it when that can’t be confirmed', async () => {
    const { page, api } = await setup({ rows: [row('tulong_food', 'Food / Relief Assistance')] });
    await vi.waitFor(() => expect(page.waitingPacks()).toBe(0));
    page.choose('regular');
    api.createCycle.mockImplementation(async (b) => ({ id: 'round-new', ...b.data }));
    const asked: string[] = [],
      checked: string[] = [];
    let waits = true,
      key = '';
    vi.spyOn(ReliefRuleModel.prototype, 'initialize').mockImplementation(async function (this: ReliefRuleModel, _: string, k = '') {
      asked.push((key = k));
      this.pending.set(waits ? ({ program_key: 'hygiene_kits' } as never) : null);
      this.context.set({ head: head('round-1'), draft_pending: null } as never);
    });
    const recover = vi.spyOn(ReliefRuleModel.prototype, 'recover').mockImplementation(async () => {
      checked.push(key);
      return false;
    });
    vi.spyOn(ReliefRuleModel.prototype, 'canMoveInOneStep').mockReturnValue(true);
    const move = vi.spyOn(ReliefRuleModel.prototype, 'move').mockResolvedValue(true);
    await page.start();
    expect([asked, checked]).toEqual([['tulong_food', 'hygiene_kits', 'tulong_food'], ['hygiene_kits']]);
    expect(move).not.toHaveBeenCalled();
    expect(page.error()).toBe(
      'Another program: your last change to its allowance could not be confirmed yet. Try again in a moment. If this stays, open its allowance and choose Check if it was saved.',
    );
    // The check finds it: the program moves.
    recover.mockImplementation(async function (this: ReliefRuleModel) {
      waits = false;
      this.pending.set(null);
      return true;
    });
    await page.start();
    expect(move).toHaveBeenCalledWith('round-new');
    expect(page.error()).toBe('');
  });

  it('says a program left half moved by an earlier start, with Finish the move', async () => {
    const summaries: ProgramRuleSummary[] = [
      {
        key: 'tulong_food',
        label: 'Food / Relief Assistance',
        state: 'published',
        summary: '',
        cycleId: 'round-1',
        unfinished: {
          cycleId: 'round-2',
          cycleLabel: 'El Niño drought relief, January round',
          fromId: 'round-1',
          fromLabel: 'El Niño drought relief, first round',
          fromOpen: true,
          savedAt: '2026-12-24T16:33:05Z',
          move: true,
          publishable: true,
        },
      },
    ];
    const { render, el } = await setup({ rows: [row('tulong_food', 'Food / Relief Assistance')], summaries });
    const text = render();
    expect(text).toContain('Food / Relief Assistance didn’t finish moving to El Niño drought relief, January round.');
    expect(text).toContain('so new requests still go into El Niño drought relief, first round.');
    expect([...el.querySelectorAll('button')].some((b) => b.textContent!.trim() === 'Finish the move')).toBe(true);
  });
});
