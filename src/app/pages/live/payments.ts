import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { PAYMENT_PAIRS, readOverviewQuery, undatedNote } from '../../core/list-filters';
import { AccessService, can, canOpenRequest, canRecordPayment } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import {
  CLOSED_REQUEST,
  OR_HINT,
  OR_NUMBER,
  Payment,
  ServicesApi,
  UnpaidRequest,
  isConflict,
  isVoided,
  orNumberOk,
  orUsedText,
} from '../../core/services-api';
import { PageFrame } from '../page-frame';
import { ConfirmDialog, LIST_STYLES, ListState, noAccessText } from './live-bits';
import { Toasts } from '../../core/toast';
import { fmtDate } from '../../core/dates';
import { peso } from '../../core/money';
import { toneOf } from '../../core/status';
import { searchAsYouType } from '../../core/search-as-you-type';
import { Icon } from '../../core/ui';

/** Payments › Transactions from the server (API mode). Amounts are the server's integer centavos. */
/** Payments per page (v1.1.2 paging). */
const PAGE = 50;

@Component({
  selector: 'app-live-payments',
  imports: [PageFrame, RouterLink, ListState, ConfirmDialog, Icon],
  template: `
    <app-page-frame [tab]="tab" active="transactions" title="Transactions" [desc]="desc" [live]="true" />
    <!-- One bar per page (owner, 11 Dec 2026): Status is the bar; Method is a dropdown on its row. -->
    <div class="viewrow rise">
      <div class="segbar" role="group" aria-label="Filter by status">
        @for (s of statuses; track s) { <button type="button" class="filter" [class.on]="status() === s" [attr.aria-pressed]="status() === s" (click)="status.set(s)">{{ label(s) }}</button> }
      </div>
      <div class="vfields">
        <label class="vfield"><span>Method</span>
          <select aria-label="Filter by method" (change)="method.set($any($event.target).value)">
            @for (m of methods; track m) { <option [value]="m" [selected]="method() === m">{{ m }}</option> }
          </select>
        </label>
      </div>
    </div>
    @if (undated) { <p class="muted">{{ undated }}</p> }
    @if (notice()) { <div class="did-note" role="status">{{ notice() }}</div> }
    @if (problem()) { <div class="notice bad" role="alert">{{ problem() }}</div> }
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="tx-h" [attr.aria-busy]="loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <h2 id="tx-h" class="sr-only">Transactions</h2>
        <label class="search"><app-icon name="search" [size]="16" /><span class="sr-only">Search payments</span>
          <input type="search" maxlength="100" placeholder="Payment, request or OR no., or name" [value]="q()" (input)="search.typed($any($event.target).value)" (change)="search.now($any($event.target).value)" /></label>
        <span class="muted">{{ count() ?? items().length }} {{ (count() ?? items().length) === 1 ? 'payment' : 'payments' }}@if (scope()) { in Barangay {{ scope() }} }@if (total()) { · {{ total() }} paid on this list }</span>
      </div>
      @if (canSearchUnpaid()) { <p class="muted">To take cash for a request with no payment here, search its request no. or the resident's name.</p> }
      @if (unpaid().length) {
        <div class="scroll-x"><table style="min-width: 780px"><caption style="text-align: left; font-weight: 600">Requests not paid yet</caption>
          <thead><tr><th>Request</th><th>Resident</th><th>Service</th><th>Barangay</th><th>Method</th><th>Amount</th><th><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>@for (u of unpaid(); track u.request_id) {
            <tr>
              <td class="nw">{{ u.request_reference }}</td><td>{{ u.applicant_name }}</td><td>{{ u.type_name }}</td><td>{{ u.barangay }}</td><td>{{ u.method || 'Onsite' }}</td><td>{{ u.amount }}</td>
              <td style="text-align: right; white-space: nowrap">@if (canMark(toCollect(u))) { <button type="button" class="btn small" [disabled]="busy()" (click)="askPaid(toCollect(u))">Paid at the counter</button> }</td>
            </tr>
          }</tbody>
        </table></div>
      }
      <app-list-state [loading]="loading()" [error]="error()" [count]="items().length" what="payments" [empty]="noAccess() || (status() === 'All' && method() === 'All' && !q() ? 'No payments yet. Counter and online payments show up here.' : 'No payment matches these filters.')" (retry)="load()" />
      @if (items().length) {
        <div class="scroll-x"><table style="min-width: 780px"><caption class="sr-only">Transactions</caption>
          <thead><tr><th>Reference</th><th>Request</th><th>Service</th><th>Barangay</th><th>Method</th><th>Amount</th><th>Status</th><th>Date</th><th><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>@for (p of items(); track p.id) {
            <tr>
              <td class="nw" style="font-weight: 500; color: var(--ink)">{{ p.ref }}@if (p.or_number) { <span class="muted or">OR no. {{ p.or_number }}</span> }</td>
              <td class="nw">@if (canOpen(p)) { <a class="link" [routerLink]="['/requests', kindOf(p), p.request_id]">{{ p.request_reference }}</a> } @else { {{ p.request_reference }} }</td>
              <td>{{ serviceOf(p) }}</td><td>{{ p.barangay }}</td><td>{{ p.method }}</td>
              <td>{{ p.amount }} @if (p.refunded_centavos) { <span class="muted"> · {{ cash(p.refunded_centavos) }} refunded</span> }</td>
              <td><span [class]="'pill tone-' + tone(p.status)">{{ label(p.status) }}</span></td>
              <td class="nw">{{ date(p.paid_at || p.created_at) }}</td>
              <td style="text-align: right; white-space: nowrap">
                @if (p.status === 'pending' && p.provider === 'counter') {
                  @if (requestClosed(p)) { <span class="muted who">The request is {{ p.request_status!.toLowerCase() }}, so nothing is collected.</span> }
                  @else if (canMark(p)) { <button type="button" class="btn small" [disabled]="busy()" (click)="askPaid(p)">Mark paid</button> }
                  @else { <span class="muted who">{{ whoRecords(p) }}</span> }
                }
                @if (cashInstead(p) && canMark(p)) { <button type="button" class="btn small" [disabled]="busy()" (click)="askPaid(p)">Paid at the counter</button> }
                @if (voided(p)) { <span class="muted who">Not collected: the request closed before it was paid.</span> }
                @if (p.refund_due) { <span class="pill tone-gold due" [attr.title]="whyRefund(p, items()) + ' Refund the resident.'">Refund due</span> }
                @if (p.status === 'paid' && canRefundRow(p)) { <button type="button" class="btn small danger" [disabled]="busy()" (click)="openRefund(p)">Refund</button> }
              </td>
            </tr>
          }</tbody>
        </table></div>
      }
      <!-- Also with no row shown: on an older server the search and To refund are filtered here, so the next page can hold a match. -->
      @if (next()) { <div class="wrap" style="justify-content: center"><button type="button" class="btn" [disabled]="loading()" (click)="more()">{{ loading() ? 'Loading…' : 'Show more payments' }}</button></div> }
      <p class="muted">No real money is charged online yet.</p>
    </section>
    @if (confirming(); as p) {
      <app-confirm-dialog [title]="cashInstead(p) ? 'Record ' + p.request_reference + ' as paid at the counter?' : 'Mark ' + p.ref + ' paid?'" confirmLabel="Mark paid" [busy]="busy()" [disabled]="!orOk()" (confirm)="markPaid(p)" (cancel)="confirming.set(null)">
        @if (cashInstead(p) && p.method !== 'Onsite') { <p>The resident chose {{ p.method }} in the app but is paying in cash instead.</p> }
        <p>{{ p.amount }} {{ p.method === 'Onsite' || cashInstead(p) ? 'in cash' : 'by ' + p.method + ' at the counter' }} for {{ p.request_reference }}, {{ serviceOf(p) }}, Barangay {{ p.barangay }}.</p>
        <p>Mark it paid only once the money is in hand. The resident's receipt is issued straight away; only a refund undoes it.</p>
        <!-- Kim, 25 Dec 2026: the paper receipt's number goes on the resident's receipt in the app. -->
        <label class="field full">{{ OR_NUMBER.label }}<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" [attr.maxlength]="OR_NUMBER.max" autocomplete="off" [attr.aria-invalid]="orProblem() ? 'true' : null" aria-describedby="or-hint or-need or-used" [value]="orNumber()" (input)="orNumber.set($any($event.target).value); orProblem.set('')" /></label>
        @if (orProblem()) { <p class="notice bad" id="or-used" role="alert">{{ orProblem() }}</p> }
        <p class="hint" id="or-hint">{{ OR_HINT }}</p>
        <p class="hint" id="or-need" [class.short]="!orOk()">{{ orNeed() }}</p>
      </app-confirm-dialog>
    }
    @if (refunding(); as p) {
      <app-confirm-dialog [title]="'Refund ' + p.amount + '?'" confirmLabel="Refund" [danger]="true" [busy]="busy()" [disabled]="reason().trim().length < 5" (confirm)="refund(p)" (cancel)="refunding.set(null)">
        @if (p.refund_due) { <p>{{ p.ref }} for {{ p.request_reference }}. {{ refundBody(p) }}</p> }
        @else { <p>{{ p.ref }} for {{ p.request_reference }}. {{ fullRefundBody(p) }}</p> }
        <label class="field full">Why is it refunded?<span class="req-mark" aria-hidden="true">*</span><textarea rows="3" maxlength="500" aria-required="true" aria-describedby="refund-reason-h" [value]="reason()" (input)="reason.set($any($event.target).value)" placeholder="Recorded on the wrong request."></textarea></label>
        <!-- E2E 24 Dec 2026, bug 10: say why Refund stays off. -->
        <p class="hint" id="refund-reason-h" [class.short]="reason().trim().length < 5">{{ reasonHint() }}</p>
      </app-confirm-dialog>
    }
  `,
  styles:
    LIST_STYLES +
    `.notice.bad { background: var(--rose-50); color: var(--rose); } .who { white-space: normal; display: inline-block; max-width: 220px; text-align: right; } .or { display: block; font-weight: 400; } .due { margin-right: var(--s-1); } td.nw { white-space: nowrap; }
    .field.full { display: flex; flex-direction: column; gap: var(--s-1); width: 100%; font-size: var(--fs-sm); color: var(--slate); } .field.full textarea, .field.full input { width: 100%; box-sizing: border-box; resize: vertical; }
    .field.full input { min-height: var(--ctl); padding: 0 var(--s-3); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); color: var(--ink); font-size: var(--fs-md); }
    .hint { margin: calc(-1 * var(--s-1)) 0 0; font-size: var(--fs-xs); color: var(--muted); } .hint.short { color: var(--slate); }`,
})
export class LivePayments {
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly api = inject(ServicesApi);
  protected readonly tab = tabByKey('payments')!;
  protected readonly desc = pageFor('payments', 'transactions')?.desc ?? 'Every payment for a request.';
  protected readonly methods = ['All', 'Onsite', 'GCash', 'Maya'];
  /** §9: status, method and barangay from an overview tile's link. */
  private readonly fromOverview = readOverviewQuery(inject(ActivatedRoute), this.access, 'payments');
  protected readonly undated = undatedNote(this.fromOverview);
  /** The states, and the pair of them an overview card opened this list with ("Failed or expired"). */
  protected readonly statuses = [
    ...['All', 'pending', 'paid', 'refund_due', 'refunded', 'failed', 'expired'],
    ...Object.keys(PAYMENT_PAIRS).filter((p) => p === this.fromOverview.status),
  ];
  protected readonly status = signal(this.statuses.includes(this.fromOverview.status) ? this.fromOverview.status : 'All');
  protected readonly method = signal(this.methods.includes(this.fromOverview.method) ? this.fromOverview.method : 'All');
  /** Payment, request or Official Receipt no., or the resident's name; asked of the server once typing pauses. */
  protected readonly q = signal('');
  protected readonly search = searchAsYouType((v) => this.q.set(v.trim()));
  private readonly rows = signal<Payment[]>([]);
  /** The server's paid total of the whole filtered list; null on an older server, which also ignores the search and To refund. */
  private readonly paidCentavos = signal<number | null>(null);
  /** Found by the search: requests to collect that have no payment row yet (PAY-01). Null on an older server. */
  private readonly unpaidFound = signal<UnpaidRequest[] | null>(null);
  protected readonly unpaid = computed(() => this.unpaidFound() ?? []);
  protected readonly canSearchUnpaid = computed(() => {
    const me = this.access.current();
    const all = this.status() === 'All' || this.status() === 'pending';
    return !!me && this.unpaidFound() !== null && all && !this.q() && canRecordPayment(me, { handledBy: 'barangay' });
  });
  /** The rows shown: as the server filtered them, or filtered here from the rows read when it is an older one. */
  protected readonly items = computed(() => {
    if (this.paidCentavos() !== null) return this.rows();
    const words = this.q().toLowerCase().split(/\s+/).filter(Boolean);
    return this.rows().filter((p) => {
      const text = [p.ref, p.or_number, p.request_reference, this.serviceOf(p)].join(' ').toLowerCase();
      return (this.status() !== 'refund_due' || !!p.refund_due) && words.every((w) => text.includes(w));
    });
  });
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  protected readonly busy = signal(false);
  protected readonly refunding = signal<Payment | null>(null);
  /** The payment whose Mark paid waits for its confirmation. */
  protected readonly confirming = signal<Payment | null>(null);
  /** Mark paid: the Official Receipt no., and why the button is off until it is filled. */
  protected readonly orNumber = signal('');
  protected readonly orOk = computed(() => orNumberOk(this.orNumber()));
  /** Said beside the field when the number is already on another payment (409 OR_NUMBER_USED). */
  protected readonly orProblem = signal('');
  protected readonly OR_NUMBER = OR_NUMBER;
  protected readonly OR_HINT = OR_HINT;
  protected readonly orNeed = computed(() => {
    const n = this.orNumber().trim().length;
    return `Required, ${OR_NUMBER.min} to ${OR_NUMBER.max} characters` + (this.orOk() ? '.' : ` (now ${n}).`);
  });
  /** Service names by catalogue item ("Live Birth copy" → "Certificate of Live Birth (Certified Copy)"). */
  private readonly names = signal<ReadonlyMap<string, string>>(new Map());
  /** v1.1.2: the server's total for the filtered list, and the cursor of the next page. */
  protected readonly count = signal<number | null>(null);
  protected readonly next = signal<string | null>(null);
  /** The top bar's barangay, sent to the server (v1.1.2; outside the person's scope it answers 403). */
  protected readonly scope = computed(() => (this.access.scopeFilter() === 'ALL' ? '' : this.access.scopeFilter()));
  protected readonly reason = signal('');
  /** Under the refund reason: the server needs 5 to 500 characters, and Refund stays off until then. */
  protected readonly reasonHint = computed(() => {
    const n = this.reason().trim().length;
    return n < 5 ? `Required, at least 5 characters (now ${n}).` : 'Required, at least 5 characters.';
  });
  protected readonly canRefund = computed(() => {
    const me = this.access.current();
    return !!me && can(me, 'payments', 'Transactions', 'Refund');
  });
  protected readonly total = computed(() => {
    const c =
      this.paidCentavos() ??
      this.items()
        .filter((p) => p.status === 'paid')
        .reduce((n, p) => n + p.amount_centavos - p.refunded_centavos, 0);
    return c ? peso(c) : '';
  });

