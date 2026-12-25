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

/** The office that works on every Tulong program, whichever office the program itself names. */
const MSWDO = 'Municipal Social Welfare and Development Office';
/** Whether an office's own roles can take a step on this request. */
const holds = (office: string, { tab = '', item = '' }: Place, action: string) =>
  ROLES.some((r) => r.office === office && r.grant[tab]?.items[item]?.includes(action));

/**
 * Who can take one kind of step. The office a service names is only the one written on it: an Educational Assistance
 * application can name the Mayor's office, which only views, and Food / Relief names the MDRRMO, which can't open Tulong
 * at all. So an office is named when its own roles can take the step, else the MSWDO when it can, and otherwise nobody.
 * A barangay's document stays with the barangay hall, and a civil document with the civil registry.
 */
function whoTakes(place: Place, action: string): string {
  const office = (place.office ?? '').trim().replace(/^the\s+/i, '');
  const barangay = place.handledBy === 'barangay';
  const civil = !barangay && /civil registrar|civil registry/i.test(office);
  if (civil && action === 'Approve') return 'the Municipal Civil Registrar';
  const at = barangay ? 'barangay hall' : civil ? office : [office, MSWDO].find((o) => holds(o, place, action));
  return at ? (action === 'Approve' ? 'an approver' : 'staff') + ' at the ' + at : 'someone whose access includes it';
}

/**
 * Who takes the steps this account can't take (Kim, 25 Dec 2026): "Approving and rejecting is done by the Municipal Civil
 * Registrar." The locked buttons themselves are not shown. Only the civil registry's approver has a title here; for any
 * other office the line names the office alone, so it never invents one. '' when every step can be taken.
 */
export function whoDoesIt(steps: readonly AStep[], place: Place): string {
  const locked = steps.filter((s) => !s.allowed);
  const byWho = new Map<string, string[]>();
  for (const s of [...locked.filter((x) => x.action === 'Approve'), ...locked.filter((x) => x.action !== 'Approve')]) {
    const who = whoTakes(place, s.action);
    byWho.set(who, [...(byWho.get(who) ?? []), DOING[s.label] ?? s.label.toLowerCase()]);
  }
  return [...byWho].map(([who, doing]) => capital(list([...new Set(doing)])) + ' is done by ' + who + '.').join(' ');
}

/** Under a grey Release button: what is still missing. '' when the form is complete. */
export const releaseNeeds = (missing: readonly string[]): string =>
  missing.length ? 'To release, fill in: ' + missing.join(', ') + '.' : '';
