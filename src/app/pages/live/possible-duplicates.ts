import {
  Component,
  DestroyRef,
  ElementRef,
  booleanAttribute,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiError, describeError } from '../../core/api-client';
import { dayTime, manilaDay } from '../../core/dates';
import { IncidentRegisterApi, RegisterItem, recordRoute, statusLabel, typeLabel } from '../../core/incident-register-api';
import { ServerClock } from '../../core/server-clock';

/** FI-40 (24 Dec 2026): how far apart two reports can be received and still be offered as the same event. */
export const DUP_WINDOW_MS = 12 * 3_600_000;
/** The most reports read from the register for one check. */
const DUP_READ = 50;
/** On the phone form: how old the list may be when someone types. A form left open says nothing about the next call. */
export const CALL_FRESH_MS = 2 * 60_000;
/** On the phone form: how many are listed before "Show more". */
const CALL_ROWS = 5;
/** Types that often describe one event: a call for help may be the same as a rescue. "Other" may be anything. */
const KIN: Record<string, string> = { sos: 'help', rescue: 'help' };

export function similarType(a: string, b: string) {
  return a === b || a === 'other' || b === 'other' || (!!KIN[a] && KIN[a] === KIN[b]);
}

/** The report being checked: its id, barangay, type and when it came in. */
export interface DupSubject {
  id: string;
  barangay_id: string;
  type: string;
  created_at: string;
}

/** Other command reports from the same barangay, of a similar type, received within the window; closest in time first. */
export function possibleDuplicates(c: DupSubject, items: RegisterItem[]): RegisterItem[] {
  const at = Date.parse(c.created_at),
    gap = (x: RegisterItem) => Math.abs(Date.parse(x.received_at) - at);
  return items
    .filter(
      (x) =>
        x.kind === 'command' && x.id !== c.id && x.barangay_id === c.barangay_id && similarType(c.type, x.type) && gap(x) <= DUP_WINDOW_MS,
    )
    .sort((a, b) => gap(a) - gap(b));
}

/** The steps in which a report still takes what a new caller says. */
const TAKES_FACTS = ['received', 'validated', 'dispatched', 'responding'];
/** CMD-7 (25 Dec 2026): offered to whoever takes a call: not over yet, and not itself a repeat of another report. */
export function takesFacts(x: Pick<RegisterItem, 'phase' | 'decision'>) {
  return TAKES_FACTS.includes(x.phase ?? '') && x.decision !== 'duplicate';
}

/** "40 minutes before this one", "2 hours after this one", "at the same time"; during a call "40 minutes ago", "just now". */
export function gapWords(other: string, mine: string, call = false) {
  const d = Date.parse(other) - Date.parse(mine),
    min = Math.round(Math.abs(d) / 60_000);
  if (call && (min < 1 || d > 0)) return 'just now';
  if (min < 1) return 'at the same time';
  const size =
    min < 60 ? min + (min === 1 ? ' minute' : ' minutes') : Math.round(min / 60) + (Math.round(min / 60) === 1 ? ' hour' : ' hours');
  return size + (call ? ' ago' : d < 0 ? ' before this one' : ' after this one');
}

/**
 * FI-40 (24 Dec 2026): while a report is checked, the reports it may repeat: same barangay, a similar type, received
 * within 12 hours of it. Each opens in a new tab (the review stays as typed) and "It repeats this one" fills the
 * duplicate box. Read from the incident register (`GET /staff/incident-register`), which the duplicate box already uses.
 *
 * CMD-7 (25 Dec 2026): with `call` it stands in the phone form, where five people can call about one flood: the open
 * reports only, as links, with what to do instead of adding it again. Nothing is marked there, and someone who may not
 * read the list doesn't see it. Live check (26 Dec 2026): it stands above the form's button, so it is one quiet line while
 * there is nothing to look at, and it never gets shorter under someone who types in the boxes above it.
 */