  /** The filters a link opened this page with (`?q=`, for one payment), until staff change them. */
  private asked: string | null = null;
  private readonly filters = computed(() => JSON.stringify([this.q(), this.status(), this.method()]));

  constructor() {
    // A payment found with the search at the top opens here already searched (`?q=PAY-…`, dash-07).
    const route = inject(ActivatedRoute),
      router = inject(Router);
    route.queryParamMap?.pipe(takeUntilDestroyed()).subscribe((m) => {
      const q = m.get('q');
      this.asked = null;
      if (q === null) return;
      this.q.set(q.trim());
      // Also when this page is already open with other filters on: they must not hide the payment asked for.
      const asked = (all: string[], v: string | null) => (v && all.includes(v) ? v : 'All');
      this.status.set(asked(this.statuses, m.get('status')));
      this.method.set(asked(this.methods, m.get('method')));
      this.asked = this.filters();
    });
    // The row carries the item; the catalogue names it as residents see it. Without the catalogue the item stays.
    Promise.resolve()
      .then(() => this.api.catalogue())
      .then(
        (c) => this.names.set(new Map([...c.dokyu, ...c.tulong].map((x) => [x.item, x.name]))),
        () => undefined,
      );
    // Once staff change a filter, the address stops naming that payment, so opening it again works.
    effect(() => {
      const now = this.filters();
      if (this.asked === null || now === this.asked) return;
      this.asked = null;
      void router.navigate([], { relativeTo: route, queryParams: {}, replaceUrl: true });
    });
    effect(() => {
      this.status();
      this.method();
      this.q();
      this.scope();
      this.access.current();
      untracked(() => void this.load());
    });
  }

