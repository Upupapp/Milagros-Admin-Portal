import type { ContentItem } from '../../core/content-api';
import { tabByKey } from '../../core/nav';
import { Area, lines, nullIfBlank, orNot, s, taken, when } from './content-areas';
import { fmtDate } from '../../core/dates';
import { num } from '../../core/money';
import { barangayHall } from '../../core/barangays';
import { statusText, toneOf } from '../../core/status';
import { codeProblem } from './template-help';
import type { TabGrant } from '../../core/access';
import { contactActionWords, contactActions } from '../../core/contacts-access';

/**
 * A5 lists from the backend (API mode), on the same board as A4 content: Directory (offices, officials, barangay
 * halls), Support (Help & FAQ, problem reports, privacy requests), notification templates, and System settings
 * (data retention; barangays and status labels are read-only reference data).
 *
 * v1.1.5: every write sends `expected_version` (0 for a retention rule never set); a 409 VERSION_CONFLICT reloads the
 * record (single GET for offices, officials and halls; from the list for FAQ, templates and retention) and shows the
 * yellow warning with the changed fields tagged Updated.
 */
/**
 * The offices whose head the app takes from Elected officials, by the same keys (Milagros-Mobile
 * `services/api/directory_api.dart`, `_electedHead`): a name typed on the office never reaches residents (desk-X01).
 */
const ELECTED_HEAD = new Set(['mayors-office', 'vice-mayor']);
const ELECTED_KEPT = {
  when: (x: ContentItem) => ELECTED_HEAD.has(s(x['key'])),
  text: 'Change it in',
  label: 'Elected officials',
  tab: 'directory',
  sub: 'elected-officials',
};
const yesNo = (v: unknown) => (v ? 'Yes' : 'No');
const shownPill = (x: ContentItem) => toneOf(shownText(x));
const shownText = (x: ContentItem) => (x['shown'] === false ? 'Hidden' : 'Shown');
const KIND_LABELS: Record<string, string> = {
  executive: 'Executive',
  sb_member: 'Sangguniang Bayan member',
  ex_officio: 'Ex officio member',
};
const ACTION_LABELS: Record<string, string> = { archive: 'Archive', delete: 'Delete', keep: 'Keep' };
/** dash-25: the words staff and residents see elsewhere, without the server's version tags. */
const templateWords = (v: unknown) =>
  statusText(s(v))
    .replace(/\s*\(v\d+(\.\d+)*\)/g, '')
    .trim();
const toNum = (v: unknown) => (s(v).trim() === '' ? undefined : Number(v));
/** ["Residents · 2 pages", "Dokyu · 5 pages"…] from a role's grant tree: each section and how many of its pages. */
function grantList(g: unknown): string[] {
  if (!g || typeof g !== 'object') return [];
  return Object.entries(g as Record<string, { subs?: string[] }>).map(([tab, v]) => {
    const n = v.subs?.length ?? 0;
    return (tabByKey(tab)?.label ?? tab) + ' · ' + n + (n === 1 ? ' page' : ' pages');
  });
}
/** Flow 4 (17 Dec 2026): what a role lets its holders do with emergency contacts, in words. */
function contactsBox(x: ContentItem): string {
  const actions = contactActions(x['grant'] as Record<string, TabGrant> | undefined);
  return actions.includes('View') ? contactActionWords(actions) + '.' : "Can't open emergency contacts.";
}
/** "Residents (2), Dokyu (5)…", or "No access yet". */
function grantSummary(g: unknown): string {
  return grantList(g).join(', ') || 'No access yet';
}
const scopeText = (x: ContentItem) => (x['scope'] === 'barangay' ? 'Own barangays' : 'Whole LGU');
const holdersOf = (x: ContentItem) => (Array.isArray(x['holders']) ? (x['holders'] as unknown[]) : []);
/** Flow 4 (17 Dec 2026): staff names by person ID, read by the Roles board, so "Held by" names people instead of IDs. */
const HOLDER_NAMES = new Map<string, string>();
export function setRoleHolderNames(names: Iterable<readonly [string, string]>) {
  HOLDER_NAMES.clear();
  for (const [id, name] of names) HOLDER_NAMES.set(id, name);
}
const holderName = (h: unknown) =>
  typeof h === 'string' ? (HOLDER_NAMES.get(h) ?? '') : s((h as Record<string, unknown> | null)?.['name'] ?? '');
/**
 * "Content Editor 1, MSWDO Staff 2", or "Content Editor 1 and 1 other staff member": a holder the staff list doesn't
 * name (an account this person can't see) is counted, never shown as its record ID (live test, 17 Dec 2026).
 */
export function holderWords(holders: unknown[]): string {
  const named = holders.map(holderName).filter(Boolean);
  const other = holders.length - named.length;
  if (!holders.length) return 'Nobody yet';
  const rest = other ? other + (named.length ? ' other' : '') + (other === 1 ? ' staff member' : ' staff members') : '';
  if (!named.length) return rest;
  return rest ? named.join(', ') + ' and ' + rest : named.join(', ');
}
const kindText = (x: ContentItem) =>
  x['built_in'] ? (x['customized_at'] ? 'Built-in, changed here on ' + fmtDate(s(x['customized_at'])) : 'Built-in') : 'Added here';

