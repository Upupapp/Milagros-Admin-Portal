import { Component, DestroyRef, effect, inject, input, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { describeError } from '../../core/api-client';
import { manilaDay } from '../../core/dates';
import { IncidentRegisterApi, RegisterItem, recordRoute, statusLabel, typeLabel } from '../../core/incident-register-api';

/** FI-40 (24 Dec 2026): how far apart two reports can be received and still be offered as the same event. */
export const DUP_WINDOW_MS = 12 * 3_600_000;
/** The most reports read from the register for one check. */
const DUP_READ = 50;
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

/** "40 minutes before this one", "2 hours after this one", "at the same time". */
export function gapWords(other: string, mine: string) {
  const d = Date.parse(other) - Date.parse(mine),
    min = Math.round(Math.abs(d) / 60_000);
  if (min < 1) return 'at the same time';
  const size =
    min < 60 ? min + (min === 1 ? ' minute' : ' minutes') : Math.round(min / 60) + (Math.round(min / 60) === 1 ? ' hour' : ' hours');
  return size + (d < 0 ? ' before this one' : ' after this one');
}

/**
 * FI-40 (24 Dec 2026): while a report is checked, the reports it may repeat: same barangay, a similar type, received
 * within 12 hours of it. Each opens in a new tab (the review stays as typed) and "It repeats this one" fills the
 * duplicate box. Read from the incident register (`GET /staff/incident-register`), which the duplicate box already uses.
 */
@Component({
  selector: 'app-possible-duplicates',
  imports: [RouterLink],
  template: `
    <section class="pdup" aria-labelledby="pdup-h">
      <h3 id="pdup-h">Reports that may be the same</h3>
      @if (loading()) {
        <p class="muted" role="status">Looking for reports like this one…</p>
      } @else if (error()) {
        <p class="muted" role="status">Reports like this one could not be checked: {{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></p>
      } @else if (!rows().length) {
        <p class="muted" role="status">No other report of this kind from {{ barangay() || 'this barangay' }} came in within 12 hours of this one.</p>
      } @else {
        <ul>
          @for (x of rows(); track x.id) {
            <li>
              <span class="pd">
                <a [routerLink]="route(x)" target="_blank" rel="noopener" [attr.aria-label]="'Open ' + x.ref + ' in a new tab'">{{ x.ref }}</a>
                · {{ typeLabel(x.type) }} · {{ x.title }}
                <small>{{ gapWords(x.received_at) }} · {{ statusLabel(x) }}</small>
              </span>
              <button type="button" class="btn small" [class.on]="picked() === x.ref" [attr.aria-pressed]="picked() === x.ref" (click)="pick.emit(x.ref)">
                {{ picked() === x.ref ? 'Marked as the one it repeats' : 'It repeats this one' }}
              </button>
            </li>
          }
        </ul>
        @if (more()) { <p class="muted">Only the {{ readMax }} closest reports were read.</p> }
      }
    </section>
  `,
  styles: `
    .pdup { display: grid; gap: var(--s-2); padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--paper); }
    .pdup h3 { margin: 0; font-size: var(--fs-sm); font-weight: 600; }
    .pdup p { margin: 0; font-size: var(--fs-sm); }
    .pdup ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s-2); }
    .pdup li { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); flex-wrap: wrap; }
    .pdup .pd { min-width: 0; flex: 1 1 18rem; }
    .pdup .pd a { font-weight: 500; }
    .pdup small { display: block; color: var(--muted); font-size: var(--fs-xs); }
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
  /** The report number chosen as the one this report repeats. */
  readonly pick = output<string>();

  protected readonly rows = signal<RegisterItem[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly more = signal(false);
  protected readonly readMax = DUP_READ;
  protected readonly typeLabel = typeLabel;
  protected readonly statusLabel = statusLabel;
  protected readonly route = recordRoute;
  private abort: AbortController | null = null;

  constructor() {
    effect(() => {
      const s = this.subject();
      untracked(() => void this.load(s));
    });
    inject(DestroyRef).onDestroy(() => this.abort?.abort());
  }

  protected gapWords(at: string) {
    return gapWords(at, this.subject().created_at);
  }

  async load(s: DupSubject = this.subject()) {
    this.abort?.abort();
    const ctl = (this.abort = new AbortController());
    this.loading.set(true);
    this.error.set('');
    const at = Date.parse(s.created_at);
    try {
      const page = await this.register.list(
        {
          barangay_id: s.barangay_id,
          from: manilaDay(at - DUP_WINDOW_MS),
          to: manilaDay(Math.min(Date.now(), at + DUP_WINDOW_MS)),
        },
        null,
        DUP_READ,
        ctl.signal,
      );
      if (ctl.signal.aborted) return;
      this.rows.set(possibleDuplicates(s, page.items));
      this.more.set(!!page.next_cursor);
    } catch (e) {
      if (ctl.signal.aborted) return;
      this.rows.set([]);
      this.error.set(describeError(e));
    } finally {
      if (!ctl.signal.aborted) this.loading.set(false);
    }
  }
}
