import { READY_FOR_PICKUP } from '../core/status';

/** A step a person sees on a request, as far as this file needs it. */
interface AStep {
  label: string;
  action: string;
  allowed: boolean;
}

/** A step's button label as something done ("Approving"), for the line that says who does it. */
const DOING: Readonly<Record<string, string>> = {
  Approve: 'approving',
  Reject: 'rejecting',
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
 * Who takes the steps this account can't take (Kim, 25 Dec 2026): "Approving and rejecting is done by the Municipal Civil
 * Registrar." The locked buttons themselves are not shown. Only the civil registry's approver has a title here; for any
 * other office the line names the office alone, so it never invents one. '' when every step can be taken.
 */
export function whoDoesIt(steps: readonly AStep[], place: { office?: string | null; handledBy?: string | null }): string {
  const locked = steps.filter((s) => !s.allowed);
  const office = (place.office ?? '').trim().replace(/^the\s+/i, '');
  const at = place.handledBy === 'barangay' ? 'the barangay hall' : office ? 'the ' + office : 'the municipal office';
  const civil = place.handledBy !== 'barangay' && /civil registrar|civil registry/i.test(office);
  const line = (of: readonly AStep[], who: string) =>
    of.length ? capital(list([...new Set(of.map((s) => DOING[s.label] ?? s.label.toLowerCase()))])) + ' is done by ' + who + '.' : '';
  return [
    line(
      locked.filter((s) => s.action === 'Approve'),
      civil ? 'the Municipal Civil Registrar' : 'an approver at ' + at,
    ),
    line(
      locked.filter((s) => s.action !== 'Approve'),
      'staff at ' + at,
    ),
  ]
    .filter(Boolean)
    .join(' ');
}

/** Under a grey Release button: what is still missing. '' when the form is complete. */
export const releaseNeeds = (missing: readonly string[]): string =>
  missing.length ? 'To release, fill in: ' + missing.join(', ') + '.' : '';
