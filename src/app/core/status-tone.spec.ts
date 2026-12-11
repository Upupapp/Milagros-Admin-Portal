import {
  APP_STATUS_TONE,
  PHASE_LABELS,
  TONE_FILL,
  incidentState,
  noTeamOutcome,
  phaseLabel,
  phaseTone,
  serviceStatus,
  statusLabelIn,
  toneOf,
} from './status';
import { statusTone } from './incident-register-api';

/**
 * The app's status labels and the family of each one's StatusStyle (Milagros-Mobile lib/theme/app_status.dart), in its
 * order. Standards batch 4: the app is the source of each status's colour; the portal shows the same family.
 */
const APP_STATUS: [string, string][] = [
  ['Draft', 'slate'],
  ['Submitted', 'sky'],
  ['Pending Review', 'amber'],
  ['Under Verification', 'indigo'],
  ['Assigned', 'purple'],
  ['Processing', 'blue'],
  ['Waiting Requirements', 'orange'],
  ['Approved', 'emerald'],
  ['Rejected', 'rose'],
  ['Mark to Release', 'teal'],
  ['Released', 'cyan'],
  ['Completed', 'brand'],
  ['Cancelled', 'slate'],
  ['Archived', 'slate'],
  ['Under Review', 'orange'],
  ['Resubmitted', 'sky'],
  ['Verified', 'emerald'],
  ['Unverified', 'amber'],
];
/** The app's colour families as the portal's tones (tokens in src/styles.css only). */
const FAMILY: Record<string, string> = {
  slate: 'slate',
  blue: 'blue',
  indigo: 'blue',
  purple: 'blue',
  sky: 'blue',
  cyan: 'blue',
  amber: 'gold',
  orange: 'gold',
  emerald: 'green',
  teal: 'green',
  brand: 'green',
  rose: 'rose',
};

describe('Standards batch 4: one status table, the app’s colours', () => {
  it('holds every app status label, in the family the app shows it in', () => {
    expect(Object.keys(APP_STATUS_TONE)).toEqual(APP_STATUS.map(([label]) => label));
    for (const [label, family] of APP_STATUS) expect(toneOf(label), label).toBe(FAMILY[family]);
  });
  it('keeps the brief’s examples: Approved green, Rejected rose, Cancelled grey', () => {
    expect([toneOf('Approved'), toneOf('Rejected'), toneOf('Cancelled')]).toEqual(['green', 'rose', 'slate']);
  });
  it('reads the server’s lower-case words and a label at the start of a longer text, but not a longer word', () => {
    expect(['paid', 'pending', 'failed', 'expired', 'refunded'].map(toneOf)).toEqual(['green', 'gold', 'rose', 'gold', 'slate']);
    expect(toneOf('no_device')).toBe('slate');
    expect(statusLabelIn('Approved · 2 days')).toBe('Approved');
    expect(toneOf('Approved · 2 days')).toBe('green');
    expect(statusLabelIn('Opening soon')).toBe('Opening soon');
    expect(statusLabelIn('Openings')).toBeNull();
    expect(toneOf('toString')).toBe('slate');
    expect(toneOf('Something else')).toBe('slate');
  });
  it('gives each incident phase one colour, the family the app shows it in', () => {
    // The app's commandPhaseStatus: Submitted, Under Review, Assigned, Processing, Under Verification, Completed, Archived.
    expect(Object.keys(PHASE_LABELS).map(phaseTone)).toEqual(['sky', 'gold', 'purple', 'blue', 'indigo', 'green', 'slate']);
    // The words and an older-app status read the same as the phase.
    expect(Object.values(PHASE_LABELS).map(phaseTone)).toEqual(['sky', 'gold', 'purple', 'blue', 'indigo', 'green', 'slate']);
    expect(['New', 'Acknowledged', 'Closed'].map(phaseTone)).toEqual(['sky', 'gold', 'green']);
    // Batch 4 decisions: received and responding, both blue before, read apart; no two open phases share a colour.
    const open = ['received', 'validated', 'dispatched', 'responding', 'closure_review'].map(phaseTone);
    expect(new Set(open).size).toBe(open.length);
    // The app's sky, purple and indigo are for incident phases only: no status word takes them.
    for (const label of Object.keys(APP_STATUS_TONE)) expect(['sky', 'purple', 'indigo']).not.toContain(toneOf(label));
    expect(statusTone({ kind: 'command', phase: 'closed', legacy_status: null })).toBe('green');
    expect(statusTone({ kind: 'legacy', phase: null, legacy_status: 'Closed' })).toBe('green');
    expect(phaseTone(null)).toBe('slate');
    expect(phaseLabel('closure_review')).toBe('Closure review');
  });
  it('E2E round 7: a received report reviewed as needing no team reads as its review outcome, other phases as the phase', () => {
    expect(incidentState('received', 'not_actionable')).toEqual({ label: 'Not actionable', tone: 'slate' });
    expect(incidentState('received', 'duplicate')).toEqual({ label: 'Duplicate', tone: 'slate' });
    expect(incidentState('received', null)).toEqual({ label: 'Received', tone: 'sky' });
    expect(incidentState('received', 'needs_information')).toEqual({ label: 'Received', tone: 'sky' });
    // Once its closure is proposed or approved, the phase says where it is.
    expect(incidentState('closure_review', 'not_actionable')).toEqual({ label: 'Closure review', tone: 'indigo' });
    expect(incidentState('closed', 'duplicate')).toEqual({ label: 'Closed', tone: 'green' });
    expect(noTeamOutcome('validate')).toBeNull();
  });
  it('words a service’s status and draws every tone from a token', () => {
    expect(serviceStatus('Published')).toEqual(['Open', 'green']);
    expect(serviceStatus('Archived')).toEqual(['Archived', 'slate']);
    expect(serviceStatus('Published', true)).toEqual(['Switched off', 'slate']);
    for (const fill of Object.values(TONE_FILL)) expect(fill).toMatch(/^var\(--[a-z0-9-]+\)$/);
  });
});
