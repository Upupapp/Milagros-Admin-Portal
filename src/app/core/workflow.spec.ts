import { nextSteps, stageOf } from './workflow';

describe('request workflow', () => {
  it('walks a request from review to release', () => {
    let status = 'Pending review';
    const path = [status];
    for (const want of ['Start processing', 'Approve', 'Mark ready for release', 'Release']) {
      const step = nextSteps('dokyu', status).find((s) => s.label === want)!;
      status = step.to;
      path.push(status);
    }
    expect(path).toEqual(['Pending review', 'Processing', 'Approved', 'Ready for release', 'Released']);
    expect(nextSteps('dokyu', 'Released')).toEqual([]);
    expect(nextSteps('tulong', 'Rejected')).toEqual([]);
  });

  it('asks for the right action at each step', () => {
    expect(nextSteps('dokyu', 'Ready for release').map((s) => s.action)).toEqual(['Release']);
    expect(nextSteps('dokyu', 'Processing').map((s) => s.action)).toEqual(['Approve', 'Approve']);
    expect(nextSteps('residents', 'Pending review').every((s) => s.action === 'Verify')).toBe(true);
    expect(nextSteps('sakuna', 'New')[0]).toMatchObject({ action: 'Respond', to: 'Acknowledged' });
  });

  it('places statuses on the timeline', () => {
    expect(stageOf('Waiting requirements')).toBe(1);
    expect(stageOf('Released')).toBe(4);
    expect(stageOf('Rejected')).toBe(-1);
  });
});
