import { SOURCE_REASON_WORDS, commandOverviewReason } from '../../core/command-overview-reasons';
import { readinessReasonLabel } from '../../core/centre-readiness-copy';
import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../../core/ui';
import { CommandOverview } from '../../core/command-api';
import type { Source, SourceTimes, Centres, Stock, AdvisoryCoverage, Quantities } from '../../core/command-overview';
import { dateTime } from '../../core/dates';

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
const time = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v));
const nullableTime = (v: unknown) => v === null || time(v);
const dates = (v: SourceTimes) =>
  !!v && nullableTime(v.oldest_source_updated_at) && nullableTime(v.newest_source_updated_at) && nullableTime(v.earliest_source_expires_at);
const quantities = (v: Quantities) =>
  ['on_hand', 'reserved', 'quarantined', 'ledger_unheld'].every(
    (k) =>
      v[k as keyof Quantities] === null ||
      (typeof v[k as keyof Quantities] === 'string' && /^\d+(?:\.\d+)?$/.test(v[k as keyof Quantities]!)),
  );
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
function source<T>(s: Source<T> | null, validate: (d: T) => boolean): Source<T> | null {
  if (
    !s ||
    !['available', 'partial', 'denied', 'unavailable'].includes(s.status) ||
    !time(s.checked_at) ||
    typeof s.complete !== 'boolean' ||
    typeof s.can_drilldown !== 'boolean' ||
    !strings(s.reasons)
  )
    return null;
  if (s.status === 'denied') return s.data === null && s.scope === null && !s.complete && !s.can_drilldown ? s : null;
  if (
    s.scope !== null &&
    (!record(s.scope) || typeof s.scope.kind !== 'string' || !s.scope.kind || s.scope.event_association !== 'not_available')
  )
    return null;
  if ((s.status === 'available' && (!s.complete || s.data === null)) || (s.status === 'partial' && s.complete)) return null;
  if (s.status === 'unavailable' && s.data !== null) return null;
  try {
    return s.data === null || (record(s.data) && validate(s.data)) ? s : null;
  } catch {
    return null;
  }
}
const centreData = (d: Centres) =>
  !!d &&
  [
    'assigned_centres',
    'evaluated_centres',
    'current_approved_centres',
    'reported_open_centres',
    'comparable_centres',
    'unknown_centres',
  ].every((k) => count(d[k as keyof Centres])) &&
  ['recorded_present_people', 'recorded_reserved_people', 'approved_capacity_people', 'capacity_residual_people'].every(
    (k) => d[k as keyof Centres] === null || count(d[k as keyof Centres]),
  ) &&
  Array.isArray(d.excluded) &&
  d.excluded.every((e) => record(e) && !!e.centre_id && typeof e.label === 'string' && strings(e.reasons)) &&
  dates(d.source_times);
const stockData = (d: Stock) =>
  !!d &&
  count(d.scoped_warehouses) &&
  count(d.evaluated_warehouses) &&
  count(d.evaluated_lots) &&
  dates(d.source_times) &&
  Array.isArray(d.groups) &&
  d.groups.every(
    (g) =>
      record(g) &&
      !!g.warehouse_id &&
      typeof g.warehouse_label === 'string' &&
      !!g.item_id &&
      typeof g.item_label === 'string' &&
      typeof g.unit_code === 'string' &&
      count(g.precision) &&
      count(g.lot_count) &&
      count(g.known_opening_lots) &&
      count(g.unknown_opening_lots) &&
      quantities(g) &&
      Array.isArray(g.lots) &&
      g.lots.every(
        (l) =>
          record(l) &&
          !!l.lot_id &&
          typeof l.lot_code === 'string' &&
          typeof l.opening_known === 'boolean' &&
          typeof l.expired === 'boolean' &&
          typeof l.unit_matches_current_item === 'boolean' &&
          typeof l.references_active === 'boolean' &&
          ['known', 'unknown', 'not_applicable'].includes(l.expiry_kind) &&
          nullableTime(l.expires_on) &&
          (l.low_buffer === null || (typeof l.low_buffer === 'string' && /^\d+(?:\.\d+)?$/.test(l.low_buffer))) &&
          (l.low_stock === null || typeof l.low_stock === 'boolean') &&
          strings(l.reasons) &&
          quantities(l),
      ),
  );
/** The server's scope keys in plain words (demo copy sweep); an unknown key falls back to its words. */
const SCOPE_WORDS: Record<string, string> = {
  // 25 Dec 2026: an older server counts the centers assigned to the person, a newer one every center they manage or
  // oversee; these words are true on both.
  assigned_visible_readiness_centres: 'Centers you can see',
  scoped_warehouse_inventory: 'Warehouses in your area',
  visible_canonical_communities: 'Communities you can see',
};
/**
 * Why a center is left out (25 Dec 2026: one over its limit, or whose approval lapsed, read "could not be checked", once
 * per code). What this page has no words for is said as Center readiness says it; the disaster report does the same. Of a
 * center that changed, this page can't tell whether it was sent for approval again already, so it asks for no step.
 */
