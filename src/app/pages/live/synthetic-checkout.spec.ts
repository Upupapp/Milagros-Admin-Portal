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
  it('starts with an unobserved profile and keeps lost storage separate from prior server reconciliation', () => {
    const { f, c } = setup();
    expect(c.profileKeys()).toBe('not_observed');
    expect(f.nativeElement.textContent).toContain('old browser');
    expect(f.nativeElement.textContent).toContain('not certified clean');
    expect(f.nativeElement.textContent).toContain('named server records only');
    const send = vi.spyOn(c.model, 'observe').mockResolvedValue();
    c.armed.set(true);
    c.command('observe');
    expect(send).not.toHaveBeenCalled();
    f.destroy();
  });
  it('an explicit profile scan observes key names only and does not clear or read a present value', () => {
    const { f, c } = setup();
    const key = 'milagros-s06c.remote.profile-test';
    sessionStorage.setItem(key, 'PRESERVED_TEST_VALUE');
    const get = vi.spyOn(Storage.prototype, 'getItem');
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    const set = vi.spyOn(Storage.prototype, 'setItem');
    c.armed.set(true);
    c.observeProfileKeys();
    expect(c.profileKeys()).toBe('present');
    expect(c.armed()).toBe(false);
    expect(get).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    expect(sessionStorage.getItem(key)).toBe('PRESERVED_TEST_VALUE');
    sessionStorage.removeItem(key);
    f.destroy();
  });
  it('a clear profile check resets opt-in and does not itself authorize an operation', () => {
    const { f, c } = setup();
    const send = vi.spyOn(c.model, 'checkout').mockResolvedValue();
    c.armed.set(true);
    c.observeProfileKeys();
    expect(c.profileKeys()).toBe('none');
    expect(c.armed()).toBe(false);
    c.command('checkout');
    expect(send).not.toHaveBeenCalled();
    c.readAccess();
    expect(c.profileKeys()).toBe('not_observed');
    f.destroy();
  });
  it('storage enumeration failure withholds new operations but preserves the existing recovery path', () => {
    const { f, c } = setup();
    const key = vi.spyOn(Storage.prototype, 'key').mockImplementation(() => { throw Error('denied'); });
    sessionStorage.setItem('profile-enumeration-test', 'synthetic');
    c.observeProfileKeys();
    expect(c.profileKeys()).toBe('unavailable');
    const positive = vi.spyOn(c.model, 'save').mockResolvedValue();
    const recover = vi.spyOn(c.model, 'fence').mockResolvedValue();
    c.armed.set(true);
    c.command('save');
    c.command('fence');
    expect(positive).not.toHaveBeenCalled();
    expect(recover).toHaveBeenCalledOnce();
    key.mockRestore();
    sessionStorage.removeItem('profile-enumeration-test');
    f.destroy();
  });
  it('explicitly re-reading protocol access resets the opt-in before the read', () => {
    const { f, c } = setup();
    c.armed.set(true);
    const read = vi.spyOn(c.model, 'readAccess').mockResolvedValue();
    c.readAccess();
    expect(c.armed()).toBe(false);
    expect(read).toHaveBeenCalledOnce();
    f.destroy();
  });
  it('initial connected screen has paused forwarding and no fixture policy controls', () => {
    const { f, c } = setup();
    expect(c.armed()).toBe(false);
    expect(c.model.target.commandsReleased).toBe(true);
    expect(f.nativeElement.textContent).toContain('Explicit synthetic test-stage opt-in');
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
