import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../app.routes';
import { AccessService, StaffMe } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { Call, envelope, fakeBackend } from '../../../testing/fake-api';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { until } from '../../../testing/until';
import { Clock } from '../../core/clock';
import { manilaDay } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { periodRange } from './reports-board';

/** Reports & executive, Overview (owner, 18 Dec 2026): the relief report is its last card. Every row is synthetic. */
const REPORT = {
  contract: 'sakuna-relief-distribution-v1',
  generated_at: '2026-11-30T02:00:00.000Z',
  timezone: 'Asia/Manila',
  range: { from: '2026-11-01', to: '2026-11-30', basis: 'server_recorded_at' },
  filters: { barangay_ids: [], event_id: null },
  authority: 'test_only',
  totals: { releases: 4, families: 3, releases_without_family: 0, barangays: 2 },
  by_barangay: [
    {
      barangay_id: 'b-tawad',
      barangay: 'Tawad',
      releases: 3,
      families: 2,
      items: [{ item_id: 'i1', item: 'Sample food pack', unit: 'pack', quantity: '3.625', releases: 3 }],
    },
    {
      barangay_id: 'b-bacolod',
      barangay: 'Bacolod',
      releases: 1,
      families: 1,
      items: [{ item_id: 'i1', item: 'Sample food pack', unit: 'pack', quantity: '1.000', releases: 1 }],
    },
  ],
  by_item: [{ item_id: 'i1', item: 'Sample food pack', unit: 'pack', quantity: '4.625', releases: 4, families: 3, barangays: 2 }],
  newest: [
    {
      recorded_at: '2026-11-29T01:00:00.000Z',
      barangay: 'Bacolod',
      item: 'Sample food pack',
      quantity: '1.000',
      unit: 'pack',
      warehouse: 'Sample warehouse',
    },
  ],
  left_out: { no_barangay_recorded: 1, outside_your_barangays: 0 },
  not_available: [],
};
const sheet = () => document.querySelector('body > .print-sheet');
/** The note on the screen and on both sheets: unconfirmed counts never pass as final. */
const STOCK_NOTE = 'Stock counts are not final until the LGU confirms them.';
const button = (root: ParentNode, text: string) =>
  (Array.from(root.querySelectorAll('button')) as HTMLButtonElement[]).find((b) => b.textContent!.trim() === text);
/** The visible words, one space between text nodes. */
const words = (el: Element | null | undefined) => {
  if (!el) return '';
  const out: string[] = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n.textContent ?? '');
  return out.join(' ').replace(/\s+/g, ' ').trim();
};

