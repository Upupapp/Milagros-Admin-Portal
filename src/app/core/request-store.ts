import { Injectable, inject, signal } from '@angular/core';
import { PageStore } from './page-store';
import { load as read, save } from './persist';
import { pageFor } from './pages';
import { todayIso } from './service-def';
import { WorkflowStore } from './workflow';
import { dayTime } from './dates';
import { pesoAmount } from './money';
import { nextReference } from './reference';

/** `replaced`: the resident sent a new file after it was flagged (it then counts as received again). */
export interface RequirementState {
  label: string;
  received: boolean;
  flag: string;
  replaced?: boolean;
}
/** `iso` is when it happened, for rules counted in days (a request chat closes 30 days after its request closed). Sample rows have none. */
export interface HistoryEntry {
  status: string;
  actor: string;
  remarks: string;
  at: string;
  iso?: string;
}

/** One Dokyu request or Tulong application, in the shape of the app's ServiceRequest. */
/**
 * An appeal against a rejection (owner ruling, 3 October 2026). While it is open the request reads
 * "Under Review", as it does in the mobile app: no new status is invented. Granted, it goes back to verification; denied, it is
 * rejected for good. Someone other than the person who rejected it decides, or a Super Admin (Kim, 27 Dec 2026).
 */
/** Days a resident has to appeal a rejection, counted from the day it was rejected (owner ruling, 3 October 2026). */
export const APPEAL_DAYS = 30;

/** The last day an appeal can be filed, as YYYY-MM-DD; '' when the rejection has no date on record (a sample row). */
export function appealDeadline(rec: { rejectedIso?: string }): string {
  if (!rec.rejectedIso) return '';
  const [y, m, d] = rec.rejectedIso.split('-').map(Number);
  return todayIso(new Date(y, m - 1, d + APPEAL_DAYS));
}

export interface Appeal {
  grounds: string;
  at: string;
  by: string;
  rejectedBy: string;
  state: 'Open' | 'Granted' | 'Denied';
  decision: string;
  decidedBy: string;
}

export interface RequestRecord {
  id: string;
  tab: 'dokyu' | 'tulong';
  item: string;
  resident: string;
  barangay: string;
  /** How it was filed: by the resident in the app, or by staff for a walk-in (the app's RecordSource). */
  source: 'Mobile App' | 'Barangay Encoder';
  serviceKey: string;
  version: number;
  answers: [string, string][];
  requirements: RequirementState[];
  /** `assessed` is set once the office has put an amount on a fee it assesses per request. */
  payment: { required: boolean; fee: string; method: string; reference: string; assessed?: boolean };
  history: HistoryEntry[];
  /** The day it was rejected, YYYY-MM-DD: the appeal period runs from here. */
  rejectedIso?: string;
  /** The day it was filed, YYYY-MM-DD, for windows and once-a-year rules. Empty on sample rows. */
  filedIso?: string;
  adminRemarks: string;
  /** One appeal against a rejection: the resident's grounds, and how it was decided. */
  appeal?: Appeal;
  guidance: string;
  claimedBy: string;
  filedAt: string;
}

/** The sample payment that belongs to each sample request, so the two pages agree. */
export const SAMPLE_PAYMENT: Record<string, string> = {
  'DOK-2026-1188': 'PAY-2026-3120',
  'DOK-2026-1193': 'PAY-2026-3119',
  'DOK-2026-1185': 'PAY-2026-3118',
};

export const QUEUE_SLUG = { dokyu: 'request-queue', tulong: 'applications' } as const;
const KEY = 'requests.v1';
const now = () => dayTime(Date.now());

/** Request records and what staff did to them. Kept in the browser until there is a backend. */
@Injectable({ providedIn: 'root' })
export class RequestStore {
  private readonly flow = inject(WorkflowStore);
  private readonly pages = inject(PageStore);
  readonly all = signal<RequestRecord[]>(load());

  private key(r: { tab: string; id: string }) {
    return r.tab + '/' + QUEUE_SLUG[r.tab as 'dokyu' | 'tulong'] + '/' + r.id;
  }
  find(tab: string, id: string) {
    return this.all().find((r) => r.tab === tab && r.id === id);
  }
  statusOf(r: RequestRecord) {
    return this.flow.statusOf(this.key(r), r.history[r.history.length - 1]?.status ?? 'Submitted');
  }
  /** Every reference number in a queue's sample rows, so a walk-in never takes one of them. */
  private listed(tab: 'dokyu' | 'tulong') {
    const page = tab + '/' + QUEUE_SLUG[tab];
    return this.pages
      .rows(page, pageFor(tab, QUEUE_SLUG[tab])?.rows ?? [])
      .flat()
      .map((c) => String(c));
  }
  /** Requests filed in the portal, newest first, for the queue pages. */
  filed(tab: string) {
    return this.all().filter((r) => r.tab === tab && r.source === 'Barangay Encoder');
  }
  /**
   * Requests for a service that still count: not rejected or cancelled, optionally one resident's, and
   * optionally only those filed on or after a day (the start of a window, or of the year).
   */
  countFor(serviceKey: string, resident?: string, since = '') {
    return this.all().filter(
      (r) =>
        r.serviceKey === serviceKey &&
        (!resident || r.resident === resident) &&
        (!since || (r.filedIso ?? '') >= since) &&
        !['Rejected', 'Cancelled'].includes(this.statusOf(r)),
    ).length;
  }

