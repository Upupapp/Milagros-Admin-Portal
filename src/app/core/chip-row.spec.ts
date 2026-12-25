import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { until } from '../../testing/until';
import { ChipRow } from './ui';

/** Four tabs of 60 px in a row 100 px wide, as on a small phone; jsdom has no layout, so the places are worked out here. */
@Component({
  imports: [ChipRow],
  template: `<div appChipRow>
    @for (c of chips; track c) {
      <button type="button" [attr.aria-pressed]="on() === c" (click)="on.set(c)">{{ c }}{{ c === 'a' ? count() : '' }}</button>
    }
  </div>`,
})
class Strip {
  readonly chips = ['a', 'b', 'c', 'd'];
  readonly on = signal('d');
  readonly count = signal(0);
}

describe('a row of tabs on a phone', () => {
  const box = (left: number, width: number) => ({ left, right: left + width, width, top: 0, bottom: 40, height: 40 }) as DOMRect;
  afterEach(() => vi.restoreAllMocks());

  function open() {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(240);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const row = this.closest<HTMLElement>('.chiprow');
      if (!row || row === this) return box(0, 100);
      return box(Array.from(row.children).indexOf(this) * 60 - row.scrollLeft, 60);
    });
    const f = TestBed.createComponent(Strip);
    f.autoDetectChanges();
    const row = (f.nativeElement as HTMLElement).querySelector<HTMLElement>('.chiprow')!;
    return { f, row, press: (i: number) => (row.children[i] as HTMLElement).click() };
  }

  it('opens with the chosen tab in sight, and moves again when another one is chosen', async () => {
    const t = open();
    await until(() => t.row.scrollLeft > 0);
    // The last tab ends at 240: 100 px of row and 24 px for the fade.
    expect(t.row.scrollLeft).toBe(164);
    t.press(0);
    await until(() => t.row.scrollLeft === 0);
    t.press(1);
    await until(() => t.row.scrollLeft === 44);
  });

  it('stays where the person moved it when only a count changes', async () => {
    const t = open();
    await until(() => t.row.scrollLeft === 164);
    t.row.scrollLeft = 30;
    t.f.componentInstance.count.set(7);
    await until(() => t.row.textContent!.includes('a7'));
    // The next choice moves the row again, which shows the change of the count was looked at and left alone.
    expect(t.row.scrollLeft).toBe(30);
    t.press(2);
    await until(() => t.row.scrollLeft === 104);
  });
});
