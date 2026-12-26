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

/**
 * Shows the whole section that is open, from its name to its last page, and a line of the next one (W1, 26 Dec 2026). The list
 * stopped as soon as the open page's own link showed: on a laptop "Audit log" was cut in half and the next section was out of
 * sight. The name is never pushed out at the top. In a section longer than the list the open page's own link counts.
 */
export function bringSection(list: HTMLElement, name: HTMLElement, last: HTMLElement, own: HTMLElement): void {
  const box = list.getBoundingClientRect(),
    top = name.getBoundingClientRect().top,
    bottom = last.getBoundingClientRect().bottom,
    free = box.bottom - box.top - (bottom - top);
  if (free >= 0) {
    if (top < box.top) list.scrollTop += top - box.top - Math.min(ROOM, free);
    else if (bottom > box.bottom) list.scrollTop += Math.min(bottom - box.bottom + ROOM, top - box.top);
    return;
  }
  const at = own.getBoundingClientRect();
  if (at.top >= box.top && at.bottom <= box.bottom) return;
  list.scrollTop += top - box.top;
  bringInto(list, own);
}

/**
 * Whether the list has lines above and below what shows. A pixel of rounding is not more to see, nor is the blank room after
 * the last line: "More below" stood under Data retention, the last page of all (W1, 26 Dec 2026). Nor is the lower edge of the
 * last line: its words stand in the middle and can be read, so a press on "More below" in the folded menu showed nothing new.
 */
export function cutOff(list: HTMLElement): { above: boolean; below: boolean } {
  const box = list.getBoundingClientRect(),
    lines = list.querySelectorAll('a, button');
  if (!lines.length) return { above: false, below: false };
  const last = lines[lines.length - 1].getBoundingClientRect(),
    edge = (last.bottom - last.top) / 4;
  return {
    above: lines[0].getBoundingClientRect().top < box.top - 1,
    below: last.bottom - edge > box.bottom + 1,
  };
}
