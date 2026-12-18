import { canStartRound, type CurrentRoundRow } from './relief-current-round';

const row = (canMove: boolean): CurrentRoundRow => ({
  program: { key: 'sample', label: 'Sample relief program' },
  cycleId: '00000000-0000-4000-8000-0000000000c1',
  label: 'Sample relief operation',
  opens_at: '2026-12-01T00:00:00+08:00',
  closes_at: '2027-03-01T00:00:00+08:00',
  office_id: '00000000-0000-4000-8000-0000000000a1',
  open: true,
  canMove,
});

describe('canStartRound (relief plan B2)', () => {
  it('needs Manage relief catalogue and the right to move every relief program', () => {
    expect(canStartRound(true, [row(true), row(true)])).toBe(true);
    expect(canStartRound(true, [row(true), row(false)])).toBe(false);
    expect(canStartRound(false, [row(true)])).toBe(false);
  });
  it('lets a catalogue holder start the first operation when no program gives relief yet (19 Dec 2026)', () => {
    expect(canStartRound(true, [])).toBe(true);
    expect(canStartRound(false, [])).toBe(false);
  });
  it('does not offer the first operation when the programs could not all be read', () => {
    expect(canStartRound(true, [], false)).toBe(false);
    expect(canStartRound(true, [row(true)], false)).toBe(true);
  });
  it('waits while the programs are still being read', () => {
    expect(canStartRound(true, null)).toBe(false);
  });
});
