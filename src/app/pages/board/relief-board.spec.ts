import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefStockApi } from '../../core/relief-stock-api';
import { Disaster, PinnedDisasters } from '../../core/disasters-api';
import { SakunaOverviewApi } from '../../core/sakuna-analytics-api';
import { BarangayIds } from '../../core/incident-register-api';
import { CurrentRound } from '../../core/relief-current-round';
import { until } from '../../../testing/until';
import { manilaDay } from '../../core/dates';
import { ReliefBoard } from './relief-board';

/** Board 5 (owner, 30 Nov 2026): releases by barangay and by item on Relief & logistics. Synthetic figures only. */
const ok = <T>(data: T) => ({ status: 'available' as const, reasons: [], complete: true, checked_at: '', data });
const SUMMARY = {
  contract: 'sakuna-analytics-summary-v1',
  range: { from: '2026-11-24', to: '2026-11-30' },
  damage: { status: 'denied', reasons: ['NO_ACCESS'], complete: false, checked_at: '', data: null },
  stock: ok({ authority: 'test_only', lots: 3, low_stock_lots: 0, unknown_lots: 0, items_low: [] }),
  relief: ok({
    basis: 'x',
    authority: 'test_only',
    releases_in_range: 4,
    pending_review: 2,
    by_warehouse: [],
    // 30 Nov 2026: inside the relief block's data; quantities are exact decimals.
    relief_by_barangay: [
      { barangay_id: 'b2', barangay: 'Bacolod', releases: 1, families: 2 },
      { barangay_id: 'b1', barangay: 'Tawad', releases: 3, families: 5 },
    ],
    relief_by_item: [
      { item: 'Sample food pack', quantity: '1200.000', unit: 'pack' },
      { item: 'Sample drinking water', quantity: '480.500', unit: 'litre' },
    ],
  }),
  not_available: [],
};
const who: Person = {
  id: 'p',
  name: 'Synthetic staff',
  role: 'x',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View'] } } },
};

const allowed = { allowed: true, reasons: [] };
let intake = {
  context: vi.fn().mockResolvedValue({ capabilities: { view_queue: allowed } }),
  queue: vi.fn().mockResolvedValue({ items: queueRows(), next_cursor: null }),
};
function queueRows() {
  return [{ intake: { stage: 'requested' } }, { intake: { stage: 'requested' } }, { intake: { stage: 'under_review' } }];
}
async function render(
  summary: (q: Record<string, string>) => object = () => SUMMARY,
  open: Disaster[] = [],
  lots: object[] = [],
  warehouses?: { id: string; name: string }[],
  opts: { person?: Person; scope?: string; stock?: object } = {},
) {
  const api = { summary: vi.fn((q: Record<string, string>) => Promise.resolve(summary(q))) };
  const me = opts.person ?? who;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: AccessService,
        useValue: {
          current: signal(me),
          signedIn: signal(me),
          viewingAs: signal(null),
          mode: 'api',
          scopeFilter: signal(opts.scope ?? 'ALL'),
        },
      },
      { provide: SakunaOverviewApi, useValue: api },
      { provide: PinnedDisasters, useValue: { items: signal(open), ordered: signal(open) } },
      { provide: BarangayIds, useValue: { byName: async () => new Map([['Tawad', 'b1']]) } },
      {
        provide: ReliefStockApi,
        useValue: lots.length
          ? {
              context: vi.fn().mockResolvedValue({
                capabilities: { view_inventory: true },
                warehouses: warehouses ?? [{ id: 'w1', name: 'Sample warehouse' }],
                items: [],
              }),
              // Oldest first, 50 batches to a page at most, as the server sends them.
              inventory: vi.fn((w: string, _item?: string, cursor?: string) => {
                const all = warehouses ? lots.filter((l) => (l as { warehouse: { id: string } }).warehouse.id === w) : lots,
                  from = Number(cursor ?? 0);
                return Promise.resolve({
                  items: all.slice(from, from + 50),
                  next_cursor: from + 50 < all.length ? String(from + 50) : null,
                });
              }),
            }
          : {
              context: vi.fn().mockResolvedValue(opts.stock ?? null),
              inventory: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
            },
      },
      { provide: ReliefIntakeApi, useValue: intake },
    ],
  });
  const f = TestBed.createComponent(ReliefBoard);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  await until(
    () => !!el.querySelector('#rb-h') && !el.textContent!.includes('Loading'),
    () => f.detectChanges(),
  );
  await until(
    () => api.summary.mock.calls.length > 0 && !!el.querySelector('table.rb, [aria-labelledby="rb-h"] app-list-state'),
    () => f.detectChanges(),
  );
  const card = (id: string) => el.querySelector('#' + id)!.closest('.bcard')!;
  const words = (n: Element) =>
    Array.from(n.querySelectorAll('td, li > span, li > b')).map((c) => c.textContent!.replace(/\s+/g, ' ').trim());
  return { f, el, api, card, words };
}

