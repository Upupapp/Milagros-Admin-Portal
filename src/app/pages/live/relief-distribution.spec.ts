import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../app.routes';
import { AccessService } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { Call, envelope, fakeBackend } from '../../../testing/fake-api';
import { until } from '../../../testing/until';

/** Relief distribution report (owner, 1 Dec 2026). Every row is synthetic. */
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

describe('Relief distribution report (API mode)', () => {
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

  async function open(reply: (c: Call) => { status: number; body?: unknown } = () => ({ status: 200, body: REPORT }), who = 'sa') {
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
    await TestBed.inject(AccessService).signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/sakuna/reports-and-executive/relief');
    const main = () => harness.routeNativeElement!.ownerDocument.body.querySelector('main')!;
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const block = (h: string) =>
      words(Array.from(main().querySelectorAll('app-overview-block')).find((b) => b.querySelector('h2')?.textContent === h));
    return { harness, main, settle, block };
  }

  it('shows totals, releases by barangay and by item, the newest releases and what is left out', async () => {
    const t = await open();
    await t.settle(() => words(t.main()).includes('Sample warehouse'));
    expect(t.main().querySelector('h1')?.textContent).toContain('Relief distribution');
    expect(words(t.main().querySelector('section.cards'))).toMatch(
      /Releases 4 .*Families reached 3 .*Barangays reached 2 .*Items released 1/,
    );
    expect(t.block('Releases by barangay')).toContain('Tawad 3 2 Sample food pack 3.625 pack');
    expect(t.block('Releases by barangay')).toContain('Test stock');
    expect(t.block('Releases by item')).toContain('Sample food pack 4.625 pack 4 3 2');
    expect(t.block('Newest releases')).toContain('Bacolod Sample food pack 1.000 pack Sample warehouse');
    expect(words(t.main())).toContain('Not in these figures: 1 release has no barangay recorded.');
    // Owner, 9 Dec 2026: the banner is one short line; the test-data note sits under the figures instead.
    expect(words(t.main().querySelector('.banner p'))).toBe('Relief released to each barangay.');
    expect(words(t.main())).toContain('Relief stock is test data until the LGU confirms the stock records.');
    // The last 90 days, every barangay in the person's access.
    expect(asked[0]).toMatch(/^\?from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d$/);
    // The Super Admin holds Export reports: Excel and PDF are offered, beside Print.
    expect(button(t.main(), 'Excel')).toBeTruthy();
    expect(button(t.main(), 'PDF')).toBeTruthy();
  });

  it('ticking barangays asks for those barangays only', async () => {
    const t = await open();
    await t.settle(() => t.main().querySelectorAll('.checks input[type=checkbox]').length === 2 && asked.length > 0);
    const boxes = Array.from(t.main().querySelectorAll('.checks input[type=checkbox]')) as HTMLInputElement[];
    boxes[1].click();
    boxes[0].click();
    await t.settle(() => asked.some((q) => q.includes('barangay_ids=b-bacolod%2Cb-tawad')));
    expect(asked.at(-1)).toContain('barangay_ids=b-bacolod%2Cb-tawad');
  });

  it('prints the figures on screen, by barangay and item', async () => {
    const t = await open();
    await t.settle(() => !!button(t.main(), 'Print') && !button(t.main(), 'Print')!.disabled);
    button(t.main(), 'Print')!.click();
    expect(print).toHaveBeenCalledTimes(1);
    expect(sheet()!.querySelector('h1')!.textContent).toBe('Relief distribution');
    expect(Array.from(sheet()!.querySelectorAll('thead th')).map((h) => h.textContent)).toEqual([
      'Barangay',
      'Item',
      'Quantity',
      'Releases',
      'Families',
    ]);
    expect(
      Array.from(sheet()!.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent)),
    ).toEqual([
      ['Tawad', 'Sample food pack', '3.625 pack', '3', ''],
      ['Tawad', 'All items', '', '3', '2'],
      ['Bacolod', 'Sample food pack', '1.000 pack', '1', ''],
      ['Bacolod', 'All items', '', '1', '1'],
    ]);
  });

  it('without Relief & logistics the blocks say why, never 0', async () => {
    const t = await open(() => envelope(403, 'RELIEF_OFFICE_UNASSIGNED'));
    await t.settle(() => t.block('Releases by barangay').includes('not shown'));
    expect(t.block('Releases by barangay')).toContain('Relief distribution figures are not shown: no relief office is assigned to you');
    expect(t.main().querySelector('section.cards')).toBeNull();
    expect(button(t.main(), 'Print')!.disabled).toBe(true);
  });
});
