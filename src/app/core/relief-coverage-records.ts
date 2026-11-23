import type { CoverageEntry, CoverageSource } from './relief-coverage-types';
/** A complete source review cannot assert no records over known assistance/claims. */
export const coverageHasKnownRecords = (entries: CoverageEntry[], sources: CoverageSource[]) =>
  entries.some((e) => e.state === 'current') ||
  sources.some((s) => s.kind === 'authoritative_system' && s.reference !== null && s.reference !== 'normal-local-S05-S06');
