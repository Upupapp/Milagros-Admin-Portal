import type { Person } from './access';
import { barangaysText } from './barangays';

/**
 * Edge matrix M8 (25 Dec 2026): staff limited to some barangays are given only the advisories that go to those barangays
 * and nowhere else. One for the whole municipality, or one that also goes to another barangay, is left out of their
 * lists while residents see it, so an empty list never means that no advisory is in effect. These words say so wherever
 * advisories are listed or counted.
 */

/** The barangays a limited person sees, in words: "Barangay Tawad", or "your barangays" for many; '' for whole-town staff. */
export function limitedArea(p: { superAdmin?: boolean; scope?: Person['scope'] } | null | undefined): string {
  if (!p || p.superAdmin || !Array.isArray(p.scope)) return '';
  return p.scope.length && p.scope.length <= 3 ? barangaysText(p.scope) : 'your barangays';
}
/** What the lists leave out, beside every list a limited person reads. */
export const advisoriesLeftOut = (area: string) =>
  `You see only the advisories that go to ${area} and nowhere else. One for the whole municipality isn’t listed for you, even while residents see it.`;
/** An empty list of advisories in effect. `none` is the line for whole-town staff; `level` is the level asked for ("Danger"). */
export const noAdvisoryLine = (area: string, none = 'No advisory is in effect.', level = '') =>
  area
    ? `No ${level ? level + ' ' : ''}advisory that goes only to ${area} is in effect. One for the whole municipality may be: it isn’t listed here, and residents see it in the app.`
    : none;
