import { ApiError } from './api-client';
import { noAnswer } from './lost-answer';

describe('noAnswer (desk checks X2 to X4, 25 Dec 2026)', () => {
  it('is true while the record may have been made, and false once the server said no', () => {
    for (const e of [new ApiError(0, 'NETWORK', ''), new ApiError(408, 'TIMEOUT', ''), new ApiError(503, 'X', ''), new Error('cut off')])
      expect(noAnswer(e)).toBe(true);
    for (const e of [new ApiError(400, 'VALIDATION_FAILED', ''), new ApiError(403, 'NO_ACCESS', ''), new ApiError(409, 'DUPLICATE', '')])
      expect(noAnswer(e)).toBe(false);
  });
});
