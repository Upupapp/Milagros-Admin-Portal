import { DestroyRef, Signal, WritableSignal, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import { AccessService } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { Clock } from '../../core/clock';
import { ServerClock } from '../../core/server-clock';
import { BarangayIds } from '../../core/incident-register-api';
import {
  BAD_SHAPE,
  BlockState,
  OverviewFilters,
  Shape,
  blockProblems,
  OverviewSection,
  PRESETS,
  RangePreset,
  SECTION_KEY,
  Source,
  barangayChoices,
  barangayLinkProblem,
  compareWords,
  daysIn,
  deniedSource,
  filtersFromQuery,
  MAX_RANGE_DAYS_OF,
  presetOf,
  presetRange,
  queryOf,
  rangeProblem,
  rangeText,
  stateOf,
} from '../../core/overview';
import { AutoRefresh } from '../live/live-refresh';

/** Midday of a day in Milagros: the ranges count their days from it. */
const noon = (day: string) => new Date(day + 'T12:00:00+08:00');

/** The query an analytics endpoint takes: the page's filters, as the server names them. */
export type ApiQuery = Record<string, string>;

/** One endpoint read by an overview: its last good reply, or the error of a read with nothing to show. */
export interface Reader<T> {
  readonly data: Signal<T | null>;
  /** The failed first read (or failed "Try again"); null while a reply is shown. */
  readonly error: Signal<unknown>;
  readonly busy: Signal<boolean>;
  /** Re-reads this endpoint only (the block's "Try again"). */
  retry(): void;
}
interface ReaderImpl<T> extends Reader<T> {
  data: WritableSignal<T | null>;
  error: WritableSignal<unknown>;
  busy: WritableSignal<boolean>;
  read: (q: ApiQuery, signal: AbortSignal) => Promise<T>;
}

/**
 * One overview page's filters and reads (OVERVIEW-SPEC §1.2, §1.3). Created in the page's constructor.
 * - The filters live in the web address (`from`, `to`, `barangay`, and the section's own key), so Back, reload and
 *   links keep them. The barangay starts from the header scope; changing the header resets it, never the reverse.
 * - A filter change re-reads every block (each shows "Loading…" again: old figures under new filters would mislead).
 * - Quiet re-reads every AUTO_REFRESH interval keep the last good figures; a failed one sets `failing` for the page line.
 */
export class OverviewController {
  private readonly access = inject(AccessService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly ids = inject(BarangayIds);
  private readonly clock = inject(Clock);
  private readonly serverClock = inject(ServerClock);
  private readonly readers: ReaderImpl<unknown>[] = [];
  private abort: AbortController | null = null;
  private epoch = 0;
  private lastKey = '';
  private readonly refresher = new AutoRefresh(() => this.reload(true));
  private readonly query = toSignal(
    this.route.queryParamMap.pipe(
      map((m) => Object.fromEntries(m.keys.map((k) => [k, m.get(k) ?? undefined])) as Record<string, string | undefined>),
    ),
    { initialValue: {} as Record<string, string | undefined> },
  );

  /** Today by the server's clock: on a computer whose date is wrong, "Last 7 days" ended on another day (26 Dec 2026). */
  readonly today = computed(() => this.serverClock.today(this.clock.now()));
  /** The barangays this person may pick, from their own scope. */
  readonly choices = computed(() => barangayChoices(this.access.current(), this.section));
  readonly filters: Signal<OverviewFilters> = computed(() => {
    return filtersFromQuery(this.query(), {
      // Read again on a new day: "Last 7 days" ends today.
      now: noon(this.today()),
      section: this.section,
      barangays: this.choices().names,
      header: this.access.scopeFilter(),
      sectionValues: this.opts.sectionValues?.(),
      sectionDefault: this.opts.remember?.(),
    });
  });
  readonly words = computed(() => compareWords(this.filters().preset, daysIn(this.filters().from, this.filters().to)));
  readonly rangeLine = computed(() => rangeText(this.filters().from, this.filters().to) + ' (Manila)');
  readonly presetLabel = computed(() => PRESETS.find((p) => p.key === this.filters().preset)!.label);
  /** QA2-20 and edge matrix M10: dates or a barangay in the address that can't be used are said, not silently replaced. */
  readonly addressProblem = computed(() =>
    [this.dateProblem(), barangayLinkProblem(this.query()['barangay'], this.choices())].filter(Boolean).join(' '),
  );
  private readonly dateProblem = computed(() => {
    const q = this.query(),
      from = q['from'] ?? '',
      to = q['to'] ?? '';
    if (!from && !to) return '';
    const p = from && to ? rangeProblem(from, to, MAX_RANGE_DAYS_OF[this.section]) : 'Choose a start and an end date.';
    return p ? "The dates in this link can't be used, so the page shows " + this.presetLabel() + '. ' + p : '';
  });
  /** A quiet re-read failed: the page says so and keeps the figures it had. */
  readonly failing = signal(false);
  /** When the last read of the page finished, for the polite status after a filter change. */
  readonly announce = signal('');
  readonly loading = signal(false);

  constructor(
    readonly section: OverviewSection,
    private readonly opts: {
      apiSectionKey?: string;
      sectionValues?: () => string[];
      /** The section filter kept for the visit (the Residents sector): used when the address names none, set on every change. */
      remember?: WritableSignal<string>;
    } = {},
  ) {
    // D-5 (DB-44): a link that arrives with barangay= opens on that barangay and sets the header selection to it.
    // Changing the page's own Barangay select afterwards never changes the header.
    // QA3-P03: the page marks its own navigations in the history entry, so a reload or Back to them never counts as arriving.
    // The state of the navigation that built the page: a new one (extras), Back (the restored entry) or a reload (the entry's own).
    const nav =
      (this.router as unknown as { currentNavigation?: () => { extras?: { state?: { ovOwn?: boolean } } } | null }).currentNavigation?.() ??
      this.router.getCurrentNavigation?.();
    const own = !!nav?.extras?.state?.ovOwn || (typeof history !== 'undefined' && !!(history.state as { ovOwn?: boolean } | null)?.ovOwn);
    const arrived = own ? '' : (this.route.snapshot?.queryParamMap?.get('barangay') ?? '');
    // Edge matrix M12 (24 Dec 2026): for this visit only; the person's own saved choice comes back when the page closes.
    const restoreScope = arrived && this.choices().names.includes(arrived) ? this.access.scopeFromLink(arrived) : null;
    // The header scope resets the page's barangay (not on the first read: the address may already carry one).
    let first = true;
    effect(() => {
      const h = this.access.scopeFilter();
      if (first) {
        first = false;
        return;
      }
      untracked(() => this.set({ barangay: h === 'ALL' || !this.choices().names.includes(h) ? '' : h }));
    });
    // A section filter that arrived in a link is remembered too.
    const remember = this.opts.remember;
    if (remember)
      effect(() => {
        const s = this.filters().section;
        untracked(() => remember.set(s));
      });
    // O6 (25 Dec 2026): left open past midnight, the page stopped at yesterday, and the night's reports were in no figure. A
    // period picked on the page is in the address with its dates, so those move on too; dates of their own stay.
    let day = untracked(this.today);
    effect(() => {
      const today = this.today(),
        was = day;
      day = today;
      if (today === was) return;
      untracked(() => {
        const from = this.query()['from'],
          to = this.query()['to'];
        const preset = from && to ? presetOf(from, to, noon(was)) : 'custom';
        if (preset !== 'custom') this.set({ preset }, true);
      });
    });
    effect(() => {
      const key = JSON.stringify(this.filters()) + '|' + this.access.current().id;
      if (key === this.lastKey) return;
      this.lastKey = key;
      untracked(() => void this.reload(false));
    });
    const focus = () => this.refresher.nudge();
    window.addEventListener('focus', focus);
    this.refresher.start();
    inject(DestroyRef).onDestroy(() => {
      this.refresher.stop();
      this.abort?.abort();
      window.removeEventListener('focus', focus);
      restoreScope?.();
    });
  }

  /** Registers an endpoint; its reads follow the page's filters. */
  reader<T>(
    read: (q: ApiQuery, signal: AbortSignal) => Promise<T>,
    shape?: Record<string, Shape> | ((d: T) => Record<string, Shape>),
  ): Reader<T> {
    // QA2-04: a reply in an unexpected form is the blocks' error state, never "Loading…" or a thrown error.
    // QA3-P02: a block in an unexpected form becomes that block's "not available"; only a reply with no usable block fails whole.
    const checked = async (q: ApiQuery, s: AbortSignal) => {
      const d = await read(q, s);
      if (!d || typeof d !== 'object') throw new ApiError(0, BAD_SHAPE, 'Unexpected reply: no reply body');
      if (!shape) return d;
      const problems = blockProblems(d, typeof shape === 'function' ? shape(d) : shape);
      const bad = Object.keys(problems).filter((k) => problems[k]);
      if (bad.length && bad.length === Object.keys(problems).length)
        throw new ApiError(0, BAD_SHAPE, 'Unexpected reply: ' + bad.map((k) => problems[k]).join('; '));
      if (!bad.length) return d;
      const copy = { ...(d as Record<string, unknown>) };
      for (const k of bad) copy[k] = { status: 'unavailable', reasons: [BAD_SHAPE], complete: false, checked_at: '', data: null };
      return copy as T;
    };
    const r: ReaderImpl<T> = {
      data: signal<T | null>(null),
      error: signal<unknown>(null),
      busy: signal(false),
      read: checked,
      retry: () => void this.readOne(r as ReaderImpl<unknown>, this.epoch),
    };
    this.readers.push(r as ReaderImpl<unknown>);
    return r;
  }

  /** Changes filters in the web address (a new history entry, so Back returns to the previous filters; `replaceUrl` for none). */
  set(patch: Partial<OverviewFilters>, replaceUrl = false) {
    const f = { ...this.filters(), ...patch };
    // Before the address changes: "All" leaves the key out of the address, so the remembered value must already be blank.
    if (patch.section !== undefined) this.opts.remember?.set(patch.section);
    if (patch.preset && patch.preset !== 'custom')
      Object.assign(f, presetRange(patch.preset as Exclude<RangePreset, 'custom'>, noon(this.today())));
    if (rangeProblem(f.from, f.to, MAX_RANGE_DAYS_OF[this.section])) return;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: queryOf(f, this.section),
      queryParamsHandling: 'merge',
      replaceUrl,
      state: { ovOwn: true },
    });
  }

  /** The analytics query for the current filters; the barangay goes as the server's id. */
  async apiQuery(): Promise<ApiQuery> {
    const f = this.filters();
    const q: ApiQuery = { from: f.from, to: f.to, compare: 'previous' };
    if (f.barangay) {
      const id = (await this.ids.byName()).get(f.barangay);
      if (!id) throw new ApiError(0, 'UNKNOWN_BARANGAY', 'The barangay ' + f.barangay + ' was not found');
      q['barangay_id'] = id;
    }
    if (f.section) q[this.opts.apiSectionKey ?? SECTION_KEY[this.section]] = f.section;
    return q;
  }

  /** Reads every endpoint. Quiet: keeps what is shown and returns false on a failure (the refresher backs off). */
  async reload(quiet: boolean): Promise<boolean> {
    const epoch = quiet ? this.epoch : ++this.epoch;
    if (!quiet) {
      this.abort?.abort();
      this.abort = new AbortController();
      for (const r of this.readers) {
        r.data.set(null);
        r.error.set(null);
      }
      this.loading.set(true);
    }
    const ok = (await Promise.all(this.readers.map((r) => this.readOne(r, epoch, quiet)))).every(Boolean);
    if (epoch !== this.epoch) return true;
    if (!quiet) {
      this.loading.set(false);
      this.announce.set('Figures updated for ' + rangeText(this.filters().from, this.filters().to) + '.');
    }
    this.failing.set(quiet && !ok);
    return ok;
  }

  private async readOne(r: ReaderImpl<unknown>, epoch: number, quiet = false): Promise<boolean> {
    const abort = this.abort ?? (this.abort = new AbortController());
    if (!quiet) {
      r.error.set(null);
      r.busy.set(true);
    }
    try {
      const data = await r.read(await this.apiQuery(), abort.signal);
      if (epoch !== this.epoch) return true;
      r.data.set(data);
      r.error.set(null);
      return true;
    } catch (e) {
      if (epoch !== this.epoch || abort.signal.aborted) return true;
      // A quiet re-read that fails keeps the last good figures; only a read with nothing to show is a block error.
      if (!quiet || !r.data()) {
        r.data.set(null);
        r.error.set(e);
      }
      return false;
    } finally {
      if (epoch === this.epoch) r.busy.set(false);
    }
  }
}

