import { ApiError } from './api-client';
import { failedState, isRefused, readProblem } from './refused-read';

describe('a read that did not come back (live run H2.TGT.2, 25 Dec 2026)', () => {
  const refused = new ApiError(403, 'NO_ACCESS', 'Relief is not in your access'),
    down = new ApiError(503, 'UNAVAILABLE', 'Down');
  it('a refused read is about access, never "Try again"', () => {
    expect(isRefused(refused)).toBe(true);
    expect(failedState(refused)).toEqual({ state: 'denied' });
    expect(readProblem(refused)).toBe('Not in your access.');
    expect(readProblem(refused, 'Couldn’t be read.')).toBe('Not in your access.');
  });
  it('any other failure can be tried again', () => {
    expect(isRefused(down)).toBe(false);
    expect(isRefused(new Error('x'))).toBe(false);
    expect(failedState(down)).toEqual({ state: 'failed' });
    expect(readProblem(down, 'Couldn’t be read.')).toBe('Couldn’t be read.');
  });
});