  protected readonly noAccess = signal('');
  /** Goes up with every read, so an answer for an older filter, barangay or page is left out (as in dokyu-pickup.ts). */
  private readSeq = 0;

  async load(cursor: string | null = null) {
    const seq = ++this.readSeq,
      toRefund = this.status() === 'refund_due',
      filtered = toRefund || !!this.q();
    this.loading.set(true);
    this.error.set('');
    this.noAccess.set('');
    try {
      const pair = PAYMENT_PAIRS[this.status()];
      const query = {
        status: this.status() === 'All' ? undefined : toRefund ? 'paid' : this.status(),
        refund_due: toRefund || undefined,
        q: this.q() || undefined,
        method: this.method() === 'All' ? undefined : this.method(),
        barangay: this.scope() || undefined,
        limit: PAGE,
        cursor: cursor ?? undefined,
      };
      const r = await (pair ? this.both(pair, query) : this.api.payments(query));
      if (seq !== this.readSeq) return;
      const byServer = typeof r.paid_centavos === 'number';
      this.rows.update((all) => {
        const now = cursor ? [...all, ...r.items.filter((x) => !all.some((y) => y.id === x.id))] : r.items;
        // Two lists put together: the next page of one goes between the rows of the other (26 Dec 2026).
        return pair ? [...now].sort((a, b) => b.created_at.localeCompare(a.created_at)) : now;
      });
      this.paidCentavos.set(byServer ? r.paid_centavos! : null);
      if (!cursor) this.unpaidFound.set(r.unpaid_requests ?? null);
      this.count.set(typeof r.total === 'number' && (byServer || !filtered) ? r.total : null);
      this.next.set(r.next_cursor ?? null);
    } catch (e) {
      if (seq !== this.readSeq) return;
      if (!cursor) {
        this.rows.set([]);
        this.unpaidFound.set(null);
        this.paidCentavos.set(null);
      }
      // v1.1.2+: a top-bar barangay outside the person's scope answers 403 OUT_OF_SCOPE; say so plainly, not as an error.
      if (e instanceof ApiError && e.code === 'OUT_OF_SCOPE') this.noAccess.set(noAccessText(this.scope(), 'payments'));
      else this.error.set(describeError(e));
    } finally {
      if (seq === this.readSeq) this.loading.set(false);
    }
  }

