import type { RuleContext } from './relief-operations-types';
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
  c: Pick<RuleContext, 'head' | 'options' | 'capabilities' | 'applicable_assignment'>,
): UnfinishedAllowance | null {
  const h = c.head,
    d = h?.draft,
    active = h?.active;
  if (!h || !d || !active) return null;
  const saved = Date.parse(d.updated_at),
    last = Math.max(Date.parse(active.published_at) || 0, h.last_revocation ? Date.parse(h.last_revocation.recorded_at) || 0 : 0);
  if (!Number.isFinite(saved) || saved <= last) return null;
  const cycles = c.options?.cycles ?? [],
    to = cycles.find((x) => x.id === d.form.cycle_id),
    from = cycles.find((x) => x.id === active.material.cycle_id);
  return {
    cycleId: d.form.cycle_id,
    cycleLabel: to?.label ?? 'another operation',
    fromId: active.material.cycle_id,
    fromLabel: from?.label ?? 'its operation',
    fromOpen: !!from?.active,
    savedAt: d.updated_at,
    move: !!d.form.cycle_id && d.form.cycle_id !== active.material.cycle_id,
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
export async function publishSavedAllowance(model: ReliefRuleModel, personId: string, key: string): Promise<string> {
  await model.initialize(personId, key);
  if (model.pending()) await model.recover();
  if (model.pending())
    return 'Your last change to its allowance could not be confirmed yet. Open its allowance and choose Check if it was saved.';
  const h = model.context()?.head,
    d = h?.draft;
  if (!h || !d) return model.error() || 'Its allowance could not be read. Try again.';
  if (!d.preview.material_hash || d.preview.issues.some((x) => x.severity === 'error'))
    return 'Its saved allowance has parts to finish. Open its allowance to finish and publish it.';
  if (await model.publish(h.version, d.version, d.preview.material_hash)) return '';
  return model.error() || 'Its allowance could not be published. Open its allowance and try again there.';
}
