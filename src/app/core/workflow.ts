import { Injectable, signal } from '@angular/core';

/** One thing a person can do to a record in its current status. */
export interface Step {
  label: string;
  /** The action the person must hold on the item (see access.ts). */
  action: string;
  to: string;
  danger?: boolean;
}

export const REQUEST_STAGES = ['Submitted', 'Pending review', 'Processing', 'Ready for release', 'Released'];
const STAGE: Record<string, number> = {
  Submitted: 0, 'Pending review': 1, 'Under review': 1, 'Waiting requirements': 1, Processing: 2, Approved: 2, 'Ready for release': 3, Released: 4,
};
export const stageOf = (status: string) => STAGE[status] ?? -1;

const REJECT: Step = { label: 'Reject', action: 'Approve', to: 'Rejected', danger: true };

/** What can happen next. Statuses are the app's own list; none is invented here. */
export function nextSteps(tab: string, status: string): Step[] {
  if (tab === 'residents') {
    return status === 'Pending review' || status === 'Resubmitted'
      ? [{ label: 'Approve', action: 'Verify', to: 'Verified' }, { label: 'Reject', action: 'Verify', to: 'Rejected', danger: true }]
      : [];
  }
  if (tab === 'sakuna') {
    if (status === 'New') return [{ label: 'Acknowledge', action: 'Respond', to: 'Acknowledged' }];
    if (status === 'Acknowledged') return [{ label: 'Close report', action: 'Respond', to: 'Closed' }];
    return [];
  }
  switch (status) {
    case 'Submitted':
    case 'Pending review':
    case 'Under review':
    case 'Resubmitted':
      return [{ label: 'Start processing', action: 'Process', to: 'Processing' }, { label: 'Ask for requirements', action: 'Process', to: 'Waiting requirements' }, REJECT];
    case 'Waiting requirements':
      return [{ label: 'Requirements received', action: 'Process', to: 'Processing' }, REJECT];
    case 'Processing':
      return [{ label: 'Approve', action: 'Approve', to: 'Approved' }, REJECT];
    case 'Approved':
      return [{ label: 'Mark ready for release', action: 'Process', to: 'Ready for release' }];
    case 'Ready for release':
      return [{ label: 'Release', action: 'Release', to: 'Released' }];
    default:
      return [];
  }
}

export interface LogEntry {
  who: string;
  text: string;
}

/** Status changes made in this session. There is no backend, so they are lost on reload. */
@Injectable({ providedIn: 'root' })
export class WorkflowStore {
  private readonly status = signal<Record<string, string>>({});
  readonly log = signal<LogEntry[]>([]);

  statusOf(key: string, fallback: string) {
    return this.status()[key] ?? fallback;
  }

  move(key: string, to: string, who: string, text: string) {
    this.status.update((s) => ({ ...s, [key]: to }));
    this.log.update((l) => [{ who, text }, ...l].slice(0, 20));
  }
}
