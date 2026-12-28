import { ExecutiveComparison, ExecutiveKind, ExecutiveMetric, ExecutiveReport } from './executive-api';
import { num } from './money';
import { plainKey } from './plain-words';
import { unitFor } from './relief-qty';

/**
 * A saved disaster report as the cards of Reports & executive (owner, 18 Dec 2026). Everything comes from the report's
 * frozen figures. A figure nobody recorded reads "–" or "Not recorded", never 0; a barangay with no report is one of the
 * empty squares. The full list of figures stays in the report's Details.
 */
/**
 * DR-72 (Sakuna data review, 24 Dec 2026): each kind is named for what it holds and says what the LGU files it for.
 * "Executive" held damage only and "Situation" held incidents only, so they read "Damage summary" and "Incidents"; the
 * SitRep itself is made on the disaster's page. Merging the kinds into SitRep, DROMIC, RDANA, the evacuee masterlist, the
 * final report and personnel needs new report kinds on the server.
 */
export const REPORT_KINDS: { id: ExecutiveKind; label: string; icon: string; files: string }[] = [
  { id: 'executive', label: 'Damage summary', icon: 'dash', files: 'Damage at a glance, for the Mayor' },
  { id: 'situation', label: 'Incidents', icon: 'alert', files: 'The incidents part of the SitRep (NDRRMC)' },
  { id: 'damage', label: 'Damage & needs', icon: 'home', files: 'For the RDANA (OCD)' },
  { id: 'evacuation', label: 'Evacuation & relief', icon: 'building', files: 'For the DROMIC report (DSWD)' },
  { id: 'vulnerability', label: 'Vulnerability & preparedness', icon: 'shield', files: 'Who is at risk, for preparedness planning' },
  { id: 'afteraction', label: 'After-action', icon: 'rotate', files: 'Lessons learned, for the final report' },
];

/** The five steps of an incident, in order. */
export const INCIDENT_STEPS: { phase: string; label: string }[] = [
  { phase: 'received', label: 'Received' },
  { phase: 'validated', label: 'Validated' },
  { phase: 'dispatched', label: 'Dispatched' },
  { phase: 'responding', label: 'Responding' },
  { phase: 'closure_review', label: 'Closing' },
];
const COSTS = [
  ['housing', 'Housing'],
  ['infrastructure', 'Infrastructure'],
  ['agriculture', 'Agriculture'],
  ['livelihood', 'Livelihood'],
];

export type CellState = 'on' | 'half' | 'old' | '';
export interface Cell {
  name: string;
  state: CellState;
}
export interface Step {
  label: string;
  value: string;
  up?: string;
}
export interface HeroNumber {
  icon: string;
  value: string;
  label: string;
  up: string;
}
export interface Segment {
  grow: number;
  tone: '' | 'part' | 'n' | 'gold';
}
export interface DamageCards {
  houses: string;
  housesUp: string;
  totally: string;
  partly: string;
  split: Segment[];
  cost: string;
  costUp: string;
  costs: { label: string; value: string; share: number }[];
  reported: number;
  cells: Cell[];
}
export interface ItemCard {
  key: string;
  name: string;
  /** Said only when the report holds more than one warehouse. */
  warehouse: string;
  onHand: string;
  unit: string;
  up: string;
  /** On hand less held, as the server counts it; '–' when on hand is not reported. */
  free: string;
  reserved: string;
  split: Segment[];
}
/** One need in a Damage & needs report: what is needed, how much, and where. */
export interface NeedRow {
  label: string;
  /** "1,200 litres"; "Not recorded" when a report named the need without an amount. */
  value: string;
  /** "3 barangays" and, when no report naming it is validated yet, "not validated yet". */
  where: string;
}
export interface ReportView {
  numbers: HeroNumber[];
  waiting: string;
  damage: DamageCards | null;
  steps: Step[] | null;
  /**
   * `centres`: test matrix F4.4 (24 Dec 2026), which centers the places count when the report leaves some out (test centers,
   * centers whose readiness is not approved), so its figure reads beside the Evacuation centers page's; '' when none is left out.
   */
  relief: {
    items: ItemCard[];
    people: string;
    places: string;
    left: string;
    share: number | null;
    centres: string;
    /** Matrix S S2.84 (25 Dec 2026): who checked in during the report's period, whoever has left since; '' when not sent. */
    came: string;
  } | null;
  ready: { cells: Cell[]; old: number } | null;
  /**
   * Matrix S S7-DATA-2 (25 Dec 2026): Damage & needs (for the RDANA) only. `items` are the needs the report holds; with
   * none, `say` tells why (the server does not add needs to saved reports yet) and where they are.
   */
  needs: { items: NeedRow[]; say: string } | null;
  /** The main figures of this kind of report were not there when it was made. */
  empty: boolean;
  /** The card in the library: the main figure, its words, and its bar. */
  tile: { value: string; words: string; bar: Segment[] };
}

