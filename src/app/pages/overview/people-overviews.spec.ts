import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { BarangayIds } from '../../core/incident-register-api';
import { PeopleAnalyticsApi } from '../../core/people-analytics-api';
import { until } from '../../../testing/until';
import { PaymentsOverview } from './payments-overview';
import { ResidentsOverview } from './residents-overview';

/** DB-31 and DB-33 (OVERVIEW-SPEC §7.4, §7.5): no census wording, "<5" as sent, "Recorded since", test payments only. */
const T0 = '2026-11-10T06:41:00.000Z';
const ok = <T>(data: T) => ({ status: 'available' as const, reasons: [], complete: true, checked_at: T0, data });
const denied = (r = 'NO_ACCESS') => ({ status: 'denied' as const, reasons: [r], complete: false, checked_at: T0, data: null });
const cell = (v: number | null, d?: string) => ({
  value: v,
  display: d ?? String(v),
  suppressed: d === '<5' ? 'under_5' : d === 'hidden' ? 'complementary' : null,
});
const head = {
  generated_at: T0,
  test_data: true,
  test_data_reasons: ['NON_PRODUCTION'],
  range: { from: '2026-10-12', to: '2026-11-10' },
  not_available: [],
};
const cmp = (b: Record<string, Record<string, number | null>>) => ({
  basis: 'previous_period',
  range: { from: '2026-09-12', to: '2026-10-11' },
  blocks: Object.fromEntries(Object.entries(b).map(([k, v]) => [k, ok(v)])),
});
const RESIDENTS = {
  ...head,
  contract: 'resident-analytics-v1',
  registrations: ok({
    registered: 10359,
    registered_in_range: 120,
    by_week: { bucket: 'week', points: [{ start: '2026-11-09', count: 31 }] },
    by_barangay: [
      { barangay_id: 'a', barangay: 'Tawad', registered: 412 },
      { barangay_id: 'b', barangay: 'Bacolod', registered: 300 },
    ],
    note: 'counts_only_no_population',
  }),
  verification: ok({
    waiting: 256,
    by_status: { 'Pending Review': 230, Resubmitted: 26 },
    oldest_waiting_days: 2.4,
    waiting_by_age: [
      { band: 'under_1_day', count: 80 },
      { band: '1_to_2_days', count: 150 },
      { band: '3_to_6_days', count: 26 },
      { band: '7_days_or_more', count: 0 },
    ],
    verified_in_range: 300,
    rejected_in_range: 12,
    time_to_verify: { basis: 'submitted_to_approved', n: 300, median_days: 1.4, p90_days: 3 },
  }),
  funnel: ok({
    basis: 'accounts_created_in_range',
    signed_up: 120,
    submitted_verification: 101,
    verified: 87,
    id_issued: 85,
    id_claimed: 40,
    id_issued_reason: null,
    id_claimed_reason: null,
    id_claimed_recorded_since: '2026-11-11T06:00:00.000Z',
  }),
  digital_id: ok({
    issued: 931,
    by_status: { Active: 925 },
    claimed: 678,
    not_claimed: 120,
    not_recorded: 133,
    recorded_since: '2026-11-11T06:00:00.000Z',
    claimed_basis: 'x',
    verified_without_id: 3,
  }),
  channels: ok({
    resident_accounts: { app: 10359, basis: 'x' },
    staff_entered_people: { walk_in: 12, outreach: 4, not_recorded: 230, basis: 'x', reason: null },
    recorded_since: '2026-11-11T06:00:00.000Z',
    groups: [
      {
        key: 'resident_accounts',
        label: 'Resident accounts · created in the app',
        rows: [{ channel: 'app', count: 10359 }],
        recorded_since: null,
      },
      {
        key: 'staff_entered_people',
        label: 'Household members added by staff',
        rows: [
          { channel: 'walk_in', count: 12 },
          { channel: 'outreach', count: 4 },
          { channel: 'not_recorded', count: 230 },
        ],
        recorded_since: '2026-11-11T06:00:00.000Z',
      },
    ],
    not_summable: true,
  }),
  households: ok({ households: 2915, with_another_member_on_the_app: 1982, note: 'x' }),
  demographics: ok({
    basis: 'registered_residents_age_today',
    age_by_sex: {
      rows: ['18-29', '30-44'],
      columns: ['Male', 'Female'],
      cells: [
        [cell(12), cell(null, '<5')],
        [cell(30), cell(null, 'hidden')],
      ],
      row_totals: [cell(15), cell(null, 'hidden')],
      column_totals: [cell(42), cell(null, '<5')],
      total: 50,
      rule: { primary: 'x', complementary: 'y' },
    },
  }),
  summary: [
    '10,359 residents are registered.',
    '256 residents are waiting for verification now; the oldest has waited 2 days.',
    '300 residents were verified in this range.',
  ],
  compare: cmp({ verification: { verified_in_range: 280 } }),
};
const row = (ref: string, status: string, amount: number) => ({
  ref,
  request_ref: ref.replace('PAY-', 'DOK-'),
  item: 'Barangay Clearance',
  barangay: 'Tawad',
  method: 'GCash',
  amount_centavos: amount,
  refunded_centavos: 0,
  status,
  created_at: T0,
  paid_at: status === 'paid' ? T0 : null,
});
const PAYMENTS = {
  ...head,
  contract: 'payment-analytics-v1',
  test_payments_only: true,
  test_data_reasons: ['NON_PRODUCTION', 'MOCK_PAYMENTS'],
  collections: ok({
    basis: 'paid_at',
    payments: 3,
    gross_centavos: 150_00,
    refunded_centavos: 50_00,
    net_centavos: 100_00,
    average_centavos: 3333,
    by_method: [
      { method: 'GCash', payments: 2, net_centavos: 80_00 },
      { method: 'Onsite', payments: 1, net_centavos: 20_00 },
    ],
    e_wallet_share: { e_wallet_net_centavos: 80_00, of_net_centavos: 100_00 },
    by_service: [{ item: 'Barangay Clearance', payments: 3, net_centavos: 100_00 }],
    net_by_day: { bucket: 'day', points: [] },
    recent: [row('PAY-2026-0001', 'paid', 50_00)],
  }),
  states: ok({
    basis: 'created_at',
    started: 6,
    by_status: { pending: 1, paid: 3, failed: 1, expired: 1, refunded: 0 },
    problems: { failed: 1, expired: 1, refunded: 0 },
  }),
  pending: ok({ meaning: 'started_not_yet_paid', pending: 1, oldest: [row('PAY-2026-0002', 'pending', 30_00)] }),
  reconciliation: denied('LGU_SCOPE_REQUIRED'),
  compare: cmp({ collections: { net_centavos: 0, payments: 0 }, states: { 'problems.failed': 0, 'problems.expired': 3 } }),
};

