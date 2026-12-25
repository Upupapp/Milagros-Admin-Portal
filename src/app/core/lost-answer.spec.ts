import { ApiError } from './api-client';
import { neverArrived, noAnswer } from './lost-answer';

describe('noAnswer (desk checks X2 to X4, 25 Dec 2026)', () => {
  it('is true while the record may have been made, and false once the server said no', () => {
    for (const e of [new ApiError(0, 'NETWORK', ''), new ApiError(408, 'TIMEOUT', ''), new ApiError(503, 'X', ''), new Error('cut off')])
      expect(noAnswer(e)).toBe(true);
    for (const e of [new ApiError(400, 'VALIDATION_FAILED', ''), new ApiError(403, 'NO_ACCESS', ''), new ApiError(409, 'DUPLICATE', '')])
      expect(noAnswer(e)).toBe(false);
  });
});

describe('neverArrived (CI-1, 25 Dec 2026)', () => {
  it('is true only for the one answer that says the server has nothing of it', () => {
    const code = 'ARRIVAL_COMMAND_UNRESOLVED';
    expect(neverArrived(new ApiError(404, code, ''), code)).toBe(true);
    for (const e of [
      new ApiError(404, 'NOT_FOUND', ''),
      new ApiError(403, code, ''),
      new ApiError(401, 'UNAUTHORIZED', ''),
      new ApiError(0, 'NETWORK', ''),
      new ApiError(503, code, ''),
      new Error(code),
    ])
      expect(neverArrived(e, code)).toBe(false);
  });
});
