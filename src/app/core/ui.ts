import { Component, input } from '@angular/core';
import { ICONS } from './icons';

/** An inline stroke icon by name. */
@Component({
  selector: 'app-icon',
  template: `<svg class="icon" [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="path()" /></svg>`,
  styles: `:host { display: inline-flex; }`,
})
export class Icon {
  readonly name = input.required<string>();
  readonly size = input(18);
  protected path = () => ICONS[this.name()] ?? '';
}

/** Tones for the app's status labels (lib/theme/app_status.dart) and the portal's own list states. */
const STATUS_TONE: Record<string, string> = {
  Draft: 'slate',
  Submitted: 'slate',
  'Pending Review': 'gold',
  'Under Verification': 'blue',
  Assigned: 'blue',
  Processing: 'blue',
  'Waiting Requirements': 'gold',
  Approved: 'green',
  Rejected: 'rose',
  'Mark to Release': 'green',
  Released: 'green',
  Completed: 'green',
  Cancelled: 'slate',
  Archived: 'slate',
  'Under Review': 'gold',
  Resubmitted: 'blue',
  Verified: 'green',
  Unverified: 'gold',
  Open: 'green',
  Closed: 'slate',
  Paused: 'gold',
  Standby: 'gold',
  Full: 'rose',
  Active: 'green',
  Suspended: 'rose',
  Paid: 'green',
  Pending: 'gold',
  Refunded: 'slate',
  Published: 'green',
  Live: 'green',
  Replied: 'blue',
  Invited: 'gold',
  Sent: 'green',
  Scheduled: 'blue',
  New: 'rose',
  Valid: 'green',
  Expired: 'gold',
  'Not verified': 'slate',
  Sample: 'slate',
  Yes: 'green',
  No: 'slate',
  Matched: 'green',
  Unmatched: 'rose',
  Delivered: 'green',
  'To be set': 'gold',
  Acknowledged: 'blue',
  'In the app': 'green',
  'Possible duplicate': 'gold',
  'No staff': 'gold',
};
export const toneOf = (status: string) => STATUS_TONE[status] ?? 'slate';
export const initials = (name: string) =>
  name
    .replace('Brgy. ', '')
    .split(' ')
    .filter((w) => /^[A-Za-z]/.test(w))
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

/** Filter chips above a list: one is on at a time. */
export const FILTER_CSS = `
  .filter { min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: 999px; border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-sm); cursor: pointer; }
  .filter.on { border-color: var(--brand); background: var(--brand-50); color: var(--brand-700); font-weight: 500; }
`;