// The clock is pinned to the replies' own time: the overview's range, and so "Recorded since", is counted from today.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(T0));
});
afterEach(() => vi.useRealTimers());

function words(el: Node) {
  const out: string[] = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n.textContent ?? '');
  return out.join(' ').replace(/\s+/g, ' ').trim();
}
async function render(page: typeof ResidentsOverview | typeof PaymentsOverview, reply: unknown, me: Partial<Person> = {}) {
  const person: Person = { id: 'p', name: 'Synthetic staff', role: 'x', superAdmin: true, scope: 'lgu', tabs: {}, ...me };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: PeopleAnalyticsApi,
        useValue: { residents: vi.fn().mockResolvedValue(reply), payments: vi.fn().mockResolvedValue(reply) },
      },
      {
        provide: AccessService,
        useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL'), mode: 'api', tabs: signal([]) },
      },
      { provide: BarangayIds, useValue: { byName: async () => new Map([['Tawad', 'b-tawad']]) } },
    ],
  });
  const f = TestBed.createComponent(page as typeof ResidentsOverview);
  f.detectChanges();
  await until(
    () => !f.nativeElement.querySelector('[aria-busy="true"]'),
    () => f.detectChanges(),
  );
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return {
    el,
    text: words(el),
    tile: (label: string) =>
      words(Array.from(el.querySelectorAll('.tile')).find((t) => t.querySelector('.lab')?.textContent?.startsWith(label))!),
    block: (h: string) =>
      words(Array.from(el.querySelectorAll('app-overview-block')).find((b) => b.querySelector('h2')?.textContent === h)!),
    /** A section card under "Open a section", by its title. */
    card: (title: string) =>
      words(Array.from(el.querySelectorAll('app-section-cards a')).find((a) => a.querySelector('.t')?.textContent === title)!),
  };
}

