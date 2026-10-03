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

const STATUS_TONE: Record<string, string> = {
  'Pending review': 'gold', 'Waiting requirements': 'gold', 'Under review': 'blue', Processing: 'blue', Submitted: 'slate', Approved: 'green',
  'Ready for release': 'green', Released: 'green', Rejected: 'rose', Open: 'green', Closed: 'slate', Standby: 'gold', Full: 'rose', Active: 'green',
  Suspended: 'rose', Paid: 'green', Pending: 'gold', Refunded: 'slate', Published: 'green', Draft: 'slate', Live: 'green', Replied: 'blue',
  Invited: 'gold', Sent: 'green', Scheduled: 'blue', New: 'rose', Verified: 'green', Unverified: 'gold', Resubmitted: 'blue', Valid: 'green',
  Expired: 'gold', 'Not verified': 'slate', Sample: 'slate', Yes: 'green', No: 'slate', Matched: 'green', Unmatched: 'rose', Delivered: 'green',
  'To be set': 'gold', Acknowledged: 'blue', 'In the app': 'green', 'Possible duplicate': 'gold', 'Under verification': 'gold', Assigned: 'blue',
  Completed: 'green', Cancelled: 'slate', Archived: 'slate',
};
export const toneOf = (status: string) => STATUS_TONE[status] ?? 'slate';
export const initials = (name: string) =>
  name.replace('Brgy. ', '').split(' ').filter((w) => /^[A-Za-z]/.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
