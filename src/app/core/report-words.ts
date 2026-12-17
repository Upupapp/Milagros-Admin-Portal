import { ExecutiveMetric } from './executive-api';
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
const sentence = (v: string) => {
  const t = v.replace(/_/g, ' ').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : t;
};
export const reportNote = (v: string): string => NOTES.find(([match]) => match.test(v))?.[1] ?? sentence(v);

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
      label: sentence(group[0].label),
      validated: shown(of('Validated')),
      preliminary: shown(of('Preliminary')),
      missing: unknown ? unknown + ' ' + noun[unknown === 1 ? 0 : 1] : '–',
    };
  });
}
/** Each note once, in the order it first appears, without the line reportGaps already says. */
export function reportNotes(r: { metrics: ExecutiveMetric[]; dependencies: { domain: string; reason: string }[] }): string[] {
  const gaps = new Set(r.metrics.filter(isGap).map((m) => m.domain));
  return [
    ...new Set([
      ...r.metrics.filter((m) => !isGap(m)).map((m) => reportNote(m.qualification)),
      ...r.dependencies.filter((d) => !gaps.has(d.domain)).map((d) => reportNote(d.reason)),
    ]),
  ];
}