describe('DB-31 Residents overview', () => {
  it('says "Registered residents" with counts only: no population, census or per-100 figure (Q-52)', async () => {
    const { card, text, block } = await render(ResidentsOverview, RESIDENTS);
    expect(text).not.toMatch(/Q-d/);
    // UX-16: barangays with residents only; the zeros fold into one line.
    expect(block('Registered residents by barangay')).not.toMatch(/0/);
    expect(card('Resident registry')).toBe(
      'Resident registry 10,359 registered +120 in this range Resident accounts in your access Open the registry',
    );
    expect(text).not.toMatch(/census|population|per 100|PSA|57,538/i);
    expect(block('Registered residents by barangay')).toContain('Tawad 412 Bacolod 300');
  });

  it('carries "Recorded since" for Digital IDs claimed in the funnel (Q-53)', async () => {
    const { block, el } = await render(ResidentsOverview, RESIDENTS);
    // The range starts before recording did, so the claimed step has no share.
    // Round 6: why there is no share sits in an "i" beside "Claimed".
    expect(block('From sign-up to Resident ID')).toContain(
      'ID issued 85 98% of the step before Claimed Claimed: recorded since 11 Nov 2026, so no share is shown. 40 Recorded since 11 Nov 2026',
    );
    const blk = Array.from(el.querySelectorAll('app-overview-block')).find(
      (b) => b.querySelector('h2')?.textContent === 'From sign-up to Resident ID',
    )!;
    expect(blk.querySelector('app-funnel app-info .i')?.getAttribute('aria-label')).toBe('About Claimed');
    // UX-42: accounts and household members are two lists.
    // GF-10 (R-6): each list's rows with their share of that list (UX-42 words).
    expect(block('How residents registered')).toContain('Resident accounts · created in the app App 10,359 100%');
    expect(block('How residents registered')).toContain(
      'Household members added by staff · recorded since 11 Nov 2026 Walk-in 12 5% Outreach 4 2% Not recorded 230 93%',
    );
    expect(block('How residents registered')).toContain('recorded since 11 Nov 2026');
  });

  it('shows the age × sex table as the server sent it: "<5" and hidden cells are never worked out', async () => {
    const { block } = await render(ResidentsOverview, RESIDENTS);
    const t = block('Who is on the app');
    // UX-17: a real table with en-dash bands; the server's display values as sent.
    expect(t).toContain('Age Male Female All 18–29 12 <5 15');
    expect(t).toContain('30–44 30 hidden hidden');
    expect(t).toContain('All ages 42 <5 50');
    // The cards (Kim, 18 Dec 2026): the same figures as sent; a total that is hidden is a dash, and no bar is drawn from a protected total.
    expect(t).toContain(
      '50 residents on the app Male 42 Female <5 15 Youth 18–29 years 12 male <5 female – Hidden Adults 30–44 years Hidden',
    );
    // QA3-P07, UX-41b
    expect(t).toContain(
      "Counts are protected barangay by barangay so no one can be singled out; a figure that can't be shown exactly appears as a range, such as 12–20.",
    );
    expect(t).not.toMatch(/\b3\b/);
    expect(t).not.toMatch(/\b8\b/);
  });

  it('2 Jan 2027: who prefers not to say stands with the ones not recorded, as "Not stated", and the line says who they are', async () => {
    const table = {
      ...RESIDENTS.demographics.data.age_by_sex,
      columns: ['Male', 'Female', 'Not stated'],
      cells: [
        [cell(12), cell(20), cell(7)],
        [cell(30), cell(10), cell(0)],
      ],
      row_totals: [cell(39), cell(40)],
      column_totals: [cell(42), cell(30), cell(7)],
      total: 79,
    };
    const line = 'Not stated: 5 not recorded yet, 2 prefer not to say.';
    let x = await render(ResidentsOverview, {
      ...RESIDENTS,
      demographics: ok({ ...RESIDENTS.demographics.data, age_by_sex: table, not_stated: line }),
    });
    expect(x.block('Who is on the app')).toContain('Age Male Female Not stated All 18–29 12 20 7 39');
    expect(x.block('Who is on the app')).toContain('12 male 20 female 7 not stated');
    expect(words(x.el.querySelector('#ro-not-stated')!)).toBe(line);
    TestBed.resetTestingModule();

    // With nobody in it the column goes, and a sentence says why.
    const none = {
      ...table,
      cells: table.cells.map((c) => [c[0], c[1], cell(0)]),
      column_totals: [cell(42), cell(30), cell(0)],
      total: 72,
    };
    x = await render(ResidentsOverview, {
      ...RESIDENTS,
      demographics: ok({ ...RESIDENTS.demographics.data, age_by_sex: none, not_stated: null }),
    });
    expect(x.block('Who is on the app')).not.toContain('Not stated');
    expect(x.block('Who is on the app')).toContain('Everyone is recorded as male or female.');
    expect(x.el.querySelector('#ro-not-stated')).toBeNull();
    TestBed.resetTestingModule();

    // An older server still sends the two apart.
    x = await render(ResidentsOverview, {
      ...RESIDENTS,
      demographics: ok({
        ...RESIDENTS.demographics.data,
        age_by_sex: {
          ...table,
          columns: ['Male', 'Female', 'Prefer not', 'Not recorded'],
          cells: table.cells.map((c) => [c[0], c[1], cell(2), cell(5)]),
          column_totals: [cell(42), cell(30), cell(4), cell(10)],
        },
      }),
    });
    expect(x.block('Who is on the app')).toContain('Age Male Female Prefer not to say Not recorded All');
    expect(x.block('Who is on the app')).toContain('2 prefer not to say 5 no sex');
  });

  it('follows the board’s block order, and the banner says only what the page is for', async () => {
    const { el, block } = await render(ResidentsOverview, RESIDENTS);
    // Kim's Residents board order: the registrations line and the funnel lead; the queue sits beside the barangay counts.
    expect(el.querySelector('app-overview-block h2')?.textContent).toBe('Registered residents over time');
    // GF-10 (R-4): the age tiles and the stacked bar; 3 to 6 days and 7 or more are added into "3 days or more", never split.
    expect(block('Waiting for verification')).toContain('80 Under 1 day 150 1 to 2 days 26 3 days or more');
    expect(block('Waiting for verification')).toContain('Part Count Under 1 day 80 1 to 2 days 150 3 days or more 26');
    // Owner, 9 Dec 2026: a minimal banner line; the figures are in the cards.
    expect(words(el.querySelector('.banner p')!)).toBe('Registered residents, verification and Resident IDs.');
  });

  it('no dead space (30 Dec 2026): both columns end level, with a queue, without one, and for someone who may not open it', async () => {
    const card = (el: HTMLElement, h: string) =>
      Array.from(el.querySelectorAll<HTMLElement>('app-overview-block')).find((b) => b.querySelector('h2')?.textContent === h)!;
    const calm = structuredClone(RESIDENTS);
    Object.assign(calm.verification.data, { waiting: 0, oldest_waiting_days: null });
    const few = structuredClone(RESIDENTS);
    Object.assign(few.verification.data, { waiting: 2 });
    // A long queue fills the main column, so the ages go under both columns; with none, or two, they fill the column under it.
    for (const [reply, column] of [
      [RESIDENTS, null],
      [calm, 'main'],
      [few, 'main'],
      [{ ...RESIDENTS, verification: denied() }, 'main'],
    ] as const) {
      const { el } = await render(ResidentsOverview, reply);
      expect(el.querySelectorAll('app-age-cards')).toHaveLength(1);
      expect(card(el, 'Who is on the app').closest('.ovcols')?.classList.contains('main') ? 'main' : null).toBe(column);
      expect(card(el, 'Who is on the app').classList.contains('span-full')).toBe(true);
      // The barangays always go under both columns, over the whole width, so no column grows with every barangay.
      expect(card(el, 'Registered residents by barangay').closest('.ovcols')).toBeNull();
      expect(card(el, 'Registered residents by barangay').classList.contains('span-full')).toBe(true);
      TestBed.resetTestingModule();
    }
  });

  it('barangays without anyone are counted beside the heading, not in a line of their own', async () => {
    const reply = structuredClone(RESIDENTS);
    reply.registrations.data.by_barangay.push(
      { barangay_id: 'c', barangay: 'Bara', registered: 0 },
      { barangay_id: 'd', barangay: 'Bonbon', registered: 0 },
    );
    const { block } = await render(ResidentsOverview, reply);
    expect(block('Registered residents by barangay')).toContain('Counts only · none yet in 2 other barangays');
    expect(block('Registered residents by barangay')).not.toContain('Bonbon');
  });

  it('the barangay rows stand in as many columns as leave the fewest empty places', async () => {
    const cols = async (n: number) => {
      const reply = structuredClone(RESIDENTS);
      reply.registrations.data.by_barangay = Array.from({ length: n }, (_, i) => ({
        barangay_id: 'b' + i,
        barangay: 'Barangay ' + (i + 1),
        registered: 40 - i,
      }));
      const { el } = await render(ResidentsOverview, reply);
      const out = el.querySelector<HTMLElement>('app-lollipop')?.style.getPropertyValue('--lp-cols');
      TestBed.resetTestingModule();
      return out;
    };
    expect(await cols(2)).toBe('2');
    expect(await cols(3)).toBe('3');
    expect(await cols(4)).toBe('2');
    expect(await cols(29)).toBe('3');
  });

  it('a person without the verification queue sees that block denied, never 0', async () => {
    const { block, card } = await render(ResidentsOverview, { ...RESIDENTS, verification: denied() });
    expect(block('Waiting for verification')).toContain('Residents waiting for verification are not in your access.');
    // The Verification card says so in the figure's place; no bars, no 0.
    expect(card('Verification')).toBe('Verification Not in your access Open the queue');
  });

  it('Residents board (owner, 24 Nov 2026): no key-figure row; "Open a section" leads with three cards in the key-figure look', async () => {
    const { el, card } = await render(ResidentsOverview, RESIDENTS);
    expect(el.querySelector('section.kpis')).toBeNull();
    expect(el.querySelector('app-kpi-card')).toBeNull();
    // "Open a section" comes straight after the banner, before the blocks: the filters sit in the banner (owner, 11 Dec 2026).
    expect(el.querySelector('.fbar')).toBeNull();
    expect(el.querySelector('.banner .bfilters select[aria-label="Barangay"]')).not.toBeNull();
    const order = Array.from(el.querySelectorAll('app-section-cards, .blocks')).map((e) => e.className || e.tagName.toLowerCase());
    expect(order).toEqual(['app-section-cards', 'blocks']);
    const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('app-section-cards a'));
    expect(links.map((a) => a.querySelector('.t')!.textContent)).toEqual(['Resident registry', 'Verification', 'Households']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/residents/resident-registry',
      '/residents/verification-queue',
      '/residents/households',
    ]);
    // Registry: the line of the running total, from the weekly registrations.
    expect(links[0].querySelector('app-kpi-chart')).not.toBeNull();
    // Verification: the waiting block's own bands as three bars; 3 to 6 days and 7 or more are added, never split.
    expect(card('Verification')).toBe(
      'Verification 256 waiting oldest 2 days How long they have waited Under 1 day · 80 1–2 days · 150 3+ days · 26 Open the queue',
    );
    expect(links[1].querySelectorAll('.kbar').length).toBe(3);
    // Households: the share with another member on the app (1,982 of 2,915).
    expect(card('Households')).toBe(
      'Households 2,915 households 1,982 have another member on the app Another member on the app 68% Open households',
    );
    expect(links[2].querySelector<HTMLElement>('.fill')!.style.width).toBe('68%');
    // One week only: the faint dashed line, no line drawn.
    expect(links[0].querySelector('app-kpi-chart svg.empty')).not.toBeNull();
    TestBed.resetTestingModule();
    const weeks = {
      bucket: 'week',
      points: [
        { start: '2026-11-02', count: 20 },
        { start: '2026-11-09', count: 31 },
      ],
    };
    const two = await render(ResidentsOverview, { ...RESIDENTS, registrations: ok({ ...RESIDENTS.registrations.data, by_week: weeks }) });
    const reg = two.el.querySelector('app-section-cards a')!;
    expect(reg.querySelector('app-kpi-chart .line')).not.toBeNull();
    expect(reg.querySelector('app-kpi-chart .dot')).not.toBeNull();
  });

  it('shows a section card only for a page the person can open', async () => {
    const { el } = await render(ResidentsOverview, RESIDENTS, {
      superAdmin: false,
      tabs: { residents: { subs: ['overview', 'resident-registry'], items: { 'Resident registry': ['View'] } } },
    });
    expect(Array.from(el.querySelectorAll('app-section-cards a .t')).map((t) => t.textContent)).toEqual(['Resident registry']);
  });
});

