import { readinessReasonLabel } from './centre-readiness-copy';
import { SOURCE_REASON_WORDS } from './command-overview-reasons';
import { ExecutiveCurrentSource, ExecutiveMetric } from './executive-api';
/**
 * A saved disaster report in plain words (owner, 16 Dec 2026). The server writes its notes for auditors ("Ungated operational
 * source/historical contract unavailable; no S03–S07 implementation triggered") and a saved report never changes, so the page
 * puts them into words when it shows them. The spreadsheet export does the same on the server (executive/service.ts).
 */
const NOTES: [RegExp, string][] = [
  [/implementation triggered|canonical disaster-event binding/, 'No data yet from this part of the system for this disaster.'],
  [/Current atomic S08 validation/, 'From validated assessments. Families reported by more than one source may be counted twice.'],
  [/current_revision_not_validated/, 'From assessments not validated yet. Families reported by more than one source may be counted twice.'],
  [/No eligible known observation/, 'Some barangays have no report in this period. This does not mean zero.'],
  [
    /Historical recorded values only|Historical currentness unavailable/,
    'As recorded at the cut-off time. Not checked against later changes.',
  ],
  [/Current source access unavailable/, 'Your access does not include these records.'],
  // Matrix S S7-DATA-2 (25 Dec 2026): the Damage & needs report carries the needs; the server's own export words.
  [
    /needs add up only for the same need/,
    'Totals add up what each barangay reported. People are not matched between reports, and losses are not added together. A need adds up only with the same need in the same unit.',
  ],
  [
    /^Needs stated on the damage assessments/,
    'The needs written on the damage reports. The same need in the same unit is added up. Not checked against relief given.',
  ],
  [
    /^Flow counts, historical/,
    'Totals add up what each barangay reported. People are not matched between reports. Kinds of damage can overlap, so use the total cost as a guide.',
  ],
  [/^Ambiguous/, 'Some saved records disagree, so their figures are left out.'],
  [
    /^Current scoped records at generation/,
    'Current records for the chosen area when the report was made. They are not tied to this disaster.',
  ],
];
const NO_ACCESS = 'Some records are left out: whoever made this report has no access to them.';
/**
 * A report made from current records gives a code for what a source could not count (25 Dec 2026: Details read
 * "RESOURCE_CENTRE_HANDOFF_READINESS_UNAVAILABLE"). The sentences stand beside the source and on the printed sheet.
 */
const CODES: Readonly<Record<string, string>> = {
  ...SOURCE_REASON_WORDS,
  RESOURCE_CENTRE_HANDOFF_READINESS_UNAVAILABLE:
    'The support figures are what families have on record. They don’t say if teams, centers or supplies are ready for them.',
  PREPAREDNESS_ASSESSMENT_MISSING: 'Some barangays have no preparedness record yet.',
  SUPPORT_ASSESSMENT_MISSING_OR_INCONSISTENT:
    'Some families have no support needs on record, or their records don’t match. They are counted under “Families whose help is not recorded”.',
  STOCK_OPENING_UNKNOWN: SOURCE_REASON_WORDS['OPENING_UNKNOWN']!,
  CENTRE_SOURCE_NOT_COMPARABLE: 'Some centers are not in the totals: their readiness is not approved, or it could not be read.',
  CHECK_INS_TOO_MANY_TO_COUNT: 'There were too many check-ins in this period to count. Make the report for a shorter period to see them.',
  CURRENT_REPORT_SOURCE_LIMIT: 'There were too many records for one report. Make it again for fewer offices or barangays.',
  CURRENT_SOURCE_SCOPE_DENIED: NO_ACCESS,
  CURRENT_REPORT_SOURCE_REVOKED: NO_ACCESS,
  NO_ACCESS,
};
const CODE = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/;
const sentence = (v: string) => {
  const t = v.replace(/_/g, ' ').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : t;
};
/** A code it doesn't know is never shown, and never becomes a guess. */
export const reportNote = (v: string): string =>
  NOTES.find(([match]) => match.test(v))?.[1] ??
  (CODE.test(v) ? (CODES[v] ?? 'Some records could not be read or counted when this report was made.') : sentence(v));
/** Why a source of the report is not counted in full, each reason once. */
export function sourceNotes(s: Pick<ExecutiveCurrentSource, 'source' | 'status' | 'reasons'>): string[] {
  if (s.status === 'denied') return [NO_ACCESS];
  const why = (code: string) => (s.source === 'centre_readiness' && !CODES[code] ? readinessReasonLabel(code) : reportNote(code));
  return [...new Set(s.reasons.map(why))];
}

const DOMAINS: Record<string, string> = {
  situation: 'situation',
  vulnerability: 'vulnerability and preparedness',
  evacuation: 'evacuation',
  relief: 'relief',
  damage: 'damage and needs',
};
/** "a", "a and b", "a, b and c". */
const join = (list: string[]) => (list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]);

/** A part of the system with no data comes as a figure with no unit; it is said once, not shown as a figure. */
const isGap = (m: ExecutiveMetric) => m.unit === 'unavailable' && m.metric.endsWith('_source');

