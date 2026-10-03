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
  Draft: 'slate', Submitted: 'slate', 'Pending Review': 'gold', 'Under Verification': 'blue', Assigned: 'blue', Processing: 'blue',
  'Waiting Requirements': 'gold', Approved: 'green', Rejected: 'rose', 'Mark to Release': 'green', Released: 'green', Completed: 'green',
  Cancelled: 'slate', Archived: 'slate', 'Under Review': 'gold', Resubmitted: 'blue', Verified: 'green', Unverified: 'gold',
  Open: 'green', Closed: 'slate', Paused: 'gold', Standby: 'gold', Full: 'rose', Active: 'green', Suspended: 'rose', Paid: 'green', Pending: 'gold',
  Refunded: 'slate', Published: 'green', Live: 'green', Replied: 'blue', Invited: 'gold', Sent: 'green', Scheduled: 'blue', New: 'rose', Valid: 'green',
  Expired: 'gold', 'Not verified': 'slate', Sample: 'slate', Yes: 'green', No: 'slate', Matched: 'green', Unmatched: 'rose', Delivered: 'green',
  'To be set': 'gold', Acknowledged: 'blue', 'In the app': 'green', 'Possible duplicate': 'gold', 'No staff': 'gold',
};
export const toneOf = (status: string) => STATUS_TONE[status] ?? 'slate';
export const initials = (name: string) =>
  name.replace('Brgy. ', '').split(' ').filter((w) => /^[A-Za-z]/.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** Shared styles for a record's own page: tabs, fact lists, notes, form fields, a milestone strip. */
export const DETAIL_CSS = `
  :host { display: flex; flex-direction: column; gap: var(--s-3); }
  .tabs { display: flex; flex-wrap: wrap; gap: var(--s-1); }
  .tabs button { min-height: var(--ctl); padding: 0 var(--s-4); border-radius: 999px; border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-md); cursor: pointer; }
  .tabs button.on { background: var(--navy); border-color: var(--navy); color: var(--white); font-weight: 500; }
  .facts { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--s-3); }
  .facts dt { font-size: var(--fs-xs); color: var(--muted); } .facts dd { margin: 0; font-size: var(--fs-md); overflow-wrap: anywhere; }
  .note { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); color: var(--text); font-size: var(--fs-sm); line-height: 1.5; }
  .note.ok { background: var(--green-50); color: var(--green); } .note.warn { background: var(--gold-50); color: var(--gold-800); } .note.bad { background: var(--rose-50); color: var(--rose); } .note b { font-weight: 600; }
  .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
  .field input, .field select, .field textarea { min-height: var(--ctl); padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid #e2e8f0; background: var(--white); color: var(--ink); font-size: var(--fs-md); width: 100%; }
  textarea { resize: vertical; line-height: 1.5; }
  input[type='checkbox'], input[type='radio'] { width: 18px; height: 18px; min-height: 0; accent-color: var(--blue); }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--s-3); }
  .line { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: var(--s-2); min-height: var(--ctl-lg); padding: var(--s-1) var(--s-2); border-top: 1px solid var(--slate-50); font-size: var(--fs-md); color: var(--ink); text-decoration: none; border-radius: var(--r-md); }
  a.line:hover { background: var(--paper); } .line b { font-weight: 500; } .line small { display: block; font-size: var(--fs-xs); color: var(--muted); }
  .tick { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); font-size: var(--fs-md); cursor: pointer; }
  .stepper { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-1); }
  .stepper li { min-height: var(--ctl-sm); padding: 0 var(--s-3) 0 var(--s-1); border-radius: 999px; border: 1px solid #e2e8f0; background: var(--white); color: var(--muted); font-size: var(--fs-sm); display: flex; align-items: center; gap: var(--s-2); }
  .stepper span { width: 22px; height: 22px; border-radius: 50%; background: var(--slate-50); font-size: var(--fs-xs); font-weight: 600; display: flex; align-items: center; justify-content: center; }
  .stepper .done { color: var(--ink); } .stepper .done span { background: var(--green-50); color: var(--green); }
  .stepper .now { border-color: var(--navy); background: var(--navy); color: var(--white); font-weight: 500; } .stepper .now span { background: var(--gold); color: var(--navy); }
  .nav { gap: var(--s-2); padding-top: var(--s-3); border-top: 1px solid var(--line); }
`;
