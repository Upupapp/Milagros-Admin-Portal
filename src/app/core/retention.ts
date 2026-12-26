import { fmtDate } from './dates';
import { num } from './money';

/**
 * Settings › Data retention (26 Dec 2026): how long each kind of record is kept. The words of a rule live here, so the
 * list, the form, the question before saving and the line after it say the same.
 *
 * The server's side is Milagros-Backend `directory/service.ts` (getRetention, putRetention) and `retention/sweep.ts`, the
 * daily clean-up. A server that doesn't send `safe_delete` counts from the day a record was filed and can delete a request
 * whose appeal or refund is still open, so there no Delete rule can be chosen.
 */
export interface RetentionDecision {
  action: 'keep' | 'delete' | 'archive';
  keep_days: number | null;
  basis: string | null;
  status: 'To be set' | 'Set';
  set_by: string | null;
  set_at: string | null;
}
export interface RetentionRule extends RetentionDecision {
  record: string;
  label: string;
  /** 0 = never set. */
  version: number;
  /** The smallest period for Delete, in days. */
  min_days?: number | null;
  /** A new or shorter Delete rule still waits until then and can be stopped; null once it has started. */
  starts_at?: string | null;
  /** While it waits: the rule that still counts. */
  previous?: RetentionDecision | null;
  /** How many of these records there are today, and when the oldest was filed; left out by a server that doesn't count them. */
  total?: number | null;
  oldest_at?: string | null;
}
export interface CleanUp {
  at: string;
  /** false: it is still running, or it broke off and the next one goes on from there. */
  finished?: boolean;
  files_expired: number;
  staff_notices_removed?: number;
  deleted: Record<string, number>;
  skipped: string[];
}
export interface RetentionList {
  /** This server deletes safely: only finished records, never one whose appeal or refund is still open. */
  safe_delete?: boolean;
  items: RetentionRule[];
  last_sweep: CleanUp | null;
}
/** What the first clean-up would take if this period was saved now (`GET …/retention/{record}/due`). */
export interface RetentionDue {
  record: string;
  keep_days: number;
  starts_at: string | null;
  count: number;
  oldest_at: string | null;
  kept_back: number;
  /** Of those, the requests that stay as long as a payment for them is kept; missing on an older server. */
  kept_for_payment?: number;
}

/** What a kind of record is called, what it holds, from when its time counts, and what is gone with it. */
export interface RetentionKind {
  name: string;
  one: string;
  many: string;
  what: string;
  /** From when the time counts: "Deleted 3 years after they are finished". */
  after: string;
  /** The same on a server that still counts from the day the record was made. */
  made: string;
  /** Under the period: what "finished" means, and what stays all the same. */
  counted: string;
  /** In the question: what is lost with each record. */
  gone: string[];
}

const FEWER = (many: string) => 'Overviews and reports of those years then count fewer ' + many + '.';
const FINISHED = 'after they are finished';
const APPEAL = 'A rejected one always stays until the 30 days to appeal are over.';

export const RETENTION_KINDS: Readonly<Record<string, RetentionKind>> = {
  resident_profiles: {
    name: 'Resident profiles',
    one: 'resident profile',
    many: 'resident profiles',
    what: 'Name, birth date, address and mobile number.',
    after: 'after they registered',
    made: 'after they registered',
    counted:
      'Never deleted by itself. Only when the resident asks to have the account deleted, and only once nothing else about them is kept.',
    gone: [],
  },
  verification_documents: {
    name: 'Verification documents',
    one: 'verification document',
    many: 'verification documents',
    what: 'The ID photo and the selfie a resident sends to be verified.',
    after: 'after the check is decided',
    made: 'after they were sent',
    counted: 'Decided means approved, rejected or taken back. A check that still waits is never deleted.',
    gone: ['The ID photo and the selfie are deleted. The resident stays verified.'],
  },
  document_requests: {
    name: 'Document requests',
    one: 'document request',
    many: 'document requests',
    what: 'Dokyu requests, with their papers and chat.',
    after: FINISHED,
    made: 'after they were filed',
    counted:
      'Finished means released, cancelled or rejected. ' +
      APPEAL +
      ' One with money still owed back stays until it is refunded, and a paid one as long as its payment is kept.',
    gone: ['Each one goes with its papers and its chat. The resident no longer sees it in the app.', FEWER('requests')],
  },
  assistance_applications: {
    name: 'Assistance applications',
    one: 'assistance application',
    many: 'assistance applications',
    what: 'Tulong applications, with their papers and chat.',
    after: FINISHED,
    made: 'after they were filed',
    counted: 'Finished means released, cancelled or rejected. ' + APPEAL,
    gone: [
      'Each one goes with its papers and its chat.',
      'Of help that was given, who got it and when stays on record, so nobody gets it twice.',
      FEWER('rejected and cancelled applications'),
    ],
  },
  incident_reports: {
    name: 'Incident reports from the older app',
    one: 'incident report from the older app',
    many: 'incident reports from the older app',
    what: 'Emergencies reported before Command & response. Today’s reports have no rule yet and are always kept.',
    after: 'after they are closed',
    made: 'after they were sent',
    counted: 'Only closed reports are deleted.',
    gone: ['The place, the description and the photo go with it.', FEWER('reports')],
  },
  payments: {
    name: 'Payments',
    one: 'payment',
    many: 'payments',
    what: 'What residents paid, with receipt numbers and refunds.',
    after: FINISHED,
    made: 'after they were made',
    counted:
      'Finished means paid, refunded, failed or expired. One stays while its request is open, while money is still owed back, and until it is matched with the bank.',
    gone: ['The amount, the receipt number and any refund go with it.', FEWER('payments')],
  },
  audit_log: {
    name: 'Audit log',
    one: 'audit entry',
    many: 'audit entries',
    what: 'Who did what in the portal, and when.',
    after: 'after they are written',
    made: 'after they were written',
    counted: '',
    gone: [],
  },
};
/** A kind the portal doesn't know yet still has a name (the server's own) and plain words. */
export const retentionKind = (r: Pick<RetentionRule, 'record' | 'label'>): RetentionKind =>
  RETENTION_KINDS[r.record] ?? {
    name: r.label,
    one: r.label.toLowerCase(),
    many: r.label.toLowerCase(),
    what: '',
    after: FINISHED,
    made: 'after they were made',
    counted: '',
    gone: [],
  };
