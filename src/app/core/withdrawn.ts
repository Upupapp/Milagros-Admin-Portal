/**
 * An approval taken back (Kim, 28 Dec 2026). The status stays Rejected, on the app's own list; that the request had
 * been approved is read from its history, so nothing new is stored. The server (`requests/dto.ts` wasWithdrawn) and the
 * app (`models/service_request.dart`) read it the same way.
 */
const APPROVED = new Set(['Approved', 'Mark to Release']);
const AFTER = new Set(['Rejected', 'Under Review']);
type Entries = readonly { status: string }[];

/** The label of the step that takes an approval back (`workflow.ts` nextSteps). */
export const WITHDRAW_LABEL = 'Withdraw approval';

/** Whether history entry `i` is the one that took the approval back. A note repeats the status it was written in. */
export const isWithdrawal = (history: Entries, i: number): boolean =>
  history[i]?.status === 'Rejected' && APPROVED.has(history[i - 1]?.status ?? '');

/** Whether the latest rejection took an approval back; also while it is appealed (Under Review), and once that is denied. */
export function wasWithdrawn(history: Entries): boolean {
  let i = history.map((h) => h.status).lastIndexOf('Rejected');
  while (i >= 0 && AFTER.has(history[i].status)) i--;
  return i >= 0 && APPROVED.has(history[i].status);
}
