import { describe, expect, it } from 'vitest';
import { BoardSeries, CardSeries, cardSeries, seriesOf, sparkPoints, weekAgoChange } from './board-series';

/** API-DASHBOARDS v0.9 §6: the board series are drawn only under their block's gate, and a null stays a gap. */
const card = (points: (number | null)[], kind: CardSeries['kind'] = 'per_day', ago: number | null = null): CardSeries => ({
  card: 'X',
  kind,
  unit: 'requests',
  basis: 'x',
  points: points.map((value, i) => ({ date: '2026-11-0' + (i + 1), value })),
  value_7d_ago: ago,
  value_30d_ago: null,
  null_reasons: [],
});
const src = <T>(data: T, status: 'available' | 'partial' | 'denied' | 'unavailable' = 'available') => ({
  status,
  reasons: [],
  complete: status === 'available',
  checked_at: '',
  data: status === 'denied' || status === 'unavailable' ? null : data,
});
const S = (cards: Record<string, ReturnType<typeof src<CardSeries>>>): BoardSeries => ({
  bucket: 'day',
  today: '2026-11-11',
  min_n: 5,
  cards: cards as BoardSeries['cards'],
});

describe('GF-30 board series', () => {
  it("reads a reply's series, and a card only when its block is readable", () => {
    const s = S({ open: src(card([1, 2])), cap: src(card([1]), 'unavailable') });
    expect(seriesOf({ series: s })).toBe(s);
    expect(seriesOf({})).toBeNull();
    expect(cardSeries(s, 'open')?.points.length).toBe(2);
    expect(cardSeries(s, 'cap')).toBeNull();
  });
  it('sums two stores day by day; a null in either is a gap, never a 0', () => {
    const s = S({ a: src(card([1, null, 3])), b: src(card([2, 5, null])) });
    expect(sparkPoints(s, 'a', 'b')).toEqual([3, null, null]);
    expect(sparkPoints(s, 'a')).toEqual([1, null, 3]);
    expect(sparkPoints(S({ a: src(card([null, null])) }), 'a')).toBeNull();
    expect(sparkPoints(s, 'missing')).toBeNull();
  });
  it('compares a point-in-time figure with itself 7 days ago, only for end-of-day series', () => {
    const s = S({ open: src(card([4, 6], 'end_of_day', 2)), released: src(card([1], 'per_day')) });
    expect(weekAgoChange(s, ['open'], 6)).toMatchObject({ text: 'Up 4 since 7 days ago', arrow: '▲', short: '4' });
    expect(weekAgoChange(s, ['released'], 1)).toBeNull();
    expect(weekAgoChange(S({ open: src(card([4], 'end_of_day', null)) }), ['open'], 4)).toBeNull();
  });
});
