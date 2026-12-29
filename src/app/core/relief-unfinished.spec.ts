import { describe, expect, it, vi } from 'vitest';
import type { RuleContext } from './relief-operations-types';
import type { ReliefRuleModel } from './relief-rule-model';
import { publishSavedAllowance, unfinishedAllowance } from './relief-unfinished';

const HASH = 'b'.repeat(64);
const ROUND_1 = '00000000-0000-4000-8000-0000000000c1',
  ROUND_2 = '00000000-0000-4000-8000-0000000000c2';
type Over = {
  draftAt?: string;
  draftCycle?: string;
  publishedAt?: string;
  stoppedAt?: string | null;
  publish?: boolean;
  issues?: boolean;
  active?: boolean;
};
const context = (o: Over = {}) =>
  ({
    applicable_assignment: { id: 'a' },
    capabilities: { save_draft: { allowed: true }, publish: { allowed: o.publish ?? true }, revoke: { allowed: true } },
    options: {
      cycles: [
        { id: ROUND_1, label: 'El Niño drought relief, first round', active: o.active ?? true },
        { id: ROUND_2, label: 'El Niño drought relief, January round', active: true },
      ],
    },
    head: {
      id: 'h',
      version: 38,
      active: { material: { cycle_id: ROUND_1 }, published_at: o.publishedAt ?? '2026-12-24T10:00:00Z' },
      draft: {
        version: 12,
        form: { cycle_id: o.draftCycle ?? ROUND_2 },
        updated_at: o.draftAt ?? '2026-12-24T16:33:05Z',
        preview: { material: {}, material_hash: HASH, issues: o.issues ? [{ severity: 'error' }] : [] },
      },
      last_revocation: o.stoppedAt ? { recorded_at: o.stoppedAt } : null,
    },
  }) as unknown as RuleContext;

describe('an allowance saved and not published (matrix S S7.11, 25 Dec 2026)', () => {
  it('finds a move left half done: saved with another operation after the last publish', () => {
    expect(unfinishedAllowance(context())).toEqual({
      cycleId: ROUND_2,
      cycleLabel: 'El Niño drought relief, January round',
      fromId: ROUND_1,
      fromLabel: 'El Niño drought relief, first round',
      fromOpen: true,
      savedAt: '2026-12-24T16:33:05Z',
      move: true,
      publishable: true,
    });
  });
  it('is nothing once it was published, or stopped after it was saved, or never published at all', () => {
    expect(unfinishedAllowance(context({ publishedAt: '2026-12-24T16:40:00Z' }))).toBeNull();
    expect(unfinishedAllowance(context({ stoppedAt: '2026-12-24T17:00:00Z' }))).toBeNull();
    const never = context();
    (never.head as unknown as { active: null }).active = null;
    expect(unfinishedAllowance(never)).toBeNull();
  });
  it('tells a change in the same operation from a move, and says when it can’t be published as saved', () => {
    expect(unfinishedAllowance(context({ draftCycle: ROUND_1 }))).toMatchObject({ move: false, publishable: true });
    expect(unfinishedAllowance(context({ publish: false }))!.publishable).toBe(false);
    expect(unfinishedAllowance(context({ issues: true }))!.publishable).toBe(false);
    // The operation it leaves is closed: no operation takes requests for the program.
    expect(unfinishedAllowance(context({ active: false }))!.fromOpen).toBe(false);
  });
  it('follows a newer server’s own word (draft_pending) over the dates', () => {
    // Saved after the publish, but the server says nothing waits (the saved form gives what is published).
    expect(unfinishedAllowance({ ...context(), draft_pending: null })).toBeNull();
    // Dates alone would say nothing waits; the server says a move does.
    const told = {
      ...context({ draftAt: '2026-12-24T09:00:00Z' }),
      draft_pending: { draft_version: 12, saved_at: '2026-12-24T09:00:00Z', cycle_id: ROUND_2, moves_operation: true },
    };
    expect(unfinishedAllowance(told)).toMatchObject({ cycleId: ROUND_2, savedAt: '2026-12-24T09:00:00Z', move: true });
  });
});

