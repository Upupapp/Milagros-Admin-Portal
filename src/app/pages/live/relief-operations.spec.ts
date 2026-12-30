import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { AccessService, type Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { API_CONFIG } from '../../core/api-config';
import { PinnedDisasters } from '../../core/disasters-api';
import { ReliefApi, type ReliefCycle } from '../../core/relief-api';
import { CurrentRound, type CurrentRoundRow } from '../../core/relief-current-round';
import type { ProgramRuleSummary } from '../../core/relief-program-summary';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefListsApi } from '../../core/relief-lists-api';
import type { StaffQueueQuery } from '../../core/relief-intake-types';
import { Toasts } from '../../core/toast';
import { until } from '../../../testing/until';
import {
  ReliefOperationsPage,
  closeCarriesOn,
  countHandedOut,
  handedOutText,
  openRequests,
  operationDates,
  operationStatus,
} from './relief-operations';

const old = '00000000-0000-4000-8000-0000000000c1',
  next = '00000000-0000-4000-8000-0000000000c2';
const row = (key: string, cycleId = next, open = true): CurrentRoundRow => ({
  program: { key, label: key },
  cycleId,
  label: cycleId === next ? 'Typhoon Kristine relief, Dec 2026' : 'Regular relief, Dec 2026–Mar 2027',
  opens_at: '2026-12-01T00:00:00Z',
  closes_at: '2027-03-01T00:00:00Z',
  office_id: 'office',
  open,
  canMove: true,
});

describe('Close operation: where its requests carry on (19 Dec 2026)', () => {
  it('names the other open operation when every program moved there, and says nothing when one would be left out', () => {
    const none = { cycle_id: old, programs: [] };
    expect(closeCarriesOn(none, [row('tulong_food'), row('tulong_medical')])).toBe('Typhoon Kristine relief, Dec 2026');
    expect(closeCarriesOn({ cycle_id: old, programs: [{ key: 'tulong_food', label: 'Food' }] }, [row('tulong_food', old)])).toBe('');
    expect(closeCarriesOn(none, [row('tulong_food'), row('tulong_medical', next, false)])).toBe('');
    expect(closeCarriesOn(none, [])).toBe('');
    expect(closeCarriesOn(none, null)).toBe('');
  });
});

describe('relief plan 4.1 and 5.10: the Operations list', () => {
  it('says the dates plainly: an open-ended operation runs until closed, a closed one to the day it closed', () => {
    const opens = '2026-12-01T00:00:00+08:00';
    expect(operationDates({ opens_at: opens, closes_at: '2027-03-01T00:00:00+08:00', closed_at: null, active: true })).toBe(
      '1 Dec 2026 to 1 Mar 2027',
    );
    expect(operationDates({ opens_at: opens, closes_at: '2027-12-01T00:00:00+08:00', closed_at: null, active: true })).toBe(
      '1 Dec 2026, until closed',
    );
    expect(
      operationDates({ opens_at: opens, closes_at: '2027-12-01T00:00:00+08:00', closed_at: '2026-12-18T05:00:00Z', active: false }),
    ).toBe('1 Dec 2026 to 18 Dec 2026');
    // 30 Dec 2026: closed on the day it opened, it names that day once.
    expect(
      operationDates({ opens_at: opens, closes_at: '2027-12-01T00:00:00+08:00', closed_at: '2026-12-01T05:00:00Z', active: false }),
    ).toBe('1 Dec 2026');
  });
});

describe('relief stage C: a draft operation reads Draft (21 Dec 2026)', () => {
  it('words each status the server sends, and an older server by active and closed', () => {
    expect(operationStatus({ active: true, closed_at: null, status: 'draft' })).toEqual({ label: 'Draft', tone: 'tone-gold' });
    expect(operationStatus({ active: true, closed_at: null, status: 'scheduled' }).label).toBe('Scheduled');
    expect(operationStatus({ active: true, closed_at: null, status: 'open' }).label).toBe('Open');
    expect(operationStatus({ active: true, closed_at: '2026-12-20T00:00:00Z', status: 'closed' }).label).toBe('Closed');
    expect(operationStatus({ active: true, closed_at: null }).label).toBe('Open');
  });
});

