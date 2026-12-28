import { saysDone } from './did-note';

describe('did-note: a check only when something was done', () => {
  it.each([
    'Saved.',
    'Saved privately; residents don’t see it until it is shared.',
    'Sent for municipal review. It is locked until the reviewer decides.',
    'Sent. Someone else checks it next, and it can’t be changed until then.',
    'Sent for approval. The approver chosen for this center decides it next. If none is chosen yet, the Super Admin chooses one on the center’s page.',
    'Reviewed. Next, someone else approves it.',
    'Validated. It now counts in the municipal summary.',
    'Returned for correction. The barangay can edit it again.',
    'Draft saved. Next, review and publish it in Review & publication.',
    'Approved. You can publish it now.',
    'Done: 200 saved.',
    'Item saved as version 3.',
    'Warehouse saved. Ask a Super Admin to add it to your relief access before you use it for stock.',
    'Access saved and checked. They see the change within 5 minutes, or as soon as they come back to the portal.',
    'Downloaded "Dokyu requests": 8 rows, limited to what you can open.',
    'Submitted to the MDRRMO for review.',
    'Alternate number is “0900 000 0000” again.',
    'Follow-up marked done: Sample finding.',
  ])('done: %s', (text) => expect(saysDone(text)).toBe(true));
  it.each([
    '',
    'Saved, but the contact could not be read again. Reload before doing anything else.',
    'Saved response received. Current record and history are shown below.',
    'Saved draft loaded.',
    'Saved results loaded. Open a center to see it as it is now.',
    'Done: 1 saved · 1 not saved.',
    'Done: 0 saved · 3 skipped.',
    'Found what was saved. Nothing was saved again.',
    'Nothing changed: they already had this access.',
    'No change was needed. Sample Staff now works in 2 offices for Dokyu.',
    'The evidence is saved, but the file didn’t attach. Add it with Files beside the evidence.',
    'This browser couldn’t keep a note of the save, so nothing was sent. Try again.',
    'The file is back. Reload the assessment before you validate it.',
    'Not saved yet. Sending again uses the same reference, so it cannot apply twice.',
  ])('informs: %s', (text) => expect(saysDone(text)).toBe(false));
});
