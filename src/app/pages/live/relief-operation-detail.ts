import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Pager, pageOf } from '../pager';
import { fromUnits, planKey, toUnits } from '../../core/relief-plan';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { describeError } from '../../core/api-client';
import { fmtDate } from '../../core/dates';
import {
  ReliefApi,
  type ReliefCloseImpact,
  type ReliefContextInventory,
  type ReliefCycle,
  type ReliefPlanRead,
} from '../../core/relief-api';
import { reliefCatalogueShown } from '../../core/relief-catalogue-access';
import { CurrentRound, canStartRound } from '../../core/relief-current-round';
import { Icon } from '../../core/ui';
import { BackLink } from '../back-link';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { archiveError, operationDates, operationStatus } from './relief-operations';
import { barangaysText } from '../../core/barangays';

/**
 * One relief operation on a page of its own (redesign brief, 21 Dec 2026), from today's data: what it is, the programs
 * giving relief in it, and its requests by stage. Closing stays one form, on Operations (Close operation here opens it
 * there). Relief stage C: a draft is finished and started in New operation (Finish and start), and the distribution
 * plan shows each barangay's planned quantity against the stock free to give, the families waiting and those served.
 */
@Component({
  selector: 'app-relief-operation-detail',
  imports: [RouterLink, ReliefTabs, Icon, BackLink, Pager],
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
          @if (c.draft && !c.closed_at && mayStart()) {
            <a class="btn small primary" routerLink="/sakuna/relief-and-logistics/next-round" [queryParams]="{ draft: c.id }">Finish and start</a>
          }
          @if (open() && catalogue()) {
            <a class="btn small" routerLink="/sakuna/relief-and-logistics/operations" [queryParams]="{ close: c.id }">{{ c.draft ? 'Put the draft away' : 'Close operation' }}</a>
          } @else if (c.archived_at !== undefined && catalogue()) {
            <!-- Archived operations (22 Dec 2026): a closed operation is put away here or on Operations, and brought back. -->
            @if (c.archived_at) {
              <button type="button" class="btn small" [disabled]="busy()" (click)="archive(c, false)">Bring back</button>
            } @else if (c.closed_at || !c.active) {
              <button type="button" class="btn small" [disabled]="busy()" (click)="archive(c, true)">Archive</button>
            }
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
      @if (archiveDone()) {
        <p class="rnote" role="status">{{ archiveDone() }}</p>
      } @else if (op()?.archived_at; as at) {
        <p class="rnote" role="note">Archived {{ day(at) }}. It is kept for the records, under Archived on Operations.</p>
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
        @if (c.sites?.length) {
          <section class="rcard" aria-labelledby="op-plan">
            <div class="rtitle"><h2 id="op-plan">Distribution plan</h2><span class="sp"></span><span class="rhint">{{ c.sites!.length }} {{ c.sites!.length === 1 ? 'barangay row' : 'barangay rows' }}</span></div>
            @if (planRows(); as list) {
              <div class="scroll-x">
                <table class="ptable">
                  <caption class="sr-only">Distribution plan against stock and requests now</caption>
                  <thead>
                    <tr>
                      <th scope="col">Barangay</th><th scope="col">From warehouse</th><th scope="col">Item</th>
                      <th scope="col" class="num">Planned</th><th scope="col" class="num">Free now</th>
                      <th scope="col" class="num">Approved, waiting</th><th scope="col" class="num">Handed out</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (r of shownPlan(); track r.id) {
                      <tr>
                        <td>{{ r.barangay }}</td><td>{{ r.warehouse }}</td><td>{{ r.item }}</td>
                        <td class="num">{{ r.planned }}</td>
                        <td class="num" [class.short]="r.short">{{ r.free }}@if (r.short) { <span class="sr-only"> (less than planned)</span> }</td>
                        <td class="num">{{ r.waiting }}</td><td class="num">{{ r.handed }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              <app-pager [total]="list.length" [(page)]="planPage" />
              @if (shortNote(); as note) {
                <p class="rnote warn" role="status">{{ note }}</p>
              }
            } @else if (planError()) {
              <p class="rnote bad" role="alert">{{ planError() }}</p>
            } @else {
              <p class="rhint" role="status">Reading the plan against the stock now…</p>
            }
          </section>
        }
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
      .ptable { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); }
      .ptable th { text-align: left; font-weight: 500; color: var(--muted); padding: var(--s-1) var(--s-2); border-bottom: 1px solid var(--line); white-space: nowrap; }
      .ptable td { padding: var(--s-2); border-bottom: 1px solid var(--line); color: var(--ink); }
      .ptable .num { white-space: nowrap; } .ptable td.short { color: var(--rose); font-weight: 500; }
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
  /** What Archive or Bring back just did, in words. */
  readonly archiveDone = signal('');
  readonly impact = signal<ReliefCloseImpact | null>(null);
  readonly impactError = signal('');
  /** Barangay names by ID, read only when the operation names its barangays. */
  readonly barangayNames = signal(new Map<string, string>());
  /** Relief stage C: New operation opens for someone who can start one (the same check as Operations' New operation). */
  readonly mayStart = computed(() => canStartRound(this.catalogue(), this.current.rows(), this.current.complete()));
  readonly plan = signal<ReliefPlanRead | null>(null);
  readonly planError = signal('');
  readonly stockNames = signal<ReliefContextInventory | null>(null);
  readonly planPage = signal(0);
  /** The plan read in words, one row per site; null until read. */
  readonly planRows = computed(() => {
    const p = this.plan(),
      inv = this.stockNames(),
      names = this.barangayNames();
    if (!p) return null;
    const planned = new Map<string, bigint>(),
      prec = (item: string) => inv?.items.find((i) => i.id === item)?.precision ?? 0;
    for (const s of p.sites) {
      const k = planKey(s.warehouse_id, s.item_id);
      planned.set(k, (planned.get(k) ?? 0n) + (toUnits(s.planned_quantity, prec(s.item_id)) ?? 0n));
    }
    return p.sites.map((s) => {
      const k = planKey(s.warehouse_id, s.item_id),
        free = toUnits(s.giveable_now, prec(s.item_id)) ?? 0n;
      return {
        id: s.id,
        barangay: names.get(s.barangay_id) ?? 'A barangay',
        warehouse: inv?.warehouses.find((w) => w.id === s.warehouse_id)?.name ?? 'A warehouse',
        warehouseId: s.warehouse_id,
        item: inv?.items.find((i) => i.id === s.item_id)?.name ?? 'An item',
        planned: s.planned_quantity + ' ' + s.unit_code,
        free: s.giveable_now + ' ' + s.unit_code,
        short: (planned.get(k) ?? 0n) > free,
        total: fromUnits(planned.get(k) ?? 0n, prec(s.item_id)) + ' ' + s.unit_code,
        waiting: s.approved_waiting,
        handed: s.handed_out_quantity ? `${s.handed_out} (${s.handed_out_quantity} ${s.unit_code})` : String(s.handed_out),
      };
    });
  });
  readonly shownPlan = computed(() => pageOf(this.planRows() ?? [], this.planPage()).rows);
  /** Stock is held on hand-out day, so a plan can come to need more than is free; said once per warehouse and item. */
  readonly shortNote = computed(() => {
    const seen = new Set<string>(),
      out: string[] = [];
    for (const r of this.planRows() ?? [])
      if (r.short && !seen.has(r.warehouseId + r.item)) {
        seen.add(r.warehouseId + r.item);
        out.push(`${r.warehouse} has ${r.free} of ${r.item} free, and the plan needs ${r.total}`);
      }
    return out.length ? out.join('; ') + '. Receive or move stock there before hand-out day.' : '';
  });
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

  /** Relief stage C: the plan against stock and requests now, with the warehouse and item names from the relief context. */
  private async readPlan(epoch: number, signal: AbortSignal) {
    this.planError.set('');
    try {
      const [plan, ctx] = await Promise.all([this.api.cyclePlan(this.id, signal), this.api.context(signal)]);
      if (epoch !== this.epoch) return;
      this.stockNames.set(ctx.inventory ?? null);
      this.plan.set(plan);
    } catch (e) {
      if (epoch === this.epoch && !signal.aborted)
        this.planError.set('The plan could not be read against the stock now. ' + describeError(e));
    }
  }
  protected day(iso: string) {
    return fmtDate(iso);
  }
  /** Puts this closed operation away (archive) or brings it back; both can be undone. */
  async archive(c: ReliefCycle, archive: boolean) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.archiveDone.set('');
    try {
      this.op.set(await this.api.archiveCycle(c.id, { client_uuid: crypto.randomUUID(), expected_version: c.version }, archive));
      this.archiveDone.set(
        archive
          ? 'Archived. It is kept for the records, under Archived on Operations.'
          : 'Brought back. It is with the current operations again.',
      );
    } catch (e) {
      this.error.set(archiveError(e) ?? describeError(e));
    } finally {
      this.busy.set(false);
    }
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
      if (c.sites?.length) void this.readPlan(epoch, controller.signal);
      if (c.barangay_ids?.length || c.sites?.length)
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
