import { DestroyRef, computed, inject, signal } from '@angular/core';
import { ApiError, describeError } from '../../core/api-client';
import { dayTime, manilaDay, timeOfDay } from '../../core/dates';
import { AUTO_REFRESH, AutoRefresh } from '../live/live-refresh';

/** One list: its name (the Show filter and the notes), and the short word a row carries. */
export interface ListKind<K extends string> {
  key: K;
  label: string;
  word: string;
}
export interface ListState {
  state: 'off' | 'loading' | 'ok' | 'partial' | 'error';
  /** Why the list is incomplete or missing, in a sentence. */
  note?: string;
  /** When the list last answered: its rows are from then. */
  at?: number;
  /** It was asked again after that, and did not answer. */
  stale?: boolean;
}
/** What a list's read gives: its rows, or null when this server is older than the list. */
export type ListRead<R> = Promise<{ rows: R[]; note?: string } | null>;
/** Reads one list, when the person has it. */
export type RunList<K extends string, R> = (kind: K, read: () => ListRead<R>) => void;

/** How often an open part reads its lists again. One pass can be dozens of requests, so not as often as the figures above it. */
export const LISTS_REFRESH = { ...AUTO_REFRESH, intervalMs: 5 * 60_000, maxBackoffMs: 5 * 60_000, minGapMs: 60_000 };
/** A pass that takes longer is given up: on a line that hangs, old rows may not look new and "Still reading" may not stay. */
export const PASS_LIMIT_MS = 2 * 60_000;

/** The list never answered, or not since it was asked again; one being read now is not missed yet. */
const missed = (s: ListState | undefined) => s?.state === 'error' || (!!s?.stale && s.state !== 'loading');
const readTime = (at: number) => (manilaDay(at) === manilaDay() ? timeOfDay(at) : dayTime(at));

/**
 * The lists behind the Sakuna overview's "Waiting for me" and Upkeep parts: read when the part opens, each filling in as it
 * arrives, and read again quietly while the part stays open. They were read once, so a page opened at 5:00 still said that
 * nothing waits at 6:00, with a closure and a center's readiness sent for approval at 5:20 (desk check O2, 25 Dec 2026).
 *
 * What is on screen stays until a list's new answer is in. A list that fails the first time says so and leaves the others
 * standing; one that fails later keeps its rows and says since when they are. One the server refuses is not this person's
 * (no center to receive at, for one), so it is left out like the lists outside their access. So is one the server doesn't have
 * yet: it is asked for again at each read, and shows once the server has it.
 */
export abstract class ListReader<K extends string, R extends { kind: K }> {
  readonly rows = signal<R[]>([]);
  readonly states = signal<Record<string, ListState | undefined>>({});
  private abort: AbortController | null = null;
  /** Whose lists were read last, and which ones. */
  private loadedFor = '';
  private readAt = 0;
  private reading: Promise<boolean> | null = null;

  constructor(private readonly all: readonly ListKind<K>[]) {
    inject(DestroyRef).onDestroy(() => this.abort?.abort());
  }

  /** Which lists this person has. */
  protected abstract allowed(): Record<K, boolean>;
  /** Who is looking: somebody else starts afresh. */
  protected abstract who(): string;
  /** A pass begins: the moment its rows are compared with. */
  protected abstract begin(now: number): void;
  /** Hands each list's read to `run`, which leaves out the lists this person doesn't have. */
  protected abstract readLists(s: AbortSignal, run: RunList<K, R>, on: (kind: K) => boolean): void;

  /** The lists this person has (not "off"). */
  readonly kinds = computed(() => this.all.filter((k) => (this.states()[k.key]?.state ?? 'off') !== 'off'));
  readonly loading = computed(() => this.kinds().filter((k) => this.states()[k.key]?.state === 'loading'));
  /** Something to try again: a list that never answered, or one that didn't answer again. */
  readonly failed = computed(() => this.kinds().some((k) => missed(this.states()[k.key])));
  /** One sentence per list that could not be read in full, then the lists that could not be read again and since when. */
  readonly notes = computed(() => {
    const read = this.kinds().filter((k) => this.states()[k.key]?.state !== 'loading'),
      since = new Map<string, string[]>();
    for (const k of read) {
      const s = this.states()[k.key];
      if (!s?.stale || !s.at) continue;
      const at = readTime(s.at);
      since.set(at, [...(since.get(at) ?? []), k.label.toLowerCase()]);
    }
    return [
      ...read.map((k) => this.states()[k.key]?.note ?? '').filter(Boolean),
      ...[...since].map(([at, lists]) => 'Could not update since ' + at + ': ' + lists.join('; ') + '.'),
    ];
  });
  /**
   * The number behind a choice of the Show box (30 Dec 2026: a list that could not be read said "(0)"). One list: its count, or
   * "not read" when it never answered. All lists together: "so far" while one of them is missing.
   */
  tally(show: string, n: number): string {
    const one = this.kinds().find((k) => k.key === show),
      unread = (one ? [one] : this.kinds()).filter((k) => !this.states()[k.key]?.at);
    if (!unread.length) return ` (${n})`;
    if (one) return this.states()[one.key]?.state === 'error' ? ' (not read)' : '';
    return n ? ` (${n} so far)` : '';
  }
  /** The list chosen under Show never answered: it is neither empty nor left out by a filter. */
  unread(show: string): boolean {
    const one = this.kinds().find((k) => k.key === show);
    return !!one && !this.states()[one.key]?.at;
  }
  /** Since when some of these lists could not be read again ("10:41 AM"), for the figure that counts them; '' when they all were. */
  staleSince(kinds: readonly K[]): string {
    const at = kinds.map((k) => this.states()[k]).flatMap((s) => (s?.stale && s.at ? [s.at] : []));
    return at.length ? readTime(Math.min(...at)) : '';
  }

