import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { describe, it, expect, vi } from 'vitest';
import { CheckoutPrototype } from './checkout-prototype';
import { environment } from '../../environments/environment';
function setup() {
  TestBed.configureTestingModule({
    imports: [CheckoutPrototype],
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: { paramMap: of(convertToParamMap({ view: 'checkout' })) },
      },
    ],
  });
  return TestBed.createComponent(CheckoutPrototype);
}
describe('checkout local screen boundaries', () => {
  it('cannot instantiate fixture or read storage in API mode', () => {
    const d = Object.getOwnPropertyDescriptor(environment, 'apiBaseUrl')!;
    Object.defineProperty(environment, 'apiBaseUrl', { value: '/api/v1', configurable: true });
    try {
      const read = vi.spyOn(Storage.prototype, 'getItem');
      const f = setup();
      f.detectChanges();
      expect(f.componentInstance.model).toBeNull();
      expect(read).not.toHaveBeenCalled();
      expect(f.nativeElement.textContent).toContain('Local prototype unavailable in API mode');
    } finally {
      Object.defineProperty(environment, 'apiBaseUrl', d);
      vi.restoreAllMocks();
    }
  });
  it('presents synthetic boundary and clears private RAM on blur', () => {
    const f = setup();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain(
      'Synthetic checkout prototype — no real departure recorded',
    );
    const m = f.componentInstance.model!;
    m.read();
    m.details.destination = 'PRIVATE';
    f.componentInstance.blur();
    expect(m.details.destination).toBe('');
    expect(m.current()).toBeNull();
    f.destroy();
  });
});
