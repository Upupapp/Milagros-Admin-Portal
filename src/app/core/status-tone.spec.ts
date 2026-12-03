import { requestTone } from './services-api';
import { statusLabelIn, toneOf } from './ui';
import { phaseTone, statusTone } from './incident-register-api';

/** The app's status labels (Milagros-Mobile lib/theme/app_status.dart), in its order. */
const APP_STATUS = [
  'Draft',
  'Submitted',
  'Pending Review',
  'Under Verification',
  'Assigned',
  'Processing',
  'Waiting Requirements',
  'Approved',
  'Rejected',
  'Mark to Release',
  'Released',
  'Completed',
  'Cancelled',
  'Archived',
  'Under Review',
  'Resubmitted',
  'Verified',
  'Unverified',
];

describe('UI review FE-03: one tone per status, on every page', () => {
  it('gives every app status label the same tone in request lists as on the Dashboard', () => {
    for (const label of APP_STATUS) expect(requestTone(label), label).toBe(toneOf(label));
  });
  it('keeps the review’s four examples in one tone', () => {
    expect(requestTone('Under Verification')).toBe('blue');
    expect(requestTone('Mark to Release')).toBe('green');
    expect(requestTone('Submitted')).toBe('slate');
    expect(requestTone('Closed')).toBe('slate');
    expect(statusTone({ kind: 'command', phase: 'closed', legacy_status: null })).toBe('slate');
    expect(statusTone({ kind: 'legacy', phase: null, legacy_status: 'Closed' })).toBe('slate');
  });
  it('reads a label at the start of a longer text, but not a longer word', () => {
    expect(statusLabelIn('Approved · 2 days')).toBe('Approved');
    expect(statusLabelIn('Opening soon')).toBeNull();
  });
  it('keeps the payment words that are not status labels', () => {
    expect(requestTone('paid')).toBe('green');
    expect(requestTone('failed')).toBe('rose');
    expect(requestTone('expired')).toBe('rose');
    expect(requestTone('refunded')).toBe('rose');
  });
  it('tones incident phases as the review set them', () => {
    expect(['received', 'validated', 'dispatched', 'responding', 'closure_review', 'closed', 'legacy_closed'].map(phaseTone)).toEqual([
      'slate',
      'gold',
      'blue',
      'blue',
      'gold',
      'slate',
      'slate',
    ]);
  });
});
