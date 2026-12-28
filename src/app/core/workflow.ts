import { Injectable, signal } from '@angular/core';
import { load, save } from './persist';

/** One thing a person can do to a record in its current status. */
export interface Step {
  label: string;
  /** The action the person must hold on the item (see access.ts). */
  action: string;
  to: string;
  danger?: boolean;
}

/** The mobile app's request milestones, in order (lib/models/request_milestones.dart). */
export const REQUEST_STAGES = ['Submitted', 'Under Verification', 'Approved', 'Mark to Release', 'Released'];
const STAGE: Record<string, number> = {
  Submitted: 0,
  Resubmitted: 0,
  'Pending Review': 0,
  'Under Verification': 1,
  'Under Review': 1,
  Approved: 2,
  'Mark to Release': 3,
  Released: 4,
};
export const stageOf = (status: string) => STAGE[status] ?? -1;

const REJECT: Step = { label: 'Reject', action: 'Approve', to: 'Rejected', danger: true };
/** Taking an approval back (Kim, 28 Dec 2026): the status is still Rejected, but nobody rejects what was approved. */
const WITHDRAW: Step = { ...REJECT, label: 'Withdraw approval' };

/**
 * What can happen next. Statuses are the app's own list; none is invented here.
 * "Under Review" is the app's branch for a flagged requirement: the resident fixes it and the request comes back as Resubmitted.
 */
export function nextSteps(tab: string, status: string): Step[] {
  if (tab === 'residents') {
    return status === 'Pending Review' || status === 'Resubmitted'
      ? [
          { label: 'Approve', action: 'Verify', to: 'Verified' },
          { label: 'Reject', action: 'Verify', to: 'Rejected', danger: true },
        ]
      : [];
  }
  if (tab === 'sakuna') {
    if (status === 'New') return [{ label: 'Acknowledge', action: 'Respond', to: 'Acknowledged' }];
    if (status === 'Acknowledged') return [{ label: 'Close report', action: 'Respond', to: 'Closed' }];
    return [];
  }
  switch (status) {
    case 'Submitted':
    case 'Pending Review':
    case 'Resubmitted':
      return [{ label: 'Start verification', action: 'Process', to: 'Under Verification' }, REJECT];
    case 'Under Verification':
      return [
        { label: 'Approve', action: 'Approve', to: 'Approved' },
        { label: 'Flag a requirement', action: 'Process', to: 'Under Review' },
        REJECT,
      ];
    case 'Under Review':
      // More than one document can be wrong: another can be flagged while the first is waited on.
      return [
        { label: 'Resident resubmitted', action: 'Process', to: 'Resubmitted' },
        { label: 'Flag a requirement', action: 'Process', to: 'Under Review' },
        REJECT,
      ];
    // An approved request can still fall through: never paid, never claimed, or approved by mistake.
    case 'Approved':
      return [{ label: 'Mark to release', action: 'Process', to: 'Mark to Release' }, WITHDRAW];
    case 'Mark to Release':
      return [{ label: 'Release', action: 'Release', to: 'Released' }, WITHDRAW];
    default:
      return [];
  }
}

export interface LogEntry {
  who: string;
  text: string;
}

/** Status changes and the activity log. Kept in the browser with everything else (see persist.ts). */
@Injectable({ providedIn: 'root' })
export class WorkflowStore {
  private readonly status = signal<Record<string, string>>(load('status.v1', {}));
  readonly log = signal<LogEntry[]>(load('log.v1', []));

  statusOf(key: string, fallback: string) {
    return this.status()[key] ?? fallback;
  }

  move(key: string, to: string, who: string, text: string) {
    this.status.update((s) => ({ ...s, [key]: to }));
    this.log.update((l) => [{ who, text }, ...l].slice(0, 20));
    save('status.v1', this.status());
    save('log.v1', this.log());
  }

  /** Writes to the activity log without moving a status. */
  note(who: string, text: string) {
    this.log.update((l) => [{ who, text }, ...l].slice(0, 20));
    save('log.v1', this.log());
  }
}
