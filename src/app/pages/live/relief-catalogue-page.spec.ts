import { TestBed } from '@angular/core/testing';
import { Component, input, output } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { ReliefCataloguePage } from './relief-catalogue-page';
import { ReliefTabs } from './relief-kit';
import { ReliefReferencesPanel, type ReferenceOpen } from './relief-references';

@Component({ selector: 'app-relief-tabs', template: '<p class="tabs-stub">{{ active() }} · {{ desc() }}</p>' })
class TabsStub {
  readonly active = input('');
  readonly desc = input('');
}
@Component({ selector: 'app-relief-references', template: '<p class="list-stub">{{ only() }} · {{ open()?.op ?? "" }}</p>' })
class ListStub {
  readonly only = input<string | null>(null);
  readonly open = input<ReferenceOpen | null>(null);
  readonly changed = output<{ kind: string; id: string; needsAssignment: boolean }>();
}

function render(kind: string, query: Record<string, string> = {}) {
  TestBed.configureTestingModule({
    imports: [ReliefCataloguePage],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { data: { kind }, queryParamMap: convertToParamMap(query) } } },
    ],
  });
  TestBed.overrideComponent(ReliefCataloguePage, {
    remove: { imports: [ReliefTabs, ReliefReferencesPanel] },
    add: { imports: [TabsStub, ListStub] },
  });
  const fixture = TestBed.createComponent(ReliefCataloguePage);
  fixture.detectChanges();
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const went = () => navigate.mock.calls.map((c) => String(c[0]));
  return { el: fixture.nativeElement as HTMLElement, page: fixture.componentInstance, went };
}

describe('All warehouses and All items pages (Ella’s redesign, 21 Dec 2026; master table, 22 Dec 2026)', () => {
  afterEach(() => vi.restoreAllMocks());
  it('opens the warehouse list under Inventory, with no row of Inventory views, and says a warehouse comes before stock', () => {
    const { el } = render('warehouse');
    expect(el.querySelector('.tabs-stub')!.textContent).toBe(
      'stock · Where relief goods are kept. Add a warehouse before stock can go into it.',
    );
    expect(el.querySelector('.list-stub')!.textContent!.trim()).toBe('warehouse ·');
  });

  it('opens the item list and says an item adds no stock', () => {
    const { el } = render('item');
    expect(el.querySelector('.tabs-stub')!.textContent).toContain('Adding an item adds no stock');
    expect(el.querySelector('.list-stub')!.textContent!.trim()).toBe('item ·');
  });

  it('opens New warehouse with its form, and after saving returns to the table on that warehouse’s row', () => {
    const { el, page, went } = render('warehouse', { new: '1' });
    expect(el.querySelector('.list-stub')!.textContent).toContain('new');
    page.saved({ kind: 'warehouse', id: 'w9', needsAssignment: false });
    expect(went()).toEqual(['/sakuna/relief-and-logistics/inventory?warehouse=w9']);
  });

  it('stays when a new warehouse still waits for the person’s relief access, where that is said', () => {
    const { page, went } = render('warehouse', { new: '1' });
    page.saved({ kind: 'warehouse', id: 'w9', needsAssignment: true });
    expect(went()).toEqual([]);
  });

  it('returns a new item to the table, and an edit opened from a record’s page to that page', () => {
    const item = render('item', { new: '1' });
    item.page.saved({ kind: 'item', id: 'i3', needsAssignment: false });
    expect(item.went()).toEqual(['/sakuna/relief-and-logistics/inventory']);
    TestBed.resetTestingModule();
    const edit = render('item', { edit: 'i3' });
    expect(edit.el.querySelector('.list-stub')!.textContent).toContain('edit');
    edit.page.saved({ kind: 'item', id: 'i3', needsAssignment: false });
    expect(edit.went()).toEqual(['/sakuna/relief-and-logistics/items/i3']);
  });

  it('keeps a person who opened the plain list on it after a save', () => {
    const { page, went } = render('warehouse');
    page.saved({ kind: 'warehouse', id: 'w1', needsAssignment: false });
    expect(went()).toEqual([]);
  });
});
