import { describe, it, expect, vi, afterEach } from 'vitest';
import { ScopeRecoveryPrototype } from './scope-recovery-prototype';
function ready(p: ScopeRecoveryPrototype) {
  p.act({ type: 'access' });
  p.act({ type: 'environment' });
  p.act({ type: 'fresh' });
  p.observeScope();
  p.act({ type: 'root' });
  p.act({ type: 'fence' });
  p.act({ type: 'artifact' });
  p.act({ type: 'stage', value: true });
}
const pages: ScopeRecoveryPrototype[] = [];
const page = () => {
  const p = new ScopeRecoveryPrototype();
  pages.push(p);
  return p;
};
afterEach(() => {
  for (const p of pages) p.ngOnDestroy();
  pages.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
});
describe('scope/provenance mock review gates', () => {
  it('starts with transport paused and no automatic request or storage writes', () => {
    const send = vi.spyOn(globalThis, 'fetch'),
      storage = vi.spyOn(Storage.prototype, 'setItem'),
      p = page();
    expect(p.transport).toBe('PAUSED_MOCK_ONLY');
    expect(p.canSimulate()).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(storage).not.toHaveBeenCalled();
  });
  it('requires explicit current fixture grants/scope/provenance/outcomes/freshkeys/stage', () => {
    const p = page();
    ready(p);
    expect(p.scopeFresh()).toBe(true);
    expect(p.canSimulate()).toBe(true);
    expect(p.base().attempts).toBe(0);
  });
  it('does not treat read-only Recover as Close or observed canonical scope', () => {
    const p = page();
    p.scenario('read_only');
    ready(p);
    expect(p.canRead(p.base())).toBe(true);
    expect(p.closeObserved).toBe(false);
    expect(p.scopeFresh()).toBe(false);
    expect(p.base().artifact).toBe('not_reviewed');
    expect(p.canSimulate()).toBe(false);
  });
  it('blocks stale, denied and unavailable observation providers', () => {
    for (const scenario of ['scope_stale', 'scope_denied', 'provider_unavailable'] as const) {
      const p = page();
      p.scenario(scenario);
      ready(p);
      expect(p.scopeFresh()).toBe(false);
      expect(p.canSimulate()).toBe(false);
    }
  });
  it('blocks altered provenance and other pending fresh references', () => {
    for (const scenario of ['invalid_artifact', 'other_pending'] as const) {
      const p = page();
      p.scenario(scenario);
      ready(p);
      expect(p.canSimulate()).toBe(false);
    }
  });
  it('expiry clears consent and provenance without granting another attempt', async () => {
    vi.useFakeTimers();
    const p = page();
    ready(p);
    await vi.advanceTimersByTimeAsync(30001);
    expect(p.scope()).toBe('stale');
    expect(p.base().stageReviewed).toBe(false);
    expect(p.base().artifact).toBe('not_reviewed');
    expect(p.canSimulate()).toBe(false);
  });
  it('requires two independent outcome reads after one simulation', async () => {
    vi.useFakeTimers();
    const p = page();
    ready(p);
    const pending = p.simulate();
    await vi.advanceTimersByTimeAsync(300);
    await pending;
    expect(p.reconciled(p.base())).toBe(false);
    p.act({ type: 'root' });
    expect(p.reconciled(p.base())).toBe(false);
    p.act({ type: 'fence' });
    expect(p.reconciled(p.base())).toBe(true);
    expect(p.canSimulate()).toBe(false);
    expect(p.base().attempts).toBe(1);
  });
  it('lost response never enables retry or claims graph settlement', async () => {
    vi.useFakeTimers();
    const p = page();
    p.scenario('lost_response');
    ready(p);
    const pending = p.simulate();
    await vi.advanceTimersByTimeAsync(300);
    await pending;
    expect(p.base().delivery).toBe('unknown');
    expect(p.canSimulate()).toBe(false);
    expect(p.reconciled(p.base())).toBe(false);
  });
  it('context loss clears private scope and invalidates a late simulation response', async () => {
    vi.useFakeTimers();
    const p = page();
    ready(p);
    const pending = p.simulate();
    p.blur();
    await vi.advanceTimersByTimeAsync(300);
    await pending;
    expect(p.scope()).toBe('not_observed');
    expect(p.privateAccess(p.base())).toBe(false);
    expect(p.base().artifact).toBe('not_reviewed');
    expect(p.base().delivery).toBe('unknown');
  });
  it('one-proof-only and wrong-target scenarios never reconcile', () => {
    for (const scenario of ['root_only', 'fence_only', 'wrong_target'] as const) {
      const p = page();
      p.scenario(scenario);
      ready(p);
      expect(p.reconciled(p.base())).toBe(false);
      expect(p.canSimulate()).toBe(false);
    }
  });
});