describe('Relief & logistics: releases by barangay and by item (board 5)', () => {
  it('lists the barangays with releases, most first, with families, and counts the rest in one line', async () => {
    const { card, words, el } = await render();
    expect(card('rb-h').textContent).toContain('4 hand-outs · 7 families this week');
    const rows = Array.from(el.querySelectorAll('table.rb tbody tr')).map((r) =>
      Array.from(r.querySelectorAll('td'))
        .map((d) => d.textContent!.trim())
        .filter(Boolean)
        .join(' '),
    );
    expect(rows).toEqual(['Tawad 3 5', 'Bacolod 1 2']);
    expect(card('rb-h').textContent).toContain('25 barangays: none handed out this week');
    // Review run 3 (19 Dec 2026): a count noun in its plural, a measure as it is; a share bar fills each row.
    expect(words(card('ri-h')).filter(Boolean)).toEqual(['Sample food pack', '1,200 packs', 'Sample drinking water', '480.5 litre']);
    expect(card('ri-h').textContent).toContain('2 items this week');
    expect(card('ri-h').querySelectorAll('tbody .bar').length).toBe(2);
  });

  it('the Period reads the summary for its own dates; the week is the page’s own read', async () => {
    const { f, el, api } = await render((q) =>
      q['from'] === q['to']
        ? {
            ...SUMMARY,
            relief: ok({
              ...SUMMARY.relief.data,
              relief_by_barangay: [{ barangay_id: 'b1', barangay: 'Tawad', releases: 1, families: 1 }],
            }),
          }
        : SUMMARY,
    );
    expect(api.summary).toHaveBeenCalledTimes(1);
    const period = el.querySelector<HTMLSelectElement>('.filters select')!;
    period.value = 'today';
    period.dispatchEvent(new Event('change'));
    await until(
      () => el.querySelector('#rb-h')!.closest('.bcard')!.textContent!.includes('1 hand-out · 1 family today'),
      () => f.detectChanges(),
    );
    const q = api.summary.mock.calls[1][0];
    expect(q['from']).toBe(q['to']);
    period.value = 'week';
    period.dispatchEvent(new Event('change'));
    f.detectChanges();
    expect(el.querySelector('#rb-h')!.closest('.bcard')!.textContent).toContain('4 hand-outs · 7 families this week');
    expect(api.summary).toHaveBeenCalledTimes(2);
  });

  it('an open disaster is a period of its own: its releases by event_id, from its start', async () => {
    const typhoon = { id: 'd1', name: 'Sample Typhoon', started_on: '2026-11-26', ended_on: null } as Disaster;
    const { f, el, api } = await render(
      (q) =>
        q['event_id']
          ? {
              ...SUMMARY,
              relief: ok({
                ...SUMMARY.relief.data,
                pending_review: null,
                pending_review_reason: 'NOT_BY_EVENT',
                relief_by_barangay: [{ barangay_id: 'b2', barangay: 'Bacolod', releases: 2, families: 2 }],
              }),
            }
          : SUMMARY,
      [typhoon],
    );
    const period = el.querySelector<HTMLSelectElement>('.filters select')!;
    expect(Array.from(period.options).map((o) => o.textContent!.trim())).toEqual(['Today', 'This week', 'Last 30 days', 'Sample Typhoon']);
    period.value = 'event:d1';
    period.dispatchEvent(new Event('change'));
    await until(
      () => el.querySelector('#rb-h')!.closest('.bcard')!.textContent!.includes('2 hand-outs · 2 families in Sample Typhoon'),
      () => f.detectChanges(),
    );
    expect(api.summary.mock.calls[1][0]).toEqual(expect.objectContaining({ event_id: 'd1', from: '2026-11-26' }));
    // Owner's pick A (17 Dec 2026): the number cards; requests waiting are not counted by disaster.
    expect(el.textContent).toContain('Requests to review3');
    // Relief plan B4 (18 Dec 2026): the old staff-draft queue is not counted or tagged; beside the figure, new and under review.
    expect(el.textContent).not.toContain('Staff drafts');
    expect(el.textContent).toContain('Not started2');
    expect(el.textContent).toContain('Started1');
    expect(el.textContent).toContain('Handed out in Sample Typhoon2');
    expect(el.textContent).not.toContain('Open the requests');
    expect(el.textContent).not.toContain('test data');
  });

  it('New-user walk (16 Dec 2026): counts the family requests the Requests tab opens, or says a review assignment is needed', async () => {
    const counted = await render();
    await until(
      () => counted.el.textContent!.includes('Requests to review3'),
      () => counted.f.detectChanges(),
    );
    expect(counted.el.querySelector('.bfigs, [aria-label="Key figures"]')?.textContent ?? counted.el.textContent).toContain('5');
    TestBed.resetTestingModule();
    // The server refuses the lists to someone who reviews nothing; the card then says who reviews them.
    intake = {
      context: vi.fn().mockResolvedValue({ capabilities: { view_queue: { allowed: false, reasons: [] } } }),
      queue: vi.fn().mockRejectedValue(new Error('Refused in this test')),
    };
    const none = await render();
    await until(
      () => none.el.textContent!.includes('Only reviewers see them.'),
      () => none.f.detectChanges(),
    );
    expect(none.el.textContent).toContain('Ask the Super Admin.');
    // 29 Dec 2026: refused isn't "could not be counted", also on Ready to hand out.
    await until(
      () => !none.el.textContent!.includes('Could not be counted'),
      () => none.f.detectChanges(),
    );
    expect(none.el.textContent!.split('Only reviewers see them.').length - 1).toBe(2);
    // 19 Dec 2026: no Waiting card for someone who can't see the requests list.
    expect(none.el.querySelectorAll('app-kpi-card').length).toBe(4);
    expect(none.el.querySelector('.kpis')!.classList).not.toContain('five');
    intake = {
      context: vi.fn().mockResolvedValue({ capabilities: { view_queue: allowed } }),
      queue: vi.fn().mockResolvedValue({ items: queueRows(), next_cursor: null }),
    };
  });

  it('19 Dec 2026: the Waiting card counts the waiting list, splits it by next pack date and opens Requests › Waiting', async () => {
    const soon = manilaDay(new Date(Date.now() + 2 * 86400_000));
    intake = {
      context: vi.fn().mockResolvedValue({ capabilities: { view_queue: allowed } }),
      queue: vi.fn((q: { stage?: string }) =>
        Promise.resolve({
          items:
            q.stage === 'waiting'
              ? [
                  { intake: { stage: 'waiting', eligible_from: soon } },
                  { intake: { stage: 'waiting', eligible_from: '2099-01-01' } },
                  { intake: { stage: 'waiting', eligible_from: '2099-02-01' } },
                ]
              : queueRows(),
          next_cursor: null,
        }),
      ),
    } as never;
    const { f, el } = await render();
    const waiting = () =>
      [...el.querySelectorAll('app-kpi-card')].find((c) => c.textContent!.includes('Asked before their next pack date'));
    await until(
      () => !!waiting(),
      () => f.detectChanges(),
    );
    expect(waiting()!.textContent).toContain('Families waiting3');
    expect(waiting()!.textContent).toContain('Within 7 days1');
    expect(waiting()!.textContent).toContain('Later2');
    expect(waiting()!.querySelector('a')?.getAttribute('href')).toBe('/sakuna/relief-and-logistics/needs?stage=waiting');
    expect(intake.queue).toHaveBeenCalledWith(expect.objectContaining({ stage: 'waiting' }));
    // Five figures in one row, each card the row's height.
    expect(el.querySelectorAll('app-kpi-card').length).toBe(5);
    expect(el.querySelector('.kpis')!.classList).toContain('five');
    intake = {
      context: vi.fn().mockResolvedValue({ capabilities: { view_queue: allowed } }),
      queue: vi.fn().mockResolvedValue({ items: queueRows(), next_cursor: null }),
    };
  });
  it('30 Dec 2026: each line of Needs you now says one fact beside it: since when, or which items; one line alone stands beside the four steps', async () => {
    const ago = (days: number) => new Date(Date.now() - days * 86400_000).toISOString(),
      request = (stage: string, sent: number, approved?: number) => ({
        intake: {
          stage,
          history: [
            { kind: 'requested', recorded_at: ago(sent) },
            ...(approved === undefined ? [] : [{ kind: 'approved', recorded_at: ago(approved) }]),
          ],
        },
      }),
      queue = (approved: object[]) =>
        ({
          context: vi.fn().mockResolvedValue({ capabilities: { view_queue: allowed } }),
          queue: vi.fn((q: { stage?: string }) =>
            Promise.resolve({
              items:
                q.stage === 'waiting'
                  ? []
                  : q.stage === 'approved'
                    ? approved
                    : [request('requested', 1), request('under_review', 4), request('requested', 2)],
              next_cursor: null,
            }),
          ),
        }) as never,
      low = (id: string) => ({
        lot_id: id,
        lot_code: 'SAMPLE-' + id,
        warehouse: { id: 'w1', name: 'Sample warehouse' },
        item: { id: 'i-' + id, name: 'Sample item ' + id },
        unit: { unit_code: 'pack', precision: 0 },
        expiry_kind: 'not_applicable',
        expires_on: null,
        opening: { state: 'declared' },
        balance: { on_hand: '1', reserved: '0', quarantined: '0', available: '1', low_stock: true },
      });
    const read = (el: HTMLElement) =>
      [...el.querySelectorAll('.alerts li')].map((li) =>
        [li.querySelector('.tag'), li.querySelector('.at'), li.querySelector('small')].map((x) => x?.textContent?.trim() ?? '').join(' | '),
      );
    intake = queue([request('approved', 9, 1), request('reserved', 9, 6)]);
    const many = await render(undefined, [], ['a', 'b', 'c', 'd'].map(low));
    await until(
      () => read(many.el).length === 3,
      () => many.f.detectChanges(),
    );
    expect(read(many.el)).toEqual([
      '3 | requests to review | oldest sent 4 days ago',
      '2 | families ready to hand out | first approved 6 days ago',
      '4 | items are low | Sample item a, Sample item b and 2 more',
    ]);
    expect(many.el.querySelector('.top')!.classList).not.toContain('one');
    TestBed.resetTestingModule();
    intake = queue([]);
    const single = await render();
    await until(
      () => read(single.el).length === 1,
      () => single.f.detectChanges(),
    );
    expect(read(single.el)).toEqual(['3 | requests to review | oldest sent 4 days ago']);
    expect(single.el.querySelector('.top')!.classList).toContain('one');
    TestBed.resetTestingModule();
    // One item that is low in two warehouses is one item, and says where; an appeal waits since it was sent.
    const appeal = {
      intake: {
        stage: 'appeal_under_review',
        history: [
          { kind: 'requested', recorded_at: ago(34) },
          { kind: 'declined', recorded_at: ago(20) },
          { kind: 'appeal_under_review', recorded_at: ago(1) },
        ],
      },
    };
    intake = {
      context: vi.fn().mockResolvedValue({ capabilities: { view_queue: allowed } }),
      queue: vi.fn((q: { stage?: string }) => Promise.resolve({ items: q.stage ? [] : [appeal], next_cursor: null })),
    } as never;
    const two = await render(
      undefined,
      [],
      [low('a'), { ...low('a'), lot_id: 'a2', warehouse: { id: 'w2', name: 'Second warehouse' } }],
      [
        { id: 'w1', name: 'Sample warehouse' },
        { id: 'w2', name: 'Second warehouse' },
      ],
    );
    await until(
      () => read(two.el).length === 2,
      () => two.f.detectChanges(),
    );
    expect(read(two.el)).toEqual(['1 | request to review | sent yesterday', '1 | item is low | Sample item a in 2 warehouses']);
    intake = {
      context: vi.fn().mockResolvedValue({ capabilities: { view_queue: allowed } }),
      queue: vi.fn().mockResolvedValue({ items: queueRows(), next_cursor: null }),
    };
  });
  it('30 Dec 2026: stock that could not be read is never "No stock yet"', async () => {
    const { f, el, card } = await render();
    const stock = TestBed.inject(ReliefStockApi) as unknown as { context: ReturnType<typeof vi.fn>; inventory: ReturnType<typeof vi.fn> };
    stock.context.mockResolvedValue({
      capabilities: { view_inventory: true },
      warehouses: [{ id: 'w1', name: 'Sample warehouse' }],
      items: [],
    });
    stock.inventory.mockRejectedValue(new Error('No answer in this test'));
    await f.componentInstance.load();
    f.detectChanges();
    expect(card('rs-h').textContent).toContain('The stock couldn’t be read, so nothing is listed here.');
    expect(el.textContent).not.toContain('No stock yet');
    stock.inventory.mockResolvedValue({ items: [], next_cursor: null });
    await f.componentInstance.load();
    f.detectChanges();
    expect(card('rs-h').textContent).toContain('No stock yet');
  });
  it('30 Dec 2026: "Nothing needs you now." is said only when everything was read; what could not be read is named, and Try again reads it', async () => {
    const card = (el: HTMLElement) => el.querySelector('.now')!.textContent!.replace(/\s+/g, ' ').trim();
    let down = true;
    intake = {
      context: vi.fn().mockResolvedValue({ capabilities: { view_queue: allowed } }),
      queue: vi.fn(() => (down ? Promise.reject(new Error('No answer in this test')) : Promise.resolve({ items: [], next_cursor: null }))),
    } as never;
    const { f, el } = await render();
    await until(
      () => card(el).includes('Couldn’t read'),
      () => f.detectChanges(),
    );
    expect(card(el)).toContain('Couldn’t read the requests to review and the families ready to hand out, so more may need you.');
    expect(card(el)).not.toContain('Nothing needs you now.');
    down = false;
    [...el.querySelectorAll<HTMLButtonElement>('.now button')].find((b) => b.textContent!.includes('Try again'))!.click();
    await until(
      () => card(el).includes('Nothing needs you now.'),
      () => f.detectChanges(),
    );
    expect(card(el)).not.toContain('Couldn’t read');
    // The operations that end within a week stand here too: unread, they are named, and Try again reads every program again.
    const round = TestBed.inject(CurrentRound);
    round.reading.set(true);
    f.detectChanges();
    expect(card(el)).toContain('Checking requests and stock…');
    round.rows.set([]);
    round.reading.set(false);
    f.detectChanges();
    expect(card(el)).toContain('Couldn’t read the operations that end soon, so more may need you.');
    expect(card(el)).not.toContain('Nothing needs you now.');
    const load = vi.spyOn(round, 'load').mockImplementation(async () => round.complete.set(true));
    [...el.querySelectorAll<HTMLButtonElement>('.now button')].find((b) => b.textContent!.includes('Try again'))!.click();
    expect(load.mock.calls).toEqual([[true]]);
    await until(
      () => card(el).includes('Nothing needs you now.'),
      () => f.detectChanges(),
    );
    TestBed.resetTestingModule();
    // Someone who reviews nothing: the lists are refused, and the reason comes a moment later. Nothing "could not be read".
    let answer: (v: object) => void = () => undefined;
    intake = {
      context: vi.fn(() => new Promise((done) => (answer = done))),
      queue: vi.fn().mockRejectedValue(new Error('Refused in this test')),
    } as never;
    const none = await render();
    await until(
      () => none.el.textContent!.includes('Not counted'),
      () => none.f.detectChanges(),
    );
    expect(card(none.el)).toContain('Checking requests and stock…');
    answer({ capabilities: { view_queue: { allowed: false, reasons: [] } } });
    await until(
      () => card(none.el).includes('Nothing needs you now.'),
      () => none.f.detectChanges(),
    );
    expect(card(none.el)).not.toContain('Couldn’t read');
    intake = {
      context: vi.fn().mockResolvedValue({ capabilities: { view_queue: allowed } }),
      queue: vi.fn().mockResolvedValue({ items: queueRows(), next_cursor: null }),
    };
  });
  it('live run X6 (25 Dec 2026): each figure shows as its own list is read, without waiting for any other answer', async () => {
    const context = vi.fn(() => new Promise(() => undefined));
    let toReview: (v: object) => void = () => undefined;
    intake = {
      context,
      queue: vi.fn((q: { stage?: string }) =>
        q.stage
          ? Promise.resolve({
              items: q.stage === 'waiting' ? [{ intake: { stage: 'waiting', eligible_from: '2099-01-01' } }] : [],
              next_cursor: null,
            })
          : new Promise((done) => (toReview = done)),
      ),
    } as never;
    const { f, el } = await render();
    const card = (label: string) => [...el.querySelectorAll('app-kpi-card')].find((c) => c.textContent!.includes(label))!;
    // Neither who reviews nor the review list has answered yet.
    await until(
      () => card('Families waiting').textContent!.includes('Families waiting1'),
      () => f.detectChanges(),
    );
    expect(card('Requests to review').textContent).toContain('…');
    toReview({ items: queueRows(), next_cursor: null });
    await until(
      () => card('Requests to review').textContent!.includes('Requests to review3'),
      () => f.detectChanges(),
    );
    intake = {
      context: vi.fn().mockResolvedValue({ capabilities: { view_queue: allowed } }),
      queue: vi.fn().mockResolvedValue({ items: queueRows(), next_cursor: null }),
    };
  });
  it('Waiting and Ready to hand out keep their breakdown beside the figure at zero, so neither card has an empty half', async () => {
    intake = {
      context: vi.fn().mockResolvedValue({ capabilities: { view_queue: allowed } }),
      queue: vi.fn((q: { stage?: string }) => Promise.resolve({ items: q.stage ? [] : queueRows(), next_cursor: null })),
    } as never;
    const { f, el } = await render();
    const card = (note: string) => [...el.querySelectorAll('app-kpi-card')].find((c) => c.textContent!.includes(note));
    await until(
      () => !!card('None waiting') && !!card('None to hand out'),
      () => f.detectChanges(),
    );
    const side = (note: string) => card(note)!.querySelector('.kside')?.textContent!.replace(/\s+/g, '');
    expect(side('None waiting')).toBe('Within7days0Later0');
    expect(side('None to hand out')).toBe('Approved0Stockheld0');
    intake = {
      context: vi.fn().mockResolvedValue({ capabilities: { view_queue: allowed } }),
      queue: vi.fn().mockResolvedValue({ items: queueRows(), next_cursor: null }),
    };
  });
  it('an older server without these fields says so; the rest of the page keeps its figures', async () => {
    const { relief_by_barangay: _b, relief_by_item: _i, ...older } = SUMMARY.relief.data;
    const { card, el } = await render(() => ({ ...SUMMARY, relief: ok(older) }));
    expect(card('rb-h').textContent).toContain('Hand-outs by barangay can’t be shown yet.');
    expect(card('ri-h').textContent).toContain('Hand-outs by item can’t be shown yet.');
    expect(el.textContent).toContain('Handed out this week4');
    // 19 Dec 2026: the Released card opens Requests › Collected, the requests whose relief was released or received.
    const released = [...el.querySelectorAll('app-kpi-card')].find((c) => c.textContent!.includes('Handed out this week'))!;
    expect(released.querySelector('a')?.getAttribute('href')).toBe('/sakuna/relief-and-logistics/needs?stage=given_out');
    // Matrix G Q9: without Reports, the note says the list counts each family's request, on every date.
    expect(released.textContent).toContain('The list shows each family’s request, all dates');
  });
  it('with Reports, the handed-out figure opens Reports’ relief on the same days, which counts the same thing (matrix G Q9)', async () => {
    const reader: Person = {
      ...who,
      tabs: {
        sakuna: {
          subs: ['relief-and-logistics', 'reports-and-executive'],
          items: { 'Relief & logistics': ['View'], 'Reports & executive': ['View'] },
        },
      },
    };
    const { el } = await render(undefined, [], [], undefined, { person: reader });
    const released = [...el.querySelectorAll('app-kpi-card')].find((c) => c.textContent!.includes('Handed out this week'))!;
    expect(released.querySelector('a')?.getAttribute('href')).toBe('/sakuna/reports-and-executive?period=7');
    expect(released.textContent).toContain('Times relief was given');
    expect(released.textContent).not.toContain('all dates');
  });
  it('with one barangay chosen at the top, the hand-outs follow it and the banner says what does (matrix G M11)', async () => {
    const { el, api, f } = await render(undefined, [], [], undefined, { scope: 'Tawad' });
    await until(
      () => api.summary.mock.calls.some(([q]) => q['barangay_id'] === 'b1') && !!el.querySelector('table.rb'),
      () => f.detectChanges(),
    );
    const rows = Array.from(el.querySelectorAll('table.rb tbody tr')).map((r) => r.querySelector('td')!.textContent!.trim());
    expect(rows).toEqual(['Tawad']);
    expect(el.textContent).toContain('Barangay Tawad: hand-outs only; requests and stock are for the whole town');
    expect(el.textContent).toContain('Handed out this week3');
  });
  it('the Low stock card says no stock is recorded yet when there is no batch at all (19 Dec 2026)', async () => {
    const empty = { ...SUMMARY, stock: ok({ authority: 'test_only', lots: 0, low_stock_lots: 0, unknown_lots: 0, items_low: [] }) };
    const { el } = await render(() => empty);
    const low = [...el.querySelectorAll('app-kpi-card')].find((c) => c.textContent!.includes('No stock yet'));
    expect(low).toBeTruthy();
    expect(el.textContent).not.toContain('None below its low-stock level');
  });

  describe('D2 (25 Dec 2026): the figures of someone sent only their own warehouses', () => {
    /** What both servers send the disaster office while the MSWDO hands out: an ordinary answer full of zeros. */
    const ZEROS = {
      ...SUMMARY,
      stock: ok({ authority: 'test_only', lots: 0, low_stock_lots: 0, unknown_lots: 0, items_low: [] }),
      relief: ok({ ...SUMMARY.relief.data, releases_in_range: 0, relief_by_barangay: [], relief_by_item: [] }),
    };
    const stockOf = (more: object = {}) => ({ capabilities: { view_inventory: true }, warehouses: [], items: [], ...more });
    const kpi = (el: HTMLElement, label: string) =>
      [...el.querySelectorAll('app-kpi-card')].find((c) => c.textContent!.includes(label))!.textContent!.replace(/\s+/g, ' ');

    it('with no warehouse assigned, the cards say so instead of a zero, and nothing says there is no stock', async () => {
      const { el, card, f } = await render(() => ZEROS, [], [], undefined, { stock: stockOf({ unassigned: true }) });
      await until(
        () => card('rs-h').textContent!.includes('You aren’t assigned to a warehouse yet'),
        () => f.detectChanges(),
      );
      expect(card('rs-h').textContent).toContain('Ask the Super Admin.');
      expect(kpi(el, 'Batches low')).toMatch(/Batches low ?– ?You aren’t assigned to a warehouse yet/);
      expect(kpi(el, 'Handed out this week')).toMatch(/Handed out this week ?– ?You aren’t assigned to a warehouse yet/);
      for (const id of ['rb-h', 'ri-h'])
        expect(card(id).textContent).toContain('Hand-outs are counted from your own warehouses, and you aren’t assigned to one yet.');
      const text = el.textContent!;
      expect(text).not.toContain('No stock yet');
      expect(text).not.toContain('No relief was handed out');
      expect(text).not.toContain('0 batches');
    });

    it('with their own warehouses empty, the words say whose, and never that the town has none', async () => {
      const { el, card, f } = await render(() => ZEROS, [], [], undefined, {
        stock: stockOf({ warehouses: [{ id: 'w1', name: 'Sample warehouse' }] }),
      });
      await until(
        () => card('rs-h').textContent!.includes('No stock yet in your warehouses. Receive stock to start.'),
        () => f.detectChanges(),
      );
      expect(kpi(el, 'Batches low')).toContain('No stock yet in your warehouses');
      expect(card('rb-h').textContent).toContain('No relief was handed out from your warehouses this week.');
      expect(card('ri-h').textContent).toContain('Nothing was handed out from your warehouses this week.');
      expect(kpi(el, 'Handed out this week')).toContain('Times relief was given, from your warehouses');
      expect(el.querySelector('.path')!.textContent).toContain('None in your warehouses');
      // On a phone these words are wider than their step: they wrap, they aren't cut off.
      expect(getComputedStyle(el.querySelector('.path small')!).whiteSpace).not.toBe('nowrap');
    });

    it('the Super Admin, who is sent every warehouse, still reads that there is none', async () => {
      const { card, f } = await render(() => ZEROS, [], [], undefined, { person: { ...who, superAdmin: true }, stock: stockOf() });
      await until(
        () => card('rs-h').textContent!.includes('No stock yet. Receive stock to start.'),
        () => f.detectChanges(),
      );
      expect(card('rb-h').textContent).toContain('No relief was handed out this week.');
      expect(card('ri-h').textContent).toContain('Nothing was handed out this week.');
    });

    it('How relief works says that no operation gives relief only to the Super Admin, and nothing while the programs are unread', async () => {
      const step = (el: HTMLElement) => el.querySelectorAll('.path li')[1].querySelector('small')!.textContent;
      for (const [superAdmin, words] of [
        [false, 'None you can see'],
        [true, 'None giving now'],
      ] as const) {
        const { el, f } = await render(undefined, [], [], undefined, { person: { ...who, superAdmin } });
        const round = TestBed.inject(CurrentRound);
        expect(step(el)).toBe('Operations');
        round.rows.set([]);
        f.detectChanges();
        // A program that couldn't be read: nothing is known yet.
        expect(step(el)).toBe('Operations');
        round.complete.set(true);
        f.detectChanges();
        expect(step(el)).toBe(words);
        TestBed.resetTestingModule();
      }
    });
  });

  it('Needs you now lists the stock problems by kind, each with a button to Inventory on that status (redesign brief, 21 Dec 2026)', async () => {
    // Plain tally (Ella, 22 Dec 2026): the lines count Inventory's rows, each item in each warehouse; one item a batch here.
    const lot = (id: string, balance: object, over: object = {}) => ({
      lot_id: id,
      lot_code: 'SAMPLE-' + id,
      warehouse: { id: 'w1', name: 'Sample warehouse' },
      item: { id: 'i-' + id, name: 'Sample item ' + id },
      unit: { unit_code: 'pack', precision: 0 },
      expiry_kind: 'known',
      expires_on: '2099-01-01',
      opening: { state: 'declared' },
      balance: { on_hand: '10', reserved: '0', quarantined: '0', available: '10', low_stock: false, ...balance },
      ...over,
    });
    const lots = [
      lot('a', {}),
      lot('b', { available: '0', on_hand: '0', low_stock: true }),
      lot('c', {}, { expires_on: '2020-01-01' }),
      lot('d', {}, { opening: { state: 'unknown', declaration: null } }),
      lot('e', { available: '1', on_hand: '1', low_stock: true }),
    ];
    const { el, f } = await render(undefined, [], lots);
    const stockLines = () =>
      [...el.querySelectorAll('.alerts li')].filter((li) => li.querySelector('a')?.getAttribute('href')?.includes('/inventory'));
    await until(
      () => stockLines().length === 4,
      () => f.detectChanges(),
    );
    const lines = stockLines().map(
      (li) => li.querySelector('.tag')!.textContent!.trim() + ' ' + li.querySelector('.at')!.textContent!.trim(),
    );
    expect(lines).toEqual([
      '1 item has stock past its expiry date',
      '1 item has nothing left to give',
      '1 item is not counted yet',
      '1 item is low',
    ]);
    expect(stockLines()[0]!.querySelector('a')!.textContent!.trim()).toBe('See them');
    expect(stockLines()[0]!.querySelector('a')!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/inventory?status=expired');
    // Stock on hand: the same words as Inventory, most urgent first.
    const tags = [...el.querySelectorAll('[aria-labelledby="rs-h"] .bars .tag')].map((t) => t.textContent!.trim());
    expect(tags).toEqual(['Expired', 'Out', 'Not counted', 'Low', 'In stock']);
    // Review at 1017 px (22 Dec 2026): the batch not counted yet says so plainly, with no empty bar and no "Not recorded".
    const rows = [...el.querySelectorAll('[aria-labelledby="rs-h"] .bars li')];
    const uncounted = rows.find((li) => li.querySelector('.tag')!.textContent!.trim() === 'Not counted')!;
    expect(uncounted.querySelector('.bar')).toBeNull();
    expect(uncounted.textContent).toContain('Not counted yet.');
    expect(el.querySelector('[aria-labelledby="rs-h"]')!.textContent).not.toContain('Not recorded');
    // 30 Dec 2026: nor does one that is used up: words, not an empty bar and "0 free of 0 packs".
    const out = rows.find((li) => li.querySelector('.tag')!.textContent!.trim() === 'Out')!;
    expect(out.querySelector('.bar')).toBeNull();
    expect(out.textContent).toContain('Nothing left in this batch.');
    expect(out.textContent).not.toContain('free of');
    expect(rows.filter((li) => li.querySelector('.bar')).length).toBe(3);
  });
  it('says how much is on hand when all of a batch is held and none is free (30 Dec 2026)', async () => {
    const held = {
      lot_id: 'held',
      lot_code: 'SAMPLE-held',
      warehouse: { id: 'w1', name: 'Sample warehouse' },
      item: { id: 'i-held', name: 'Sample item' },
      unit: { unit_code: 'pack', precision: 0 },
      expiry_kind: 'not_applicable',
      expires_on: null,
      opening: { state: 'declared' },
      balance: { on_hand: '40', reserved: '40', quarantined: '0', available: '0', low_stock: true },
    };
    const { el, f } = await render(undefined, [], [held]);
    await until(
      () => !!el.querySelector('[aria-labelledby="rs-h"] .bars li'),
      () => f.detectChanges(),
    );
    const row = el.querySelector('[aria-labelledby="rs-h"] .bars li')!;
    expect(row.querySelector('.bar')).toBeNull();
    expect(row.querySelector('.bv')!.textContent!.trim()).toBe('None free to give: 40 packs on hand.');
    expect(row.querySelector('.tag')!.textContent!.trim()).toBe('Out');
  });
  it('counts the newest batch of a warehouse that has had more than 50 (25 Dec 2026)', async () => {
    const lot = (n: number, balance: object = {}) => ({
      lot_id: 'lot-' + n,
      lot_code: 'SAMPLE-' + n,
      warehouse: { id: 'w1', name: 'Sample warehouse' },
      item: { id: 'i-' + n, name: 'Sample item ' + n },
      unit: { unit_code: 'pack', precision: 0 },
      expiry_kind: 'not_applicable',
      expires_on: null,
      opening: { state: 'declared' },
      balance: { on_hand: '10', reserved: '0', quarantined: '0', available: '10', low_stock: false, ...balance },
    });
    const lots = [...Array.from({ length: 50 }, (_, i) => lot(i + 1)), lot(51, { available: '1', on_hand: '1', low_stock: true })];
    const { el, f } = await render(undefined, [], lots);
    const block = () => el.querySelector('[aria-labelledby="rs-h"]')!;
    await until(
      () => block().querySelectorAll('.bars li').length === 6,
      () => f.detectChanges(),
    );
    expect(block().textContent).toContain('6 of 51 batches in 1 warehouse, most urgent first');
    expect(block().querySelector('.bars li')!.textContent).toContain('Sample item 51');
    expect([...el.querySelectorAll('.alerts li')].some((li) => li.textContent!.replace(/\s+/g, ' ').includes('item is low'))).toBe(true);
  });
  it("End-to-end run (22 Dec 2026): reads every warehouse, so a fourth warehouse's low batch is listed and named", async () => {
    const lot = (id: string, w: string, balance: object = {}) => ({
      lot_id: id,
      lot_code: 'SAMPLE-' + id,
      warehouse: { id: w, name: 'Sample warehouse ' + w },
      item: { id: 'i1', name: 'Sample food pack' },
      unit: { unit_code: 'pack', precision: 0 },
      expiry_kind: 'not_applicable',
      expires_on: null,
      opening: { state: 'declared' },
      balance: { on_hand: '10', reserved: '0', quarantined: '0', available: '10', low_stock: false, ...balance },
    });
    const warehouses = ['w1', 'w2', 'w3', 'w4', 'w5'].map((id) => ({ id, name: 'Sample warehouse ' + id }));
    const lots = [lot('a', 'w1'), lot('b', 'w2'), lot('c', 'w3'), lot('d', 'w4', { available: '1', on_hand: '1', low_stock: true })];
    const { el, f } = await render(undefined, [], lots, warehouses);
    const block = () => el.querySelector('[aria-labelledby="rs-h"]')!;
    await until(
      () => block().querySelectorAll('.bars li').length === 4,
      () => f.detectChanges(),
    );
    expect(block().textContent).toContain('4 of 4 batches in 4 warehouses, most urgent first');
    expect(block().textContent).not.toContain('the first');
    expect(block().querySelector('.bars li .tag')!.textContent!.trim()).toBe('Low');
    expect(block().querySelector('.bars li')!.textContent).toContain('Sample warehouse w4');
  });
});
