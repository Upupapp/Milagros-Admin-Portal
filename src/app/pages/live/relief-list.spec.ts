import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { API_CONFIG } from '../../core/api-config';
import { formatFamilyRecordLocator } from '../../core/family-record-locator';
import { CurrentRound } from '../../core/relief-current-round';
import { ReliefListCounter, ReliefListFamily, ReliefListPage as ListData, ReliefListsApi } from '../../core/relief-lists-api';
import { until } from '../../../testing/until';
import { ReliefListPage } from './relief-list';

// S9 (decided 26 Dec 2026): families on a list approved once get their relief at a counter. Sample data only.
const FAMILY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const staff = (over: Partial<Person> = {}): Person => ({
  id: 'p',
  name: 'Sample staff',
  role: 'MSWDO Staff 1',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View'] } } },
  ...over,
});
const family = (over: Partial<ReliefListFamily> = {}): ReliefListFamily => ({
  id: 'r1',
  version: 1,
  family_id: FAMILY,
  name: 'Dumating',
  head: 'Rosenda Dumating',
  people: 4,
  barangay: 'Tawad',
  source: 'centers',
  reason: '',
  quantity: '1.000',
  handout: null,
  ...over,
});
const handout = {
  id: 'h1',
  at: '2026-12-26T04:00:00Z',
  by: 'MSWDO Staff 2',
  received_by: 'Rosenda Dumating',
  warehouse: 'Main',
  batch: 'RICE-01',
  quantity: '1.000',
  can_undo: true,
};
const page = (families: ReliefListFamily[], over: Partial<ListData> = {}, list: Partial<ListData['list']> = {}): ListData => ({
  list: {
    id: 'l1',
    version: 3,
    cycle_id: 'c1',
    name: 'Covered court',
    status: 'approved',
    program: { key: 'food', label: 'Sample food packs' },
    item: { id: 'i1', label: 'Family food pack' },
    unit: { unit_code: 'pack', precision: 0 },
    quantity: '1.000',
    allowance: '1 pack every 3 days',
    sources: ['centers'],
    made_by: 'MSWDO Staff 1',
    made_at: '2026-12-26T01:00:00Z',
    approved_by: 'MSWDO Head',
    approved_at: '2026-12-26T02:00:00Z',
    families: families.length,
    given: families.filter((f) => f.handout).length,
    ...list,
  },
  can: { make: true, approve: true, hand_out: true },
  stopped: null,
  batches: [
    { id: 'b1', label: 'RICE-01', warehouse: 'Main', expires_on: null, available: '40', usable: true },
    { id: 'b2', label: 'RICE-02', warehouse: 'Main', expires_on: null, available: '10', usable: true },
  ],
  families,
  ...over,
});
const counter = (over: Partial<ReliefListCounter> = {}): ReliefListCounter => ({
  id: 'r1',
  members: [
    { id: 'm1', name: 'Pedro Dumating', is_head: false },
    { id: 'm2', name: 'Rosenda Dumating', is_head: true },
  ],
  quantity: '1.000',
  can_get_now: true,
  reason: null,
  next_pack_date: null,
  last_pack: null,
  ...over,
});

