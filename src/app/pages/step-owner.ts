import { ROLES } from '../core/roles';
import { READY_FOR_PICKUP } from '../core/status';

/** A step a person sees on a request, as far as this file needs it. */
interface AStep {
  label: string;
  action: string;
  allowed: boolean;
}

/** The request a step belongs to: its tab and item as access names them, and the office and level its service names. */
interface Place {
  tab?: string;
  item?: string;
  office?: string | null;
  handledBy?: string | null;
}

/** A step's button label as something done ("Approving"), for the line that says who does it. */
const DOING: Readonly<Record<string, string>> = {
  Approve: 'approving',
  Reject: 'rejecting',
  'Withdraw approval': 'withdrawing an approval',
  'Start verification': 'starting verification',
  'Flag a requirement': 'flagging a requirement',
  'Resident resubmitted': 'recording the resubmission',
  'Mark to release': 'marking it "' + READY_FOR_PICKUP + '"',
  Release: 'releasing',
  'Record an appeal': 'recording an appeal',
  'Grant the appeal': 'deciding the appeal',
  'Deny the appeal': 'deciding the appeal',
};

const list = (words: string[]) => (words.length < 2 ? words.join('') : words.slice(0, -1).join(', ') + ' and ' + words.at(-1));
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Who takes one kind of step. The office a service names is only the one written on it: an Educational Assistance
 * application can name the Mayor's office, which only views, and TUPAD names the PESO, which approves but can't release.
 * So the office comes from the roles that can take the step: the service's own when it is one of them, else the first
 * that is. The service's own stays when no role covers the item (a service added later).
 */
function whoTakes(place: Place, action: string): string {
  const who = action === 'Approve' ? 'an approver' : 'staff';
  if (place.handledBy === 'barangay') return who + ' at the barangay hall';
  const own = (place.office ?? '').trim().replace(/^the\s+/i, '');
  const able = ROLES.filter((r) => r.group !== 'Barangay' && r.grant[place.tab ?? '']?.items[place.item ?? '']?.includes(action));
  const office = (able.find((r) => r.office === own) ?? able[0])?.office ?? own;
  if (action === 'Approve' && /civil registrar|civil registry/i.test(office)) return 'the Municipal Civil Registrar';
  return who + ' at the ' + (office || 'municipal office');
}

/**
 * Who takes the steps this account can't take (Kim, 25 Dec 2026): "Approving and rejecting is done by the Municipal Civil
 * Registrar." The locked buttons themselves are not shown. Only the civil registry's approver has a title here; for any
 * other office the line names the office alone, so it never invents one. '' when every step can be taken.
 */
export function whoDoesIt(steps: readonly AStep[], place: Place): string {
  const locked = steps.filter((s) => !s.allowed);
  // The steps of one status that aren't Approve all need the same action.
  const line = (of: readonly AStep[]) =>
    of.length
      ? capital(list([...new Set(of.map((s) => DOING[s.label] ?? s.label.toLowerCase()))])) +
        ' is done by ' +
        whoTakes(place, of[0].action) +
        '.'
      : '';
  return [line(locked.filter((s) => s.action === 'Approve')), line(locked.filter((s) => s.action !== 'Approve'))].filter(Boolean).join(' ');
}

/** Under a grey Release button: what is still missing. '' when the form is complete. */
export const releaseNeeds = (missing: readonly string[]): string =>
  missing.length ? 'To release, fill in: ' + missing.join(', ') + '.' : '';
