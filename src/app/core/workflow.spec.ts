import { nextSteps, stageOf } from './workflow';

describe('request workflow', () => {
  it('walks a request from review to release', () => {
    let status = 'Pending Review';
    const path = [status];
    for (const want of ['Start verification', 'Approve', 'Mark to release', 'Release']) {
      const step = nextSteps('dokyu', status).find((s) => s.label === want)!;
      status = step.to;
      path.push(status);
    }
    expect(path).toEqual(['Pending Review', 'Under Verification', 'Approved', 'Mark to Release', 'Released']);
    expect(nextSteps('dokyu', 'Released')).toEqual([]);
    expect(nextSteps('tulong', 'Rejected')).toEqual([]);
    // Kim, 28 Dec 2026: before approval it is rejected, after it the approval is withdrawn; the status is Rejected either way.
    for (const s of ['Submitted', 'Under Verification', 'Under Review'])
      expect(nextSteps('dokyu', s).find((x) => x.to === 'Rejected')?.label).toBe('Reject');
    for (const s of ['Approved', 'Mark to Release'])
      expect(nextSteps('dokyu', s).find((x) => x.to === 'Rejected')?.label).toBe('Withdraw approval');
    expect(nextSteps('dokyu', 'Released')).toEqual([]);
  });

  it('asks for the right action at each step', () => {
    // An approved request can still be rejected: never paid, never claimed, or approved by mistake.
    expect(nextSteps('dokyu', 'Mark to Release').map((s) => s.action)).toEqual(['Release', 'Approve']);
    expect(nextSteps('dokyu', 'Under Review').map((s) => s.label)).toEqual(['Resident resubmitted', 'Flag a requirement', 'Reject']);
    expect(nextSteps('dokyu', 'Under Verification').map((s) => s.action)).toEqual(['Approve', 'Process', 'Approve']);
    // A flagged requirement waits for the resident, as in the app.
    expect(nextSteps('dokyu', 'Under Verification').find((s) => s.label === 'Flag a requirement')!.to).toBe('Under Review');
    expect(nextSteps('dokyu', 'Under Review')[0]).toMatchObject({ label: 'Resident resubmitted', to: 'Resubmitted' });
    expect(nextSteps('residents', 'Pending Review').every((s) => s.action === 'Verify')).toBe(true);
    expect(nextSteps('sakuna', 'New')[0]).toMatchObject({ action: 'Respond', to: 'Acknowledged' });
  });

  it('places statuses on the timeline', () => {
    expect(stageOf('Under Review')).toBe(1);
    expect(stageOf('Released')).toBe(4);
    expect(stageOf('Rejected')).toBe(-1);
  });
});
