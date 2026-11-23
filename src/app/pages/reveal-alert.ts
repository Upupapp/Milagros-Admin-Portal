import { afterNextRender, type ElementRef, type Injector } from '@angular/core';

/** Marks the message that {@link revealAlert} moves the reader to. Put it on the action's error or notice. */
const REVEAL_ATTRIBUTE = 'data-reveal';

/**
 * Moves the reader to the message an action just produced (Final-QA L-1). A long form shows its error at the top,
 * often far above the button that was pressed, so after the next render this scrolls the first visible
 * `[data-reveal]` message under `host` into view and moves focus to it, so a screen reader reads it too. Call it from
 * the action handler, not from a load or a poll, so focus moves only in response to the person's own action.
 */
export function revealAlert(host: ElementRef<HTMLElement>, injector: Injector) {
  afterNextRender(
    () => {
      const target = [...host.nativeElement.querySelectorAll<HTMLElement>(`[${REVEAL_ATTRIBUTE}]`)].find(
        (el) => el.getClientRects().length > 0 || !el.hidden,
      );
      if (!target) return;
      if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
      if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'center' });
      target.focus({ preventScroll: true });
    },
    { injector },
  );
}
