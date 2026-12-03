import { Person, visibleBarangays } from './access';
import { describeError } from './api-client';
import { BARANGAYS } from './barangays';
import { MONTHS } from './dates';
import { RegisterSource, sourceReason } from './incident-register-api';
import { TAB_ITEMS, tabByKey } from './nav';
import { GROUPED_SUBS } from './sakuna-groups';
import { duration } from './sakuna-analytics-api';
import { roleByKey } from './roles';

/**
 * Dashboard redesign (OVERVIEW-SPEC.md, DB-00): what every section overview shares. Pure helpers only: the date
 * presets, the change in words (DB-05), the seven block states (DB-02), the template-built summary (Q-51), the
 * filters in the web address, and the export rule (Q-50 / Q-56). Nothing here estimates a figure: a source that is
 * denied, partial, unavailable or failed is never turned into a 0.
 */

/** The API-DASHBOARDS §0.5 envelope: one source, its own gate and its own status. */
export type Source<T> = RegisterSource<T>;

/** The sections that have an Overview (Q-55). The Dashboard keeps its own "Overview" sub. */
export const OVERVIEW_TABS = ['sakuna', 'tulong', 'dokyu', 'residents', 'payments'] as const;
export type OverviewSection = (typeof OVERVIEW_TABS)[number];
export const isOverviewTab = (key: string): key is OverviewSection => (OVERVIEW_TABS as readonly string[]).includes(key);

export const OVERVIEW_TITLE: Record<OverviewSection, string> = {
  sakuna: 'Sakuna overview',
  tulong: 'Tulong overview',
  dokyu: 'Dokyu overview',
  residents: 'Residents overview',
  payments: 'Payments overview',
};

/** Every sub of the tab: the overview opens for anyone who can open any of them (Q-01; no new grant).
 * Sakuna also counts the API-mode subs the backend appends (Centre readiness, profiles and the like). */
export const overviewSubs = (tab: OverviewSection): string[] => {
  const own = tabByKey(tab)?.subs.map((s) => s.slug) ?? [];
  return tab === 'sakuna' ? [...new Set([...own, ...GROUPED_SUBS])] : own;
};
/** The person can open the section's Overview: they hold any of its subs (Q-01). */
export const canOpenOverview = (p: Person, tab: OverviewSection) =>
  overviewSubs(tab).some((s) => p.superAdmin || (p.tabs[tab]?.subs.includes(s) ?? false));

// ---------------------------------------------------------------- dates (§1.2)

export type RangePreset = 'today' | '7' | '30' | '90' | 'custom';
export const PRESETS: { key: RangePreset; label: string; days: number }[] = [
  { key: 'today', label: 'Today', days: 1 },
  { key: '7', label: 'Last 7 days', days: 7 },
  { key: '30', label: 'Last 30 days', days: 30 },
  { key: '90', label: 'Last 90 days', days: 90 },
  { key: 'custom', label: 'Custom', days: 0 },
];
const DEFAULT_PRESET: Record<OverviewSection, RangePreset> = { sakuna: '7', dokyu: '7', payments: '7', tulong: '30', residents: '30' };
const MAX_RANGE_DAYS = 366;
/** Longest custom range per overview. Sakuna takes ten years (Kim, 20 Nov 2026: historical disasters); its server allows 3660 days. */
export const MAX_RANGE_DAYS_OF: Record<OverviewSection, number> = {
  sakuna: 3660,
  dokyu: MAX_RANGE_DAYS,
  payments: MAX_RANGE_DAYS,
  tulong: MAX_RANGE_DAYS,
  residents: MAX_RANGE_DAYS,
};

const DAY = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar date (2026-02-31 is not). */
export const realDate = (d: string) => ISO.test(d) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
/** Today in Manila, as YYYY-MM-DD. */
export const manilaToday = (now = new Date()) =>
  now.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' });
export const shiftDay = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
export const daysIn = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;

/** The inclusive range of a preset, ending today in Manila. */
export function presetRange(p: Exclude<RangePreset, 'custom'>, now = new Date()): { from: string; to: string } {
  const to = manilaToday(now);
  const days = PRESETS.find((x) => x.key === p)!.days;
  return { from: shiftDay(to, -(days - 1)), to };
}

