import { readinessStateLabel, readinessActionLabel, readinessReasonLabel } from './centre-readiness-copy';
describe('staff readiness guidance', () => {
  it('labels current, historical and decision lifecycle values without changing their wire codes', () => {
    expect(readinessStateLabel('changes_requested')).toBe('Changes requested');
    expect(readinessStateLabel('approved')).toBe('Approved');
    expect(readinessStateLabel('submitted')).toContain('MDRRMO');
    expect(readinessStateLabel(null)).toBe('No declaration');
    expect(readinessStateLabel('future')).toBe('Status unavailable');
    expect(readinessActionLabel('material')).toBe('Material saved');
    expect(readinessActionLabel('decision')).toBe('Decision recorded');
    expect(readinessActionLabel('future')).toBe('History entry');
  });
  it('gives actionable changes and approval guidance and preserves honest unknown fallback', () => {
    expect(readinessReasonLabel('EXPLICIT_MDRRMO_APPROVAL_REQUIRED')).toContain('MDRRMO approval required');
    expect(readinessReasonLabel('EXPLICIT_MDRRMO_APPROVAL_REQUIRED', 'changes_requested')).toContain('then resubmit');
    expect(readinessReasonLabel('OPENING_NOT_FULLY_RECONCILED')).toContain('all people and reservations');
    const unknown = readinessReasonLabel('FUTURE_NOT_READY');
    expect(unknown).toContain('could not be confirmed');
    expect(unknown).not.toContain('FUTURE_NOT_READY');
  });
});
