import { ApiError } from './api-client';
import { RemoteList } from './remote-list';

type Row = { n: number };
const rows = Array.from({ length: 45 }, (_, n) => ({ n }));
/** A server page of 20 with numeric cursors, like the backend's opaque ones. */
const serve = (cursor: string | null) => {
  const at = Number(cursor ?? 0);
  return { items: rows.slice(at, at + 20), total: rows.length, next_cursor: at + 20 < rows.length ? String(at + 20) : null };
};

describe('a server list (RemoteList)', () => {
  it('pages forward and back with the server’s cursors, and keeps the total', async () => {
    const asked: (string | null)[] = [];
    const list = new RemoteList<Row>(async (c) => (asked.push(c), serve(c)));
    await list.reload();
    expect(list.items()[0].n).toBe(0);
    expect(list.total()).toBe(45);
    expect(list.hasNext()).toBe(true);
    await list.next();
    await list.next();
    expect(list.pageNo()).toBe(2);
    expect(list.items().map((r) => r.n)).toEqual([40, 41, 42, 43, 44]);
    expect(list.hasNext()).toBe(false);
    await list.next(); // nothing after the last page
    await list.prev();
    expect(list.items()[0].n).toBe(20);
    expect(asked).toEqual([null, '20', '40', '20']);
    await list.reload();
    expect(list.pageNo()).toBe(0);
  });

  it('drops a late reply to an older request, so fast typing never shows stale rows', async () => {
    const pending: ((v: ReturnType<typeof serve>) => void)[] = [];
    const list = new RemoteList<Row>(() => new Promise((r) => pending.push(r)));
    const first = list.reload();
    const second = list.reload();
    pending[1]({ items: [{ n: 2 }], total: 1, next_cursor: null });
    await second;
    pending[0]({ items: [{ n: 1 }], total: 1, next_cursor: null });
    await first;
    expect(list.items()).toEqual([{ n: 2 }]);
    expect(list.loading()).toBe(false);
  });

  it('keeps the error to show with Try again, and clears it on success', async () => {
    let fail = true;
    const list = new RemoteList<Row>(async (c) => {
      if (fail) throw new ApiError(503, 'UNAVAILABLE', 'Down');
      return serve(c);
    });
    await list.reload();
    expect(list.error()).not.toBe('');
    expect(list.items()).toEqual([]);
    expect(list.loading()).toBe(false);
    fail = false;
    await list.retry();
    expect(list.error()).toBe('');
    expect(list.items()).toHaveLength(20);
  });
});

import { fmtDate } from './dates';
import { ageFrom, fieldLabel, humanDates } from './residents-api';

describe('dates and labels on live pages', () => {
  it('writes every date as "8 Jun 1990", in Manila time for timestamps', () => {
    expect(fmtDate('1990-06-08')).toBe('8 Jun 1990');
    expect(fmtDate('2026-10-03T17:30:00.000Z')).toBe('4 Oct 2026'); // already the 4th in Manila
    expect(fmtDate(null)).toBe('');
    expect(humanDates('Verified since 2026-10-04')).toBe('Verified since 4 Oct 2026');
    expect(humanDates('Second sign-up, 2026-10-04')).toBe('Second sign-up, 4 Oct 2026');
    expect(fieldLabel('Birthday')).toBe('Date of birth');
    expect(ageFrom('2001-02-04', new Date('2026-10-04T00:00:00Z'))).toBe(25);
    expect(ageFrom('2001-10-05', new Date('2026-10-04T00:00:00Z'))).toBe(24);
    expect(ageFrom(null)).toBeNull();
  });
});

describe('a list page that does not answer (E2E 10 Dec 2026)', () => {
  it('stops loading after the time limit, aborts the request, says so, and Try again reads it again', async () => {
    const signals: AbortSignal[] = [];
    let answer = false;
    const list = new RemoteList<Row>(
      (c, signal) => (signals.push(signal), answer ? Promise.resolve(serve(c)) : new Promise<never>(() => {})),
      20,
      20,
    );
    await list.reload();
    expect(list.loading()).toBe(false);
    expect(list.items()).toEqual([]);
    expect(list.error()).toBe('The server is taking too long to answer. Try again.');
    expect(signals[0].aborted).toBe(true);
    answer = true;
    await list.retry();
    expect(list.error()).toBe('');
    expect(list.items()).toHaveLength(20);
    expect(signals[1].aborted).toBe(false);
  });

  it('a refused page clears loading and shows the error', async () => {
    const list = new RemoteList<Row>(() => Promise.reject(new ApiError(0, 'NETWORK', 'offline')));
    await list.reload();
    expect(list.loading()).toBe(false);
    expect(list.error()).toBe("The server can't be reached. Check your connection and try again.");
  });
});