/** Which preset a range is: one ending today with a preset's length, otherwise Custom. */
export function presetOf(from: string, to: string, now = new Date()): RangePreset {
  if (to !== manilaToday(now)) return 'custom';
  const n = daysIn(from, to);
  return PRESETS.find((x) => x.key !== 'custom' && x.days === n)?.key ?? 'custom';
}

/** Why a custom range can't be used, or '' when it can. */
export function rangeProblem(from: string, to: string, maxDays = MAX_RANGE_DAYS): string {
  if (!realDate(from) || !realDate(to)) return 'Choose a start and an end date.';
  if (from > to) return 'Choose a start date on or before the end date.';
  if (daysIn(from, to) > maxDays)
    return maxDays === MAX_RANGE_DAYS
      ? 'Choose 366 days or fewer.'
      : `Choose ${maxDays.toLocaleString('en-PH')} days (about ${Math.round(maxDays / 366)} years) or fewer.`;
  return '';
}

const parts = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return { y, m, day };
};
/** "4 to 10 Nov 2026", "28 Oct to 3 Nov 2026", "28 Dec 2025 to 3 Jan 2026", or one day "10 Nov 2026". */
export function rangeText(from: string, to: string): string {
  const a = parts(from),
    b = parts(to);
  const end = b.day + ' ' + MONTHS[b.m - 1] + ' ' + b.y;
  if (from === to) return end;
  if (a.y !== b.y) return a.day + ' ' + MONTHS[a.m - 1] + ' ' + a.y + ' to ' + end;
  if (a.m !== b.m) return a.day + ' ' + MONTHS[a.m - 1] + ' to ' + end;
  return a.day + ' to ' + end;
}

/** What the change line compares with, in the words of §1.4: "on yesterday", "on the previous 7 days". */
export interface CompareWords {
  on: string;
  than: string;
  same: string;
}
export function compareWords(preset: RangePreset, days: number): CompareWords {
  const base = preset === 'today' ? 'yesterday' : 'the previous ' + days + (days === 1 ? ' day' : ' days');
  return { on: 'on ' + base, than: 'than ' + base, same: 'Same as ' + base };
}

// ---------------------------------------------------------------- the change in words (DB-05, §1.4)

export type ChangeKind = 'count' | 'peso' | 'share' | 'median';
/** `short` is the board's badge ("4", "36%", "6 min"); `text` is the full words, said to screen readers and in the tooltip. */
export interface Change {
  text: string;
  arrow: '▲' | '▼' | '=';
  tone: 'muted' | 'green' | 'rose';
  short?: string;
}

/** Q-70 (decided 11 Nov 2026): below this earlier figure a count's change reads as a plain number ("Up 4"), from it in percent. */
export const PLAIN_CHANGE_BELOW = 20;
export interface ChangeOptions {
  kind: ChangeKind;
  words: CompareWords;
  /** Medians: the unit of the values. Minutes read as durations ("6 min"), days with one decimal. */
  unit?: 'min' | 'days' | 'working days';
  /** Medians: the case counts behind each value; under 5 in either period there is no change line. */
  n?: [number | null | undefined, number | null | undefined];
}

const MEDIAN_MIN_N = 5;
const num = (n: number) => n.toLocaleString('en-PH');
const days1 = (n: number, unit: string) => {
  const v = Math.round(n * 10) / 10;
  const word = unit === 'working days' ? (v === 1 ? 'working day' : 'working days') : v === 1 ? 'day' : 'days';
  return v.toLocaleString('en-PH', { maximumFractionDigits: 1 }) + ' ' + word;
};

/**
 * The change on the previous period of the same length, in words. Absolute below 20, whole percent from 20 (so 2 → 6
 * reads "Up 4", never "↑ 200%"); pesos in percent (absolute when the previous was ₱0); shares in points; medians in
 * their unit with "faster" or "slower". Null when either value is missing: a missing previous value is never a 0.
 * Pesos are centavos. Counts and money are neutral; only time medians carry a better or worse tone.
 */
