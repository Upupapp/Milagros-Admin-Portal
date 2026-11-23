/** Additive SOURCE PREPARATION ONLY. B1/V7 and prior extension bytes retained. */
import type { CoverageContext } from './relief-coverage-types';
import type { CoverageOriginalR2 } from './relief-coverage-extension';
import type { IntakeStage } from './relief-program-proposal';
export type CoverageContextR3 = CoverageContext & { intake_stage: IntakeStage };
export type CoverageOutcomeR3 = { original: CoverageOriginalR2; current: CoverageContextR3 };
/** Coverage context, scoped pages and original GET remain readable after later intake transitions
 * while CURRENT actual assignment/fine/geographical/source access still authorizes the read.
 * All coverage write capabilities are false outside under_review; every write rechecks stage.
 * POST and original GET use the same CoverageOutcomeR3 response from the outset.
 * Original proof of historical commit does not require current operation/intake versions equal it.
 * No fake stage, missing original, current-stage-only GET denial or replay to resolve a known commit.
 * If current authorization is revoked, deny recovery without proof; retain pending, no disclosure.
 * Covered scope/original remains an immutable historical reference even if a later mapping differs;
 * return the authorized current scope separately, and never use current scope to reinterpret original.
 * R2 EntryFact effective_at remains explicit evidence date, not occurrence/server time.
 */
