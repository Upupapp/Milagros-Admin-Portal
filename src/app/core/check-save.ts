import { neverArrived } from './lost-answer';

/**
 * "Check if it was saved" (review of 25 Dec 2026, no. 1): a save that never reached the server kept its mark for good, and the
 * page stayed locked. One rule: ask for it; when the server has nothing under its number (`code`, the one answer that says so),
 * read the record again and ask once more. Nothing both times: it was not saved, and the person may go on from the record as it
 * was read in between. Should the lost save still come in later, it and the next one carry the same version, so the server
 * refuses the second: nothing is saved twice. Any other answer, none, or a failed read is thrown, and the mark stays.
 */
export async function askSaved<R, D>(
  code: string,
  ask: () => Promise<R>,
  read: () => Promise<D>,
): Promise<{ saved: R } | { saved: null; now: D }> {
  const nothing = (e: unknown) => {
    if (!neverArrived(e, code)) throw e;
    return null;
  };
  const first = await ask().then((saved) => ({ saved }), nothing);
  if (first) return first;
  const now = await read();
  return (await ask().then((saved) => ({ saved }), nothing)) ?? { saved: null, now };
}
