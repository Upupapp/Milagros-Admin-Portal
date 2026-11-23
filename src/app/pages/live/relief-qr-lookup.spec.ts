import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefQrApi } from '../../core/relief-qr';
import { ReliefPhysicalApi } from '../../core/relief-physical-api';
import { ReliefQrModel } from '../../core/relief-qr-model';
import { ReliefQrLookupPage } from './relief-qr-lookup';

const person = (actions = ['View'], id = 'staff-person'): Person => ({
  id,
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
const cycle = '00000000-0000-4000-8000-0000000000c1';
async function setup(opts: { who?: Person; viewingAs?: string | null; mode?: 'api' | 'local'; query?: string } = {}) {
  const who = opts.who ?? person(),
    current = signal(who),
    signedIn = signal<{ id: string } | null>({ id: who.id }),
    viewingAs = signal<string | null>(opts.viewingAs ?? null),
    scopeFilter = signal(null);
  const lookup = vi.spyOn(ReliefQrModel.prototype, 'lookup').mockResolvedValue(undefined as never);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'sakuna/relief-and-logistics/distribution-lookup', component: ReliefQrLookupPage }]),
      { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter } },
      {
        provide: API_CONFIG,
        useValue: opts.mode === 'local' ? { mode: 'local', baseUrl: null } : { mode: 'api', baseUrl: 'https://api.test/api/v1' },
      },
      { provide: ReliefQrApi, useValue: {} },
      { provide: ReliefPhysicalApi, useValue: {} },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl('/sakuna/relief-and-logistics/distribution-lookup' + (opts.query ?? ''), ReliefQrLookupPage);
  const el = () => harness.routeNativeElement as HTMLElement;
  const render = () => {
    harness.fixture.detectChanges();
    return el().textContent ?? '';
  };
  render();
  return { harness, page, lookup, current, signedIn, render, el };
}

describe('ReliefQrLookupPage', () => {
  afterEach(() => vi.restoreAllMocks());

  it('prefills the program and cycle from the physical record link', async () => {
    const x = await setup({ query: '?program=sample-program&cycle=' + cycle });
    expect(x.page.model.program()).toBe('sample-program');
    expect(x.page.model.cycle()).toBe(cycle);
    expect(x.render()).toContain('Check current request');
  });

  it('caps the prefilled values at the field lengths', async () => {
    const x = await setup({ query: '?program=' + 'p'.repeat(250) + '&cycle=' + cycle + '-extra' });
    expect(x.page.model.program()).toHaveLength(200);
    expect(x.page.model.cycle()).toBe(cycle);
  });

  it('offers no lookup without relief View, while viewing as someone else, or without an API connection', async () => {
    for (const opts of [{ who: person([]) }, { viewingAs: 'other-person' }, { mode: 'local' as const }]) {
      const x = await setup({ ...opts, query: '?program=sample-program' });
      expect(x.render()).toContain('No reference lookup is available here.');
      expect(x.el().querySelector('form')).toBeNull();
      x.page.model.update('reference', 'MLG-RD1.' + cycle);
      x.page.lookup();
      expect(x.lookup).not.toHaveBeenCalled();
      expect(x.page.model.reference()).toBe('');
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
    }
  });

  it('looks up only for an allowed account, and clears the reference and result on request', async () => {
    const x = await setup();
    x.page.model.update('reference', 'MLG-RD1.' + cycle);
    x.page.lookup();
    expect(x.lookup).toHaveBeenCalledOnce();
    x.page.clear();
    expect(x.page.model.reference()).toBe('');
    expect(x.page.model.result()).toBeNull();
  });

  it('drops the typed reference when the signed-in account changes', async () => {
    const x = await setup({ query: '?program=sample-program' });
    x.page.model.update('reference', 'MLG-RD1.' + cycle);
    x.current.set(person(['View'], 'second-person'));
    x.signedIn.set({ id: 'second-person' });
    x.render();
    expect(x.page.model.reference()).toBe('');
    expect(x.page.model.program()).toBe('sample-program');
  });
});