describe('Finish the move publishes the allowance as it was saved', () => {
  const model = (
    o: { pending?: boolean | string; recovers?: boolean; published?: boolean; hash?: string | null; moves?: boolean } = {},
  ) => {
    let pending = o.pending ?? false;
    const head = { version: 38, draft: { version: 12, preview: { material_hash: o.hash === undefined ? HASH : o.hash, issues: [] } } };
    return {
      initialize: vi.fn().mockResolvedValue(undefined),
      pending: () => (pending ? { program_key: pending === true ? 'tulong_food' : pending } : null),
      recover: vi.fn(async () => void (o.recovers ? (pending = false) : undefined)),
      context: () => ({ head }),
      publish: vi.fn().mockResolvedValue(o.published ?? true),
      canMoveInOneStep: () => !!o.moves,
      move: vi.fn().mockResolvedValue(true),
      error: () => '',
    };
  };
  it('checks a change left unconfirmed first, then publishes with the saved versions', async () => {
    const m = model({ pending: true, recovers: true });
    expect(await publishSavedAllowance(m as unknown as ReliefRuleModel, 'person', 'tulong_food')).toBe('');
    expect(m.initialize).toHaveBeenCalledWith('person', 'tulong_food');
    expect(m.recover).toHaveBeenCalled();
    expect(m.publish).toHaveBeenCalledWith(38, 12, HASH);
  });
  /** 30 Dec 2026: the change left unconfirmed was in another program: this one was checked instead, and it stopped every time. */
  it('checks the program whose change is unconfirmed, and names that one when it can’t be confirmed', async () => {
    const m = model({ pending: 'hygiene_kits', recovers: true });
    expect(await publishSavedAllowance(m as unknown as ReliefRuleModel, 'person', 'tulong_food')).toBe('');
    expect(m.initialize.mock.calls.map((c: unknown[]) => c[1])).toEqual(['tulong_food', 'hygiene_kits', 'tulong_food']);
    expect(m.publish).toHaveBeenCalledWith(38, 12, HASH);
    const stuck = model({ pending: 'hygiene_kits' });
    expect(await publishSavedAllowance(stuck as unknown as ReliefRuleModel, 'person', 'tulong_food')).toBe(
      'Your last change to another program’s allowance could not be confirmed yet. Open that allowance first and choose Check if it was saved.',
    );
    expect(stuck.publish).not.toHaveBeenCalled();
  });
  it('sends nothing while a change stays unconfirmed, or when the saved allowance has parts to finish', async () => {
    const stuck = model({ pending: true });
    expect(await publishSavedAllowance(stuck as unknown as ReliefRuleModel, 'person', 'tulong_food')).toContain('Check if it was saved');
    expect(stuck.publish).not.toHaveBeenCalled();
    const partial = model({ hash: null });
    expect(await publishSavedAllowance(partial as unknown as ReliefRuleModel, 'person', 'tulong_food')).toContain('parts to finish');
    expect(partial.publish).not.toHaveBeenCalled();
  });
  it('on a server that moves in one step, asks it to move the program instead of publishing the saved draft', async () => {
    const m = model({ moves: true });
    expect(await publishSavedAllowance(m as unknown as ReliefRuleModel, 'person', 'tulong_food', ROUND_2)).toBe('');
    expect(m.move).toHaveBeenCalledWith(ROUND_2);
    expect(m.publish).not.toHaveBeenCalled();
    // An older server: published as saved.
    const old = model();
    expect(await publishSavedAllowance(old as unknown as ReliefRuleModel, 'person', 'tulong_food', ROUND_2)).toBe('');
    expect(old.move).not.toHaveBeenCalled();
    expect(old.publish).toHaveBeenCalledWith(38, 12, HASH);
  });
});
