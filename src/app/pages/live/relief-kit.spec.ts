import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RELIEF_PAGES, ReliefTabs } from './relief-kit';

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
  it('opens every relief page under one banner, with four tabs and the open one marked', () => {
    const x = render({ active: 'stock' });
    expect(x.el.querySelector('.rmenu button')?.classList.contains('here') ?? false).toBe(false);
    expect(x.el.querySelector('app-page-frame h1')!.textContent).toContain('Relief & logistics');
    const tabs = x.links('.rtabs a');
    expect(tabs.map((a) => a.textContent!.trim())).toEqual(['Overview', 'Requests', 'Stock', 'Hand out']);
    expect(tabs.map((a) => a.getAttribute('href'))).toEqual([
      '/sakuna/relief-and-logistics',
      '/sakuna/relief-and-logistics/needs',
      '/sakuna/relief-and-logistics/inventory',
      '/sakuna/relief-and-logistics/distribution-lookup',
    ]);
    expect(tabs[2]!.getAttribute('aria-current')).toBe('page');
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

  it('marks no tab on a More menu page such as Operations (review run 3, 19 Dec 2026)', () => {
    const x = render({ active: 'none', sub: 'operations', desc: 'Relief operations.' });
    expect(x.links('.rtabs a[aria-current="page"]')).toEqual([]);
    expect(x.links('.rtabs a.on')).toEqual([]);
    expect(x.el.textContent).toContain('Relief operations.');
    // 21 Dec 2026: the More button is marked instead, so one control always shows where the page is.
    const more = x.el.querySelector<HTMLButtonElement>('.rmenu button')!;
    expect(more.classList).toContain('here');
    expect(more.textContent).toContain('(this page is in it)');
    expect(x.el.querySelector('app-page-frame section.banner')!.classList).toContain('steady');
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
      ['Stock', '1 low'],
      ['Hand out', ''],
    ]);
  });

  it('leaves out Stock and its pages when the server has no stock recording', () => {
    const x = render({ active: 'requests', stock: false });
    expect(x.links('.rtabs a').map((a) => a.textContent!.trim())).toEqual(['Overview', 'Requests', 'Hand out']);
    (x.el.querySelector('.rmenu button') as HTMLButtonElement).click();
    x.fixture.detectChanges();
    expect(x.links('.rpop a').map((a) => a.textContent!.trim())).toEqual(['Programs & allowances', 'Operations']);
  });

  it('keeps the other relief pages in one More menu, which closes on Escape or a click outside', () => {
    const x = render({ active: 'requests', sub: 'rules' });
    const button = x.el.querySelector('.rmenu button') as HTMLButtonElement;
    expect(button.textContent!.trim()).toBe('More');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    button.click();
    x.fixture.detectChanges();
    const items = x.links('.rpop a');
    // Flow 3 walk (17 Dec 2026): the catalogue link shows only to someone who can edit it, never in the sample build.
    // Relief plan B6 (18 Dec 2026): New empty batch too.
    expect(items.length).toBe(RELIEF_PAGES.reduce((n, g) => n + g.pages.length, 0) - 2);
    expect(items.find((a) => a.getAttribute('aria-current') === 'page')!.textContent).toContain('Programs & allowances');
    expect(items.some((a) => a.getAttribute('href')!.endsWith('#relief-references'))).toBe(false);
    expect(items.some((a) => a.textContent!.includes('New empty batch'))).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    x.fixture.detectChanges();
    expect(x.el.querySelector('.rpop')).toBeNull();
    button.click();
    x.fixture.detectChanges();
    document.body.click();
    x.fixture.detectChanges();
    expect(x.el.querySelector('.rpop')).toBeNull();
  });
});
