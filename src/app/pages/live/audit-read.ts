import { Injectable, computed, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { AUDIT_RECORD_GROUPS, AuditEntry, AuditRef, isView } from '../../core/audit-labels';
import { When, dateTime, dayLabel, fmtDate, manilaDay, shownFrom, weekday } from '../../core/dates';

/**
 * Reading `GET /staff/audit-log` for the Audit log and a record's history. A server of 26 Dec 2026 or later sorts by day,
 * by residents or the system and by changes or looks itself, and says which of these it knows (`filters`). An older one
 * passes over what it doesn't know, so the same questions are answered here by reading on, up to a limit the page says.
 */

/** What the list shows: what changed, also who only looked, or who opened a personal file. */
export type AuditShow = 'changes' | 'all' | 'files';
/** What the log is asked for. */
export interface AuditAsk {
  show: AuditShow;
  /** '' for everyone, 'resident', 'system', or a staff member's person id. */
  who: string;
  /** Kinds of record; none means all. */
  kinds: readonly string[];
  /** Days in Milagros, both included; '' leaves that side open. */
  from: string;
  to: string;
  /** The history of one record: by its kind and id, or by the number staff know it by. */
  about?: { entity: string; id: string } | { number: string };
}
/** One answer of the server. */
export interface AuditPage {
  items: AuditEntry[];
  next_cursor: string | null;
  filters?: string[];
  /** The record that was asked for, also when nothing is recorded about it. */
  about?: AuditRef | null;
}
/** How far the log was read for one question. */
export interface AuditRead {
  ask: AuditAsk;
  /** The entries that fit the question, newest first. */
  rows: AuditEntry[];
  /** Where the log goes on; null before the first read and at its end. */
  cursor: string | null;
  /** Nothing older fits the question. */
  done: boolean;
  /** The time of the oldest entry looked at. */
  back: string;
  /** What this server sorts out itself; null before its first answer. */
  known: ReadonlySet<string> | null;
  /** There are looks that were left out, so an empty list can say so. */
  looks: boolean;
  /** The record of a history as the server knows it; null when there is none with that number, undefined when it doesn't say. */
  about?: AuditRef | null;
}
export const beginRead = (ask: AuditAsk, known: ReadonlySet<string> | null = null): AuditRead => ({
  ask,
  rows: [],
  cursor: null,
  done: false,
  back: '',
  known,
  looks: false,
});

/** Requests before a page shows what it found, so a quiet stretch never keeps it loading. */
const MAX_READS = 8;
/** Entries per request. An older server sorts nothing out, so after its first answer it is asked for as many as it gives. */
const BATCH = 100;
const OLD_BATCH = 500;

function question(ask: AuditAsk, known: ReadonlySet<string> | null): Record<string, string | undefined> {
  // Everything about one record together: a resident's address, their ID photo that was opened, their requests.
  if (ask.about)
    return 'number' in ask.about
      ? { number: ask.about.number, related: '1' }
      : { entity: ask.about.entity, entity_id: ask.about.id, related: '1' };
  const staff = ask.who !== '' && ask.who !== 'resident' && ask.who !== 'system';
  return {
    action: ask.show === 'files' ? 'file.url_issue' : undefined,
    kind: ask.show === 'changes' ? 'changes' : undefined,
    actor_person_id: staff ? ask.who : undefined,
    actor: staff ? undefined : ask.who || undefined,
    // Two kinds at once only where the server knows it: an older one would look for one kind with that long name.
    entity: ask.kinds.length > 1 && known && !known.has('entities') ? undefined : ask.kinds.join(',') || undefined,
    from: ask.from || undefined,
    to: ask.to || undefined,
  };
}
/** Whether an entry fits what was asked, as the server would sort it. */
function fits(e: AuditEntry, ask: AuditAsk): boolean {
  const day = manilaDay(e.at);
  return (
    (ask.who !== 'resident' || (!e.actor_person_id && !!e.actor_user_id)) &&
    (ask.who !== 'system' || (!e.actor_person_id && !e.actor_user_id)) &&
    (ask.kinds.length < 2 || ask.kinds.includes(e.entity)) &&
    (!ask.from || day >= ask.from) &&
    (!ask.to || day <= ask.to)
  );
}

/** Reads on from where `from` stopped until there are rows enough, the log ends, or {@link MAX_READS} requests were made. */
export async function readOn(
  api: ApiClient,
  from: AuditRead,
  enough: (rows: readonly AuditEntry[]) => boolean,
  signal?: AbortSignal,
  startedAgain = false,
): Promise<AuditRead> {
  const { ask } = from;
  let { rows, cursor, done, back, known, looks, about } = from;
  for (let reads = 0; !done && reads < MAX_READS && !enough(rows); reads++) {
    const bothKinds = ask.kinds.length > 1 && (!known || known.has('entities'));
    let answer: AuditPage;
    try {
      answer = await api.get<AuditPage>('/staff/audit-log', {
        query: {
          ...question(ask, known),
          limit: known && !known.has('kind') && !ask.about ? OLD_BATCH : BATCH,
          cursor: cursor ?? undefined,
        },
        signal,
      });
    } catch (e) {
      // L37: the server doesn't know this place in the log any more (it was updated since): from the newest entry again, once.
      if (e instanceof ApiError && e.code === 'INVALID_CURSOR' && cursor && !startedAgain)
        return readOn(api, beginRead(ask, known), enough, signal, true);
      throw e;
    }
    known = new Set(answer.filters ?? []);
    // An older server passes over the number and answers with the whole log: that is nobody's history.
    if (ask.about && 'number' in ask.about && !known.has('number')) return { ...from, known, done: true };
    if (answer.about !== undefined) about = answer.about;
    if (bothKinds && !known.has('entities')) continue;
    const fitting = answer.items.filter((e) => fits(e, ask));
    const kept = ask.show === 'changes' && !known.has('kind') ? fitting.filter((e) => !isView(e.action)) : fitting;
    looks ||= kept.length < fitting.length;
    rows = [...rows, ...kept];
    back = answer.items.at(-1)?.at ?? back;
    cursor = answer.next_cursor;
    done = !cursor || (!!ask.from && !!back && manilaDay(back) < ask.from);
  }
  // No change at all, and the server left the looks out by itself: whether there are any is one small question more.
  if (done && !rows.length && !looks && ask.show === 'changes' && known?.has('kind')) {
    looks = await api.get<AuditPage>('/staff/audit-log', { query: { ...question(ask, known), kind: 'looks', limit: 1 }, signal }).then(
      (r) => r.items.length > 0,
      () => false,
    );
  }
  return { ask, rows, cursor, done, back, known, looks, about };
}

/**
 * The pages of one reading: what is on screen, whether there is more, and what stays when a request fails (L17). The same
 * for the log and for a record's history; `toLines` makes the lines out of the entries, `size` is how many fit a page.
 */
export class AuditReader<T> {
  readonly read = signal<AuditRead | null>(null);
  /** When the newest entries were read; '' while none were. */
  readonly readAt = signal('');
  readonly loading = signal(true);
  readonly error = signal('');
  /** The server refused: nothing of it is shown. */
  readonly denied = signal('');
  readonly page = signal(0);
  readonly lines = computed(() => this.toLines(this.read()?.rows ?? []));
  readonly shown = computed(() => this.lines().slice(this.page() * this.size, (this.page() + 1) * this.size));
  readonly hasNext = computed(() => this.lines().length > (this.page() + 1) * this.size);
  /** An older server, a long quiet stretch: the reading stopped before the page was full. */
  readonly paused = computed(() => {
    const r = this.read();
    return !!r && !r.done && !this.hasNext();
  });
  readonly lookedTo = computed(() => dateTime(this.read()?.back));
  readonly failure = computed(() => (this.error() ? this.error() + (this.shown().length ? shownFrom(this.readAt()) : '') : ''));
  private epoch = 0;
  private abort: AbortController | null = null;
  /** The reading that failed, for "Try again". */
  private failed: AuditRead | null = null;

  constructor(
    private readonly api: ApiClient,
    private readonly place: AuditPlace,
    readonly size: number,
    private readonly toLines: (rows: readonly AuditEntry[]) => T[],
  ) {}

  /** From the newest entry. */
  start(ask: AuditAsk) {
    void this.load(beginRead(ask, this.place.known));
  }
  refresh(ask: AuditAsk) {
    this.page.set(0);
    this.start(ask);
  }
  /** Reads what failed again: the page itself, or what comes after the rows that are there. */
  again(ask: AuditAsk) {
    void this.load(this.failed ?? beginRead(ask, this.place.known));
  }
  further() {
    const r = this.read();
    if (r) void this.load(r);
  }
  next() {
    const r = this.read();
    if (!r || !this.hasNext()) return;
    this.page.update((p) => p + 1);
    if (!r.done && !this.hasNext()) void this.load(r);
  }
  prev() {
    this.page.update((p) => Math.max(0, p - 1));
  }
  /** The lines are made anew (views hidden or shown): the first page again, read on until it is full. */
  relist() {
    this.page.set(0);
    const r = this.read();
    if (r && !r.done && !this.hasNext() && !this.loading()) void this.load(r);
  }
  /** The rows as they were left, without a request (L15). */
  restore(read: AuditRead, at: string, page: number) {
    this.read.set(read);
    this.readAt.set(at);
    this.page.set(page);
    this.loading.set(false);
  }
  /** Nothing to read, or the page closes: an answer that is still on its way is dropped. */
  stop() {
    this.epoch++;
    this.abort?.abort();
    this.loading.set(false);
  }

  /** Reads until this page is full and one line more, which says that there is a next one. */
  private async load(from: AuditRead) {
    this.epoch++;
    this.abort?.abort();
    const epoch = this.epoch,
      abort = (this.abort = new AbortController());
    this.loading.set(true);
    this.error.set('');
    this.denied.set('');
    this.failed = null;
    try {
      const r = await readOn(this.api, from, (rows) => this.toLines(rows).length > (this.page() + 1) * this.size, abort.signal);
      if (epoch !== this.epoch) return;
      this.read.set(r);
      this.place.known = r.known;
      if (!from.rows.length) this.readAt.set(new Date().toISOString());
      // A page from an address that the log doesn't have (any more): the last one there is.
      this.page.update((p) => Math.min(p, Math.max(0, Math.ceil(this.lines().length / this.size) - 1)));
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.failed = from;
      // Rows of another choice don't stay under this one; a refresh or Next that fails keeps the rows (L17).
      if (this.read()?.ask !== from.ask) this.read.set(null);
      if (e instanceof ApiError && e.status === 403) {
        this.read.set(null);
        this.denied.set('Your access does not include the Audit log. No entries are shown.');
      } else this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }
}

/** One choice of the Record box: a name staff know, and every kind the server files under it. */
export interface RecordChoice {
  value: string;
  label: string;
  kinds: readonly string[];
}
/** The Record box in its groups. Kinds with one name are one choice ("Disaster" is filed under two). */
export const RECORD_CHOICES: readonly { label: string; choices: readonly RecordChoice[] }[] = AUDIT_RECORD_GROUPS.map(
  ([label, records]) => {
    const choices = new Map<string, RecordChoice>();
    for (const [kind, name] of Object.entries(records)) {
      const same = choices.get(name);
      choices.set(name, same ? { ...same, kinds: [...same.kinds, kind] } : { value: kind, label: name, kinds: [kind] });
    }
    return { label, choices: [...choices.values()] };
  },
);
/** The choice that holds this kind of record, or null for one the box doesn't have. */
export const recordChoice = (kind: string): RecordChoice | null =>
  RECORD_CHOICES.flatMap((g) => g.choices).find((c) => c.kinds.includes(kind)) ?? null;

/** "Today, 26 Dec 2026", "Yesterday, 25 Dec 2026", "Tuesday, 22 Dec 2026". */
export function dayTitle(at: string, now: When): string {
  const near = dayLabel(at, now);
  return (near === 'Today' || near === 'Yesterday' ? near : weekday(at, true)) + ', ' + fmtDate(at);
}
export interface AuditDay<T> {
  day: string;
  label: string;
  rows: T[];
}
/** The rows under a heading for each day in Milagros, in the order they come. */
export function byDay<T>(rows: readonly T[], at: (row: T) => string, now: When): AuditDay<T>[] {
  const days: AuditDay<T>[] = [];
  for (const row of rows) {
    const day = manilaDay(at(row)),
      last = days.at(-1);
    if (last && last.day === day) last.rows.push(row);
    else days.push({ day, label: dayTitle(at(row), now), rows: [row] });
  }
  return days;
}

/** The address of the page that was open before the one that opens now; '' when the portal opened with it. */
export function pageBefore(router: Router): string {
  const before = router.getCurrentNavigation?.()?.previousNavigation?.finalUrl;
  return before ? router.serializeUrl(before) : '';
}
/** The log opens by the browser's Back, or from a history that was opened from it. */
export const cameBack = (router: Router): boolean =>
  router.getCurrentNavigation?.()?.trigger === 'popstate' || /^\/access\/audit-log\/(?:history|operational)\b/.test(pageBefore(router));

/** How long the rows of a log that was left stay good to come back to. */
const KEEP_MS = 30 * 60_000;
/**
 * The log as it was left for a record or a history, so the way back finds the same rows and page (L15). Kept in memory
 * only, for the person who read them.
 */
@Injectable({ providedIn: 'root' })
export class AuditPlace {
  private kept: { key: string; read: AuditRead; at: string; page: number } | null = null;
  /** The log's address as it was last on screen. */
  query: Record<string, string> = {};
  /** What the server sorts out itself, from its last answer. */
  known: ReadonlySet<string> | null = null;

  leave(key: string, read: AuditRead | null, at: string, page: number, query: Record<string, string>) {
    this.kept = read && at ? { key, read, at, page } : null;
    this.query = query;
  }
  back(key: string): { read: AuditRead; at: string; page: number } | null {
    const k = this.kept;
    return k && k.key === key && Date.now() - Date.parse(k.at) < KEEP_MS ? k : null;
  }
}

/**
 * The calm list of both pages (W51 to W58): under a heading for the day the time, what happened first and dark, and who did
 * it. In a narrow place the name goes under it, and on a phone the time too. In the log the whole line opens the record's
 * history; the record's own name is a link of its own on top of it.
 */
export const AUDIT_ROWS = `
  .rows { container: log / inline-size; position: relative; display: flex; flex-direction: column; min-width: 0; }
  .rows.wait > :not(.reading) { opacity: .55; }
  /* Said at the right end of the first day's line, where nothing stands, so the list doesn't move for it. */
  .reading { position: absolute; top: 0; right: 0; margin: 0; font-size: var(--fs-sm); color: var(--slate); }
  .day { margin: 0; padding: var(--s-4) 0 var(--s-2); font-size: var(--fs-md); font-weight: 600; letter-spacing: 0; color: var(--ink); }
  .day:first-child { padding-top: 0; }
  .log { list-style: none; margin: 0; padding: 0; }
  .log > li { position: relative; display: grid; grid-template: 'at what who go' auto / 4rem minmax(0, 1fr) minmax(0, 12rem) 1rem; align-content: center; align-items: baseline; gap: var(--s-0) var(--s-3); min-height: var(--ctl); padding: var(--s-1) 0; border-top: 1px solid var(--line); font-size: var(--fs-sm); color: var(--slate); }
  .at { grid-area: at; color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .what { grid-area: what; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--s-2); min-width: 0; }
  .said { color: var(--ink); font-size: var(--fs-md); font-weight: 500; overflow-wrap: anywhere; }
  .look .said { color: var(--slate); font-weight: 400; }
  .who { grid-area: who; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--s-2); min-width: 0; overflow-wrap: anywhere; }
  .small { font-size: var(--fs-xs); font-weight: 400; color: var(--muted); }
  .rec { position: relative; z-index: 1; min-width: 0; overflow-wrap: anywhere; }
  a.rec { color: var(--brand-700); font-weight: 500; text-decoration: none; } a.rec:hover { text-decoration: underline; }
  .go { grid-area: go; place-self: center end; display: inline-flex; color: var(--muted); text-decoration: none; }
  .go::after { content: ''; position: absolute; inset: 0; }
  .opens:hover .go { color: var(--brand-700); }
  .opens:hover { background: var(--paper); }
  @container log (max-width: 52rem) {
    .log > li { grid-template: 'at what go' auto 'at who go' auto / 4rem minmax(0, 1fr) 1rem; padding: var(--s-2) 0; }
  }
  /* No dead space (Ella, 27 Dec 2026): on a wide window two lines stand side by side, each with the name under what happened; not where a line shows its details. */
  @container log (min-width: 60rem) {
    .log:not(:has(.told)) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--s-6); }
    .log:not(:has(.told)) > li { grid-template: 'at what go' auto 'at who go' auto / 4rem minmax(0, 1fr) 1rem; padding: var(--s-2) 0; }
    .log:not(:has(.told)) > li:last-child:nth-child(odd) { grid-column: 1 / -1; grid-template: 'at what who go' auto / 4rem minmax(0, 1fr) minmax(0, 1fr) 1rem; column-gap: var(--s-4); }
  }
  @container log (max-width: 34rem) {
    .log > li { grid-template: 'what what go' auto 'at who go' auto / max-content minmax(0, 1fr) auto; gap: var(--s-1) var(--s-2); }
  }
  /* Room for a finger around the record's name that doesn't push the lines apart. */
  @media (pointer: coarse) { a.rec { margin-block: calc(-1 * var(--s-2)); padding-block: var(--s-2); } }
  .foot { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); }
`;
