/**
 * Why a figure is missing or needs care, and what to do, in everyday words (25 Dec 2026: "Its recorded ledger quantity is
 * retained; issue eligibility is not confirmed"). The same sentence stands on a card and on one batch or center, so it
 * says "a batch". A code it doesn't know never becomes a guess.
 */
export const SOURCE_REASON_WORDS: Readonly<Record<string, string>> = {
  READINESS_CONFIGURATION_REQUIRED: 'A center’s setup is not finished, so its readiness can’t be approved yet.',
  EXPLICIT_MDRRMO_APPROVAL_REQUIRED: 'A center’s readiness is not approved yet.',
  READINESS_SOURCE_UNAVAILABLE: 'A center’s readiness could not be read.',
  OVERVIEW_CAPACITY_INCONSISTENT: 'A center has more people present or expected than its person limit, so it is not in these totals.',
  OVERVIEW_COUNT_OUT_OF_RANGE: 'The centers’ figures are too large to add up here.',
  OPENING_UNKNOWN: 'A batch has no starting count, so it is not in these totals.',
  EXPIRY_UNKNOWN: 'A batch has no expiry date on record. Check it before giving it out.',
  EXPIRED: 'A batch has expired. Don’t give it out. It is still counted in these totals.',
  UNIT_CHANGED: 'An item’s unit was changed after a batch was recorded. Check the batch in Inventory, under Relief & logistics.',
  REFERENCE_INACTIVE: 'An item or a warehouse here is no longer in use. Check it in Inventory, under Relief & logistics.',
  REFERENCE_SOURCE_EXPIRED: 'An item or a warehouse is past its “check again by” date. Check its details and save them again.',
  COMMUNITY_SOURCE_UNAVAILABLE_OR_EXPIRED: 'Some audience lists are out of date, so they are not counted here.',
  NO_ACCESS: 'Your access doesn’t include this.',
  SOURCE_REFERENCE_UNAVAILABLE: 'A record these figures need could not be read. Open the page itself.',
  RELIEF_THRESHOLD_UNAVAILABLE: 'An item’s low-stock level could not be read, so its batches are not in these totals.',
  COMMAND_ACTIVE_LOCAL_LIMIT: 'Too many open incidents to add up here. Open the incident queue instead.',
  OVERVIEW_STOCK_LOCAL_LIMIT: 'Too many batches to add up here. Open Inventory under Relief & logistics instead.',
  RELIEF_LOCAL_LIMIT: 'Too many batches to add up here. Open Inventory under Relief & logistics instead.',
  ALERT_LOCAL_SCAN_LIMIT: 'Too many advisories to add up here. Open Advisories instead.',
  READINESS_LOCAL_LIMIT: 'Too many centers to add up here. Open Center readiness instead.',
};
export function commandOverviewReason(code: string): string {
  return Object.hasOwn(SOURCE_REASON_WORDS, code)
    ? SOURCE_REASON_WORDS[code]!
    : 'Some of these figures could not be checked. Open the page itself to see them.';
}