/** The OverviewFilters' range in the words of the export panel: "Last 7 days · 4 to 10 Nov 2026". */
export function rangeWords(c: OverviewController): string {
  return c.presetLabel() + ' · ' + rangeText(c.filters().from, c.filters().to);
}

/**
 * One block's source from an endpoint's reply. A whole endpoint refused with 403 (`NO_ACCESS`, `OUT_OF_SCOPE`) makes
 * each of its blocks denied, never an error and never a 0; any other failure is the block's error state.
 */
export function sourceFrom<T, S>(r: Reader<T>, pick: (d: T) => Source<S> | null | undefined): Source<S> | null {
  const d = r.data();
  if (d) return pick(d) ?? null;
  const e = r.error();
  if (e instanceof ApiError && e.status === 403) return deniedSource<S>(e.code || 'NO_ACCESS');
  return null;
}
/** The block state of a source read through a reader. */
export function stateFrom<T>(r: Reader<unknown>, src: Source<T> | null, isEmpty?: (d: T) => boolean): BlockState {
  // A reply that came back without this block is an error, not a read still in flight.
  if (!src && r.data()) return 'error';
  return stateOf(src, { error: r.error() && !src ? 'x' : '', isEmpty });
}

/** True on a phone-width screen (≤480px), following resizes. */
export function phoneWidth(): Signal<boolean> {
  const q = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 480px)') : null;
  const s = signal(!!q?.matches);
  q?.addEventListener?.('change', (e) => s.set(e.matches));
  return s;
}
