import { TestBed } from '@angular/core/testing';
import { Component, input } from '@angular/core';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { ReliefCataloguePage } from './relief-catalogue-page';
import { ReliefTabs } from './relief-kit';
import { ReliefReferencesPanel } from './relief-references';

@Component({ selector: 'app-relief-tabs', template: '<p class="tabs-stub">{{ active() }} · {{ part() }} · {{ desc() }}</p>' })
class TabsStub {
  readonly active = input('');
  readonly part = input('');
  readonly desc = input('');
}
@Component({ selector: 'app-relief-references', template: '<p class="list-stub">{{ only() }}</p>' })
class ListStub {
  readonly only = input<string | null>(null);
}

function render(kind: string) {
  TestBed.configureTestingModule({
    imports: [ReliefCataloguePage],
    providers: [provideRouter([]), { provide: ActivatedRoute, useValue: { snapshot: { data: { kind } } } }],
  });
  TestBed.overrideComponent(ReliefCataloguePage, {
    remove: { imports: [ReliefTabs, ReliefReferencesPanel] },
    add: { imports: [TabsStub, ListStub] },
  });
  const fixture = TestBed.createComponent(ReliefCataloguePage);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('Inventory › Warehouses and Items pages (Ella’s redesign, 21 Dec 2026)', () => {
  it('opens the warehouse list under Inventory, marked Warehouses, and says a warehouse comes before stock', () => {
    const el = render('warehouse');
    expect(el.querySelector('.tabs-stub')!.textContent).toBe(
      'stock · warehouses · Where relief goods are kept. Add a warehouse before stock can go into it.',
    );
    expect(el.querySelector('.list-stub')!.textContent).toBe('warehouse');
  });

  it('opens the item list, marked Items, and says an item adds no stock', () => {
    const el = render('item');
    expect(el.querySelector('.tabs-stub')!.textContent).toContain('stock · items · ');
    expect(el.querySelector('.tabs-stub')!.textContent).toContain('Adding an item adds no stock');
    expect(el.querySelector('.list-stub')!.textContent).toBe('item');
  });
});
