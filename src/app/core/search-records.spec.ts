import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from './access';
import { ApiClient, ApiError } from './api-client';
import { PageData } from './page-data';
import { PageStore } from './page-store';
import { RECORDS_PAUSE, SearchService, recordHit } from './search-service';

/** The search at the top finds real records in an API build (E2E 25 Dec 2026, dash-07). Synthetic data. */
const hit = (over: Record<string, unknown>) => ({
  type: 'record',
  title: 'Sample Resident 07',
  subtitle: 'Resident',
  icon: 'users',
  link: '/residents/resident-registry',
  open: 'MM-RES-2026-0007',
  ...over,
});
const sa: Person = { id: 'sa', name: 'Super Admin', role: 'Super Admin', superAdmin: true, scope: 'lgu', tabs: {} };
function setup(get: ReturnType<typeof vi.fn>) {
  vi.useFakeTimers();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: AccessService,
        useValue: {
          mode: 'api',
          current: signal(sa),
          signedIn: signal(sa),
          tabs: () => [],
          all: () => [],
          viewingAs: () => false,
          freshStaff: () => undefined,
        },
      },
      { provide: ApiClient, useValue: { get } },
      { provide: PageData, useValue: { rows: () => [] } },
      { provide: PageStore, useValue: { extras: () => ({}), cards: () => [] } },
    ],
  });
  return TestBed.inject(SearchService);
}

describe('records in the search', () => {
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('opens each record on its own page, and a payment on Transactions already searched', () => {
    expect(recordHit(hit({})).link).toEqual(['/residents/resident', 'MM-RES-2026-0007']);
    expect(recordHit(hit({ link: '/dokyu/request-queue', open: 'DOK-2026-0001' })).link).toEqual(['/requests', 'dokyu', 'DOK-2026-0001']);
    expect(recordHit(hit({ link: '/balita/balita-posts', open: 'p1' }))).toMatchObject({
      link: ['/balita/balita-posts', 'p1'],
      subtitle: 'Resident',
    });
    expect(recordHit(hit({ link: '/payments/transactions', open: 'PAY-2026-0001' }))).toMatchObject({
      link: ['/payments/transactions'],
      params: { q: 'PAY-2026-0001' },
    });
  });

  it('asks again for the same words after half a minute, so somebody added since is found (26 Dec 2026)', async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce({ items: [] })
      .mockResolvedValue({ items: [hit({ title: 'Sample Villareal' })] });
    const s = setup(get);
    s.askRecords('villareal');
    await vi.advanceTimersByTimeAsync(RECORDS_PAUSE);
    expect(s.search('villareal')).toEqual([]);
    // In the box at the top, a moment later: the answer that is there will do.
    s.askRecords('villareal', 'box');
    await vi.advanceTimersByTimeAsync(RECORDS_PAUSE);
    expect(get).toHaveBeenCalledTimes(1);
    // Later: asked once more, and the newer answer is the one that shows.
    await vi.advanceTimersByTimeAsync(31_000);
    s.askRecords('villareal', 'box');
    await vi.advanceTimersByTimeAsync(RECORDS_PAUSE);
    expect(get).toHaveBeenCalledTimes(2);
    expect(s.search('villareal').map((h) => h.title)).toEqual(['Sample Villareal']);
  });

  it('asks the server once typing pauses, for the last words only', async () => {
    const get = vi.fn().mockResolvedValue({ items: [hit({}), hit({ type: 'page', title: 'A page' })] });
    const s = setup(get);
    s.askRecords('s');
    s.askRecords('sampl');
    s.askRecords('sample');
    expect(s.asking()).toBe(true);
    await vi.advanceTimersByTimeAsync(RECORDS_PAUSE);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('/staff/search', { query: { q: 'sample', limit: 50 } });
    expect(s.asking()).toBe(false);
    expect(s.search('sample').map((h) => h.title)).toEqual(['Sample Resident 07']);
    expect(s.search('other words')).toEqual([]);
  });

  it('keeps the results of the Search page while a new word is typed in the box at the top (O9, 26 Dec 2026)', async () => {
    const get = vi.fn((_p: string, o: { query: { q: string } }) => Promise.resolve({ items: [hit({ title: 'Found for ' + o.query.q })] }));
    const s = setup(get);
    s.askRecords('sample');
    await vi.advanceTimersByTimeAsync(RECORDS_PAUSE);
    s.askRecords('another', 'box');
    expect(s.asking()).toBe(false);
    await vi.advanceTimersByTimeAsync(RECORDS_PAUSE);
    expect(s.search('sample').map((h) => h.title)).toEqual(['Found for sample']);
    expect(s.suggest('another').map((h) => h.title)).toEqual(['Found for another']);
    // Enter opens the page for the new word: what the box found is used, and typing on does not take it away.
    s.askRecords('another');
    s.askRecords('third', 'box');
    await vi.advanceTimersByTimeAsync(RECORDS_PAUSE);
    expect(s.search('another').map((h) => h.title)).toEqual(['Found for another']);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('asks once when Enter is pressed before the box has asked', async () => {
    const get = vi.fn().mockResolvedValue({ items: [hit({})] });
    const s = setup(get);
    s.askRecords('sample', 'box');
    s.askRecords('sample');
    await vi.advanceTimersByTimeAsync(RECORDS_PAUSE);
    expect(get).toHaveBeenCalledTimes(1);
    expect(s.search('sample')).toHaveLength(1);
  });

  it('says when the records could not be searched, and keeps the pages', async () => {
    const s = setup(vi.fn().mockRejectedValue(new ApiError(0, 'NETWORK', 'lost')));
    s.askRecords('request');
    await vi.advanceTimersByTimeAsync(RECORDS_PAUSE);
    expect(s.recordsFailed()).toBe(true);
    expect(s.search('request').length).toBeGreaterThan(0);
  });
});