const centreReason = (code: string) =>
  code === 'APPROVED_MATERIAL_CHANGED'
    ? 'A center changed after it was approved, so it has to be approved again.'
    : Object.hasOwn(SOURCE_REASON_WORDS, code)
      ? commandOverviewReason(code)
      : readinessReasonLabel(code);
const advisoryData = (d: AdvisoryCoverage) =>
  !!d &&
  [
    'visible_canonical_communities',
    'current_canonical_communities',
    'current_published_advisories',
    'current_municipality_public_advisories',
    'targeted_current_communities',
    'untargeted_current_communities',
    'unknown_source_communities',
  ].every((k) => count(d[k as keyof AdvisoryCoverage])) &&
  dates(d.source_times);

@Component({
  selector: 'app-command-overview',
  imports: [RouterLink, Icon],
  templateUrl: './command-overview.html',
  styleUrls: ['../vulnerability.css', '../command.css', './command-overview.css'],
})
export class CommandOverviewPanel {
  readonly overview = input.required<CommandOverview>();
  /** Phase counts when the person last looked (P1-PRE-05); each phase that rose shows by how much. This counts cases now in the phase, which also moves when cases change phase, so it is labelled per phase and differs from the page badge (new incidents: the rise in all phases together). Null shows none. */
  readonly seen = input<Record<string, number> | null>(null);
  rise(phase: string) {
    const s = this.seen();
    if (!s) return 0;
    return Math.max(0, (this.overview().phases[phase] ?? 0) - (s[phase] ?? 0));
  }
  /** Some phase shows a +, so the line that explains it is there too. */
  readonly rose = computed(() => this.phases.some(([phase]) => this.rise(phase) > 0));
  readonly supported = computed(() => this.overview().contract === 'command-operational-overview-v1' && time(this.overview().checked_at));
  readonly centres = computed(() => (this.supported() ? source(this.overview().centres, centreData) : null));
  readonly stock = computed(() => (this.supported() ? source(this.overview().stock, stockData) : null));
  readonly advisories = computed(() => (this.supported() ? source(this.overview().advisory_coverage, advisoryData) : null));
  readonly countsCurrent = computed(
    () =>
      this.supported() &&
      this.overview().command_counts_complete === true &&
      count(this.overview().active_incidents) &&
      count(this.overview().affected_barangays),
  );
  readonly phases = [
    ['received', 'Received'],
    ['validated', 'Validated'],
    ['dispatched', 'Dispatched'],
    ['responding', 'Responding'],
    ['closure_review', 'Closure review'],
    ['closed', 'Closed'],
    // Owner (16 Dec 2026): no "Closed (older app)" tile; Milagros has no older-app reports.
  ];
  readonly kinds = ['team', 'vehicle', 'equipment'];
  kindLabel(kind: string) {
    return ({ team: 'Teams', vehicle: 'Vehicles', equipment: 'Equipment' } as Record<string, string>)[kind] ?? kind;
  }
  /** UI review FE-06: times as the rest of the portal writes them, without the time zone. */
  readonly time = dateTime;
  readonly reasonText = commandOverviewReason;
  readonly centreReason = centreReason;
  /** A left-out center's reasons in Details, each sentence once. */
  reasonList(reasons: string[]) {
    return [...new Set(reasons.map(centreReason))].join(' ');
  }
  readonly labels = { available: 'Up to date', partial: 'Partly available', denied: 'Access required', unavailable: 'Unavailable' };
  value(v: number | string | null | undefined) {
    return v === null || v === undefined ? 'Not reported yet' : String(v);
  }
  /** UI review FE-06: a figure, or "—" when nobody has reported it (with "Not reported yet" under it). */
  fig(v: number | string | null | undefined) {
    return v === null || v === undefined ? '—' : String(v);
  }
  known(v: number | string | null | undefined) {
    return v !== null && v !== undefined;
  }
  state(s: Source<unknown> | null) {
    return s ? this.labels[s.status] : 'Unavailable';
  }
  scope(s: Source<unknown> | null) {
    const k = s?.scope?.kind;
    return k ? (SCOPE_WORDS[k] ?? k.replaceAll('_', ' ').replace(/\bcanonical /, '')) : 'Area not known';
  }
  /** A card's yellow notes, each sentence once. */
  reasons(s: Source<unknown> | null, words: (code: string) => string = commandOverviewReason) {
    if (!s) return ['These figures can’t be read now. Refresh the page to try again.'];
    if (s.status === 'denied') return [commandOverviewReason('NO_ACCESS')];
    return [...new Set(s.reasons.map((code) => words(code)))];
  }
  /** What the server could not add up. It says one thing here today, in technical words: the resources' totals. */
  readonly notCounted = computed(() => [
    ...new Set(
      this.overview().dependencies.map((d) =>
        d.startsWith('Resource aggregate unavailable')
          ? 'Teams, vehicles and equipment can’t be added up: no office is assigned to you in Command & response, or there are too many. Open Resources to see them. If it is empty, ask an administrator to assign an office to you.'
          : commandOverviewReason(d),
      ),
    ),
  ]);
}