@Component({
  selector: 'app-possible-duplicates',
  imports: [RouterLink],
  host: { '(document:input)': 'freshen()', '(document:click)': 'hold.set(0)' },
  template: `
    @if (!refused()) {
    <section #box class="pdup" [class.line]="line()" [attr.aria-labelledby]="line() ? null : 'pdup-h'" [style.min-height.px]="hold() || null">
      @if (!line()) { <h3 id="pdup-h">Reports that may be the same</h3> }
      @if (loading()) {
        <p class="muted" role="status">Looking for reports like this one…</p>
      } @else if (error()) {
        <p class="muted" role="status">Reports like this one could not be checked: {{ error() }} <button type="button" class="btn small" (click)="again()">Try again</button></p>
      } @else if (!rows().length) {
        <p class="muted" role="status">
          @if (call()) { No open report of this kind from {{ barangay() || 'this barangay' }} in the last 12 hours.@if (more()) { Only the {{ readMax }} newest reports were read.} }
          @else { No other report of this kind from {{ barangay() || 'this barangay' }} came in within 12 hours of this one. }
        </p>
      } @else {
        @if (call()) { <p role="status">If it is the same event, don’t add it again. Open that report and add the new facts there.</p> }
        <ul>
          @for (x of shown(); track x.id) {
            <li>
              <span class="pd">
                <a [routerLink]="route(x)" [queryParams]="{ view: 'report' }" target="_blank" rel="noopener" [attr.aria-label]="'Open ' + x.ref + ' in a new tab'">{{ x.ref }}</a>
                · {{ typeLabel(x.type) }} · {{ x.title }}
                <small>{{ gapWords(x.received_at) }} · {{ statusLabel(x) }}</small>
              </span>
              @if (!call()) {
              <button type="button" class="btn small" [class.on]="picked() === x.ref" [attr.aria-pressed]="picked() === x.ref" (click)="pick.emit(x.ref)">
                {{ picked() === x.ref ? 'Marked as the one it repeats' : 'It repeats this one' }}
              </button>
              }
            </li>
          }
        </ul>
        @if (shown().length < rows().length) { <button type="button" class="btn small" (click)="all.set(true)">Show {{ rows().length - shown().length }} more</button> }
      }
      @if (since() && !loading() && !error()) { <p class="muted" role="status">This list could not be read again since {{ since() }}. <button type="button" class="btn small" (click)="retry()">{{ trying() ? 'Trying again…' : 'Try again' }}</button></p> }
      @if (more() && !line() && !loading() && !error()) { <p class="muted">Only the {{ readMax }} {{ call() ? 'newest' : 'closest' }} reports were read.</p> }
    </section>
    }
  `,
  styles: `
    .pdup { display: grid; align-content: start; gap: var(--s-2); padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--paper); }
    .pdup.line { padding: 0; border: 0; background: none; }
    .pdup h3 { margin: 0; font-size: var(--fs-sm); font-weight: 600; }
    .pdup p { margin: 0; font-size: var(--fs-sm); }
    .pdup ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s-2); }
    .pdup li { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); flex-wrap: wrap; }
    .pdup .pd { min-width: 0; flex: 1 1 18rem; }
    .pdup .pd a { font-weight: 500; }
    .pdup small { display: block; color: var(--muted); font-size: var(--fs-xs); }
    .pdup > .btn { justify-self: start; }
    .pdup .btn.on { border-color: var(--brand-600); color: var(--brand-800); }
  `,
})
export class PossibleDuplicates {
  private readonly register = inject(IncidentRegisterApi);
  /** The report being checked. */
  readonly subject = input.required<DupSubject>();
  /** Its barangay's name, for the "nothing found" line. */
  readonly barangay = input('');
  /** The report number already in the duplicate box. */
  readonly picked = input('');
  /** In the phone form: the report is not saved yet, so there is nothing to mark. */
  readonly call = input(false, { transform: booleanAttribute });
  /** The report number chosen as the one this report repeats. */
  readonly pick = output<string>();

