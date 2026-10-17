import { TestBed } from '@angular/core/testing';
import { describe, it, expect, vi } from 'vitest';
import { environment } from '../../environments/environment';
import { SessionRecoveryPrototype } from './session-recovery-prototype';
function setup() {
  TestBed.configureTestingModule({ imports: [SessionRecoveryPrototype] });
  return TestBed.createComponent(SessionRecoveryPrototype);
}
describe('session-loss recovery presentation boundary', () => {
  it('withholds private reference details until explicit fixture access', () => {
    const f = setup();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Disconnected design prototype');
    expect(f.nativeElement.textContent).toContain('Private references withheld');
    expect(f.nativeElement.textContent).not.toContain('5c33149b-63f9-4250-a858-bc71324df43e');
    f.destroy();
  });
  it('blocks all fixture actions in API mode and never reads or writes browser storage', () => {
    const original = Object.getOwnPropertyDescriptor(environment, 'apiBaseUrl')!;
    Object.defineProperty(environment, 'apiBaseUrl', { value: '/api/v1', configurable: true });
    const read = vi.spyOn(Storage.prototype, 'getItem');
    const write = vi.spyOn(Storage.prototype, 'setItem');
    try {
      const f = setup();
      f.detectChanges();
      f.componentInstance.act({ type: 'access' });
      expect(f.nativeElement.textContent).toContain('Local prototype unavailable in API mode');
      expect(f.componentInstance.state().accessChecked).toBe(false);
      expect(read).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
      f.destroy();
    } finally {
      Object.defineProperty(environment, 'apiBaseUrl', original);
      vi.restoreAllMocks();
    }
  });
});
