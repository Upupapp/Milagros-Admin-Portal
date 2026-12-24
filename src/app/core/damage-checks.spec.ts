import { describeError, ApiError } from './api-client';
import { damageCountWarnings, damageFieldLabels, damageValueProblems } from './damage-checks';
import { emptyDamageContent, type DamageContent } from './damage-api';

const report = (over: Partial<DamageContent> = {}): DamageContent => ({ ...emptyDamageContent(), ...over });

describe('Matrix G damage report checks', () => {
  it('J22/J24: names the box and how to write it, never a pattern', () => {
    const d = report({ families: 2.5, people: -1, observed_at: '2026-12-25T08:00:00.000Z' });
    d.categories[0] = { ...d.categories[0], estimate_php: '₱1,500' };
    d.needs = [{ description: 'Food packs', quantity: '1,000', unit: 'packs', owner_person_id: 'x', proposed_resource_ref: null }];
    const problems = damageValueProblems(d, Date.parse('2026-12-24T08:00:00.000Z'));
    expect(problems.map((p) => p.box)).toEqual(['families', 'people', 'observed', 'estimate-0', 'need-quantity-0']);
    expect(problems[0].message).toBe('Families affected: enter a whole number up to 10,000,000.');
    expect(problems[2]).toEqual({ box: 'observed', step: 'place', message: 'Date and time can’t be later than now.' });
    expect(problems[3].message).toMatch(/estimate: pesos only, like 1500 or 1500\.50, no ₱ or commas\.$/);
    expect(problems[4].message).toBe('Need 1 quantity: a number like 25 or 2.5, no commas.');
    expect(problems.every((p) => !/[\\^$]/.test(p.message))).toBe(true);
    expect(damageValueProblems(report({ families: 3, people: 12 }))).toEqual([]);
  });

  it('matrix S S7.5 (25 Dec 2026): a date before the disaster began names that day, in Philippine time', () => {
    const now = Date.parse('2026-12-25T12:00:00.000Z'),
      event = { started_on: '2026-12-25', name: 'Sample dry spell' };
    // 24 Dec, 5 PM in Manila: the day before.
    expect(damageValueProblems(report({ observed_at: '2026-12-24T09:00:00.000Z' }), now, event)).toEqual([
      {
        box: 'observed',
        step: 'place',
        message: 'Date and time is before Sample dry spell started (25 Dec 2026). Choose a time on or after that day.',
      },
    ]);
    // 25 Dec, 12:20 AM in Manila is already that day (24 Dec in UTC).
    expect(damageValueProblems(report({ observed_at: '2026-12-24T16:20:00.000Z' }), now, event)).toEqual([]);
    // Without the disaster's first day, nothing is guessed.
    expect(damageValueProblems(report({ observed_at: '2026-12-24T09:00:00.000Z' }), now)).toEqual([]);
    // A later-than-now time says that, not both.
    expect(damageValueProblems(report({ observed_at: '2026-12-26T09:00:00.000Z' }), now, event).map((p) => p.message)).toEqual([
      'Date and time can’t be later than now.',
    ]);
  });

  it('J23: counts that disagree warn, and the ones that agree say nothing', () => {
    expect(damageCountWarnings(report({ families: 10, people: 5 }))).toEqual([
      'People affected (5) is fewer than families affected (10). Every family has at least one person, so check both counts.',
    ]);
    expect(damageCountWarnings(report({ families: 10, houses_total: 40, houses_partial: 10 }))).toEqual([
      'Houses damaged (50) is more than families affected (10). A damaged house usually has a family in it, so check both counts.',
    ]);
    expect(damageCountWarnings(report({ families: 10, people: 40, houses_total: 4 }))).toEqual([]);
    expect(damageCountWarnings(report({ families: null, people: 1 }))).toEqual([]);
  });

  it('J24: a server refusal names the box the person sees', () => {
    const d = report(),
      err = (path: string) =>
        new ApiError(422, 'VALIDATION_FAILED', 'Invalid', [{ path, message: 'Invalid string: must match pattern /^\\d+$/' }]);
    const labels = damageFieldLabels(d);
    expect(describeError(err('/data/needs/1/quantity'), labels)).toContain('Need 2 quantity');
    expect(describeError(err('/data/categories/0/estimate_php'), labels)).toContain('estimate');
    expect(describeError(err('/data/families'), labels)).toContain('Families affected');
    expect(describeError(err('/data/families'), labels)).not.toMatch(/pattern|\^|\$\//);
  });
});