  protected readonly rows = signal<RegisterItem[]>([]);
  protected readonly all = signal(false);
  protected readonly shown = computed(() => (this.call() && !this.all() ? this.rows().slice(0, CALL_ROWS) : this.rows()));
  /** During a call with nothing listed: one quiet line, without a heading or a box. */
  protected readonly line = computed(() => this.call() && !this.rows().length);
  /** How many are listed, for the words at the form's button; 0 while they are read for another barangay or kind. */
  readonly count = computed(() => (this.loading() || this.error() || this.refused() ? 0 : this.rows().length));
  /** During a call: this person may not read the list, so a "Try again" can't help. */
  protected readonly refused = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly more = signal(false);
  protected readonly readMax = DUP_READ;
  protected readonly typeLabel = typeLabel;
  protected readonly statusLabel = statusLabel;
  protected readonly route = recordRoute;
  /** During a call: a later reading failed, so the list is the one of this time. */
  protected readonly since = signal('');
  /** "Try again" under a kept list was pressed, and the answer isn't in yet. */
  protected readonly trying = signal(false);
  private readonly clock = inject(ServerClock);
  /** The time the rows are compared with: the report's own, or during a call the time they were read. */
  private readonly from = signal('');
  private readonly box = viewChild<ElementRef<HTMLElement>>('box');
  /**
   * During a call: the least height of the list, in px. It keeps the height it has while it is read again. When someone
   * types meanwhile, it keeps it until their next click: a report closed since then makes the list shorter, and a page
   * scrolled to its end would move the box they type in.
   */
  protected readonly hold = signal(0);
  /** Someone typed since the list was last asked for, or that typing asked for it. */
  private typed = false;
  /** When the list was last asked for, and last read, by the server's clock. */
  private asked = 0;
  private read = 0;
  private abort: AbortController | null = null;

  constructor() {
    effect(() => {
      const s = this.subject();
      untracked(() => void this.load(s));
    });
    inject(DestroyRef).onDestroy(() => this.abort?.abort());
  }

  protected gapWords(at: string) {
    return gapWords(at, this.from() || this.subject().created_at, this.call());
  }
  /** Someone types on the phone form and the list is some minutes old: it is read again, and its rows stay meanwhile. */
  protected freshen() {
    this.typed = true;
    if (this.call() && !this.loading() && !this.error() && this.clock.now() - this.asked >= CALL_FRESH_MS) void this.again(true);
  }
  again(quiet = false) {
    const s = this.subject();
    return this.load(this.call() ? { ...s, created_at: new Date(this.clock.now()).toISOString() } : s, quiet);
  }
  /** "Try again" under a list that was kept: its rows stay while it is read, whatever comes back. */
  protected retry() {
    void this.again(true);
    this.typed = false;
    this.trying.set(true);
  }

  private async load(s: DupSubject, quiet = false) {
    this.abort?.abort();
    const ctl = (this.abort = new AbortController()),
      call = this.call(),
      asked = (this.asked = this.clock.now());
    this.typed = quiet;
    if (call) this.hold.set(this.box()?.nativeElement.offsetHeight ?? 0);
    if (!quiet) this.loading.set(true);
    this.error.set('');
    const at = Date.parse(s.created_at);
    try {
      const page = await this.register.list(
        {
          barangay_id: s.barangay_id,
          from: manilaDay(at - DUP_WINDOW_MS),
          to: manilaDay(Math.min(asked, at + DUP_WINDOW_MS)),
          ...(call ? { open_only: 'true' as const } : {}),
        },
        null,
        DUP_READ,
        ctl.signal,
      );
      if (ctl.signal.aborted) return;
      // Reports this person may not read come back as an empty list: that is not "no report".
      const command = page.sources?.command;
      if (command?.status === 'denied') throw new ApiError(403, command.reasons[0] ?? 'NO_ACCESS', '');
      const found = possibleDuplicates(s, page.items);
      this.rows.set(call ? found.filter(takesFacts) : found);
      if (!quiet) this.all.set(false);
      this.more.set(!!page.next_cursor);
      this.refused.set(false);
      this.from.set(s.created_at);
      this.since.set('');
      this.read = asked;
    } catch (e) {
      if (ctl.signal.aborted) return;
      const refused = call && e instanceof ApiError && e.status === 403;
      if (quiet && !refused) return this.since.set(dayTime(this.read, asked));
      this.rows.set([]);
      this.refused.set(refused);
      this.error.set(describeError(e));
    } finally {
      if (!ctl.signal.aborted) {
        this.loading.set(false);
        this.trying.set(false);
        if (!this.typed) this.hold.set(0);
      }
    }
  }
}
