import { bareBarangay } from './barangays';
import { DAMAGE_KINDS, damageFilled, damageTotal, type DamageAggregate, type DamageAssessment, type DamageSum } from './damage-api';

/** True when a barangay's name is the one chosen at the top ('ALL' or nothing: every barangay). */
export function inScope(name: string, filter: string | null | undefined): boolean {
  if (!filter || filter === 'ALL') return true;
  return bareBarangay(name).toLowerCase() === bareBarangay(filter).toLowerCase();
}

/**
 * Matrix G M11 (24 Dec 2026): the Summary's totals for the barangays chosen at the top. The server consolidates the whole
 * town; this keeps only the reports it counted (validated and still current) that are in those barangays, and adds up
 * what they say the same way (a blank figure is counted as not recorded, never as 0).
 */
export function aggregateFor(agg: DamageAggregate, rows: DamageAssessment[], keep: (r: DamageAssessment) => boolean): DamageAggregate {
  const counted = new Set(agg.sources.map((s) => s.id));
  const mine = rows.filter((r) => counted.has(r.id) && keep(r)),
    ids = new Set(mine.map((r) => r.id));
  const sum = (key: 'families' | 'people' | 'houses_total' | 'houses_partial'): DamageSum => {
    const known = mine.map((r) => r.data[key]).filter((v): v is number => typeof v === 'number');
    return { known_sum: known.length ? known.reduce((a, b) => a + b, 0) : null, unknown_record_count: mine.length - known.length };
  };
  return {
    ...agg,
    sources: agg.sources.filter((s) => ids.has(s.id)),
    families: sum('families'),
    people: sum('people'),
    houses_total: sum('houses_total'),
    houses_partial: sum('houses_partial'),
    category_estimates: DAMAGE_KINDS.map((kind) => {
      const cats = mine.map((r) => r.data.categories.find((c) => c.kind === kind)).filter((c) => !!c && damageFilled(c));
      const amounts = cats.filter((c) => c!.estimate_php !== null).map((c) => ({ known_sum_php: c!.estimate_php }));
      return { kind, known_sum_php: damageTotal(amounts), unknown_record_count: cats.length - amounts.length };
    }),
    needs: agg.needs.filter((n) => ids.has(n.assessment_id)),
  };
}
