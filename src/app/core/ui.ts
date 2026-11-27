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
/**
 * One filter row above a list (My notifications, the bell; owner, 27 Nov 2026): a search pill, labelled dropdowns and
 * checkboxes on one line that wraps on a narrow screen. A dropdown is as wide as its chosen option (`field-sizing`), or
 * as its widest one where a browser cannot do that, so no option is ever cut off.
 */
export const ROW_FILTER_CSS = `
  .filters { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); min-width: 0; }
  .srch { flex: 0 1 16rem; min-width: 10rem; display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid var(--muted); background: var(--white); color: var(--muted); }
  .srch input { flex: 1; min-width: 0; border: 0; background: transparent; font-size: var(--fs-sm); color: var(--ink); }
  .srch input:focus { outline: none; }
  .srch:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; }
  .fl { display: inline-flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--text); white-space: nowrap; }
  .fl select { flex: none; border-radius: var(--r-pill); font-weight: 500; field-sizing: content; }
  .chk { display: inline-flex; align-items: center; gap: var(--s-1); min-height: var(--ctl-sm); font-size: var(--fs-sm); color: var(--text); white-space: nowrap; cursor: pointer; }
  .chk input { margin: 0; }
`;

export const FILTER_CSS = `
  .filter { min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: 999px; border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-sm); cursor: pointer; }
  .filter.on { border-color: var(--brand); background: var(--brand-50); color: var(--brand-700); font-weight: 500; }
`;
