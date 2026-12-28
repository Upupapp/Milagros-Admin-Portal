import type { CommandCase } from '../../core/command-api';
import {
  ARRIVAL_SOUND_KEY,
  arrivalSoundOn,
  countedTitle,
  helpCall,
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
    // Saved as needing more information without a rating: still what the caller said.
    expect(urgentCase(row('f', { urgency: 'critical', severity: 'unknown', at: '2026-12-24T01:00:00Z' }))).toBe(true);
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

  it('CMD-4 (25 Dec 2026): a team that asks for more help is in the top group until its next update', () => {
    const line = (phase: string, kind?: string) => ({ phase, ...(kind ? { kind } : {}) });
    const out = (lines: object[], action = 'escalation') =>
      ({
        ...row('out', { phase: 'responding', at: '2026-12-24T01:00:00Z' }),
        last_response: { action, people: null, notes: ' Sample: 2 more boats ', occurred_at: '2026-12-24T06:00:00Z' },
        public_updates: lines,
      }) as unknown as CommandCase;
    const sent = [line('received'), line('dispatched'), line('responding', 'arrived')],
      asked = [...sent, line('responding', 'escalation')];
    expect(helpCall(out(asked))).toEqual({ at: '2026-12-24T06:00:00Z', note: 'Sample: 2 more boats' });
    // It waits since the team asked: below an SOS that waits longer, above every report that is not urgent.
    const rows = [
      row('high', { urgency: 'high', at: '2026-12-24T00:00:00Z' }),
      row('late-sos', { type: 'sos', at: '2026-12-24T07:00:00Z' }),
      out(asked),
      row('early-sos', { type: 'sos', at: '2026-12-24T05:00:00Z' }),
    ];
    expect([...rows].sort(queueOrder).map((r) => r.id)).toEqual(['early-sos', 'out', 'late-sos', 'high']);
    // A handover asked for after it is no update of the team.
    expect(queueGroup(out([...asked, line('responding')]))).toBe(0);
    // Its next update takes the mark away.
    expect(helpCall(out([...asked, line('responding', 'update')], 'update'))).toBeNull();
    expect(queueGroup(out([...asked, line('responding', 'update')], 'update'))).toBe(2);
    // A closing that is sent back is work to finish, not a new call; asking again after it is one.
    const back = [...asked, line('closure_review'), line('responding')];
    expect(queueGroup(out(back))).toBe(2);
    expect(queueGroup(out([...back, line('responding', 'escalation')]))).toBe(0);
    // Rows without these fields, as from an older record, stand where they stood.
    expect(helpCall(row('plain', { phase: 'responding', at: '2026-12-24T01:00:00Z' }))).toBeNull();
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
