import type { FieldLabels } from './api-client';
import type { CoordinationAudit, CoordinationData, CoordinationHistory } from './coordination-api';
import { dateTime } from './dates';
import { plainKey } from './plain-words';

/**
 * The emergency coordination contact in words (owner's redesign, 8 Dec 2026): the 18 fields with plain labels in three
 * groups, their values as people read them, and the contact's audit entries as plain verbs. Pages show these; they never
 * show a raw field key or an ISO timestamp.
 */
export type ContactKey = keyof CoordinationData;
export type ContactKind = 'text' | 'long' | 'date' | 'ids' | 'group' | 'visibility' | 'office';

export const CONTACT_LABELS: Record<ContactKey, string> = {
  name: 'Name',
  organization: 'Organization',
  group: 'Service group',
  office_id: 'Office in charge',
  phone: 'Phone',
  website: 'Website',
  visibility: 'Shown to',
  public_location: 'Public location',
  private_location: 'Private location · staff only',
  barangay_ids: 'Barangays',
  event_ids: 'Disaster events',
  centre_ids: 'Centers',
  public_source_label: 'Public source label',
  source_evidence: 'Evidence',
  source_checked_at: 'Checked',
  source_expires_at: 'Expires',
  fallback: 'If unreachable',
  private_note: 'Private note · staff only',
};

export const CONTACT_KIND: Record<ContactKey, ContactKind> = {
  name: 'text',
  organization: 'text',
  group: 'group',
  office_id: 'office',
  phone: 'text',
  website: 'text',
  visibility: 'visibility',
  public_location: 'text',
  private_location: 'text',
  barangay_ids: 'ids',
  event_ids: 'ids',
  centre_ids: 'ids',
  public_source_label: 'text',
  source_evidence: 'long',
  source_checked_at: 'date',
  source_expires_at: 'date',
  fallback: 'text',
  private_note: 'long',
};

/** The three groups of the contact form, in the board's order (Contact, Location, Source). */
export const CONTACT_SECTIONS: readonly { title: string; icon: string; keys: readonly ContactKey[] }[] = [
  { title: 'Contact', icon: 'phone', keys: ['name', 'organization', 'group', 'office_id', 'phone', 'website', 'visibility'] },
  // Centers are left out: the server cannot check a center yet and refuses any (DIRECTORY_CENTRE_AUTHORITY_UNAVAILABLE).
  { title: 'Location', icon: 'pin', keys: ['public_location', 'private_location', 'barangay_ids', 'event_ids'] },
  {
    title: 'Source',
    icon: 'shield',
    keys: ['public_source_label', 'source_evidence', 'source_checked_at', 'source_expires_at', 'fallback', 'private_note'],
  },
];

export const VISIBILITY_LABELS: Record<CoordinationData['visibility'], string> = {
  internal: 'Staff only (internal)',
  public: 'Residents, once published',
};

export const AVAILABILITY_LABELS: Record<string, string> = {
  unknown: 'Unknown',
  reported_available: 'Reported available',
  reported_unavailable: 'Reported unavailable',
};

/**
 * How much each box of a contact takes: the server's own limits, so nothing typed is refused only after Save. `source` is
 * the whole source line (the choice's words and the link together); `reason` is why a contact is taken out.
 */
export const CONTACT_MAX = {
  name: 120,
  organization: 160,
  phone: 40,
  website: 1000,
  public_location: 300,
  private_location: 1000,
  private_note: 4000,
  source: 2000,
  reason: 2000,
} as const;

/** The server's `details[].path` for each field on the contact's writes, so a VALIDATION_FAILED names the field. */
export const CONTACT_FIELD_LABELS: FieldLabels = {
  ...Object.fromEntries(Object.entries(CONTACT_LABELS).map(([k, v]) => ['/data/' + k, v])),
  '/data/barangay_ids/*': 'Barangays',
  '/data/event_ids/*': 'Events',
  '/data/centre_ids/*': 'Centers',
  '/evidence': 'Verification evidence',
  '/checked_at': 'Checked',
  '/expires_at': 'Expires',
  '/reason': 'Reason',
  '/availability/value': 'Report',
  '/availability/source_evidence': 'Availability evidence',
  '/availability/checked_at': 'Availability checked',
  '/availability/expires_at': 'Availability expires',
};