export function changeInWords(current: number | null | undefined, previous: number | null | undefined, o: ChangeOptions): Change | null {
  if (current === null || current === undefined || previous === null || previous === undefined) return null;
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  const d = current - previous;
  if (o.kind === 'median') {
    const [a, b] = o.n ?? [MEDIAN_MIN_N, MEDIAN_MIN_N];
    if (a === null || a === undefined || b === null || b === undefined || a < MEDIAN_MIN_N || b < MEDIAN_MIN_N) return null;
    const unit = o.unit ?? 'min';
    const size =
      unit === 'min'
        ? Math.round(Math.abs(d))
        : unit === 'days' && Math.abs(d) < 1
          ? Math.round(Math.abs(d) * 24) / 24
          : Math.round(Math.abs(d) * 10) / 10;
    if (size === 0) return { text: o.words.same, arrow: '=', tone: 'muted', short: 'Same' };
    const hours = Math.round(size * 24);
    const amount =
      unit === 'min'
        ? duration(size)
        : unit === 'days' && size < 1
          ? hours < 1
            ? 'under 1 hour'
            : hours + (hours === 1 ? ' hour' : ' hours')
          : days1(size, unit);
    return d < 0
      ? { text: amount + ' faster ' + o.words.than, arrow: '▼', tone: 'green', short: amount }
      : { text: amount + ' slower ' + o.words.than, arrow: '▲', tone: 'rose', short: amount };
  }
  if (d === 0) return { text: o.words.same, arrow: '=', tone: 'muted', short: 'Same' };
  const dir = d > 0 ? 'Up ' : 'Down ',
    arrow = d > 0 ? '▲' : '▼';
  const out = (amount: string): Change => ({
    text: dir + amount + ' ' + o.words.on,
    arrow,
    tone: 'muted',
    short: amount.replace(/ points$/, ' pts').replace(/ point$/, ' pt'),
  });
  if (o.kind === 'share') {
    const pts = Math.abs(d);
    if (pts < 0.5) return out('less than 1 point');
    const r = Math.round(pts);
    return out(r + (r === 1 ? ' point' : ' points'));
  }
  if (o.kind === 'peso') {
    if (previous === 0) return out(pesoWhole(Math.abs(d)));
    return out(percent(d, previous));
  }
  if (previous < PLAIN_CHANGE_BELOW) return out(num(Math.abs(d)));
  return out(percent(d, previous));
}
function percent(d: number, previous: number): string {
  const p = (Math.abs(d) / Math.abs(previous)) * 100;
  return p < 0.5 ? 'less than 1%' : Math.round(p) + '%';
}

// ---------------------------------------------------------------- block states (DB-02, §2)

export type BlockState = 'loading' | 'ok' | 'empty' | 'denied' | 'partial' | 'unavailable' | 'error';

/**
 * A block's state from its own source. `error` is the failed request (no reply). An available source is `empty` when
 * the block's own count is 0, or when the person's filter rules the whole source out (`excluded_by_filter`).
 */
export function stateOf<T>(
  src: Source<T> | null | undefined,
  o: { loading?: boolean; error?: string; isEmpty?: (d: T) => boolean } = {},
): BlockState {
  if (!src) return o.error ? 'error' : 'loading';
  if (src.status === 'denied') return 'denied';
  if (src.status === 'unavailable' || !src.data)
    return src.status === 'partial' ? 'unavailable' : src.status === 'available' ? 'empty' : 'unavailable';
  if (src.status === 'partial') return 'partial';
  if ((src.data as { excluded_by_filter?: boolean }).excluded_by_filter) return 'empty';
  return o.isEmpty?.(src.data) ? 'empty' : 'ok';
}
/** The figures of a block that may show them: ok, empty (a real zero) and partial. Null otherwise, never a zero. */
export function figuresOf<T>(src: Source<T> | null | undefined): T | null {
  if (!src || !src.data || (src.status !== 'available' && src.status !== 'partial')) return null;
  return (src.data as { excluded_by_filter?: boolean }).excluded_by_filter ? null : src.data;
}
export const filtered = (src: Source<unknown> | null | undefined) =>
  !!(src?.data as { excluded_by_filter?: boolean } | null)?.excluded_by_filter;

