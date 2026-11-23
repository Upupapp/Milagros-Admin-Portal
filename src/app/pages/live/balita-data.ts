import { BARANGAYS } from '../../core/barangays';
import type { ContentItem } from '../../core/content-api';
import { clockTime, manilaToday } from '../../core/overview';
import { roleByKey } from '../../core/roles';

/**
 * Balita redesign (BALITA-SPEC §2, BL-10/BL-11; API-BALITA.md v0.2): the shared words, types and small helpers of the
 * posts page, the comments view and the compose page. Every figure comes from the server: the summary
 * (`GET /staff/balita/summary`), the filtered and paged lists, and the audience count. Nothing is counted or estimated
 * here.
 */
export const KINDS = ['Abiso', 'Programa', 'Barangay'] as const;

/** The source the app and the server give an LGU post with none named (Milagros-Mobile `mock_catalog.dart`). */
export const LGU_SOURCE = 'Milagros, Masbate LGU';
/**
 * The source a new post starts with (QA-03 M4): the writer's office when it is one the LGU lists (roles.ts), else the
 * LGU itself. Never a person's name: the app shows it to residents as "Source".
 */
export function officeSource(roleKey: string | undefined): string {
  const r = roleKey ? roleByKey(roleKey) : undefined;
  return r && r.listed && r.scope === 'lgu' ? r.office : LGU_SOURCE;
}
/** What the app shows as the post's "Source": the Official, else the Author (`balita_post_detail_screen.dart`). */
export const sourceLine = (official: string, author: string) => official.trim() || author.trim() || LGU_SOURCE;
export const BARANGAY_NAMES = BARANGAYS.map((b) => b.name);
/** The barangay filter value for posts addressed to the whole LGU. */
export const WHOLE_LGU = 'whole_lgu';
/** The category filter value for posts without a category. */
export const NO_CATEGORY = 'none';

export interface BalitaFilters {
  barangay: string;
  kind: string;
  category: string;
  status: string;
  q: string;
}
export const NO_FILTERS: BalitaFilters = { barangay: '', kind: '', category: '', status: 'All', q: '' };

export interface Category {
  key: string;
  name: string;
  status: string;
  sort: number;
}

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
export const postBarangay = (p: ContentItem) => str(p['barangay']);
export const postCategory = (p: ContentItem) => str(p['category']);

export function anyFilter(f: BalitaFilters): boolean {
  return !!(f.barangay || f.kind || f.category);
}
/** The page filters as the server's query (`barangay` / `whole_lgu`, `kind`, `category` / `none`); empty ones left out. */
export function scopeQuery(f: Pick<BalitaFilters, 'barangay' | 'kind' | 'category'>): Record<string, string> {
  const q: Record<string, string> = {};
  if (f.barangay) q['barangay'] = f.barangay;
  if (f.kind) q['kind'] = f.kind;
  if (f.category) q['category'] = f.category;
  return q;
}

/** "6 Nov" this year, "6 Nov 2025" otherwise (Manila). */
export function shortDate(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila', year: 'numeric' });
  return d
    .toLocaleDateString('en-GB', {
      timeZone: 'Asia/Manila',
      day: 'numeric',
      month: 'short',
      ...(y(d) === y(now) ? {} : { year: 'numeric' }),
    })
    .replace(/\.$/, '');
}
/** "2 hours ago", "yesterday", or "6 Nov". */
export function edited(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const mins = Math.max(0, Math.round((now.getTime() - t) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return mins === 1 ? '1 minute ago' : mins + ' minutes ago';
  const today = manilaToday(now),
    day = manilaToday(new Date(t));
  if (day === today) {
    const h = Math.round(mins / 60);
    return h === 1 ? '1 hour ago' : h + ' hours ago';
  }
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

/** Category dots: the count divided by the largest, times 3, rounded up (spec §2.6). */
export function dots(n: number, max: number): number {
  return max > 0 && n > 0 ? Math.min(3, Math.ceil((n / max) * 3)) : 0;
}

// ------------------------------------------------------------ the server's replies (API-BALITA.md v0.2)
/** The dashboards envelope: denied is never 0 (`data` is null). */
export interface SourceOf<T> {
  status: 'available' | 'partial' | 'denied' | 'unavailable';
  reasons?: string[];
  complete?: boolean;
  checked_at?: string;
  data: T | null;
}
export interface Daily {
  date: string;
  value: number;
}
export interface BalitaSummary {
  test_data?: boolean;
  published: SourceOf<{ now: number; then_30d: number; daily: Daily[] }>;
  drafts: SourceOf<{ now: number; then_30d: number; scheduled: number; daily: Daily[] }>;
  comments: SourceOf<{ last_24h: number; previous_24h: number; daily: Daily[] }>;
  upcoming_events: SourceOf<{ now: number; then_30d: number; daily: Daily[] }>;
  by_category: SourceOf<{ key: string | null; name: string; hidden: boolean; count: number }[]>;
}
/** `GET /staff/posts/audience` (Write). */
export interface Audience {
  barangay: string | null;
  scope: string;
  registered: number;
  notify_on: number;
}

/** The change line of a figure card (spec §2.3): the arrow and number are drawn; the words are for screen readers. */
export interface Change {
  arrow: '↑' | '↓' | '=';
  n: number;
  tone: 'good' | 'bad' | 'none';
  words: string;
}
export function change(now: number, then: number, upIsGood: boolean, base: '30 days ago' | 'the 24 hours before'): Change {
  const d = now - then;
  if (d === 0) return { arrow: '=', n: 0, tone: 'none', words: 'Same as ' + base };
  return {
    arrow: d > 0 ? '↑' : '↓',
    n: Math.abs(d),
    tone: d > 0 === upIsGood ? 'good' : 'bad',
    words: (d > 0 ? 'Up ' : 'Down ') + Math.abs(d).toLocaleString('en-PH') + ' on ' + base,
  };
}

/** "12 Nov, 8:00 AM" (Manila), as the schedule, the chip and the list meta write it. */
export function whenText(iso: string | null | undefined, now = new Date()): string {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '';
  return shortDate(iso, now) + ', ' + clockTime(iso);
}
/** A Manila date and time from the schedule fields, as an instant with the +08:00 offset. */
export function manilaAt(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const iso = date + 'T' + time + ':00+08:00';
  return Number.isFinite(Date.parse(iso)) ? iso : null;
}
/** The Manila date and time fields of an instant. */
export function manilaFields(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: false });
  return { date: manilaToday(d), time: time.startsWith('24') ? '00' + time.slice(2) : time };
}
export const TOO_SOON = 'Pick a time at least 10 minutes from now.';
export const TOO_FAR = 'Pick a date within 90 days.';
export const NO_WHEN = 'Pick a date and a time.';
/** The schedule checks of spec §4.5; the server applies the same (SCHEDULE_TOO_SOON, SCHEDULE_TOO_FAR). */
export function scheduleProblem(at: string | null, now = new Date()): string {
  if (!at) return NO_WHEN;
  const t = Date.parse(at);
  if (t < now.getTime() + 10 * 60000) return TOO_SOON;
  if (t > now.getTime() + 90 * 86400000) return TOO_FAR;
  return '';
}
