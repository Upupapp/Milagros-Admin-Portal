import { AlertHistory, AlertPage, AlertsApi, CanonicalAlert, everyAdvisory, writtenBy, wroteHow } from './alerts-api';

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

// WA3 (25 Dec 2026): who may not approve an advisory is whoever wrote it, by the server's own rule.
describe('who wrote an advisory', () => {
  const did = (action: string, acting_person_id: string, content_revision: number) =>
    ({ action, acting_person_id, snapshot: { content_revision } }) as AlertHistory;

  it('made it, gave it its current words, or neither', () => {
    expect(wroteHow([did('create', 'me', 1), did('edit', 'other', 2)], 'me', 2)).toBe('made');
    expect(wroteHow([did('adopt', 'me', 1)], 'me', 1)).toBe('made');
    expect(wroteHow([did('create', 'other', 1), did('edit', 'me', 2), did('review', 'other', 2)], 'me', 2)).toBe('changed');
    // Someone else changed it since, or this person only reviewed it.
    expect(wroteHow([did('create', 'other', 1), did('edit', 'me', 2), did('edit', 'other', 3)], 'me', 3)).toBe('');
    expect(wroteHow([did('create', 'other', 1), did('review', 'me', 1)], 'me', 1)).toBe('');
    expect(wroteHow([did('create', 'me', 1)], undefined, 1)).toBe('');
  });

  it('asks each advisory once, its history only when the server doesn’t say, and leaves out one that can’t be read', async () => {
    const rows = ['a1', 'a2', 'a3', 'a4'].map((id) => ({ id, content_revision: 1 }) as CanonicalAlert);
    const get = vi.fn(async (id: string) => {
      if (id === 'a4') throw new Error('dropped');
      return id === 'a1' ? { written_by_me: true } : id === 'a2' ? { written_by_me: false } : {};
    });
    const history = vi.fn(async (_id: string, cursor?: string) =>
      cursor
        ? { items: [did('edit', 'me', 1)], next_cursor: null, withheld_scopes: false }
        : { items: [did('create', 'other', 1)], next_cursor: 'later', withheld_scopes: false },
    );
    const api = { get, history } as unknown as Pick<AlertsApi, 'get' | 'history'>;
    expect([...(await writtenBy(api, rows, 'me'))].sort()).toEqual(['a1', 'a3']);
    expect(get).toHaveBeenCalledTimes(4);
    expect(history.mock.calls.map((c) => c[0])).toEqual(['a3', 'a3']);
    const many = Array.from({ length: 60 }, (_, i) => ({ id: 'a' + i, content_revision: 1 }) as CanonicalAlert);
    get.mockClear();
    await writtenBy(api, many, 'me');
    expect(get).toHaveBeenCalledTimes(40);
  });
});