const DASH = '–';
const amount = (v: string): string => {
  const n = Number(v);
  return Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER ? n.toLocaleString('en-PH', { maximumFractionDigits: 6 }) : v;
};
const pesos = (v: string | number) => '₱' + Number(v).toLocaleString('en-PH', { maximumFractionDigits: 2 });
const some = (bar: Segment[]) => bar.filter((s) => s.grow > 0);

const UNITS: Record<string, [string, string]> = {
  can: ['can', 'cans'],
  pack: ['pack', 'packs'],
  box: ['box', 'boxes'],
  sack: ['sack', 'sacks'],
  bottle: ['bottle', 'bottles'],
  piece: ['piece', 'pieces'],
  set: ['set', 'sets'],
  roll: ['roll', 'rolls'],
};
/** A stock unit in words: "sample_can" is "cans", "kg" stays "kg", and a unit an office wrote as "packs" is "pack" beside 1. */
export function stockUnit(code: string, quantity?: string | number | null): string {
  const plain = code.replace(/^sample_/, '').replace(/_/g, ' '),
    known = UNITS[plain];
  return known ? known[Number(quantity) === 1 ? 0 : 1] : unitFor(quantity, plain);
}
/** An exact stock quantity without the zeros at its end: "500.000" is "500". */
export const stockAmount = (v: string | null | undefined): string => (v === null || v === undefined ? DASH : amount(v));

/** "+4", "−1", "0", or "" when the server gave no change. */
const change = (d: string | number | null | undefined, unit: string) => {
  if (d === null || d === undefined || !Number.isFinite(Number(d))) return '';
  const n = Number(d),
    size = unit === 'PHP' ? pesos(Math.abs(n)) : amount(String(Math.abs(n)));
  return n > 0 ? '+' + size : n < 0 ? '−' + size : '0';
};

/**
 * A comparison as rows of words, without the figures neither report has. The server answers in the order of the open
 * report's figures, so each row takes its figure's own label (two relief items share a metric name).
 */
export function comparedFigures(c: ExecutiveComparison | null, metrics: ExecutiveMetric[]) {
  const say = (v: string | null, unit: string) => (v === null ? 'Not recorded' : unit === 'PHP' ? pesos(v) : amount(v));
  return (c?.compatible ? c.rows : [])
    .map((x, i) => ({ ...x, label: metrics[i]?.metric === x.metric ? metrics[i].label : plainKey(x.metric) }))
    .filter((x) => x.current !== null || x.previous !== null)
    .map((x) => ({
      label: x.label + (x.validation === 'Preliminary' ? ', not validated yet' : ''),
      current: say(x.current, x.unit),
      previous: say(x.previous, x.unit),
      change: change(x.delta, x.unit) || 'Not available',
    }));
}

/** Places the cells in reading order: the marked ones first, the empty ones last. */
export function cellsOf(groups: { state: CellState; names: string[] }[], all: string[], total = all.length): Cell[] {
  const named = new Set(groups.flatMap((g) => g.names)),
    out: Cell[] = groups.flatMap((g) => g.names.map((name) => ({ name, state: g.state })));
  for (const name of all) if (out.length < total && !named.has(name)) out.push({ name, state: '' });
  while (out.length < total) out.push({ name: '', state: '' });
  return out;
}
/** The same for counts only, where the server names no barangay. */
export function countCells(counts: [CellState, number][], total: number): Cell[] {
  const out: Cell[] = counts.flatMap(([state, n]) => Array.from({ length: n }, () => ({ name: '', state })));
  while (out.length < total) out.push({ name: '', state: '' });
  return out;
}

