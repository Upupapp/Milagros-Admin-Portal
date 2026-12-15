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

describe('the shared relief tab row', () => {
  it('shows the five relief tabs, marking the open one', () => {
    const x = render({ active: 'inventory' });
    const tabs = x.links('.rtabs a');
    expect(tabs.map((a) => a.textContent!.trim())).toEqual(['Overview', 'Requests', 'Inventory', 'Handoff', 'Ledger']);
    expect(tabs.map((a) => a.getAttribute('href'))).toEqual([
      '/sakuna/relief-and-logistics',
      '/sakuna/relief-and-logistics/needs',
      '/sakuna/relief-and-logistics/inventory',
      '/sakuna/relief-and-logistics/distribution-lookup',
      '/sakuna/relief-and-logistics/stock-ledger',
    ]);
    expect(tabs[2]!.getAttribute('aria-current')).toBe('page');
    expect(x.el.querySelector('.rsub')).toBeNull();
    expect(x.el.querySelector('.rmenu')).toBeNull();
  });

  it('shows no row of pages under a tab that holds one page (Handoff), 15 Dec 2026', () => {
    const x = render({ active: 'handoff', sub: 'lookup', row: true, menu: true });
    expect(x.el.querySelector('.rsub')).toBeNull();
    expect(x.el.querySelector('.rmenu')).not.toBeNull();
  });

  it('lists the Requests tab’s four pages under it', () => {
    const x = render({ active: 'requests', sub: 'reviews', row: true });
    expect(x.links('.rsub a').map((a) => a.textContent!.trim())).toEqual([
      'Submitted needs',
      'Family drafts',
      'Staff draft reviews',
      'Program rules',
    ]);
    expect(x.links('.rsub a.on').map((a) => a.textContent!.trim())).toEqual(['Staff draft reviews']);
  });

  it('leaves out Inventory and Ledger when the server has no stock recording', () => {
    const x = render({ active: 'requests', stock: false });
    expect(x.links('.rtabs a').map((a) => a.textContent!.trim())).toEqual(['Overview', 'Requests', 'Handoff']);
  });

  it('adds the quieter row of the open tab’s pages', () => {
    const x = render({ active: 'inventory', sub: 'correction', row: true });
    const sub = x.links('.rsub a');
    expect(sub.map((a) => a.textContent!.trim())).toEqual(RELIEF_PAGES.find((g) => g.group === 'inventory')!.pages.map((p) => p.label));
    expect(sub.find((a) => a.classList.contains('on'))!.textContent!.trim()).toBe('Count correction');
    expect(sub.at(-1)!.getAttribute('href')).toBe('/sakuna/relief-and-logistics/inventory#relief-references');
  });

  it('opens one "All relief pages" menu, and closes it on Escape or a click outside', () => {
    const x = render({ active: 'requests', sub: 'drafts', menu: true });
    const button = x.el.querySelector('.rmenu button') as HTMLButtonElement;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    button.click();
    x.fixture.detectChanges();
    const items = x.links('.rpop a');
    expect(items.length).toBe(RELIEF_PAGES.reduce((n, g) => n + g.pages.length, 0));
    expect(items.find((a) => a.getAttribute('aria-current') === 'page')!.textContent).toContain('Family drafts');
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
