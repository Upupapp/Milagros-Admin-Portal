import { describe, expect, it } from 'vitest';
import { fakeBackend } from './fake-api';
import { mostRows, overLimit } from './server-limits';

/** 28 Dec 2026: the overview asked for 50 families on their way where the server gives 20, and no test's server minded. */
describe('the pretend server refuses a page as large as the real one refuses', () => {
  it('knows the most rows of a list, also of one with an id in its address', () => {
    expect(mostRows('/staff/normal-transfer/receiving-inbox')).toBe(20);
    expect(mostRows('/staff/command-incidents')).toBe(50);
    expect(mostRows('/staff/command-incidents/an-id/history')).toBe(50);
    expect(mostRows('/staff/command-context')).toBeUndefined();
    expect(overLimit('/staff/normal-transfer/receiving-inbox', 20)).toBe(false);
    expect(overLimit('/staff/normal-transfer/receiving-inbox', '21')).toBe(true);
    expect(overLimit('/staff/normal-transfer/receiving-inbox', undefined)).toBe(false);
  });
  it('answers 400 to such a call, whatever a test gives for that list', async () => {
    const api = fakeBackend();
    try {
      api.on((c) => (c.path === '/staff/command-incidents' ? { status: 200, body: { items: [], next_cursor: null } } : undefined));
      expect((await fetch(api.base + '/staff/command-incidents?limit=50')).status).toBe(200);
      expect((await fetch(api.base + '/staff/command-incidents?limit=51')).status).toBe(400);
    } finally {
      api.restore();
    }
  });
});
