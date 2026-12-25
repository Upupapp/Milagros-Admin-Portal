import { effect, signal, untracked } from '@angular/core';

/** How long typing pauses before a search box asks the server again. */
export const SEARCH_PAUSE_MS = 350;

/**
 * A search box that filters as you type, the way most lists here do, without asking the server on every key:
 * the text applies once typing pauses, and at once on Enter or when the box loses focus.
 */
export function searchAsYouType(apply: (q: string) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    typed(q: string) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => apply(q), SEARCH_PAUSE_MS);
    },
    now(q: string) {
      if (timer) clearTimeout(timer);
      apply(q);
    },
    /** The person pressed something else: what they typed is not searched any more. */
    cancel() {
      if (timer) clearTimeout(timer);
    },
  };
}

/**
 * The same, for a list that does one read at a time: what is typed while it is still reading applies when that read ends,
 * so no letter is lost and no two reads run together. Use in a component's field or constructor; once the page is left,
 * nothing more is asked.
 */
export function searchWhenIdle(busy: () => boolean, apply: () => void) {
  const due = signal(false);
  effect(() => {
    if (!due() || busy()) return;
    untracked(() => {
      due.set(false);
      apply();
    });
  });
  const box = searchAsYouType(() => due.set(true));
  return {
    ...box,
    cancel() {
      box.cancel();
      due.set(false);
    },
  };
}
