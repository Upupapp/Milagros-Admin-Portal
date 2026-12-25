/**
 * The side menu's list, which scrolls inside the menu when it is taller than the window (25 Dec 2026). It used to be
 * part of the page, so every short page was as long as the menu: 1.64 screens at 1366x768, blank under its last card.
 */

/** Room left beside a link brought into view, about one link, so the next one shows too. */
const ROOM = 48;

/** Moves the list just enough to show the whole link. A link already in view leaves the list where the person left it. */
export function bringInto(list: HTMLElement, link: HTMLElement): void {
  const box = list.getBoundingClientRect();
  const at = link.getBoundingClientRect();
  if (at.top < box.top) list.scrollTop += at.top - box.top - ROOM;
  else if (at.bottom > box.bottom) list.scrollTop += at.bottom - box.bottom + ROOM;
}

/** Whether the list goes on above and below what shows (a pixel of rounding is not more to see). */
export function cutOff(list: HTMLElement): { above: boolean; below: boolean } {
  return { above: list.scrollTop > 1, below: list.scrollHeight - list.clientHeight - list.scrollTop > 1 };
}
