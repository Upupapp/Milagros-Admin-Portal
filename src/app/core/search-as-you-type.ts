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
  };
}
