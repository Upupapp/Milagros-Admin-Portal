import { TestBed } from '@angular/core/testing';
import { describe, it, expect, vi } from 'vitest';
import { PreservedFenceCommand } from './preserved-fence-command';
describe('preserved fence command startup and privacy', () => {
  it('never signs in, calls providers or sends a command on construction', () => {
    const fetch = vi.spyOn(globalThis, 'fetch'),
      store = vi.spyOn(Storage.prototype, 'setItem');
    const preflight = vi.fn(),
      reconcile = vi.fn();
    window.milagrosReadFencePreflightObservation = preflight;
    window.milagrosReadFenceReconciliation = reconcile;
    try {
      TestBed.configureTestingModule({ imports: [PreservedFenceCommand] });
      const f = TestBed.createComponent(PreservedFenceCommand);
      f.detectChanges();
      expect(fetch).not.toHaveBeenCalled();
      expect(store).not.toHaveBeenCalled();
      expect(preflight).not.toHaveBeenCalled();
      expect(reconcile).not.toHaveBeenCalled();
      expect(f.componentInstance.ready).toBe(false);
      f.destroy();
    } finally {
      delete window.milagrosReadFencePreflightObservation;
      delete window.milagrosReadFenceReconciliation;
      fetch.mockRestore();
      store.mockRestore();
    }
  });
  it('withholds direct submit/reconciliation without a valid session and preflight', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch'),
      p = new PreservedFenceCommand();
    try {
      await p.submit();
      await p.reconcile();
      expect(p.attempts()).toBe(0);
      expect(p.delivery()).toBe('not_sent');
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      p.ngOnDestroy();
      fetch.mockRestore();
    }
  });
  it('clears all private presentation and intent while retaining an admitted attempt', () => {
    const p = new PreservedFenceCommand();
    p.password = 'fixture';
    p.attempts.set(1);
    p.delivery.set('pending');
    p.intent.set(true);
    p.provenanceReviewed.set(true);
    p.authenticated.set(true);
    p.offline();
    expect(p.password).toBe('');
    expect(p.observation).toBeNull();
    expect(p.intent()).toBe(false);
    expect(p.provenanceReviewed()).toBe(false);
    expect(p.authenticated()).toBe(false);
    expect(p.attempts()).toBe(1);
    expect(p.delivery()).toBe('uncertain');
    expect(p.ready).toBe(false);
    p.ngOnDestroy();
  });
});