  /** A renamed service's requests follow the new name, so the same staff still see them. */
  renameItem(serviceKey: string, name: string) {
    this.all.update((list) => list.map((r) => (r.serviceKey === serviceKey ? { ...r, item: name } : r)));
    this.store();
  }

  /** The full record behind a sample row, made the first time someone opens it. */
  ensure(tab: 'dokyu' | 'tulong', row: { id: string; item: string; resident: string; barangay: string; status: string }): RequestRecord {
    const found = this.find(tab, row.id);
    if (found) return found;
    const paid = tab === 'dokyu' && !/Indigency|Senior|Job Seeker/.test(row.item);
    // A sample request with a sample payment is paid when that payment is.
    const tx = this.pages
      .rows('payments/transactions', pageFor('payments', 'transactions')?.rows ?? [])
      .find((r) => r[0] === SAMPLE_PAYMENT[row.id]);
    const txPaid = !!tx && this.flow.statusOf('payments/transactions/' + tx[0], String(tx[5])) === 'Paid';
    const rec: RequestRecord = {
      id: row.id,
      tab,
      item: row.item,
      resident: row.resident,
      barangay: row.barangay,
      source: 'Mobile App',
      serviceKey: '',
      version: 1,
      answers: [['Purpose', 'Sample purpose given by the resident']],
      requirements: [
        { label: 'One (1) valid government-issued ID', received: true, flag: '' },
        {
          label: tab === 'dokyu' ? 'Details of the record being requested' : 'Barangay Certificate of Indigency',
          received: true,
          flag: '',
        },
      ],
      payment: {
        required: paid,
        fee: !paid ? 'Free' : tx ? String(tx[4]) : 'Sample fee',
        method: txPaid ? String(tx![3]) : '',
        reference: txPaid ? String(tx![0]) : '',
      },
      history: [
        { status: 'Submitted', actor: 'Resident', remarks: 'Request submitted via mobile app.', at: 'Sample date' },
        ...(row.status !== 'Submitted' ? [{ status: row.status, actor: 'Sample officer', remarks: '', at: 'Sample date' }] : []),
      ],
      adminRemarks: '',
      guidance: '',
      claimedBy: '',
      filedAt: 'Sample date',
    };
    // Not stored until someone changes it: this is read inside a computed, which must not write.
    return rec;
  }

  /** A walk-in request filed by staff. It joins the queue like one from the app. */
  create(
    input: Omit<RequestRecord, 'id' | 'history' | 'adminRemarks' | 'guidance' | 'claimedBy' | 'filedAt' | 'filedIso' | 'source'>,
    actor: string,
  ): RequestRecord {
    // Standards batch 4: the next number of its kind this year, in the same series as the requests from the app.
    const id = nextReference(input.tab === 'dokyu' ? 'DOK' : 'TUL', [...this.all().map((r) => r.id), ...this.listed(input.tab)]);
    const rec: RequestRecord = {
      ...input,
      id,
      source: 'Barangay Encoder',
      adminRemarks: '',
      guidance: '',
      claimedBy: '',
      filedAt: now(),
      filedIso: todayIso(),
      history: [
        { status: 'Submitted', actor, remarks: 'Filed at the counter for a walk-in resident.', at: now(), iso: new Date().toISOString() },
      ],
    };
    this.put(rec);
    this.flow.note(actor, 'filed ' + rec.id + ' ' + rec.item + ' for ' + rec.resident + '.');
    return rec;
  }

  /** Changes a record and, when the status moves, writes the history and the queue's status. */
  change(rec: RequestRecord, patch: Partial<RequestRecord>, move?: { to: string; actor: string; remarks: string }) {
    const next: RequestRecord = { ...rec, ...patch };
    if (move) {
      next.history = [
        ...next.history,
        { status: move.to, actor: move.actor, remarks: move.remarks, at: now(), iso: new Date().toISOString() },
      ];
      if (move.to === 'Rejected') next.rejectedIso = todayIso();
      this.flow.move(this.key(rec), move.to, move.actor, 'moved ' + rec.id + ' ' + rec.item + ' to ' + move.to + '.');
    }
    this.put(next);
    return next;
  }

  /** A payment taken at the counter also appears under Payments › Transactions. */
  recordPayment(rec: RequestRecord, method: string, actor: string) {
    const page = 'payments/transactions';
    const rows = this.pages.rows(page, pageFor('payments', 'transactions')?.rows ?? []);
    // The next PAY number after the transactions listed, so a reversed payment's number is never used again.
    const reference = nextReference(
      'PAY',
      rows.map((r) => String(r[0])),
    );
    this.pages.setRows(page, [[reference, rec.item, rec.barangay, method, rec.payment.fee, 'Paid'], ...rows]);
    this.flow.note(actor, 'recorded payment ' + reference + ' for ' + rec.id + '.');
    return this.change(rec, { payment: { ...rec.payment, method, reference } });
  }

