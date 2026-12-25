import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ReliefTabs } from './relief-kit';
import { AccessService } from '../../core/access';
import { Clock } from '../../core/clock';
import { CurrentRound } from '../../core/relief-current-round';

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
    // Owner, 22 Dec 2026: no Programs tab; what each family gets is on Operations.
    expect(tabs.map((a) => a.textContent!.trim())).toEqual(['Overview', 'Requests', 'Hand out', 'Inventory', 'Operations']);
    expect(tabs.map((a) => a.getAttribute('href'))).toEqual([
      '/sakuna/relief-and-logistics',
      '/sakuna/relief-and-logistics/needs',
      '/sakuna/relief-and-logistics/distribution-lookup',
      '/sakuna/relief-and-logistics/inventory',
      '/sakuna/relief-and-logistics/operations',
    ]);
    expect(tabs[3]!.getAttribute('aria-current')).toBe('page');
    // No separate links for Warehouses & items (they are Inventory views) or New empty batch (offered on Receive stock).
    expect(x.el.textContent).not.toContain('Warehouses & items');
    expect(x.el.textContent).not.toContain('New empty batch');
    expect(x.el.querySelector('.rsub')).toBeNull();
  });

  it('marks Inventory for the older Inventory and Ledger pages, and says what each tab is for', () => {
    for (const active of ['inventory', 'ledger']) {
      const x = render({ active });
      expect(x.links('.rtabs a[aria-current="page"]').map((a) => a.textContent!.trim())).toEqual(['Inventory']);
      expect(x.el.textContent).toContain('All relief goods in your warehouses.');
      TestBed.resetTestingModule();
    }
    const h = render({ active: 'handoff' });
    expect(h.el.textContent).toContain('Give approved relief to families.');
  });

  it('marks Operations as a tab of its own, and has no Programs tab (owner, 22 Dec 2026)', () => {
    const x = render({ active: 'operations', desc: 'Own line.' });
    expect(x.links('.rtabs a[aria-current="page"]').map((a) => a.textContent!.trim())).toEqual(['Operations']);
    expect(x.el.textContent).toContain('Own line.');
    expect(x.el.querySelector('app-page-frame section.banner')!.classList).toContain('steady');
    expect(x.links('.rtabs a').some((a) => a.textContent!.includes('Programs'))).toBe(false);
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
      ['Inventory', '1 low'],
      ['Operations', ''],
    ]);
  });

  it('leaves out Stock when the server has no stock recording', () => {
    const x = render({ active: 'requests', stock: false });
    expect(x.links('.rtabs a').map((a) => a.textContent!.trim())).toEqual(['Overview', 'Requests', 'Hand out', 'Operations']);
  });

  it('has no second row of Inventory views and no Now giving strip on Inventory (master table, Ella, 22 Dec 2026)', () => {
    const x = render({ active: 'stock' });
    expect(x.el.querySelector('.rparts')).toBeNull();
    expect(x.links('a').some((a) => /Stock levels|Stock movements/.test(a.textContent!))).toBe(false);
    expect(x.el.querySelector('.roundstrip')).toBeNull();
  });
  it('End-to-end run (22 Dec 2026): names only operations still open under Now giving', () => {
    const x = render({ active: 'requests' });
    const row = (label: string, open: boolean) => ({
      program: { key: label, label: 'Sample program ' + label },
      cycleId: 'cycle-' + label,
      label: 'Sample operation ' + label,
      opens_at: '2026-12-01T00:00:00Z',
      closes_at: '2027-12-01T00:00:00Z',
      office_id: 'office',
      open,
      canMove: false,
    });
    TestBed.inject(CurrentRound).rows.set([row('A', true), row('B', false)]);
    x.fixture.detectChanges();
    expect(x.el.textContent).toContain('Now giving: Sample operation A');
    expect(x.el.textContent).not.toContain('Sample operation B');
    TestBed.inject(CurrentRound).rows.set([row('B', false)]);
    x.fixture.detectChanges();
    expect(x.el.textContent).not.toContain('Now giving');
  });
  it('D3 (25 Dec 2026): Hand out, left open all day, keeps asking which operation gives relief now; the other pages ask once', () => {
    for (const [active, more] of [
      ['handoff', 1],
      ['requests', 0],
    ] as const) {
      const now = signal(1),
        who = signal({ id: 'desk', name: 'Sample hand-out staff', role: 'Sample', superAdmin: false, scope: 'lgu', tabs: {} }),
        load = vi.fn().mockResolvedValue(undefined);
      TestBed.configureTestingModule({
        providers: [
          { provide: AccessService, useValue: { current: who, signedIn: who, viewingAs: signal(null), scopeFilter: signal('ALL') } },
          { provide: Clock, useValue: { now, today: signal('2026-12-25'), tick: () => '2026-12-25' } },
          { provide: CurrentRound, useValue: { rows: signal(null), summaries: signal([]), complete: signal(false), load } },
        ],
      });
      const x = render({ active }),
        opened = load.mock.calls.length;
      now.set(2);
      x.fixture.detectChanges();
      expect(load.mock.calls.length - opened).toBe(more);
      // A plain read: `load` itself decides whether its answer is old.
      expect(load.mock.calls.every((c) => !c[0])).toBe(true);
      TestBed.resetTestingModule();
    }
  });
});