  /** Reads every list afresh for a new person or other lists, and with `force` (a new day); the same ones are not read twice. */
  load(force = false): void {
    const may = this.allowed(),
      who = this.who() + ':' + this.all.filter((k) => may[k.key]).map((k) => k.key);
    if (!force && this.loadedFor === who) return;
    this.loadedFor = who;
    this.rows.set([]);
    this.states.set(Object.fromEntries(this.all.map((k): [string, ListState] => [k.key, { state: may[k.key] ? 'loading' : 'off' }])));
    void this.pass();
  }
  /** Try again: the lists that failed show as being read, the others stay as they are. */
  retry(): void {
    for (const k of this.kinds()) {
      const was = this.states()[k.key];
      if (missed(was)) this.set(k.key, { ...was, state: 'loading' });
    }
    void this.pass();
  }
  /** The quiet re-read. Never a second one over a read still on its way, and nothing before the first. */
  again(): Promise<boolean> {
    return this.loadedFor ? (this.reading ?? this.pass()) : Promise.resolve(true);
  }
  /** While the part is open: read again every few minutes and on coming back to the tab, and now when the last read is old. */
  watch(): () => void {
    const auto = new AutoRefresh(() => this.again(), LISTS_REFRESH);
    auto.start();
    if (this.readAt && Date.now() - this.readAt > LISTS_REFRESH.minGapMs) void auto.run();
    return () => auto.stop();
  }

  /** One read of every list; false when one of them did not answer. */
  private pass(): Promise<boolean> {
    this.abort?.abort();
    const ctl = new AbortController(),
      s = ctl.signal,
      may = this.allowed(),
      reads: Promise<boolean>[] = [];
    const gone = new Promise<never>((_, lost) => s.addEventListener('abort', () => lost(s.reason), { once: true }));
    gone.catch(() => {});
    const limit = setTimeout(() => ctl.abort(new ApiError(0, 'NETWORK', 'No answer')), PASS_LIMIT_MS);
    this.abort = ctl;
    this.readAt = Date.now();
    this.begin(this.readAt);
    if (this.all.some((k) => may[k.key]))
      this.readLists(
        s,
        (kind, read) => {
          if (may[kind]) reads.push(this.readOne(kind, () => Promise.race([read(), gone]), s));
        },
        (kind) => may[kind],
      );
    const done: Promise<boolean> = Promise.all(reads).then((ok) => {
      clearTimeout(limit);
      if (this.reading === done) this.reading = null;
      return ok.every(Boolean);
    });
    this.reading = done;
    return done;
  }
  private async readOne(kind: K, read: () => ListRead<R>, s: AbortSignal): Promise<boolean> {
    try {
      const r = await read();
      if (s.aborted) return true;
      if (r) this.put(kind, r.rows, { state: r.note ? 'partial' : 'ok', note: r.note, at: Date.now() });
      else this.put(kind, [], { state: 'off' });
      return true;
    } catch (e) {
      // A newer pass took over, or the page was left; a pass given up by its limit goes on below.
      if (s.aborted && !(s.reason instanceof ApiError)) return true;
      if (e instanceof ApiError && e.status === 403) {
        this.put(kind, [], { state: 'off' });
        return true;
      }
      const was = this.states()[kind],
        label = this.all.find((k) => k.key === kind)?.label ?? '';
      this.set(
        kind,
        was?.at ? { ...was, state: 'partial', stale: true } : { state: 'error', note: label + ' could not be read. ' + describeError(e) },
      );
      return false;
    }
  }
  private put(kind: K, rows: R[], state: ListState) {
    this.rows.update((all) => [...all.filter((x) => x.kind !== kind), ...rows]);
    this.set(kind, state);
  }
  private set(kind: K, state: ListState) {
    this.states.update((all) => ({ ...all, [kind]: state }));
  }
}