/** Plain words for reason codes; the Sakuna register's words first, then the overview's own. */
export function reasonText(code: string): string {
  const own: Record<string, string> = {
    SOME_CENTRES_UNKNOWN: 'some centres have no approved readiness yet',
    DAMAGE_OFFICE_UNASSIGNED: 'no damage assessment office is assigned to you; ask the person who manages Access control',
    PARTIAL_ITEMS: 'some services are outside your access',
    ANALYTICS_UNAVAILABLE: 'the server could not read these figures',
    BAD_SHAPE: 'the figures arrived in an unexpected form; try again',
    LGU_SCOPE_REQUIRED: 'reconciliation covers the whole LGU, and your access covers only some barangays',
    NOT_BY_METHOD: 'reconciliation covers every payment method together, so it is not shown for one method',
    DIGITAL_ID_SCOPE_NARROWER: 'your Digital ID access covers fewer barangays than this overview',
    SOME_PROGRAMMES_UNAVAILABLE: 'some programs have too many records to count',
    SOME_LOTS_UNKNOWN: 'some stock lots have no opening count, so their low-stock state is unknown',
    RELIEF_OFFICE_UNASSIGNED: 'no relief office is assigned to you; ask the person who manages Access control',
    AGES_NEED_SERVER: 'ages need the latest server',
    NEEDS_LATEST_SERVER: 'this needs the latest server',
    ROSTER_NOT_AVAILABLE: 'the centre roster could not be read',
  };
  return own[code] ?? sourceReason(code);
}
const reasons = (r: readonly string[]) => r.map(reasonText).join('; ');
const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** The exact sentences of §2 for a block that shows no figures (or, for partial, the note beside them). */
export function blockSentence(state: BlockState, subject: string, src?: Source<unknown> | null, error?: unknown): string {
  const r = src?.reasons ?? [];
  switch (state) {
    case 'denied':
      return r.some((x) => x !== 'NO_ACCESS')
        ? subject + ' are not shown: ' + reasons(r.filter((x) => x !== 'NO_ACCESS')) + '.'
        : subject + ' are not in your access.';
    case 'unavailable':
      return subject + ' are not available: ' + (reasons(r) || 'the server could not read them') + '.';
    case 'partial':
      return 'Some records could not be read, so these are lower bounds: ' + (reasons(r) || 'the server did not say which') + '.';
    case 'error':
      return (
        'Could not load ' +
        lowerFirst(subject) +
        '. ' +
        (error === undefined || error === null
          ? ''
          : (error as { code?: string }).code === 'BAD_SHAPE'
            ? 'The figures arrived in an unexpected form. Try again.'
            : describeError(error))
      ).trim();
    default:
      return '';
  }
}

// ---------------------------------------------------------------- KPI tiles (§1.4)

export type TileState = 'loading' | 'ok' | 'partial' | 'denied' | 'unavailable' | 'error' | 'not_recorded';
export interface Kpi {
  key: string;
  label: string;
  state: TileState;
  value?: string;
  unit?: string;
  sub?: string;
  /** UI review FE-09: the whole explanation, for the tooltip, when `sub` is a shorter form that fits the card. */
  subFull?: string;
  change?: Change | null;
  chips?: string[];
  /** Shown in the value slot as plain text instead of a figure, e.g. "Too few cases to measure". */
  say?: string;
  /** The list page filtered to the same records, when the person can open it. */
  link?: { path: string; query?: Record<string, string> } | null;
  /** GF-02/GF-30: the figure's daily series for the card's sparkline; absent until the server sends one (never drawn from guesses). */
  spark?: (number | null)[] | null;
  /** The series' unit ("centavos", "percent", "minutes", "days" …) and days, for the sparkline's label (QA5-09). */
  sparkUnit?: string;
  sparkDates?: string[];
}

/** A tile's state from its block's state: an empty block is a real 0. */
export function tileState(b: BlockState): TileState {
  return b === 'empty' ? 'ok' : b === 'partial' ? 'partial' : b;
}