const del = (noun: string, need: string) => ({
  verb: 'delete',
  label: 'Delete',
  need,
  danger: true,
  when: () => true,
  done: `The ${noun} was deleted.`,
  confirm: `Delete this ${noun}? Residents stop seeing it in the app. This cannot be undone.`,
});

/** Support › Help & FAQ: the Section choice that asks for a new section's name. */
const NEW_SECTION = '+new';

/** What a completed deletion removed, by the server's record names (support/service.ts eraseResident). */
const ERASED_LABELS: Record<string, string> = {
  devices: 'Signed-in phones',
  notification_preferences: 'Notification settings',
  notifications: 'Notifications',
  post_likes: 'Likes',
  post_saves: 'Saved posts',
  post_viewers: 'Post views',
  event_interests: 'Events marked Interested',
  post_comments: 'Comments',
  wallet_ids: 'IDs in the wallet',
  signatures: 'Signature',
  master_file_documents: 'Master file documents',
  emergency_contacts: 'Emergency contacts',
  resident_id_claims: 'Resident ID opening record',
  verification_documents: 'Verification documents',
  document_requests: 'Document requests',
  assistance_applications: 'Assistance applications',
  request_chat_messages: 'Request chat messages',
  payments: 'Payments',
  incident_reports: 'Incident reports',
  individuals: 'Personal details',
  resident_profiles: 'Resident profile',
  files: 'Pictures and files',
  advisory_accountability: 'Advisory records',
  evacuation_accountability: 'Evacuation records',
  relief_accountability: 'Relief records',
  audit_log: 'Audit log',
};
const erasedLabel = (key: string, given = '') =>
  (given !== key && given) || (ERASED_LABELS[key] ?? key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()));
/** The server's reason; deletions completed before 25 Dec 2026 kept a technical one, said here in plain words. */
const keptReason = (r: string) => (/retention policy|erasure policy/i.test(r) ? 'Kept: the LGU has no deletion rule for it yet' : r);
type Erasure = { erased?: Record<string, number>; kept?: { record: string; label?: string; count?: number; reason?: string }[] };
const erasureOf = (x: ContentItem) => (x['erasure'] ?? null) as Erasure | null;
const deletionDone = (x: ContentItem) => x['type'] === 'delete' && x.status === 'Released';
const WAIT = 'Still being worked out. Open this request again in a minute.';
/** desk-X04: what the deletion removed and kept, one record type per line. */
const erasedText = (x: ContentItem) => {
  const e = erasureOf(x);
  if (!e) return WAIT;
  return (
    Object.entries(e.erased ?? {})
      .map(([k, n]) => erasedLabel(k) + ': ' + num(n))
      .join('\n') || 'Nothing'
  );
};
const keptText = (x: ContentItem) => {
  const e = erasureOf(x);
  if (!e) return WAIT;
  return (
    (e.kept ?? [])
      .map(
        (k) => erasedLabel(k.record, k.label) + (k.count ? ' (' + num(k.count) + ')' : '') + (k.reason ? ': ' + keptReason(k.reason) : ''),
      )
      .join('\n') || 'Nothing'
  );
};

/**
 * SUP-09: a problem report's messages after the first one, oldest first. `messages` has both sides (the server says "you"
 * for the resident); an older server sends only the staff replies.
 */
function reportThread(x: ContentItem): { who: string; text: string; at: string }[] {
  const rows = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : null);
  const replies = rows(x['replies']) ?? [];
  const messages = rows(x['messages']);
  if (!messages) return replies.map((r) => ({ who: orNot(r['by'], 'Office'), text: s(r['text']), at: s(r['at']) }));
  return messages
    .filter((m, i) => !(i === 0 && m['from'] !== 'office' && s(m['text']) === s(x['text'])))
    .map((m) => ({
      who:
        m['from'] === 'office'
          ? s(m['by']) || s(replies.find((r) => r['at'] === m['at'] && r['text'] === m['text'])?.['by']) || 'Office'
          : s(x['name']) || 'Resident',
      text: s(m['text']),
      at: s(m['at']),
    }));
}

