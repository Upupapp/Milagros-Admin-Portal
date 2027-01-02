import type { Work } from './page-data';
import { PHASE_LABELS } from './status';
import { nameHas, textHas } from './text-match';

/**
 * My work queue › Waiting for action, and the bell (owner, 27 Nov 2026): one shape for a record waiting for an
 * action, whether the server sent it (`GET /staff/work-queue`, API builds) or the sample queues hold it (local mode),
 * and the filters both views share.
 */

/** One record of `GET /staff/work-queue`. */
export interface StaffWorkItem {
  kind: string;
  id: string;
  ref: string;
  title: string;
  who: string | null;
  /** The record's place; "Whole LGU" on an advisory for the whole municipality (newer servers). */
  barangay: string | null;
  status: string;
  since: string;
  action: string;
  link: string;
  /** Whose turn it is (newer servers): a request sent back for a fix waits for the resident, not for staff. */
  waiting_for?: 'staff' | 'resident';
}
export interface StaffWorkQueue {
  total: number;
  counts: Record<string, number>;
  items: StaffWorkItem[];
}

/**
 * How many records to ask for: the most the server gives. It sends the oldest first and cuts the end off, so with a
 * smaller number a new SOS is left out as soon as that many older records wait (desk check O1, 25 Dec 2026).
 */
export const WORK_LIMIT = 500;

/** Where a record opens: router commands, and whether it is the record itself or only its section. */
export interface WorkTarget {
  commands: (string | number)[];
  exact: boolean;
  query?: Record<string, string>;
}

/** A record waiting for an action, as the lanes and the bell show it. */
export interface WorkCard {
  key: string;
  kind: string;
  title: string;
  ref: string;
  who: string | null;
  barangay: string | null;
  status: string;
  /** When it started waiting (ISO); null when nothing says. */
  since: string | null;
  /** The next action ("Verify", "Approve" …); it decides the lane. */
  action: string;
  /** False for a record the person can only view (local mode lists those too). */
  canAct: boolean;
  /** Waiting for the resident: shown as such, with no next step for staff, and never counted by the bell. */
  onResident?: boolean;
  to: WorkTarget | null;
}

const KIND: Record<string, { label: string; icon: string }> = {
  verification: { label: 'Verification', icon: 'shield' },
  duplicate: { label: 'Possible duplicate', icon: 'users' },
  dokyu: { label: 'Dokyu', icon: 'doc' },
  tulong: { label: 'Tulong', icon: 'heart' },
  incident: { label: 'Sakuna', icon: 'alert' },
  command_incident: { label: 'Sakuna', icon: 'alert' },
  problem_report: { label: 'Support', icon: 'help' },
  privacy_request: { label: 'Privacy request', icon: 'lock' },
  // Payments › Transactions and Reconciliation rows in local mode; fees waiting at the counter from the server.
  payment: { label: 'Payments', icon: 'card' },
  barangay_update: { label: 'Barangay update', icon: 'home' },
  advisory_approval: { label: 'Advisory', icon: 'megaphone' },
};
export const kindOf = (k: string) => KIND[k] ?? { label: 'Work', icon: 'bell' };
/** The kind labels in the order the dropdowns list them. */
const KIND_ORDER = [
  'Verification',
  'Possible duplicate',
  'Barangay update',
  'Dokyu',
  'Tulong',
  'Sakuna',
  'Advisory',
  'Support',
  'Privacy request',
  'Payments',
  'Work',
];

/** The phases of My work queue, in the order work moves through them (Kim, 25 Nov 2026). */
export const PHASES = [
  { key: 'check', label: 'To check', none: 'Nothing to check', hint: 'New: verify the details and documents first.', edge: 'var(--gold)' },
  { key: 'decide', label: 'To approve', none: 'Nothing to approve', hint: 'Checked: waiting for a decision.', edge: 'var(--processing)' },
  {
    key: 'work',
    label: 'In progress',
    none: 'Nothing in progress',
    hint: 'Approved or accepted: being processed or responded to.',
    edge: 'var(--brand)',
  },
  {
    key: 'release',
    label: 'Ready to release',
    none: 'Nothing to release',
    hint: 'Done: hand over to the resident.',
    edge: 'var(--brand-800)',
  },
  { key: 'other', label: 'Other', none: 'Nothing else waiting', hint: 'Waiting on another kind of action.', edge: 'var(--slate)' },
];
/** A new request, or one back from the resident: its next step (Start verification) is checking it. */
const NEW_REQUEST = new Set(['Submitted', 'Pending Review', 'Resubmitted']);
/**
 * The next action decides the phase. A new request's next step needs the Process action, but it is still to be checked:
 * with its status it goes to To check (E2E 24 Dec 2026: new requests sat under In progress while To check showed 0).
 */
