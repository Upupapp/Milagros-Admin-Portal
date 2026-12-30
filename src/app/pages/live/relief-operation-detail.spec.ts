import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { AccessService, type Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { shownFrom } from '../../core/dates';
import { ReliefApi, type ReliefCloseImpact, type ReliefCycle, type ReliefPlanRead } from '../../core/relief-api';
import { CurrentRound, type CurrentRoundRow } from '../../core/relief-current-round';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefListsApi } from '../../core/relief-lists-api';
import { DisastersApi } from '../../core/disasters-api';
import { ReliefStockApi } from '../../core/relief-stock-api';
import type { ProgramRuleSummary } from '../../core/relief-program-summary';
import { Toasts } from '../../core/toast';
import { until } from '../../../testing/until';
import { ReliefOperationDetailPage } from './relief-operation-detail';

const id = '00000000-0000-4000-8000-0000000000c1';
const person = (actions: string[]): Person => ({
  id: 'staff-person',
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
const cycle = (over: Partial<ReliefCycle> = {}): ReliefCycle =>
  ({
    id,
    version: 1,
    office_id: 'office',
    code: 'SAMPLE-OP-1',
    name: 'Sample relief operation (synthetic)',
    opens_at: '2026-12-01T00:00:00+08:00',
    closes_at: '2027-03-01T00:00:00+08:00',
    event_id: null,
    active: true,
    kind: 'regular',
    closed_at: null,
    close_reason: null,
    provenance: { source: 'Sample', checked_at: '2026-12-01T00:00:00Z', expires_at: '2027-12-01T00:00:00Z' },
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...over,
  }) as ReliefCycle;
const impact: ReliefCloseImpact = {
  cycle_id: id,
  open: true,
  programs: [],
  approved: 3,
  under_review: 2,
  waiting: 1,
  server_time: '2026-12-21T00:00:00Z',
};
const round = (label: string, cycleId = id, canMove = true): CurrentRoundRow => ({
  program: { key: label, label },
  cycleId,
  label: 'Sample relief operation (synthetic)',
  opens_at: '2026-12-01T00:00:00Z',
  closes_at: '2027-03-01T00:00:00Z',
  office_id: 'office',
  open: true,
  canMove,
});
const summary = (key: string, over: Partial<ProgramRuleSummary> = {}): ProgramRuleSummary => ({
  key,
  label: key,
  state: 'published',
  summary: '1 pack of Family food pack per family, every 7 days',
  cycleId: id,
  canMove: true,
  hasRule: true,
  ...over,
});

const W_A = '00000000-0000-4000-8000-00000000000a',
  ITEM = '00000000-0000-4000-8000-0000000000f1',
  TAWAD = '00000000-0000-4000-8000-0000000000b1',
  BARA = '00000000-0000-4000-8000-0000000000b2';
const site = (barangay_id: string, planned_quantity: string) => ({
  id: crypto.randomUUID(),
  barangay_id,
  warehouse_id: W_A,
  item_id: ITEM,
  planned_quantity,
  starts_at: null,
  ends_at: null,
});
const planRead = (giveable: string, tawad: Partial<ReliefPlanRead['sites'][number]> = {}): ReliefPlanRead => ({
  cycle_id: id,
  sites: [
    {
      id: 's1',
      barangay_id: TAWAD,
      warehouse_id: W_A,
      item_id: ITEM,
      planned_quantity: '150',
      giveable_now: giveable,
      approved_waiting: 4,
      handed_out: 2,
      handed_out_quantity: '2',
      unit_code: 'pack',
      ...tawad,
    },
    {
      id: 's2',
      barangay_id: BARA,
      warehouse_id: W_A,
      item_id: ITEM,
      planned_quantity: '50',
      giveable_now: giveable,
      approved_waiting: 0,
      handed_out: 0,
      unit_code: 'pack',
    },
  ],
  server_time: '2026-12-21T00:00:00Z',
});

async function setup(
  opts: {
    actions?: string[];
    op?: ReliefCycle;
    impactFails?: boolean;
    plan?: ReliefPlanRead;
    rows?: CurrentRoundRow[];
    summaries?: ProgramRuleSummary[];
    tulong?: boolean;
    handedFails?: boolean;
    cycleFails?: ApiError;
    disasters?: boolean;
    superAdmin?: boolean;
    /** Every relief program was read; false after a failed read. */
    complete?: boolean;
    /** The stock the plan editor reads, and what saving the operation does. */
    stock?: object;
    edit?: (id: string, body: { expected_version: number; client_uuid: string; data: ReliefCycle }) => Promise<ReliefCycle>;
    /** The address's query (`?plan=1`). */
    query?: Record<string, string>;
    /** The warehouses assigned to this person; left out for the Super Admin's "all of them". */
    assigned?: string[];
  } = {},
) {
  const who = { ...person(opts.actions ?? ['View', 'Manage relief catalogue']), superAdmin: !!opts.superAdmin };
  if (opts.disasters) who.tabs['sakuna']!.subs.push('reports-and-executive');
  const disasters = { get: vi.fn().mockResolvedValue({ disaster: { id: 'ev-ben', name: 'Typhoon Ben' } }) };
  if (opts.tulong) who.tabs['tulong'] = { subs: ['programs'], items: {} };
  const queue = opts.handedFails
    ? vi.fn().mockRejectedValue(new ApiError(500, 'INTERNAL', 'x'))
    : vi.fn().mockResolvedValue({
        items: ['f1', 'f2', 'f1'].map((f) => ({ family: { family_id: f }, operation: { id, code: 'X', name: 'X' } })),
        next_cursor: null,
      });
  const edit =
    opts.edit ??
    (async (_id: string, b: { expected_version: number; client_uuid: string; data: ReliefCycle }) =>
      cycle({ ...b.data, version: b.expected_version + 1 }));
  const api = {
    cycle: opts.cycleFails ? vi.fn().mockRejectedValue(opts.cycleFails) : vi.fn().mockResolvedValue(opts.op ?? cycle()),
    closeImpact: opts.impactFails ? vi.fn().mockRejectedValue(new ApiError(500, 'INTERNAL', 'x')) : vi.fn().mockResolvedValue(impact),
    cyclePlan: vi.fn().mockResolvedValue(opts.plan ?? planRead('200')),
    context: vi.fn().mockResolvedValue({
      warehouse_ids: opts.assigned ?? null,
      inventory: {
        warehouses: [{ id: W_A, version: 1, office_id: 'office', name: 'Sample warehouse A', barangay_id: TAWAD }],
        items: [{ id: ITEM, version: 1, office_id: 'office', name: 'Family food pack', unit_code: 'pack', precision: 0, active: true }],
      },
    }),
    barangays: vi.fn().mockResolvedValue([
      { id: TAWAD, name: 'Tawad' },
      { id: BARA, name: 'Bara' },
    ]),
    editCycle: vi.fn(edit),
    archiveCycle: vi.fn(async (_id: string, b: { expected_version: number }, on: boolean) =>
      cycle({ ...(opts.op ?? {}), version: b.expected_version + 1, archived_at: on ? '2026-12-22T01:00:00Z' : null }),
    ),
  };
  const current = {
    rows: signal<CurrentRoundRow[] | null>(opts.rows ?? [round('Sample food packs'), round('Other program', 'other-op')]),
    summaries: signal(opts.summaries ?? []),
    complete: signal(opts.complete ?? true),
    stale: signal(false),
    shownAt: signal<number | null>(null),
    load: vi.fn().mockResolvedValue(undefined),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: convertToParamMap({ id }), queryParamMap: convertToParamMap(opts.query ?? {}) } },
      },
      { provide: AccessService, useValue: { current: signal(who), signedIn: signal({ id: who.id }), viewingAs: signal(null) } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: ReliefApi, useValue: api },
      { provide: ReliefIntakeApi, useValue: { queue } },
      {
        provide: ReliefListsApi,
        useValue: { served: vi.fn().mockResolvedValue([]), lists: vi.fn().mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'x')) },
      },
      { provide: DisastersApi, useValue: disasters },
      { provide: CurrentRound, useValue: current },
      { provide: ReliefStockApi, useValue: opts.stock ?? {} },
    ],
  });
  const fixture = TestBed.createComponent(ReliefOperationDetailPage);
  const el = fixture.nativeElement as HTMLElement;
  const render = () => {
    fixture.detectChanges();
    return el.textContent ?? '';
  };
  await until(
    () => !fixture.componentInstance.busy(),
    () => render(),
  );
  render();
  return { fixture, el, api, render, queue, disasters, current };
}

