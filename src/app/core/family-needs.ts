/**
 * A family's recorded support needs (the server's vulnerability record, `private_needs` on an evacuee family)
 * in plain words for staff. The record holds ids, codes and nested objects; nothing here shows an id.
 * Labels and answers follow the resident app (Upupapp/Milagros-Mobile, remote_household_support_screen.dart):
 * "Medical support during evacuation", "Help with walking or moving", "Help to evacuate", "Senior citizen",
 * "Person with disability", "Infant"; answers Yes / No / Not sure.
 */

type Need = 'unknown' | 'none' | 'required';
type Flag = 'unknown' | 'yes' | 'no';
interface Support {
  status: Need;
  help: string;
}
interface MemberSupport {
  individual_id: string;
  medical?: Support;
  mobility?: Support;
  assisted?: Support;
  senior?: Flag;
  pwd?: Flag;
  infant?: Flag;
}
interface Words {
  pickup?: string;
  transport?: string;
  support?: string;
  centre?: string;
  team?: string;
}
interface NeedsRecord {
  members?: MemberSupport[];
  preferences?: Words;
  plan?: Words;
  validation?: { state?: string };
  updated_at?: string;
}

export interface MemberNeedsView {
  name: string;
  /** Help the member needs, each with what the help is. */
  needs: { label: string; help: string }[];
  /** Groups the member belongs to (answered Yes). */
  groups: string[];
  /** Questions answered "Not sure". */
  unsure: string[];
}
export interface FamilyNeedsView {
  members: MemberNeedsView[];
  /** One line for the folded summary, such as "1 of 3 members needs help". */
  headline: string;
  /** What the resident said about getting to a centre, then what staff planned. Empty answers are left out. */
  resident: { label: string; value: string }[];
  planned: { label: string; value: string }[];
  /** Whether staff checked the record, in words. */
  checked: string;
  updatedAt: string | null;
}

const SUPPORTS: [keyof Pick<MemberSupport, 'medical' | 'mobility' | 'assisted'>, string][] = [
  ['medical', 'Medical support during evacuation'],
  ['mobility', 'Help with walking or moving'],
  ['assisted', 'Help to evacuate'],
];
const FLAGS: [keyof Pick<MemberSupport, 'senior' | 'pwd' | 'infant'>, string][] = [
  ['senior', 'Senior citizen'],
  ['pwd', 'Person with disability'],
  ['infant', 'Infant'],
];
const RESIDENT: [keyof Words, string][] = [
  ['pickup', 'Pickup point'],
  ['transport', 'Transport'],
  ['support', 'Support'],
  ['centre', 'Preferred centre'],
];
const PLANNED: [keyof Words, string][] = [
  ['pickup', 'Pickup point'],
  ['transport', 'Transport'],
  ['support', 'Support'],
  ['centre', 'Centre'],
  ['team', 'Team'],
];
const CHECKED: Record<string, string> = {
  confirmed: 'Checked by staff',
  needs_correction: 'Staff asked for a correction',
  needs_validation: 'Not checked by staff yet',
};

function words(source: Words | undefined, keys: [keyof Words, string][]) {
  return keys.map(([k, label]) => ({ label, value: (source?.[k] ?? '').trim() })).filter((r) => r.value);
}

/** Null when the record is missing or not the expected shape, so the page shows nothing rather than a dump. */
export function familyNeeds(record: unknown, members: { member_id: string; name: string }[]): FamilyNeedsView | null {
  if (!record || typeof record !== 'object') return null;
  const r = record as NeedsRecord;
  if (!Array.isArray(r.members)) return null;
  const names = new Map(members.map((m) => [m.member_id, m.name]));
  const rows = r.members.map((m) => ({
    name: names.get(m.individual_id) ?? 'A member no longer in this family',
    needs: SUPPORTS.filter(([k]) => m[k]?.status === 'required').map(([k, label]) => ({ label, help: (m[k]?.help ?? '').trim() })),
    groups: FLAGS.filter(([k]) => m[k] === 'yes').map(([, label]) => label),
    unsure: [
      ...SUPPORTS.filter(([k]) => !m[k] || m[k]?.status === 'unknown').map(([, label]) => label),
      ...FLAGS.filter(([k]) => !m[k] || m[k] === 'unknown').map(([, label]) => label),
    ],
  }));
  const needing = rows.filter((m) => m.needs.length).length;
  return {
    members: rows,
    headline: !rows.length
      ? 'No members recorded'
      : needing
        ? `${needing} of ${rows.length} ${rows.length === 1 ? 'member needs' : needing === 1 ? 'members needs' : 'members need'} help`
        : 'No one needs help',
    resident: words(r.preferences, RESIDENT),
    planned: words(r.plan, PLANNED),
    checked: CHECKED[r.validation?.state ?? ''] ?? 'Not checked by staff yet',
    updatedAt: r.updated_at ?? null,
  };
}