  /**
   * The server lists one state at a time, so a pair is read as two lists put together, newest first. The cursor holds where
   * each list is (null once it ended) and its totals.
   */
  private async both(pair: readonly string[], q: Parameters<ServicesApi['payments']>[0] & { cursor?: string }) {
    type Part = { status: string; cursor?: string | null; total?: number; paid?: number };
    const at: Part[] = q.cursor ? JSON.parse(q.cursor) : pair.map((status) => ({ status }));
    const reads = await Promise.all(
      at.map((p) => (p.cursor === null ? null : this.api.payments({ ...q, status: p.status, cursor: p.cursor }))),
    );
    const now = at.map((p, i): Part => {
      const r = reads[i];
      return r ? { status: p.status, cursor: r.next_cursor ?? null, total: r.total, paid: r.paid_centavos } : p;
    });
    const sum = (k: 'total' | 'paid') => (now.every((p) => typeof p[k] === 'number') ? now.reduce((n, p) => n + p[k]!, 0) : undefined);
    return {
      items: reads.flatMap((r) => r?.items ?? []).sort((a, b) => b.created_at.localeCompare(a.created_at)),
      total: sum('total'),
      paid_centavos: sum('paid'),
      unpaid_requests: reads[0]?.unpaid_requests,
      next_cursor: now.some((p) => p.cursor !== null) ? JSON.stringify(now) : null,
    };
  }