/** Audit entries show who did what, so the server never deletes one. */
export const neverDeleted = (record: string) => record === 'audit_log';
/** The daily clean-up leaves profiles alone: their rule counts when a resident asks to have the account deleted. */
export const onlyOnRequest = (record: string) => record === 'resident_profiles';

// ---------------------------------------------------------------- periods

export type PeriodUnit = 'years' | 'months' | 'days';
export const PERIOD_UNITS: PeriodUnit[] = ['years', 'months', 'days'];
/** The longest period the server takes. */
export const MAX_DAYS = 36_500;
/** The most days so many months in a row can have, so "6 months" is never shorter than six months. */
const MONTHS_LONGEST = [0, 31, 62, 92, 123, 153, 184, 215, 245, 276, 306, 337];

/** The period as days, the only thing the server takes: rounded up, so it is never shorter than what was typed. */
export function periodDays(n: number, unit: PeriodUnit): number {
  if (unit === 'days') return n;
  const years = unit === 'years' ? n : Math.floor(n / 12);
  return Math.ceil(years * 365.25) + MONTHS_LONGEST[unit === 'years' ? 0 : n % 12];
}
/** Days as people say them: 1,096 is 3 years. An older rule typed as 3,650 days is 10 years too. */
export function periodOf(days: number): { n: number; unit: PeriodUnit } {
  const y = Math.round(days / 365.25);
  if (y > 0 && (days === periodDays(y, 'years') || days === y * 365)) return { n: y, unit: 'years' };
  const m = Math.round(days / 30.6);
  if (m > 0 && m < 24 && days === periodDays(m, 'months')) return { n: m, unit: 'months' };
  return { n: days, unit: 'days' };
}
/** "3 years", "6 months (184 days)", "400 days", "1 day". */
export function periodText(days: number): string {
  const { n, unit } = periodOf(days);
  const said = num(n) + ' ' + (n === 1 ? unit.slice(0, -1) : unit);
  return unit === 'months' ? said + ' (' + num(days) + ' days)' : said;
}

// ---------------------------------------------------------------- a rule in words

const deletes = (r: RetentionDecision) => r.status === 'Set' && r.action === 'delete' && r.keep_days !== null;
/** "Kept for good", "Deleted 3 years after they are finished", "Kept, no rule yet". `safe`: see RetentionList. */
export function ruleText(r: RetentionDecision, record: string, kind: RetentionKind, safe: boolean): string {
  if (r.status !== 'Set') return 'Kept, no rule yet';
  if (r.action === 'archive') return 'Kept, nothing is deleted';
  if (!deletes(r)) return 'Kept for good';
  const period = periodText(r.keep_days!);
  if (onlyOnRequest(record)) return 'Deleted when the resident asks for it, from ' + period + ' ' + kind.after;
  return 'Deleted ' + period + ' ' + (safe ? kind.after : kind.made);
}
/** Under it: what counts until a new rule starts, and what nobody would expect of a kind without a rule. Mostly empty. */
export function ruleNote(r: RetentionRule, kind: RetentionKind, safe: boolean): string {
  if (r.starts_at) {
    const old = r.previous;
    const until =
      old && deletes(old) ? 'Until then: ' + lower(ruleText(old, r.record, kind, safe)) + '.' : 'Until then nothing is deleted.';
    return 'Starts on ' + fmtDate(r.starts_at) + '. ' + until;
  }
  return r.status !== 'Set' && onlyOnRequest(r.record) ? 'Also when the resident asks to have the account deleted.' : '';
}
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** "12 document requests and 3 payments" from a clean-up's own counts; empty when it deleted nothing. */
export function deletedText(last: CleanUp): string {
  const parts = Object.entries(last.deleted)
    .filter(([, n]) => n > 0)
    .map(([record, n]) => {
      const kind = retentionKind({ record, label: record.replaceAll('_', ' ') });
      return num(n) + ' ' + (n === 1 ? kind.one : kind.many);
    });
  return parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts.at(-1) : (parts[0] ?? '');
}
/** The same rule: what is sent, and what the server has after an answer that never came. */
export const sameRule = (
  a: Pick<RetentionDecision, 'action' | 'keep_days' | 'basis'>,
  b: Pick<RetentionDecision, 'action' | 'keep_days' | 'basis'>,
) => a.action === b.action && (a.action !== 'delete' || a.keep_days === b.keep_days) && (a.basis ?? '').trim() === (b.basis ?? '').trim();
