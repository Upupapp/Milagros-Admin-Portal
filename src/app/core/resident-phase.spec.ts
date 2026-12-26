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

describe('residentView: what the app says under Submitted (edge check U4, 25 Dec 2026)', () => {
  const step = (more: Parameters<typeof residentView>[2], outcome: string | null = null) => residentView('received', outcome, more);
  const seenAt = '2026-12-14T02:42:00Z';
  it('says when staff first opened the report, in Manila time, once the server gives the time', () => {
    expect(step({ updates: ['received'], seenAt, opened: true })).toEqual({
      status: 'Submitted',
      step: 'Seen by the MDRRMO on 14 Dec 2026, 10:42 AM. Staff have not checked it yet.',
    });
  });
  it('says it was seen, without a time, on a server that doesn’t give one; not seen when the server says nobody opened it', () => {
    expect(step({ opened: true })!.step).toBe('Seen by the MDRRMO. Staff have not checked it yet.');
    expect(step({ seenAt: null, opened: true })!.step).toBe('Report received. Staff have not checked it yet.');
    expect(step({ opened: false })!.step).toBe('Report received. Staff have not checked it yet.');
    expect(step({})).toEqual(RESIDENT_PHASE['received']);
  });
  it('says a report sent back after it had moved on is back in the queue, seen or not', () => {
    const back = 'Your report is back in the MDRRMO queue for another look.';
    expect(step({ updates: ['received', 'validated', 'closed', 'received'], seenAt, opened: true })!.step).toBe(back);
    expect(step({ updates: ['received', 'legacy_closed', 'received'] })!.step).toBe(back);
  });
  it('keeps what staff found in a review, and every later phase’s own line', () => {
    const more = { updates: ['received', 'validated', 'received'], seenAt, opened: true };
    expect(step(more, 'duplicate')!.step).toBe(RESIDENT_REVIEW_OUTCOME.duplicate.review);
    expect(residentView('validated', 'validate', more)).toEqual(RESIDENT_PHASE['validated']);
    expect(residentView('closed', null, more)).toEqual(RESIDENT_PHASE['closed']);
  });
});