describe('Archived operations on the Operations list (22 Dec 2026)', () => {
  afterEach(() => TestBed.resetTestingModule());
  const who: Person = {
    id: 'staff-person',
    name: 'Synthetic relief staff',
    role: 'Test',
    superAdmin: false,
    scope: 'lgu',
    tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View', 'Manage relief catalogue'] } } },
  };
  const op = (n: number, over: Partial<ReliefCycle> = {}): ReliefCycle =>
    ({
      id: '00000000-0000-4000-8000-0000000000e' + n,
      version: 1,
      office_id: 'office',
      code: 'SAMPLE-OP-' + n,
      name: 'Sample operation ' + n,
      opens_at: '2026-1' + n + '-01T00:00:00Z',
      closes_at: '2027-03-01T00:00:00Z',
      event_id: null,
      active: true,
      kind: 'regular',
      closed_at: null,
      provenance: { source: 'Sample', checked_at: '2026-12-01T00:00:00Z', expires_at: '2027-12-01T00:00:00Z' },
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      ...over,
    }) as ReliefCycle;
  /** Handed out requests by operation: one request per family unless `twice` names a family with two. */
  const given = (byOp: Record<string, number>, fail: string[] = []) =>
    vi.fn(async (q: StaffQueueQuery) => {
      if (fail.includes(q.cycle_id!)) throw new Error('Not readable in this test');
      const n = byOp[q.cycle_id!] ?? 0;
      return {
        items: Array.from({ length: n }, (_, i) => ({
          family: { family_id: 'fam-' + i },
          operation: { id: q.cycle_id, code: 'X', name: 'X' },
        })),
        next_cursor: null,
      };
    });
  async function setup(
    items: ReliefCycle[],
    opts: {
      rows?: CurrentRoundRow[];
      summaries?: ProgramRuleSummary[];
      queue?: ReturnType<typeof given>;
      close?: string;
      superAdmin?: boolean;
      /** Every relief program was read (as CurrentRound says it); false after a failed read. */
      complete?: boolean;
      /** No signal when the page opens. */
      down?: boolean;
    } = {},
  ) {
    const me = { ...who, superAdmin: !!opts.superAdmin };
    const current = {
      rows: signal<CurrentRoundRow[] | null>(opts.rows ?? []),
      summaries: signal(opts.summaries ?? []),
      complete: signal(opts.complete ?? true),
      stale: signal(false),
      shownAt: signal<number | null>(null),
      load: vi.fn().mockResolvedValue(undefined),
    };
    const intakesQueue = opts.queue ?? given({});
    const cycles = vi.fn(async () => ({ items, next_cursor: null as string | null }));
    if (opts.down) cycles.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
    const api = {
      cycles,
      archiveCycle: vi.fn(async (id: string, b: { expected_version: number }, on: boolean) => ({
        ...items.find((c) => c.id === id)!,
        version: b.expected_version + 1,
        archived_at: on ? '2026-12-22T01:00:00Z' : null,
        status: on ? 'archived' : 'closed',
      })),
    };
    // Nobody is affected by closing an operation, unless a test says so.
    const nobody = { open: true, programs: [], approved: 0, under_review: 0, waiting: 0, server_time: '' };
    Object.assign(api, { closeImpact: vi.fn(async (id: string) => ({ cycle_id: id, ...nobody })) });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current: signal(me), signedIn: signal({ id: me.id }), viewingAs: signal(null) } },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
        { provide: ReliefApi, useValue: api },
        { provide: ReliefIntakeApi, useValue: { queue: intakesQueue } },
        {
          provide: ReliefListsApi,
          useValue: { served: vi.fn().mockResolvedValue([]), lists: vi.fn().mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'x')) },
        },
        { provide: PinnedDisasters, useValue: { items: signal([{ id: 'ev-ben', name: 'Typhoon Ben' }]), refresh: vi.fn() } },
        { provide: CurrentRound, useValue: current },
      ],
    });
    if (opts.close) await TestBed.inject(Router).navigateByUrl('/?close=' + opts.close);
    const fixture = TestBed.createComponent(ReliefOperationsPage);
    const el = fixture.nativeElement as HTMLElement;
    const render = () => {
      fixture.detectChanges();
      return el.textContent ?? '';
    };
    await until(
      () => fixture.componentInstance.rows() !== null || !!fixture.componentInstance.failure(),
      () => render(),
    );
    render();
    const button = (name: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === name);
    const chip = (start: string) =>
      [...el.querySelectorAll<HTMLButtonElement>('.segbar button')].find((b) => b.textContent?.trim().startsWith(start));
    return { page: fixture.componentInstance, el, api, render, button, chip, queue: intakesQueue, current };
  }
  const closed = { closed_at: '2026-12-20T00:00:00Z', status: 'closed' as const };

  it('edge matrix N23 (24 Dec 2026): a close link for a closed or unknown operation says why no form opened', async () => {
    const shut = await setup([op(1, { archived_at: null, status: 'open' }), op(2, { ...closed, archived_at: null })], { close: op(2).id });
    expect(shut.render()).toContain('That relief operation is closed already, so there is nothing to close.');
    TestBed.resetTestingModule();
    const gone = await setup([op(1, { archived_at: null, status: 'open' })], { close: 'not-a-real-operation' });
    expect(gone.render()).toContain('That relief operation isn’t in the list.');
    TestBed.resetTestingModule();
    const plain = await setup([op(1, { archived_at: null, status: 'open' })]);
    expect(plain.page.closeNote()).toBe('');
  });

  it('keeps archived operations under Archived, and archives a closed one from its row', async () => {
    const x = await setup([
      op(1, { archived_at: null, status: 'open' }),
      op(2, { ...closed, archived_at: null }),
      op(3, { ...closed, archived_at: '2026-12-21T00:00:00Z', status: 'archived' }),
    ]);
    let text = x.render();
    expect(text).toContain('Current · 2');
    expect(text).toContain('Archived · 1');
    expect(text).toContain('Sample operation 2');
    expect(text).not.toContain('Sample operation 3');
    x.button('Archive')!.click();
    await until(
      () => x.render().includes('Sample operation 2 is archived.'),
      () => x.render(),
    );
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toContain('Sample operation 2 is archived. It is under Archived.');
    expect(x.api.archiveCycle).toHaveBeenCalledWith(op(2).id, expect.objectContaining({ expected_version: 1 }), true);
    text = x.render();
    expect(text).toContain('Current · 1');
    expect(text).toContain('Archived · 2');
    x.chip('Archived ·')!.click();
    text = x.render();
    expect(text).toContain('Sample operation 3');
    expect(text).toContain('Archived');
    expect(x.button('Bring back')).toBeTruthy();
  });

  it("Connected modules (23 Dec 2026): from a disaster's Relief tab, only its operations, with Show all", async () => {
    const x = await setup([op(1, { event_id: 'ev-ben', kind: 'disaster', name: 'Typhoon Ben relief' }), op(2)], { superAdmin: true });
    x.page.eventId.set('ev-ben');
    let text = x.render();
    expect(text).toContain('Operations for Typhoon Ben.');
    expect(text).toContain('Typhoon Ben relief');
    expect(text).not.toContain('Sample operation 2');
    x.button('Show all operations')!.click();
    text = x.render();
    expect(text).toContain('Sample operation 2');
    expect(text).not.toContain('Operations for Typhoon Ben.');
    // A disaster with no operation yet says so, with the next step.
    x.page.eventId.set('ev-none');
    expect(x.render()).toContain('No relief operation is linked to this disaster yet.');
  });

  it('End-to-end run (22 Dec 2026): a double click on Close operation sends the close once', async () => {
    const x = await setup([op(1, { archived_at: null, status: 'open' })]);
    const api = x.api as typeof x.api & { closeCycle: ReturnType<typeof vi.fn> };
    api.closeCycle = vi.fn(async () => ({ ...op(1), ...closed, version: 2 }));
    x.page.closing.set(op(1));
    x.page.reason.set('The hand-out is done.');
    const first = x.page.close();
    const second = x.page.close();
    await Promise.all([first, second]);
    expect(api.closeCycle).toHaveBeenCalledTimes(1);
  });

  it('S10 (25 Dec 2026): Close operation takes the reader to its card; Keep it open and Escape give the focus back', async () => {
    const x = await setup([op(1, { archived_at: null, status: 'open' })]);
    const api = x.api as typeof x.api & { closeImpact: ReturnType<typeof vi.fn> };
    api.closeImpact = vi.fn(async () => ({
      cycle_id: op(1).id,
      open: true,
      programs: [],
      approved: 0,
      under_review: 0,
      waiting: 0,
      server_time: '2026-12-25T00:00:00Z',
    }));
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    x.render();
    const row = x.button('Close operation')!;
    const open = async () => {
      row.focus();
      row.click();
      await until(
        () => document.activeElement?.id === 'close-h',
        () => x.render(),
      );
    };
    await open();
    x.button('Keep it open')!.click();
    await until(
      () => document.activeElement === row,
      () => x.render(),
    );
    await open();
    const escape = () => x.el.querySelector('#close-h')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    // A reason already typed is asked about first.
    x.page.reason.set('The hand-out is done.');
    escape();
    expect(ask).toHaveBeenCalledOnce();
    expect(x.page.closing()).not.toBeNull();
    ask.mockReturnValue(true);
    escape();
    expect(x.page.closing()).toBeNull();
    await until(
      () => document.activeElement === row,
      () => x.render(),
    );
    ask.mockRestore();
  });

  it('DR-48: closing opens the operation’s own page on its closing report', async () => {
    const x = await setup([op(1, { archived_at: null, status: 'open' })]);
    const api = x.api as typeof x.api & { closeCycle: ReturnType<typeof vi.fn> };
    api.closeCycle = vi.fn(async () => ({ ...op(1), ...closed, version: 2 }));
    const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    x.page.closing.set(op(1));
    x.page.reason.set('The hand-out is done.');
    await x.page.close();
    expect(go).toHaveBeenCalledWith(['/sakuna/relief-and-logistics/operations', op(1).id], { fragment: 'op-report' });
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toContain('Sample operation 1 is closed. Its closing report is ready.');
  });

  it('a draft that is put away is not said to have a closing report (29 Dec 2026)', async () => {
    const x = await setup([op(1, { archived_at: null, draft: true })]);
    const api = x.api as typeof x.api & { closeCycle: ReturnType<typeof vi.fn> };
    api.closeCycle = vi.fn(async () => ({ ...op(1), ...closed, draft: true, version: 2 }));
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    x.page.closing.set(op(1, { draft: true }));
    x.page.impact.set({ approved: 0, under_review: 0, waiting: 0, programs: [] } as never);
    // The form has the words of its button, not those for an operation that is running.
    const form = x.render();
    expect(form).toContain('Put the draft Sample operation 1 away');
    expect(form).toContain('It was never started, so no family is waiting for it.');
    expect(form).toContain('Why are you putting it away?');
    expect(form).toContain('Keep the draft');
    expect(form).not.toContain('Close operation');
    x.page.reason.set('Made by mistake.');
    await x.page.close();
    const said = TestBed.inject(Toasts)
      .list()
      .map((t) => t.text);
    expect(said).toEqual(['The draft Sample operation 1 is put away. It was never started.']);
  });

  it('Walkthrough (23 Dec 2026): the close panel says plainly when nobody is waiting, and counts them when some are', async () => {
    const x = await setup([op(1, { archived_at: null, status: 'open' })]);
    const impact = { cycle_id: op(1).id, open: true, programs: [], server_time: '2026-12-23T00:00:00Z' };
    x.page.closing.set(op(1));
    x.page.stuck.set([]);
    x.page.impact.set({ ...impact, approved: 0, under_review: 0, waiting: 0 });
    let text = x.render();
    expect(text).toContain('No approved family is still waiting to collect.');
    expect(text).toContain('No request is under review or waiting.');
    expect(text).not.toContain('0 approved');
    // N2 (25 Dec 2026): the grey Close operation says which box it waits for.
    expect(text).toContain('Fill in why you are closing it.');
    x.page.reason.set('The hand-out is done.');
    expect(x.render()).not.toContain('Fill in why you are closing it.');
    x.page.impact.set({ ...impact, approved: 2, under_review: 1, waiting: 0 });
    text = x.render();
    expect(text).toContain('2 approved, not collected yet');
    expect(text).toContain('1 under review and 0 waiting');
    expect(text).not.toContain('No request is under review or waiting.');
  });

  it('matrix G: closing with an appeal or a waiting request lists them to decide first, and asks before closing anyway', async () => {
    const id = op(1).id;
    const lists: Record<string, unknown[]> = {
      waiting: [
        {
          intake: { id: 'req-w', stage: 'waiting', eligible_from: '2026-12-30' },
          family: { family_name: 'Sample family A' },
          operation: { id },
        },
      ],
      'to review': [
        { intake: { id: 'req-a', stage: 'appeal_under_review' }, family: { family_name: 'Sample family B' }, operation: { id } },
      ],
      given_out: [{ intake: { id: 'req-g', stage: 'given_out' }, family: { family_name: 'Sample family C' }, operation: { id } }],
    };
    const queue = vi.fn(async (q: StaffQueueQuery) => ({
      items: q.cycle_id === id ? (lists[q.stage ?? 'to review'] ?? []) : [],
      next_cursor: null,
    }));
    const x = await setup([op(1, { archived_at: null, status: 'open', event_id: 'ev-ben', kind: 'disaster' })], {
      queue: queue as unknown as ReturnType<typeof given>,
    });
    const api = x.api as typeof x.api & { closeImpact: ReturnType<typeof vi.fn>; closeCycle: ReturnType<typeof vi.fn> };
    api.closeImpact = vi.fn(async () => ({
      cycle_id: id,
      open: true,
      programs: [],
      approved: 0,
      under_review: 1,
      waiting: 1,
      server_time: '',
    }));
    api.closeCycle = vi.fn(async () => ({ ...op(1), ...closed, version: 2 }));
    await x.page.startClose(op(1, { event_id: 'ev-ben' }));
    const text = x.render();
    expect(text).toContain('Decide these first: once the operation is closed, nobody can approve them.');
    expect(x.page.stuck()!.map((r) => r.family)).toEqual(['Sample family B', 'Sample family A']);
    expect(text).toContain('Sample family B · Appeal waiting for a decision');
    expect(text).toContain('Sample family A · On the waiting list until 30 Dec 2026');
    expect(text).not.toContain('Sample family C');
    const link = [...x.el.querySelectorAll('.stuck a')].map((a) => a.getAttribute('href'));
    expect(link).toEqual(['/sakuna/relief-and-logistics/needs/req-a', '/sakuna/relief-and-logistics/needs/req-w']);
    x.page.reason.set('The response has ended.');
    x.render();
    const closeBtn = () =>
      [...x.el.querySelectorAll<HTMLButtonElement>('button.danger')].find((b) => b.textContent!.trim() === 'Close operation')!;
    expect(closeBtn().disabled).toBe(true);
    await x.page.close();
    expect(api.closeCycle).not.toHaveBeenCalled();
    (x.el.querySelector('.stuck input[type=checkbox]') as HTMLInputElement).click();
    x.render();
    expect(closeBtn().disabled).toBe(false);
    // G3.4 / FI-32: a new operation for the same disaster starts on it.
    expect(x.page.newQuery(op(1, { event_id: 'ev-ben' }))).toEqual({ kind: 'disaster', event: 'ev-ben' });
  });

  it('matrix S S7.11 (25 Dec 2026): closing an operation a program is half moved out of says so, offers Finish the move, and waits for a tick', async () => {
    const summaries: ProgramRuleSummary[] = [
      {
        key: 'tulong_food',
        label: 'Food / Relief Assistance',
        state: 'published',
        summary: '',
        cycleId: op(1).id,
        unfinished: {
          cycleId: op(2).id,
          cycleLabel: 'Sample operation 2',
          fromId: op(1).id,
          fromLabel: 'Sample operation 1',
          fromOpen: true,
          savedAt: '2026-12-24T16:33:05Z',
          move: true,
          publishable: true,
        },
      },
    ];
    const x = await setup([op(1, { archived_at: null, status: 'open' }), op(2, { archived_at: null, status: 'open' })], { summaries });
    // Said once on the list while nothing is being closed.
    expect(x.render()).toContain('Food / Relief Assistance didn’t finish moving to Sample operation 2.');
    const api = x.api as typeof x.api & { closeImpact: ReturnType<typeof vi.fn>; closeCycle: ReturnType<typeof vi.fn> };
    api.closeImpact = vi.fn(async () => ({
      cycle_id: op(1).id,
      open: true,
      programs: [{ key: 'tulong_food', label: 'Food / Relief Assistance' }],
      approved: 0,
      under_review: 0,
      waiting: 0,
      server_time: '',
    }));
    api.closeCycle = vi.fn(async () => ({ ...op(1), ...closed, version: 2 }));
    const current = TestBed.inject(CurrentRound) as unknown as { load: ReturnType<typeof vi.fn> };
    current.load.mockClear();
    await x.page.startClose(op(1));
    expect(current.load).toHaveBeenCalledWith(true);
    const text = x.render();
    expect(text.split('didn’t finish moving to').length - 1).toBe(1);
    expect(x.el.querySelector('section[aria-labelledby="close-h"]')!.textContent).toContain('Finish the move');
    x.page.reason.set('The first round has ended.');
    x.render();
    const closeBtn = () =>
      [...x.el.querySelectorAll<HTMLButtonElement>('button.danger')].find((b) => b.textContent!.trim() === 'Close operation')!;
    expect(closeBtn().disabled).toBe(true);
    await x.page.close();
    expect(api.closeCycle).not.toHaveBeenCalled();
    const tick = [...x.el.querySelectorAll<HTMLLabelElement>('label.rcheck')].find((l) =>
      l.textContent!.includes('the move stays unfinished'),
    )!;
    tick.querySelector('input')!.click();
    x.render();
    expect(closeBtn().disabled).toBe(false);
    // An operation the program is not moving out of or into closes without the tick.
    x.page.cancel();
    await x.page.startClose(op(3, { archived_at: null, status: 'open' }));
    expect(x.page.unfinishedHere()).toEqual([]);
  });

  it('matrix S S7.11, newer server: a program with an allowance change waiting is said with its allowance, and Close waits with no tick to override it', async () => {
    const x = await setup([op(1, { archived_at: null, status: 'open' })]);
    const api = x.api as typeof x.api & { closeImpact: ReturnType<typeof vi.fn>; closeCycle: ReturnType<typeof vi.fn> };
    api.closeImpact = vi.fn(async () => ({
      cycle_id: op(1).id,
      open: true,
      programs: [{ key: 'tulong_food', label: 'Food / Relief Assistance', draft_pending: true, draft_cycle_id: op(1).id }],
      incoming: [],
      approved: 0,
      under_review: 0,
      waiting: 0,
      server_time: '',
    }));
    api.closeCycle = vi.fn(async () => ({ ...op(1), ...closed, version: 2 }));
    await x.page.startClose(op(1));
    x.page.reason.set('The first round has ended.');
    x.render();
    const form = x.el.querySelector('section[aria-labelledby="close-h"]')!;
    expect(form.textContent).toContain('Food / Relief Assistance has a change to what families get that is saved but not published');
    const link = [...form.querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.textContent!.includes('allowance'))!;
    expect(link.getAttribute('href')).toBe('/sakuna/relief-and-logistics/program-rules/tulong_food');
    expect(form.textContent).not.toContain('Close it anyway');
    const closeBtn = [...form.querySelectorAll<HTMLButtonElement>('button.danger')].find(
      (b) => b.textContent!.trim() === 'Close operation',
    )!;
    expect(closeBtn.disabled).toBe(true);
    await x.page.close();
    expect(api.closeCycle).not.toHaveBeenCalled();
  });

  it('matrix S S7.11, newer server: a move into the operation that this list does not show is said, and Close waits for a tick', async () => {
    const x = await setup([op(1, { archived_at: null, status: 'open' })]);
    const api = x.api as typeof x.api & { closeImpact: ReturnType<typeof vi.fn> };
    api.closeImpact = vi.fn(async () => ({
      cycle_id: op(1).id,
      open: true,
      programs: [],
      incoming: [{ key: 'tulong_cash', label: 'Cash Assistance', draft_version: 4 }],
      approved: 0,
      under_review: 0,
      waiting: 0,
      server_time: '',
    }));
    await x.page.startClose(op(1));
    x.page.reason.set('The first round has ended.');
    x.render();
    const form = x.el.querySelector('section[aria-labelledby="close-h"]')!;
    expect(form.textContent).toContain('Cash Assistance was being moved into this operation and the move isn’t finished.');
    const closeBtn = () =>
      [...x.el.querySelectorAll<HTMLButtonElement>('button.danger')].find((b) => b.textContent!.trim() === 'Close operation')!;
    expect(closeBtn().disabled).toBe(true);
    const tick = [...form.querySelectorAll<HTMLLabelElement>('label.rcheck')].find((l) =>
      l.textContent!.includes('the move stays unfinished'),
    )!;
    tick.querySelector('input')!.click();
    x.render();
    expect(closeBtn().disabled).toBe(false);
  });

  it('matrix S S7.11, newer server: a close refused while an allowance change waits says so plainly and names the program from the refusal', async () => {
    const x = await setup([op(1, { archived_at: null, status: 'open' })]);
    const api = x.api as typeof x.api & { closeImpact: ReturnType<typeof vi.fn>; closeCycle: ReturnType<typeof vi.fn> };
    // The counts on the card and just before the close show nothing waiting (someone saved a change since); the count read
    // after the refusal fails.
    const none = {
      cycle_id: op(1).id,
      open: true,
      programs: [{ key: 'tulong_food', label: 'Food / Relief Assistance' }],
      approved: 0,
      under_review: 0,
      waiting: 0,
      server_time: '',
    };
    api.closeImpact = vi
      .fn()
      .mockResolvedValueOnce(none)
      .mockResolvedValueOnce(none)
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    api.closeCycle = vi.fn(async () => {
      throw new ApiError(409, 'RELIEF_ALLOWANCE_DRAFT_PENDING', 'draft pending', {
        programs: [{ key: 'tulong_food', label: 'Food / Relief Assistance', draft_cycle_id: op(1).id }],
      });
    });
    await x.page.startClose(op(1));
    x.page.reason.set('The first round has ended.');
    await x.page.close();
    expect(api.closeCycle).toHaveBeenCalledTimes(1);
    expect(api.closeImpact).toHaveBeenCalledTimes(3);
    expect(x.page.error()).toContain('saved but not published');
    expect(x.page.error()).not.toContain('draft pending');
    const text = x.render();
    expect(text).toContain('Food / Relief Assistance has a change to what families get that is saved but not published');
    expect(x.page.mustDecide()).toBe(true);
  });

  it('shows no Archived list or Archive button on an older server', async () => {
    const x = await setup([op(1), op(2, { ...closed })]);
    const text = x.render();
    expect(text).not.toContain('Archived ·');
    expect(x.button('Archive')).toBeUndefined();
  });

  it('words an archived operation Archived', () => {
    expect(
      operationStatus({ active: true, closed_at: '2026-12-20T00:00:00Z', status: 'archived', archived_at: '2026-12-21T00:00:00Z' }).label,
    ).toBe('Archived');
  });
  it('shows what families get in each operation, from each program’s allowance, and None now otherwise (owner, 22 Dec 2026)', async () => {
    const rows = [row('tulong_food', op(1).id), row('tulong_hygiene', op(1).id)];
    const summaries: ProgramRuleSummary[] = [
      {
        key: 'tulong_food',
        label: 'tulong_food',
        state: 'published',
        summary: '1 pack of Family food pack per family, every 7 days',
        cycleId: op(1).id,
      },
      {
        key: 'tulong_hygiene',
        label: 'tulong_hygiene',
        state: 'published',
        summary: '1 kit of Hygiene kit per family, once a month',
        cycleId: op(1).id,
      },
    ];
    const x = await setup([op(1, { archived_at: null, status: 'open' }), op(2, { ...closed, archived_at: null })], {
      rows,
      summaries,
      superAdmin: true,
    });
    const head = [...x.el.querySelectorAll('thead th')].map((th) => th.textContent!.trim());
    expect(head).toEqual(['Operation', 'What families get', 'Handed out', 'Status', 'Actions']);
    expect(head).not.toContain('Programs');
    const [first, second] = [...x.el.querySelectorAll('tbody tr')];
    expect([...first!.querySelectorAll('td.gets .g')].map((g) => g.textContent!.trim())).toEqual([
      'tulong_food: 1 pack of Family food pack per family, every 7 days',
      'tulong_hygiene: 1 kit of Hygiene kit per family, once a month',
    ]);
    // Kind and dates are a muted second line under the name, not columns of their own.
    expect(first!.querySelector('td.name .sub')!.textContent).toContain('Regular');
    expect(second!.querySelector('td.gets')!.textContent!.trim()).toBe('None now');
  });

  it('says that the relief programs could not be read, never None now, and reads them again (25 Dec 2026)', async () => {
    const x = await setup([op(1, { archived_at: null, status: 'open' })], { superAdmin: true, complete: false });
    const cell = () => x.el.querySelector('td.gets')!.textContent!.trim();
    expect(cell()).toBe('Could not be read');
    expect(x.render()).toContain(
      'The relief programs could not all be read, so this list can’t show everything families get. A new operation can’t be started yet.',
    );
    x.current.load.mockClear();
    x.button('Try again')!.click();
    expect(x.current.load.mock.calls).toEqual([[true]]);
    x.current.rows.set(null);
    x.render();
    expect(cell()).toBe('Reading…');
    x.current.rows.set([]);
    x.current.complete.set(true);
    expect(x.render()).not.toContain('could not all be read');
    expect(cell()).toBe('None now');
    TestBed.resetTestingModule();
    // Nothing is listed, and who may start one isn't known: the Super Admin isn't told to ask the Super Admin.
    const empty = await setup([], { superAdmin: true, complete: false });
    expect(empty.render()).toContain('No operation is open.');
    expect(empty.render()).not.toContain('Ask the Super Admin');
  });

  describe('D2 (25 Dec 2026): only the Super Admin is sent every office’s operations', () => {
    const food = (cycleId: string | null): ProgramRuleSummary => ({
      key: 'tulong_food',
      label: 'Food / Relief Assistance',
      state: cycleId ? 'published' : 'none',
      summary: '',
      cycleId,
      hasRule: true,
    });

    it('the disaster office, with no operation and no program of its own, is never told that none is open, or to start one', async () => {
      const x = await setup([]);
      // No program of theirs could join it, so New operation isn't offered either.
      expect(x.page.mayStart()).toBe(false);
      expect(x.el.querySelector('a[href*="/next-round"]')).toBeNull();
      expect(x.render()).toContain(
        'No operation of your relief office is open. Another office may have one. If not, ask the Super Admin to start one.',
      );
      expect(x.render()).not.toContain('No operation is open');
      expect(x.render()).not.toContain('Start one to accept requests');
      x.page.eventId.set('ev-ben');
      expect(x.render()).toContain('No operation of your relief office is linked to Typhoon Ben yet. Another office may have one.');
      expect(x.render()).not.toContain('No relief operation is linked');
    });

    it('someone with a relief program is asked to start one only while theirs gives relief in no other office’s operation', async () => {
      const x = await setup([], { summaries: [food(null)] });
      expect(x.render()).toContain('No operation of your relief office is open. Start one to accept requests.');
      TestBed.resetTestingModule();
      // The program gives relief in an operation this list leaves out: another office's.
      const other = await setup([], { rows: [row('tulong_food', next)], summaries: [food(next)] });
      expect(other.page.mayStart()).toBe(true);
      expect(other.render()).toContain('No operation of your relief office is open. Another office may have one.');
      expect(other.render()).not.toContain('Start one to accept requests');
    });

    it('a list of theirs says whose it is under Archived and What families get', async () => {
      const x = await setup([op(1, { archived_at: null, status: 'open' })]);
      expect(x.el.querySelector('td.gets')!.textContent!.trim()).toBe('None you can see');
      x.chip('Archived ·')!.click();
      expect(x.render()).toContain('No archived operation of your relief office.');
      expect(x.render()).not.toContain('No archived operations.');
    });

    it('the Super Admin still reads that none is open, with the next step', async () => {
      const x = await setup([], { superAdmin: true });
      expect(x.render()).toContain('No operation is open. Start one to accept requests.');
      expect(x.render()).not.toContain('Another office may have one');
    });
  });

  it('counts the families handed out to in each operation shown, and says when it cannot', async () => {
    const queue = given({ [op(1).id]: 3, [op(2).id]: 0 }, [op(3).id]);
    const x = await setup(
      [op(1, { archived_at: null, status: 'open' }), op(2, { ...closed, archived_at: null }), op(3, { ...closed, archived_at: null })],
      { queue },
    );
    const cells = () => [...x.el.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td')[2]!.textContent!.trim());
    await until(
      () => !cells().includes('Counting…'),
      () => x.render(),
    );
    // Open operations first, then the newest.
    expect(cells()).toEqual(['3', 'Not counted', '0']);
    expect(queue.mock.calls.every(([q]) => q.stage === 'given_out' && q.limit === 20 && !!q.cycle_id)).toBe(true);
  });

  it('live run X6 (25 Dec 2026): the rows are counted side by side, and each figure shows as its own count ends', async () => {
    const ends = new Map<string, (n: number) => void>(),
      queue = vi.fn(
        (q: StaffQueueQuery) =>
          new Promise((done) =>
            ends.set(q.cycle_id!, (n) =>
              done({
                items: Array.from({ length: n }, (_, i) => ({ family: { family_id: 'fam-' + i }, operation: { id: q.cycle_id } })),
                next_cursor: null,
              }),
            ),
          ),
      ) as unknown as ReturnType<typeof given>;
    const eight = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => op(n, { ...closed, archived_at: null, opens_at: '2026-0' + n + '-01T00:00:00Z' }));
    const x = await setup(eight, { queue });
    const cell = (n: number) =>
      [...x.el.querySelectorAll('tbody tr')]
        .find((tr) => tr.textContent!.includes('Sample operation ' + n))!
        .querySelectorAll('td')[2]!
        .textContent!.trim();
    const see = (ready: () => boolean) => until(ready, () => x.render());
    // With no answer yet, the six rows on top were asked (two at a time before this); the last two wait for their turn.
    await see(() => ends.size === 6);
    const rows = [...x.el.querySelectorAll('tbody tr')].map((tr) => Number(/Sample operation (\d)/.exec(tr.textContent!)![1]));
    expect(rows).toHaveLength(8);
    expect([...ends.keys()]).toEqual(rows.slice(0, 6).map((n) => op(n).id));
    // The third row's count ends first: it shows at once, and the seventh row is asked in its place.
    const [third, seventh] = [rows[2], rows[6]];
    ends.get(op(third).id)!(9);
    await see(() => cell(third) === '9' && ends.size === 7);
    expect([...ends.keys()][6]).toBe(op(seventh).id);
    const others = rows.filter((n) => n !== third);
    for (const n of others) expect(cell(n)).toBe('Counting…');
    for (const n of others) {
      await see(() => ends.has(op(n).id));
      ends.get(op(n).id)!(n);
    }
    await see(() => others.every((n) => cell(n) === String(n)));
  });

  describe('P3-7 (26 Dec 2026): Refresh', () => {
    type Page = Awaited<ReturnType<typeof setup>>;
    const now = { archived_at: null, status: 'open' as const };
    const again = (x: Page) => x.el.querySelector<HTMLButtonElement>('[aria-label="Refresh the operations"]');
    const names = (x: Page) => [...x.el.querySelectorAll('.oplink')].map((a) => a.textContent!.trim());
    const counts = (x: Page) => [...x.el.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td')[2]!.textContent!.trim());
    const tries = (x: Page) => [...x.el.querySelectorAll('button')].filter((b) => b.textContent!.trim() === 'Try again');
    const see = (x: Page, ready: () => boolean) => until(ready, () => x.render());
    const lost = new ApiError(0, 'NETWORK', 'lost');

    it('brings in what a colleague started; with no signal the list and its numbers stay, with their time and one Try again', async () => {
      const byOp: Record<string, number> = { [op(1).id]: 3 };
      const x = await setup([op(1, now)], { queue: given(byOp), rows: [row('tulong_food', op(1).id)] });
      await see(x, () => counts(x)[0] === '3');
      expect(x.render()).toMatch(/As of \d{1,2}:\d\d [AP]M/);
      byOp[op(1).id] = 4;
      x.api.cycles.mockResolvedValue({ items: [op(1, now), op(2, now)], next_cursor: null });
      again(x)!.click();
      // The number counted before stands until the new one is there.
      expect(x.render()).not.toContain('Counting…');
      expect(counts(x)).toEqual(['3']);
      await see(x, () => names(x).length === 2 && counts(x)[1] === '4' && counts(x)[0] === '0');
      x.api.cycles.mockRejectedValue(lost);
      again(x)!.click();
      await see(x, () => tries(x).length > 0);
      expect(names(x)).toEqual(['Sample operation 2', 'Sample operation 1']);
      expect(counts(x)).toEqual(['0', '4']);
      expect(x.el.querySelectorAll('td.gets')[1]!.textContent).toContain('tulong_food');
      expect(x.el.querySelector('.rnote.bad')!.textContent).toMatch(/What you see is from .+ [AP]M\./);
      expect(tries(x)).toHaveLength(1);
      x.api.cycles.mockResolvedValue({ items: [op(2, now)], next_cursor: null });
      tries(x)[0]!.click();
      await see(x, () => names(x).length === 1);
      expect(tries(x)).toHaveLength(0);
    });

    it('a first read that fails says why, and never that there is no operation', async () => {
      const x = await setup([op(1, now)], { down: true });
      const text = x.render();
      expect(tries(x)).toHaveLength(1);
      expect(text).not.toMatch(/Reading…|\d operations?|No operation|What you see is from/);
      expect(again(x)).toBeNull();
      x.api.cycles.mockResolvedValue({ items: [op(1, now)], next_cursor: null });
      tries(x)[0]!.click();
      await see(x, () => names(x).length === 1);
      expect(again(x)).not.toBeNull();
    });

    it('a number that can’t be counted again stays, with the time it was counted', async () => {
      const fail: string[] = [];
      const x = await setup([op(1, now)], { queue: given({ [op(1).id]: 3 }, fail) });
      await see(x, () => counts(x)[0] === '3');
      fail.push(op(1).id);
      again(x)!.click();
      await see(x, () => counts(x)[0] !== '3');
      expect(counts(x)[0]).toMatch(/^3\s*as of \d{1,2} \w{3}, \d{1,2}:\d\d [AP]M$/);
      fail.pop();
      again(x)!.click();
      await see(x, () => counts(x)[0] === '3');
    });

    it('what families get says from when it is when only that can’t be read again', async () => {
      const x = await setup([op(1, now)], { rows: [row('tulong_food', op(1).id)] });
      x.current.shownAt.set(Date.parse('2026-12-26T07:42:00Z'));
      x.current.stale.set(true);
      expect(x.render()).toMatch(/What families get could not be read again\. What you see is from 26 Dec.*, 3:42 PM\./);
      expect(x.el.querySelector('td.gets')!.textContent).toContain('tulong_food');
      // The list fails too: one message, whose Try again reads both.
      x.api.cycles.mockRejectedValue(lost);
      again(x)!.click();
      await see(x, () => !!x.el.querySelector('.rnote.bad'));
      expect(x.render()).not.toContain('What families get could not be read again');
      expect(tries(x)).toHaveLength(1);
    });

    it('an answer from before Archive never puts the operation back: the list is asked for again', async () => {
      const before = op(1, { ...closed, archived_at: null }),
        after = op(1, { ...closed, archived_at: '2026-12-26T01:00:00Z', status: 'archived', version: 2 });
      const x = await setup([before]);
      let answer!: (v: { items: ReliefCycle[]; next_cursor: string | null }) => void;
      x.api.cycles.mockImplementationOnce(() => new Promise((done) => (answer = done)));
      again(x)!.click();
      x.render();
      x.api.cycles.mockResolvedValue({ items: [after], next_cursor: null });
      x.button('Archive')!.click();
      await see(x, () => x.render().includes('Sample operation 1 is archived.'));
      answer({ items: [before], next_cursor: null });
      await see(x, () => !x.page.reading());
      // One more turn, for an answer that would still come in.
      await new Promise((done) => setTimeout(done));
      expect(x.render()).toContain('Current · 0');
      expect(x.render()).toContain('Archived · 1');
    });

    it('a link that opened the close form doesn’t open it again after Keep it open', async () => {
      const x = await setup([op(1, now)], { close: op(1).id });
      await see(x, () => !!x.page.closing());
      x.button('Keep it open')!.click();
      x.render();
      again(x)!.click();
      await see(x, () => again(x)?.disabled === false);
      expect(x.page.closing()).toBeNull();
    });
  });

  describe('26 Dec 2026: a request that comes in while the Close card is open is never shut out', () => {
    const now = { archived_at: null, status: 'open' as const };
    const lost = () => new ApiError(0, 'NETWORK', 'lost');
    const family = (name: string, stage = 'under_review') => ({
      intake: { id: 'req-' + name, stage },
      family: { family_name: 'Sample family ' + name },
      operation: { id: op(1).id },
    });
    /** A request not matched to an operation yet, for a program or for none; or one that stayed with another operation. */
    const asked = (name: string, program: string | null, stage = 'requested', operation: { id: string } | null = null) => ({
      intake: { id: 'req-' + name, stage },
      family: { family_name: 'Sample family ' + name },
      program: program && { key: program, label: program },
      operation,
    });
    /**
     * Operation 1 with its Close card open and a reason typed; `open` are its open requests and `loose` the others, oldest
     * first, which a test adds to. `programs` gives relief in it; `rows` says where each program gives relief; `others` are
     * more operations on the page. `refused`: the server lists this person no requests; `notMine`: none for these
     * programs ('' = none chosen).
     */
    async function opened(
      open: ReturnType<typeof family>[],
      opts: {
        refused?: boolean;
        notMine?: string[];
        loose?: ReturnType<typeof asked>[];
        programs?: string[];
        rows?: CurrentRoundRow[];
        others?: ReliefCycle[];
      } = {},
    ) {
      const waits = (r: ReturnType<typeof family>) => r.intake.stage === 'waiting';
      const queue = vi.fn(async (q: StaffQueueQuery) => {
        if (q.stage === 'given_out') return { items: [], next_cursor: null };
        if (opts.refused) throw new ApiError(403, 'INTAKE_ASSIGNMENT_REQUIRED', 'Current assignment required');
        if (!q.cycle_id) {
          const key = q.unassigned_only ? '' : q.program_key;
          if (key !== undefined && opts.notMine?.includes(key))
            throw new ApiError(403, 'INTAKE_ASSIGNMENT_REQUIRED', 'Filter outside current assignments');
          const all = (opts.loose ?? []).filter(
              (r) => r.intake.stage === q.stage && (key === undefined || (r.program ? r.program.key : '') === key),
            ),
            from = Number(q.cursor ?? 0);
          return { items: all.slice(from, from + 20), next_cursor: from + 20 < all.length ? String(from + 20) : null };
        }
        return { items: open.filter((r) => waits(r) === (q.stage === 'waiting')), next_cursor: null };
      });
      const x = await setup([op(1, now), ...(opts.others ?? [])], {
        queue: queue as unknown as ReturnType<typeof given>,
        rows: opts.rows,
      });
      const closeImpact = vi.fn(async (id: string) => ({
        cycle_id: id,
        open: true,
        programs: (opts.programs ?? []).map((key) => ({ key, label: key })),
        approved: 0,
        under_review: open.filter((r) => !waits(r)).length,
        waiting: open.filter(waits).length,
        server_time: '',
      }));
      const closeCycle = vi.fn(async (_id: string, _body: { expected_version: number; reason: string }) => ({ ...op(1), ...closed }));
      Object.assign(x.api, { closeImpact, closeCycle });
      vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const see = (ready: () => boolean) => until(ready, () => x.render());
      const line = [...x.el.querySelectorAll('tbody tr')].find((tr) => tr.textContent!.includes('Sample operation 1'))!;
      line.querySelector<HTMLButtonElement>('button')!.click();
      await see(() => x.page.stuck() !== null || x.page.stuckFailed());
      const box = x.el.querySelector<HTMLTextAreaElement>('textarea')!;
      box.value = 'The flood response has ended.';
      box.dispatchEvent(new Event('input', { bubbles: true }));
      x.render();
      const card = () => x.el.querySelector('section[aria-labelledby="close-h"]');
      return {
        ...x,
        queue,
        closeImpact,
        closeCycle,
        see,
        card,
        says: (words: string) => !!card()?.textContent!.includes(words),
        listed: () => [...x.el.querySelectorAll('.stuck li')].map((li) => li.textContent!.replace(/\s+/g, ' ').trim()),
        tick: () => {
          x.el.querySelector<HTMLInputElement>('.stuck input[type=checkbox]')!.click();
          x.render();
        },
        press: () => card()!.querySelector<HTMLButtonElement>('button.danger')!.click(),
        /** The next count waits until the function this gives back is called. */
        hold: () => {
          let go!: () => void;
          const wait = new Promise<void>((done) => (go = done)),
            count = closeImpact.getMockImplementation()!;
          closeImpact.mockImplementationOnce(async (id) => {
            await wait;
            return count(id);
          });
          return go;
        },
        refresh: () => x.el.querySelector<HTMLButtonElement>('[aria-label="Refresh the operations"]')!.click(),
      };
    }

    it('Close operation looks once more before it sends: the new request is on the card, and nothing is closed yet', async () => {
      const open: ReturnType<typeof family>[] = [];
      const x = await opened(open);
      expect(x.says('No request is under review or waiting.')).toBe(true);
      open.push(family('A'));
      x.press();
      await x.see(() => x.says('Not closed yet: there is a family’s request that this card didn’t show.'));
      expect(x.closeCycle).not.toHaveBeenCalled();
      expect(x.listed()).toEqual(['New · Sample family A · Under review']);
      expect(x.page.reason()).toBe('The flood response has ended.');
      // Seen and ticked, it closes.
      x.tick();
      x.press();
      await x.see(() => x.closeCycle.mock.calls.length === 1);
    });

    it('when that last look fails nothing is sent, and the card says so; the next press closes it', async () => {
      const x = await opened([family('A')]);
      x.tick();
      x.queue.mockRejectedValueOnce(lost());
      x.press();
      await x.see(() => x.says('Nothing was closed, because the open requests could not be checked first.'));
      expect(x.closeCycle).not.toHaveBeenCalled();
      x.press();
      await x.see(() => x.closeCycle.mock.calls.length === 1);
    });

    it('leaving the page during that last look closes nothing', async () => {
      const x = await opened([]);
      const answer = x.hold();
      const closing = x.page.close();
      TestBed.resetTestingModule();
      answer();
      await closing;
      expect(x.closeCycle).not.toHaveBeenCalled();
    });

    it('the button says what it is doing, and Keep it open still works while the requests are checked', async () => {
      const x = await opened([]);
      let answer = x.hold();
      const words = () => x.card()!.querySelector('button.danger')!.textContent!.trim();
      let closing = x.page.close();
      x.render();
      expect(words()).toBe('Checking the requests…');
      expect(x.button('Keep it open')!.disabled).toBe(false);
      x.button('Keep it open')!.click();
      x.render();
      expect(x.card()).toBeNull();
      expect(x.button('Close operation')!.disabled).toBe(false);
      answer();
      await closing;
      expect(x.closeCycle).not.toHaveBeenCalled();

      // Once it is on its way to the server, it can’t be called off any more.
      x.button('Close operation')!.click();
      await x.see(() => x.page.stuck() !== null);
      x.page.reason.set('The flood response has ended.');
      let sent!: () => void;
      x.closeCycle.mockImplementationOnce(() => new Promise((done) => (sent = () => done({ ...op(1), ...closed }))));
      answer = x.hold();
      closing = x.page.close();
      answer();
      await x.see(() => words() === 'Closing…');
      expect(x.button('Keep it open')!.disabled).toBe(true);
      sent();
      await closing;
      x.render();
      expect(x.card()).toBeNull();
      expect(x.page.busy()).toBe(false);
    });

    it('lists the requests not matched to an operation yet that only this one can take, and the last look finds a new one', async () => {
      const loose = [
        asked('Food', 'tulong_food'),
        asked('Started', 'tulong_food', 'under_review'),
        asked('Medical', 'tulong_medical'),
        asked('Any', null),
      ];
      const rows = [row('tulong_food', op(1).id), row('tulong_medical', op(2).id)];
      const x = await opened([], { loose, programs: ['tulong_food'], rows });
      // Operation 2 is open too: it can take the medical request and the one with no program chosen.
      expect(x.listed()).toEqual(['Sample family Started · Under review', 'Sample family Food · Not started']);
      expect(x.says('Decide these first: once the operation is closed, nobody can approve them.')).toBe(true);
      expect(x.says('No request is under review or waiting.')).toBe(false);
      x.tick();
      loose.push(asked('Late', 'tulong_food'));
      x.press();
      await x.see(() => x.says('Not closed yet: there is a family’s request that this card didn’t show.'));
      expect(x.listed()[0]).toBe('New · Sample family Late · Not started');
      // Operation 2 closes: nothing else can take the one with no program any more.
      x.current.rows.set([rows[0]!, row('tulong_medical', op(2).id, false)]);
      x.tick();
      x.press();
      await x.see(() => x.listed()[0] === 'New · Sample family Any · Not started');
      expect(x.closeCycle).not.toHaveBeenCalled();
      x.tick();
      x.press();
      await x.see(() => x.closeCycle.mock.calls.length === 1);
    });

    it('asks for each of its programs, and names the one this person isn’t assigned to; the rest is still listed', async () => {
      // 120 older requests for food, which another operation gives: among all of them the one for a kit was never reached.
      const loose = Array.from({ length: 120 }, (_, i) => asked('Food ' + i, 'tulong_food'));
      loose.push(asked('Kit', 'tulong_hygiene'));
      const notMine: string[] = [];
      const x = await opened([], { loose, programs: ['tulong_hygiene', 'tulong_medical'], notMine });
      expect(x.listed()).toEqual(['Sample family Kit · Not started']);
      expect(x.says('couldn’t be listed')).toBe(false);
      x.tick();
      // The assignment to one of them ends while the card is open: that is said before anything is closed.
      notMine.push('tulong_medical');
      x.press();
      await x.see(() => x.says('Not closed yet: something changed meanwhile.'));
      expect(x.says('Open requests for tulong_medical couldn’t be listed, because you aren’t assigned to review them.')).toBe(true);
      expect(x.listed()).toEqual(['Sample family Kit · Not started']);
      expect(x.closeCycle).not.toHaveBeenCalled();
      // One of the lists fails: nothing is closed on what is left.
      x.queue.mockRejectedValueOnce(lost());
      x.press();
      await x.see(() => x.says('Nothing was closed, because the open requests could not be checked first.'));
      expect(x.closeCycle).not.toHaveBeenCalled();
      x.press();
      await x.see(() => x.closeCycle.mock.calls.length === 1);
    });

    it('lists the requests that stayed with an operation closed before, when this one gives their program now', async () => {
      const x = await opened([], {
        programs: ['tulong_food'],
        others: [op(2, { ...closed, archived_at: null }), op(3, now)],
        loose: [
          asked('Stayed', 'tulong_food', 'under_review', { id: op(2).id }),
          asked('Waits', 'tulong_food', 'waiting', { id: op(2).id }),
          // That operation is still open: staff can approve it there.
          asked('Elsewhere', 'tulong_food', 'under_review', { id: op(3).id }),
          asked('Later', 'tulong_food', 'waiting', { id: op(3).id }),
        ],
      });
      expect(x.listed()).toEqual(['Sample family Waits · On the waiting list', 'Sample family Stayed · Under review']);
      // A colleague closes that other operation while the card is open: its request is named before this one closes too.
      x.tick();
      x.api.cycles.mockResolvedValue({
        items: [op(1, now), op(2, { ...closed, archived_at: null }), op(3, { ...closed, archived_at: null })],
        next_cursor: null,
      });
      x.press();
      await x.see(() => x.says('Not closed yet: there are 2 families’ requests that this card didn’t show.'));
      expect(x.listed()).toContain('New · Sample family Elsewhere · Under review');
      expect(x.closeCycle).not.toHaveBeenCalled();
    });

    it('says that no request is open only when the list was read', async () => {
      const x = await opened([], { refused: true, programs: ['tulong_food'] });
      expect(x.says('No request is under review or waiting.')).toBe(false);
      expect(x.says('Open requests for tulong_food, and those with no program chosen, couldn’t be listed')).toBe(true);
      // The same when the list could not be read at all.
      x.page.notShown.set([]);
      x.page.stuck.set(null);
      x.page.stuckFailed.set(true);
      x.render();
      expect(x.says('No request is under review or waiting.')).toBe(false);
      expect(x.says('The open requests couldn’t be listed.')).toBe(true);
    });

    it('asks the programs again before it believes that the requests carry on in another operation', async () => {
      const rows = [row('tulong_food', op(2).id)];
      const x = await opened([family('A')], { rows });
      expect(x.says('they carry on in')).toBe(true);
      expect(x.listed()).toEqual([]);
      // The programs can’t be read: what they said before is not enough to close on.
      x.current.load.mockImplementationOnce(async () => x.current.stale.set(true));
      x.press();
      await x.see(() => x.says('Not closed yet: there is a family’s request that this card didn’t show.'));
      expect(x.says('they carry on in')).toBe(false);
      expect(x.listed()).toEqual(['New · Sample family A · Under review']);
      // Read again, they do carry on, and nothing holds the close up.
      x.current.stale.set(false);
      x.refresh();
      await x.see(() => x.listed().length === 0 && !x.page.reading());
      // Someone closed that other operation meanwhile.
      x.current.load.mockImplementationOnce(async () => x.current.rows.set([row('tulong_food', op(2).id, false)]));
      x.press();
      await x.see(() => x.listed().length === 1);
      expect(x.closeCycle).not.toHaveBeenCalled();
    });

    it('someone the server lists no requests for is stopped once when the count went up, and can still close', async () => {
      const open = [family('A')];
      const x = await opened(open, { refused: true });
      expect(x.says('The open requests couldn’t be listed.')).toBe(true);
      open.push(family('B'));
      x.press();
      await x.see(() => x.says('Not closed yet: another request came in that this card can’t list.'));
      expect(x.closeCycle).not.toHaveBeenCalled();
      x.press();
      await x.see(() => x.closeCycle.mock.calls.length === 1);
    });

    it('Refresh reads the card again: the new request first, the tick taken back, the typed reason kept, the new version sent', async () => {
      const open = [family('A')];
      const x = await opened(open);
      x.tick();
      open.push(family('B', 'waiting'));
      x.api.cycles.mockResolvedValue({ items: [op(1, { ...now, version: 2 })], next_cursor: null });
      x.refresh();
      await x.see(() => x.listed().length === 2 && !x.page.reading());
      expect(x.listed()).toEqual(['New · Sample family B · On the waiting list', 'Sample family A · Under review']);
      expect(x.page.closeAnyway()).toBe(false);
      expect(x.el.querySelector('textarea')!.value).toBe('The flood response has ended.');
      x.tick();
      x.press();
      await x.see(() => x.closeCycle.mock.calls.length === 1);
      expect(x.closeCycle).toHaveBeenCalledWith(
        op(1).id,
        expect.objectContaining({ expected_version: 2, reason: 'The flood response has ended.' }),
      );
    });

    it('a card that can’t be read again says from when it is; one closed by someone else meanwhile is shut, and it is said', async () => {
      const x = await opened([family('A')]);
      x.closeImpact.mockRejectedValueOnce(lost());
      x.refresh();
      await x.see(() => x.says('What closing it affects could not be read again.') && !x.page.reading());
      expect(x.says('What you see is from')).toBe(true);
      expect(x.listed()).toEqual(['Sample family A · Under review']);
      expect(x.page.reason()).toBe('The flood response has ended.');
      x.api.cycles.mockResolvedValue({ items: [op(1, { ...closed, archived_at: null, version: 2 })], next_cursor: null });
      x.refresh();
      await x.see(() => !x.card());
      expect(x.render()).toContain('Sample operation 1 is closed already, so there is nothing left to close.');
      expect(x.closeCycle).not.toHaveBeenCalled();
    });
  });

  it('leaving with a typed reason asks first; Keep it open and an untouched card ask nothing (25 Dec 2026)', async () => {
    const x = await setup([op(1, { archived_at: null, status: 'open' })]);
    const api = x.api as typeof x.api & { closeImpact: ReturnType<typeof vi.fn> };
    const none = { cycle_id: op(1).id, open: true, programs: [], approved: 0, under_review: 0, waiting: 0, server_time: '' };
    api.closeImpact = vi.fn(async () => none);
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const open = async () => {
      x.button('Close operation')!.click();
      await until(
        () => !!x.el.querySelector('section[aria-labelledby="close-h"] textarea, textarea'),
        () => x.render(),
      );
      return x.el.querySelector<HTMLTextAreaElement>('textarea')!;
    };
    await open();
    expect(x.page.typed.leave()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    const box = await open();
    box.value = 'The hand-out is done.';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(x.page.reason()).toBe('The hand-out is done.');
    expect(x.page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('This operation isn’t closed yet. Leave this page and discard the reason you typed?');
    x.button('Keep it open')!.click();
    expect(x.page.typed.leave()).toBe(true);
    ask.mockRestore();
  });

  it('shows no Handed out column on an older server', async () => {
    const x = await setup([op(1), op(2, { ...closed })]);
    expect([...x.el.querySelectorAll('thead th')].map((th) => th.textContent!.trim())).not.toContain('Handed out');
    expect(x.queue).not.toHaveBeenCalled();
  });
});

describe('The open requests of an operation (26 Dec 2026)', () => {
  it('finds the newest one of a big operation: only open requests are read, not the hundreds handed out before it', async () => {
    const request = (id: string, stage: string) => ({
      intake: { id, stage },
      family: { family_name: 'Sample ' + id },
      operation: { id: old },
    });
    const queue = vi.fn(async (q: StaffQueueQuery) =>
      q.stage === undefined
        ? { items: [request('new', 'under_review')], next_cursor: null }
        : q.stage === 'waiting'
          ? { items: [request('waits', 'waiting')], next_cursor: null }
          : { items: Array.from({ length: 20 }, (_, i) => request('given-' + i, 'received')), next_cursor: 'more' },
    );
    expect((await openRequests({ queue } as never, old)).map((r) => r.id)).toEqual(['waits', 'new']);
  });
});

describe('Handed out, counted (owner, 22 Dec 2026)', () => {
  const page = (ids: string[], next: string | null, cycle = old) => ({
    items: ids.map((f) => ({ family: { family_id: f }, operation: { id: cycle, code: 'X', name: 'X' } })),
    next_cursor: next,
  });
  it('counts each family once, only requests in that operation, 20 a page', async () => {
    const queue = vi
      .fn()
      .mockResolvedValueOnce(page(['a', 'b', 'a'], 'p2'))
      .mockResolvedValueOnce({ ...page(['c'], null), items: [...page(['c'], null).items, ...page(['d'], null, next).items] });
    expect(await countHandedOut({ queue } as never, old)).toEqual({ n: 3, more: false });
    expect(queue.mock.calls[0]![0]).toMatchObject({ stage: 'given_out', cycle_id: old, limit: 20 });
    expect(queue.mock.calls[1]![0]).toMatchObject({ cursor: 'p2' });
  });
  it('Edge cases L23: a pack released from the warehouse and not received yet is not counted', async () => {
    const at = (stage: string, f: string) => ({ intake: { stage }, family: { family_id: f }, operation: { id: old } });
    const queue = vi.fn().mockResolvedValue({
      items: [at('received', 'a'), at('released', 'b'), at('delivery_recorded', 'c'), at('received', 'd')],
      next_cursor: null,
    });
    expect(await countHandedOut({ queue } as never, old)).toEqual({ n: 2, more: false });
  });
  it('stops after ten pages and says there are more', async () => {
    let i = 0;
    const queue = vi.fn(async () => page(['f' + i++], 'more'));
    const n = await countHandedOut({ queue } as never, old);
    expect(queue).toHaveBeenCalledTimes(10);
    expect(n).toEqual({ n: 10, more: true });
    expect(handedOutText(n)).toBe('10+');
    expect(handedOutText({ n: 4, more: false })).toBe('4');
    expect(handedOutText('reading')).toBe('Counting…');
    expect(handedOutText('failed')).toBe('Not counted');
  });
});