/** What one report holds, with the change of each figure when it is compared with an earlier one. */
class Figures {
  readonly metrics: ExecutiveMetric[];
  constructor(
    r: ExecutiveReport,
    private readonly compared: ExecutiveComparison | null,
  ) {
    this.metrics = r.manifest.metrics;
  }
  find(domain: string, metric: string, validation?: string) {
    return this.metrics.find((x) => x.domain === domain && x.metric === metric && (!validation || x.validation === validation));
  }
  /** The server answers one row per figure of this report, in the same order. */
  private delta(x: ExecutiveMetric): string | null {
    const row = this.compared?.compatible ? this.compared.rows[this.metrics.indexOf(x)] : undefined;
    return row && row.metric === x.metric && row.unit === x.unit && row.validation === x.validation ? row.delta : null;
  }
  up(x: ExecutiveMetric | undefined) {
    return x ? change(this.delta(x), x.unit) : '';
  }
  /** A total's change is said only when every part of it has one. */
  upOfAll(parts: (ExecutiveMetric | undefined)[]) {
    const list = parts.filter((x) => !!x),
      deltas = list.map((x) => this.delta(x));
    return !list.length || deltas.some((d) => d === null)
      ? ''
      : change(
          deltas.reduce((a, d) => a + Number(d), 0),
          list[0].unit,
        );
  }
}
const valueOf = (x: ExecutiveMetric | undefined): string | null => x?.value ?? null;
const shown = (x: ExecutiveMetric | undefined): string => {
  const v = valueOf(x);
  return v === null ? DASH : amount(v);
};
const count = (x: ExecutiveMetric | undefined) => Number(valueOf(x) ?? 0);

const blank = (): ReportView => ({
  numbers: [],
  waiting: '',
  damage: null,
  steps: null,
  relief: null,
  ready: null,
  needs: null,
  empty: false,
  tile: { value: DASH, words: '', bar: [] },
});

function situation(f: Figures): ReportView {
  const steps = INCIDENT_STEPS.map((s) => {
    const x = f.find('situation', 'phase_' + s.phase);
    return { label: s.label, value: shown(x), up: f.up(x) };
  });
  const active = f.find('situation', 'active_incidents'),
    closed = f.find('situation', 'phase_closed'),
    older = f.find('situation', 'phase_legacy_closed');
  return {
    ...blank(),
    steps,
    numbers: [
      { icon: 'alert', value: shown(active), label: 'active', up: f.up(active) },
      {
        icon: 'tick',
        value: valueOf(closed) === null ? DASH : num(count(closed) + count(older)),
        label: 'closed',
        up: f.upOfAll([closed, older]),
      },
    ],
    empty: !active,
    tile: {
      value: shown(active),
      words: valueOf(active) === '1' ? 'active incident' : 'active incidents',
      bar: some(steps.map((s) => ({ grow: Number(s.value) || 0, tone: '' }))),
    },
  };
}

function vulnerability(f: Figures, chosen: number): ReportView {
  const part = (name: string) => f.find('vulnerability', name),
    ready = part('current_validated_preparedness_barangays'),
    review = part('pending_preparedness_barangays'),
    old = part('stale_preparedness_barangays'),
    none = part('unassessed_preparedness_barangays'),
    total = Number(valueOf(part('selected_preparedness_barangays')) ?? chosen);
  const bar = some([
    { grow: count(ready), tone: '' },
    { grow: count(review), tone: 'part' },
    { grow: count(old), tone: 'gold' },
  ]);
  return {
    ...blank(),
    empty: !ready,
    ready: {
      old: count(old),
      cells: countCells(
        [
          ['on', count(ready)],
          ['half', count(review)],
          ['old', count(old)],
        ],
        total,
      ),
    },
    numbers: [
      { icon: 'tick', value: shown(ready), label: 'ready', up: f.up(ready) },
      { icon: 'clock', value: shown(review), label: 'in review', up: f.up(review) },
      ...(count(old) ? [{ icon: 'rotate', value: shown(old), label: 'review expired', up: f.up(old) }] : []),
      { icon: 'pin', value: shown(none), label: 'not assessed', up: f.up(none) },
    ],
    tile: {
      value: shown(ready),
      words: 'of ' + total + (total === 1 ? ' barangay ready' : ' barangays ready'),
      bar: bar.length ? [...bar, ...some([{ grow: count(none), tone: 'n' }])] : [],
    },
  };
}

