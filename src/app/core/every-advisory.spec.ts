import { AlertPage, AlertsApi, CanonicalAlert, everyAdvisory } from './alerts-api';

// 25 Dec 2026: the server lists advisories oldest first, so the first pages alone never held the newest one.
describe('everyAdvisory', () => {
  const row = (n: number) => ({ id: 'a' + n }) as CanonicalAlert;
  /** The server's own paging: oldest first, 25 to a page unless asked for more, 50 at most. */
  const server = (total: number) => {
    const list = vi.fn(async (q: { cursor?: string; limit?: number } = {}): Promise<AlertPage<CanonicalAlert>> => {
      const from = Number(q.cursor ?? 0),
        to = Math.min(total, from + Math.min(50, q.limit ?? 25));
      return { items: Array.from({ length: to - from }, (_, i) => row(from + i + 1)), next_cursor: to < total ? String(to) : null };
    });
    return { list, api: { list } as unknown as Pick<AlertsApi, 'list'> };
  };

  it('reads all of 126 and of 600, the newest included', async () => {
    for (const [total, reads] of [
      [126, 3],
      [600, 12],
    ]) {
      const { list, api } = server(total);
      const all = await everyAdvisory(api);
      expect(all).toHaveLength(total);
      expect(all.at(-1)!.id).toBe('a' + total);
      expect(list).toHaveBeenCalledTimes(reads);
    }
  });

  it('asks for the state, office and level given, on every page', async () => {
    const { list, api } = server(60);
    await everyAdvisory(api, { state: 'Published', office_id: 'o1' });
    expect(list.mock.calls.map((c) => c[0])).toEqual([
      { state: 'Published', office_id: 'o1', limit: 50, cursor: undefined },
      { state: 'Published', office_id: 'o1', limit: 50, cursor: '50' },
    ]);
  });

  it('goes on past a short or empty page, lists a repeated one once, and stops at a place already read', async () => {
    const pages: Record<string, AlertPage<CanonicalAlert>> = {
      '': { items: [], next_cursor: 'p2' },
      p2: { items: [row(1), row(2)], next_cursor: 'p3' },
      p3: { items: [row(2), row(3)], next_cursor: 'p2' },
    };
    const list = vi.fn(async (q: { cursor?: string } = {}) => pages[q.cursor ?? '']);
    const all = await everyAdvisory({ list } as unknown as Pick<AlertsApi, 'list'>);
    expect(all.map((a) => a.id)).toEqual(['a1', 'a2', 'a3']);
    expect(list).toHaveBeenCalledTimes(3);
  });
});
