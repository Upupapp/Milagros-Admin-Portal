import { Change, CompareWords, ChangeKind, Kpi, Source, changeInWords } from './overview';

/**
 * API-DASHBOARDS v0.9 §6 (GF-20 to GF-26): the `series` object on every overview reply, for the boards' sparklines and
 * chart series. A card's series carries its block's status; denied or unavailable has no data and draws no line. A null
 * point is a gap (its reason in `null_reasons`), never a 0.
 */
export interface SeriesPoint {
  date: string;
  value: number | null;
  n?: number;
  part?: number;
}
export interface CardSeries {
  card: string;
  kind: 'end_of_day' | 'per_day' | 'median_per_day' | 'share_per_day';
  unit: string;
  basis: string;
  points: SeriesPoint[];
  value_7d_ago: number | null;
  value_30d_ago: number | null;
  null_reasons: string[];
}
export interface WeekdayWeeks {
  basis: string;
  from: string;
  to: string;
  not_filtered_by_dates: true;
  weekdays: string[];
  weeks: { start: string; days: { date: string; weekday: number; count: number | null }[] }[];
}
export interface BudgetMonths {
  basis: string;
  range_to: string;
  programmes: {
    service_key: string;
    item: string;
    period: { from: string; to: string };
    cash_released_scope: string;
    months: { month: string; cash_released_centavos: number | null }[];
  }[];
}
export interface MethodDays {
  basis: string;
  bucket: 'day';
  methods: string[];
  points: ({ date: string } & Record<string, number | string>)[];
}
export interface BoardSeries {
  bucket: 'day';
  today: string;
  min_n: number;
  cards: Record<string, Source<CardSeries>>;
  filed_by_weekday_week?: Source<WeekdayWeeks>;
  budget_cash_by_month?: Source<BudgetMonths>;
  net_by_method_by_day?: Source<MethodDays>;
  recorded_since?: Record<string, string | null>;
}

/** The `series` of a reply, when it has one. */
export const seriesOf = (reply: unknown): BoardSeries | null => {
  const s = (reply as { series?: BoardSeries } | null)?.series;
  return s && typeof s === 'object' && s.cards && typeof s.cards === 'object' ? s : null;
};
/** A readable source's data (available or partial), else null. */
export const readableData = <T>(src: Source<T> | null | undefined): T | null =>
  src && (src.status === 'available' || src.status === 'partial') && src.data ? src.data : null;
/** One card's series when it may be drawn. */
export const cardSeries = (s: BoardSeries | null, key: string): CardSeries | null => readableData(s?.cards?.[key]);

/**
 * The points of a card's sparkline: one series, or the day-by-day sum of several (command and older app) where every
 * one of them is readable; a day where any is null stays null. Null when nothing can be drawn.
 */
export function sparkPoints(s: BoardSeries | null, ...keys: string[]): (number | null)[] | null {
  const all = keys.map((k) => cardSeries(s, k)).filter((x): x is CardSeries => !!x);
  if (!all.length) return null;
  const n = Math.max(...all.map((x) => x.points.length));
  const out = Array.from({ length: n }, (_, i) => {
    const vals = all.map((x) => x.points[i]?.value);
    return vals.some((v) => v === null || v === undefined) ? null : vals.reduce((a, v) => a! + v!, 0)!;
  });
  return out.some((v) => v !== null) ? out : null;
}
/** Puts a card's sparkline on a tile, with the unit and days its accessible label needs (QA5-09). */
export function withSpark(k: Kpi, s: BoardSeries | null, ...keys: string[]): void {
  const pts = sparkPoints(s, ...keys),
    first = keys.map((x) => cardSeries(s, x)).find((x) => !!x);
  k.spark = pts;
  k.sparkUnit = first?.unit;
  k.sparkDates = first?.points.map((p) => p.date);
}

/** The keys of a sum that are readable (so a card can say which stores it adds). */
export const readableKeys = (s: BoardSeries | null, ...keys: string[]) => keys.filter((k) => !!cardSeries(s, k));

/** "vs 7 days ago" (GRAPH-FIDELITY §3): a point-in-time figure against itself at the end of the day 7 days back. */
const WEEK_AGO: CompareWords = { on: 'since 7 days ago', than: 'than 7 days ago', same: 'Same as 7 days ago' };
export function weekAgoChange(
  s: BoardSeries | null,
  keys: string[],
  current: number | null | undefined,
  kind: ChangeKind = 'count',
): Change | null {
  const all = keys.map((k) => cardSeries(s, k));
  if (!all.length || all.some((x) => !x || x.kind !== 'end_of_day' || x.value_7d_ago === null)) return null;
  return changeInWords(
    current,
    all.reduce((n, x) => n + (x!.value_7d_ago ?? 0), 0),
    { kind, words: WEEK_AGO },
  );
}
