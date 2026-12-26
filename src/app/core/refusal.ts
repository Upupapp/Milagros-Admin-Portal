import { displayLabel } from './display-text';
import { tabByKey } from './nav';

/**
 * What No access is told about the page that was refused (26 Dec 2026), so it can name it and open it once it is given. It
 * travels with the navigation, as the page asked for before signing in does, never in the address.
 */
export interface Refusal {
  tab: string;
  /** The page in that section; none when the section itself was asked for. */
  sub?: string;
  /** The page's own name, where it isn't the one in that list: "New advisory", "Disasters". */
  name?: string;
  /** What the page needs on top of that ("Edit advisory"), which the person doesn't have. */
  action?: string;
  /** Its address, for Check again. */
  url: string;
  /** It was open until a moment ago: the person's access was changed. */
  changed?: boolean;
}

/** A page by the names in the menu: "Access control › Roles", or the section alone. '' when there is no such section. */
export function menuName(tab: string, sub?: string): string {
  const section = tabByKey(tab);
  if (!section) return '';
  const page = section.subs.find((s) => s.slug === sub);
  return page ? `${section.label} › ${displayLabel(page.label)}` : section.label;
}

/** The refusal as a navigation's `state`. */
export const refusalState = (refused: Refusal) => ({ refused });

/** The refusal a navigation carried; null when there was none (a typed address, an old entry of the browser's history). */
export function refusalFrom(state: unknown): Refusal | null {
  const r = (state as { refused?: Partial<Refusal> } | null | undefined)?.refused;
  return r && typeof r.tab === 'string' && typeof r.url === 'string' && tabByKey(r.tab) ? (r as Refusal) : null;
}
