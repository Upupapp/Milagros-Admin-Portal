/**
 * What the person types or chooses, for a page that asks before it is left (`core/typed-work.ts`): the change is made while
 * the page handles their key, as in a browser. A change made between two events is the page's own, and nobody is asked.
 */
export function asTyped(page: HTMLElement, change: () => void) {
  page.addEventListener('input', change, { capture: true, once: true });
  page.dispatchEvent(new Event('input', { bubbles: true }));
}