export function phaseOf(action: string, status = ''): string {
  const a = action.toLowerCase();
  // A problem report nobody has opened yet (New) is to be checked too (E2E 25 Dec 2026, dash-27).
  if (a === 'verify' || (a === 'process' && NEW_REQUEST.has(status)) || (a === 'reply' && status === 'New')) return 'check';
  // A fee waiting at the counter (server work queue, kind payment) is the cashier's work in hand.
  if (a === 'mark paid' || a === 'refund') return 'work';
  if (a === 'approve' || a === 'decide the appeal') return 'decide';
  if (['process', 'dispatch', 'respond', 'reply', 'resolve'].includes(a)) return 'work';
  if (a === 'release') return 'release';
  return 'other';
}

/** A record's lane: its next action, except a decision by kind and a record that waits for the resident (Other). */
export function lanePhase(c: Pick<WorkCard, 'kind' | 'action' | 'status' | 'onResident'>): string {
  if (c.onResident) return 'other';
  return DECISIONS.has(c.kind) ? 'decide' : phaseOf(c.action, c.status);
}
/** What only an approver gets: a barangay's update and an advisory waiting for approval. */
const DECISIONS = new Set(['barangay_update', 'advisory_approval']);
export const WAITING_FOR_RESIDENT = 'Waiting for the resident';
/** The records that wait for staff: the server's total less the ones listed that wait for the resident. */
export const staffTotal = (q: StaffWorkQueue): number => q.total - q.items.filter((i) => i.waiting_for === 'resident').length;

const COMMAND_INCIDENT = '/sakuna/command-and-response/incident';

/** Only destinations implemented in API mode. A server link is never an external URL. */
export function workDestination(item: StaffWorkItem): (WorkTarget & { commands: string[] }) | null {
  if (!item.id) return null;
  if (item.kind === 'verification') return { commands: ['/residents/verification', item.id], exact: true };
  if (item.kind === 'dokyu' || item.kind === 'tulong') return { commands: ['/requests', item.kind, item.id], exact: true };
  if (item.kind === 'duplicate') return { commands: ['/residents/duplicate-accounts'], exact: true, query: { open: item.id } };
  // A fee waiting at the counter (E2E 24 Dec 2026), or money owed back: Transactions searched for that payment, where
  // Mark paid and Refund are. Without a payment number: every pending payment, or every one to refund.
  if (item.kind === 'payment')
    return {
      commands: ['/payments/transactions'],
      exact: true,
      query: item.ref ? { q: item.ref } : { status: item.action === 'Refund' ? 'refund_due' : 'pending' },
    };
  // An app or staff incident under Command & response opens its own case. The server's link is used only when it is
  // exactly that in-app address; anything else is rebuilt from the case id.
  if (item.kind === 'command_incident') {
    const own = /^\/sakuna\/command-and-response\/incident\/([A-Za-z0-9-]+)$/.exec(item.link ?? '');
    return { commands: [COMMAND_INCIDENT, own ? own[1] : item.id], exact: true };
  }
  // An older-app incident report opens its own record page (Sakuna v2 §2), by id; the server's link is not followed.
  if (item.kind === 'incident' && /^[A-Za-z0-9-]+$/.test(item.id)) return { commands: ['/sakuna/incident-reports', item.id], exact: true };
  if (item.kind === 'incident') return { commands: ['/sakuna/incident-reports'], exact: false };
  if (item.kind === 'barangay_update') return { commands: ['/residents/barangay-updates', item.id], exact: true };
  if (item.kind === 'advisory_approval') return { commands: ['/sakuna/advisories-and-alerts/review', item.id], exact: true };
  // Support opens its list with the record chosen (E2E 25 Dec 2026, dash-17 and IMP-01).
  if (item.kind === 'problem_report') return { commands: ['/support/problem-reports'], exact: true, query: { open: item.id } };
  if (item.kind === 'privacy_request') return { commands: ['/support/privacy-requests'], exact: true, query: { open: item.id } };
  return null;
}

export const workKey = (item: { kind: string; id: string }) => item.kind + ':' + item.id;

/**
 * UI review FE-05 (3 Dec 2026): a record's status in the words its own page uses. A command incident's phase comes as
 * the stored value ("validated"); it reads as Sakuna shows it ("Validated", "Closure review"). Other statuses are kept.
 */
