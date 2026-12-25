import { readinessStateLabel, readinessActionLabel, readinessReasonLabel } from './centre-readiness-copy';
describe('staff readiness guidance', () => {
  it('labels current, historical and decision lifecycle values without changing their wire codes', () => {
    expect(readinessStateLabel('changes_requested')).toBe('Changes requested');
    expect(readinessStateLabel('approved')).toBe('Approved');
    expect(readinessStateLabel('submitted')).toContain('MDRRMO');
    expect(readinessStateLabel(null)).toBe('No declaration');
    expect(readinessStateLabel('future')).toBe('Status unavailable');
    expect(readinessActionLabel('material')).toBe('Readiness details saved');
    expect(readinessActionLabel('decision')).toBe('Decision recorded');
    expect(readinessActionLabel('future')).toBe('History entry');
  });
  it('gives actionable changes and approval guidance and preserves honest unknown fallback', () => {
    expect(readinessReasonLabel('EXPLICIT_MDRRMO_APPROVAL_REQUIRED')).toContain('MDRRMO approval required');
    expect(readinessReasonLabel('EXPLICIT_MDRRMO_APPROVAL_REQUIRED', 'changes_requested')).toContain('then send it for approval again');
    expect(readinessReasonLabel('OPENING_NOT_FULLY_RECONCILED')).toContain('all people and reservations');
    // E2E 10 Dec 2026: after a save or a submission the reasons say what comes next, not "submit a new revision".
    expect(readinessReasonLabel('EXPLICIT_MDRRMO_APPROVAL_REQUIRED', 'submitted')).toBe('Submitted. Waiting for the MDRRMO decision.');
    expect(readinessReasonLabel('EXPLICIT_MDRRMO_APPROVAL_REQUIRED', 'draft')).toContain('hasn’t been sent yet');
    for (const state of ['draft', 'submitted']) {
      expect(readinessReasonLabel('APPROVED_MATERIAL_CHANGED', state)).toBe(
        'The earlier approval no longer applies: newer details were saved.',
      );
      expect(readinessReasonLabel('APPROVED_MATERIAL_CHANGED', state)).not.toContain('send them for approval again');
    }
    expect(readinessReasonLabel('APPROVED_MATERIAL_CHANGED', 'approved')).toContain('send them for approval again');
    // The newer server's refusals this page has no words of its own for read as in every other message (D1, 25 Dec 2026).
    expect(readinessReasonLabel('READINESS_SELF_DECISION')).toBe(
      'You sent this center for approval, so another approver decides it. You can still save a new revision.',
    );
    expect(readinessReasonLabel('READINESS_DESIGNATION_CHANGED')).toContain('Ask the Super Admin');
    const unknown = readinessReasonLabel('FUTURE_NOT_READY');
    expect(unknown).toContain('could not be confirmed');
    expect(unknown).not.toContain('FUTURE_NOT_READY');
  });
  // Live test D1.19/D1.21/D3.0 (24 Dec 2026): "opening reconciliation", "source bindings", "reconcile a new generation".
  it('words the reasons a person reads without office terms, naming the page’s own choices', () => {
    for (const code of [
      'READINESS_NOT_APPLICABLE',
      'READINESS_OPENING_EXISTS',
      'READINESS_OPENING_UNKNOWN',
      'READINESS_RECONCILIATION_REQUIRED',
      'EVIDENCE_NOT_CURRENT',
      'EVIDENCE_BINDING_CHANGED',
      'OPENING_NOT_FULLY_RECONCILED',
      'OPENING_GENERATION_CHANGED',
      'EXPLICIT_MDRRMO_APPROVAL_REQUIRED',
      'ROOM_SUPPORT_REVIEW_REQUIRED',
    ])
      expect(readinessReasonLabel(code)).not.toMatch(/reconcil|generation|binding|explicit|designated|could not be confirmed/i);
    expect(readinessReasonLabel('READINESS_OPENING_EXISTS')).toContain('“Keep the opening count on record”');
    expect(readinessReasonLabel('SOURCE_NOT_EFFECTIVE')).toContain('Applies from');
  });
});
