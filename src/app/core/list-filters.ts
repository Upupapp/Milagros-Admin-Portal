import { ActivatedRoute } from '@angular/router';
import { AccessService, visibleBarangays } from './access';
import { BARANGAYS } from './barangays';
import { tabByKey } from './nav';
import { rangeText, realDate } from './overview';

/**
 * OVERVIEW-SPEC §9: the list pages read the overview's filters from the web address, so a KPI tile lands on the same
 * records. Each list keeps its own controls; this only reads `status`, `from`, `to`, `barangay`, `service`, `type` and
 * `method` once on arrival.
 * - `barangay`: these lists already filter by the header's barangay selection, so a barangay inside the person's own
 *   scope becomes that selection (one outside it is ignored; the server would refuse it anyway).
 * - Dates: a list whose endpoint takes no dates says so in words instead of looking filtered.
 */
export interface OverviewQuery {
  status: string;
  service: string;
  type: string;
  method: string;
  from: string;
  to: string;
}

export function readOverviewQuery(route: ActivatedRoute, access: AccessService, tab: string): OverviewQuery {
  // A route without query parameters (or a stub of one) reads as no filters.
  const q = route.snapshot?.queryParamMap;
  const g = (k: string) => (q?.get(k) ?? '').trim();
  const b = g('barangay');
  if (b) {
    const names = visibleBarangays(access.current(), tabByKey(tab)) ?? BARANGAYS.map((x) => x.name);
    if (names.includes(b)) access.scopeFilter.set(b);
  }
  const from = realDate(g('from')) ? g('from') : '',
    to = realDate(g('to')) ? g('to') : '';
  return { status: g('status'), service: g('service'), type: g('type'), method: g('method'), from, to };
}

/** "Opened from an overview for 4 to 10 Nov 2026. This list has no date filter, so it shows every matching record." */
export function undatedNote(q: Pick<OverviewQuery, 'from' | 'to'>): string {
  return q.from && q.to && q.from <= q.to
    ? 'Opened from an overview for ' + rangeText(q.from, q.to) + '. This list has no date filter, so it shows every matching record.'
    : '';
}
