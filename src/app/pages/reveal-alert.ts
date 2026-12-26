import { DestroyRef, ElementRef, Injector, afterNextRender, effect, inject, untracked } from '@angular/core';

/** Marks the message that {@link revealAlert} moves the reader to. Put it on the action's error or notice. */
const REVEAL_ATTRIBUTE = 'data-reveal';

/** Scrolls `target` into view and focuses it, so a screen reader reads it too. */
function moveTo(target: HTMLElement, block: ScrollLogicalPosition) {
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
  if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block });
  target.focus({ preventScroll: true });
}

/**
 * Moves the reader to the message an action just produced (Final-QA L-1). A long form shows its error at the top,
 * often far above the button that was pressed, so after the next render this scrolls the first visible
 * `[data-reveal]` message under `host` into view and moves focus to it, so a screen reader reads it too. Call it from
 * the action handler, not from a load or a poll, so focus moves only in response to the person's own action. `still` is
 * asked once the message is on the page: the reader is moved only when it answers true.
 */
export function revealAlert(host: ElementRef<HTMLElement>, injector: Injector, still: () => boolean = () => true) {
  afterNextRender(
    () => {
      if (!still()) return;
      const target = [...host.nativeElement.querySelectorAll<HTMLElement>(`[${REVEAL_ATTRIBUTE}]`)].find(
        (el) => el.getClientRects().length > 0 || !el.hidden,
      );
      if (target) moveTo(target, 'center');
    },
    { injector },
  );
}

/**
 * Moves the reader to the part of the page a choice just opened (E2E 11 Dec 2026: a family picked near the bottom of a
 * long list opened its review at the top of the page, off screen). After the next render the element `selector` names
 * under `host`, usually the part's heading, is scrolled to the top of the view and focused. Call it from the person's
 * own action, as {@link revealAlert}.
 */
export function revealPart(host: ElementRef<HTMLElement>, injector: Injector, selector: string) {
  afterNextRender(
    () => {
      const target = host.nativeElement.querySelector<HTMLElement>(selector);
      if (target) moveTo(target, 'start');
    },
    { injector },
  );
}

/** How long after a press its refusal still belongs to it: the longest a save waits for the server's answer. */
const PRESS_MS = 30_000;

/** A box the person writes in: the cursor is never taken out of it. */
const writtenIn = (at: Element | null) =>
  at instanceof HTMLTextAreaElement ||
  (at instanceof HTMLInputElement && !/^(button|submit|reset|image|checkbox|radio|file|range|color)$/.test(at.type)) ||
  !!(at as HTMLElement | null)?.isContentEditable;

/**
 * For a form whose refusals all come through one message, shown above a long form (live run L3.4, 25 Dec 2026: "Save
 * changes" looked dead, because the reason was off the screen): a message that follows a press of one of the form's
 * buttons is brought into view with the focus, as {@link revealAlert} does. The form's main button pressed again while the
 * same reason still stands, with nothing else happening on the page, shows it again. A failed first read never moves the
 * reader, and neither does a message that comes once they typed, or moved on to a text box, after the press.
 * Use in a component's constructor, and put `data-reveal` on the message.
 */
export function revealRefusals(message: () => string) {
  const host = inject<ElementRef<HTMLElement>>(ElementRef),
    injector = inject(Injector);
  let pressed = 0,
    typed = 0,
    from: Element | null = null,
    gone = false;
  inject(DestroyRef).onDestroy(() => (gone = true));
  /** Asked at the last moment: the person has gone on since this press. */
  const waiting = () => {
    const then = typed;
    return () => typed === then && (document.activeElement === from || !writtenIn(document.activeElement));
  };
  host.nativeElement.addEventListener(
    'input',
    () => {
      pressed = 0;
      typed++;
    },
    true,
  );
  host.nativeElement.addEventListener(
    'click',
    (e) => {
      const button = (e.target as Element | null)?.closest?.('button');
      if (!button) return;
      pressed = Date.now();
      from = document.activeElement;
      const said = untracked(message);
      if (!said || !(button.classList.contains('primary') || (button.form && button.type === 'submit'))) return;
      // The same words set twice tell nobody: looked at once the press is over. A press that opened or changed something
      // did its work, and the old reason is not its answer.
      const shown = host.nativeElement.textContent,
        still = waiting();
      setTimeout(() => {
        if (gone || untracked(message) !== said) return;
        revealAlert(host, injector, () => still() && host.nativeElement.textContent === shown);
      });
    },
    true,
  );
  effect(() => {
    if (!message() || Date.now() - pressed > PRESS_MS) return;
    pressed = 0;
    revealAlert(host, injector, waiting());
  });
}
