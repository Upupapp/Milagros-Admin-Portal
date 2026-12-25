import { CHECK_AGAIN_MAX, checkAgainState, checkAgainWords, checkedUntilItCloses, readCheckAgain } from './relief-check-again';

/** N3 (25 Dec 2026): items and warehouses whose "Check again by" is near or has passed. Synthetic records only. */
const NOW = Date.parse('2026-12-25T01:00:00Z'),
  day = (n: number) => new Date(NOW + n * 86_400_000).toISOString();
type Api = Parameters<typeof readCheckAgain>[0];

function setup(warehouses: object[], items: object[], days: Record<string, number>) {
  let open = 0,
    most = 0;
  const record = async (id: string) => {
    most = Math.max(most, ++open);
    await Promise.resolve();
    open--;
    if (!(id in days)) throw new Error('No answer');
    return { id, name: 'Sample ' + id, provenance: { expires_at: day(days[id]!) } };
  };
  const api = {
    context: vi.fn(async () => ({ inventory: { warehouses, items } })),
    item: vi.fn(record),
    warehouse: vi.fn(async (id: string) => ({ ...(await record(id)), barangay_id: 'b-' + id })),
  };
  return { api, most: () => most, read: () => readCheckAgain(api as unknown as Api, NOW) };
}

describe('items and warehouses to check again', () => {
  it('says what stops, before the day and after it', () => {
    expect([day(-1), day(0), day(60), day(61), ''].map((d) => checkAgainState(d, NOW))).toEqual(['past', 'past', 'soon', '', '']);
    expect(checkAgainWords({ kind: 'item', expires_at: day(-1) }, NOW)).toBe(
      'Past its “Check again by” day, so it can’t be approved or handed out',
    );
    expect(checkAgainWords({ kind: 'warehouse', expires_at: day(10) }, NOW)).toBe(
      'Check it again by 4 Jan 2027; after that, nothing can be handed out from it',
    );
  });

  it('an operation is checked again when it closes: a later closing date takes the day along, an earlier one leaves it', () => {
    const p = { source: 'Sample', checked_at: day(-3), expires_at: day(5) };
    expect(checkedUntilItCloses(p, day(30))).toEqual({ ...p, expires_at: day(30) });
    expect(checkedUntilItCloses(p, day(5))).toBe(p);
    expect(checkedUntilItCloses(p, day(2))).toBe(p);
  });

  it('reads only what is in use, a few at a time, and says what it could not read', async () => {
    const x = setup(
      [{ id: 'w1', active: true }, { id: 'w2', active: false }, { id: 'w3' }],
      [
        { id: 'i1', active: true },
        { id: 'i2', active: false },
        { id: 'i3', active: true },
        { id: 'i4', active: true },
        { id: 'i5', active: true },
      ],
      { w1: 59, w2: -5, i1: -3, i2: -5, i3: 200, i4: 12, i5: 300 },
    );
    const got = await x.read();
    expect(got.due.map((d) => d.id).sort()).toEqual(['i1', 'i4', 'w1']);
    expect(got.due.find((d) => d.id === 'w1')).toMatchObject({ kind: 'warehouse', name: 'Sample w1', barangay_id: 'b-w1' });
    expect(got.due.find((d) => d.id === 'i1')).toMatchObject({ kind: 'item', barangay_id: null });
    // w3, of which an older record has no "in use" mark, didn't answer.
    expect([got.unread, got.over]).toEqual([1, 0]);
    expect(x.most()).toBeLessThanOrEqual(4);
  });

  it('counts what is left over, and never reads as "nothing due" when the lists did not come', async () => {
    const many = Array.from({ length: CHECK_AGAIN_MAX + 5 }, (_, i) => ({ id: 'i' + i, active: true })),
      x = setup([{ id: 'w1' }], many, Object.fromEntries([['w1', 1], ...many.map((m) => [m.id, 200])]));
    expect(await x.read()).toMatchObject({ due: [{ id: 'w1' }], unread: 0, over: 6 });
    const none = { ...x.api, context: vi.fn(async () => ({ inventory: null })) };
    await expect(readCheckAgain(none as unknown as Api, NOW)).rejects.toMatchObject({ code: 'RELIEF_EXECUTION_NOT_AVAILABLE' });
  });
});
