import { Component, DestroyRef, computed, inject, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiError, describeError } from '../../core/api-client';
import { dateTime, shownFrom } from '../../core/dates';
import { isRefused } from '../../core/refused-read';
import { ASSESSMENT_CONTRACT, ReliefIntakeApi } from '../../core/relief-intake-api';
import type { StaffQueue } from '../../core/relief-intake-types';
import { Icon } from '../../core/ui';
import { RELIEF_STYLES } from './relief-kit';
import { reliefCell } from '../../core/relief-give-memo';

type Row = StaffQueue['items'][number];
const PAGE = 10;

/**
 * Hand out › Waiting to be handed out (redesign brief, 21 Dec 2026): the approved requests whose relief is not handed
 * out yet, ten at a time, each opening the request at its hand-out step. Stock is held and taken off only there, on
 * hand-out day (Ella's decision 1), so this list only reads.
 */
@Component({
  selector: 'app-relief-handout-waiting',
  imports: [RouterLink, Icon],
  template: `
    <section class="rcard" aria-labelledby="waiting-title">
      <div class="rtitle">
        <app-icon name="users" [size]="18" class="ttl" />
        <h2 id="waiting-title">Ready to hand out</h2>
        <!-- 30 Dec 2026 (no dead space): with nobody in the list the reason and the way on stand beside the title, in one line. -->
        @if (none()) {
          <span class="none">No family is ready yet. Approve a request first.</span>
        }
        <span class="sp"></span>
        @if (none()) {
          <a class="btn small" routerLink="/sakuna/relief-and-logistics/needs">Requests</a>
        }
        <button type="button" class="ibtn" aria-label="Refresh the list" title="Refresh the list" [disabled]="busy()" (click)="load()">
          <app-icon name="rotate" [size]="16" />
        </button>
      </div>
      @if (unassigned()) {
        <!-- Found with an office head on staging (22 Dec 2026): someone with no relief program shows only this. -->
        <p class="rnote warn" role="status">You aren’t assigned to a relief program yet. Ask the Super Admin.</p>
      } @else if (failure(); as why) {
        <div class="rnote bad" role="alert">
          <p>{{ why }}</p>
          <div class="racts"><button type="button" class="btn small" [disabled]="busy()" (click)="again()">Try again</button></div>
        </div>
      }
      @if (rows() === null) {
        @if (!failure() && !unassigned()) {
          <p class="rhint" role="status">Reading the approved requests…</p>
        }
      } @else if (!none()) {
        <div class="table-wrap scroll-x fit">
          <table class="as-cards">
            <caption class="sr-only">Approved requests ready to hand out</caption>
            <thead>
              <tr>
                <th scope="col">Family</th>
                <th scope="col">Relief</th>
                @if (opOn()) {
                  <th scope="col">Operation</th>
                }
                <th scope="col">Approved</th>
                <th scope="col"><span class="sr-only">Hand out</span></th>
              </tr>
            </thead>
            <tbody>
              @for (r of rows(); track r.intake.id) {
                <tr>
                  <th scope="row" class="fam">{{ r.family.family_name }}</th>
                  <!-- Typhoon Ada run (21 Dec 2026): an app request names no program (staff choose it in step 2, on the
                       operation), so the row says what the family gets: the program when the request names one, else
                       the item. -->
                  <!-- Matrix G G1.8: what step 2 saved, when this browser read it, rather than "Not chosen yet". -->
                  <td class="prog" data-label="Relief">{{ relief(r) }}</td>
                  <!-- Requests by operation (22 Dec 2026): the relief operation chosen in step 2. -->
                  @if (opOn()) {
                    <td class="prog" data-label="Operation">{{ r.operation?.name ?? 'Not chosen yet' }}</td>
                  }
                  <td class="nw when" data-label="Approved">{{ approvedAt(r) }}</td>
                  <td class="act">
                    <a
                      class="btn small primary"
                      [routerLink]="['/sakuna/relief-and-logistics/needs', r.intake.id]"
                      [queryParams]="{ stage: 'approved', from: 'handout' }"
                      [attr.aria-label]="'Hand out to ' + r.family.family_name"
                      >Hand out</a
                    >
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (next()) {
          <div class="racts"><button type="button" class="btn small" [disabled]="busy()" (click)="more()">Show more families</button></div>
        }
      }
    </section>
  `,
  styles: [
    RELIEF_STYLES,
    `
      :host { display: block; min-width: 0; }
      th.fam { font-weight: 500; color: var(--ink); }
      td.prog { font-size: var(--fs-sm); }
      td.when { color: var(--muted); }
      td.act { width: 1%; text-align: right; white-space: nowrap; }
      .none { font-size: var(--fs-sm); color: var(--text); }
      @media (max-width: 700px) {
        .none { order: 1; flex: 1 1 100%; }
        .rtitle > a.btn { order: 2; }
      }
    `,
  ],
})
export class ReliefHandoutWaiting {
  private readonly api = inject(ReliefIntakeApi);
  readonly rows = signal<Row[] | null>(null);
  /** Requests by operation (22 Dec 2026): the Operation column shows when the server names each request's operation. */
  readonly opOn = computed(() => !!this.rows()?.some((r) => r.operation !== undefined));
  /** Read, and nobody is in the list. */
  readonly none = computed(() => this.rows()?.length === 0);
  readonly next = signal<string | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  /** When the list was last read from its top (ISO; '' before that). */
  private readonly readAt = signal('');
  /**
   * Why the list isn't new, and from when it is. P3-7 (26 Dec 2026): the families ready to hand out stay on the screen when
   * a Refresh fails; they went away with the signal, in the middle of a hand-out.
   */
  readonly failure = computed(() => (this.error() ? this.error() + (this.rows() ? shownFrom(this.readAt()) : '') : ''));
  /** Where the last reading started: Try again reads the same families again. */
  private from: string | null = null;
  /** The server refused the list because this person has no relief program assigned. */
  readonly unassigned = signal(false);
  /** Each finished read: whether the person has no relief program, so the page names only that. */
  readonly settled = output<{ unassigned: boolean }>();
  private controller: AbortController | null = null;
  private epoch = 0;

