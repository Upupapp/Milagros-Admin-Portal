import type { RuleContext } from './relief-operations-types';
import { settleAllowance } from './relief-rule-model';
import type { ReliefRuleModel } from './relief-rule-model';

/**
 * Matrix S S7.11 (25 Dec 2026): a program's allowance saved and not published. New operation saves each program's
 * allowance with the new operation, then publishes it. Leaving between the two left "Allowance draft saved" with no
 * publish after it: the new operation had no program, and once the earlier one was closed no operation took app requests.
 * It is read from the rule itself, so every person and page sees it: the saved draft is newer than the published
 * allowance (and than its last stop).
 */
export interface UnfinishedAllowance {
  /** The operation the saved, unpublished allowance names. */
  cycleId: string;
  cycleLabel: string;
  /** The operation the published allowance names now. */
  fromId: string;
  fromLabel: string;
  /** False when that operation is closed: then no operation takes requests for the program. */
  fromOpen: boolean;
  /** When the unpublished allowance was saved. */
  savedAt: string;
  /** It moves the program to another operation: a New operation start left half done. */
  move: boolean;
  /** The server would publish it as saved, for this person: complete, no errors, Publish allowed, its operation open. */
  publishable: boolean;
}

/**
 * The unpublished allowance of a program that gives relief now, or null. A program that never had a published allowance
 * is not counted here: Add a program already marks it "not published".
 */
export function unfinishedAllowance(
  c: Pick<RuleContext, 'head' | 'options' | 'capabilities' | 'applicable_assignment' | 'draft_pending'>,
): UnfinishedAllowance | null {
  const h = c.head,
    d = h?.draft,
    active = h?.active;
  if (!h || !d || !active) return null;
  // A newer server says it itself (`draft_pending`, compared on what families get); an older one is read from the dates.
  const told = 'draft_pending' in c ? (c.draft_pending ?? null) : undefined;
  if (told === null) return null;
  const saved = Date.parse(d.updated_at),
    last = Math.max(Date.parse(active.published_at) || 0, h.last_revocation ? Date.parse(h.last_revocation.recorded_at) || 0 : 0);
  if (!told && (!Number.isFinite(saved) || saved <= last)) return null;
  const target = told?.cycle_id ?? d.form.cycle_id,
    cycles = c.options?.cycles ?? [],
    to = cycles.find((x) => x.id === target),
    from = cycles.find((x) => x.id === active.material.cycle_id);
  return {
    cycleId: target,
    cycleLabel: to?.label ?? 'another operation',
    fromId: active.material.cycle_id,
    fromLabel: from?.label ?? 'its operation',
    fromOpen: !!from?.active,
    savedAt: told?.saved_at ?? d.updated_at,
    move: told ? told.moves_operation : !!target && target !== active.material.cycle_id,
    publishable:
      !!d.preview.material &&
      !!d.preview.material_hash &&
      !d.preview.issues.some((x) => x.severity === 'error') &&
      !!c.capabilities?.publish?.allowed &&
      !!c.applicable_assignment &&
      !!to?.active,
  };
}

/**
 * Publishes the allowance a program has saved, as it was saved (Finish the move). A change this browser sent and could not
 * confirm is checked first, so nothing is sent twice. Resolves '' when it is published, or the reason it was not.
 */
export async function publishSavedAllowance(model: ReliefRuleModel, personId: string, key: string, moveTo = ''): Promise<string> {
  const waits = await settleAllowance(model, personId, key);
  if (waits)
    return waits === key
      ? 'Your last change to its allowance could not be confirmed yet. Open its allowance and choose Check if it was saved.'
      : 'Your last change to another program’s allowance could not be confirmed yet. Open that allowance first and choose Check if it was saved.';
  const h = model.context()?.head,
    d = h?.draft;
  if (!h || !d) return model.error() || 'Its allowance could not be read. Try again.';
  // A newer server finishes the move itself, and refuses when the saved draft changes more than the operation, so a
  // change nobody reviewed is never published by Finish the move.
  if (moveTo && model.canMoveInOneStep())
    return (await model.move(moveTo)) ? '' : model.error() || 'It could not be moved. Open its allowance and try again there.';
  if (!d.preview.material_hash || d.preview.issues.some((x) => x.severity === 'error'))
    return 'Its saved allowance has parts to finish. Open its allowance to finish and publish it.';
  if (await model.publish(h.version, d.version, d.preview.material_hash)) return '';
  return model.error() || 'Its allowance could not be published. Open its allowance and try again there.';
}