/** Barangay, office and disaster-event names by id, when the page could read them; an id without a name shows as itself. */
export type ContactNames = ReadonlyMap<string, string>;

/** A field's value as people read it: "Not set", "None", a name for an id, "8 Dec 2026, 11:59 AM" for a date. */
export function contactValue(key: ContactKey, value: unknown, names: ContactNames = new Map()): string {
  const kind = CONTACT_KIND[key];
  if (Array.isArray(value)) return value.length ? value.map((id) => names.get(String(id)) ?? String(id)).join(', ') : 'None';
  const text = value === null || value === undefined ? '' : String(value).trim();
  if (!text) return 'Not set';
  if (kind === 'office') return names.get(text) ?? text;
  if (kind === 'date') return dateTime(text);
  if (kind === 'visibility') return VISIBILITY_LABELS[text as CoordinationData['visibility']] ?? text;
  return text;
}

/** What an audit entry did, in a plain verb; reads ("views") fold under Hide views. */
export interface AuditVerb {
  verb: string;
  view: boolean;
  icon: string;
  tone: string;
}
const VERBS: Record<string, Omit<AuditVerb, 'view'>> = {
  create: { verb: 'Created', icon: 'plus-circle', tone: 'green' },
  adopt: { verb: 'Adopted from the older directory', icon: 'plus-circle', tone: 'green' },
  edit: { verb: 'Edited', icon: 'edit', tone: 'blue' },
  verify: { verb: 'Verified', icon: 'check', tone: 'green' },
  publish: { verb: 'Published', icon: 'megaphone', tone: 'green' },
  withdraw: { verb: 'Withdrawn from the app', icon: 'x', tone: 'gold' },
  revoke: { verb: 'Verification revoked', icon: 'x', tone: 'rose' },
  availability: { verb: 'Availability reported', icon: 'clock', tone: 'blue' },
  order: { verb: 'Order changed', icon: 'arrow', tone: 'slate' },
  read: { verb: 'Viewed', icon: 'eye', tone: 'slate' },
  history_read: { verb: 'Viewed saved versions', icon: 'eye', tone: 'slate' },
  audit_read: { verb: 'Viewed history', icon: 'eye', tone: 'slate' },
};
export function auditVerb(action: string): AuditVerb {
  const key = action.replace(/^coordination\./, '');
  const known = VERBS[key];
  const view = key === 'read' || key.endsWith('_read');
  if (known) return { ...known, view };
  const words = plainKey(key.replace(/\./g, ' '));
  return { verb: words.charAt(0).toUpperCase() + words.slice(1), view, icon: view ? 'eye' : 'info', tone: 'slate' };
}

/** "by MDRRMO Staff 1 · MDRRMO staff"; "Unknown staff" without a name, and no role when none was recorded. */
export function auditActor(a: Pick<CoordinationAudit, 'actor_name' | 'actor_role'>): { name: string; role: string } {
  return { name: (a.actor_name ?? '').trim() || 'Unknown staff', role: (a.actor_role ?? '').trim() };
}

/** The version a write left (the audit's `revision.version`), or null. */
export function auditVersion(a: CoordinationAudit): number | null {
  const v = (a.revision as { version?: unknown } | null)?.version;
  return typeof v === 'number' ? v : null;
}

export interface FieldChange {
  key: ContactKey;
  label: string;
  before: string;
  after: string;
  /** The saved values themselves, for "Put back" (Flow 4, 17 Dec 2026). */
  from?: unknown;
  to?: unknown;
}

/**
 * An edit's changed fields, before → after, from the saved versions the page read (history snapshots): the version the
 * edit left against the newest one before it. Empty when either is not loaded. Fields hidden from this person read the
 * same on both sides, so they never show as changed.
 */
export function editChanges(
  a: CoordinationAudit,
  versions: readonly CoordinationHistory[],
  names: ContactNames = new Map(),
): FieldChange[] {
  const v = auditVersion(a);
  if (v === null) return [];
  const after = versions.find((h) => h.snapshot.version === v)?.snapshot.state?.data;
  const before = versions.filter((h) => h.snapshot.version < v).sort((x, y) => y.snapshot.version - x.snapshot.version)[0]?.snapshot
    .state?.data;
  if (!after || !before) return [];
  const out: FieldChange[] = [];
  for (const key of Object.keys(CONTACT_LABELS) as ContactKey[]) {
    if (JSON.stringify(before[key] ?? null) === JSON.stringify(after[key] ?? null)) continue;
    out.push({
      key,
      label: CONTACT_LABELS[key],
      before: contactValue(key, before[key], names),
      after: contactValue(key, after[key], names),
      from: before[key] ?? null,
      to: after[key] ?? null,
    });
  }
  return out;
}

