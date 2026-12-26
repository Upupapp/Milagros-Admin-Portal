import type { TabGrant } from './access';

/**
 * Flow 4 (17 Dec 2026): emergency contacts and who may work on them, in one place for every page of the flow (Roles,
 * Who can do what, Admin users, Directory access). The role decides what a person can do; their contacts area
 * (Directory access) decides which contacts; residents only see published public contacts.
 */

/** The directory's actions in words, in the order staff meet them; `short` heads a column of the Who can do what table. */
export const CONTACT_ACTIONS: readonly { action: string; title: string; short: string; what: string }[] = [
  { action: 'View', title: 'See contacts', short: 'See', what: 'Open the directory and read the contacts in their area.' },
  {
    action: 'Edit coordination contacts',
    title: 'Add and change contacts',
    short: 'Add and change',
    what: 'Add a contact or change its details.',
  },
  {
    action: 'View coordination private',
    title: 'See staff-only details',
    short: 'Staff-only details',
    what: 'Read and change what only staff see: the private location, the evidence and the private note. Needed to change, verify or report availability.',
  },
  {
    action: 'Verify coordination contacts',
    title: 'Verify',
    short: 'Verify',
    what: 'Record that a contact was checked against its source.',
  },
  {
    action: 'Publish coordination contacts',
    title: 'Publish',
    short: 'Publish',
    what: 'Show a verified contact to residents in the app, or take it off.',
  },
  {
    action: 'Revoke coordination contacts',
    title: 'Cancel a verification',
    short: 'Cancel a check',
    what: 'Mark a contact as no longer verified.',
  },
  {
    action: 'Report contact availability',
    title: 'Report availability',
    short: 'Availability',
    what: 'Record whether a contact can be reached right now.',
  },
  {
    action: 'View coordination audit',
    title: 'Read the history',
    short: 'History',
    what: 'See every change to a contact: who, their role then, and when.',
  },
];

/** The directory's actions a set of tabs (a role's grant, or a person's access) allows; none when it cannot open the directory. */
export function contactActions(tabs: Record<string, TabGrant> | null | undefined): string[] {
  const s = tabs?.['sakuna'];
  if (!s?.subs?.includes('coordination-directory')) return [];
  return s.items?.['Coordination directory'] ?? [];
}

/** "See contacts only (view only)", "See contacts, add and change contacts and read the history", or "Can't open emergency contacts". */
export function contactActionWords(actions: readonly string[]): string {
  if (!actions.includes('View')) return "Can't open emergency contacts";
  const titles = CONTACT_ACTIONS.filter((a) => actions.includes(a.action)).map((a, i) => (i ? a.title.toLowerCase() : a.title));
  if (titles.length === 1) return 'See contacts only (view only)';
  return titles.slice(0, -1).join(', ') + ' and ' + titles.at(-1)!;
}

/** True when the role lets the person change contacts (not view only). */
export const canChangeContacts = (actions: readonly string[]) => actions.includes('View') && actions.includes('Edit coordination contacts');

/**
 * See staff-only details, and what doesn't work without it: ticked alone they did nothing (R23). The server refuses the last three
 * (its coordination/service.ts), and every contact made here has staff-only details, so it can't be changed either.
 */
const PRIVATE = 'View coordination private';
const WITH_PRIVATE: readonly string[] = [
  'Edit coordination contacts',
  'Verify coordination contacts',
  'Revoke coordination contacts',
  'Report contact availability',
];

/**
 * Gives or takes one emergency contact action on a draft (Sakuna › Coordination directory), adding the section and the
 * page when needed: the role's Emergency contacts tab (owner, 18 Dec 2026). Taking See contacts takes them all, as
 * the page then can't be opened; the section goes when it has no pages left. Add and change contacts, Verify, Cancel a
 * verification and Report availability come with See staff-only details, and go with it, as in the tick list.
 */
export function withContactAction<D extends { tabs: Record<string, TabGrant> }>(draft: D, action: string, on: boolean): D {
  const next = structuredClone(draft);
  const s = next.tabs['sakuna'] ?? { subs: [], items: {} };
  const have = s.items['Coordination directory'] ?? [];
  if (on) {
    s.subs = s.subs.includes('coordination-directory') ? s.subs : [...s.subs, 'coordination-directory'];
    const more = WITH_PRIVATE.includes(action) ? [PRIVATE, action] : [action];
    s.items = { ...s.items, 'Coordination directory': [...new Set([...have, 'View', ...more])] };
    next.tabs['sakuna'] = s;
    return next;
  }
  if (!next.tabs['sakuna']) return next;
  const left = action === 'View' ? [] : have.filter((a) => a !== action && !(action === PRIVATE && WITH_PRIVATE.includes(a)));
  if (left.length) s.items['Coordination directory'] = left;
  else {
    delete s.items['Coordination directory'];
    s.subs = s.subs.filter((x) => x !== 'coordination-directory');
  }
  if (s.subs.length) next.tabs['sakuna'] = s;
  else delete next.tabs['sakuna'];
  return next;
}