async function open(first: ListData | ApiError, who = staff()) {
  const api = {
    get: first instanceof ApiError ? vi.fn().mockRejectedValue(first) : vi.fn().mockResolvedValue(first),
    counter: vi.fn().mockResolvedValue(counter()),
    handOut: vi.fn(),
    undo: vi.fn(),
    approve: vi.fn(),
    discard: vi.fn(),
    remove: vi.fn(),
    search: vi.fn(),
    addFamily: vi.fn(),
    byIdCard: vi.fn(),
  };
  const current = {
    rows: signal([]),
    summaries: signal([]),
    complete: signal(true),
    stale: signal(false),
    shownAt: signal(null),
    load: vi.fn().mockResolvedValue(undefined),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'sakuna/relief-and-logistics/lists/:id', component: ReliefListPage }]),
      {
        provide: AccessService,
        useValue: { current: signal(who), signedIn: signal({ id: 'p' }), viewingAs: signal(null), scopeFilter: signal(null), mode: 'api' },
      },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: ReliefListsApi, useValue: api },
      { provide: CurrentRound, useValue: current },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/sakuna/relief-and-logistics/lists/l1', ReliefListPage);
  const el = () => {
    harness.fixture.detectChanges();
    return harness.routeNativeElement as HTMLElement;
  };
  const text = () => el().textContent?.replace(/\s+/g, ' ') ?? '';
  const button = (label: string, root: Element = el()) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent!.trim().startsWith(label));
  const dialog = () => el().querySelector('app-confirm-dialog');
  const press = (label: string, root?: Element | null) => {
    const b = button(label, root ?? el());
    if (!b) throw new Error('No button "' + label + '" in: ' + text());
    b.click();
    harness.fixture.detectChanges();
  };
  const type = (label: string, value: string) => {
    const b = [...el().querySelectorAll('label')]
      .find((l) => l.textContent!.trim().startsWith(label))
      ?.querySelector<HTMLInputElement>('input, select');
    if (!b) throw new Error('No box "' + label + '"');
    b.value = value;
    b.dispatchEvent(new Event(b.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    harness.fixture.detectChanges();
  };
  const rows = () => [...el().querySelectorAll('.rows > li')].map((r) => r.textContent!.replace(/\s+/g, ' ').trim());
  await until(() => !text().includes('Reading the list'));
  return { api, el, text, button, press, type, rows, dialog, page: harness.routeDebugElement!.componentInstance as ReliefListPage };
}

describe('a relief list and its counter', () => {
  afterEach(() => vi.restoreAllMocks());

  it('hands out in two presses: the head takes it unless staff choose somebody else, and the next family is searched at once', async () => {
    const s = await open(page([family(), family({ id: 'r2', family_id: 'f2', name: 'Sample', head: 'Two Sample' })]));
    expect(s.text()).toContain('0 of 2 families got their pack');
    s.type('Find the family', 'dumating');
    expect(s.rows().length).toBe(1);
    s.press('Hand out', s.el().querySelector('.rows'));
    await until(() => !!s.dialog()?.querySelector('select'));
    expect(s.dialog()!.textContent).toContain('1 pack of Family food pack');
    expect(s.dialog()!.textContent).toContain('batch RICE-01, Main');
    s.api.handOut.mockResolvedValue(page([family({ handout }), family({ id: 'r2', name: 'Sample', head: 'Two Sample' })]));
    s.press('Hand out', s.dialog());
    await until(() => !s.dialog());
    expect(s.api.handOut).toHaveBeenCalledWith('r1', expect.objectContaining({ lot_id: 'b1', receiver_member_id: 'm2' }));
    expect(s.text()).toContain('1 of 2 families got their pack');
    expect(s.el().querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe('');
    expect(s.rows().join()).not.toContain('Dumating');
  });

  it('a press without an answer is sent again as the very same hand-out', async () => {
    const s = await open(page([family()]));
    s.press('Hand out', s.el().querySelector('.rows'));
    await until(() => !!s.dialog()?.querySelector('select'));
    s.api.handOut.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x')).mockResolvedValueOnce(page([family({ handout })]));
    s.press('Hand out', s.dialog());
    await until(() => !!s.button('Send again', s.dialog()!));
    expect(s.dialog()!.querySelector('select')!.disabled).toBe(true);
    s.press('Send again', s.dialog());
    await until(() => !s.dialog());
    expect(s.api.handOut.mock.calls[1]).toEqual(s.api.handOut.mock.calls[0]);
  });

  it('a family that had its pack lately has no Hand out button, only the day of the next one', async () => {
    const s = await open(page([family()]));
    s.api.counter.mockResolvedValue(
      counter({ can_get_now: false, next_pack_date: '2026-12-29', last_pack: { date: '2026-12-26', quantity: '1.000' } }),
    );
    s.press('Hand out', s.el().querySelector('.rows'));
    await until(() => s.dialog()!.textContent!.includes('It can get the next one from'));
    expect(s.dialog()!.textContent).toMatch(/29 Dec|Dec 29|December 29|29 December/);
    expect(s.button('Hand out', s.dialog()!)).toBeUndefined();
    expect(s.button('Close', s.dialog()!)).toBeTruthy();
  });

  it('the batch runs out: the next one is taken, and the page says so', async () => {
    const s = await open(page([family(), family({ id: 'r2', name: 'Sample' })]));
    s.press('Hand out', s.el().querySelector('.rows'));
    await until(() => !!s.dialog()?.querySelector('select'));
    const after = page([family({ handout }), family({ id: 'r2', name: 'Sample', head: 'Two Sample' })]);
    after.batches[0]!.usable = false;
    s.api.handOut.mockResolvedValue(after);
    s.press('Hand out', s.dialog());
    await until(() => s.text().includes('Batch RICE-01 has too little left, so packs now come from batch RICE-02, Main.'));
  });

  it('a draft: who approves sees the number and what it takes; nothing is handed out before', async () => {
    const s = await open(page([family(), family({ id: 'r2', quantity: '2.000' })], { stopped: 'NOT_APPROVED' }, { status: 'draft' }));
    expect(s.text()).toContain('Waiting for approval');
    expect(s.button('Hand out')).toBeUndefined();
    s.press('Approve the list');
    expect(s.dialog()!.textContent).toContain('2 families');
    expect(s.dialog()!.textContent).toContain('That is 3 packs in all.');
    s.api.approve.mockRejectedValueOnce(new ApiError(409, 'RELIEF_LIST_CHANGED', 'x'));
    s.press('Approve', s.dialog());
    await until(() => !!s.dialog()!.querySelector('[role="alert"]'));
    expect(s.api.get).toHaveBeenCalledTimes(2);
    s.api.approve.mockResolvedValue(page([family()]));
    s.press('Approve', s.dialog());
    await until(() => !s.dialog());
    expect(s.api.approve).toHaveBeenCalledWith('l1', { expected_version: 3, families: 2 });
  });

  it('who can’t approve reads who does it, and has no Approve button', async () => {
    const s = await open(
      page(
        [family()],
        { stopped: 'NOT_APPROVED', can: { make: true, approve: false, approve_needs: 'ASSIGNMENT', hand_out: true } },
        { status: 'draft' },
      ),
    );
    expect(s.text()).toMatch(
      /You may approve relief, but you aren’t assigned to .+\. The Super Admin can assign you to it\. Nothing is handed out/,
    );
    expect(s.button('Approve the list')).toBeUndefined();
    expect(s.button('Take the list away')).toBeTruthy();
  });

  it('a family is added by hand with the reason; one that isn’t on the list is searched by the name already typed', async () => {
    const s = await open(page([family()]));
    s.type('Find the family', 'Isolated');
    expect(s.rows()).toEqual(['No family on this list matches. Add a family puts one on it.']);
    s.press('Add a family');
    const found = { family_id: 'f9', name: 'Isolated', head: 'Nena Isolated', people: 3, barangay: 'Bangad' };
    s.api.search.mockResolvedValue({ items: [found], next_cursor: null });
    s.press('Search');
    await until(() => !!s.button('Choose'));
    expect(s.api.search).toHaveBeenCalledWith('l1', 'Isolated', undefined);
    s.press('Choose');
    s.press('Add to the list');
    expect(s.text()).toContain('Say why this family is on the list.');
    s.type('Why is this family on the list?', 'Cut off by the flood');
    s.api.addFamily.mockResolvedValue(
      page([family(), family({ id: 'r9', name: 'Isolated', source: 'hand', reason: 'Cut off by the flood' })]),
    );
    s.press('Add to the list');
    await until(() => !s.button('Add to the list'));
    expect(s.api.addFamily).toHaveBeenCalledWith('l1', { family_id: 'f9', reason: 'Cut off by the flood' });
    expect(s.page.typed.leave()).toBe(true);
  });

  it('a hand-out by mistake is undone with the reason', async () => {
    const s = await open(page([family({ handout })]));
    s.press('All ·');
    s.press('Undo');
    expect(s.button('Undo the hand-out', s.dialog()!)!.disabled).toBe(true);
    s.type('What went wrong?', 'Wrong family');
    s.api.undo.mockResolvedValue(page([family()]));
    s.press('Undo the hand-out', s.dialog());
    await until(() => !s.dialog());
    expect(s.api.undo).toHaveBeenCalledWith('h1', 'Wrong family');
    expect(s.text()).toContain('0 of 1 family got their pack');
  });

  it('a scanned family code opens its hand-out; one that isn’t on the list, or has its pack, is said', async () => {
    const s = await open(page([family()]));
    const scan = (code: string) => (s.page as unknown as { scanned(t: string): Promise<void> }).scanned(code);
    await scan(formatFamilyRecordLocator(FAMILY)!);
    await until(() => !!s.dialog());
    expect(s.dialog()!.textContent).toContain('Hand out to the Dumating family?');
    s.press('Cancel', s.dialog());
    await scan(formatFamilyRecordLocator('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')!);
    expect(s.text()).toContain('This family isn’t on this list.');
    await scan('hello');
    expect(s.text()).toContain('Type the name instead.');
    s.api.byIdCard.mockResolvedValue({ row_id: 'r1', family_id: FAMILY, family_name: 'Dumating' });
    await scan('eyJhbGciOi.eyJuIjoi.abc-DEF_1');
    await until(() => !!s.dialog());
  });

  it('a stopped list, no stock and no right each say why nothing is handed out', async () => {
    const stopped = await open(page([family()], { stopped: 'RELIEF_STOPPED' }));
    expect(stopped.text()).toContain('What this program gives was stopped or changed to another item');
    expect(stopped.button('Hand out')).toBeUndefined();
    TestBed.resetTestingModule();
    // Once every family has its pack, nobody is asked for more of them (28 Dec 2026).
    const all = await open(page([family({ handout })], { batches: [] }));
    expect(all.text()).toContain('1 of 1 family got their pack');
    expect(all.text()).not.toContain('Receive or move stock there first');
    TestBed.resetTestingModule();
    const empty = await open(page([family()], { batches: [] }));
    expect(empty.text()).toContain('There is no Family food pack in the warehouses you work in.');
    TestBed.resetTestingModule();
    const reader = await open(page([family()], { can: { make: false, approve: false, hand_out: false } }));
    expect(reader.text()).toContain(
      'You can read this list, but not hand out from it. Who can hand out the packs: the MDRRMO staff, with a warehouse that has the item.',
    );
    expect(reader.button('Add a family')).toBeUndefined();
  });

  it('a list that was taken away or never existed says so, with the way back', async () => {
    const s = await open(new ApiError(404, 'NOT_FOUND', 'x'));
    expect(s.text()).toContain('It may have been taken away, or the link may be wrong.');
    expect(s.text()).toContain('Back to Operations');
  });

  it('is printed with every family and a line to sign on', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const s = await open(page([family(), family({ id: 'r2', name: 'Sample', handout })]));
    s.press('Print for signatures');
    expect(print).toHaveBeenCalled();
    const sheet = document.querySelector('.print-sheet')!.textContent!;
    expect(sheet).toContain('Name and signature of who takes it');
    expect(sheet).toContain('Dumating');
    expect(sheet).toContain('Got it');
    document.querySelectorAll('.print-sheet').forEach((n) => n.remove());
    document.body.classList.remove('printing');
  });
});