  protected more() {
    const c = this.next();
    if (c) void this.load(c);
  }

  /**
   * Counter payments: the cashier roles only, at the fee's level (the server's rule, E2E2-02). A 403
   * CASHIER_ROLE_REQUIRED hides every Mark paid; a 403 WRONG_LEVEL hides it on that payment.
   */
  protected readonly cashierRefused = signal(false);
  protected readonly levelRefused = signal<ReadonlySet<string>>(new Set());
  protected canMark(p: Payment) {
    const me = this.access.current();
    return (
      !!me &&
      !this.cashierRefused() &&
      !this.levelRefused().has(p.id) &&
      canRecordPayment(me, { handledBy: p.handled_by ?? null, barangay: p.barangay })
    );
  }
  /**
   * PAY-01: a GCash or Maya payment still waiting, on an open request. The server lets the cashier take cash for it
   * instead (POST /staff/requests/{id}/payment), though the Treasurer may not open the request itself.
   */
  protected cashInstead(p: Payment) {
    return p.status === 'pending' && p.provider !== 'counter' && !this.requestClosed(p);
  }
  /** A request with no payment row, as the Mark paid window reads one: cash is recorded on the request itself. */
  protected toCollect(u: UnpaidRequest): Payment {
    return {
      ...u,
      id: 'request:' + u.request_id,
      ref: u.request_reference,
      method: u.method || 'Onsite',
      provider: '',
      status: 'pending',
      paid_at: null,
      refunded_centavos: 0,
      created_at: '',
      refunds: [],
      version: 0,
    } as Payment;
  }
  /** Who takes a counter payment the person cannot record. */
  protected whoRecords(p: Payment) {
    if (p.handled_by === 'barangay') return "The Barangay Treasurer or the Municipal Treasurer's Office records it.";
    if (p.handled_by === 'lgu' || p.handled_by === 'municipal') return "The Municipal Treasurer's Office records it.";
    return "The Treasurer's office for this fee records it.";
  }
  /** The payment the receipt number was typed for: after a failed Mark paid it is still there for that one, never for another. */
  private orFor = '';
  protected askPaid(p: Payment) {
    if (this.orFor !== p.id) this.orNumber.set('');
    this.orFor = p.id;
    this.orProblem.set('');
    this.confirming.set(p);
  }
  /** The payment being marked, so a WRONG_LEVEL refusal hides Mark paid on that row only. */
  private pendingId: string | null = null;
  private pendingAction: 'mark' | 'refund' = 'mark';
  protected markPaid(p: Payment) {
    if (this.busy() || !this.canMark(p) || this.requestClosed(p) || !this.orOk()) return;
    const or = this.orNumber().trim();
    this.pendingId = p.id;
    this.pendingAction = 'mark';
    if (this.cashInstead(p))
      void this.write(
        async () => {
          await this.api.pay(p.request_id, 'Onsite', or);
          return p;
        },
        p.request_reference + ' marked paid at the counter. The request has its receipt.',
        true,
      );
    else void this.write(() => this.api.markPaid(p.id, or), p.ref + ' marked paid. The request has its receipt.');
  }
  /** The request this payment is for has closed (BE-11 `request_status`): it takes no payment, so Mark paid is not offered. */
  protected requestClosed(p: Payment) {
    return !!p.request_status && CLOSED_REQUEST.has(p.request_status);
  }
  /** The link to the request shows only for someone who can open that request (its queue, View on its item, its barangay). */
  protected canOpen(p: Payment) {
    const me = this.access.current();
    return !!me && canOpenRequest(me, this.kindOf(p), p.item, p.barangay);
  }
  protected serviceOf(p: Payment) {
    return p.service_name || this.names().get(p.item) || p.item;
  }
  /** A pending payment voided when its request closed (BE-11): its status stays Expired; the row says why. */
  protected voided(p: Payment) {
    return isVoided(p);
  }
  /**
   * Refunds need Refund on Transactions and, like Mark paid, the cashier rule at the fee's level (the server runs the
   * same check, `assertCashierFor`), so a refused level or role hides it the same way.
   */
  protected canRefundRow(p: Payment) {
    const me = this.access.current();
    return (
      this.canRefund() &&
      !!me &&
      !this.cashierRefused() &&
      !this.levelRefused().has(p.id) &&
      canRecordPayment(me, { handledBy: p.handled_by ?? null, barangay: p.barangay })
    );
  }
  /** The request's payments, read when its Refund window opens; null until read, or when they could not all be read. */
  protected readonly siblings = signal<Payment[] | null>(null);
  protected openRefund(p: Payment) {
    this.reason.set('');
    this.siblings.set(null);
    this.refunding.set(p);
    const all = this.status() === 'All' && this.method() === 'All' && !this.q() && !this.scope() && !this.next();
    if (all) this.siblings.set(this.rows());
    else void this.readSiblings(p);
  }
  private async readSiblings(p: Payment) {
    try {
      const r = await this.api.payments({ q: p.request_reference, limit: PAGE });
      // An older server ignores the search, so a longer list may leave some out.
      if (this.refunding()?.id === p.id && !r.next_cursor) this.siblings.set(r.items);
    } catch {
      // The window then says only what holds either way.
    }
  }
  /** Why the money is due back: the request closed undelivered, or another payment pays the fee, or none does yet (PAY-04). */
  protected whyRefund(p: Payment, rows: Payment[], all = false) {
    const closed = p.request_status === 'Cancelled' || p.request_status === 'Rejected';
    if (closed || !p.request_status) return 'The request is ' + (p.request_status || 'closed').toLowerCase() + '.';
    // The payment the request's receipt names is the paid one that is not due back.
    const covers = rows.find((x) => this.sameRequest(x, p) && x.refund_due === false);
    // An old amount paid before the fee was corrected is not the same fee paid twice.
    if (covers)
      return covers.amount_centavos === p.amount_centavos ? 'This fee was paid twice.' : 'Another payment already pays the current fee.';
    // A payment of the same amount as the one still to be paid would cover the fee, so its amount is not the reason.
    const same = rows.some((x) => x.request_id === p.request_id && x.status === 'pending' && x.amount_centavos === p.amount_centavos);
    return all && !same ? 'This payment does not cover the current fee.' : 'This payment is not the one that pays the current fee.';
  }
  private sameRequest(x: Payment, p: Payment) {
    return x.id !== p.id && x.request_id === p.request_id && x.status === 'paid';
  }
  protected refundBody(p: Payment) {
    const all = this.siblings();
    return this.whyRefund(p, all ?? this.items(), !!all).replace(/\.$/, '') + ', so the resident gets this money back.';
  }
  /** Refunding the payment that pays the fee: the receipt moves to another payment of the same fee when there is one. */
  protected fullRefundBody(p: Payment) {
    const all = this.siblings();
    const other = (all ?? this.items()).find(
      (x) => this.sameRequest(x, p) && !x.refunded_centavos && x.amount_centavos === p.amount_centavos,
    );
    if (other && !this.requestClosed(p)) return other.ref + ' also pays this fee, so the request stays paid.';
    const again = 'the resident has to pay again before the document can be released.';
    return all
      ? 'A full refund before release cancels the receipt, so ' + again
      : 'A full refund before release cancels the receipt. Unless another payment covers the fee, ' + again;
  }
  protected refund(p: Payment) {
    // A quick second click must not send the refund again.
    if (this.busy() || !this.canRefundRow(p) || this.reason().trim().length < 5) return;
    this.pendingId = p.id;
    this.pendingAction = 'refund';
    void this.write(() => this.api.refund(p.id, this.reason().trim()), p.ref + ' refunded.');
  }

