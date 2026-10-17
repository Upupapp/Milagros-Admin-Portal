import { TestBed } from '@angular/core/testing';
import { describe, it, expect, vi } from 'vitest';
import { SessionRecoveryRead } from './session-recovery-read';
describe('standalone connected recovery boundary', () => {
  it('renders without automatic transport and withholds private references', () => {
    const send = vi.spyOn(globalThis, 'fetch');
    TestBed.configureTestingModule({ imports: [SessionRecoveryRead] });
    const f = TestBed.createComponent(SessionRecoveryRead);
    f.detectChanges();
    expect(send).not.toHaveBeenCalled();
    expect(f.nativeElement.textContent).not.toContain('5c33149b-63f9-4250-a858-bc71324df43e');
    f.destroy();
    send.mockRestore();
  });
  it('clears transient password on offline/context loss without storage writes', () => {
    const store = vi.spyOn(Storage.prototype, 'setItem');
    TestBed.configureTestingModule({ imports: [SessionRecoveryRead] });
    const f = TestBed.createComponent(SessionRecoveryRead);
    f.componentInstance.password = 'fixture-password';
    f.componentInstance.offline();
    expect(f.componentInstance.password).toBe('');
    expect(f.componentInstance.authenticated()).toBe(false);
    expect(store).not.toHaveBeenCalled();
    f.destroy();
    store.mockRestore();
  });
});
