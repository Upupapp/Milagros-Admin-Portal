import { APP_STATUS_TONE, PHASE_LABELS, RESIDENT_PHASE } from './status';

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