describe('DB-33 Payments overview', () => {
  it('always shows "Test payments only" and only the stored states and methods', async () => {
    const { el, text } = await render(PaymentsOverview, PAYMENTS);
    expect(text).not.toMatch(/Q-d|Export permission/i);
    // UX-27: the bar sits straight under the banner (FE-17: there is no row of sub-pills after it).
    const bar = el.querySelector('[role="note"]')!;
    expect(el.querySelector('.banner')!.nextElementSibling).toBe(bar);
    expect(el.querySelector('nav.subtabs')).toBeNull();
    expect(words(el.querySelector('[role="note"]')!)).toBe(
      'Test payments only. Live payments are not switched on, so every figure here comes from test payments.',
    );
    expect(text).not.toMatch(/bank transfer|deposit|treasury confirm|confirmed by treasury|Confirm with/i);
  });

  it('collected is net of refunds; pending is not paid yet, online or at the office; problems name failed, expired and refunded', async () => {
    const { tile, block } = await render(PaymentsOverview, PAYMENTS);
    expect(tile('Collected')).toBe('Collected ₱100.00 ↑ ₱100.00 Up ₱100.00 on the previous 7 days Paid, net of refunds, in range');
    expect(tile('Pending')).toBe('Pending 1 Not paid yet, online or at the office');
    // GF-30: the board's "Failed or expired" card names both stored states; P-k5 is the e-wallet share.
    expect(tile('Failed or expired')).toBe('Failed or expired 2 ↓ 1 Down 1 on the previous 7 days 1 failed · 1 expired, started in range');
    expect(tile('Paid by e-wallet')).toBe('Paid by e-wallet 80% GCash and Maya, of the amount collected');
    expect(block('Problems')).toContain('Failed 1 Expired 1 Refunded 0 Reconciliation discrepancies Not in your access');
  });

  it('a card counting two states opens a list with both (P9)', async () => {
    const { el, tile } = await render(PaymentsOverview, PAYMENTS);
    const href = (label: string) =>
      Array.from(el.querySelectorAll('.tile'))
        .find((x) => x.textContent!.trim().startsWith(label))!
        .querySelector('a')!
        .getAttribute('href');
    expect(tile('Payments')).toContain('Paid in range, refunded ones included');
    expect(href('Payments')).toContain('status=paid-or-refunded');
    expect(href('Failed or expired')).toContain('status=failed-or-expired');
  });

  it('prints pesos and counts per method, lists request references only, and words statuses as stored', async () => {
    const { block } = await render(PaymentsOverview, PAYMENTS);
    // GF-32 (P-1): the stored methods with their share and change, under the stacked area.
    expect(block('Collections by method')).toContain('GCash ₱80.00 80% 2');
    expect(block('Collections by method')).toContain('Maya ₱0.00 0% 0');
    expect(block('Collections by method')).toContain('Onsite ₱20.00 20% 1');
    expect(block('Collections by method')).not.toMatch(/bank transfer/i);
    expect(block('Recent payments')).toContain('PAY-2026-0001');
    expect(block('Recent payments')).toContain('DOK-2026-0001');
    expect(block('Recent payments')).toContain('Paid');
    expect(block('Pending, oldest first')).toContain('DOK-2026-0002 GCash');
  });

  it('QA2-01: with reconciliation out of access, "no discrepancies" is never said', async () => {
    const quiet = {
      ...PAYMENTS,
      states: ok({ basis: 'created_at', started: 2, by_status: { paid: 2 }, problems: { failed: 0, expired: 0, refunded: 0 } }),
      reconciliation: denied(),
    };
    const { block } = await render(PaymentsOverview, quiet);
    expect(block('Problems')).toContain('No failed, expired or refunded payments in this range.');
    expect(block('Problems')).toContain('Reconciliation discrepancies are not in your access.');
    expect(block('Problems')).not.toContain('no discrepancies');
  });
  it('QA2-04, QA3-P02: a block without its figures fails only itself; the others stay', async () => {
    const bad = {
      ...PAYMENTS,
      collections: ok({}),
      states: ok({}),
      pending: ok({}),
      reconciliation: ok({ basis: 'x', days_in_range: 7, days_reconciled: 2, matched: 4, discrepancies: 0 }),
    };
    const { text, block } = await render(PaymentsOverview, bad);
    expect(block('Collections by method')).toContain(
      'Payment figures are not available: the figures arrived in an unexpected form; try again.',
    );
    expect(block('Reconciliation')).toContain('Days reconciled 2 of 7');
    expect(text).not.toContain('Loading');
  });

  it('v0.7: with a method chosen, reconciliation is "not by method", in words', async () => {
    const { block } = await render(PaymentsOverview, {
      ...PAYMENTS,
      reconciliation: { status: 'unavailable', reasons: ['NOT_BY_METHOD'], complete: false, checked_at: T0, data: null },
    });
    expect(block('Reconciliation')).toContain(
      'Reconciliation figures are not available: reconciliation covers every payment method together, so it is not shown for one method.',
    );
    expect(block('Problems')).toContain('Reconciliation discrepancies Not by method');
  });
  it('v0.8 (UX-41, QA3-P10): the server decides what is hidden; the page shows its table or its sentence, as the export does', async () => {
    const r = (min: number, max: number) => ({ value: null, display: min + '–' + max, suppressed: 'range', range: { min, max } });
    const ranges = {
      ...RESIDENTS.demographics.data.age_by_sex,
      total: 11,
      cells: [
        [r(0, 11), r(0, 11)],
        [r(0, 11), r(0, 11)],
      ],
    };
    let x = await render(ResidentsOverview, { ...RESIDENTS, demographics: ok({ ...RESIDENTS.demographics.data, age_by_sex: ranges }) });
    // A table the server sent is drawn as sent; the page no longer hides it on its own rule.
    expect(x.block('Who is on the app')).toContain('0–11');
    TestBed.resetTestingModule();
    const hidden = { ...ranges, hidden_table: true, sentence: 'Too few residents in this selection to show safely' };
    x = await render(ResidentsOverview, {
      ...RESIDENTS,
      demographics: ok({ ...RESIDENTS.demographics.data, unit: 'barangay', barangays: 27, hidden_barangays: 4, age_by_sex: hidden }),
    });
    expect(x.block('Who is on the app')).toBe(
      'Who is on the app 11 residents on the app Too few residents to show their ages safely. – Hidden Youth 18–29 years Hidden – Hidden Adults 30–44 years Hidden',
    );
    expect(x.block('Who is on the app')).not.toContain('0–11');
    // QA4-P04: no range caption over a hidden table.
    expect(x.block('Who is on the app')).not.toContain('appears as a range');
  });
  it('v0.8 (UX-42, QA3-B08): the two lists come from groups[] in the server’s words, never added; past the bound the staff list says so', async () => {
    const c = RESIDENTS.channels.data;
    const over = {
      ...c,
      staff_entered_people: { walk_in: null, outreach: null, not_recorded: null, basis: 'x', reason: 'ANALYTICS_LOCAL_LIMIT' },
      groups: [c.groups[0], { ...c.groups[1], rows: c.groups[1].rows.map((r) => ({ ...r, count: null })) }],
    };
    const { block } = await render(ResidentsOverview, {
      ...RESIDENTS,
      channels: { status: 'partial', reasons: ['ANALYTICS_LOCAL_LIMIT'], complete: false, data: over },
    });
    const b = block('How residents registered');
    expect(b).toContain('Resident accounts · created in the app App 10,359');
    expect(b).toContain(
      'Household members added by staff · recorded since 11 Nov 2026: too many household records to count here, so they are not shown',
    );
    expect(b).not.toContain('Walk-in 0');
    expect(b).not.toContain('may be higher');
    expect(b).not.toMatch(/10,6dd/);
  });
  it('QA3-P02: contract-allowed nulls read "Not recorded" and fail nothing else', async () => {
    const { card, block } = await render(ResidentsOverview, {
      ...RESIDENTS,
      digital_id: ok({ ...RESIDENTS.digital_id.data, claimed: null, recorded_since: null }),
      channels: ok({
        ...RESIDENTS.channels.data,
        recorded_since: null,
        groups: RESIDENTS.channels.data.groups.map((g) => ({ ...g, recorded_since: null })),
      }),
    });
    expect(card('Resident registry')).toContain('10,359');
    expect(block('How residents registered')).toContain('Household members added by staff Walk-in 12');
  });
  it('v0.7: a table too small to show safely shows the server sentence; a narrower Digital ID scope is said', async () => {
    const hidden = {
      ...RESIDENTS.demographics.data,
      unit: 'barangay',
      barangays: 1,
      hidden_barangays: 1,
      age_by_sex: {
        ...RESIDENTS.demographics.data.age_by_sex,
        cells: [],
        hidden_table: true,
        sentence: 'Too few residents in this selection to show safely',
      },
    };
    const { block } = await render(ResidentsOverview, {
      ...RESIDENTS,
      demographics: ok(hidden),
      funnel: ok({ ...RESIDENTS.funnel.data, id_issued: null, id_issued_reason: 'DIGITAL_ID_SCOPE_NARROWER' }),
    });
    expect(block('Who is on the app')).toContain('Too few residents to show their ages safely.');
    expect(block('Who is on the app')).not.toContain('Show as a table');
    expect(block('From sign-up to Resident ID')).toContain('ID issued Not shown: your Resident ID access covers fewer barangays');
  });

  it('P-k6 (Kim-approved mock-up 1b): matched with the provider records on reconciled days; no deposit words; no fake sparkline', async () => {
    const withRecon = {
      ...PAYMENTS,
      reconciliation: ok({
        basis: 'reconciled_days',
        days_in_range: 7,
        days_reconciled: 5,
        matched: 2,
        discrepancies: 1,
        by_kind: { amount_mismatch: 1 },
      }),
      compare: cmp({ collections: { net_centavos: 0, payments: 4 }, reconciliation: { matched: 2, discrepancies: 2, days_reconciled: 3 } }),
    };
    const { tile, el, text } = await render(PaymentsOverview, withRecon);
    // The same basis as the Reconciliation gauge: matched ÷ (matched + discrepancies), on reconciled days.
    expect(tile("Matched with provider's records")).toBe(
      "Matched with provider's records 67% ↑ 17 pts Up 17 points on the previous 7 days 2 of 3 payments checked · 5 days reconciled",
    );
    const card = Array.from(el.querySelectorAll('.tile')).find((t) => t.textContent?.includes("Matched with provider's records"))!;
    // No series: the chart is the empty dashed line, with no line drawn.
    expect(card.querySelector('app-kpi-chart svg.empty')).not.toBeNull();
    expect(card.querySelector('app-kpi-chart .line')).toBeNull();
    expect(card.textContent).not.toMatch(/deposit|treasury/i);
    expect(text).not.toMatch(/deposit/i);
    expect(Array.from(el.querySelectorAll('.tile .lab')).some((l) => l.textContent?.includes('Refunded'))).toBe(false);
    TestBed.resetTestingModule();
    const none = await render(PaymentsOverview, {
      ...PAYMENTS,
      reconciliation: ok({ basis: 'reconciled_days', days_in_range: 7, days_reconciled: 0, matched: 0, discrepancies: 0, by_kind: {} }),
    });
    expect(none.tile("Matched with provider's records")).toBe("Matched with provider's records No days reconciled in this range");
    // QA5-12: the gauge says there was nothing to measure, with no arc and no percent.
    expect(none.block('Reconciliation')).toContain("Matched with the provider's records None to measure");
    expect(none.el.querySelectorAll('app-semi-gauge')[1]?.querySelectorAll('path').length).toBe(1);
  });

  it('P-k6 (BE 854733d): the daily matched share on the card\u2019s basis, a day not reconciled a gap', async () => {
    const pts = [
      { date: '2026-11-09', value: 98, share: 98 },
      { date: '2026-11-10', value: null, share: null },
      { date: '2026-11-11', value: 100, share: 100 },
    ];
    const matched_share = ok({
      card: 'P-k6',
      kind: 'share_per_day',
      unit: 'percent',
      basis: 'x',
      points: pts,
      value_7d_ago: null,
      value_30d_ago: null,
      null_reasons: ['NOT_RECONCILED'],
    });
    const withRecon = {
      ...PAYMENTS,
      series: { bucket: 'day', today: '2026-11-11', min_n: 5, cards: { matched_share } },
      reconciliation: ok({ basis: 'reconciled_days', days_in_range: 7, days_reconciled: 2, matched: 9, discrepancies: 1, by_kind: {} }),
    };
    const { el } = await render(PaymentsOverview, withRecon);
    const card = Array.from(el.querySelectorAll('.tile')).find((t) => t.textContent?.includes("Matched with provider's records"))!;
    const svg = card.querySelector('app-kpi-chart svg')!;
    expect(svg.getAttribute('aria-label')).toBe(
      "Matched with provider's records, day by day: 98% on 9 Nov to 100% on 11 Nov, highest 100%; 1 day with no figure",
    );
    expect(card.querySelectorAll('app-kpi-chart .lone, app-kpi-chart .dot').length).toBe(2); // the lone first day is a dot, then the end dot
  });

  it('QA5-04 (R-6): "Added in this range" as one stacked bar per kind of record, never summed', async () => {
    const ch = {
      ...RESIDENTS.channels.data,
      added_in_range: [
        { group: 'resident_accounts', channel: 'app', count: 9 },
        { group: 'staff_entered_people', channel: 'walk_in', count: 3 },
        { group: 'staff_entered_people', channel: 'outreach', count: 1 },
        { group: 'staff_entered_people', channel: 'not_recorded', count: 0 },
      ],
    };
    const { block, el } = await render(ResidentsOverview, { ...RESIDENTS, channels: ok(ch) });
    const b = block('How residents registered');
    expect(b).toContain('Added in this range Resident accounts · created in the app');
    expect(b).toContain('Household members added by staff');
    expect(el.querySelectorAll('.added app-segment-bar').length).toBe(2);
    expect(b).toContain('Walk-in 3 Outreach 1 Not recorded 0');
    expect(b).not.toContain('13');
  });

  it('a barangay-scoped treasurer sees reconciliation denied, in words', async () => {
    const { block } = await render(PaymentsOverview, PAYMENTS);
    expect(block('Reconciliation')).toContain(
      'Reconciliation figures are not shown: reconciliation covers the whole LGU, and your access covers only some barangays.',
    );
  });
});
