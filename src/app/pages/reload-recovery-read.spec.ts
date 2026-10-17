import { TestBed } from '@angular/core/testing';
import { describe, it, expect, vi } from 'vitest';
import { ReloadRecoveryRead } from './reload-recovery-read';
describe('read-only reload recovery', () => {
  it('starts a new component empty without auth, provider or storage writes', () => {
    const fetch = vi.spyOn(globalThis, 'fetch'),
      storage = vi.spyOn(Storage.prototype, 'setItem'),
      provider = vi.fn();
    window.milagrosReadReloadRecoveryObservation = provider;
    try {
      TestBed.configureTestingModule({ imports: [ReloadRecoveryRead] });
      const f = TestBed.createComponent(ReloadRecoveryRead);
      f.detectChanges();
      expect(fetch).not.toHaveBeenCalled();
      expect(storage).not.toHaveBeenCalled();
      expect(provider).not.toHaveBeenCalled();
      expect(f.componentInstance.authAttempted()).toBe(false);
      expect(f.componentInstance.readAttempted()).toBe(false);
      expect(f.componentInstance.observation()).toBeNull();
      f.destroy();
    } finally {
      delete window.milagrosReadReloadRecoveryObservation;
      fetch.mockRestore();
      storage.mockRestore();
    }
  });
  it('requires a fresh authenticated document before any read', async () => {
    const provider = vi.fn();
    window.milagrosReadReloadRecoveryObservation = provider;
    const p = new ReloadRecoveryRead();
    try {
      await p.read();
      expect(provider).not.toHaveBeenCalled();
      expect(p.readAttempted()).toBe(false);
    } finally {
      p.ngOnDestroy();
      delete window.milagrosReadReloadRecoveryObservation;
    }
  });
  it('clears password and private state without rearming this document', () => {
    const p = new ReloadRecoveryRead();
    p.password = 'fixture';
    p.authAttempted.set(true);
    p.readAttempted.set(true);
    p.authenticated.set(true);
    p.offline();
    expect(p.password).toBe('');
    expect(p.authenticated()).toBe(false);
    expect(p.observation()).toBeNull();
    expect(p.authAttempted()).toBe(true);
    expect(p.readAttempted()).toBe(true);
    expect(p.fresh()).toBe('Not observed');
    p.ngOnDestroy();
  });
});