/** A tile for one figure of one source. `value` is read only when the source may show figures. */
export function kpi<T>(
  key: string,
  label: string,
  src: Source<T> | null | undefined,
  o: {
    error?: string;
    value: (d: T) => number | null | undefined;
    format?: (n: number) => string;
    unit?: string;
    sub?: (d: T) => string | undefined;
    change?: Change | null;
    link?: Kpi['link'];
    chips?: string[];
    nullAs?: { state: TileState; sub?: string };
  },
): Kpi {
  const s = tileState(stateOf(src, { error: o.error }));
  if (s === 'denied') return deniedTile(key, label, src);
  if (s !== 'ok' && s !== 'partial')
    return { key, label, state: s, sub: s === 'unavailable' ? upperFirst(reasons(src?.reasons ?? [])) : undefined };
  const d = src!.data as T;
  const v = o.value(d);
  if (v === null || v === undefined) return { key, label, state: o.nullAs?.state ?? 'unavailable', sub: o.nullAs?.sub };
  const sub = s === 'partial' ? 'At least ' + (o.format ?? num)(v) + '; some records could not be read' : o.sub?.(d);
  return {
    key,
    label,
    state: s,
    value: (o.format ?? num)(v),
    unit: o.unit,
    sub,
    change: s === 'ok' ? (o.change ?? null) : null,
    link: o.link ?? null,
    chips: o.chips,
  };
}

// ---------------------------------------------------------------- template-built summary (Q-51, §1.7)

export const FIXED_SUMMARY = 'Figures from stored records, limited to your access.';

/** One templated sentence: shown only when every block it uses is ok (a real zero counts). */
export function sentence(uses: BlockState[], build: () => string | null): string | null {
  return uses.length && uses.every((s) => s === 'ok' || s === 'empty') ? build() : null;
}
/** Up to three sentences, in template order. */
export function summaryOf(sentences: (string | null)[]): string[] {
  return sentences.filter((s): s is string => !!s).slice(0, 3);
}
/** "1 request", "2 requests", "1,250 people". */
export function plural(n: number, one: string, many: string): string {
  return num(n) + ' ' + (n === 1 ? one : many);
}
export { num as formatCount };

// ---------------------------------------------------------------- filters in the web address (§1.2)

export interface OverviewFilters {
  preset: RangePreset;
  from: string;
  to: string;
  /** A barangay name, or '' for all of the person's barangays. */
  barangay: string;
  /** The section filter (incident type, service key, channel, method), or ''. */
  section: string;
}

/** The query key of each section's own filter. */
export const SECTION_KEY: Record<OverviewSection, string> = {
  sakuna: 'type',
  dokyu: 'service',
  tulong: 'service',
  residents: 'channel',
  payments: 'method',
};

/** The barangays a person may filter to on a tab: all 27 for LGU-wide staff, otherwise their own. */
export function barangayChoices(p: Person, tab: OverviewSection): { all: string; names: string[]; fixed: boolean } {
  const scoped = visibleBarangays(p, tabByKey(tab));
  if (scoped === null) return { all: 'All barangays', names: BARANGAYS.map((b) => b.name), fixed: false };
  return { all: 'All my barangays', names: [...scoped], fixed: scoped.length === 1 };
}

/** The filters from a query, falling back to the section's default preset and the header scope. Unknown values are dropped. */
export function filtersFromQuery(
  q: Record<string, string | undefined>,
  o: { section: OverviewSection; barangays: string[]; header: string; sectionValues?: string[]; now?: Date },
): OverviewFilters {
  const now = o.now ?? new Date();
  let from = q['from'] ?? '',
    to = q['to'] ?? '';
  let preset: RangePreset;
  if (from && to && !rangeProblem(from, to, MAX_RANGE_DAYS_OF[o.section])) preset = presetOf(from, to, now);
  else {
    preset = DEFAULT_PRESET[o.section];
    ({ from, to } = presetRange(preset as Exclude<RangePreset, 'custom'>, now));
  }
  const pick = q['barangay'] !== undefined ? q['barangay'] : o.header === 'ALL' ? '' : o.header;
  const barangay = pick && o.barangays.includes(pick) ? pick : o.barangays.length === 1 ? o.barangays[0] : '';
  const raw = q[SECTION_KEY[o.section]] ?? '';
  const section = raw && (!o.sectionValues || o.sectionValues.includes(raw)) ? raw : '';
  return { preset, from, to, barangay, section };
}
/** The query that keeps the filters in the web address. Blank values are left out. */
export function queryOf(f: OverviewFilters, section: OverviewSection): Record<string, string | null> {
  return { from: f.from, to: f.to, barangay: f.barangay || null, [SECTION_KEY[section]]: f.section || null };
}

