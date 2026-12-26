import type { AlertPage, AlertsApi } from './alerts-api';

/**
 * Decided 26 Dec 2026: staff limited to some barangays also read the advisories for the whole municipality once these are out.
 * They come from the list that a resident without an account reads, so nothing more is opened to them: no draft, no approval,
 * no list of who got it. Their own list (`/staff/alert-advisories`) leaves these out.
 */
export interface TownAdvisory {
  id: string;
  state: 'current' | 'scheduled' | 'expired' | 'withdrawn' | 'superseded' | 'unverified';
  title: string | null;
  authority: string | null;
  body: string | null;
  protective_action: string | null;
  assistance: string | null;
  source_url: string | null;
  issued_at: string | null;
  expires_at: string | null;
  level: 'info' | 'warning' | 'danger' | null;
}
/** The server's limit for one page of this list. */
const PAGE = 50;
const WEIGHT = { danger: 0, warning: 1, info: 2 };

/** The ones in effect now, the most serious first, then the newest. */
export async function townAdvisories(api: Pick<AlertsApi, 'town'>, signal?: AbortSignal): Promise<TownAdvisory[]> {
  const found = new Map<string, TownAdvisory>(),
    asked = new Set<string>();
  let cursor: string | undefined;
  do {
    const page: AlertPage<TownAdvisory> = await api.town({ limit: PAGE, cursor }, signal);
    for (const a of page.items) if (a.state === 'current' && a.title) found.set(a.id, a);
    cursor = page.next_cursor && !asked.has(page.next_cursor) ? page.next_cursor : undefined;
    if (cursor) asked.add(cursor);
  } while (cursor);
  return [...found.values()].sort(
    (a, b) => WEIGHT[a.level ?? 'info'] - WEIGHT[b.level ?? 'info'] || (b.issued_at ?? '').localeCompare(a.issued_at ?? ''),
  );
}
