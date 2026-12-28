import { Component, DestroyRef, Directive, ElementRef, afterNextRender, inject, input } from '@angular/core';
import { ICONS } from './icons';

/** An inline stroke icon by name. */
@Component({
  selector: 'app-icon',
  template: `<svg class="icon" [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="path()" /></svg>`,
  styles: `:host { display: inline-flex; }`,
})
export class Icon {
  readonly name = input.required<string>();
  readonly size = input(18);
  protected path = () => ICONS[this.name()] ?? '';
}

export const initials = (name: string) =>
  name
    .replace('Brgy. ', '')
    .split(' ')
    .filter((w) => /^[A-Za-z]/.test(w))
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

/**
 * UI review FE-11 (3 Dec 2026): a row of chips (`.chiprow` in styles.css) is one line that scrolls sideways on a
 * phone, and always with more than 8 (`many`); a joined bar (`.segbar`) of up to 8 takes a second line there. On load the chip that is on is scrolled into view, sideways only, so the
 * page itself never jumps. It is again when another chip is chosen, or when counts that arrive later push it out of
 * sight; a row the person moved by hand stays where they put it.
 */
@Directive({ selector: '[appChipRow]', host: { class: 'chiprow', '[class.many]': 'many()' } })
export class ChipRow {
  readonly many = input(false);
  constructor() {
    const row = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    let on: Element | null = null,
      left = 0;
    const reveal = () => {
      const now = row.querySelector(ACTIVE_CHIP);
      if (now === on && Math.abs(row.scrollLeft - left) > 1) return;
      revealActiveChip(row);
      on = now;
      left = row.scrollLeft;
    };
    afterNextRender(reveal);
    const watch = new MutationObserver(reveal);
    watch.observe(row, {
      subtree: true,
      childList: true,
      characterData: true,
      attributeFilter: ['class', 'aria-pressed', 'aria-current'],
    });
    inject(DestroyRef).onDestroy(() => watch.disconnect());
  }
}
const ACTIVE_CHIP = '.on, [aria-pressed="true"], [aria-current="page"]';
/** Scrolls a chip row sideways so its active chip is in view (with room for the fade at the right edge). */
export function revealActiveChip(row: HTMLElement) {
  if (row.scrollWidth <= row.clientWidth) return;
  const on = row.querySelector<HTMLElement>(ACTIVE_CHIP);
  if (!on) return;
  const r = on.getBoundingClientRect(),
    b = row.getBoundingClientRect(),
    fade = 24;
  if (r.left < b.left) row.scrollLeft += r.left - b.left;
  else if (r.right > b.right - fade) row.scrollLeft += r.right - b.right + fade;
}

/** Filter chips above a list: one is on at a time. */
/**
 * One filter row above a list (My work queue, the bell; owner, 27 Nov 2026): a search pill, labelled dropdowns and
 * checkboxes on one line that wraps on a narrow screen. A dropdown is as wide as its chosen option (`field-sizing`), or
 * as its widest one where a browser cannot do that, so no option is ever cut off.
 */
export const ROW_FILTER_CSS = `
  .filters { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); min-width: 0; }
  /* The search box takes what the other boxes leave, so the row has no blank end (Ella, 27 Dec 2026). */
  .srch { flex: 1 1 16rem; min-width: 10rem; display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--muted); }
  /* In a column the 16rem would be its height: the Audit log's search stood 256 high (27 Dec 2026). */
  .stack > .srch { flex: none; }
  .srch input { flex: 1; min-width: 0; border: 0; background: transparent; font-size: var(--fs-sm); color: var(--ink); }
  .srch input:focus { outline: none; }
  .srch:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; }
  .fl { display: inline-flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--text); white-space: nowrap; }
  .fl select { flex: none; border-radius: var(--r-md); font-weight: 500; field-sizing: content; }
  .chk { display: inline-flex; align-items: center; gap: var(--s-1); min-height: var(--ctl-sm); font-size: var(--fs-sm); color: var(--text); white-space: nowrap; cursor: pointer; }
  .chk input { margin: 0; }
`;

/** Picker B (owner, 11 Dec 2026): filter buttons take their look from styles.css (`.segbar`, `.filter`); kept so pages
 * that add it still compile. */
export const FILTER_CSS = ``;