/** "40 people in 12 families checked in during this time, counting those who have left since"; '' when not counted. */
export function cameWords(people: string | null, families: string | null): string {
  if (people === null) return '';
  const p = Number(people),
    fam = families === null ? '' : ' in ' + amount(families) + (Number(families) === 1 ? ' family' : ' families');
  return amount(people) + (p === 1 ? ' person' : ' people') + fam + ' checked in during this time, counting those who have left since.';
}

function evacuation(f: Figures): ReportView {
  const key = (x: ExecutiveMetric) => JSON.stringify([x.dimensions?.warehouse_id, x.dimensions?.item_id, x.dimensions?.unit_code]);
  const stock = f.metrics.filter((x) => x.domain === 'relief' && x.dimensions),
    places = new Set(stock.map((x) => x.dimensions!.warehouse_id));
  const items = [...new Set(stock.map(key))].map((k): ItemCard => {
    const of = (metric: string) => stock.find((x) => key(x) === k && x.metric === metric),
      first = stock.find((x) => key(x) === k)!,
      // The server's label is "Item / Warehouse — figure".
      [name, warehouse = ''] = first.label.split(' — ')[0].split(' / '),
      hand = of('on_hand'),
      reserved = of('reserved'),
      // Stock the server keeps back still comes off Free to give, but the website never names it (Ella, 22 Dec 2026).
      free = Math.max(0, Math.round((count(hand) - count(reserved) - count(of('quarantined'))) * 1000) / 1000);
    return {
      key: k,
      name,
      warehouse: places.size > 1 ? warehouse : '',
      onHand: shown(hand),
      unit: stockUnit(first.dimensions!.unit_code, valueOf(hand)),
      up: f.up(hand),
      free: valueOf(hand) === null ? DASH : amount(String(free)),
      reserved: shown(reserved),
      split: some([
        { grow: free, tone: '' },
        { grow: count(reserved), tone: 'part' },
      ]),
    };
  });
  const people = f.find('evacuation', 'recorded_present_people'),
    capacity = f.find('evacuation', 'approved_capacity_people'),
    present = valueOf(people);
  return {
    ...blank(),
    empty: !items.length && present === null,
    relief: {
      items,
      people: present === null ? '' : amount(present),
      places: shown(capacity),
      left: shown(f.find('evacuation', 'capacity_residual_people')),
      share: present !== null && count(capacity) > 0 ? Math.min(1, count(people) / count(capacity)) : null,
      centres: centresWords(
        valueOf(f.find('evacuation', 'comparable_current_approved_centres')),
        valueOf(f.find('evacuation', 'evaluated_centres')),
      ),
      came: cameWords(
        valueOf(f.find('evacuation', 'people_checked_in_in_period')),
        valueOf(f.find('evacuation', 'families_checked_in_in_period')),
      ),
    },
    numbers: [
      { icon: 'box', value: String(items.length), label: items.length === 1 ? 'relief item' : 'relief items', up: '' },
      ...(present === null ? [] : [{ icon: 'users', value: amount(present), label: 'in centers', up: f.up(people) }]),
    ],
    tile: {
      value: String(items.length),
      words: items.length === 1 ? 'relief item in stock' : 'relief items in stock',
      bar: items.map((_, i) => ({ grow: 1, tone: i % 2 ? 'part' : '' })),
    },
  };
}