  constructor() {
    void this.load();
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
  }

  /** The Relief cell: the family's own choice, else what step 2 saved (G1.8). */
  relief(r: Row) {
    return reliefCell(r).text;
  }

  approvedAt(r: Row) {
    const at =
      r.intake.decision?.kind === 'approve'
        ? r.intake.decision.recorded_at
        : r.intake.history.find((e) => e.kind === 'approved')?.recorded_at;
    return at ? dateTime(at) : 'Not recorded';
  }

  load() {
    return this.read(null);
  }

  more() {
    return this.read(this.next());
  }

  again() {
    return this.read(this.from);
  }

  private async read(cursor: string | null) {
    this.controller?.abort();
    this.from = cursor;
    const controller = (this.controller = new AbortController()),
      epoch = ++this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      const page = await this.api.queue(
        { contract: ASSESSMENT_CONTRACT, stage: 'approved', limit: PAGE, ...(cursor ? { cursor } : {}) },
        controller.signal,
      );
      if (epoch !== this.epoch) return;
      this.rows.set(cursor ? [...(this.rows() ?? []), ...page.items] : page.items);
      this.next.set(page.next_cursor);
      if (!cursor) this.readAt.set(new Date().toISOString());
      this.unassigned.set(false);
      this.settled.emit({ unassigned: false });
    } catch (e) {
      if (epoch !== this.epoch || controller.signal.aborted) return;
      const none = e instanceof ApiError && e.code === 'INTAKE_ASSIGNMENT_REQUIRED' && !cursor;
      this.unassigned.set(none);
      // Refused: the families aren't this person's to see any more.
      if (none || isRefused(e)) this.rows.set(null);
      this.error.set(describeError(e));
      this.settled.emit({ unassigned: none });
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
}