describe('a relief operation’s own page (redesign brief, 21 Dec 2026)', () => {
  it('edge matrix N22 (24 Dec 2026): a wrong or removed operation link shows Not here with Back to Operations', async () => {
    const gone = await setup({ cycleFails: new ApiError(404, 'NOT_FOUND', 'x') });
    const text = gone.render();
    expect(text).toContain('It may have been removed, or the link may be wrong.');
    expect(text).toContain('Back to Operations');
    expect(text).not.toContain('Try again');
    TestBed.resetTestingModule();
    const down = await setup({ cycleFails: new ApiError(500, 'INTERNAL', 'x') });
    expect(down.render()).toContain('Try again');
  });
  it('FI-32 (matrix G): names its disaster with a link for someone who can open disasters, and opens its own requests', async () => {
    const x = await setup({ op: cycle({ event_id: 'ev-ben', kind: 'disaster' }), disasters: true });
    await until(
      () => !!x.el.querySelector('a[href="/sakuna/disasters/ev-ben"]'),
      () => x.render(),
    );
    expect(x.disasters.get).toHaveBeenCalledWith('ev-ben', expect.anything());
    expect(x.el.querySelector('a[href="/sakuna/disasters/ev-ben"]')!.textContent!.trim()).toBe('Typhoon Ben');
    // The operation's own button, not the relief tabs' Requests tab (that one opens every request).
    const requests = [...x.el.querySelectorAll('.racts a')].find((a) => a.textContent!.trim() === 'Requests')!;
    expect(requests.getAttribute('href')).toBe('/sakuna/relief-and-logistics/needs?cycle_id=' + id + '&stage=all');
    TestBed.resetTestingModule();
    // Without a disaster page to open, the kind stays plain words.
    const plain = await setup({ op: cycle({ event_id: 'ev-ben', kind: 'disaster' }) });
    expect(plain.disasters.get).not.toHaveBeenCalled();
    expect(plain.el.querySelector('a[href="/sakuna/disasters/ev-ben"]')).toBeNull();
  });
  it('shows what it is, the programs giving relief in it, and its requests by stage', async () => {
    const x = await setup();
    const text = x.render();
    expect(x.api.cycle).toHaveBeenCalledWith(id, expect.anything());
    expect(x.el.querySelector('.rhead h2')!.textContent).toBe('Sample relief operation (synthetic)');
    expect(text).toContain('Open');
    expect(text).toContain('SAMPLE-OP-1');
    expect([...x.el.querySelectorAll('.gets li b')].map((b) => b.textContent!.trim())).toEqual(['Sample food packs']);
    const figs = [...x.el.querySelectorAll('.figs dd')].map((d) => d.textContent);
    expect(figs).toEqual(['3', '2', '1']);
    // An older server names no request's operation: no Handed out, nothing asked.
    expect(x.queue).not.toHaveBeenCalled();
  });

  it('says when the relief programs could not be read, instead of None now, and reads them again (25 Dec 2026)', async () => {
    const x = await setup({ rows: [], complete: false, superAdmin: true }),
      gets = x.el.querySelector('section[aria-labelledby="op-programs"]')!;
    expect(gets.textContent).toContain('The relief programs could not all be read, so this can’t show everything families get.');
    expect(gets.textContent).not.toContain('No program gives relief in it yet');
    x.current.load.mockClear();
    [...gets.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Try again')!.click();
    expect(x.current.load.mock.calls).toEqual([[true]]);
  });

  it('D2 (25 Dec 2026): says that no program gives relief in it only to the Super Admin, who is sent every program', async () => {
    const gets = (x: { el: HTMLElement }) => x.el.querySelector('section[aria-labelledby="op-programs"]')!.textContent;
    const own = await setup({ rows: [] });
    expect(gets(own)).toContain('No program you can see gives relief in it yet.');
    TestBed.resetTestingModule();
    const closed = await setup({ rows: [], op: cycle({ active: false, closed_at: '2026-12-20T00:00:00Z' }) });
    expect(gets(closed)).toContain('None you can see.');
    TestBed.resetTestingModule();
    const all = await setup({ rows: [], superAdmin: true });
    expect(gets(all)).toContain('No program gives relief in it yet.');
    TestBed.resetTestingModule();
    // 30 Dec 2026: once it is closed, "None now." is no card of its own; the other one has the whole row.
    const over = await setup({ rows: [], superAdmin: true, op: cycle({ active: false, closed_at: '2026-12-20T00:00:00Z' }) });
    expect(over.el.querySelector('section[aria-labelledby="op-programs"]')).toBeNull();
    expect(over.el.querySelector('.opgrid')!.classList.contains('one')).toBe(true);
  });

  it('shows what families get, with Change only for whoever may change it, and no Open Programs (owner, 22 Dec 2026)', async () => {
    const x = await setup({
      rows: [round('Sample food packs'), round('Sample hygiene kits', id, false)],
      summaries: [
        summary('Sample food packs'),
        summary('Sample hygiene kits', { summary: '1 kit of Hygiene kit per family, once a month', canMove: false }),
      ],
    });
    expect(x.el.querySelector('#op-programs')!.textContent).toBe('What families get');
    const items = [...x.el.querySelectorAll('.gets li')];
    expect(items.map((li) => li.querySelector('.gl')!.textContent!.trim())).toEqual([
      '1 pack of Family food pack per family, every 7 days',
      '1 kit of Hygiene kit per family, once a month',
    ]);
    expect(items[0]!.querySelector('a')!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/program-rules/Sample%20food%20packs');
    expect(items[1]!.querySelector('a')).toBeNull();
    expect(x.render()).not.toContain('Open Programs');
    expect(x.el.querySelector('a[href="/sakuna/relief-and-logistics/program-rules"]')).toBeNull();
    TestBed.resetTestingModule();
    // Matrix S S2.79 (25 Dec 2026): a closed operation offers no Change.
    const closedOp = await setup({
      op: cycle({ active: false, closed_at: '2026-12-24T05:00:00Z' }),
      rows: [round('Sample food packs')],
      summaries: [summary('Sample food packs')],
    });
    expect(closedOp.el.querySelectorAll('.gets li').length).toBe(1);
    expect(closedOp.el.querySelector('.gets li a')).toBeNull();
  });

  it('offers Add a program: the programs giving no relief now that this person may give an allowance, and Tulong › Programs', async () => {
    const summaries = [
      summary('Sample food packs'),
      summary('Sample hygiene kits', { state: 'none', summary: '', cycleId: null, hasRule: false }),
      summary('Sample water', { state: 'none', summary: '', cycleId: null, hasRule: true }),
      summary('Sample not mine', { state: 'none', summary: '', cycleId: null, hasRule: false, canMove: false }),
    ];
    const rows = [round('Sample food packs')];
    const x = await setup({ summaries, rows, tulong: true });
    // Matrix S S7.13 (25 Dec 2026): a real button, not a summary that read as plain text.
    const add = x.el.querySelector('.addp')!;
    const button = add.querySelector('button')!;
    expect(button.textContent!.trim()).toBe('Add a program');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(add.querySelector('#op-add-menu')).toBeNull();
    button.click();
    x.render();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const menu = add.querySelector('#op-add-menu')!;
    expect(menu.textContent).toContain('Its allowance opens with Sample relief operation (synthetic) chosen. Check it, then publish.');
    expect(
      [...menu.querySelectorAll('li')].map((li) => [
        li.querySelector('a')!.textContent!.trim(),
        li.querySelector('small')?.textContent ?? '',
      ]),
    ).toEqual([
      ['Sample hygiene kits', ''],
      ['Sample water', 'not published'],
    ]);
    // The allowance opens with this operation chosen.
    expect(
      menu.querySelector('a[href="/sakuna/relief-and-logistics/program-rules/Sample%20hygiene%20kits?operation=' + id + '"]'),
    ).not.toBeNull();
    expect(
      [...menu.querySelectorAll('a')].find((a) => a.textContent!.includes('Make a new program in Tulong › Programs'))!.getAttribute('href'),
    ).toBe('/tulong/programs');
    // Escape closes the menu.
    add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    x.render();
    expect(add.querySelector('#op-add-menu')).toBeNull();
    TestBed.resetTestingModule();
    // Without Tulong › Programs, no link to it; on a closed operation, nothing to add.
    const noTulong = await setup({ summaries, rows });
    noTulong.el.querySelector<HTMLButtonElement>('.addp button')!.click();
    expect(noTulong.render()).not.toContain('Make a new program');
    TestBed.resetTestingModule();
    const closedOp = await setup({ summaries, rows, tulong: true, op: cycle({ active: false, closed_at: '2026-12-18T05:00:00Z' }) });
    expect(closedOp.el.querySelector('.addp')).toBeNull();
  });

  it('matrix S S7.13 (25 Dec 2026): Add a program lists a program giving relief in another operation of the same office, saying where', async () => {
    const other = (label: string, cycleId: string, over: Partial<CurrentRoundRow> = {}): CurrentRoundRow => ({
      ...round(label, cycleId),
      label: 'Sample operation ' + cycleId,
      ...over,
    });
    const x = await setup({
      rows: [
        round('Sample food packs'),
        other('Sample hygiene kits', 'B'),
        other('Sample rice', 'C', { open: false }),
        other('Sample not mine', 'B', { canMove: false }),
        other('Sample other office', 'D', { office_id: 'another-office' }),
      ],
      summaries: [summary('Sample water', { state: 'none', summary: '', cycleId: null, hasRule: true })],
    });
    x.el.querySelector<HTMLButtonElement>('.addp button')!.click();
    x.render();
    expect(
      [...x.el.querySelectorAll('#op-add-menu li')].map((li) => [
        li.querySelector('a')!.textContent!.trim(),
        li.querySelector('small')?.textContent ?? '',
      ]),
    ).toEqual([
      ['Sample hygiene kits', 'Now in Sample operation B'],
      ['Sample rice', 'Was in Sample operation C (closed)'],
      ['Sample water', 'not published'],
    ]);
  });

  it('matrix S S7.11 (25 Dec 2026): says a program half moved into or out of this operation, and not one moving elsewhere', async () => {
    const half = (fromId: string, cycleId: string) =>
      summary('Sample food packs', {
        unfinished: {
          cycleId,
          cycleLabel: 'Sample operation two',
          fromId,
          fromLabel: 'Sample relief operation (synthetic)',
          fromOpen: true,
          savedAt: '2026-12-24T16:33:05Z',
          move: true,
          publishable: false,
        },
      });
    const x = await setup({ summaries: [half(id, 'round-2')] });
    let text = x.render();
    expect(text).toContain('Sample food packs didn’t finish moving to Sample operation two.');
    expect(text).toContain('so new requests still go into Sample relief operation (synthetic).');
    expect([...x.el.querySelectorAll('a')].some((a) => a.textContent!.trim() === 'Check and publish')).toBe(true);
    TestBed.resetTestingModule();
    const elsewhere = await setup({ summaries: [half('round-a', 'round-b')] });
    text = elsewhere.render();
    expect(text).not.toContain('didn’t finish moving');
  });

  it('counts the families handed out to in it, each once, on a server that names each request’s operation', async () => {
    const x = await setup({ op: cycle({ archived_at: null, status: 'open' }) });
    await until(
      () => [...x.el.querySelectorAll('.figs dd')].length === 4 && x.el.querySelectorAll('.figs dd')[3]!.textContent !== 'Counting…',
      () => x.render(),
    );
    const figs = [...x.el.querySelectorAll('.figs div')].map((d) => [
      d.querySelector('dt')!.textContent,
      d.querySelector('dd')!.textContent,
    ]);
    expect(figs[3]).toEqual(['Handed out', '2']);
    expect(x.queue).toHaveBeenCalledWith(expect.objectContaining({ stage: 'given_out', cycle_id: id, limit: 20 }), expect.anything());
    TestBed.resetTestingModule();
    const failed = await setup({ op: cycle({ archived_at: null, status: 'open' }), handedFails: true });
    await until(
      () => failed.render().includes('Not counted'),
      () => failed.render(),
    );
  });

  it('offers Close operation to catalogue staff, opening the one close form on Operations', async () => {
    const x = await setup();
    const close = [...x.el.querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.textContent!.trim() === 'Close operation')!;
    expect(close.getAttribute('href')).toBe('/sakuna/relief-and-logistics/operations?close=' + id);
    TestBed.resetTestingModule();
    const viewer = await setup({ actions: ['View'] });
    expect([...viewer.el.querySelectorAll('a')].some((a) => a.textContent!.includes('Close operation'))).toBe(false);
  });

  it('says why a closed operation closed, and offers no Close', async () => {
    const x = await setup({
      op: cycle({ active: false, closed_at: '2026-12-18T05:00:00Z', close_reason: 'The flood response has ended' }),
    });
    const text = x.render();
    expect(text).toContain('Closed');
    expect(text).toContain('The flood response has ended');
    expect(text).not.toContain('Close operation');
  });

  it('DR-48: a closed operation gives its closing report: families, what each barangay got, what was still open, and Print', async () => {
    const x = await setup({
      op: cycle({
        active: false,
        closed_at: '2026-12-18T05:00:00Z',
        close_reason: 'Done',
        archived_at: null,
        sites: [site(TAWAD, '150'), site(BARA, '50')],
      }),
    });
    await until(
      () =>
        x.el.querySelectorAll('#op-report tbody tr').length === 2 && !x.el.querySelector('#op-report')!.textContent!.includes('Counting'),
      () => x.render(),
    );
    const report = x.el.querySelector('#op-report')!;
    expect(report.querySelector('h2')!.textContent).toBe('Closing report');
    const figs = [...report.querySelectorAll('.figs div')].map((d) => [
      d.querySelector('dt')!.textContent,
      d.querySelector('dd')!.textContent,
    ]);
    expect(figs[0]).toEqual(['Families handed out to', '2 families']);
    expect(figs[1]).toEqual(['Handed out', '2 packs of Family food pack']);
    const rows = [...report.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((d) => d.textContent!.trim()));
    expect(rows[0]).toEqual(['Tawad', 'Family food pack', '2 packs', '2 families']);
    expect(rows[1]).toEqual(['Bara', 'Family food pack', 'None', '0 families']);
    const print = () => report.querySelector<HTMLButtonElement>('.rtitle button')!;
    await until(
      () => !print().disabled,
      () => x.render(),
    );
    expect(print().textContent).toContain('Print');
    // D2 (25 Dec 2026): the families are counted from the requests this person may open; only the Super Admin opens all.
    expect(report.textContent).toContain('counted only in the relief programs and barangays you can open');
    TestBed.resetTestingModule();
    const all = await setup({ op: cycle({ active: false, closed_at: '2026-12-18T05:00:00Z', archived_at: null }), superAdmin: true });
    expect(all.el.querySelector('#op-report')!.textContent).not.toContain('you can open');
    TestBed.resetTestingModule();
    // An open operation has no closing report yet.
    const open = await setup({ op: cycle({ archived_at: null, status: 'open' }) });
    expect(open.el.querySelector('#op-report')).toBeNull();
  });

  it('keeps the page when its requests cannot be counted, and says so', async () => {
    const x = await setup({ impactFails: true });
    expect(x.render()).toContain('Its requests could not be counted.');
    // Never counted: there is no older figure to give a time for.
    expect(x.render()).not.toContain('What you see is from');
    expect(x.el.querySelector('.rhead h2')!.textContent).toBe('Sample relief operation (synthetic)');
  });

  describe('P3-7 (26 Dec 2026): a reading that fails', () => {
    const network = () => new ApiError(0, 'NETWORK', 'x'),
      running = () => cycle({ archived_at: null, status: 'open', sites: [site(TAWAD, '150'), site(BARA, '50')] });
    const parts = (x: Awaited<ReturnType<typeof setup>>) => ({
      figures: () => [...x.el.querySelectorAll('.fams .figs dd')].map((d) => d.textContent),
      rows: () => x.el.querySelectorAll('[aria-labelledby="op-plan"] tbody tr').length,
      from: (part: Element | null = x.el) => (part?.textContent ?? '').split('What you see is from').length - 1,
      again: () => [...x.el.querySelectorAll('button')].filter((b) => b.textContent!.trim() === 'Try again'),
      refresh: () => x.el.querySelector<HTMLButtonElement>('[aria-label="Refresh"]')!.click(),
    });

    it('keeps the figures, Handed out and the plan, and says once from when they are', async () => {
      const x = await setup({ op: running() }),
        p = parts(x);
      await until(
        () => p.figures()[3] === '2' && p.rows() === 2,
        () => x.render(),
      );
      x.api.cycle.mockRejectedValueOnce(network());
      p.refresh();
      await until(
        () => p.from() > 0,
        () => x.render(),
      );
      expect(p.figures()).toEqual(['3', '2', '1', '2']);
      expect(p.rows()).toBe(2);
      expect(p.from()).toBe(1);
      expect(p.again()).toHaveLength(1);
      // Its button reads the page again: the new figure is there, and the message is gone.
      x.api.closeImpact.mockResolvedValue({ ...impact, approved: 5 });
      p.again()[0]!.click();
      await until(
        () => p.figures()[0] === '5' && p.from() === 0,
        () => x.render(),
      );
    });

    it('of one part keeps that part and says under it from when it is', async () => {
      const x = await setup({ op: running() }),
        p = parts(x),
        families = () => x.el.querySelector('.fams'),
        plan = () => x.el.querySelector('[aria-labelledby="op-plan"]');
      await until(
        () => p.figures()[3] === '2' && p.rows() === 2,
        () => x.render(),
      );
      x.api.closeImpact.mockRejectedValueOnce(network());
      x.api.cyclePlan.mockRejectedValueOnce(network());
      x.queue.mockRejectedValueOnce(network());
      p.refresh();
      await until(
        () => p.from(families()) === 1 && p.from(plan()) === 1,
        () => x.render(),
      );
      expect(families()!.textContent).toContain('Its requests could not be counted again.');
      expect(p.figures()).toEqual(['3', '2', '1', '2']);
      expect(p.rows()).toBe(2);
      // Only Handed out can't be counted again.
      x.queue.mockRejectedValueOnce(network());
      await until(
        () => !x.fixture.componentInstance.busy(),
        () => x.render(),
      );
      p.refresh();
      await until(
        () => !x.fixture.componentInstance.busy() && x.render().includes('Handed out could not be counted again. What you see is from'),
        () => x.render(),
      );
      expect(p.figures()).toEqual(['3', '2', '1', '2']);
      expect(p.from()).toBe(1);
    });

    it('of what families get keeps the list; when the page can’t be read either, there is one message with the older time', async () => {
      const x = await setup(),
        p = parts(x),
        at = Date.parse('2026-12-21T07:42:00Z'),
        gets = () => x.el.querySelector('section[aria-labelledby="op-programs"]')!;
      x.current.stale.set(true);
      x.current.shownAt.set(at);
      x.render();
      expect(gets().textContent).toContain('What families get could not be read again.' + shownFrom(at));
      expect([...gets().querySelectorAll('.gets b')].map((b) => b.textContent!.trim())).toEqual(['Sample food packs']);
      x.current.load.mockClear();
      p.again()[0]!.click();
      expect(x.current.load.mock.calls).toEqual([[true]]);
      x.api.cycle.mockRejectedValueOnce(network());
      p.refresh();
      await until(
        () => !!x.el.querySelector('[role="alert"]'),
        () => x.render(),
      );
      expect(p.from()).toBe(1);
      expect(x.el.querySelector('[role="alert"]')!.textContent).toContain(shownFrom(at).trim());
    });

    it('because the operation isn’t this person’s any more takes it off the screen', async () => {
      const x = await setup({ op: running() }),
        p = parts(x);
      await until(
        () => p.rows() === 2,
        () => x.render(),
      );
      x.api.cycle.mockRejectedValueOnce(new ApiError(403, 'FORBIDDEN', 'x'));
      p.refresh();
      await until(
        () => !!x.el.querySelector('[role="alert"]'),
        () => x.render(),
      );
      expect(x.el.querySelector('.fams')).toBeNull();
      expect(p.rows()).toBe(0);
      expect(p.from()).toBe(0);
    });
  });

  it('offers a draft Finish and start (to New operation) and Put the draft away, never Close operation', async () => {
    const x = await setup({ op: cycle({ draft: true, status: 'draft' }) });
    const text = x.render();
    expect(x.el.querySelector('.rhead .pill')!.textContent!.trim()).toBe('Draft');
    const links = [...x.el.querySelectorAll('.rhead a')].map((a) => [a.textContent!.trim(), a.getAttribute('href')]);
    expect(links).toContainEqual(['Finish and start', '/sakuna/relief-and-logistics/next-round?draft=' + id]);
    expect(links).toContainEqual(['Put the draft away', '/sakuna/relief-and-logistics/operations?close=' + id]);
    expect(text).not.toContain('Close operation');
    expect(x.api.cyclePlan).not.toHaveBeenCalled();
  });

  it('shows the plan by barangay against the stock free now and the families waiting and served', async () => {
    const x = await setup({ op: cycle({ sites: [site(TAWAD, '150'), site(BARA, '50')] }) });
    await until(
      () => x.el.querySelectorAll('.ptable tbody tr').length === 2,
      () => x.render(),
    );
    const rows = [...x.el.querySelectorAll('.ptable tbody tr')].map((r) => [...r.querySelectorAll('td')].map((d) => d.textContent!.trim()));
    expect(rows[0]).toEqual(['Tawad', 'Sample warehouse A', 'Family food pack', '150 packs', '200 packs', '4 families', '2 packs']);
    expect(rows[1]![0]).toBe('Bara');
    expect(x.render()).not.toContain('still to hand out');
  });

  it('F3 (25 Dec 2026): shows the hand-out days set for a barangay under its name', async () => {
    const x = await setup({
      op: cycle({
        sites: [
          { ...site(TAWAD, '150'), id: 's1', starts_at: '2026-12-27T16:00:00.000Z', ends_at: '2026-12-30T15:59:00.000Z' },
          { ...site(BARA, '50'), id: 's2' },
        ],
      }),
    });
    await until(
      () => x.el.querySelectorAll('.ptable tbody tr').length === 2,
      () => x.render(),
    );
    const names = [...x.el.querySelectorAll('.ptable tbody tr')].map((r) => r.querySelector('td')!);
    expect(names[0]!.textContent).toContain('Tawad');
    expect(names[0]!.querySelector('small')!.textContent).toBe('Hand out 28 Dec 2026 to 30 Dec 2026');
    // No days were set for this one, so nothing is said under its name.
    expect(names[1]!.textContent!.trim()).toBe('Bara');
  });

  it('says when the warehouse no longer has enough free for the plan (stock is held only on hand-out day)', async () => {
    const x = await setup({ op: cycle({ sites: [site(TAWAD, '150'), site(BARA, '50')] }), plan: planRead('120') });
    await until(
      () => (x.el.textContent ?? '').includes('Receive or move stock'),
      () => x.render(),
    );
    // 200 packs are planned, and 2 of them are already handed out.
    expect(x.render()).toContain(
      'Sample warehouse A has 120 packs of Family food pack free, and 198 packs are still to hand out. Receive or move stock there before the next hand-out.',
    );
    expect(x.el.querySelectorAll('td.short').length).toBe(2);
  });

  it('N2 (25 Dec 2026): asks for stock only for what is still to hand out, and never once the operation is closed', async () => {
    const shown = async (plan: ReliefPlanRead, over: Partial<ReliefCycle> = {}) => {
      TestBed.resetTestingModule();
      const x = await setup({ op: cycle({ sites: [site(TAWAD, '150'), site(BARA, '50')], ...over }), plan });
      await until(
        () => x.el.querySelectorAll('[aria-labelledby="op-plan"] tbody tr').length === 2,
        () => x.render(),
      );
      const note = [...x.el.querySelectorAll('.rnote')].map((n) => n.textContent!.trim()).find((t) => t.includes('still to hand out'));
      return { note: note?.split('. ')[0] ?? '', red: x.el.querySelectorAll('td.short').length };
    };
    const none = { note: '', red: 0 };
    // The plan took all 200 packs: the 2 handed out so far left 198, just what the others need.
    expect(await shown(planRead('198'))).toEqual(none);
    // The newer server counts the packs that left and aren't received yet apart.
    expect(await shown(planRead('188', { released_waiting_quantity: '10' }))).toEqual(none);
    expect((await shown(planRead('187', { released_waiting_quantity: '10' }))).note).toContain('and 188 packs are still to hand out');
    // 25 Dec 2026: 20 are on hold for families, so they are off the free stock and need no more of it.
    expect(await shown(planRead('178', { held_quantity: '20' }))).toEqual(none);
    expect((await shown(planRead('177', { held_quantity: '20' }))).note).toBe(
      'Sample warehouse A has 177 packs of Family food pack free, and 178 packs are still to hand out besides what is on hold for families',
    );
    // Tawad got 20 more than planned; Bara still needs all of its 50.
    expect(await shown(planRead('40', { handed_out_quantity: '170' }))).toEqual({
      note: 'Sample warehouse A has 40 packs of Family food pack free, and 50 packs are still to hand out',
      red: 2,
    });
    expect(await shown(planRead('0'), { active: false, closed_at: '2026-12-18T05:00:00Z' })).toEqual(none);
  });
});

describe('Archived operations on the operation’s own page (22 Dec 2026)', () => {
  afterEach(() => TestBed.resetTestingModule());
  const closed = { active: true, closed_at: '2026-12-20T00:00:00Z', close_reason: 'Done', status: 'closed' as const };
  const button = (el: HTMLElement, name: string) =>
    [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === name);

  it('archives a closed operation and brings it back', async () => {
    const x = await setup({ op: cycle({ ...closed, archived_at: null }) });
    button(x.el, 'Archive')!.click();
    await until(
      () => x.render().includes('Archived. It is kept for the records'),
      () => x.render(),
    );
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toContainEqual(expect.stringContaining(' is archived.'));
    expect(x.api.archiveCycle).toHaveBeenCalledWith(id, expect.objectContaining({ expected_version: 1 }), true);
    expect([...x.el.querySelectorAll('.pill')].map((p) => p.textContent?.trim())).toContain('Archived');
    button(x.el, 'Bring back')!.click();
    await until(
      () => x.render().includes('Brought back.'),
      () => x.render(),
    );
    expect(x.api.archiveCycle).toHaveBeenLastCalledWith(id, expect.objectContaining({ expected_version: 2 }), false);
    expect(button(x.el, 'Archive')).toBeTruthy();
  });

  it('offers nothing on an older server, on an open operation, or without Manage relief catalogue', async () => {
    for (const opts of [
      { op: cycle({ ...closed }) },
      { op: cycle({ archived_at: null }) },
      { op: cycle({ ...closed, archived_at: null }), actions: ['View'] },
    ]) {
      const x = await setup(opts);
      expect(button(x.el, 'Archive')).toBeUndefined();
      expect(button(x.el, 'Bring back')).toBeUndefined();
      TestBed.resetTestingModule();
    }
  });

  it('says what to do when the server refuses', async () => {
    const x = await setup({ op: cycle({ ...closed, archived_at: null }) });
    x.api.archiveCycle.mockRejectedValueOnce(new ApiError(409, 'RELIEF_OPERATION_NOT_CLOSED', 'x'));
    button(x.el, 'Archive')!.click();
    await until(
      () => x.render().includes('Close the operation before you archive it.'),
      () => x.render(),
    );
  });
});

describe('R6 (25 Dec 2026): the plan of an operation that is already running', () => {
  afterEach(() => TestBed.resetTestingModule());
  const running = (over: Partial<ReliefCycle> = {}) => cycle({ draft: false, status: 'open', ...over });
  const w = { id: W_A, version: 1, office_id: 'office', name: 'Sample warehouse A', barangay_id: TAWAD },
    item = { id: ITEM, version: 1, office_id: 'office', name: 'Family food pack', unit_code: 'pack', precision: 0, active: true };
  /** Sample warehouse A with this many packs free to give. */
  const stock = (available: string) => ({
    context: vi.fn().mockResolvedValue({ capabilities: { view_inventory: true }, warehouses: [w], items: [item] }),
    inventory: vi.fn().mockResolvedValue({
      items: [
        {
          warehouse: w,
          item,
          unit: { unit_code: 'pack', precision: 0, item_version: 1 },
          expiry_kind: 'known',
          expires_on: '2099-01-01',
          opening: { state: 'declared', declaration: {} },
          balance: { on_hand: available, reserved: '0', quarantined: '0', available, low_stock: false },
        },
      ],
      next_cursor: null,
    }),
  });
  /** Tawad got all of its 150 packs; Bara still waits for its 50. */
  const planned = () =>
    running({
      sites: [
        { ...site(TAWAD, '150'), id: 's1', note: 'SYNTHETIC note' },
        { ...site(BARA, '50'), id: 's2' },
      ],
    });
  const served = (): ReliefPlanRead => {
    const p = planRead('50');
    p.sites[0] = { ...p.sites[0]!, handed_out: 150, handed_out_quantity: '150' };
    return p;
  };
  const button = (el: HTMLElement, name: string) => [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === name);
  const press = (x: Awaited<ReturnType<typeof setup>>, name: string) => {
    x.render();
    button(x.el, name)!.click();
    x.render();
  };
  /** The editor is open and the stock free to give is read. */
  const opened = (x: Awaited<ReturnType<typeof setup>>) =>
    until(
      () => !!x.el.querySelector('.ftable'),
      () => x.render(),
    );
  const type = (x: Awaited<ReturnType<typeof setup>>, label: string, value: string) => {
    const box = x.el.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
    box.value = value;
    box.dispatchEvent(new Event(box.tagName === 'SELECT' ? 'change' : 'input'));
    x.render();
  };

  it('is made there when it started without one, sent with the operation as it is', async () => {
    const x = await setup({ op: running(), stock: stock('200') });
    expect(x.render()).toContain('No plan yet, so staff choose the warehouse on hand-out day.');
    press(x, 'Plan by barangay');
    await opened(x);
    press(x, 'Save the plan');
    expect(x.render()).toContain('Nothing in the plan is changed yet.');
    press(x, 'Add a barangay');
    type(x, 'Barangay, row 1', TAWAD);
    type(x, 'Quantity, row 1', '120');
    press(x, 'Save the plan');
    await until(
      () => x.render().includes('The plan is saved.'),
      () => x.render(),
    );
    const [saved, body] = x.api.editCycle.mock.calls[0]!;
    expect(saved).toBe(id);
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toContain('The plan is saved.');
    expect(body).toMatchObject({ expected_version: 1, data: { code: 'SAMPLE-OP-1', office_id: 'office', active: true } });
    expect(body.data.sites).toMatchObject([{ barangay_id: TAWAD, warehouse_id: W_A, item_id: ITEM, planned_quantity: '120' }]);
    // Left out, the server keeps them as they are.
    expect(Object.keys(body.data)).not.toContain('draft');
    expect(button(x.el, 'Save the plan')).toBeUndefined();
  });

  it('keeps the row of a barangay already served, and asks stock only for what is still to hand out', async () => {
    const x = await setup({ op: planned(), plan: served(), stock: stock('50') });
    await until(
      () => !!button(x.el, 'Change the plan'),
      () => x.render(),
    );
    press(x, 'Change the plan');
    await opened(x);
    await until(
      () => x.render().includes('150 packs already handed out'),
      () => x.render(),
    );
    expect(x.el.querySelector<HTMLSelectElement>('[aria-label="Barangay, row 1"]')!.disabled).toBe(true);
    expect(x.el.querySelector('[aria-label="Remove row 1"]')).toBeNull();
    expect(x.el.querySelector('[aria-label="Remove row 2"]')).not.toBeNull();
    type(x, 'Hand out from, row 2', '2026-12-28');
    expect(x.el.textContent).not.toContain('Lower the quantities');
    press(x, 'Save the plan');
    await until(
      () => x.api.editCycle.mock.calls.length === 1,
      () => x.render(),
    );
    const sites = x.api.editCycle.mock.calls[0]![1].data.sites!;
    expect(sites[0]).toMatchObject({ id: 's1', planned_quantity: '150', note: 'SYNTHETIC note' });
    expect(sites[1]).toMatchObject({ id: 's2', starts_at: '2026-12-27T16:00:00.000Z' });
  });

  /** The plan as it was read before the first hand-out. */
  const early = () => planRead('200', { handed_out: 0, handed_out_quantity: '0' });

  it('25 Dec 2026: the plan is read again before it opens for a change; a reading that fails keeps it on the screen', async () => {
    const x = await setup({ op: planned(), plan: early(), stock: stock('200') });
    await until(
      () => !!button(x.el, 'Change the plan') && x.el.querySelectorAll('[aria-labelledby="op-plan"] tbody tr').length === 2,
      () => x.render(),
    );
    x.api.cyclePlan.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    press(x, 'Change the plan');
    await until(
      () => x.render().includes('The plan could not be read against the stock now.'),
      () => x.render(),
    );
    expect(button(x.el, 'Save the plan')).toBeUndefined();
    expect(x.el.querySelectorAll('[aria-labelledby="op-plan"] tbody tr').length).toBe(2);
    // Since the page was opened, Tawad got all of its packs.
    x.api.cyclePlan.mockResolvedValue(served());
    press(x, 'Change the plan');
    await opened(x);
    await until(
      () => x.render().includes('150 packs already handed out'),
      () => x.render(),
    );
    expect(x.el.querySelector('[aria-label="Remove row 1"]')).toBeNull();
  });

  it('25 Dec 2026: a row taken out while packs were leaving for it comes back before anything is saved', async () => {
    const x = await setup({ op: planned(), plan: early(), stock: stock('200'), query: { plan: '1' } });
    const remove = (row: number) => {
      x.el.querySelector<HTMLButtonElement>(`[aria-label="Remove row ${row}"]`)!.click();
      x.render();
    };
    await opened(x);
    remove(1);
    x.api.cyclePlan.mockResolvedValue(served());
    press(x, 'Save the plan');
    await until(
      () => x.render().includes('Tawad got packs while you worked, so its row is back in the plan.'),
      () => x.render(),
    );
    expect(x.api.editCycle).not.toHaveBeenCalled();
    expect(x.el.textContent).toContain('150 packs already handed out');
    // One that gave nothing can still go.
    remove(2);
    press(x, 'Save the plan');
    await until(
      () => x.api.editCycle.mock.calls.length === 1,
      () => x.render(),
    );
    expect(x.api.editCycle.mock.calls[0]![1].data.sites!.map((s) => s.id)).toEqual(['s1']);
  });

  it('25 Dec 2026: a row given to another barangay while packs were leaving for it comes back, and the new row stays', async () => {
    const x = await setup({ op: planned(), plan: early(), stock: stock('400'), query: { plan: '1' } });
    await opened(x);
    // Tawad's row is given to Bara's neighbour of the list: Bara has its own row, so that one goes first.
    x.el.querySelector<HTMLButtonElement>('[aria-label="Remove row 2"]')!.click();
    x.render();
    type(x, 'Barangay, row 1', BARA);
    type(x, 'Quantity, row 1', '120');
    x.api.cyclePlan.mockResolvedValue(served());
    press(x, 'Save the plan');
    await until(
      () => x.render().includes('Tawad got packs while you worked, so its row is back in the plan. Check the plan, then save it again.'),
      () => x.render(),
    );
    press(x, 'Save the plan');
    await until(
      () => x.api.editCycle.mock.calls.length === 1,
      () => x.render(),
    );
    const sites = x.api.editCycle.mock.calls[0]![1].data.sites!;
    expect(sites.map((s) => [s.barangay_id, s.planned_quantity])).toEqual([
      [TAWAD, '150'],
      [BARA, '120'],
    ]);
    expect(sites[0]!.id).toBe('s1');
    expect(sites[1]!.id).not.toBe('s1');
  });

  it('25 Dec 2026: a row taken out while packs were put on hold for its families comes back too (next server)', async () => {
    const x = await setup({ op: planned(), plan: early(), stock: stock('200'), query: { plan: '1' } });
    await opened(x);
    x.el.querySelector<HTMLButtonElement>('[aria-label="Remove row 1"]')!.click();
    x.render();
    x.api.cyclePlan.mockResolvedValue(planRead('160', { handed_out: 0, handed_out_quantity: '0', held_quantity: '40' }));
    press(x, 'Save the plan');
    await until(
      () => x.render().includes('Tawad has packs on hold for families by now, so its row is back in the plan.'),
      () => x.render(),
    );
    // It was the only change, and nothing of it is left.
    expect(x.el.textContent).toContain('Nothing else was changed, so there is nothing left to save.');
    expect(x.api.editCycle).not.toHaveBeenCalled();
    expect(x.el.textContent).toContain('40 packs on hold for its families');
    expect(x.el.querySelector('[aria-label="Remove row 1"]')).toBeNull();
  });

  it('25 Dec 2026: the plan opens over the operation as it is now, or says that it was closed', async () => {
    // The page was opened before a colleague made the plan.
    const x = await setup({ op: running(), plan: served(), stock: stock('50') });
    expect(x.render()).toContain('No plan yet');
    x.api.cycle.mockResolvedValue({ ...planned(), version: 2 });
    press(x, 'Plan by barangay');
    await opened(x);
    await until(
      () => x.render().includes('150 packs already handed out'),
      () => x.render(),
    );
    type(x, 'Hand out from, row 2', '2026-12-28');
    press(x, 'Save the plan');
    await until(
      () => x.api.editCycle.mock.calls.length === 1,
      () => x.render(),
    );
    expect(x.api.editCycle.mock.calls[0]![1].expected_version).toBe(2);
    TestBed.resetTestingModule();
    const y = await setup({ op: planned(), plan: served(), stock: stock('50') });
    await until(
      () => !!button(y.el, 'Change the plan'),
      () => y.render(),
    );
    y.api.cycle.mockResolvedValue({ ...planned(), version: 2, closed_at: '2026-12-25T01:00:00Z', status: 'closed' });
    press(y, 'Change the plan');
    await until(
      () => y.render().includes('This operation was closed or changed meanwhile, so its plan can’t be changed any more.'),
      () => y.render(),
    );
    expect(y.el.querySelector('app-relief-plan-change')).toBeNull();
    expect(button(y.el, 'Change the plan')).toBeUndefined();
    // Its closing report isn't this morning's: the plan and its requests are read again, and it isn't printed before that.
    const print = () => y.el.querySelector<HTMLButtonElement>('#op-report .rtitle button')!;
    await until(
      () => !!print() && !print().disabled,
      () => y.render(),
    );
    expect(y.api.cyclePlan).toHaveBeenCalledTimes(2);
    expect(y.api.closeImpact).toHaveBeenCalledTimes(2);
  });

  it('26 Dec 2026: closed meanwhile, and then no signal: its closing report says what isn’t read, never the older figures', async () => {
    const x = await setup({ op: { ...planned(), archived_at: null }, plan: early(), stock: stock('200') });
    await until(
      () => !!button(x.el, 'Change the plan'),
      () => x.render(),
    );
    x.api.cycle.mockResolvedValueOnce({ ...planned(), version: 2, closed_at: '2026-12-25T01:00:00Z', status: 'closed' });
    x.api.cycle.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
    press(x, 'Change the plan');
    const figures = () => x.el.querySelector('#op-report .figs')?.textContent ?? '';
    await until(
      () => figures().includes('Could not be read'),
      () => x.render(),
    );
    expect(figures()).toContain('Not counted');
    // "0 families" stood there from the morning.
    expect(figures()).not.toContain(' families');
  });

  it('26 Dec 2026: an operation without a plan that was closed meanwhile says so; a reading that failed can be tried again', async () => {
    const x = await setup({ op: running(), stock: stock('200') });
    x.api.cycle.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    press(x, 'Plan by barangay');
    await until(
      () => x.render().includes('The plan could not be read again.'),
      () => x.render(),
    );
    press(x, 'Try again');
    await until(
      () => !x.render().includes('could not be read again') && !!button(x.el, 'Plan by barangay'),
      () => x.render(),
    );
    x.api.cycle.mockResolvedValue({ ...running(), version: 2, closed_at: '2026-12-25T01:00:00Z', status: 'closed' });
    press(x, 'Plan by barangay');
    await until(
      () => x.render().includes('This operation was closed or changed meanwhile, so its plan can’t be changed any more.'),
      () => x.render(),
    );
    expect(x.el.textContent).not.toContain('No plan yet, so staff choose');
    expect(button(x.el, 'Plan by barangay')).toBeUndefined();
  });

  it('26 Dec 2026: a colleague saved after the save whose answer was lost: theirs is never saved over', async () => {
    let now = planned(),
      lose = true;
    const applied = new Set<string>();
    const x = await setup({
      op: planned(),
      plan: early(),
      stock: stock('400'),
      // Like the server: an exact repeat answers with the operation as it is now, whoever changed it last.
      edit: async (_id, b) => {
        if (applied.has(b.client_uuid)) return now;
        if (b.expected_version !== now.version) throw new ApiError(409, 'VERSION_CONFLICT', 'x');
        applied.add(b.client_uuid);
        now = cycle({ ...b.data, version: now.version + 1 });
        if (!lose) return now;
        lose = false;
        throw new ApiError(0, 'NETWORK', 'x');
      },
      query: { plan: '1' },
    });
    await opened(x);
    x.el.querySelector<HTMLButtonElement>('[aria-label="Remove row 2"]')!.click();
    x.render();
    press(x, 'Save the plan');
    await until(
      () => x.render().includes('No clear answer came back'),
      () => x.render(),
    );
    // It had arrived, and a colleague added Bara to it.
    now = { ...now, version: now.version + 1, sites: [...now.sites!, { ...site(BARA, '30'), id: 's9' }] };
    type(x, 'Quantity, row 1', '140');
    press(x, 'Save the plan');
    await until(
      () => x.render().includes('Someone else changed this operation while you worked'),
      () => x.render(),
    );
    // Only the lost save went out again. Pressed once more, the server refuses it too.
    expect(x.api.editCycle).toHaveBeenCalledTimes(2);
    press(x, 'Save the plan');
    await until(
      () => x.api.editCycle.mock.calls.length === 3 && !!button(x.el, 'Show the plan as it is now'),
      () => x.render(),
    );
    expect(now.sites!.map((s) => s.barangay_id)).toEqual([TAWAD, BARA]);
    expect(now.sites![0]!.planned_quantity).toBe('150');
  });

  it('25 Dec 2026: after a lost answer it never says “not saved yet”, and its own late save is not “someone else”', async () => {
    let version = 1;
    const taken = new Map<string, number>(),
      answers: (ApiError | null)[] = [
        new ApiError(0, 'NETWORK', 'x'),
        null,
        new ApiError(409, 'RELIEF_SITE_SHORT', 'x', { warehouse_id: W_A, item_id: ITEM, planned: '60', giveable: '50' }),
      ];
    const x = await setup({
      op: planned(),
      plan: early(),
      stock: stock('400'),
      // Like the server: a save sent again is answered as before, and one over an older version is refused.
      edit: async (_id, b) => {
        const e = answers.shift();
        if (!taken.has(b.client_uuid)) {
          if (b.expected_version !== version) throw new ApiError(409, 'VERSION_CONFLICT', 'x');
          if (e?.code === 'RELIEF_SITE_SHORT') throw e;
          taken.set(b.client_uuid, ++version);
        }
        if (e) throw e;
        return cycle({ ...b.data, version: taken.get(b.client_uuid)! });
      },
      query: { plan: '1' },
    });
    await opened(x);
    x.el.querySelector<HTMLButtonElement>('[aria-label="Remove row 2"]')!.click();
    x.render();
    press(x, 'Save the plan');
    await until(
      () => x.render().includes('No clear answer came back'),
      () => x.render(),
    );
    // Pressed again without a signal: the plan can't be read, and it may be saved already.
    x.api.cyclePlan.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    press(x, 'Save the plan');
    await until(
      () => x.api.cyclePlan.mock.calls.length === 3 && !!button(x.el, 'Save the plan'),
      () => x.render(),
    );
    expect(x.el.textContent).toContain('the plan may already be saved');
    expect(x.el.textContent).not.toContain('isn’t saved yet');
    // Changed since: the first save goes through late, the change is refused for its quantity, and a lower one is saved over it.
    type(x, 'Quantity, row 1', '390');
    press(x, 'Save the plan');
    await until(
      () => x.render().includes('has only 50'),
      () => x.render(),
    );
    type(x, 'Quantity, row 1', '140');
    press(x, 'Save the plan');
    await until(
      () => x.render().includes('The plan is saved.'),
      () => x.render(),
    );
    expect(x.api.editCycle.mock.calls.map((c) => c[1].expected_version)).toEqual([1, 1, 2, 2]);
  });

  it('25 Dec 2026: the plan can be changed while packs are on hold for families, whose rows keep their barangay', async () => {
    // Tawad got all of its packs and Bara's 50 are on hold for its families: 10 are left, and the plan needs none of them.
    const plan = served();
    plan.sites[1] = { ...plan.sites[1]!, approved_waiting: 50, held_quantity: '50' };
    const x = await setup({ op: planned(), plan, stock: stock('10'), query: { plan: '1' } });
    await opened(x);
    expect(x.render()).toContain('What is on hold for families is set aside already');
    // Taken out or given away, its packs would leave the plan and the closing report once they are handed out.
    expect(x.el.querySelector<HTMLSelectElement>('[aria-label="Barangay, row 2"]')!.disabled).toBe(true);
    expect(x.el.querySelector<HTMLSelectElement>('[aria-label="Item, row 2"]')!.disabled).toBe(true);
    expect(x.el.querySelector('[aria-label="Remove row 2"]')).toBeNull();
    expect(x.el.textContent).toContain('50 packs on hold for its families');
    type(x, 'Hand out to, row 2', '2026-12-29');
    expect(x.el.textContent).not.toContain('Lower the quantities');
    press(x, 'Save the plan');
    await until(
      () => x.api.editCycle.mock.calls.length === 1,
      () => x.render(),
    );
    expect(x.api.editCycle.mock.calls[0]![1].data.sites![1]).toMatchObject({ id: 's2', planned_quantity: '50' });
  });

  it('a server that leaves out what was handed out already is not said to count it (next server, 25 Dec 2026)', async () => {
    const x = await setup({
      op: planned(),
      plan: served(),
      stock: stock('50'),
      edit: async () => {
        throw new ApiError(409, 'RELIEF_SITE_SHORT', 'x', { warehouse_id: W_A, item_id: ITEM, planned: '60', giveable: '50' });
      },
      query: { plan: '1' },
    });
    await opened(x);
    type(x, 'Hand out from, row 2', '2026-12-28');
    press(x, 'Save the plan');
    await until(
      () => x.render().includes('The plan wasn’t saved.'),
      () => x.render(),
    );
    expect(x.el.textContent).toContain('has only 50');
    expect(x.el.textContent).not.toContain('Packs already handed out count in it too');
  });

  it('25 Dec 2026: Refresh while the plan is open doesn’t let it be saved over a colleague’s rows', async () => {
    const x = await setup({
      op: planned(),
      plan: served(),
      stock: stock('50'),
      edit: async (_id, b) => {
        if (b.expected_version !== 2) throw new ApiError(409, 'VERSION_CONFLICT', 'x');
        return cycle({ ...b.data, version: 3 });
      },
      query: { plan: '1' },
    });
    await opened(x);
    type(x, 'Hand out from, row 2', '2026-12-28');
    x.api.cycle.mockResolvedValue({ ...planned(), version: 2 });
    x.el.querySelector<HTMLButtonElement>('[aria-label="Refresh"]')!.click();
    await until(
      () => x.api.cycle.mock.calls.length === 2 && !x.fixture.componentInstance.busy(),
      () => x.render(),
    );
    press(x, 'Save the plan');
    await until(
      () => x.render().includes('Someone else changed this operation while you worked'),
      () => x.render(),
    );
    expect(x.api.editCycle.mock.calls[0]![1].expected_version).toBe(1);
  });

  it('25 Dec 2026: someone with no warehouse of their own reads whom to ask, not a plan they can’t save', async () => {
    const none = (x: Awaited<ReturnType<typeof setup>>) =>
      until(
        () => x.render().includes('Ask the Super Admin.'),
        () => x.render(),
      );
    for (const op of [planned(), running()]) {
      const x = await setup({ op, plan: served(), stock: stock('50'), assigned: [] });
      await none(x);
      expect(x.el.textContent).toContain(
        'You aren’t assigned to a warehouse yet, so you can’t ' + (op.sites?.length ? 'change' : 'plan') + ' this',
      );
      expect(button(x.el, 'Change the plan')).toBeUndefined();
      expect(button(x.el, 'Plan by barangay')).toBeUndefined();
      TestBed.resetTestingModule();
    }
  });

  it('says that nothing was saved and why, and sends a save whose answer was lost again as it was', async () => {
    const answers = [
      new ApiError(409, 'RELIEF_SITE_SHORT', 'x', { warehouse_id: W_A, item_id: ITEM, planned: '200', giveable: '50' }),
      new ApiError(0, 'NETWORK', 'x'),
    ];
    const x = await setup({
      op: planned(),
      plan: served(),
      stock: stock('50'),
      edit: async (_id, b) => {
        const e = answers.shift();
        if (e) throw e;
        return cycle({ ...b.data, version: b.expected_version + 1 });
      },
      query: { plan: '1' },
    });
    // The address of a disaster's needs opens the plan by itself.
    await opened(x);
    type(x, 'Hand out from, row 2', '2026-12-28');
    press(x, 'Save the plan');
    await until(
      () => x.render().includes('The plan wasn’t saved.'),
      () => x.render(),
    );
    expect(x.el.textContent).toContain('Packs already handed out count in it too');
    press(x, 'Save the plan');
    await until(
      () => x.render().includes('No clear answer came back'),
      () => x.render(),
    );
    press(x, 'Save the plan');
    await until(
      () => x.render().includes('The plan is saved.'),
      () => x.render(),
    );
    const sent = x.api.editCycle.mock.calls.map((c) => c[1]);
    expect(sent.length).toBe(3);
    expect(sent[2]).toEqual(sent[1]);
    expect(sent[1]!.client_uuid).not.toBe(sent[0]!.client_uuid);
  });

  it('is not offered for a draft, a closed operation or one past its end, nor without Manage relief catalogue', async () => {
    for (const opts of [
      { op: running({ draft: true, status: 'draft' }) },
      { op: running({ closed_at: '2026-12-20T00:00:00Z', status: 'closed' }) },
      { op: running({ status: 'closed' }) },
      { op: running(), actions: ['View'] },
    ]) {
      const x = await setup({ ...opts, query: { plan: '1' } });
      expect(button(x.el, 'Plan by barangay')).toBeUndefined();
      expect(x.el.querySelector('app-relief-plan-change')).toBeNull();
      TestBed.resetTestingModule();
    }
  });
});