/**
 * F4.4: "From 2 of 3 centers: …" when the places leave centers out, so a smaller figure than on Evacuation centers is
 * explained where it is read; '' when every center counted or the report has no such figures.
 */
export function centresWords(counted: string | null, checked: string | null): string {
  const c = Number(counted),
    all = Number(checked);
  if (counted === null || checked === null || !Number.isFinite(c) || !Number.isFinite(all) || c >= all) return '';
  return `From ${c} of ${all} centers. Test centers and centers whose readiness is not approved are left out, so this can be lower than on Evacuation centers.`;
}

/** A need's unit in words, from the units a damage report records a need in. */
const NEED_UNITS: Record<string, [string, string]> = {
  families: ['family', 'families'],
  households: ['household', 'households'],
  persons: ['person', 'people'],
  kg: ['kg', 'kg'],
  litres: ['liter', 'liters'],
  units: ['unit', 'units'],
  packs: ['pack', 'packs'],
};
/** A report's need rows: domain damage, metric "need:<words>" (the server adds them from 25 Dec 2026; none before). */
export const isNeed = (x: ExecutiveMetric) => x.domain === 'damage' && /^needs?($|[:._])/.test(x.metric);
/** A report made before reports carried the needs (its note still says the needs are unavailable). */
export const NO_NEEDS_SAY =
  'This report holds no needs: it was made before reports carried them. Each damage report in Damage & needs lists what its barangay needs.';
/** A report that carries needs, from damage reports that named none. */
export const NONE_NAMED_SAY = 'No need is written on the damage reports in this report.';
/**
 * Matrix S S7-DATA-2 (25 Dec 2026): the Damage & needs report made for the RDANA held no needs (drinking water was
 * missing), and its other figures are the Damage summary's. The server now adds one figure per need and unit ("Need:
 * drinking water", in litres); they are listed validated first. An older report says it was made before they were added.
 */
function needsOf(f: Figures, dependencies: { domain: string; reason: string }[]): { items: NeedRow[]; say: string } {
  const rows = f.metrics.filter(isNeed).map((x) => {
    const n = Number(x.value),
      words = NEED_UNITS[x.unit] ?? [plainKey(x.unit), plainKey(x.unit)],
      what = x.label.replace(/^needs?:\s*/i, '').trim() || plainKey(x.metric.replace(/^needs?[:._]/, '')),
      where = x.coverage.length === 1 ? '1 barangay' : num(x.coverage.length) + ' barangays',
      // A report that named the need without an amount is counted apart, so the total is not read as the whole.
      unknown = x.value !== null && x.unknown > 0 ? ' · ' + num(x.unknown) + ' without an amount' : '';
    return {
      validated: x.validation === 'Validated',
      label: what.charAt(0).toUpperCase() + what.slice(1),
      value: x.value === null ? 'Not recorded' : amount(x.value) + ' ' + (n === 1 ? words[0] : words[1]),
      where: where + unknown + (x.validation === 'Validated' ? '' : ' · not validated yet'),
    };
  });
  // Validated first, then by the name shown: the server labels a need "Need: drinking water", which would sort under N.
  const items: NeedRow[] = rows
    .sort((a, b) => Number(b.validated) - Number(a.validated) || a.label.localeCompare(b.label))
    .map(({ label, value, where }) => ({ label, value, where }));
  // The server's note on a report made before the needs were added says "needs-unit totals ... are unavailable".
  const older = dependencies.some((d) => d.domain === 'damage' && /needs-unit totals/i.test(d.reason));
  return { items, say: items.length ? '' : older ? NO_NEEDS_SAY : NONE_NAMED_SAY };
}

