import type { CommandCase } from '../../core/command-api';
import {
  ARRIVAL_SOUND_KEY,
  arrivalSoundOn,
  countedTitle,
  playChime,
  queueGroup,
  queueOrder,
  saveArrivalSound,
  urgentCase,
} from './arrival-alert';

const row = (id: string, over: { type?: string; urgency?: string; severity?: string; phase?: string; at: string }) =>
  ({
    id,
    phase: over.phase ?? 'received',
    created_at: over.at,
    triage: over.severity ? { severity: over.severity } : null,
    assessment: { type: over.type ?? 'flood', reported_urgency: over.urgency ?? 'moderate' },
  }) as unknown as CommandCase;

describe('FI-5: new reports are heard, and the urgent ones are on top', () => {
  afterEach(() => localStorage.clear());

  it('counts a caller’s Critical as urgent until staff rate it; a staff rating wins', () => {
    expect(urgentCase(row('a', { urgency: 'critical', at: '2026-12-24T01:00:00Z' }))).toBe(true);
    expect(urgentCase(row('b', { urgency: 'critical', severity: 'moderate', at: '2026-12-24T01:00:00Z' }))).toBe(false);
    expect(urgentCase(row('c', { severity: 'critical', at: '2026-12-24T01:00:00Z' }))).toBe(true);
    expect(urgentCase(row('d', { type: 'sos', at: '2026-12-24T01:00:00Z' }))).toBe(true);
    // Already out with a team: no longer waiting, so not pushed to the top.
    expect(urgentCase(row('e', { type: 'sos', phase: 'dispatched', at: '2026-12-24T01:00:00Z' }))).toBe(false);
  });

  it('puts urgent reports first, and inside each group the one waiting longest first', () => {
    const rows = [
      row('new-moderate', { at: '2026-12-24T03:00:00Z' }),
      row('new-critical', { urgency: 'critical', at: '2026-12-24T04:00:00Z' }),
      row('old-moderate', { at: '2026-12-24T01:00:00Z' }),
      row('old-sos', { type: 'sos', at: '2026-12-24T02:00:00Z' }),
    ];
    expect([...rows].sort(queueOrder).map((r) => r.id)).toEqual(['old-sos', 'new-critical', 'old-moderate', 'new-moderate']);
  });

  it('S2.33: open work first (urgent, then waiting by urgency, then with a team, then closure review), closed last', () => {
    const rows = [
      row('closed-old', { phase: 'closed', at: '2026-12-24T01:00:00Z' }),
      row('closed-new', { phase: 'closed', at: '2026-12-24T05:00:00Z' }),
      row('validated-high', { phase: 'validated', severity: 'high', at: '2026-12-24T06:00:00Z' }),
      row('received-moderate', { at: '2026-12-24T02:00:00Z' }),
      row('sos', { type: 'sos', at: '2026-12-24T07:00:00Z' }),
      row('dispatched', { phase: 'dispatched', at: '2026-12-24T03:00:00Z' }),
      row('review', { phase: 'closure_review', at: '2026-12-24T00:30:00Z' }),
      row('validated-low', { phase: 'validated', severity: 'low', at: '2026-12-24T00:10:00Z' }),
      row('caller-high', { urgency: 'high', severity: 'unknown', at: '2026-12-24T08:00:00Z' }),
    ];
    expect([...rows].sort(queueOrder).map((r) => r.id)).toEqual([
      'sos',
      'validated-high',
      'caller-high',
      'received-moderate',
      'validated-low',
      'dispatched',
      'review',
      'closed-new',
      'closed-old',
    ]);
    expect(rows.map(queueGroup)).toEqual([4, 4, 1, 1, 0, 2, 3, 1, 1]);
  });

  it('puts the count of new reports in front of the tab title, and takes it away again', () => {
    expect(countedTitle('Command queue · Milagros Admin', 2)).toBe('(2) Command queue · Milagros Admin');
    expect(countedTitle('(2) Command queue · Milagros Admin', 3)).toBe('(3) Command queue · Milagros Admin');
    expect(countedTitle('(3) Command queue · Milagros Admin', 0)).toBe('Command queue · Milagros Admin');
  });

  it('keeps the sound switch across a reload, on until turned off', () => {
    expect(arrivalSoundOn()).toBe(true);
    saveArrivalSound(false);
    expect(localStorage.getItem('milagros-admin.' + ARRIVAL_SOUND_KEY)).toBe('false');
    expect(arrivalSoundOn()).toBe(false);
    saveArrivalSound(true);
    expect(arrivalSoundOn()).toBe(true);
  });

  it('plays nothing, and does not fail, where the browser has no sound', () => {
    expect(() => playChime()).not.toThrow();
  });
});
