import { aggregateFor, inScope } from './damage-scope';
import { emptyDamageContent, type DamageAggregate, type DamageAssessment } from './damage-api';

const row = (id: string, barangay: string, families: number | null): DamageAssessment =>
  ({ id, barangay, status: 'validated', data: { ...emptyDamageContent(), families, houses_total: 2 } }) as DamageAssessment;

describe('Matrix G M11 damage scope', () => {
  it('matches the barangay chosen at the top with or without the word Barangay', () => {
    expect(inScope('Synthetic A', 'ALL')).toBe(true);
    expect(inScope('Synthetic A', 'Barangay synthetic a')).toBe(true);
    expect(inScope('Synthetic B', 'Synthetic A')).toBe(false);
  });

  it('keeps only the counted reports from the chosen barangays in the Summary totals', () => {
    const none = { known_sum: null, unknown_record_count: 0 };
    const agg: DamageAggregate = {
      event_id: 'ev',
      cutoff: '',
      sources: ['a', 'b'].map((id) => ({ id, version: 1, content_revision: 1 })),
      excluded_count: 0,
      families: { known_sum: 20, unknown_record_count: 0 },
      people: none,
      houses_total: none,
      houses_partial: none,
      unique_identified_families: 0,
      unique_identified_people: 0,
      deduplicated_totals_complete: false,
      category_estimates: [],
      economic_loss_total: null,
      needs: [
        {
          description: 'Food packs',
          quantity: '5',
          unit: 'packs',
          owner_person_id: 'x',
          proposed_resource_ref: null,
          assessment_id: 'a',
          verified: false,
        },
        {
          description: 'Food packs',
          quantity: '9',
          unit: 'packs',
          owner_person_id: 'x',
          proposed_resource_ref: null,
          assessment_id: 'b',
          verified: false,
        },
      ],
    };
    // 'c' is not counted (not validated or not current), so it stays out even in the chosen barangay.
    const rows = [row('a', 'Synthetic A', 12), row('b', 'Synthetic B', 8), row('c', 'Synthetic A', 99)];
    const s = aggregateFor(agg, rows, (r) => inScope(r.barangay, 'Synthetic A'));
    expect(s.sources.map((x) => x.id)).toEqual(['a']);
    expect(s.families).toEqual({ known_sum: 12, unknown_record_count: 0 });
    expect(s.houses_total.known_sum).toBe(2);
    expect(s.people).toEqual({ known_sum: null, unknown_record_count: 1 });
    expect(s.needs.map((n) => n.quantity)).toEqual(['5']);
  });
});
