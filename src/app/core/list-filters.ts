import { DestroyRef, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { AccessService, visibleBarangays } from './access';
import { BARANGAYS } from './barangays';
import { realDate } from './dates';
import { tabByKey } from './nav';
import { rangeText } from './overview';

/**
 * OVERVIEW-SPEC §9: the list pages read the overview's filters from the web address, so a KPI tile lands on the same
 * records. Each list keeps its own controls; this only reads `status`, `from`, `to`, `barangay`, `service`, `type` and
 * `method` once on arrival.
 * - `barangay`: these lists already filter by the header's barangay selection, so a barangay inside the person's own
 *   scope becomes that selection (one outside it is ignored; the server would refuse it anyway). Edge matrix M12
 *   (24 Dec 2026): for this page only. The person's own saved choice is kept, and comes back when the page closes.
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

/** Not a status: the applications waiting for release, Approved and Ready for pickup together (T29). */
export const FOR_RELEASE = 'for-release';

/** Two payment states a Payments overview card counts together, so its list shows both. */
export const PAYMENT_PAIRS: Readonly<Record<string, readonly [string, string]>> = {
  'paid-or-refunded': ['paid', 'refunded'],
  'failed-or-expired': ['failed', 'expired'],
};

export function readOverviewQuery(route: ActivatedRoute, access: AccessService, tab: string): OverviewQuery {
  // A route without query parameters (or a stub of one) reads as no filters.
  const q = route.snapshot?.queryParamMap;
  const g = (k: string) => (q?.get(k) ?? '').trim();
  const b = g('barangay');
  if (b) {
    const names = visibleBarangays(access.current(), tabByKey(tab)) ?? BARANGAYS.map((x) => x.name);
    if (names.includes(b)) {
      const restore = access.scopeFromLink(b);
      linkPageDestroy()?.onDestroy(restore);
    }
  }
  const from = realDate(g('from')) ? g('from') : '',
    to = realDate(g('to')) ? g('to') : '';
  return { status: g('status'), service: g('service'), type: g('type'), method: g('method'), from, to };
}

/** The page being built, when called while it is built (every list calls this as a field); null in a plain test. */
function linkPageDestroy(): DestroyRef | null {
  try {
    return inject(DestroyRef);
  } catch {
    return null;
  }
}

/** "Opened from an overview for 4 to 10 Nov 2026. This list has no date filter, so it shows every matching record." */
export function undatedNote(q: Pick<OverviewQuery, 'from' | 'to'>): string {
  return q.from && q.to && q.from <= q.to
    ? 'Opened from an overview for ' + rangeText(q.from, q.to) + '. This list has no date filter, so it shows every matching record.'
    : '';
}
