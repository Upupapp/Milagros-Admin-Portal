// Prospective coded-UI contract only. Not an implemented backend response.
// SUPERSEDED naming: WEB src/app/core/command-overview.ts and command-api.ts
// in milagros-admin-s03-overview-01 are the canonical prospective wire.
// Use contract S03-COMMAND-OVERVIEW-1 and envelope source_window rather than
// this draft's SourceTimes/data source_times. See audit R1 alignment addendum.
// R1 source audit defines permissions and denominator semantics.
export type Source<T> = {
  status: 'available' | 'partial' | 'denied' | 'unavailable';
  checked_at: string;
  scope: { kind: string; event_association: 'not_available' } | null;
  complete: boolean;
  reasons: string[];
  can_drilldown: boolean;
  data: T | null;
};
// All fields required; unknown is null, never a generated default timestamp.
// Range covers evaluated contributing sources, not a universal expiry policy.
export type SourceTimes = {
  oldest_source_updated_at: string | null;
  newest_source_updated_at: string | null;
  earliest_source_expires_at: string | null;
};
export type Centres = {
  assigned_centres: number;
  evaluated_centres: number;
  current_approved_centres: number;
  reported_open_centres: number;
  comparable_centres: number;
  unknown_centres: number;
  // Comparable subset only. Null when no comparable centre exists.
  recorded_present_people: number | null;
  recorded_reserved_people: number | null;
  approved_capacity_people: number | null;
  capacity_residual_people: number | null;
  excluded: { centre_id: string; label: string; reasons: string[] }[];
  source_times: SourceTimes;
};
export type Quantities = {
  on_hand: string | null;
  reserved: string | null;
  quarantined: string | null;
  ledger_unheld: string | null;
};
export type StockLot = Quantities & {
  lot_id: string;
  lot_code: string;
  opening_known: boolean;
  expiry_kind: 'known' | 'unknown' | 'not_applicable';
  expires_on: string | null;
  expired: boolean;
  unit_matches_current_item: boolean;
  references_active: boolean;
  // Current item threshold, applicable only to matching unit/precision.
  low_buffer: string | null;
  low_stock: boolean | null;
  reasons: string[];
};
export type StockGroup = Quantities & {
  warehouse_id: string;
  warehouse_label: string;
  item_id: string;
  item_label: string;
  unit_code: string;
  precision: number;
  lot_count: number;
  known_opening_lots: number;
  unknown_opening_lots: number;
  // Quantities sum known-opening lots ONLY. Null if none known.
  lots: StockLot[];
};
export type Stock = {
  scoped_warehouses: number;
  evaluated_warehouses: number;
  evaluated_lots: number;
  groups: StockGroup[];
  source_times: SourceTimes;
};
export type AdvisoryCoverage = {
  visible_canonical_communities: number;
  current_canonical_communities: number;
  current_published_advisories: number;
  current_municipality_public_advisories: number;
  targeted_current_communities: number;
  untargeted_current_communities: number;
  unknown_source_communities: number;
  // Targeted/untargeted only community-targeted current publications;
  // municipality-public never automatically covers all communities.
  source_times: SourceTimes;
};
export type OperationalDelta = {
  contract: 'command-operational-overview-v1';
  checked_at: string;
  // Current command case scope, not assigned barangay count or legacy inbox.
  // Null if complete scoped aggregation cannot be established.
  active_incidents: number | null;
  affected_barangays: number | null;
  command_counts_complete: boolean;
  command_counts_reasons: string[];
  centres: Source<Centres>;
  stock: Source<Stock>;
  advisory_coverage: Source<AdvisoryCoverage>;
};
// Existing phases/scope/resources/dependencies remain in response unchanged.
// Denied => data=null, scope=null, complete=false, can_drilldown=false.
// No universal TTL. Effective/current provenance is evaluated server-side.

export type OverviewSource<T> = Source<T>;
export type OverviewCentres = Centres;
export type OverviewStock = Stock;
export type OverviewAdvisories = AdvisoryCoverage;