export const A5_AREAS: Record<string, Area> = {
  roles: {
    key: 'roles',
    tab: 'access',
    sub: 'roles',
    item: 'Roles',
    path: '/staff/roles',
    title: 'Roles',
    noun: 'role',
    idKey: 'key',
    listOnly: true,
    search: true,
    name: (x) => s(x['title']),
    columns: [
      { label: 'Role', keys: ['title'], value: (x) => s(x['title']) },
      { label: 'Office', keys: ['office'], value: (x) => s(x['office']) },
      { label: 'Level', keys: ['level'], value: (x) => s(x['level']), nowrap: true },
      { label: 'Barangays', keys: ['scope'], value: scopeText, nowrap: true },
      { label: 'Holders', keys: ['holders'], value: (x) => String(holdersOf(x).length), nowrap: true },
    ],
    // Owner's board 27 B (8 Dec 2026): a two-line list with a level filter; the chosen role large on the right.
    master: {
      sub: (x) => [s(x['office']).trim(), s(x['level']).trim()].filter(Boolean).join(' · '),
      count: (x) => holdersOf(x).length,
      countLabel: 'holder',
      filter: { label: 'Filter by level', options: ['Elected', 'Head', 'Staff'], of: (x) => s(x['level']) },
      chips: (x) => [
        { text: kindText(x), tone: x['built_in'] ? 'slate' : 'gold', keys: ['built_in', 'customized_at'] },
        ...(s(x['level']) ? [{ text: s(x['level']), tone: 'slate', keys: ['level'] }] : []),
        { text: scopeText(x), tone: 'brand-soft', keys: ['scope'] },
      ],
      boxes: [
        { label: 'Office', keys: ['office'], value: (x) => orNot(x['office']) },
        { label: 'Group', keys: ['group'], value: (x) => orNot(x['group']) },
        // Owner, 18 Dec 2026: the law behind a position is not shown on the role; it is kept in docs/ROLES.md and on
        // the role's form (Legal basis), where a new role records where its title comes from.
        {
          label: 'Held by',
          keys: ['holders'],
          value: (x) => holderWords(holdersOf(x)),
        },
        { label: 'Note', keys: ['note'], value: (x) => orNot(x['note']) },
        { label: 'With emergency contacts', keys: ['grant'], value: contactsBox },
      ],
      // Owner, 18 Dec 2026: a role carries what it can do; it is set here, once, not on each person.
      tags: {
        label: 'What this role can do',
        keys: ['grant'],
        of: (x) => grantList(x['grant']),
        none: 'Nothing yet. Press Change to choose what this role can do.',
        change: (x) => ({
          link: '/access/roles',
          query: { id: s(x['key']), tab: 'access' },
          label: 'Change what ' + s(x['title']) + ' can do',
        }),
      },
      icon: 'shield',
      search: 'Search roles or offices',
      pageSize: 8,
    },
    facts: [
      { label: 'Office', keys: ['office'], value: (x) => orNot(x['office']) },
      { label: 'Group', keys: ['group'], value: (x) => orNot(x['group']) },
      { label: 'Access', keys: ['grant'], value: (x) => grantSummary(x['grant']) },
      {
        label: 'Held by',
        keys: ['holders'],
        value: (x) => holderWords(holdersOf(x)),
      },
      {
        label: 'Kind',
        keys: ['built_in', 'customized_at'],
        value: (x) =>
          x['built_in'] ? (x['customized_at'] ? 'Built-in, changed here on ' + fmtDate(s(x['customized_at'])) : 'Built-in') : 'Added here',
      },
      { label: 'Note', keys: ['note'], value: (x) => orNot(x['note']) },
    ],
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true, min: 2, max: 120 },
      { key: 'office', label: 'Office', type: 'text', max: 120 },
      { key: 'group', label: 'Group', type: 'text', max: 80 },
      { key: 'level', label: 'Level', type: 'select', options: ['Staff', 'Head', 'Elected'] },
      {
        key: 'scope',
        // Same word as a person's Barangays row in Admin users (owner, 18 Dec 2026: one vocabulary in Access control).
        label: 'Barangays',
        type: 'select',
        options: ['lgu', 'barangay'],
        optionLabel: (v) => (v === 'barangay' ? "Only each person's own barangays" : 'Whole LGU'),
      },
      {
        key: 'basis',
        label: 'Legal basis (optional)',
        type: 'text',
        max: 240,
        hint: 'The law or ordinance that creates this position, so its title can be checked. Not shown on the role.',
      },
      { key: 'note', label: 'Note', type: 'textarea', max: 500 },
    ],
    createNeed: 'Grant',
    editNeed: 'Grant',
    values: (x) => ({
      title: x['title'] ?? '',
      office: x['office'] ?? '',
      group: x['group'] ?? '',
      level: x['level'] ?? 'Staff',
      scope: x['scope'] ?? 'lgu',
      basis: x['basis'] ?? '',
      note: x['note'] ?? '',
    }),
    body: (v, creating) => ({
      title: s(v['title']).trim(),
      office: s(v['office']).trim(),
      group: s(v['group']).trim(),
      level: v['level'] || 'Staff',
      scope: v['scope'] || 'lgu',
      basis: s(v['basis']).trim(),
      note: nullIfBlank(v['note']),
      ...(creating ? { grant: {} } : {}),
    }),
    actions: [
      {
        verb: 'delete',
        label: 'Delete',
        need: 'Revoke',
        danger: true,
        when: (x) => !x['built_in'],
        done: 'The role was deleted.',
        confirm: (x) => `Delete the role "${s(x['title'])}"? People who hold it must be given another role first. This cannot be undone.`,
      },
    ],
    empty: 'No roles yet.',
  },
  offices: {
    key: 'offices',
    tab: 'directory',
    sub: 'offices-and-heads',
    item: 'Offices & heads',
    path: '/staff/directory/offices',
    title: 'Offices & heads',
    noun: 'office',
    hasOne: true,
    name: (x) => s(x['name']),
    columns: [
      { label: 'Office', keys: ['name'], value: (x) => s(x['name']) },
      {
        label: 'Head',
        keys: ['head_name', 'head_title'],
        value: (x) => orNot(x['head_name'], 'No head named') + (x['head_title'] ? ' · ' + s(x['head_title']) : ''),
      },
      { label: 'Phone', keys: ['phone'], value: (x) => orNot(x['phone']), nowrap: true },
      { label: 'In the app', keys: ['shown'], value: shownText, pill: shownPill, nowrap: true },
    ],
    facts: [
      { label: 'Subtitle', keys: ['subtitle'], value: (x) => orNot(x['subtitle']) },
      { label: 'Head', keys: ['head_name'], value: (x) => orNot(x['head_name']) },
      { label: 'Head title', keys: ['head_title'], value: (x) => orNot(x['head_title']) },
      { label: 'Location', keys: ['location'], value: (x) => orNot(x['location']) },
      { label: 'Phone', keys: ['phone'], value: (x) => orNot(x['phone']) },
      { label: 'Email', keys: ['email'], value: (x) => orNot(x['email']) },
      { label: 'Handles', keys: ['handles'], value: (x) => lines(x['handles']).join(', ') || 'None listed' },
      { label: 'Open five days', keys: ['five_days'], value: (x) => yesNo(x['five_days']) },
      { label: 'Order', keys: ['sort'], value: (x) => s(x['sort']) },
    ],
    fields: [
      { key: 'name', label: 'Office name', type: 'text', required: true, min: 2, max: 120 },
      { key: 'subtitle', label: 'Subtitle', type: 'text', max: 160, keptIn: ELECTED_KEPT },
      {
        key: 'head_name',
        label: 'Head',
        type: 'text',
        max: 120,
        keptIn: { ...ELECTED_KEPT, text: 'Change the name in' },
      },
      { key: 'head_title', label: 'Head title', type: 'text', max: 120, keptIn: ELECTED_KEPT },
      { key: 'location', label: 'Location', type: 'text', max: 200 },
      { key: 'phone', label: 'Phone', type: 'text', max: 40 },
      { key: 'email', label: 'Email', type: 'text', max: 120 },
      { key: 'handles_heading', label: 'Heading above what it handles', type: 'text', max: 60 },
      { key: 'handles', label: 'What it handles (one per line)', type: 'lines' },
      { key: 'five_days', label: 'Open five days a week', type: 'check' },
      { key: 'shown', label: 'Shown in the app', type: 'check' },
      { key: 'sort', label: 'Order', type: 'number', min: 0, max: 999 },
    ],
    createNeed: 'Edit',
    editNeed: 'Edit',
    values: (x) => ({
      name: x['name'] ?? '',
      subtitle: x['subtitle'] ?? '',
      head_name: x['head_name'] ?? '',
      head_title: x['head_title'] ?? '',
      location: x['location'] ?? '',
      phone: x['phone'] ?? '',
      email: x['email'] ?? '',
      handles_heading: x['handles_heading'] ?? '',
      handles: lines(x['handles']).join('\n'),
      five_days: !!x['five_days'],
      shown: x['shown'] !== false,
      sort: x['sort'] ?? '',
    }),
    body: (v) => ({
      name: s(v['name']).trim(),
      subtitle: s(v['subtitle']).trim(),
      head_name: nullIfBlank(v['head_name']),
      head_title: nullIfBlank(v['head_title']),
      location: s(v['location']).trim(),
      phone: nullIfBlank(v['phone']),
      email: nullIfBlank(v['email']),
      handles_heading: s(v['handles_heading']).trim(),
      handles: lines(v['handles']),
      five_days: !!v['five_days'],
      shown: !!v['shown'],
      ...(toNum(v['sort']) !== undefined ? { sort: toNum(v['sort']) } : {}),
    }),
    actions: [del('office', 'Edit')],
    empty: 'No offices are listed yet.',
  },
  officials: {
    key: 'officials',
    tab: 'directory',
    sub: 'elected-officials',
    item: 'Elected officials',
    path: '/staff/directory/officials',
    title: 'Elected officials',
    noun: 'official',
    hasOne: true,
    name: (x) => s(x['name']),
    columns: [
      { label: 'Name', keys: ['name'], value: (x) => s(x['name']) },
      { label: 'Position', keys: ['position'], value: (x) => s(x['position']) },
      { label: 'Kind', keys: ['kind'], value: (x) => KIND_LABELS[s(x['kind'])] ?? s(x['kind']) },
      { label: 'Term', keys: ['term'], value: (x) => orNot(x['term']), nowrap: true },
      { label: 'In the app', keys: ['shown'], value: shownText, pill: shownPill, nowrap: true },
    ],
    facts: [
      { label: 'Position', keys: ['position'], value: (x) => s(x['position']) },
      { label: 'Kind', keys: ['kind'], value: (x) => KIND_LABELS[s(x['kind'])] ?? s(x['kind']) },
      { label: 'Term', keys: ['term'], value: (x) => orNot(x['term']) },
      { label: 'Source', keys: ['source'], value: (x) => orNot(x['source']) },
      { label: 'Order', keys: ['sort'], value: (x) => s(x['sort']) },
    ],
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, min: 2, max: 120 },
      { key: 'position', label: 'Position', type: 'text', required: true, min: 2, max: 120 },
      {
        key: 'kind',
        label: 'Kind',
        type: 'select',
        options: ['executive', 'sb_member', 'ex_officio'],
        optionLabel: (v) => KIND_LABELS[v] ?? v,
      },
      { key: 'term', label: 'Term', type: 'text', max: 40, hint: 'For example 2025–2028.' },
      {
        key: 'source',
        label: 'Source',
        type: 'text',
        required: true,
        min: 5,
        max: 200,
        hint: 'Where this comes from, for example the COMELEC certificate of canvass.',
      },
      { key: 'shown', label: 'Shown in the app', type: 'check' },
      { key: 'sort', label: 'Order', type: 'number', min: 0, max: 999 },
    ],
    createNeed: 'Edit',
    editNeed: 'Edit',
    values: (x) => ({
      name: x['name'] ?? '',
      position: x['position'] ?? '',
      kind: x['kind'] ?? 'executive',
      term: x['term'] ?? '',
      source: x['source'] ?? '',
      shown: x['shown'] !== false,
      sort: x['sort'] ?? '',
    }),
    body: (v) => ({
      name: s(v['name']).trim(),
      position: s(v['position']).trim(),
      kind: v['kind'] || 'executive',
      term: nullIfBlank(v['term']),
      source: s(v['source']).trim(),
      shown: !!v['shown'],
      ...(toNum(v['sort']) !== undefined ? { sort: toNum(v['sort']) } : {}),
    }),
    actions: [del('official', 'Edit')],
    empty: 'No elected officials are listed yet.',
  },
  halls: {
    key: 'halls',
    tab: 'directory',
    sub: 'barangay-halls',
    item: 'Barangay halls',
    path: '/staff/directory/halls',
    title: 'Barangay halls',
    noun: 'barangay hall',
    hasOne: true,
    search: false,
    name: (x) => s(x['hall_name']) || barangayHall(s(x['barangay'])),
    columns: [
      { label: 'Hall', keys: ['hall_name'], value: (x) => s(x['hall_name']) || barangayHall(s(x['barangay'])) },
      { label: 'Barangay', keys: ['barangay'], value: (x) => s(x['barangay']), nowrap: true },
      { label: 'Captain', keys: ['captain'], value: (x) => orNot(x['captain']) },
      { label: 'Contact', keys: ['contact'], value: (x) => orNot(x['contact']), nowrap: true },
      { label: 'In the app', keys: ['shown'], value: shownText, pill: shownPill, nowrap: true },
    ],
    facts: [
      { label: 'Barangay', keys: ['barangay'], value: (x) => s(x['barangay']) },
      { label: 'Address', keys: ['address'], value: (x) => orNot(x['address']) },
      { label: 'Captain', keys: ['captain'], value: (x) => orNot(x['captain']) },
      { label: 'Contact', keys: ['contact'], value: (x) => orNot(x['contact']) },
      { label: 'Hours', keys: ['hours_note'], value: (x) => orNot(x['hours_note'], 'Not yet available') },
    ],
    fields: [
      { key: 'hall_name', label: 'Hall name', type: 'text', required: true, min: 2, max: 120 },
      { key: 'address', label: 'Address', type: 'text', max: 200 },
      { key: 'captain', label: 'Punong barangay', type: 'text', max: 120 },
      { key: 'contact', label: 'Contact', type: 'text', max: 60 },
      { key: 'hours_note', label: 'Hours note', type: 'text', max: 160 },
      { key: 'shown', label: 'Shown in the app', type: 'check' },
    ],
    createNeed: null,
    editNeed: 'Edit',
    values: (x) => ({
      hall_name: x['hall_name'] ?? '',
      address: x['address'] ?? '',
      captain: x['captain'] ?? '',
      contact: x['contact'] ?? '',
      hours_note: x['hours_note'] ?? '',
      shown: x['shown'] !== false,
    }),
    body: (v) => ({
      hall_name: s(v['hall_name']).trim(),
      address: nullIfBlank(v['address']),
      captain: nullIfBlank(v['captain']),
      contact: nullIfBlank(v['contact']),
      hours_note: nullIfBlank(v['hours_note']),
      shown: !!v['shown'],
    }),
    actions: [],
    empty: 'No barangay halls are listed.',
  },
  faq: {
    key: 'faq',
    tab: 'support',
    sub: 'help-and-faq',
    item: 'Help & FAQ',
    path: '/staff/faq',
    title: 'Help & FAQ',
    bannerPill: 'In the app',
    noun: 'question',
    listOnly: true,
    search: true,
    localSearch: {
      lines: (x) => [
        ['Answer', s(x['answer'])],
        ['Section', s(x['section'])],
      ],
    },
    statuses: ['All', 'Published', 'Draft'],
    name: (x) => s(x['question']),
    columns: [
      { label: 'Question', keys: ['question'], value: (x) => s(x['question']) },
      { label: 'Section', keys: ['section'], value: (x) => s(x['section']), nowrap: true },
      { label: 'Updated', keys: ['updated_at'], value: (x) => when(x['updated_at']), nowrap: true },
    ],
    facts: [
      { label: 'Section', keys: ['section'], value: (x) => s(x['section']) },
      { label: 'Answer', keys: ['answer'], value: (x) => s(x['answer']) },
      { label: 'Order', keys: ['sort'], value: (x) => s(x['sort']) },
      {
        label: 'Last edit',
        keys: ['edited_by', 'updated_at'],
        value: (x) => when(x['updated_at']) + (x['edited_by'] ? ' by ' + s(x['edited_by']) : ''),
      },
    ],
    fields: [
      {
        key: 'section',
        label: 'Section',
        type: 'select',
        optionsFrom: 'sections',
        options: [NEW_SECTION],
        optionLabel: () => 'Add a new section',
        blank: 'Choose a section',
        required: true,
      },
      {
        key: 'new_section',
        label: 'New section',
        type: 'text',
        required: true,
        min: 2,
        max: 60,
        showWhen: (v) => v['section'] === NEW_SECTION,
        check: (v, c) => (taken('section', v, { ...c, item: null }) ? 'this section is already in the list. Choose it there' : null),
      },
      {
        key: 'question',
        label: 'Question',
        type: 'text',
        required: true,
        min: 5,
        max: 200,
        check: (v, c) => (taken('question', v, c) ? 'this question is already here. Edit that one instead' : null),
      },
      { key: 'answer', label: 'Answer', type: 'textarea', required: true, min: 10, max: 4000 },
      {
        key: 'status',
        label: 'Status',
        type: 'select',
        options: ['Published', 'Draft'],
        optionLabel: (v) => (v === 'Draft' ? 'Draft (not in the app)' : 'Published (in the app)'),
      },
      { key: 'sort', label: 'Order', type: 'number', min: 0, max: 999 },
    ],
    createNeed: 'Reply',
    editNeed: 'Reply',
    values: (x) => ({
      section: x['section'] ?? '',
      question: x['question'] ?? '',
      answer: x['answer'] ?? '',
      status: x['status'] ?? 'Published',
      sort: x['sort'] ?? '',
    }),
    body: (v) => ({
      section: s(v['section'] === NEW_SECTION ? v['new_section'] : v['section']).trim(),
      question: s(v['question']).trim(),
      answer: s(v['answer']).trim(),
      status: v['status'] || 'Published',
      ...(toNum(v['sort']) !== undefined ? { sort: toNum(v['sort']) } : {}),
    }),
    actions: [del('question', 'Reply')],
    empty: 'No questions yet.',
  },
  templates: {
    key: 'templates',
    tab: 'notifications',
    sub: 'templates',
    item: 'Templates',
    path: '/staff/notification-templates',
    title: 'Templates',
    noun: 'template',
    listOnly: true,
    idKey: 'key',
    statuses: ['All', 'Active', 'Paused'],
    name: (x) => templateWords(x['name']),
    columns: [
      { label: 'Template', keys: ['name'], value: (x) => templateWords(x['name']) },
      { label: 'Sent when', keys: ['when'], value: (x) => templateWords(x['when']) },
      { label: 'Updated', keys: ['updated_at'], value: (x) => when(x['updated_at']), nowrap: true },
    ],
    facts: [
      { label: 'Sent when', keys: ['when'], value: (x) => templateWords(x['when']) },
      { label: 'Title', keys: ['title'], value: (x) => s(x['title']) },
      { label: 'Text', keys: ['body'], value: (x) => s(x['body']) },
      {
        label: 'Last edit',
        keys: ['edited_by', 'updated_at'],
        value: (x) => fmtDate(s(x['updated_at'])) + (x['edited_by'] ? ' by ' + s(x['edited_by']) : ''),
      },
    ],
    fields: [
      {
        key: 'title',
        label: 'Title',
        type: 'text',
        required: true,
        min: 2,
        max: 120,
        check: (v, c) => codeProblem('title', v, c.item),
      },
      {
        key: 'body',
        label: 'Text',
        type: 'textarea',
        required: true,
        min: 2,
        max: 500,
        check: (v, c) => codeProblem('body', v, c.item),
      },
      {
        key: 'status',
        label: 'Status',
        type: 'select',
        options: ['Active', 'Paused'],
        optionLabel: (v) => (v === 'Paused' ? 'Paused (no phone alert)' : 'Active (sent)'),
      },
    ],
    createNeed: null,
    editNeed: 'Send',
    values: (x) => ({ title: x['title'] ?? '', body: x['body'] ?? '', status: x['status'] ?? 'Active' }),
    body: (v) => ({ title: s(v['title']).trim(), body: s(v['body']).trim(), status: v['status'] || 'Active' }),
    actions: [],
    empty: 'No templates.',
  },
  problems: {
    key: 'problems',
    tab: 'support',
    sub: 'problem-reports',
    item: 'Problem reports',
    path: '/staff/problem-reports',
    title: 'Problem reports',
    noun: 'report',
    hasOne: true,
    scoped: true,
    statuses: ['All', 'New', 'Replied', 'Closed'],
    name: (x) => s(x['ref']),
    columns: [
      { label: 'Report', keys: ['ref'], value: (x) => s(x['ref']) },
      { label: 'About', keys: ['about', 'category'], value: (x) => s(x['about'] || x['category']) },
      { label: 'From', keys: ['name', 'barangay'], value: (x) => s(x['name']) + (x['barangay'] ? ' · ' + s(x['barangay']) : '') },
      { label: 'Sent', keys: ['created_at'], value: (x) => when(x['created_at']), nowrap: true },
    ],
    facts: [
      { label: 'Problem', keys: ['text'], value: (x) => s(x['text']) },
      { label: 'Screen', keys: ['screen'], value: (x) => orNot(x['screen']) },
      { label: 'App version', keys: ['app_version'], value: (x) => orNot(x['app_version']) },
      {
        label: 'Closing note',
        keys: ['closing_note', 'closed_by'],
        value: (x) =>
          x['closing_note']
            ? s(x['closing_note']) + (x['closed_by'] ? ' (' + s(x['closed_by']) + ')' : '')
            : x['status'] === 'Closed'
              ? 'None'
              : 'Not closed',
      },
    ],
    thread: { label: 'Messages', keys: ['replies', 'messages'], of: reportThread },
    createNeed: null,
    actions: [
      {
        verb: 'reply',
        label: 'Reply',
        need: 'Reply',
        primary: () => true,
        when: (x) => x.status !== 'Closed',
        done: 'Reply sent. The resident sees it in the app.',
        ask: [{ key: 'text', label: 'Reply to the resident', type: 'textarea', required: true, min: 10, max: 2000 }],
        body: (_x, v) => ({ text: s(v['text']).trim() }),
      },
      // FE-26 (owner, 18 Nov 2026): the MIO, head and staff, closes a report it handled (the Super Admin too), only for
      // someone who holds Close. FE-29 (owner, 18 Nov 2026): a new report can be closed before anyone replied (a duplicate,
      // already fixed, spam); the closing note is then the only answer the resident reads, so the server requires it.
      {
        verb: 'close',
        label: 'Close',
        need: 'Close',
        hideLocked: true,
        when: (x) => x.status === 'New' || x.status === 'Replied',
        done: 'The report is closed. The resident sees your note in the app.',
        confirm: (x) =>
          x.status === 'New' && !(Array.isArray(x['replies']) && x['replies'].length)
            ? 'Close this report without a reply? Nobody has replied yet, so your note is the answer the resident reads in the app (for example: already fixed, or a duplicate of another report).'
            : 'Close this report? The resident sees it as closed, with your note.',
        ask: [{ key: 'note', label: 'Closing note for the resident', type: 'textarea', required: true, min: 5, max: 500 }],
        body: (_x, v) => ({ note: s(v['note']).trim() }),
      },
    ],
    empty: 'No problem reports. Reports residents send from the app show up here.',
  },
  privacy: {
    key: 'privacy',
    tab: 'support',
    sub: 'privacy-requests',
    item: 'Privacy requests',
    path: '/staff/privacy-requests',
    title: 'Privacy requests',
    noun: 'request',
    hasOne: true,
    scoped: true,
    statuses: ['All', 'Pending Review', 'Under Verification', 'Released', 'Rejected'],
    name: (x) => s(x['ref']),
    columns: [
      { label: 'Request', keys: ['ref'], value: (x) => s(x['ref']) },
      { label: 'Type', keys: ['type'], value: (x) => s(x['type_label'] || x['type']) },
      { label: 'From', keys: ['name', 'barangay'], value: (x) => s(x['name']) + (x['barangay'] ? ' · ' + s(x['barangay']) : '') },
      { label: 'Due', keys: ['due_at'], value: (x) => fmtDate(s(x['due_at'])) + (x['overdue'] ? ' (overdue)' : ''), nowrap: true },
    ],
    facts: [
      { label: 'Type', keys: ['type'], value: (x) => s(x['type_label'] || x['type']) },
      { label: 'Details', keys: ['details'], value: (x) => orNot(x['details']) },
      { label: 'Due', keys: ['due_at'], value: (x) => fmtDate(s(x['due_at'])) + (x['overdue'] ? ' (overdue)' : '') },
      {
        label: 'Received',
        keys: ['received_via', 'recorded_by'],
        value: (x) =>
          (x['received_via'] === 'email' ? 'By e-mail' : x['received_via'] === 'counter' ? 'At the counter' : 'In the app') +
          (x['recorded_by'] ? ', recorded by ' + s(x['recorded_by']) : ''),
        // An older server does not say how a request came in.
        showWhen: (x) => !!x['received_via'],
      },
      { label: 'Handled by', keys: ['handled_by'], value: (x) => orNot(x['handled_by']) },
      {
        label: 'Account',
        keys: ['status'],
        value: () => 'Closed at the resident’s request. They can no longer sign in.',
        showWhen: deletionDone,
      },
      { label: 'Removed', keys: ['erasure'], value: erasedText, showWhen: deletionDone },
      { label: 'Kept, and why', keys: ['erasure'], value: keptText, showWhen: deletionDone },
    ],
    createNeed: null,
    actions: [
      {
        verb: 'verify',
        label: 'Identity checked',
        need: 'Reply',
        primary: () => true,
        when: (x) => x.status === 'Pending Review',
        done: 'Marked as verified. Now complete or decline it.',
        ask: [{ key: 'note', label: 'How the identity was checked', type: 'textarea', required: true, min: 5, max: 1000 }],
        body: (_x, v) => ({ note: s(v['note']).trim() }),
      },
      {
        verb: 'complete',
        label: 'Complete',
        need: 'Close',
        primary: () => true,
        when: (x) => x.status === 'Under Verification',
        done: (x) =>
          x['type'] === 'delete'
            ? 'The request is completed and the account is closed. The resident gets no alert in the app.'
            : 'The request is completed. The resident is told in the app.',
        // IMP-06, SUP-08: each kind of request says what completing it does.
        confirm: (x) =>
          ({
            access: 'Complete this request? The app prepares a copy of the resident’s data and tells them when they can download it.',
            correct: 'Complete this request? Correct the details in the resident’s record first. The resident reads your note in the app.',
            delete:
              'Complete this request? The account is closed for good. The resident can no longer sign in and gets no alert, so tell them before you continue. Records that must be kept are kept, and this request lists them.',
          })[s(x['type'])] ?? 'Complete this request? The resident reads your note in the app.',
        ask: [{ key: 'note', label: 'What was done', type: 'textarea', required: true, min: 10, max: 1000 }],
        body: (_x, v) => ({ note: s(v['note']).trim() }),
      },
      {
        verb: 'decline',
        label: 'Decline',
        need: 'Close',
        danger: true,
        // SUP-07: also when the identity cannot be confirmed.
        when: (x) => x.status === 'Pending Review' || x.status === 'Under Verification',
        // Batch 4 decisions (owner, 8 Dec 2026): residents read a declined privacy request as Cancelled, never Rejected,
        // since only a request's rejection can be appealed (the backend's PRIVACY_STATUS_RESIDENT).
        done: 'The request is declined. The resident sees it as Cancelled, with your reason.',
        confirm: 'Decline this request? The resident sees it as Cancelled, with your reason.',
        ask: [{ key: 'note', label: 'Why it is declined', type: 'textarea', required: true, min: 10, max: 1000 }],
        body: (_x, v) => ({ note: s(v['note']).trim() }),
      },
    ],
    empty: 'No privacy requests.',
  },
  retention: {
    key: 'retention',
    tab: 'settings',
    sub: 'data-retention',
    item: 'Data retention',
    path: '/staff/settings/retention',
    title: 'Data retention',
    noun: 'rule',
    listOnly: true,
    idKey: 'record',
    editMethod: 'put',
    name: (x) => s(x['label']),
    columns: [
      { label: 'Record', keys: ['label'], value: (x) => s(x['label']) },
      {
        label: 'Kept for',
        keys: ['keep_days'],
        value: (x) => (x['keep_days'] === null || x['keep_days'] === undefined ? 'Always' : s(x['keep_days']) + ' days'),
        nowrap: true,
      },
      { label: 'Then', keys: ['action'], value: (x) => ACTION_LABELS[s(x['action'])] ?? s(x['action']), nowrap: true },
      {
        label: 'Set',
        keys: ['set_at', 'set_by'],
        value: (x) => (x['set_at'] ? fmtDate(s(x['set_at'])) + (x['set_by'] ? ' by ' + s(x['set_by']) : '') : 'Default'),
        nowrap: true,
      },
    ],
    facts: [
      { label: 'Basis', keys: ['basis'], value: (x) => orNot(x['basis']) },
      { label: 'Status', keys: ['status'], value: (x) => s(x['status']) },
    ],
    fields: [
      { key: 'keep_days', label: 'Keep for (days; blank keeps it always)', type: 'number', min: 1, max: 36500 },
      { key: 'action', label: 'Then', type: 'select', options: ['archive', 'delete', 'keep'], optionLabel: (v) => ACTION_LABELS[v] ?? v },
      { key: 'basis', label: 'Legal basis', type: 'text', max: 200, hint: 'For example the NPC circular or records schedule.' },
    ],
    createNeed: null,
    editNeed: 'Edit',
    values: (x) => ({ keep_days: x['keep_days'] ?? '', action: x['action'] ?? 'archive', basis: x['basis'] ?? '' }),
    body: (v) => ({ keep_days: toNum(v['keep_days']) ?? null, action: v['action'] || 'archive', basis: nullIfBlank(v['basis']) }),
    actions: [],
    empty: 'No retention rules.',
  },
  barangays: {
    key: 'barangays',
    tab: 'settings',
    sub: 'barangays',
    item: 'Barangays',
    path: '/staff/settings/barangays',
    title: 'Barangays',
    noun: 'barangay',
    search: false,
    name: (x) => s(x['name']),
    columns: [
      { label: 'Barangay', keys: ['name'], value: (x) => s(x['name']) + (x['alt_name'] ? ' (' + s(x['alt_name']) + ')' : '') },
      {
        label: 'Population (2020)',
        keys: ['population_2020'],
        value: (x) => num(Number(x['population_2020'] ?? 0)),
        nowrap: true,
      },
      { label: 'Residents in the app', keys: ['residents'], value: (x) => s(x['residents'] ?? 0), nowrap: true },
      { label: 'Staff working here', keys: ['scoped_staff'], value: (x) => s(x['scoped_staff'] ?? 0), nowrap: true },
    ],
    facts: [{ label: 'Code', keys: ['code'], value: (x) => s(x['code']) }],
    createNeed: null,
    actions: [],
    empty: 'No barangays.',
  },
  'status-labels': {
    key: 'status-labels',
    tab: 'settings',
    sub: 'status-labels',
    item: 'Status labels',
    path: '/staff/settings/status-labels',
    title: 'Status labels',
    noun: 'label',
    idKey: 'key',
    search: false,
    name: (x) => s(x['label']),
    columns: [
      { label: 'Label', keys: ['label'], value: (x) => s(x['label']) },
      { label: 'For', keys: ['kind'], value: (x) => s(x['kind']).replace(/^./, (c) => c.toUpperCase()), nowrap: true },
      { label: 'Finished', keys: ['is_done'], value: (x) => yesNo(x['is_done']), nowrap: true },
      { label: 'Resident can cancel', keys: ['allows_citizen_cancel'], value: (x) => yesNo(x['allows_citizen_cancel']), nowrap: true },
    ],
    facts: [{ label: 'Key', keys: ['key'], value: (x) => s(x['key']) }],
    createNeed: null,
    actions: [],
    empty: 'No status labels.',
  },
};
