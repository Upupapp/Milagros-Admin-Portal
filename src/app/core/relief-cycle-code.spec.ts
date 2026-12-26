import { describe, expect, it } from 'vitest';
import { bump, nextBatchCode, nextCycleCode, nextCycleName, nextOperationCode, operationWord } from './relief-cycle-code';

const cycle = (code: string, name: string, opens_at: string) => ({ code, name, opens_at });

describe('next relief cycle code and name', () => {
  it('follows the newest cycle, one higher', () => {
    const cycles = [
      cycle('SAMPLE-FLOOD-2026-12', 'December 2026 flood relief, round 1', '2026-12-12T12:32:00Z'),
      cycle('FLOOD-2026-12-R4', 'December 2026 flood relief, round 4', '2026-12-16T22:17:00Z'),
      cycle('FLOOD-2026-12-R5', 'December 2026 flood relief, round 5', '2026-12-16T22:46:00Z'),
    ];
    expect(nextCycleCode(cycles)).toBe('FLOOD-2026-12-R6');
    expect(nextCycleName(cycles)).toBe('December 2026 flood relief, round 6');
  });

  it('keeps leading zeros and never repeats a code the office already has', () => {
    expect(bump('ROUND-09')).toBe('ROUND-10');
    expect(bump('R007')).toBe('R008');
    const cycles = [cycle('R2', 'A', '2026-12-01T00:00:00Z'), cycle('R3', 'B', '2026-11-01T00:00:00Z')];
    expect(nextCycleCode(cycles)).toBe('R4');
  });

  it('starts at CYCLE-YYYY-MM-01 with no cycles, and leaves the name empty when it has no number', () => {
    expect(nextCycleCode([], new Date('2026-12-16T20:00:00Z'))).toBe('CYCLE-2026-12-01');
    expect(nextCycleName([cycle('X', 'Typhoon relief', '2026-12-01T00:00:00Z')])).toBe('');
    expect(
      nextCycleCode(
        [cycle('7a321413-14a4-4f9b-bdff-ece70e61a818', 'Generated cycle', '2026-12-01T00:00:00Z')],
        new Date('2026-12-16T20:00:00Z'),
      ),
    ).toBe('CYCLE-2026-12-01');
    expect(nextCycleCode([cycle('TYPHOON', 'Typhoon relief', '2026-12-01T00:00:00Z')], new Date('2026-12-16T20:00:00Z'))).toBe(
      'CYCLE-2026-12-01',
    );
  });

  it('matrix S S2.79, S7.14 (25 Dec 2026): a new operation’s code starts with the disaster’s hazard, numbered within its month', () => {
    const now = new Date('2026-12-24T18:00:00Z'); // 25 Dec in Manila
    expect(operationWord('disaster', 'typhoon')).toBe('TYPHOON');
    expect(operationWord('disaster', 'drought')).toBe('DROUGHT');
    expect(operationWord('disaster', 'storm_surge')).toBe('SURGE');
    expect(operationWord('disaster', 'earthquake')).toBe('QUAKE');
    expect(operationWord('disaster', 'other')).toBe('DISASTER');
    expect(operationWord('regular', 'flood')).toBe('REGULAR');
    // The hazard unknown (the disaster register not readable): read from the disaster's name, else DISASTER.
    expect(operationWord('disaster', null, 'Typhoon Dante')).toBe('TYPHOON');
    expect(operationWord('disaster', undefined, 'December dry spell')).toBe('DROUGHT');
    expect(operationWord('disaster', '', 'Sample event')).toBe('DISASTER');
    const codes = [
      { code: 'FLOOD-2026-12-R14' },
      { code: 'DROUGHT-2026-12-R2' },
      { code: 'drought-2026-12-r5' },
      { code: 'DROUGHT-2026-11-R9' },
    ];
    expect(nextOperationCode(codes, 'TYPHOON', now)).toBe('TYPHOON-2026-12-R1');
    expect(nextOperationCode(codes, 'DROUGHT', now)).toBe('DROUGHT-2026-12-R6');
    expect(nextOperationCode(codes, 'FLOOD', now)).toBe('FLOOD-2026-12-R15');
    // A new month starts again at 1.
    expect(nextOperationCode(codes, 'FLOOD', new Date('2027-01-05T00:00:00Z'))).toBe('FLOOD-2027-01-R1');
  });

  it('fills a new batch code from the item’s newest batch, or its initials and the month', () => {
    expect(nextBatchCode(['FFP-2026-12-A'], 'Family food pack')).toBe('FFP-2026-12-B');
    expect(nextBatchCode(['RICE-07'], 'Rice')).toBe('RICE-08');
    expect(nextBatchCode([], 'Family food pack', new Date('2026-12-16T20:00:00Z'))).toBe('FFP-2026-12-A');
    expect(nextBatchCode(['FFP-2026-12-A', 'FFP-2026-12-B'], 'Family food pack')).toBe('FFP-2026-12-C');
  });
});