// ---------------------------------------------------------------- clock times

const clock = (iso: string) =>
  new Intl.DateTimeFormat('en-PH', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Manila' })
    .format(new Date(iso))
    .replace(/\s?([ap])\.?m\.?/i, (_, x: string) => ' ' + x.toUpperCase() + 'M');
export const clockTime = clock;

// ---------------------------------------------------------------- export (Q-50; who may: Q-56)

/** Any item of the tab carries the action (the Sakuna items are its sub functions). */
const anyItem = (p: Person, tab: string, action: string) =>
  p.superAdmin || Object.values(p.tabs[tab]?.items ?? {}).some((a) => a.includes(action));

/**
 * Who sees Export on an overview (§1.6, Q-56 decided 11 Nov 2026): Sakuna with Export reports, Residents with Export,
 * as before; Dokyu, Tulong and Payments for the Super Admin and the heads, that is a person whose role is the head of
 * an office that works in that tab (roles.ts, the same list the server uses). The server decides and audits a refusal.
 */
export function canExportOverview(p: Person, section: OverviewSection): boolean {
  switch (section) {
    case 'sakuna':
      return anyItem(p, 'sakuna', 'Export reports');
    case 'residents':
      return anyItem(p, 'residents', 'Export');
    default:
      return p.superAdmin || headOf(p, section);
  }
}
function headOf(p: Person, tab: string): boolean {
  const r = p.roleKey ? roleByKey(p.roleKey) : undefined;
  return !!r && r.level === 'Head' && tab in r.grant && tab in p.tabs;
}
export const EXPORT_FORMATS = [
  { key: 'pdf', label: 'PDF', hint: 'to print or share' },
  { key: 'xlsx', label: 'Excel', hint: 'figures and tables' },
  { key: 'docx', label: 'Word', hint: 'to edit first' },
] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number]['key'];
export const PREPARED_FOR_MAX = 120;
export const exportFileName = (section: OverviewSection, from: string, to: string, f: ExportFormat) =>
  'milagros-' + section + '-overview-' + from + '-to-' + to + '.' + f;
/** Can Can can(): re-exported for pages that check one item. */

// ---------------------------------------------------------------- blocks fed by more than one source

/**
 * The state of a block drawn from several sources (e.g. command and older-app reports). Loading or error wins; all
 * denied is denied; nothing readable is unavailable; otherwise the readable parts decide (partial if any is), and
 * the block names the part it cannot read in its body.
 */
export function combineStates(states: BlockState[]): BlockState {
  if (states.includes('loading')) return 'loading';
  if (states.includes('error')) return 'error';
  const readable = states.filter((s) => s === 'ok' || s === 'empty' || s === 'partial');
  if (!readable.length) return states.every((s) => s === 'denied') ? 'denied' : 'unavailable';
  if (readable.includes('partial')) return 'partial';
  return readable.every((s) => s === 'empty') ? 'empty' : 'ok';
}
export const readable = (s: BlockState) => s === 'ok' || s === 'empty' || s === 'partial';

/** Daily points summed into Monday-start weeks (the phone's weekly bars for ranges over 31 days). Nothing is estimated. */
export function toWeeks(points: { start: string; count: number }[]): { start: string; count: number }[] {
  const m = new Map<string, number>();
  for (const p of points) {
    const dow = (new Date(p.start + 'T00:00:00Z').getUTCDay() + 6) % 7;
    const wk = shiftDay(p.start, -dow);
    m.set(wk, (m.get(wk) ?? 0) + p.count);
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([start, count]) => ({ start, count }));
}

/** A denied source standing in for a whole endpoint the server refused (403): never an error, never a 0. */
export function deniedSource<T>(code: string): Source<T> {
  return { status: 'denied', reasons: [code], complete: false, checked_at: '', data: null };
}

