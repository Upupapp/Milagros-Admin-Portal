import { TestBed } from '@angular/core/testing';
import { describe, it, expect, vi } from 'vitest';
import { ScopeRecoveryConnected } from './scope-recovery-connected';
describe('connected scope view startup/privacy', () => {
  it('does not automatically call auth, the observation provider or storage', () => {
    const send = vi.spyOn(globalThis, 'fetch'),
      store = vi.spyOn(Storage.prototype, 'setItem'),
      provider = vi.fn();
    window.milagrosReadScopeObservation = provider;
    try {
      TestBed.configureTestingModule({ imports: [ScopeRecoveryConnected] });
      const f = TestBed.createComponent(ScopeRecoveryConnected);
      f.detectChanges();
      expect(send).not.toHaveBeenCalled();
      expect(provider).not.toHaveBeenCalled();
      expect(store).not.toHaveBeenCalled();
      expect(f.componentInstance.materialReady).toBe(false);
      f.destroy();
    } finally {
      delete window.milagrosReadScopeObservation;
      send.mockRestore();
      store.mockRestore();
    }
  });
  it('clears password and private metadata on context loss', () => {
    const p = new ScopeRecoveryConnected();
    p.password = 'fixture-password';
    p.blur();
    expect(p.password).toBe('');
    expect(p.observation()).toBeNull();
    expect(p.provenanceReviewed()).toBe(false);
    expect(p.authenticated()).toBe(false);
    expect(p.fresh()).toBe('Not observed');
    p.ngOnDestroy();
  });
});
