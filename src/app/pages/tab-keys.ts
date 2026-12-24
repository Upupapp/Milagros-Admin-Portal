import { Directive } from '@angular/core';

/**
 * S7 (25 Dec 2026): the arrow keys, Home and End move between the tabs of a tab list and open the one they reach, as
 * people who use a keyboard or a screen reader expect. Put it on the element with `role="tablist"`.
 */
@Directive({ selector: '[appTabKeys]', host: { '(keydown)': 'move($event)' } })
export class TabKeys {
  protected move(e: KeyboardEvent) {
    // Alt with an arrow is the browser's own Back and Forward.
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const tabs = Array.from((e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="tab"]')).filter(
        (t) => !t.hasAttribute('disabled'),
      ),
      at = tabs.indexOf(e.target as HTMLElement),
      to =
        e.key === 'ArrowRight'
          ? (at + 1) % tabs.length
          : e.key === 'ArrowLeft'
            ? (at - 1 + tabs.length) % tabs.length
            : e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? tabs.length - 1
                : -1;
    if (at < 0 || to < 0) return;
    e.preventDefault();
    tabs[to].focus();
    tabs[to].click();
  }
}
