import { ApiError } from './api-client';
import { askSaved } from './check-save';

describe('askSaved (review of 25 Dec 2026, no. 1)', () => {
  const none = () => new ApiError(404, 'NOT_FOUND', '');
  it('says "not saved" only when the server has nothing before and after the record was read', async () => {
    const steps: string[] = [];
    const ask = vi.fn(async () => {
      steps.push('ask');
      throw none();
    });
    const read = vi.fn(async () => {
      steps.push('read');
      return 'record';
    });
    expect(await askSaved('NOT_FOUND', ask, read)).toEqual({ saved: null, now: 'record' });
    expect(steps).toEqual(['ask', 'read', 'ask']);
  });
  it('finds a save that came in while the record was read', async () => {
    const ask = vi.fn().mockRejectedValueOnce(none()).mockResolvedValueOnce('receipt');
    expect(await askSaved('NOT_FOUND', ask, async () => 'record')).toEqual({ saved: 'receipt' });
  });
  it('leaves it open on any other answer and on a failed read', async () => {
    for (const e of [new ApiError(403, 'MISSING_ACTION', ''), new ApiError(0, 'NETWORK', ''), new ApiError(404, 'OTHER', '')])
      await expect(
        askSaved(
          'NOT_FOUND',
          async () => Promise.reject(e),
          async () => 'record',
        ),
      ).rejects.toBe(e);
    const lost = new ApiError(0, 'NETWORK', '');
    await expect(
      askSaved(
        'NOT_FOUND',
        async () => Promise.reject(none()),
        async () => Promise.reject(lost),
      ),
    ).rejects.toBe(lost);
  });
});
