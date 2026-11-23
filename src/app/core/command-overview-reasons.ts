/** Display-only explanations for known source outcomes. Unknown codes never become guessed facts. */
const messages: Record<string, string> = {
  READINESS_CONFIGURATION_REQUIRED: 'Readiness configuration is missing. Review centre readiness.',
  EXPLICIT_MDRRMO_APPROVAL_REQUIRED: 'Current explicit MDRRMO approval is required for readiness.',
  OPENING_UNKNOWN: 'An opening stock balance has not been recorded; those lot quantities are excluded.',
  EXPIRY_UNKNOWN: 'Expiry information is unknown; issue eligibility is not confirmed.',
  EXPIRED: 'The lot has expired. Its recorded ledger quantity is retained; issue eligibility is not confirmed.',
  UNIT_CHANGED: 'The recorded unit or item revision has changed. Review the source inventory.',
  REFERENCE_INACTIVE: 'An item or warehouse reference is inactive. Review the source inventory.',
  COMMUNITY_SOURCE_UNAVAILABLE_OR_EXPIRED: 'Some community source records are unavailable or expired; targeting totals exclude them.',
  NO_ACCESS: 'Current source read permission and assignment are required. Command access does not grant them.',
  SOURCE_REFERENCE_UNAVAILABLE: 'A required source record is unavailable. Review the source page.',
  RELIEF_THRESHOLD_UNAVAILABLE: 'A configured stock buffer could not be interpreted; no default threshold is assumed.',
  COMMAND_ACTIVE_LOCAL_LIMIT: 'Active incident totals exceed this overview’s evaluation limit. Use the incident queue for scoped records.',
  OVERVIEW_STOCK_LOCAL_LIMIT: 'Stock lots exceed this overview’s evaluation limit. Review the scoped inventory.',
  RELIEF_LOCAL_LIMIT: 'Stock source records exceed the local evaluation limit. Review the scoped inventory.',
  ALERT_LOCAL_SCAN_LIMIT: 'Advisory source records exceed the local evaluation limit. Review advisory operations.',
  READINESS_LOCAL_LIMIT: 'Centre source records exceed the local evaluation limit. Review centre readiness.',
};
export function commandOverviewReason(code: string): string {
  return Object.hasOwn(messages, code) ? messages[code]! : 'Some source details could not be evaluated. Review the source page.';
}