export function workStatus(item: { kind: string; status: string }): string {
  return item.kind === 'command_incident' || item.kind === 'incident' ? (PHASE_LABELS[item.status] ?? item.status) : item.status;
}

export function cardFromServer(item: StaffWorkItem): WorkCard {
  return {
    key: workKey(item),
    kind: item.kind,
    title: item.title,
    ref: item.ref,
    who: item.who,
    barangay: item.barangay,
    status: workStatus(item),
    since: item.since || null,
    action: item.action,
    canAct: true,
    onResident: item.waiting_for === 'resident',
    to: workDestination(item),
  };
}

/** The kind of a sample work row, from the list it came from. */
function localKind(w: Work): string {
  if (w.tab === 'residents') return w.slug === 'duplicate-accounts' ? 'duplicate' : 'verification';
  if (w.tab === 'sakuna') return 'incident';
  if (w.tab === 'support') return w.slug === 'privacy-requests' ? 'privacy_request' : 'problem_report';
  if (w.tab === 'payments') return 'payment';
  return w.tab;
}

/**
 * The sample queues carry no times, so local mode gives each record an illustrative wait (1 hour to 4 days), the same
 * on every visit. Sample data only: API builds show the server's `since`.
 */
export function sampleSince(key: string, now = Date.now()): string {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return new Date(now - (1 + (h % 96)) * 3_600_000).toISOString();
}

export function cardFromLocal(w: Work, now = Date.now()): WorkCard {
  const kind = localKind(w);
  const key = kind + ':' + w.id;
  return {
    key,
    kind,
    title: w.what,
    // A verification's id is the resident's name, already in its title.
    ref: w.what.includes(w.id) ? '' : w.id,
    who: null,
    barangay: w.barangay || null,
    status: w.status,
    since: sampleSince(key, now),
    action: w.action ?? '',
    canAct: w.canAct,
    to: { commands: w.page, exact: true, query: w.query },
  };
}

/** How long ago, in the portal's words (`dates.ts`): "5 min ago", "3 h ago", "Yesterday", "24 Nov". */
export { ago } from './dates';

export function waitedFor(iso: string | null, now = Date.now()): string {
  if (!iso) return '';
  // Whole minutes, hours and days, rounded down like the overviews: 4 h 40 min is 4 h, never 5.
  const min = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (!Number.isFinite(min)) return '';
  if (min < 60) return min < 1 ? 'just now' : min + ' min waiting';
  const h = Math.floor(min / 60);
  return h < 24 ? h + ' h waiting' : Math.floor(h / 24) + ' d waiting';
}

/** The kinds present, each with how many records: "Verification (3)". */
export function kindCounts(cards: readonly { kind: string }[]): { label: string; n: number }[] {
  const n = new Map<string, number>();
  for (const c of cards) n.set(kindOf(c.kind).label, (n.get(kindOf(c.kind).label) ?? 0) + 1);
  return [...n.entries()].map(([label, k]) => ({ label, n: k })).sort((a, b) => KIND_ORDER.indexOf(a.label) - KIND_ORDER.indexOf(b.label));
}

/** The filter row of Waiting for action. Empty strings and zero mean "any". */
export interface WorkFilter {
  q: string;
  stage: string;
  kind: string;
  /** Waiting longer than this many days. */
  days: number;
  newest: boolean;
  fresh: boolean;
}
export const NO_WORK_FILTER: WorkFilter = { q: '', stage: '', kind: '', days: 0, newest: false, fresh: false };

/** Narrows and sorts the records. `isFresh` says whether a record is new since the person's last visit. */
export function filterWork(cards: readonly WorkCard[], f: WorkFilter, isFresh: (c: WorkCard) => boolean, now = Date.now()): WorkCard[] {
  const out = cards.filter(
    (c) =>
      ([c.title, c.ref, c.barangay].some((v) => textHas(v, f.q)) || nameHas(c.who, f.q)) &&
      (!f.stage || lanePhase(c) === f.stage) &&
      (!f.kind || kindOf(c.kind).label === f.kind) &&
      (!f.days || (!!c.since && now - Date.parse(c.since) > f.days * 86_400_000)) &&
      (!f.fresh || isFresh(c)),
  );
  // Oldest first by default; a record with no time goes last either way.
  const t = (c: WorkCard) => (c.since ? Date.parse(c.since) : NaN);
  return out.sort((a, b) => {
    const x = t(a),
      y = t(b);
    if (Number.isNaN(x) || Number.isNaN(y)) return Number.isNaN(x) ? (Number.isNaN(y) ? 0 : 1) : -1;
    return f.newest ? y - x : x - y;
  });
}