  /** `reload`: the write made another payment, so the list is always read again. */
  private async write(run: () => Promise<Payment>, done: string, reload = false) {
    this.busy.set(true);
    this.notice.set('');
    this.problem.set('');
    try {
      const saved = await run();
      this.rows.update((all) => all.map((x) => (x.id === saved.id ? { ...x, ...saved } : x)));
      this.refunding.set(null);
      this.confirming.set(null);
      this.notice.set(done);
      this.toasts.success(done);
      // The server's paid total changes, and a counter refund can open a new pending payment: read the list again.
      // An older server sends no total: it is added up from the rows shown, so a payment marked paid needs no new read.
      if (reload || this.pendingAction === 'refund' || this.paidCentavos() !== null) await this.load();
    } catch (e) {
      const used = orUsedText(e);
      if (used && this.confirming()) return this.orProblem.set(used);
      this.refunding.set(null);
      this.confirming.set(null);
      if (e instanceof ApiError && e.code === 'CASHIER_ROLE_REQUIRED') this.cashierRefused.set(true);
      if (e instanceof ApiError && e.code === 'WRONG_LEVEL') {
        if (this.pendingId) this.levelRefused.update((s) => new Set([...s, this.pendingId!]));
        this.failed(
          this.pendingAction === 'refund'
            ? "This fee was paid at the Municipal Treasurer's Office, so it cannot be refunded at the barangay."
            : "This fee is paid at the Municipal Treasurer's Office, so it cannot be recorded at the barangay.",
        );
        return;
      }
      if (e instanceof ApiError && e.code === 'CASHIER_ROLE_REQUIRED') {
        this.failed(
          this.pendingAction === 'refund'
            ? "Only the Municipal Treasurer's Office gives refunds. Ask a cashier to refund it."
            : "Only the Municipal Treasurer's Office records payments. Ask a cashier to record it.",
        );
        return;
      }
      const said = describeError(e).replace(/([^.!?])$/, '$1.');
      this.failed(
        isConflict(e)
          ? 'Someone else changed this payment. The list has been reloaded.'
          : said + (e instanceof ApiError && e.status === 409 ? ' The list has been reloaded.' : ''),
      );
      if (isConflict(e) || (e instanceof ApiError && e.status === 409)) await this.load();
    } finally {
      this.busy.set(false);
    }
  }

  /** Why it didn't go through: above the table, and as a toast, because the row can be far below that line. */
  private failed(why: string) {
    this.problem.set(why);
    this.toasts.error(why);
  }

  protected date = fmtDate;
  protected tone = toneOf;
  protected cash = peso;
  protected label(s: string) {
    if (s === 'refund_due') return 'To refund';
    return s.charAt(0).toUpperCase() + s.slice(1).replaceAll('-', ' ');
  }
  /** Payments are for Dokyu requests (Tulong never charges). */
  protected kindOf(_p: Payment) {
    return 'dokyu';
  }
}
