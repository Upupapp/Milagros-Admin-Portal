import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { describeError } from '../../core/api-client';
import { ReliefApi, type ReliefCloseImpact, type ReliefCycle } from '../../core/relief-api';
import { reliefCatalogueShown } from '../../core/relief-catalogue-access';
import { CurrentRound } from '../../core/relief-current-round';
import { Icon } from '../../core/ui';
import { BackLink } from '../back-link';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { operationDates, operationStatus } from './relief-operations';
import { barangaysText } from '../../core/barangays';

/**
 * One relief operation on a page of its own (redesign brief, 21 Dec 2026), from today's data: what it is, the programs
 * giving relief in it, and its requests by stage. Closing stays one form, on Operations (Close operation here opens it
 * there). Distribution setup per barangay comes with the server work (plan stage C).
 */
@Component({
  selector: 'app-relief-operation-detail',
  imports: [RouterLink, ReliefTabs, Icon, BackLink],
  template: `
    <app-relief-tabs active="operations" desc="Relief operations: when relief is given, and which programs give it." />
    @if (!allowed()) {
      <p class="rnote" role="status">Sign in with your own staff account to see relief operations.</p>
    } @else {
      <header class="rhead">
        <a class="rlink" appBackLink="/sakuna/relief-and-logistics/operations" #bk="back"
          ><app-icon name="back" [size]="14" />{{ bk.label('Operations') }}</a
        >
        @if (op(); as c) {
          <h2>{{ c.name }}</h2>
          @let st = statusOf(c);
          <span class="pill {{ st.tone }}">{{ st.label }}</span>
          <span class="sp"></span>
          <button type="button" class="ibtn" aria-label="Refresh" title="Refresh" [disabled]="busy()" (click)="load()">
            <app-icon name="rotate" [size]="16" />
          </button>
          @if (open() && catalogue()) {
            <a class="btn small" routerLink="/sakuna/relief-and-logistics/operations" [queryParams]="{ close: c.id }">Close operation</a>
          }
        } @else {
          <h2>Relief operation</h2>
        }
      </header>
      @if (error()) {
        <div class="rnote bad" role="alert">
          <p>{{ error() }}</p>
          <div class="racts"><button type="button" class="btn small" [disabled]="busy()" (click)="load()">Try again</button></div>
        </div>
      } @else if (!op()) {
        <p class="rhint" role="status">Reading the operation…</p>
      }
      @if (op(); as c) {
        <div class="opgrid">
          <section class="rcard" aria-labelledby="op-about">
            <h3 id="op-about">About it</h3>
            <dl class="rrows">
              <div><dt>Kind</dt><dd>{{ c.kind === 'disaster' || c.event_id ? 'Disaster' : 'Regular' }}</dd></div>
              <div><dt>Dates</dt><dd>{{ dates(c) }}</dd></div>
              <div><dt>Code</dt><dd class="rmono">{{ c.code }}</dd></div>
              @if (served(c); as where) {
                <div><dt>Serves</dt><dd>{{ where }}</dd></div>
              }
              @if (!open() && c.close_reason) {
                <div><dt>Why it closed</dt><dd>{{ c.close_reason }}</dd></div>
              }
            </dl>
          </section>
          <section class="rcard" aria-labelledby="op-programs">
            <h3 id="op-programs">Programs giving relief in it</h3>
            @if (programs(); as list) {
              @if (list.length) {
                <ul class="plist">
                  @for (p of list; track p) {
                    <li>{{ p }}</li>
                  }
                </ul>
              } @else {
                <p class="rhint">{{ open() ? 'None yet. A program gives relief here once its allowance names this operation.' : 'None now.' }}</p>
              }
            } @else {
              <p class="rhint" role="status">Reading the programs…</p>
            }
            <div class="racts rfoot">
              <a class="btn small" routerLink="/sakuna/relief-and-logistics/program-rules">Programs &amp; allowances</a>
            </div>
          </section>
          <section class="rcard" aria-labelledby="op-requests">
            <h3 id="op-requests">Its requests</h3>
            @if (impact(); as n) {
              <dl class="figs">
                <div><dt>Approved, not handed out yet</dt><dd>{{ n.approved }}</dd></div>
                <div><dt>Under review</dt><dd>{{ n.under_review }}</dd></div>
                <div><dt>Waiting</dt><dd>{{ n.waiting }}</dd></div>
              </dl>
            } @else if (impactError()) {
              <p class="rhint" role="status">{{ impactError() }}</p>
            } @else {
              <p class="rhint" role="status">Counting its requests…</p>
            }
            <div class="racts rfoot">
              <a class="btn small" routerLink="/sakuna/relief-and-logistics/needs">Open Requests</a>
              <a class="btn small" routerLink="/sakuna/relief-and-logistics/distribution-lookup">Go to Hand out</a>
            </div>
          </section>
        </div>
      }
    }
  `,
  styles: [
    RELIEF_STYLES,
    `
      .opgrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-3); align-items: stretch; }
      @media (max-width: 1000px) { .opgrid { grid-template-columns: minmax(0, 1fr); } }
      .plist { margin: 0; padding-left: var(--s-4); display: grid; gap: var(--s-1); font-size: var(--fs-sm); color: var(--ink); }
      .figs { margin: 0; display: grid; gap: var(--s-2); }
      .figs > div { display: flex; align-items: baseline; justify-content: space-between; gap: var(--s-2); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); }
      .figs dt { font-size: var(--fs-sm); color: var(--text); }
      .figs dd { margin: 0; font-size: var(--fs-xl); font-weight: 600; color: var(--ink); }
    `,
  ],
})
export class ReliefOperationDetailPage {
  private readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly api = inject(ReliefApi);
  private readonly current = inject(CurrentRound);
  readonly id: string = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  readonly allowed = computed(
    () =>
      this.config.mode === 'api' &&
      !!this.access.signedIn() &&
      !this.access.viewingAs() &&
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics'),
  );
  readonly catalogue = computed(() => reliefCatalogueShown(this.access, this.config));
  readonly op = signal<ReliefCycle | null>(null);
  readonly impact = signal<ReliefCloseImpact | null>(null);
  readonly impactError = signal('');
  /** Barangay names by ID, read only when the operation names its barangays. */
  readonly barangayNames = signal(new Map<string, string>());
  readonly busy = signal(false);
  readonly error = signal('');
  readonly open = computed(() => {
    const c = this.op();
    return !!c && c.active && !c.closed_at;
  });
  /** The programs whose current allowance names this operation, from the same read as the Operations list. */
  readonly programs = computed(() => {
    const rows = this.current.rows();
    return rows ? [...new Set(rows.filter((r) => r.cycleId === this.id).map((r) => r.program.label))] : null;
  });
  protected readonly dates = operationDates;
  protected readonly statusOf = operationStatus;
  /** The barangays it serves (relief stage B), in words; empty when not set. */
  protected served(c: ReliefCycle) {
    return c.barangay_ids?.length ? barangaysText(c.barangay_ids.map((id) => this.barangayNames().get(id) ?? '').filter(Boolean)) : '';
  }
  private epoch = 0;
  private controller: AbortController | null = null;

  constructor() {
    if (this.allowed()) void this.load();
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
  }

  async load() {
    this.controller?.abort();
    const controller = (this.controller = new AbortController()),
      epoch = ++this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.impactError.set('');
    void this.current.load(true);
    try {
      const c = await this.api.cycle(this.id, controller.signal);
      if (epoch !== this.epoch) return;
      this.op.set(c);
      if (c.barangay_ids?.length)
        void this.api.barangays(controller.signal).then(
          (list) => epoch === this.epoch && this.barangayNames.set(new Map(list.map((b) => [b.id, b.name]))),
          () => undefined,
        );
    } catch (e) {
      if (epoch === this.epoch && !controller.signal.aborted) this.error.set(describeError(e));
      if (epoch === this.epoch) this.busy.set(false);
      return;
    }
    try {
      const n = await this.api.closeImpact(this.id, controller.signal);
      if (epoch === this.epoch) this.impact.set(n);
    } catch (e) {
      if (epoch === this.epoch && !controller.signal.aborted)
        this.impactError.set('Its requests could not be counted. ' + describeError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
}
