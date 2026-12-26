import { LIST_TIMEOUT_MS } from '../core/remote-list';

/**
 * Going back opens a page where the person left it (25 Dec 2026). The browser puts the place back once, as far down as
 * the page is long at that moment, and a list opens with only its loading line: whoever worked through a long list
 * started again at its top after every record.
 */

/** The person moves the page themselves, or works on it: from then on it is left alone. */
const SIGNS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/**
 * Follows `page` down to `place` while its rows arrive. It ends there, at the person's first sign, or when a list has
 * stopped waiting for its rows. What it gives back ends it too.
 */
export function returnTo(place: number, page: Element): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {};
  const grown = new ResizeObserver(() => {
    const lowest = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo({ top: Math.min(place, lowest), left: 0 });
    // A pixel of rounding is no distance.
    if (lowest >= place - 1) stop();
  });
  const stop = () => {
    grown.disconnect();
    clearTimeout(late);
    for (const sign of SIGNS) window.removeEventListener(sign, stop, true);
  };
  const late = setTimeout(stop, LIST_TIMEOUT_MS);
  for (const sign of SIGNS) window.addEventListener(sign, stop, { capture: true, passive: true });
  grown.observe(page);
  return stop;
}
