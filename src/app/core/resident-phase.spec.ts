import { APP_STATUS_TONE, PHASE_LABELS, RESIDENT_PHASE, RESIDENT_REVIEW_OUTCOME, residentView } from './status';

describe('RESIDENT_PHASE (QA, 10 Dec 2026)', () => {
  it('gives every incident phase the status the resident app shows, using only the app’s own labels', () => {
    expect(Object.keys(RESIDENT_PHASE).sort()).toEqual(Object.keys(PHASE_LABELS).sort());
    for (const { status, step } of Object.values(RESIDENT_PHASE)) {
      expect(Object.keys(APP_STATUS_TONE)).toContain(status);
      expect(step.endsWith('.')).toBe(true);
    }
    expect(RESIDENT_PHASE['validated'].status).toBe('Under Review');
    expect(RESIDENT_PHASE['closure_review'].status).toBe('Under Verification');
  });
});

describe('residentView: a report reviewed as not actionable or a duplicate (E2E 11 Dec 2026)', () => {
  it('says what the resident’s app says while the review stands, never "Staff have not checked it yet"', () => {
    expect(residentView('received', 'not_actionable')).toEqual({
      status: 'Under Review',
      step: 'Staff reviewed your report and found nothing a response team can act on, so no team will be sent.',
    });
    expect(residentView('received', 'duplicate')).toEqual({
      status: 'Under Review',
      step: 'Staff reviewed your report and found it is about an incident already reported. It is followed up with that report.',
    });
    expect(Object.keys(APP_STATUS_TONE)).toContain('Under Review');
  });
  it('says no team is sent while its closure is checked, and the closed line once closed, never "The response is finished"', () => {
    expect(residentView('closure_review', 'not_actionable')).toEqual({
      status: 'Under Verification',
      step: 'Staff reviewed your report and are closing it without sending a response team.',
    });
    expect(residentView('closed', 'not_actionable')).toEqual({
      status: 'Completed',
      step: 'Closed. Staff found nothing a response team can act on, so no team was sent.',
    });
    expect(residentView('closed', 'duplicate')!.step).toBe(RESIDENT_REVIEW_OUTCOME.duplicate.closed);
    expect(residentView('closure_review', 'duplicate')!.step).not.toContain('response is finished');
  });
  it('keeps the phase’s own line for a validated decision, no decision, or an unknown phase', () => {
    expect(residentView('received', 'validate')).toEqual(RESIDENT_PHASE['received']);
    expect(residentView('received', null)).toEqual(RESIDENT_PHASE['received']);
    expect(residentView('responding', 'not_actionable')).toEqual(RESIDENT_PHASE['responding']);
    expect(residentView('unknown_phase', 'not_actionable')).toBeNull();
  });
});