// ---------------------------------------------------------------- DB-44 review helpers

const upperFirst = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);
/**
 * A denied tile (UX-05). With only NO_ACCESS it reads "Not in your access"; with another reason (for example no
 * readiness centre assigned) it reads "Not shown" with the reason as its sub-line, as the block sentence does.
 */
export function deniedTile(key: string, label: string, src: Source<unknown> | null | undefined): Kpi {
  const other = (src?.reasons ?? []).filter((r) => r !== 'NO_ACCESS');
  return other.length
    ? { key, label, state: 'denied', say: 'Not shown', sub: upperFirst(reasons(other)) }
    : { key, label, state: 'denied' };
}
/** A tile that is plainly out of the person's access (no other reason): UX-20 folds three or more of these into one line. */
export const plainlyDenied = (k: Kpi) => k.state === 'denied' && !k.say;
/** "4 more figures are not in your access." */
export const moreDenied = (n: number) => n + (n === 1 ? ' more figure is' : ' more figures are') + ' not in your access.';

/**
 * UX-20: rows of blocks where every block is denied collapse into one muted line, and a run of such rows into one line
 * with the total. Rows of a single block keep their own sentence (a denied block otherwise stays in place, §2).
 * Returns, per row, whether to draw it and the note to draw in its place (only on the first row of a run).
 */
export function rowRuns(rows: (BlockState | RowBlock)[][]): { show: boolean; note: string }[] {
  const st = (b: BlockState | RowBlock) => (typeof b === 'string' ? b : b.state);
  const out = rows.map((r) => ({ show: !(r.length > 0 && r.every((b) => st(b) === 'denied')), note: '' }));
  for (let i = 0; i < rows.length; i++) {
    if (out[i].show || (i > 0 && !out[i - 1].show)) continue;
    // QA4-P02: a block denied for a reason of its own says it ("Evacuation centres: no centre is assigned to you for
    // readiness."); only the plainly out-of-access ones are counted together.
    let n = 0;
    const why: string[] = [];
    for (let j = i; j < rows.length && !out[j].show; j++) {
      for (const b of rows[j]) {
        const other = typeof b === 'string' ? [] : (b.source?.reasons ?? []).filter((r) => r !== 'NO_ACCESS');
        const line = typeof b === 'string' || !other.length ? '' : b.heading + ': ' + reasons(other) + '.';
        if (!line) n++;
        else if (!why.includes(line)) why.push(line);
      }
    }
    out[i].note = [n ? moreDenied(n) : '', ...why].filter(Boolean).join(' ');
  }
  return out;
}
/** One block of a row for rowRuns: its state, and its heading and source so a denial keeps its reason (QA4-P02). */
export interface RowBlock {
  state: BlockState;
  heading: string;
  source?: Source<unknown> | null;
}
export const rowBlock = (state: BlockState, heading: string, source?: Source<unknown> | null): RowBlock => ({ state, heading, source });

/** Whole pesos for overview tiles and budget rows (UX-32): "₱500,000". Lists and exports keep centavos. */
export function pesoWhole(centavos: number): string {
  return '₱' + Math.round(centavos / 100).toLocaleString('en-PH');
}

/** A day-based median in words (UX-18): under a day it is whole hours, under an hour "Under 1 hour". */
export function medianDays(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'Not available';
  if (n < 1) {
    const h = Math.round(n * 24);
    return h < 1 ? 'Under 1 hour' : h + (h === 1 ? ' hour' : ' hours');
  }
  const v = Math.round(n * 10) / 10;
  return v.toLocaleString('en-PH', { maximumFractionDigits: 1 }) + (v === 1 ? ' day' : ' days');
}
/** A working-day median: 0 is "Same day". */
export function medianWorkingDays(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'Not available';
  if (n === 0) return 'Same day';
  return n.toLocaleString('en-PH', { maximumFractionDigits: 1 }) + (n === 1 ? ' working day' : ' working days');
}
/** "{n} reports in this range; the most in one day was {top}, on {date}." from a series (UX-23). */
export function seriesLine(
  points: { start: string; count: number }[],
  noun: [string, string],
  bucket: 'day' | 'week' | 'month',
  tail = 'in this range',
): string {
  const n = points.reduce((t, p) => t + p.count, 0);
  if (!n) return '';
  const top = points.reduce((m, p) => (p.count > m.count ? p : m), points[0]);
  const when =
    bucket === 'day'
      ? 'the most in one day was ' + num(top.count) + ', on ' + rangeText(top.start, top.start)
      : 'the most in one ' + bucket + ' was ' + num(top.count);
  return plural(n, noun[0], noun[1]) + ' ' + tail + '; ' + when + '.';
}

