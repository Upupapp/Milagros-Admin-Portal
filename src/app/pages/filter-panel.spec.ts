import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BoardTabs, BoardTab } from './board/board-kit';
import { FilterPanel } from './filter-panel';

@Component({
  imports: [FilterPanel],
  template: `
    <app-filter-panel [active]="on() ? 1 : 0" [results]="rows()" [noun]="['request', 'requests']" (clear)="on.set(false)">
      <button type="button" class="filter" [class.on]="on()" [attr.aria-pressed]="on()" (click)="on.set(!on())">Claimed by me</button>
    </app-filter-panel>
    <p class="outside">Outside</p>
  `,
})
class Host {
  readonly on = signal(false);
  readonly rows = signal(7);
}

@Component({
  imports: [BoardTabs],
  template: `<app-board-tabs [tabs]="tabs" [(selected)]="sel" />`,
})
class TabsHost {
  tabs: BoardTab[] = ['All open', 'To check', 'To approve', 'In progress', 'For payment', 'Ready', 'Released', 'Rejected'].map((l) => ({
    label: l,
    value: l,
  }));
  sel = 'All open';
}

@Component({
  imports: [BoardTabs],
  template: `<app-board-tabs field="Status" label="Filter by status" [tabs]="tabs" [(selected)]="sel" />`,
})
class FieldHost {
  tabs: BoardTab[] = [
    { label: 'All', value: '', count: 5 },
    { label: 'Open', value: 'open', count: 3 },
    { label: 'Closed', value: 'closed', count: 2 },
  ];
  sel = '';
}

/** Picker B (owner, 11 Dec 2026): less-used filters behind one Filters button; long filter rows fold under More. */
describe('Picker B', () => {
  it('opens and closes the Filters panel, counts what is on and clears it, keeping its controls in the page', () => {
    TestBed.configureTestingModule({});
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const btn = el.querySelector<HTMLButtonElement>('.fbtn')!;
    const pop = el.querySelector<HTMLElement>('.fpop')!;
    expect(btn.textContent!.trim()).toBe('Filters');
    expect(pop.hidden).toBe(true);
    // Shut, the toggle is still there and works.
    el.querySelector<HTMLButtonElement>('.filter')!.click();
    f.detectChanges();
    expect(el.querySelector('.fcount')!.textContent!.trim()).toBe('1');
    btn.click();
    f.detectChanges();
    expect(pop.hidden).toBe(false);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(pop.querySelector('.btn')!.textContent!.trim()).toBe('Show 7 requests');
    pop.querySelector<HTMLButtonElement>('.fclear')!.click();
    f.detectChanges();
    expect(el.querySelector('.fcount')).toBeNull();
    // A click outside shuts it.
    el.querySelector<HTMLElement>('.outside')!.click();
    f.detectChanges();
    expect(pop.hidden).toBe(true);
  });

  it('shows five options of a long filter row and folds the rest under More, every option still a button', () => {
    TestBed.configureTestingModule({});
    const f = TestBed.createComponent(TabsHost);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const bar = el.querySelector('.btabs')!;
    expect(bar.classList).toContain('segbar');
    expect(Array.from(bar.querySelectorAll(':scope > button')).map((b) => b.textContent!.trim())).toEqual([
      'All open',
      'To check',
      'To approve',
      'In progress',
      'For payment',
    ]);
    expect(Array.from(bar.querySelectorAll('.segmenu button')).map((b) => b.textContent!.trim())).toEqual([
      'Ready',
      'Released',
      'Rejected',
    ]);
    expect(bar.querySelector('summary')!.textContent!.trim()).toBe('More');
    bar.querySelectorAll<HTMLButtonElement>('.segmenu button')[1].click();
    f.detectChanges();
    expect(f.componentInstance.sel).toBe('Released');
    expect(bar.querySelector('summary')!.textContent!.trim()).toBe('Released');
    expect(bar.querySelector('.segmore')!.classList).toContain('on');
  });

  it('shows a filter beside the page sections as one labelled dropdown when given a field name', () => {
    TestBed.configureTestingModule({});
    const f = TestBed.createComponent(FieldHost);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.btabs')).toBeNull();
    expect(el.querySelector('label.vfield span')!.textContent!.trim()).toBe('Status');
    const sel = el.querySelector<HTMLSelectElement>('label.vfield select')!;
    expect(Array.from(sel.options).map((o) => o.textContent!.trim())).toEqual(['All (5)', 'Open (3)', 'Closed (2)']);
    sel.value = 'closed';
    sel.dispatchEvent(new Event('change'));
    f.detectChanges();
    expect(f.componentInstance.sel).toBe('closed');
  });
});