/** One line for every part of the system that gave no data, or '' when each gave some. */
export function reportGaps(r: { metrics: ExecutiveMetric[]; dependencies: { domain: string; reason: string }[] }): string {
  const gaps = r.metrics.filter(isGap).map((m) => m.domain);
  const names = [...new Set(gaps)].map((d) => DOMAINS[d] ?? sentence(d).toLowerCase());
  return names.length ? 'No data yet for this disaster from ' + join(names) + '.' : '';
}

export interface ReportFigure {
  key: string;
  label: string;
  validated: string;
  preliminary: string;
  /** "1 barangay", "3 records", or a dash when every record has a figure. */
  missing: string;
}
const amount = (m: ExecutiveMetric): string => {
  if (m.value === null) return 'No data';
  const n = Number(m.value);
  if (!Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER) return m.value;
  return m.unit === 'PHP'
    ? '₱' + n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : n.toLocaleString('en-PH', { maximumFractionDigits: 6 });
};
/**
 * Test matrix F4.10 (24 Dec 2026): "All figures" named in staff words, by the server's figure key ("approved_capacity_people"
 * read "Approved capacity people"). A key not listed here reads as its words with the portal's spelling, and the unit it
 * ends in set apart ("Evaluated centres" → "Evaluated (centers)").
 */
const FIGURE_LABELS: Record<string, string> = {
  approved_capacity_people: 'Places in approved centers',
  capacity_residual_people: 'Places left in approved centers',
  comparable_current_approved_centres: 'Approved centers counted',
  evaluated_centres: 'Centers looked at',
  recorded_present_people: 'People checked in at centers',
  // Matrix S S2.84 (25 Dec 2026): who came to the centers in the report's period, whoever has left since.
  people_checked_in_in_period: 'People checked in during this time',
  families_checked_in_in_period: 'Families checked in during this time',
  recorded_reserved_people: 'Places held for people on their way',
  assisted_none_families: 'Families not helped yet',
  assisted_required_families: 'Families that need help',
  assisted_unknown_families: 'Families whose help is not recorded',
  current_location_checked_families: 'Families whose location was checked',
  current_pickup_checked_families: 'Families whose pick-up point was checked',
};
const keyOf = (v: string) =>
  v
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
export function figureLabel(m: { metric: string; label: string }): string {
  const known = FIGURE_LABELS[keyOf(m.metric)] ?? FIGURE_LABELS[keyOf(m.label)];
  if (known) return known;
  const words = sentence(m.label || m.metric)
    .replace(/\bcentres\b/gi, (w) => (w[0] === 'C' ? 'Centers' : 'centers'))
    .replace(/\bcentre\b/gi, (w) => (w[0] === 'C' ? 'Center' : 'center'));
  // Only a label still in key form ("Assisted none families") has its unit set apart; a written label stays as it is.
  if (m.label && m.label !== sentence(m.metric) && m.label.includes(' ')) return words;
  const unit = /^(.+?) (people|families|centers|records|barangays|households)$/.exec(words);
  return unit ? unit[1] + ' (' + unit[2] + ')' : words;
}

/** One row per figure: what is validated, what is not yet, and how many gave no figure. */
export function reportFigures(metrics: ExecutiveMetric[]): ReportFigure[] {
  const rows = new Map<string, ExecutiveMetric[]>();
  for (const m of metrics) {
    if (isGap(m)) continue;
    const key = JSON.stringify([m.domain, m.metric, m.unit, m.dimensions ?? null]);
    rows.set(key, [...(rows.get(key) ?? []), m]);
  }
  return [...rows].map(([key, group]) => {
    const of = (v: ExecutiveMetric['validation']) => group.find((m) => m.validation === v);
    const shown = (m: ExecutiveMetric | undefined) => (m ? amount(m) : '–');
    const unknown = group.reduce((n, m) => n + m.unknown, 0),
      noun = group[0].domain === 'damage' ? ['barangay', 'barangays'] : ['record', 'records'];
    return {
      key,
      label: figureLabel(group[0]),
      validated: shown(of('Validated')),
      preliminary: shown(of('Preliminary')),
      missing: unknown ? unknown + ' ' + noun[unknown === 1 ? 0 : 1] : '–',
    };
  });
}
/**
 * Each note once, in the order it first appears, without the line reportGaps already says. A report with its own list of
 * sources repeats their reasons as dependencies: sourceNotes says those beside the source.
 */
export function reportNotes(r: {
  metrics: ExecutiveMetric[];
  dependencies: { domain: string; reason: string }[];
  current_sources?: unknown;
}): string[] {
  const gaps = new Set(r.metrics.filter(isGap).map((m) => m.domain));
  return [
    ...new Set([
      ...r.metrics.filter((m) => !isGap(m)).map((m) => reportNote(m.qualification)),
      ...(r.current_sources ? [] : r.dependencies.filter((d) => !gaps.has(d.domain)).map((d) => reportNote(d.reason))),
    ]),
  ];
}