/** Damage & needs, Executive and After-action: validated reports count, the rest are said apart. */
function damage(
  f: Figures,
  kind: ExecutiveKind,
  barangays: string[],
  nameOf: (id: string) => string,
  improvements: { open: number; done: number } | null,
  dependencies: { domain: string; reason: string }[] = [],
): ReportView {
  const all = f.metrics.filter((x) => x.domain === 'damage' && x.unit !== 'unavailable' && !isNeed(x)),
    good = (metric: string) => f.find('damage', metric, 'Validated'),
    closed = !all.length || all.every((x) => /access unavailable/.test(x.qualification));
  // With no validated report a total is 0; a validated report that left the figure blank has no total to show.
  const total = (metric: string): string | null => (closed ? null : good(metric) ? valueOf(good(metric)) : '0');
  const text = (metric: string) => {
    const v = total(metric);
    return v === null ? DASH : amount(v);
  };
  const parts = [total('houses_total'), total('houses_partial')],
    houses = parts.filter((v) => v !== null).map(Number);
  const costs = COSTS.map(([metric, label]) => ({ label, pesos: valueOf(good(metric)) })),
    given = costs.filter((x) => x.pesos !== null),
    top = Math.max(1, ...given.map((x) => Number(x.pesos)));
  const covered = (validation: string) => [...new Set(all.filter((x) => x.validation === validation).flatMap((x) => x.coverage))],
    validated = covered('Validated'),
    waiting = covered('Preliminary').filter((id) => !validated.includes(id));
  const cards: DamageCards = {
    houses: houses.length ? num(houses.reduce((a, b) => a + b, 0)) : DASH,
    housesUp: f.upOfAll([good('houses_total'), good('houses_partial')]),
    totally: text('houses_total'),
    partly: text('houses_partial'),
    split: some([
      { grow: Number(parts[0] ?? 0), tone: '' },
      { grow: Number(parts[1] ?? 0), tone: 'part' },
    ]),
    cost: closed ? DASH : pesos(given.reduce((a, x) => a + Number(x.pesos), 0)),
    costUp: f.upOfAll(COSTS.map(([metric]) => good(metric))),
    costs: costs.map((x) => ({
      label: x.label,
      value: x.pesos === null ? 'None' : pesos(x.pesos),
      share: Number(x.pesos ?? 0) / top,
    })),
    reported: validated.length + waiting.length,
    cells: cellsOf(
      [
        { state: 'on', names: validated.map(nameOf) },
        { state: 'half', names: waiting.map(nameOf) },
      ],
      barangays.map(nameOf),
    ),
  };
  const later = count(f.find('damage', 'families', 'Preliminary')),
    families = total('families');
  const tile =
    kind === 'damage'
      ? { value: cards.houses, words: cards.houses === '1' ? 'house damaged' : 'houses damaged', bar: cards.split }
      : kind === 'afteraction'
        ? {
            value: improvements ? String(improvements.open) : DASH,
            words: improvements?.open === 1 ? 'improvement open' : 'improvements open',
            bar: some([
              { grow: improvements?.done ?? 0, tone: '' },
              { grow: improvements?.open ?? 0, tone: 'n' },
            ]),
          }
        : {
            value: text('families'),
            words: families === '1' ? 'family affected' : 'families affected',
            bar: some([
              { grow: Number(families ?? 0), tone: '' },
              { grow: later, tone: 'part' },
            ]),
          };
  return {
    ...blank(),
    damage: cards,
    needs: kind === 'damage' ? needsOf(f, dependencies) : null,
    empty: closed,
    numbers: [
      { icon: 'users', value: text('families'), label: families === '1' ? 'family' : 'families', up: f.up(good('families')) },
      { icon: 'user', value: text('people'), label: total('people') === '1' ? 'person' : 'people', up: f.up(good('people')) },
    ],
    waiting: later ? num(later) + (later === 1 ? ' family not validated yet' : ' families not validated yet') : '',
    tile,
  };
}

export function reportView(
  r: ExecutiveReport,
  nameOf: (barangayId: string) => string = (id) => id,
  compared: ExecutiveComparison | null = null,
  improvements: { open: number; done: number } | null = null,
): ReportView {
  const f = new Figures(r, compared),
    kind = r.manifest.kind,
    barangays = r.manifest.params.barangay_ids;
  if (kind === 'situation') return situation(f);
  if (kind === 'vulnerability') return vulnerability(f, barangays.length);
  if (kind === 'evacuation') return evacuation(f);
  return damage(f, kind, barangays, nameOf, improvements, r.manifest.dependencies ?? []);
}