// ---------------------------------------------------------------- QA2-04: replies in an unexpected form

/** The type each path of a block's data must have: a malformed reply becomes the block's error, never "Loading…". */
export type Shape = Record<string, 'number' | 'number?' | 'string' | 'string?' | 'boolean' | 'array' | 'object'>;
const STATUSES = ['available', 'partial', 'denied', 'unavailable'];
const typeOk = (v: unknown, t: Shape[string]) =>
  t === 'array'
    ? Array.isArray(v)
    : t === 'object'
      ? !!v && typeof v === 'object' && !Array.isArray(v)
      : t === 'number?'
        ? v === null || (typeof v === 'number' && Number.isFinite(v))
        : t === 'number'
          ? typeof v === 'number' && Number.isFinite(v)
          : t === 'string?'
            ? v === null || typeof v === 'string'
            : typeof v === t;
/** QA3-P02: what is wrong with each listed block ('' when it has its expected form). One bad block fails only itself. */
export function blockProblems(reply: unknown, blocks: Record<string, Shape>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, s] of Object.entries(blocks)) out[k] = shapeProblem(reply, { [k]: s });
  return out;
}
/** What is wrong with a reply, or '' when every listed block and figure has its expected form. */
function shapeProblem(reply: unknown, blocks: Record<string, Shape>): string {
  if (!reply || typeof reply !== 'object') return 'no reply body';
  for (const [key, shape] of Object.entries(blocks)) {
    const b = (reply as Record<string, unknown>)[key] as { status?: unknown; data?: unknown } | undefined;
    if (!b || typeof b !== 'object' || !STATUSES.includes(b.status as string)) return key + ' is missing';
    if (b.status !== 'available' && b.status !== 'partial') continue;
    if (!b.data || typeof b.data !== 'object') return key + ' has no figures';
    for (const [path, t] of Object.entries(shape)) {
      const v = path
        .split('.')
        .reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), b.data);
      if (!typeOk(v, t)) return key + '.' + path;
    }
  }
  return '';
}
export const BAD_SHAPE = 'BAD_SHAPE';
/** The Tulong classes block from a server that sends no `by_age` yet (owner, 30 Nov 2026). */
export const AGES_NEED_SERVER = 'AGES_NEED_SERVER';

/** QA2-21: the person can view every built-in service of the tab (then "Covers the N … in your access" adds nothing). */
export function seesAllItems(p: Person, tab: 'dokyu' | 'tulong'): boolean {
  if (p.superAdmin) return true;
  const items = (TAB_ITEMS[tab] ?? []).flatMap((g) => g.items);
  return items.every((i) => p.tabs[tab]?.items[i]?.includes('View'));
}

/**
 * v0.7: the server's own template sentences (Q-51), so the page and the export say the same thing. Null until every
 * reply has arrived, or when the server sends none (an older backend), so the page falls back to its own templates.
 */
export function serverSummary(replies: ({ summary?: string[] } | null | undefined)[]): string[] {
  return replies.flatMap((r) => (r && Array.isArray(r.summary) ? r.summary : [])).slice(0, 3);
}
/** UX-48: a measured span named by the server's `basis`, so a tile says where it ends. */
export function endPoint(basis: string | undefined, fallback: string): string {
  const words: Record<string, string> = {
    submitted_to_released: 'Request to Released',
    submitted_to_mark_to_release: 'Request to Mark to Release',
    submitted_to_first_decision: 'Request to first decision',
    submitted_to_approved: 'Submitted to verified',
  };
  return (basis && words[basis]) || fallback;
}
