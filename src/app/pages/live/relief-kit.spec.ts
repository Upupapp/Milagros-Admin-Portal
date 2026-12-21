import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ReliefTabs } from './relief-kit';

function render(inputs: Record<string, unknown>) {
  TestBed.configureTestingModule({ imports: [ReliefTabs], providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(ReliefTabs);
  for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  return { fixture, el, links: (sel: string) => [...el.querySelectorAll<HTMLAnchorElement>(sel)] };
}

@Component({
  imports: [ReliefTabs],
  template: `<app-relief-tabs active="stock"><a inBanner class="btn light" href="#">Receive stock</a><span reliefAside class="aside">Period</span></app-relief-tabs>`,
})
class WithActions {}

describe('the shared relief banner and tabs (owner’s pick A, 17 Dec 2026)', () => {
  it('opens every relief page under one banner, with one row of tabs and the open one marked (no More menu, 21 Dec 2026)', () => {
    const x = render({ active: 'stock' });
    expect(x.el.querySelector('.rmenu, .rpop')).toBeNull();
    expect(x.el.querySelector('app-page-frame h1')!.textContent).toContain('Relief & logistics');
    const tabs = x.links('.rtabs a');
    expect(tabs.map((a) => a.textContent!.trim())).toEqual([
      'Overview',
      'Requests',
      'Hand out',
      'Stock',
      'Operations',
      'Programs & allowances',
    ]);
    expect(tabs.map((a) => a.getAttribute('href'))).toEqual([
      '/sakuna/relief-and-logistics',
      '/sakuna/relief-and-logistics/needs',
      '/sakuna/relief-and-logistics/distribution-lookup',
      '/sakuna/relief-and-logistics/inventory',
      '/sakuna/relief-and-logistics/operations',
      '/sakuna/relief-and-logistics/program-rules',
    ]);
    expect(tabs[3]!.getAttribute('aria-current')).toBe('page');
    // No separate links for Warehouses & items (the bottom of Stock) or New empty batch (offered on Receive stock).
    expect(x.el.textContent).not.toContain('Warehouses & items');
    expect(x.el.textContent).not.toContain('New empty batch');
    expect(x.el.querySelector('.rsub')).toBeNull();
  });

  it('marks Stock for the older Inventory and Ledger pages, and says what each tab is for', () => {
    for (const active of ['inventory', 'ledger']) {
      const x = render({ active });
      expect(x.links('.rtabs a[aria-current="page"]').map((a) => a.textContent!.trim())).toEqual(['Stock']);
      expect(x.el.textContent).toContain('What each warehouse holds, and every change to it.');
      TestBed.resetTestingModule();
    }
    const h = render({ active: 'handoff' });
    expect(h.el.textContent).toContain('Scan a family’s relief QR to hand out what was approved.');
  });

  it('marks Operations and Programs & allowances as tabs of their own', () => {
    for (const [active, label] of [
      ['operations', 'Operations'],
      ['rules', 'Programs & allowances'],
    ]) {
      const x = render({ active, desc: 'Own line.' });
      expect(x.links('.rtabs a[aria-current="page"]').map((a) => a.textContent!.trim())).toEqual([label]);
      expect(x.el.textContent).toContain('Own line.');
      expect(x.el.querySelector('app-page-frame section.banner')!.classList).toContain('steady');
      TestBed.resetTestingModule();
    }
  });

  it('puts the page’s buttons in the banner and its aside at the right of the tabs', () => {
    TestBed.configureTestingModule({ imports: [WithActions], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(WithActions);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-page-frame a.btn.light')!.textContent).toBe('Receive stock');
    expect(el.querySelector('.rtrow .aside')!.textContent).toBe('Period');
  });

  it('shows a count beside a tab', () => {
    const x = render({ active: 'overview', counts: { requests: 3, stock: '1 low' } });
    expect(x.links('.rtabs a').map((a) => [a.firstChild!.textContent!.trim(), a.querySelector('.n')?.textContent ?? ''])).toEqual([
      ['Overview', ''],
      ['Requests', '3'],
      ['Hand out', ''],
      ['Stock', '1 low'],
      ['Operations', ''],
      ['Programs & allowances', ''],
    ]);
  });

  it('leaves out Stock when the server has no stock recording', () => {
    const x = render({ active: 'requests', stock: false });
    expect(x.links('.rtabs a').map((a) => a.textContent!.trim())).toEqual([
      'Overview',
      'Requests',
      'Hand out',
      'Operations',
      'Programs & allowances',
    ]);
  });
});
