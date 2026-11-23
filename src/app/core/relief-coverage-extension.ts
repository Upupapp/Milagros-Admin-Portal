/** Additive source agreement clarification; B1/V7 pinned bytes unchanged. Not implemented. */
import type { CoverageOriginal, DecisionDetail, AddCoverageEntry, CorrectCoverageEntry } from './relief-coverage-types';
import type { IntakeStage } from './relief-program-proposal';
export type CoverageOriginalR2 = CoverageOriginal & {
  /** Exact invocation target: correction's old entry, null for add/review. */
  target_entry_id: string | null;
};
/** Evidence effective date is explicit, distinct from assistance occurrence or server recording time.
 * It must fall within the referenced authoritative source interval; never infer it from a clock.
 */
type EntryFactR2 = AddCoverageEntry['fact'] & { effective_at: string };
export type AddCoverageEntryR2 = Omit<AddCoverageEntry, 'fact'> & { fact: EntryFactR2 };
export type CorrectCoverageEntryR2 = Omit<CorrectCoverageEntry, 'correction'> & {
  correction: { kind: 'replace'; fact: EntryFactR2 } | Extract<CorrectCoverageEntry['correction'], { kind: 'void' }>;
};
/** CoverageOriginal.entry_id/version identify the NEW resulting immutable entry/revision,
 * including a void tombstone; null for review. target_entry_id identifies the corrected old row.
 * Compare pending route target with target_entry_id, never a currently paged entry.
 * POST and original GET must use CoverageOriginalR2 together, before enabling B writes.
 */
export type DecisionDetailR2 = Omit<DecisionDetail, 'intake' | 'manual_decision'> & {
  intake: Omit<DecisionDetail['intake'], 'stage'> & { stage: IntakeStage };
  manual_decision: DecisionDetail['manual_decision'];
};
/** DecisionDetailR2 is the B current detail for POST and recovery GET from the outset.
 * Under-review is the only decision-write stage; capabilities false at every later stage.
 * manual_decision preserves the immutable historical decision/claim at decision time.
 * A later claim's evolving state is NOT silently substituted into that historical snapshot.
 * stock_effect:'none' describes this decision command, not the later physical state.
 * Later physical reads require their own explicit current claim/stock projection; no inferred totals.
 * Current evaluation=null after decision. Historical original versions are not current-stage guards.
 */

export type DecisionOutcomeR2 = { original: import('./relief-coverage-types').DecisionOriginal; current: DecisionDetailR2 };
