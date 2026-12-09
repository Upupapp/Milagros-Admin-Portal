import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { signal, Type } from '@angular/core';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { LiveSyntheticArrival } from './synthetic-arrival';
import { LiveSyntheticCheckout } from './synthetic-checkout';
import { AccessService } from '../../core/access';
import { SyntheticArrivalApi } from '../../core/synthetic-arrival-api';
import { SyntheticCheckoutApi } from '../../core/synthetic-checkout-api';

/** Round 5 practice layouts (owner's picks B, 8 Dec 2026): the session panel, the switch over the steps, and saved references as rows. */
function mount<T>(cmp: Type<T>, view: string) {
  TestBed.configureTestingModule({
    imports: [cmp],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ view })) } },
      {
        provide: AccessService,
        useValue: { signedIn: signal(true), current: signal({ id: 'fixture' }), viewingAs: signal(null), scopeFilter: signal('fixture') },
      },
      { provide: SyntheticArrivalApi, useValue: { context: vi.fn(), command: vi.fn(), outcome: vi.fn() } },
      { provide: SyntheticCheckoutApi, useValue: { context: vi.fn(), command: vi.fn() } },
    ],
  });
  const f = TestBed.createComponent(cmp);
  f.detectChanges();
  return f;
}
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('practice pages: session panel and steps', () => {
  afterEach(() => vi.restoreAllMocks());
  it('Sample arrival: the session panel, the Arrival / My results switch and the three steps greyed until a family is read', () => {
    const f = mount(LiveSyntheticArrival, 'arrival');
    const el: HTMLElement = f.nativeElement;
    expect(text(el.querySelector('.schip'))).toContain('Sample arrival — no real evacuation movement');
    const side = text(el.querySelector('aside.side'));
    for (const s of ['Read current arrival access', 'Existing registered family', 'Sample test controls']) expect(side).toContain(s);
    expect([...el.querySelectorAll('.seg a')].map(text)).toEqual(['Arrival', 'My results']);
    const steps = [...el.querySelectorAll('.steps li')];
    expect(steps).toHaveLength(3);
    for (const b of el.querySelectorAll<HTMLButtonElement>('.steps button')) expect(b.disabled).toBe(true);
    expect(text(el)).toContain('What is withheld');
    // The switch is off and disabled until the context grants a sample action.
    const sw = el.querySelector<HTMLInputElement>('.switch input');
    expect(sw === null || sw.disabled).toBe(true);
    f.destroy();
  });
  it('Sample arrival My results: each saved reference is a row with its own Check result and Close; Close is greyed once the result is known', () => {
    const f = mount(LiveSyntheticArrival, 'outcome');
    const c = f.componentInstance as LiveSyntheticArrival;
    const refs = [
      { kind: 'prepare', uuid: 'u-known' },
      { kind: 'arrive', uuid: 'u-open' },
    ];
    vi.spyOn(c.model, 'references').mockReturnValue(refs as never);
    vi.spyOn(c.model, 'resolvedUuid').mockImplementation((u: string) => u === 'u-known');
    vi.spyOn(c.model, 'canFence').mockImplementation((u?: string) => u === 'u-open');
    vi.spyOn(c.model, 'action').mockReturnValue(true);
    c.armed.set(true);
    f.detectChanges();
    const rows = [...f.nativeElement.querySelectorAll('table.tbl tbody tr')] as HTMLTableRowElement[];
    expect(rows).toHaveLength(2);
    expect(text(rows[0])).toContain('Original known');
    expect(text(rows[1])).toContain('Unresolved');
    const buttons = (r: HTMLTableRowElement) => [...r.querySelectorAll('button')] as HTMLButtonElement[];
    expect(buttons(rows[0]).map(text)).toEqual(['Check result', 'Close with a new reference']);
    expect(buttons(rows[0])[1].disabled).toBe(true);
    expect(buttons(rows[1])[1].disabled).toBe(false);
    const recover = vi.spyOn(c.model, 'recover').mockResolvedValue();
    buttons(rows[1])[0].click();
    expect(recover).toHaveBeenCalledWith('u-open');
    expect(c.model.recoveryTarget).toBe('u-open');
    const fence = vi.spyOn(c.model, 'fence').mockResolvedValue();
    buttons(rows[1])[1].click();
    expect(fence).toHaveBeenCalledOnce();
    expect(text(f.nativeElement)).toContain('Look up a result you already have');
    f.destroy();
  });
  it('Sample arrival My results without saved references says so', () => {
    const f = mount(LiveSyntheticArrival, 'outcome');
    expect(text(f.nativeElement.querySelector('table.tbl tbody'))).toBe('No saved references in this browser.');
    f.destroy();
  });
  it('Sample checkout: the browser check sits in the session panel and keeps its rules behind an "i"', () => {
    const f = mount(LiveSyntheticCheckout, 'checkout');
    const c = f.componentInstance as LiveSyntheticCheckout;
    const side: HTMLElement = f.nativeElement.querySelector('aside.side');
    expect(text(side)).toContain('This browser');
    expect(text(side)).toContain('Not checked yet');
    expect(text(side)).toContain('not certified clean');
    const check = [...side.querySelectorAll('button')].find((b) => text(b) === 'Check this browser')!;
    check.click();
    f.detectChanges();
    expect(c.profileKeys()).not.toBe('not_observed');
    expect(text(side)).toContain('Check again');
    expect([...f.nativeElement.querySelectorAll('.seg a')].map(text)).toEqual(['Checkout', 'My results and the current family']);
    expect(f.nativeElement.querySelectorAll('.steps li')).toHaveLength(3);
    f.destroy();
  });
});
