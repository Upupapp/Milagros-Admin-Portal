import { Component, computed, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AccessService } from '../../core/access';
import { BarangayChips, BarangayFilter, BarangayFilterState, BarangayOption } from './barangay-filter';

const CENTRES = [
  { id: 'c1', b: 'b1' },
  { id: 'c2', b: 'b1' },
  { id: 'c3', b: 'b3' },
];

@Component({
  imports: [BarangayFilter, BarangayChips],
  template: `<app-barangay-filter [options]="options" [shown]="shown().length" /><app-barangay-chips [options]="options" />
    <ul>@for (c of shown(); track c.id) { <li>{{ c.id }}</li> }</ul>`,
})
class Host {
  readonly state = inject(BarangayFilterState);
  readonly options: BarangayOption[] = [
    { id: 'b1', name: 'Bacolod', count: 2 },
    { id: 'b2', name: 'Bara', count: 0 },
    { id: 'b3', name: 'Tawad', count: 1 },
  ];
  readonly all = signal(CENTRES);
  readonly shown = computed(() => this.all().filter((c) => this.state.has(c.b)));
}

/**
 * Owner (15 Dec 2026): on Sakuna › Evacuation centers the barangays are a "Barangays" button that opens a card with a
 * checklist, the same on Centers and Map. Every barangay is chosen until someone narrows it.
 */
describe('Barangay filter (Evacuation centers)', () => {
  function make() {
    TestBed.configureTestingModule({});
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const btn = () => el.querySelector<HTMLButtonElement>('.bfbtn')!;
    const boxes = () => [...el.querySelectorAll<HTMLInputElement>('.bfi input')];
    const rows = () => [...el.querySelectorAll('li')].map((li) => li.textContent!.trim());
    const click = (sel: string, text?: string) => {
      const b = [...el.querySelectorAll<HTMLButtonElement>(sel)].find((x) => !text || x.textContent!.includes(text))!;
      b.click();
      f.detectChanges();
    };
    return { f, el, btn, boxes, rows, click, state: f.componentInstance.state };
  }

  it('starts with every barangay and opens a checklist with each count of centers', () => {
    const { el, btn, boxes, rows, click } = make();
    expect(btn().textContent).toContain('All 3');
    expect(btn().getAttribute('aria-expanded')).toBe('false');
    click('.bfbtn');
    expect(btn().getAttribute('aria-expanded')).toBe('true');
    expect(boxes().every((b) => b.checked)).toBe(true);
    expect([...el.querySelectorAll('.bfi')].map((l) => l.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'Bacolod2 centers',
      'BaraNone',
      'Tawad1 center',
    ]);
    expect(el.querySelector('.bffoot')!.textContent).toContain('Show 3 centers');
    expect(rows()).toEqual(['c1', 'c2', 'c3']);
  });

  it('Clear, then ticking barangays narrows the list; chips name them and say which have no center', () => {
    const { f, el, btn, boxes, rows, click } = make();
    click('.bfbtn');
    click('.lk', 'Clear');
    expect(rows()).toEqual([]);
    expect(btn().textContent).toContain('None');
    boxes()[0].click();
    boxes()[1].click();
    f.detectChanges();
    expect(rows()).toEqual(['c1', 'c2']);
    expect(btn().textContent).toContain('2 of 3');
    expect(btn().classList).toContain('on');
    expect([...el.querySelectorAll('.bfchip')].map((c) => c.textContent!.replace('×', '').trim())).toEqual(['Bacolod', 'Bara']);
    expect(el.querySelector('.bfchips')!.textContent).toContain('No center on record in Bara.');
    click('.bfchip', 'Bacolod');
    expect(rows()).toEqual([]);
    expect(el.querySelector('.bfbtn b')!.textContent).toBe('Bara');
  });

  it('With a center picks the barangays that have one; Select all goes back to every barangay', () => {
    const { btn, rows, click, state } = make();
    click('.bfbtn');
    click('.lk', 'With a center');
    expect(rows()).toEqual(['c1', 'c2', 'c3']);
    expect(btn().textContent).toContain('2 of 3');
    click('.lk', 'Select all');
    expect(state.picked()).toBeNull();
    expect(btn().textContent).toContain('All 3');
  });

  it('the search box narrows the checklist; Show N centers and a click outside close the card', () => {
    const { f, el, btn, click } = make();
    click('.bfbtn');
    const q = el.querySelector<HTMLInputElement>('.bfq')!;
    q.value = 'ta';
    q.dispatchEvent(new Event('input'));
    f.detectChanges();
    expect([...el.querySelectorAll('.bfi span')].map((s) => s.textContent)).toEqual(['Tawad']);
    click('.bffoot .btn');
    expect(el.querySelector('.bfpop')).toBeNull();
    click('.bfbtn');
    document.body.click();
    f.detectChanges();
    expect(el.querySelector('.bfpop')).toBeNull();
    expect(btn().getAttribute('aria-expanded')).toBe('false');
  });

  it('D3 (25 Dec 2026): the next person on a shared computer starts with every barangay, not with the last one’s choice', () => {
    const current = signal({ id: 'first' }),
      signedIn = signal<{ id: string } | null>({ id: 'first' });
    TestBed.configureTestingModule({ providers: [{ provide: AccessService, useValue: { current, signedIn } }] });
    const { f, rows, state } = make();
    state.picked.set(new Set(['b2']));
    f.detectChanges();
    expect(rows()).toEqual([]);
    signedIn.set({ id: 'second' });
    current.set({ id: 'second' });
    TestBed.tick();
    f.detectChanges();
    expect(state.picked()).toBeNull();
    expect(rows()).toEqual(['c1', 'c2', 'c3']);
  });
});
