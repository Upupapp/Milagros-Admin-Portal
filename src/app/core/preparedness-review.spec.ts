import { describe, it, expect } from 'vitest';
import { Person } from './access';
import {
  PreparednessReviewStore,
  assessmentErrors,
  canReadAssessment,
  invalidateAssessment,
  prioritizeAssessments,
  assessmentGroup,
} from './preparedness-review';
const staff: Person = {
  id: 'exercise',
  name: 'Exercise',
  role: 'staff',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: { sakuna: { subs: ['barangay-preparedness'], items: { 'Barangay preparedness': ['View', 'Edit'] } } },
};
describe('preparedness evidence boundaries', () => {
  it('prioritizes and filters only assessments within the granted scope', () => {
    const rows = structuredClone(new PreparednessReviewStore().records());
    for (const a of rows) {
      a.risk = a.barangay === 'Bangad' ? 'Moderate' : 'High';
      a.validation = 'Validated';
      a.hazard = 'Exercise';
      a.source = 'Synthetic';
      a.date = '2026-10-14';
      a.method = 'Exercise';
    }
    const actor: Person = { ...staff, scope: ['Bangad', 'Tawad'] };
    const scoped = prioritizeAssessments(rows.filter((a) => canReadAssessment(actor, a)));
    expect(scoped.map((a) => a.barangay)).toEqual(['Tawad', 'Bangad']);
    expect(scoped.filter((a) => a.risk === 'High').map((a) => a.barangay)).toEqual(['Tawad']);
  });
  it('orders validated categories, ties, pending and unknown separately without altering the input', () => {
    const base = new PreparednessReviewStore().records()[0];
    const row = (barangay: string, risk: string, validation: 'Validated' | 'Draft' = 'Validated') => ({
      ...structuredClone(base),
      id: barangay,
      barangay,
      risk,
      validation,
      hazard: 'Exercise',
      source: 'Exercise source',
      date: '2026-10-14',
      method: 'Exercise method',
    });
    const rows = [
      row('Unknown', 'Unassessed'),
      row('Low', 'Low'),
      row('Zeta', 'High'),
      row('Pending', 'High', 'Draft'),
      row('Alpha', 'High'),
      row('Moderate', 'Moderate'),
    ];
    expect(prioritizeAssessments(rows).map((a) => a.barangay)).toEqual(['Alpha', 'Zeta', 'Moderate', 'Low', 'Pending', 'Unknown']);
    expect(rows[0].barangay).toBe('Unknown');
    rows[4].source = '';
    expect(assessmentGroup(rows[4])).toBe('Pending validation');
    expect(prioritizeAssessments(rows.filter((a) => a.risk === 'High')).map((a) => a.barangay)).toEqual(['Zeta', 'Alpha', 'Pending']);
  });
  it('keeps domain ownership independent and invalidates capacity-dependent checks only', () => {
    const before = structuredClone(new PreparednessReviewStore().records()[0]);
    expect(new Set(before.actions.map((a) => a.domain)).size).toBe(5);
    before.actions.forEach((a) => {
      a.owner = 'Exercise owner';
      a.evidence = 'Exercise evidence';
      a.status = 'Complete';
    });
    const after = structuredClone(before);
    after.actions[1].owner = 'Different owner';
    invalidateAssessment(before, after);
    expect(after.actions[1].status).toBe('Open');
    expect(after.actions[0].status).toBe('Complete');
    const capacity = structuredClone(before);
    capacity.capacity = 10;
    invalidateAssessment(before, capacity);
    expect(capacity.actions.find((a) => a.domain === 'Centres')!.status).toBe('Open');
    expect(capacity.actions.find((a) => a.domain === 'Response & transport')!.status).toBe('Complete');
  });
  it('keeps unknown capacity distinct from zero and rejects unsupported validation', () => {
    const a = structuredClone(new PreparednessReviewStore().records()[0]);
    expect(a.capacity).toBeNull();
    a.capacity = 0;
    expect(assessmentErrors(a)).toContain('Provide a source for centre capacity.');
    a.validation = 'Validated';
    expect(assessmentErrors(a).length).toBeGreaterThan(1);
  });
  it('scopes reads/writes and rejects stale versions', () => {
    const s = new PreparednessReviewStore();
    const a = structuredClone(s.records().find((a) => a.barangay === 'Tawad')!);
    expect(canReadAssessment(staff, a)).toBe(true);
    expect(canReadAssessment(staff, s.records()[0])).toBe(false);
    expect(s.save(a, staff)).toBe('saved');
    expect(s.save(a, staff)).toBe('conflict');
    expect(s.save(s.records()[0], staff)).toBe('denied');
  });
  it('requires owner/evidence for completed actions and invalidates stale assessment and action evidence', () => {
    const before = structuredClone(new PreparednessReviewStore().records()[0]);
    before.validation = 'Validated';
    before.actions[0].status = 'Complete';
    expect(assessmentErrors(before).some((e) => e.includes('completion requires'))).toBe(true);
    const after = structuredClone(before);
    after.source = 'Changed source';
    invalidateAssessment(before, after);
    expect(after.validation).toBe('Needs validation');
    expect(after.actions[0].status).toBe('Open');
    const changed = structuredClone(after);
    after.source = before.source;
    invalidateAssessment(changed, after);
    expect(after.validation).toBe('Needs validation');
  });
});
