import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TableFoot, TableSearch } from './table-tools';

@Component({
  imports: [TableSearch, TableFoot],
  template: `
    <app-table-search label="Search barangays" placeholder="Search barangay" [(value)]="find" />
    <button type="button" class="other">Other</button>
    <app-table-foot [total]="total()" [size]="10" label="Pages" [(page)]="page" />
  `,
})
class Host {
  readonly find = signal('');
  readonly total = signal(135);
  readonly page = signal(0);
}

describe('Table toolbar and footer (owner, 12 Dec 2026, option B)', () => {
  const make = () => {
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  };
  const pages = (el: HTMLElement) => Array.from(el.querySelectorAll('.tpages .tpg, .tpages .tgap')).map((b) => b.textContent!.trim());

  it('says which rows are shown and numbers the first, last and nearby pages', () => {
    const { f, el } = make();
    expect(el.querySelector('app-table-foot')!.textContent).toContain('Showing 1–10 of 135');
    expect(pages(el)).toEqual(['Previous', '1', '2', '…', '14', 'Next']);
    Array.from(el.querySelectorAll<HTMLButtonElement>('.tpages .tpg'))
      .find((b) => b.textContent!.trim() === '2')!
      .click();
    f.detectChanges();
    expect(f.componentInstance.page()).toBe(1);
    expect(el.querySelector('app-table-foot')!.textContent).toContain('Showing 11–20 of 135');
    expect(pages(el)).toEqual(['Previous', '1', '2', '3', '…', '14', 'Next']);
    expect(el.querySelector('.tpg.on')?.getAttribute('aria-current')).toBe('page');
  });

  it('shows no page buttons for one page, and 0–0 for none', () => {
    const { f, el } = make();
    f.componentInstance.total.set(4);
    f.detectChanges();
    expect(el.querySelector('.tpages')).toBeNull();
    expect(el.querySelector('app-table-foot')!.textContent).toContain('Showing 1–4 of 4');
    f.componentInstance.total.set(0);
    f.detectChanges();
    expect(el.querySelector('app-table-foot')!.textContent).toContain('Showing 0–0 of 0');
  });

  it('types into the search, and "/" outside a field jumps to it', () => {
    const { f, el } = make();
    const box = el.querySelector<HTMLInputElement>('app-table-search input')!;
    box.value = 'bac';
    box.dispatchEvent(new Event('input'));
    expect(f.componentInstance.find()).toBe('bac');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
    expect(document.activeElement).toBe(box);
    // Inside a field, "/" is just a character.
    const other = document.createElement('input');
    document.body.appendChild(other);
    other.focus();
    other.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});
