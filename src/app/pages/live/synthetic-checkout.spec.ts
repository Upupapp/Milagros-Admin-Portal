import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { signal } from '@angular/core';
import { describe, it, expect, vi } from 'vitest';
import { LiveSyntheticCheckout } from './synthetic-checkout';
import { AccessService } from '../../core/access';
import { SyntheticCheckoutApi } from '../../core/synthetic-checkout-api';
function setup() {
  const access = {
    signedIn: signal(true),
    current: signal({ id: 'fixture' }),
    viewingAs: signal(null),
    scopeFilter: signal('fixture'),
  };
  TestBed.configureTestingModule({
    imports: [LiveSyntheticCheckout],
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: { paramMap: of(convertToParamMap({ view: 'checkout' })) },
      },
      { provide: AccessService, useValue: access },
      { provide: SyntheticCheckoutApi, useValue: { context: vi.fn(), command: vi.fn() } },
    ],
  });
  const f = TestBed.createComponent(LiveSyntheticCheckout);
  f.detectChanges();
  return { f, access, c: f.componentInstance };
}
describe('connected checkout gate and private context', () => {
  it('initial connected screen has paused forwarding and no fixture policy controls', () => {
    const { f, c } = setup();
    expect(c.armed()).toBe(false);
    expect(c.model.target.commandsReleased).toBe(false);
    expect(f.nativeElement.textContent).toContain('GET-only connected screen review');
    expect(f.nativeElement.textContent).not.toContain('Dependency scenario');
    const send = vi.spyOn(c.model, 'save').mockResolvedValue();
    c.command('save');
    expect(send).not.toHaveBeenCalled();
    f.destroy();
  });
  it('offline clears explicit private source and destination and resets opt-in', () => {
    const { f, c } = setup();
    c.armed.set(true);
    c.model.manualSource = 'PRIVATE';
    c.model.destination.detail = 'PRIVATE';
    c.model.followUp.detail = 'PRIVATE';
    c.offline();
    expect(c.armed()).toBe(false);
    expect(c.model.manualSource).toBe('');
    expect(c.model.destination.detail).toBe('');
    expect(c.model.followUp.detail).toBe('');
    f.destroy();
  });
  it('scope change clears private form without automatically reading or sending', () => {
    const { f, c, access } = setup();
    c.armed.set(true);
    c.model.manualSource = 'PRIVATE';
    access.scopeFilter.set('different');
    f.detectChanges();
    expect(c.armed()).toBe(false);
    expect(c.model.manualSource).toBe('');
    expect(c.model.context()).toBeNull();
    f.destroy();
  });
});
