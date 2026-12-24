import { describe, expect, it, vi } from 'vitest';
import { handOutPrograms, openablePrograms, readProgramRules, ruleSummary } from './relief-program-summary';
import type { RuleContext } from './relief-operations-types';

const context = (active: boolean, kind: 'exact' | 'maximum' = 'exact', repeat = 'once_per_cycle') =>
  ({
    head: active
      ? {
          active: {
            material: {
              cycle_id: 'c1',
              items: [{ item_id: 'i1', unit: { unit_code: 'pack', precision: 0 }, quantity_rule: { kind, amount: '1' } }],
              coverage: { unit: 'canonical_family', repeat },
            },
          },
        }
      : { active: null },
    options: { items: [{ id: 'i1', label: 'Family food pack' }], cycles: [{ id: 'c1', active: false }] },
  }) as unknown as RuleContext;

describe('relief program summary', () => {
  it('says what a published rule gives in one plain line', () => {
    expect(ruleSummary(context(true))).toBe('1 pack of Family food pack per family, once per operation');
    expect(ruleSummary(context(true, 'maximum', 'within_published_quantity_cap'))).toBe(
      'Up to 1 pack of Family food pack per family, more than once, up to that amount',
    );
    expect(ruleSummary(context(false))).toBe('');
  });

  it('marks each program published, none or unknown, and Hand out keeps only the published ones', async () => {
    const rules = vi.fn(async (key: string) => {
      if (key === 'broken') throw new Error('refused');
      return context(key === 'food');
    });
    const list = await readProgramRules({ rules } as never, [
      { key: 'food', label: 'Food / Relief Assistance' },
      { key: 'medical', label: 'Medical Assistance (AICS)' },
      { key: 'broken', label: 'Sample program' },
    ]);
    expect(list.map((p) => [p.key, p.state, p.cycleId, p.cycleOpen])).toEqual([
      ['food', 'published', 'c1', false],
      ['medical', 'none', null, undefined],
      ['broken', 'unknown', null, undefined],
    ]);
    expect(handOutPrograms(list).map((p) => p.key)).toEqual(['food']);
    // Matrix S S7.11: no allowance saved after the published one, so nothing is unfinished.
    expect(list[0]!.unfinished).toBeNull();
  });

  it('matrix S S7.11 (25 Dec 2026): carries an allowance saved for another operation and not published', async () => {
    const half = context(true) as unknown as {
      head: { active: { published_at: string }; draft: unknown; last_revocation: null };
      options: { cycles: unknown[] };
    };
    half.head.active.published_at = '2026-12-20T00:00:00Z';
    half.head.last_revocation = null;
    half.head.draft = {
      version: 2,
      updated_at: '2026-12-24T16:33:05Z',
      form: { cycle_id: 'c2' },
      preview: { material: {}, material_hash: 'h', issues: [] },
    };
    half.options.cycles = [
      { id: 'c1', label: 'Sample operation one', active: true },
      { id: 'c2', label: 'Sample operation two', active: true },
    ];
    const list = await readProgramRules({ rules: vi.fn(async () => half as unknown as RuleContext) } as never, [
      { key: 'food', label: 'Food / Relief Assistance' },
    ]);
    expect(list[0]!.unfinished).toMatchObject({ fromId: 'c1', cycleId: 'c2', cycleLabel: 'Sample operation two', move: true });
  });

  it('offers every program when none could be confirmed because the rules could not be read', () => {
    const unknown = [{ key: 'a', label: 'A', state: 'unknown' as const, summary: '', cycleId: null }];
    expect(handOutPrograms(unknown)).toEqual(unknown);
    expect(handOutPrograms([{ ...unknown[0]!, state: 'none' }])).toEqual([]);
    // A program known to have no relief rule is never offered, even when another program's rule could not be read.
    const mixed = [...unknown, { ...unknown[0]!, key: 'b', label: 'B', state: 'none' as const }];
    expect(handOutPrograms(mixed).map((p) => p.key)).toEqual(['a']);
  });

  it('keeps only the programs the server lets the person open, across pages', async () => {
    const row = (key: string, allowed: boolean) => ({
      program: { key, label: key },
      applicable_assignment: null,
      can_open: { allowed, reasons: [] },
    });
    const programs = vi
      .fn()
      .mockResolvedValueOnce({ items: [row('a', true), row('pension', false)], next_cursor: 'c1' })
      .mockResolvedValueOnce({ items: [row('b', true)], next_cursor: null });
    expect([...(await openablePrograms({ programs } as never))]).toEqual(['a', 'b']);
    expect(programs.mock.calls[1]![0]).toBe('c1');
  });
});