describe('Reports & executive: Overview (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  let print: ReturnType<typeof vi.spyOn>;
  const asked: string[] = [];
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    asked.length = 0;
    api = fakeBackend();
    print = vi.spyOn(window, 'print').mockImplementation(() => {});
  });
  afterEach(() => {
    sheet()?.remove();
    document.body.classList.remove('printing');
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  async function open(
    reply: (c: Call) => { status: number; body?: unknown } = () => ({ status: 200, body: REPORT }),
    url = '/sakuna/reports-and-executive',
  ) {
    api.on((c) => {
      if (c.path === '/barangays')
        return {
          status: 200,
          body: {
            items: [
              { id: 'b-bacolod', name: 'Bacolod' },
              { id: 'b-tawad', name: 'Tawad' },
            ],
          },
        };
      if (c.path === '/staff/sakuna-analytics/relief-distribution') {
        asked.push(c.search);
        return reply(c);
      }
      return undefined;
    }, true);
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const main = () => harness.routeNativeElement!.ownerDocument.body.querySelector('main')!;
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const card = (id: string) => main().querySelector('[aria-labelledby="' + id + '"]')!;
    return { harness, main, settle, card, at: () => TestBed.inject(Router).url };
  }

  it('shows relief totals, releases by barangay or item, and the newest, with the tables behind See all', async () => {
    const t = await open();
    await t.settle(() => words(t.card('rb-r')).includes('Bacolod Sample food pack'));
    const relief = t.card('rb-r');
    expect(Array.from(relief.querySelectorAll('.nums p')).map(words)).toEqual(['4 hand-outs', '3 families', '2 barangays']);
    expect(Array.from(relief.querySelectorAll('.bars li')).slice(0, 2).map(words)).toEqual(['Tawad 3', 'Bacolod 1']);
    expect(words(relief.querySelector('.news'))).toContain('Sample food pack · 1 pack');
    expect(relief.querySelector('table')).toBeNull();
    button(relief, 'Item')!.click();
    await t.settle(() => words(relief.querySelector('.bars')).includes('Sample food pack, 4.625 packs 4'));
    button(relief, 'See all')!.click();
    await t.settle(() => !!t.main().querySelector('app-report-pop'));
    expect(words(t.main().querySelector('app-report-pop'))).toContain('Sample warehouse');
    (t.main().querySelector('app-report-pop [aria-label="Close"]') as HTMLButtonElement).click();
    await t.settle(() => !t.main().querySelector('app-report-pop'));
    button(t.main(), 'Details')!.click();
    await t.settle(() => !!t.main().querySelector('app-report-pop'));
    const details = words(t.main().querySelector('app-report-pop'));
    expect(details).toContain('Not in these figures: 1 hand-out has no barangay recorded.');
    expect(details).toContain(STOCK_NOTE);
    expect(details).not.toContain('test data');
    // The last 90 days, every barangay in the person's access.
    expect(asked[0]).toMatch(/^\?from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d$/);
    // The Super Admin holds Export reports: Excel and PDF are offered, beside Print.
    expect(Array.from(relief.querySelectorAll('app-action-menu .list button')).map(words)).toEqual(['Print', 'Excel', 'PDF']);
  });

  it('28 Dec 2026: Details explains the figures in plain words and leaves out how the records are stored', async () => {
    api.on((c) =>
      c.path === '/staff/sakuna-analytics/evacuation-centres'
        ? {
            status: 200,
            body: {
              contract: 'c',
              not_available: [
                { metric: 'historical_capacity_series', reason: 'Approved capacity and reservations are not kept day by day' },
                { metric: 'legacy_occupancy_as_admissions', reason: 'Occupancy in the sample centers is typed in by hand' },
                { metric: 'people_served', reason: 'people reached per release are not summed here' },
                { metric: 'a_later_metric', reason: 'A sentence a later server sends' },
              ],
            },
          }
        : undefined,
    );
    const t = await open();
    await t.settle(() => words(t.card('rb-r')).includes('Bacolod Sample food pack') && button(t.main(), 'Print all')?.disabled === false);
    button(t.main(), 'Details')!.click();
    await t.settle(() => !!t.main().querySelector('app-report-pop'));
    const details = words(t.main().querySelector('app-report-pop'));
    expect(details).toContain('How to read these figures');
    expect(details).toContain('Relief given: counted by hand-out and by family, not by person.');
    expect(details).toContain('A sentence a later server sends.');
    expect(details).not.toMatch(/capacity series|legacy|as admissions|sample centers|later metric|not summed/i);
  });

  it('Sakuna review (23 Dec 2026): two low batches of one item are told apart by their place', async () => {
    const lot = (id: string, warehouse: string) => ({
      lot_id: id,
      lot_code: 'B-' + id,
      item_id: 'i1',
      item: 'Family food pack',
      warehouse_id: 'w-' + warehouse,
      warehouse,
      available: '0',
      line: '10',
      unit_code: 'pack',
    });
    api.on((c) =>
      c.path === '/staff/sakuna-analytics/summary'
        ? {
            status: 200,
            body: {
              stock: {
                status: 'available',
                reasons: [],
                complete: true,
                checked_at: new Date().toISOString(),
                data: {
                  authority: 'test_only',
                  lots: 9,
                  low_stock_lots: 2,
                  unknown_lots: 0,
                  items_low: [lot('a', 'MSWDO'), lot('b', 'Tawad')],
                },
              },
            },
          }
        : undefined,
    );
    const t = await open();
    await t.settle(() => words(t.main()).includes('Family food pack · MSWDO'));
    expect(words(t.main())).toContain('Family food pack · Tawad');
    // Test matrix F4.5 (24 Dec 2026): what is left is the batch's, not the warehouse's.
    expect(words(t.main())).toContain('Batch B-a: 0 packs left');
    // The printed page says the counts are not confirmed, in the same words as the screen.
    await t.settle(() => button(t.main(), 'Print all')?.disabled === false);
    button(t.main(), 'Print all')!.click();
    const low = sheet()!.querySelectorAll('.ps-section')[4];
    expect(low.querySelector('h2')!.textContent).toBe('Low relief stock');
    expect(Array.from(low.querySelectorAll('.ps-line')).map((l) => l.textContent)).toEqual(['2 of 9 batches low', STOCK_NOTE]);
    expect(sheet()!.textContent).not.toContain('test data');
  });

  it("Connected modules (23 Dec 2026): from a disaster's Reports tab, the figures are that disaster's", async () => {
    const t = await open(undefined, '/sakuna/reports-and-executive?event=ev-ben');
    await t.settle(() => asked.length > 0);
    expect(asked[0]).toContain('event_id=ev-ben');
    const pick = t.main().querySelector('select[aria-label="Disaster"]') as HTMLSelectElement;
    expect(pick.value).toBe('ev-ben');
    pick.value = '';
    pick.dispatchEvent(new Event('change'));
    await t.settle(() => asked.length > 1);
    expect(asked[asked.length - 1]).not.toContain('event_id');
  });

  it('choosing a barangay asks for that barangay only', async () => {
    const t = await open();
    const pick = () => t.main().querySelector('select[aria-label="Barangay"]') as HTMLSelectElement;
    await t.settle(() => pick()?.options.length === 3 && asked.length > 0);
    pick().value = 'b-tawad';
    pick().dispatchEvent(new Event('change'));
    await t.settle(() => asked.some((q) => q.includes('barangay_ids=b-tawad')));
    expect(asked.at(-1)).toContain('barangay_ids=b-tawad');
  });

  it('prints the figures on screen, by barangay and item', async () => {
    const t = await open();
    await t.settle(() => !!button(t.main(), 'Print'));
    button(t.main(), 'Print')!.click();
    expect(print).toHaveBeenCalledTimes(1);
    expect(sheet()!.querySelector('h1')!.textContent).toBe('Relief distribution');
    expect(Array.from(sheet()!.querySelectorAll('.ps-head .ps-line')).map((l) => l.textContent)).toContain(STOCK_NOTE);
    expect(sheet()!.textContent).not.toContain('test data');
    expect(
      Array.from(sheet()!.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent)),
    ).toEqual([
      ['Tawad', 'Sample food pack', '3.625 packs', '3', ''],
      ['Tawad', 'All items', '', '3', '2'],
      ['Bacolod', 'Sample food pack', '1 pack', '1', ''],
      ['Bacolod', 'All items', '', '1', '1'],
    ]);
  });

  it('N7 and P4 (25 Dec 2026): an ended disaster can be chosen, marked, and every sheet and file names it', async () => {
    const disaster = (id: string, name: string, state: string, started_on: string) => ({
      disaster: { id, version: 1, name, state, started_on, ended_on: state === 'completed' ? '2026-12-20' : null, hazard: 'typhoon' },
      figures: {},
      sitrep: null,
    });
    api.on((c) =>
      c.path === '/staff/disasters'
        ? {
            status: 200,
            body: {
              items: [
                disaster('ev-carina', 'Typhoon Carina', 'completed', '2026-12-10'),
                disaster('ev-ben', 'Typhoon Ben', 'active', '2026-11-01'),
              ],
            },
          }
        : undefined,
    );
    const t = await open(undefined, '/sakuna/reports-and-executive?event=ev-carina');
    const pick = () => t.main().querySelector('select[aria-label="Disaster"]') as HTMLSelectElement;
    await t.settle(() => pick()?.options.length === 3 && !!button(t.main(), 'Print'));
    expect(Array.from(pick().options).map((o) => o.textContent)).toEqual(['All', 'Typhoon Ben', 'Typhoon Carina (ended)']);
    expect(pick().value).toBe('ev-carina');
    const lines = () => Array.from(sheet()!.querySelectorAll('.ps-head .ps-line')).map((l) => l.textContent);
    await t.settle(() => words(t.card('rb-r')).includes('Sample food pack'));
    (Array.from(t.card('rb-r').querySelectorAll('button')) as HTMLButtonElement[]).find((b) => b.textContent!.trim() === 'Print')!.click();
    expect(sheet()!.querySelector('h1')!.textContent).toBe('Relief distribution');
    expect(lines()).toContain('Disaster: Typhoon Carina (ended)');
    button(t.main(), 'Print all')!.click();
    expect(sheet()!.querySelector('h1')!.textContent).toBe('Sakuna report');
    expect(lines()).toContain('Disaster: Typhoon Carina (ended)');
    pick().value = '';
    pick().dispatchEvent(new Event('change'));
    await t.settle(() => button(t.main(), 'Print all')?.disabled === false && !asked.at(-1)!.includes('event_id'));
    button(t.main(), 'Print all')!.click();
    expect(lines()).toContain('Every disaster');
  });

  it('without relief access the card keeps its place and says why, never 0', async () => {
    const t = await open(() => envelope(403, 'RELIEF_OFFICE_UNASSIGNED'));
    await t.settle(() => words(t.card('rb-r')).includes('no relief office is assigned to you'));
    const relief = t.card('rb-r');
    expect(Array.from(relief.querySelectorAll('.nums b')).map(words)).toEqual(['–', '–', '–']);
    expect(relief.querySelectorAll('.bars li')).toHaveLength(2);
    expect(words(relief.querySelector('.news'))).toContain('Not shown');
    expect(button(relief, 'Print')).toBeUndefined();
  });

  describe('D2 (25 Dec 2026): stock and releases are counted from the person’s own warehouses', () => {
    const OWN = 'Only the warehouses assigned to you are counted.';
    /** Finding 11: a sheet is read by others, so it never says "you" or "your". */
    const PRINTED = 'Only the warehouses assigned to the person who printed this page are counted.';
    /** What the server answers while another office's warehouses are giving: 200, and zeros. */
    const nothing = {
      ...REPORT,
      totals: { releases: 0, families: 0, releases_without_family: 0, barangays: 0 },
      by_barangay: [],
      by_item: [],
      newest: [],
      left_out: { no_barangay_recorded: 0, outside_your_barangays: 0 },
    };
    const stock = {
      status: 'available',
      reasons: [],
      complete: true,
      checked_at: '2026-12-25T02:00:00.000Z',
      data: { authority: 'test_only', lots: 0, low_stock_lots: 0, unknown_lots: 0, items_low: [] },
    };
    const openAs = async (superAdmin: boolean) => {
      const items = { 'Reports & executive': ['View'], 'Relief & logistics': ['View'] };
      const tabs = { sakuna: { subs: ['reports-and-executive', 'relief-and-logistics'], items } };
      const me: StaffMe = superAdmin ? STAFF_ME.sa : { ...STAFF_ME.sa, person: { ...STAFF_ME.sa.person, superAdmin, tabs } };
      api.on((c) => {
        if (c.path === '/staff/me') return { status: 200, body: me };
        return c.path === '/staff/sakuna-analytics/summary' ? { status: 200, body: { stock } } : undefined;
      }, true);
      const t = await open(() => ({ status: 200, body: nothing }));
      await t.settle(() => words(t.card('rb-r')).includes('No hand-out yet') && button(t.main(), 'Print all')?.disabled === false);
      return t;
    };
    const parts = () => Array.from(sheet()!.querySelectorAll('.ps-section')).map((p) => p.textContent!);

    it('staff read whose they are, on the cards, in Details and on both sheets', async () => {
      const t = await openAs(false);
      expect(words(t.card('rb-r'))).toContain('No hand-out yet from your warehouses');
      expect(words(t.card('rb-r'))).toContain(OWN);
      expect(words(t.card('rb-s'))).toContain('No stock yet in your warehouses');
      button(t.main(), 'Details')!.click();
      await t.settle(() => !!t.main().querySelector('app-report-pop'));
      expect(words(t.main().querySelector('app-report-pop'))).toContain(OWN);
      (t.main().querySelector('app-report-pop [aria-label="Close"]') as HTMLButtonElement).click();
      await t.settle(() => !t.main().querySelector('app-report-pop'));
      button(t.main(), 'Print all')!.click();
      const [low, given] = parts().slice(4);
      expect(low).toContain(PRINTED);
      expect(low).toContain('No stock yet in those warehouses.');
      expect(given).toContain(PRINTED);
      expect(given).toContain('No relief was handed out from those warehouses in this period.');
      expect(sheet()!.textContent).not.toMatch(/\byour?\b/i);
      button(t.card('rb-r'), 'Print')!.click();
      expect(sheet()!.querySelector('h1')!.textContent).toBe('Relief distribution');
      expect(sheet()!.textContent).toContain(PRINTED);
      expect(sheet()!.textContent).toContain('No relief was handed out from those warehouses in this period.');
      expect(sheet()!.textContent).not.toMatch(/\byour?\b/i);
    });

    it('the Super Admin, sent every warehouse, still reads that there is none', async () => {
      const t = await openAs(true);
      expect(words(t.main())).not.toContain('your warehouses');
      expect(words(t.main())).not.toContain(OWN);
      expect(words(t.card('rb-s'))).toContain('No stock yet');
      button(t.main(), 'Print all')!.click();
      expect(parts()[5]).toContain('No relief was handed out in this period.');
      expect(sheet()!.textContent).not.toContain(PRINTED);
    });
  });

  it('Test matrix A5 (23 Dec 2026): figures the server refuses read "Not in your access", with no Try again', async () => {
    const refused = ['/staff/sakuna-analytics/incidents', '/staff/sakuna-analytics/evacuation-centres', '/staff/sakuna-analytics/summary'];
    api.on((c) => (refused.includes(c.path) ? envelope(403, 'NO_ACCESS') : undefined), true);
    const t = await open();
    await t.settle(() => words(t.main()).includes('Not in your access'));
    expect(words(t.main())).not.toContain('You do not have access to this');
    expect(button(t.main(), 'Try again')).toBeUndefined();
  });

  it('FI-56: keeps the disaster, barangay and period in the address and in the card links', async () => {
    const t = await open(undefined, '/sakuna/reports-and-executive?event=ev-ben&barangay=Tawad&period=month');
    const month = periodRange('month', manilaDay())!;
    await t.settle(() => asked.some((q) => q.includes('barangay_ids=b-tawad')));
    expect(asked.at(-1)).toContain('from=' + month.from + '&to=' + month.to);
    expect(asked.at(-1)).toContain('event_id=ev-ben');
    expect((t.main().querySelector('select[aria-label="Period"]') as HTMLSelectElement).value).toBe('month');
    expect((t.main().querySelector('select[aria-label="Barangay"]') as HTMLSelectElement).value).toBe('b-tawad');
    const href = (name: string) =>
      Array.from(t.main().querySelectorAll('h2 a'))
        .find((a) => a.textContent!.trim() === name)
        ?.getAttribute('href');
    await t.settle(() => !!href('Incidents')?.includes('barangay=Tawad'));
    expect(href('Incidents')).toBe('/sakuna/incident-reports?from=' + month.from + '&to=' + month.to + '&event=ev-ben&barangay=Tawad');
    expect(href('Damage reports')).toBe('/sakuna/damage-and-needs?event=ev-ben');
    // A new choice goes back into the address.
    const period = t.main().querySelector('select[aria-label="Period"]') as HTMLSelectElement;
    period.value = 'quarter';
    period.dispatchEvent(new Event('change'));
    await t.settle(() => t.at().includes('period=quarter'));
    expect(t.at()).toContain('event=ev-ben');
    expect(t.at()).toContain('barangay=Tawad');
  });

  it('FI-56: the last calendar month and this quarter count Manila days', () => {
    expect(periodRange('month', '2026-12-24')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(periodRange('month', '2027-01-05')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(periodRange('month', '2028-03-01')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(periodRange('quarter', '2026-12-24')).toEqual({ from: '2026-10-01', to: '2026-12-24' });
    expect(periodRange('quarter', '2027-02-10')).toEqual({ from: '2027-01-01', to: '2027-02-10' });
    expect(periodRange('7', '2026-12-24')).toEqual({ from: '2026-12-18', to: '2026-12-24' });
    expect(periodRange('custom', '2026-12-24')).toBeNull();
  });

  it('J36 (edge check, 25 Dec 2026): To stops at today, a later day is refused in words, and a page left open moves on', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-25T15:50:00Z')); // 25 Dec, 11:50 PM in Milagros
      const t = await open(undefined, '/sakuna/reports-and-executive?period=custom&from=2026-12-01&to=2026-12-20');
      await t.settle(() => asked.length > 0);
      const day = (label: string) =>
        Array.from(t.main().querySelectorAll('label.vfield.day'))
          .find((l) => l.querySelector('span')!.textContent === label)!
          .querySelector('input')!;
      expect(day('To').max).toBe('2026-12-25');
      expect(day('From').max).toBe('2026-12-20');
      const before = asked.length;
      day('To').value = '2027-01-31';
      day('To').dispatchEvent(new Event('change'));
      await t.settle(() => words(t.main()).includes('The last day can’t be after today.'));
      expect(asked.length).toBe(before);
      // The last 7 days, then midnight: the period ends on the new day by itself.
      const period = t.main().querySelector<HTMLSelectElement>('select[aria-label="Period"]')!;
      period.value = '7';
      period.dispatchEvent(new Event('change'));
      await t.settle(() => asked.at(-1)!.includes('from=2026-12-19&to=2026-12-25'));
      vi.setSystemTime(new Date('2026-12-25T16:01:00Z'));
      TestBed.inject(Clock).tick();
      await t.settle(() => asked.at(-1)!.includes('from=2026-12-20&to=2026-12-26'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('on a computer two days fast, the last 7 days and the latest day in To are the server’s (practice run, 26 Dec 2026)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-28T02:00:00Z'));
      const t = await open(undefined, '/sakuna/reports-and-executive?period=custom&from=2026-12-01&to=2026-12-20');
      await t.settle(() => asked.length > 0);
      // An answer says the time: there it is 26 Dec.
      TestBed.inject(ServerClock).learn({ server_time: '2026-12-26T02:00:00Z' }, Date.now());
      const to = () =>
        Array.from(t.main().querySelectorAll('label.vfield.day'))
          .find((l) => l.querySelector('span')!.textContent === 'To')!
          .querySelector('input')!;
      await t.settle(() => to().max === '2026-12-26');
      const period = t.main().querySelector<HTMLSelectElement>('select[aria-label="Period"]')!;
      period.value = '7';
      period.dispatchEvent(new Event('change'));
      await t.settle(() => asked.at(-1)!.includes('from=2026-12-20&to=2026-12-26'));
    } finally {
      vi.useRealTimers();
    }
  });

  describe('P3-7 (26 Dec 2026): Refresh', () => {
    /** Only relief is in this person's access here, so its figures are the ones on the screen. */
    async function setup(query = '') {
      const others = ['incidents', 'evacuation-centres', 'summary'].map((x) => '/staff/sakuna-analytics/' + x);
      const server = { releases: 4, down: false, after: undefined as Promise<void> | undefined };
      api.on((c) => (others.includes(c.path) ? envelope(403, 'NO_ACCESS') : undefined), true);
      const t = await open(
        () =>
          server.down
            ? { ...envelope(500, 'INTERNAL'), after: server.after }
            : { status: 200, body: { ...REPORT, totals: { ...REPORT.totals, releases: server.releases } } },
        '/sakuna/reports-and-executive' + query,
      );
      const first = () => words(t.card('rb-r').querySelector('.nums p'));
      const again = () => t.main().querySelector<HTMLButtonElement>('[aria-label="Refresh the figures"]');
      await t.settle(() => first() === '4 hand-outs' && again()?.disabled === false);
      /** The next answers wait for this, then fail. */
      const hold = () => {
        let answer!: () => void;
        server.after = new Promise<void>((done) => (answer = done));
        server.down = true;
        return answer;
      };
      return { ...t, server, first, again, hold };
    }

    it('brings new figures in; when it fails the last ones stay, and the reason says from when they are', async () => {
      const t = await setup();
      expect(words(t.main())).toMatch(/As of \d{1,2}:\d\d [AP]M/);
      t.server.releases = 9;
      t.again()!.click();
      await t.settle(() => t.first() === '9 hand-outs');
      t.server.down = true;
      t.again()!.click();
      await t.settle(() => !!button(t.main(), 'Try again'));
      expect(t.first()).toBe('9 hand-outs');
      expect(words(t.main().querySelector('.say.bad'))).toMatch(/What you see is from .+ [AP]M\. Try again$/);
      expect(words(t.main())).not.toMatch(/Loading…|Printing waits/);
      t.server.down = false;
      t.server.releases = 10;
      button(t.main(), 'Try again')!.click();
      await t.settle(() => t.first() === '10 hand-outs');
      expect(button(t.main(), 'Try again')).toBeUndefined();
    });

    it('another barangay takes the figures of the old one away at once, also when its own can’t be read', async () => {
      const t = await setup(),
        answer = t.hold();
      const pick = () => t.main().querySelector('select[aria-label="Barangay"]') as HTMLSelectElement;
      await t.settle(() => pick()?.options.length === 3);
      pick().value = 'b-tawad';
      pick().dispatchEvent(new Event('change'));
      await t.settle(() => asked.at(-1)!.includes('b-tawad'));
      expect(t.first()).not.toContain('4');
      answer();
      await t.settle(() => !!button(t.main(), 'Try again'));
      expect(t.first()).not.toContain('4');
      expect(words(t.main())).not.toMatch(/What you see is from|As of/);
    });

    it('"Last 7 days" past midnight is the same choice: its figures stay until the new ones are there', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date('2026-12-25T15:50:00Z')); // 25 Dec, 11:50 PM in Milagros
        const t = await setup('?period=7'),
          answer = t.hold();
        vi.setSystemTime(new Date('2026-12-25T16:01:00Z'));
        TestBed.inject(Clock).tick();
        await t.settle(() => asked.at(-1)!.includes('to=2026-12-26'));
        expect(t.first()).toBe('4 hand-outs');
        answer();
        await t.settle(() => !!button(t.main(), 'Try again'));
        expect(t.first()).toBe('4 hand-outs');
        expect(words(t.main())).toContain('What you see is from 25 Dec, 11:50 PM.');
        expect(words(t.main())).toContain('As of 25 Dec, 11:50 PM');
        // The foot of the sheet gives the time of printing only, so the sheet says from when its figures are.
        button(t.main(), 'Print')!.click();
        const lines = Array.from(sheet()!.querySelectorAll('.ps-head .ps-line')).map((p) => p.textContent);
        expect(lines).toContain('These figures are as of 25 Dec, 11:50 PM.');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('FI-56: "Print all" prints every card, with the period and barangay', async () => {
    const t = await open();
    await t.settle(() => words(t.card('rb-r')).includes('Bacolod Sample food pack') && button(t.main(), 'Print all')?.disabled === false);
    button(t.main(), 'Print all')!.click();
    expect(print).toHaveBeenCalledTimes(1);
    expect(sheet()!.querySelector('h1')!.textContent).toBe('Sakuna report');
    expect(Array.from(sheet()!.querySelectorAll('.ps-section h2')).map((h) => h.textContent)).toEqual([
      'Incidents',
      'People in centers',
      'Damage reports',
      'Barangay preparedness',
      'Low relief stock',
      'Relief given',
    ]);
    const lines = Array.from(sheet()!.querySelectorAll('.ps-head .ps-line')).map((p) => p.textContent);
    expect(lines).toContain('Every barangay');
    // 25 Dec 2026: last month's sheet holds today's people in centers and stock, so it says which figures are of when.
    expect(lines.at(-1)).toMatch(
      /^Active incidents, people in centers, preparedness and stock are as of \d+ \w+(?: \d{4})?, \d+:\d\d [AP]M\. The rest is for the dates above\.$/,
    );
    const relief = sheet()!.querySelectorAll('.ps-section')[5];
    expect(
      Array.from(relief.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent)),
    ).toEqual([
      ['Tawad', '3', '2'],
      ['Bacolod', '1', '1'],
    ]);
  });

  describe('E1 and EC-1 (25 Dec 2026): People in centers with a center whose approval ended', () => {
    const source = (data: object) => ({ status: 'available', reasons: [], complete: true, checked_at: '', data });
    /** Tawad Covered Court's approval ended: the approved count holds the gym alone, and only the check-ins hold the court's 120. */
    const openWith = async (roster: object | undefined) => {
      const managed = source({
        basis: 'lgu_wide',
        assigned_centres: 2,
        evaluated_centres: 2,
        reported_open_centres: 2,
        current_approved_centres: 1,
        unknown_centres: 1,
        present_people: 40,
        present_families: 9,
        reserved_people: 0,
        approved_capacity_people: 60,
        capacity_residual_people: 20,
        by_centre: [{ centre_id: 'gym', name: 'Sample Gym', present: 40, reserved: 0, capacity: 60, residual: 20 }],
        excluded: [{ centre_id: 'court', label: 'Tawad Covered Court', reasons: ['SOURCE_ENDED'] }],
      });
      api.on((c) =>
        c.path === '/staff/sakuna-analytics/evacuation-centres' ? { status: 200, body: { contract: 'c', managed, roster } } : undefined,
      );
      const t = await open();
      await t.settle(() => words(t.card('rb-c')).includes('Tawad Covered Court') && button(t.main(), 'Print all')?.disabled === false);
      button(t.main(), 'Print all')!.click();
      const part = sheet()!.querySelectorAll('.ps-section')[1];
      return {
        card: t.card('rb-c'),
        bars: Array.from(t.card('rb-c').querySelectorAll('.bars li')).map((li) => [words(li), li.classList.contains('off')]),
        lines: Array.from(part.querySelectorAll('.ps-line')).map((l) => l.textContent),
        rows: Array.from(part.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent)),
      };
    };

    it('everyone is counted; the ring keeps the approved places, so it never reads "160 of 60"', async () => {
      const said = 'Includes 120 people in Tawad Covered Court, which can’t take new families now. Its places are not counted.';
      const { card, bars, lines, rows } = await openWith(
        source({
          scope: 'your_evacuation_offices_and_barangays',
          present_people: 160,
          by_centre: [
            { centre_id: 'court', name: 'Tawad Covered Court', present_people: 120, present_families: 28 },
            { centre_id: 'gym', name: 'Sample Gym', present_people: 40, present_families: 9 },
          ],
        }),
      );
      expect(words(card.querySelector('.pn'))).toBe('160 people inside');
      expect(words(card.querySelector('.ring'))).toBe('40 of 60');
      expect(words(card.querySelector('.trio'))).toBe('Places left 20 Families 37 Open centers 2');
      expect(words(card.querySelector('.sm'))).toBe(said);
      expect(bars).toEqual([
        ['Tawad Covered Court 120', false],
        ['Sample Gym 40 of 60', false],
        ['No other center –', true],
      ]);
      expect(lines).toEqual(['160 people inside · 40 of 60 places filled · 20 places left · 37 families · 2 open centers', said]);
      expect(rows).toEqual([
        ['Tawad Covered Court', '120', 'Can’t take new families now'],
        ['Sample Gym', '40', '60'],
      ]);
    });

    it('without the check-ins it is named as not counted, on the card and on paper', async () => {
      const said = 'Tawad Covered Court can’t take new families now and is not counted here, so more people may be inside.';
      const { card, bars, lines, rows } = await openWith(undefined);
      expect(words(card.querySelector('.pn'))).toBe('40 or more people inside');
      expect(words(card.querySelector('.ring'))).toBe('40 of 60');
      expect(words(card.querySelector('.sm'))).toBe(said);
      expect(bars).toEqual([
        ['Sample Gym 40 of 60', false],
        ['Tawad Covered Court Not counted', true],
        ['No other center to show –', true],
      ]);
      expect(lines).toEqual(['40 or more people inside · 40 of 60 places filled · 20 places left · 9 families · 2 open centers', said]);
      expect(rows).toEqual([
        ['Sample Gym', '40', '60'],
        ['Tawad Covered Court', 'Not counted', 'Can’t take new families now'],
      ]);
    });
  });

  it('leads every older address to its place in the two tabs', async () => {
    const t = await open(undefined, '/sakuna/reports-and-executive/relief');
    const base = '/sakuna/reports-and-executive';
    expect(t.at()).toBe(base);
    for (const [old, now] of [
      ['/executive', '/library?make=executive'],
      ['/situation?event=e1&from=2026-12-10', '/library?make=situation&event=e1&from=2026-12-10'],
      ['/vulnerability', '/library?make=vulnerability'],
      ['/evacuation', '/library?make=evacuation'],
      ['/damage?snapshot=r1', '/library?snapshot=r1'],
      ['/afteraction', '/library?open=afteraction'],
      ['/afteraction?snapshot=r2', '/library?snapshot=r2'],
    ]) {
      await t.harness.navigateByUrl(base + old);
      expect(t.at()).toBe(base + now);
    }
  });
});