/**
 * Section 33 (owner, 18 Dec 2026): the contact is one page of chips and dropdowns. The server's fields are unchanged; the
 * page fills them from these choices. Where the number came from: the choice and the link make the source label residents
 * see and the staff-only evidence.
 */
export interface SourceChoice {
  key: 'lgu' | 'memo' | 'agency' | 'called' | 'other';
  label: string;
  /** The words residents read before the link; empty for Other, where staff type their own. */
  says: string;
}
export const SOURCE_CHOICES: readonly SourceChoice[] = [
  { key: 'lgu', label: 'LGU website', says: 'Municipality of Milagros website' },
  { key: 'memo', label: 'Official letter or memo', says: 'Official letter or memo' },
  { key: 'agency', label: 'Agency’s own page', says: 'The agency’s own page' },
  { key: 'called', label: 'Called the office', says: 'Called the office' },
  { key: 'other', label: 'Other', says: '' },
];
export interface SourcePick {
  key: SourceChoice['key'];
  /** Other: the source in the staff's own words. */
  other: string;
  link: string;
}
/** A saved source label read back as a choice and a link ("Municipality of Milagros website, milagrosmasbate.gov.ph/company (checked 2 Oct 2026)"). */
export function sourcePick(label: string): SourcePick {
  const text = (label ?? '').trim();
  for (const c of SOURCE_CHOICES) {
    if (!c.says || !text.toLowerCase().startsWith(c.says.toLowerCase())) continue;
    const link = text
      .slice(c.says.length)
      .replace(/^\s*[,:;·-]\s*/, '')
      .replace(/\s*\(checked [^)]*\)\s*$/i, '')
      .trim();
    return { key: c.key, other: '', link };
  }
  return { key: text ? 'other' : 'lgu', other: text, link: '' };
}
/** The source label residents see: the choice's words (or the typed source) and the link. */
export function sourceLabel(p: SourcePick): string {
  const says = p.key === 'other' ? p.other.trim() : (SOURCE_CHOICES.find((c) => c.key === p.key)?.says ?? '');
  const link = p.link.trim();
  return says && link ? says + ', ' + link : says || link;
}
/** How much one of the source's two boxes still takes: the line they make together has one limit. */
export function sourceRoom(p: SourcePick, box: 'link' | 'other'): number {
  const rest = box === 'link' ? sourceLabel({ ...p, link: '' }) : p.link.trim();
  return Math.max(0, CONTACT_MAX.source - (rest ? rest.length + 2 : 0));
}
/** The two things residents are told to do when the line does not answer. */
export const FALLBACK_CHOICES: readonly { key: string; label: string; says: string }[] = [
  { key: '911', label: 'Call 911', says: 'If this line does not answer, call 911.' },
  { key: 'hall', label: 'Go to the nearest barangay hall', says: 'If this line does not answer, go to the nearest barangay hall.' },
];
/** How long a source is good for, from Checked on. */
export const GOOD_FOR: readonly { months: number; label: string }[] = [
  { months: 6, label: '6 mo' },
  { months: 12, label: '1 year' },
  { months: 24, label: '2 years' },
];
/** A test call's Working or Not working lasts this long, then the line reads Not checked again. */
export const LINE_DAYS = 3;
export const LINE_LABELS: Record<CoordinationAvailabilityValue, string> = {
  unknown: 'Not checked',
  reported_available: 'Working',
  reported_unavailable: 'Not working',
};
type CoordinationAvailabilityValue = 'unknown' | 'reported_available' | 'reported_unavailable';
/** Why a contact is taken out of the app or loses Verified. */
export const TAKE_OUT_REASONS = ['The number no longer works', 'Moved to another number', 'Duplicate', 'Other'] as const;
/** The icon beside each service in the directory. */
export const GROUP_ICONS: Record<CoordinationData['group'], string> = {
  MDRRMO: 'shield',
  Responder: 'alert',
  PNP: 'id',
  BFP: 'drop',
  Hospital: 'heart',
  Agency: 'building',
};
