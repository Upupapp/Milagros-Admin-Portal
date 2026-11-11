import { BARANGAYS } from '../../core/barangays';
import type { ContentItem } from '../../core/content-api';
import { manilaToday } from '../../core/overview';
import type { StaffComment } from './post-comments';

/**
 * Balita redesign (BALITA-SPEC §2, BL-10/BL-11): the shared words and small helpers of the posts page and the comments
 * view. Until the B0 contract (API-BALITA.md) lands, every figure is computed from today's full lists
 * (`GET /staff/posts`, `/staff/comments`, `/staff/events` without paging), so the counts are exact; only the change
 * over 30 days and the sparklines, which need history, say "not available yet".
 */
export const KINDS = ['Abiso', 'Programa', 'Barangay'] as const;
/**
 * What the server supports today (backend-BL ef72598). Each flag is turned on when API-BALITA.md says so (B0, BL-23,
 * BL-25); until then the control is shown switched off with one line saying why, and nothing pretends to work.
 */
export const SERVER = { summary: false, allowComments: false, schedule: false, audience: false } as const;
export const BARANGAY_NAMES = BARANGAYS.map((b) => b.name);
/** The barangay filter value for posts addressed to the whole LGU. */
export const WHOLE_LGU = 'whole_lgu';
/** The category filter value for posts without a category. */
export const NO_CATEGORY = 'none';

export interface BalitaFilters { barangay: string; kind: string; category: string; status: string; q: string }
export const NO_FILTERS: BalitaFilters = { barangay: '', kind: '', category: '', status: 'All', q: '' };

export interface Category { key: string; name: string; status: string; sort: number }

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
export const postBarangay = (p: ContentItem) => str(p['barangay']);
export const postCategory = (p: ContentItem) => str(p['category']);

/** Barangay, kind and category; the status tab and the search are applied separately (counts follow these three). */
export function matchesScope(p: ContentItem, f: Pick<BalitaFilters, 'barangay' | 'kind' | 'category'>): boolean {
  if (f.barangay === WHOLE_LGU ? !!postBarangay(p) : f.barangay && postBarangay(p) !== f.barangay) return false;
  if (f.kind && str(p['kind']) !== f.kind) return false;
  if (f.category === NO_CATEGORY ? !!postCategory(p) : f.category && postCategory(p) !== f.category) return false;
  return true;
}
export function matchesSearch(p: ContentItem, q: string): boolean {
  const t = q.trim().toLowerCase();
  return !t || (str(p['title']) + '\n' + str(p['body'])).toLowerCase().includes(t);
}
export function anyFilter(f: BalitaFilters): boolean {
  return !!(f.barangay || f.kind || f.category);
}

/** Events follow Barangay and Category only (spec §2.2). */
export function eventMatches(e: ContentItem, f: Pick<BalitaFilters, 'barangay' | 'category'>): boolean {
  const b = str(e['barangay']);
  if (f.barangay === WHOLE_LGU ? !!b : f.barangay && b !== f.barangay) return false;
  const c = str(e['category']);
  if (f.category === NO_CATEGORY ? !!c : f.category && c !== f.category) return false;
  return true;
}
/** A published event dated today or later (Manila). */
export function upcoming(e: ContentItem, today = manilaToday()): boolean {
  const end = str(e['ends_on']) || str(e['starts_on']);
  return e.status === 'Published' && !!end && end >= today;
}

/** "6 Nov" this year, "6 Nov 2025" otherwise (Manila). */
export function shortDate(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila', year: 'numeric' });
  return d.toLocaleDateString('en-GB', { timeZone: 'Asia/Manila', day: 'numeric', month: 'short', ...(y(d) === y(now) ? {} : { year: 'numeric' }) }).replace(/\.$/, '');
}
/** "2 hours ago", "yesterday", or "6 Nov". */
export function edited(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const mins = Math.max(0, Math.round((now.getTime() - t) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return mins === 1 ? '1 minute ago' : mins + ' minutes ago';
  const today = manilaToday(now), day = manilaToday(new Date(t));
  if (day === today) { const h = Math.round(mins / 60); return h === 1 ? '1 hour ago' : h + ' hours ago'; }
  const yest = manilaToday(new Date(now.getTime() - 86400000));
  return day === yest ? 'yesterday' : shortDate(iso, now);
}
/** The comment age at the right: "2h", "5h", "1d" (and the words for screen readers). */
export function age(iso: string, now = new Date()): { short: string; words: string } {
  const mins = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60000));
  if (mins < 60) return { short: Math.max(1, mins) + 'm', words: mins <= 1 ? '1 minute ago' : mins + ' minutes ago' };
  const h = Math.round(mins / 60);
  if (h < 24) return { short: h + 'h', words: h === 1 ? '1 hour ago' : h + ' hours ago' };
  const d = Math.round(h / 24);
  return { short: d + 'd', words: d === 1 ? '1 day ago' : d + ' days ago' };
}

/** "{n} comments" on a live post's meta line. */
export function commentWords(n: number): string {
  return n === 0 ? 'No comments' : n === 1 ? '1 comment' : n.toLocaleString('en-PH') + ' comments';
}
/** Visible comments per post. */
export function commentCounts(comments: StaffComment[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const c of comments) if (c.status === 'Visible') m.set(c.post_id, (m.get(c.post_id) ?? 0) + 1);
  return m;
}
/** Visible comments in the last 24 hours (spec §2.3 "New comments"). */
export function last24h(comments: StaffComment[], now = new Date()): number {
  const from = now.getTime() - 86400000;
  return comments.filter((c) => c.status === 'Visible' && Date.parse(c.created_at) >= from).length;
}

/** Category dots: the count divided by the largest, times 3, rounded up (spec §2.6). */
export function dots(n: number, max: number): number {
  return max > 0 && n > 0 ? Math.min(3, Math.ceil((n / max) * 3)) : 0;
}