  /** Records the resident's appeal against a rejection. One appeal per request. */
  fileAppeal(rec: RequestRecord, grounds: string, actor: string) {
    if (this.statusOf(rec) !== 'Rejected' || rec.appeal || grounds.trim().length < 10) return rec;
    // Thirty days from the rejection, and no later.
    const last = appealDeadline(rec);
    if (last && todayIso() > last) return rec;
    const rejectedBy = [...rec.history].reverse().find((h) => h.status === 'Rejected')?.actor ?? '';
    return this.change(
      rec,
      { appeal: { grounds: grounds.trim(), at: now(), by: actor, rejectedBy, state: 'Open', decision: '', decidedBy: '' } },
      { to: 'Under Review', actor, remarks: 'Appeal filed: ' + grounds.trim() },
    );
  }

  /** Decides an open appeal. Granted: back to verification. Denied: rejected, with no further appeal. */
  decideAppeal(rec: RequestRecord, grant: boolean, decision: string, actor: string, superAdmin = false) {
    if (rec.appeal?.state !== 'Open' || decision.trim().length < 10 || (!superAdmin && actor === rec.appeal.rejectedBy)) return rec;
    const appeal: Appeal = { ...rec.appeal, state: grant ? 'Granted' : 'Denied', decision: decision.trim(), decidedBy: actor };
    return this.change(
      rec,
      grant
        ? { appeal, adminRemarks: '', guidance: '' }
        : {
            appeal,
            adminRemarks: 'Appeal denied: ' + decision.trim(),
            guidance: 'This decision is final. You may file a new request if your circumstances change.',
          },
      { to: grant ? 'Under Verification' : 'Rejected', actor, remarks: (grant ? 'Appeal granted: ' : 'Appeal denied: ') + decision.trim() },
    );
  }

  /** A payment marked as paid under Payments reaches the request it pays for, once that request is on record. */
  paidOutside(txId: string, method: string, actor: string) {
    const id = Object.keys(SAMPLE_PAYMENT).find((k) => SAMPLE_PAYMENT[k] === txId);
    const rec = this.all().find((r) => r.id === id);
    if (rec && !rec.payment.reference)
      this.note(rec, { payment: { ...rec.payment, method, reference: txId } }, actor, 'Payment ' + txId + ' recorded under Payments.');
  }

  /** Writes something into the history without moving the status. */
  private note(rec: RequestRecord, patch: Partial<RequestRecord>, actor: string, remarks: string) {
    return this.change(rec, { ...patch, history: [...rec.history, { status: this.statusOf(rec), actor, remarks, at: now() }] });
  }

  /** Sets the fee for a service whose fee the office assesses request by request. */
  setFee(rec: RequestRecord, amount: number, actor: string) {
    // Whole pesos, at least one, and not once it is paid.
    if (!Number.isInteger(amount) || amount < 1 || amount > 1_000_000 || rec.payment.reference) return rec;
    const fee = pesoAmount(amount);
    this.flow.note(actor, 'assessed the fee for ' + rec.id + ' at ' + fee + '.');
    return this.note(
      rec,
      { payment: { ...rec.payment, fee, assessed: true } },
      actor,
      (rec.payment.assessed ? 'Fee corrected to ' : 'Fee assessed at ') + fee + '.',
    );
  }

  /**
   * Undoes a payment recorded by mistake. The transaction stays in Payments, marked Refunded, and the
   * request goes back to waiting for payment; one already marked for release returns to Approved.
   */
  reversePayment(rec: RequestRecord, reason: string, actor: string) {
    const { reference } = rec.payment;
    const page = 'payments/transactions';
    this.pages.setRows(
      page,
      this.pages
        .rows(page, pageFor('payments', 'transactions')?.rows ?? [])
        .map((r) => (r[0] === reference ? [...r.slice(0, 5), 'Refunded'] : r)),
    );
    this.flow.note(actor, 'reversed payment ' + reference + ' for ' + rec.id + '.');
    const next = this.note(
      rec,
      { payment: { ...rec.payment, method: '', reference: '' } },
      actor,
      'Payment ' + reference + ' reversed: ' + reason,
    );
    return this.statusOf(next) === 'Mark to Release'
      ? this.change(next, {}, { to: 'Approved', actor, remarks: 'Back to Approved until the payment is recorded again.' })
      : next;
  }

  private put(rec: RequestRecord) {
    this.all.update((list) => [rec, ...list.filter((r) => !(r.tab === rec.tab && r.id === rec.id))]);
    this.store();
  }

  private store() {
    save(KEY, this.all());
  }
}

function load(): RequestRecord[] {
  const v = read<RequestRecord[]>(KEY, []);
  return Array.isArray(v) ? v.filter((r) => r?.id && r?.history) : [];
}
