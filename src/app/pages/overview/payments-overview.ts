import { Component, computed, inject } from '@angular/core';
import { serverSummary } from '../../core/overview';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { Kpi, changeInWords, pesoWhole, rowRuns, figuresOf, formatCount, isAre, kpi, plural, sentence, stateOf, summaryOf } from '../../core/overview';
import { PaymentRow, PeopleAnalyticsApi, paymentWord } from '../../core/people-analytics-api';
import { manilaDate } from '../../core/residents-api';
import { previous } from '../../core/sakuna-analytics-api';
import { peso, requestTone } from '../../core/services-api';
import { BarList } from '../live/sakuna-charts';
import { OverviewBlock } from './overview-block';
import { OverviewController, phoneWidth, sourceFrom, stateFrom } from './overview-controller';
import { OverviewFrame } from './overview-frame';

const METHODS = ['GCash', 'Maya', 'Onsite'];
const time = (iso: string | null) => (iso ? new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }).format(new Date(iso)) : 'Not recorded');

/**
 * Payments overview (DB-33, OVERVIEW-SPEC §7.5) from `payment-analytics`, with the "Test payments only" bar (Q-20).
 * Only what the system stores: GCash, Maya and Onsite; pending (a checkout started, not yet paid), paid, failed,
 * expired, refunded; and the provider reconciliation. No bank transfer, deposits, treasury confirmation, "Confirm"
 * action or payer name. Status words are the stored ones, capitalised as the Transactions page shows them (Q-05).
 */
@Component({
  selector: 'app-payments-overview',
  imports: [OverviewFrame, OverviewBlock, BarList, RouterLink],
  template: `
    <app-overview-frame section="payments" [ctl]="ctl" [kpis]="kpis()" [summary]="summary()" [allTest]="allTest()" [generated]="[r.data()?.generated_at]" [testPayments]="testOnly()" [sectionFilter]="methodFilter">
      @if (rows()[0].show) {
      <app-overview-block heading="Problems" subject="Payment figures" [state]="problemState()" [source]="states()" [error]="r.error()" (retry)="r.retry()"
        caption="Payments started in this range, and the reconciled days" [emptyText]="problemsEmpty()" [notes]="problemNotes()">
        <ul class="probs">
          @for (p of problems(); track p.label) {
            <li>@if (p.link) { <a class="prob" [routerLink]="p.link.path" [queryParams]="p.link.query ?? null"><span>{{ p.label }}</span><b>{{ p.value }}</b></a> } @else { <span class="prob"><span>{{ p.label }}</span><b>{{ p.value }}</b></span> }</li>
          }
        </ul>
      </app-overview-block>

      <app-overview-block heading="By method" subject="Payment figures" [state]="collectState()" [source]="coll()" [error]="r.error()" (retry)="r.retry()"
        caption="Paid in this range, net of refunds" emptyText="No payments in this range.">
        <app-bar-list caption="Collected" unit="net" [rows]="methodRows()" [limit]="3" />
      </app-overview-block>
      } @else if (rows()[0].note) { <p class="muted rowfold">{{ rows()[0].note }}</p> }

      @if (rows()[1].show) {
      <app-overview-block heading="By service" subject="Payment figures" [state]="collectState()" [source]="coll()" [error]="r.error()" (retry)="r.retry()"
        caption="Paid in this range, net of refunds" emptyText="No payments in this range.">
        <app-bar-list caption="Collected" unit="net" [rows]="serviceRows()" [limit]="8" />
      </app-overview-block>

      <app-overview-block heading="Reconciliation" subject="Reconciliation figures" [state]="reconState()" [source]="recon()" [error]="r.error()" (retry)="r.retry()"
        caption="Days reconciled with the payment provider in this range" emptyText="No reconciliation recorded in this range." [link]="reconLink()">
        @if (rc(); as x) {
          <dl class="kv">
            <div><dt>Days reconciled</dt><dd>{{ x.days_reconciled }} of {{ x.days_in_range }}</dd></div>
            <div><dt>Matched with the provider's records</dt><dd>{{ x.matched }}</dd></div>
            <div><dt>Discrepancies</dt><dd>{{ x.discrepancies }}</dd></div>
          </dl>
        }
      </app-overview-block>
      } @else if (rows()[1].note) { <p class="muted rowfold">{{ rows()[1].note }}</p> }

      @if (rows()[2].show) {
      <app-overview-block heading="Recent payments" subject="Recent payments" [state]="recentState()" [source]="coll()" [error]="r.error()" (retry)="r.retry()" [wide]="true"
        caption="Newest paid first · request reference, no payer name" emptyText="No payments in this range." [link]="txLink()">
        <div class="scroll-x"><table class="as-cards">
          <thead><tr><th>Time</th><th>Payment ref</th><th>Request ref</th><th>For</th><th>Method</th><th>Amount</th><th>Status</th></tr></thead>
          <tbody>@for (p of recent(); track p.ref) {
            <tr><td>{{ when(p.paid_at || p.created_at) }}</td><td data-label="Payment ref">{{ p.ref }}</td><td data-label="Request ref">{{ p.request_ref }}</td><td data-label="For">{{ p.item }}</td>
              <td data-label="Method">{{ p.method }}</td><td data-label="Amount">{{ cash(p.amount_centavos) }}</td><td data-label="Status"><span [class]="'pill tone-' + tone(p.status)">{{ word(p.status) }}</span></td></tr>
          }</tbody>
        </table></div>
      </app-overview-block>
      } @else if (rows()[2].note) { <p class="muted rowfold">{{ rows()[2].note }}</p> }

      @if (rows()[3].show) {
      <app-overview-block heading="Pending, oldest first" subject="Pending payments" [state]="pendingState()" [source]="pend()" [error]="r.error()" (retry)="r.retry()" [wide]="true"
        caption="Checkout started, not yet paid. Nothing here waits for the treasury." emptyText="No payment is pending.">
        <div class="scroll-x"><table class="as-cards">
          <thead><tr><th>Payment ref</th><th>Request ref</th><th>Method</th><th>Started</th><th>Amount</th></tr></thead>
          <tbody>@for (p of pendingRows(); track p.ref) {
            <tr><td>{{ p.ref }}</td><td data-label="Request ref">{{ p.request_ref }}</td><td data-label="Method">{{ p.method }}</td><td data-label="Started">{{ when(p.created_at) }}</td><td data-label="Amount">{{ cash(p.amount_centavos) }}</td></tr>
          }</tbody>
        </table></div>
      </app-overview-block>
      } @else if (rows()[3].note) { <p class="muted rowfold">{{ rows()[3].note }}</p> }
    </app-overview-frame>
  `,
  styles: `
    :host { display: block; } td { font-variant-numeric: tabular-nums; } .rowfold { grid-column: 1 / -1; }
    .probs { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s-2); grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr)); }
    .probs li { display: flex; border-radius: var(--r-md); border: 1px solid var(--line); font-size: var(--fs-sm); }
    .prob { flex: 1; display: flex; flex-direction: column; gap: var(--s-0); min-height: var(--ctl-lg); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); color: var(--ink); text-decoration: none; } a.prob span { color: var(--brand-700); text-decoration: underline; } a.prob:hover { background: var(--brand-wash); }
    .probs b { font-size: var(--fs-xl); font-weight: 600; font-variant-numeric: tabular-nums; }
  `,
})
export class PaymentsOverview {
  private readonly api = inject(PeopleAnalyticsApi);
  private readonly access = inject(AccessService);
  readonly ctl = new OverviewController('payments', { apiSectionKey: 'method', sectionValues: () => METHODS });
  /** v0.7: the stored methods; reconciliation covers every method together, so it reads "not by method" then. */
  protected readonly methodFilter = { label: 'Method', all: 'All methods', options: METHODS.map((m) => ({ value: m, label: m })) };
  // QA2-04: a reply without the figures the page reads is the blocks' error state.
  readonly r = this.ctl.reader((q, s) => this.api.payments(q, s), {
    collections: { payments: 'number', net_centavos: 'number', refunded_centavos: 'number', by_method: 'array', by_service: 'array', recent: 'array' },
    states: { 'problems.failed': 'number', 'problems.expired': 'number', 'problems.refunded': 'number' },
    pending: { pending: 'number', oldest: 'array' },
    reconciliation: { days_reconciled: 'number', days_in_range: 'number', matched: 'number', discrepancies: 'number' },
  });
  private readonly phone = phoneWidth();
  protected readonly cash = peso;
  protected readonly tone = requestTone;
  protected readonly word = paymentWord;
  protected readonly when = time;

  readonly coll = computed(() => sourceFrom(this.r, (d) => d.collections));
  readonly states = computed(() => sourceFrom(this.r, (d) => d.states));
  readonly pend = computed(() => sourceFrom(this.r, (d) => d.pending));
  readonly recon = computed(() => sourceFrom(this.r, (d) => d.reconciliation));
  protected readonly rc = computed(() => figuresOf(this.recon()));
  readonly collectState = computed(() => stateFrom(this.r, this.coll(), (d) => d.payments === 0));
  readonly recentState = computed(() => stateFrom(this.r, this.coll(), (d) => d.recent.length === 0));
  readonly pendingState = computed(() => stateFrom(this.r, this.pend(), (d) => d.pending === 0));
  readonly reconState = computed(() => stateFrom(this.r, this.recon(), (d) => d.days_reconciled === 0));
  /** QA2-01: a denied reconciliation is never "no discrepancies", in words either. */
  protected readonly problemsEmpty = computed(() => (this.rc() ? 'No failed, expired or refunded payments, and no discrepancies, in this range.' : 'No failed, expired or refunded payments in this range.'));
  protected readonly problemNotes = computed(() => (this.rc() || !this.recon() ? [] : [this.recon()!.status === 'denied' ? 'Reconciliation discrepancies are not in your access.' : this.recon()!.reasons.includes('NOT_BY_METHOD') ? 'Reconciliation discrepancies are not counted for one method.' : 'Reconciliation discrepancies could not be read.']));
  readonly problemState = computed(() => {
    const s = stateFrom(this.r, this.states());
    const p = figuresOf(this.states())?.problems, rc = this.rc();
    if (s !== 'ok' && s !== 'empty' && s !== 'partial') return s;
    const none = !!p && p.failed + p.expired + p.refunded === 0 && (!rc || rc.discrepancies === 0);
    return none ? 'empty' : s === 'partial' ? 'partial' : 'ok';
  });
  /** The bar shows whenever the server says every figure is a test payment (Q-20). */
  readonly testOnly = computed(() => { const d = this.r.data(); return !d || d.test_payments_only === true || !!d.test_data_reasons?.includes('MOCK_PAYMENTS'); });

  private readonly links = computed(() => {
    const me = this.access.current(), f = this.ctl.filters();
    const tx = canOpenSub(me, 'payments', 'transactions');
    const q = (status?: string) => ({ path: '/payments/transactions', query: { from: f.from, to: f.to, ...(f.barangay ? { barangay: f.barangay } : {}), ...(status ? { status } : {}) } });
    const recon: { path: string; query?: Record<string, string> } | null = canOpenSub(me, 'payments', 'reconciliation') ? { path: '/payments/reconciliation' } : null;
    return { tx: tx ? q : null, recon };
  });
  protected readonly txLink = computed(() => (this.links().tx ? { label: 'Open Transactions', ...this.links().tx!('paid') } : null));
  protected readonly reconLink = computed(() => (this.links().recon ? { label: 'Open Reconciliation', path: '/payments/reconciliation' } : null));

  readonly kpis = computed<Kpi[]>(() => {
    const a = this.r.data(), w = this.ctl.words(), e = this.r.error() ? 'x' : '', l = this.links();
    const c = figuresOf(this.coll()), s = figuresOf(this.states());
    const ch = (v: number | undefined, block: string, path: string, kind: 'count' | 'peso' = 'count') => (v === undefined ? null : changeInWords(v, previous(a, block, path), { kind, words: w }));
    return [
      kpi('collected', 'Collected', this.coll(), { error: e, value: (d) => d.net_centavos, format: pesoWhole, sub: () => 'Paid, net of refunds, in range', change: ch(c?.net_centavos, 'collections', 'net_centavos', 'peso'), link: l.tx?.('paid') ?? null }),
      kpi('payments', 'Payments', this.coll(), { error: e, value: (d) => d.payments, sub: () => 'Paid in range', change: ch(c?.payments, 'collections', 'payments'), link: l.tx?.('paid') ?? null }),
      kpi('pending', 'Pending', this.pend(), { error: e, value: (d) => d.pending, sub: () => 'Checkout started, not yet paid', link: l.tx ? { path: '/payments/transactions', query: { status: 'pending', ...(this.ctl.filters().barangay ? { barangay: this.ctl.filters().barangay } : {}) } } : null }),
      kpi('failed', 'Failed', this.states(), { error: e, value: (d) => d.problems.failed, sub: () => 'Started in range', change: ch(s?.problems.failed, 'states', 'problems.failed'), link: l.tx?.('failed') ?? null }),
      kpi('expired', 'Expired', this.states(), { error: e, value: (d) => d.problems.expired, sub: () => 'Started in range', change: ch(s?.problems.expired, 'states', 'problems.expired'), link: l.tx?.('expired') ?? null }),
      kpi('refunded', 'Refunded', this.states(), { error: e, value: (d) => d.problems.refunded, sub: () => (c ? peso(c.refunded_centavos) + ' refunded from payments paid in range' : 'Started in range'), link: l.tx?.('refunded') ?? null }),
    ];
  });

  /** v0.7: the server's sentences when it sends them (they are also the export's); otherwise the page's own. */
  readonly summary = computed(() => serverSummary([this.r.data()]) ?? this.localSummary());
  private readonly localSummary = computed(() => {
    const c = figuresOf(this.coll()), p = figuresOf(this.pend()), s = figuresOf(this.states());
    return summaryOf([
      sentence([this.collectState()], () => (c!.payments === 0 ? 'No test payments were collected in this range.' : peso(c!.net_centavos) + ' was collected from ' + plural(c!.payments, 'test payment', 'test payments') + ' in this range, net of refunds.')),
      sentence([this.pendingState()], () => (p!.pending === 0 ? 'No checkouts are pending.' : plural(p!.pending, 'checkout', 'checkouts') + ' ' + isAre(p!.pending) + ' pending.')),
      sentence([stateOf(this.states())], () => s!.problems.failed + s!.problems.expired + s!.problems.refunded === 0 ? 'No payments failed, expired or were refunded.' : formatCount(s!.problems.failed) + ' failed, ' + formatCount(s!.problems.expired) + ' expired and ' + formatCount(s!.problems.refunded) + ' ' + (s!.problems.refunded === 1 ? 'was' : 'were') + ' refunded.'),
    ]);
  });
  readonly allTest = computed(() => this.r.data()?.test_data === true);

  protected readonly problems = computed(() => {
    const p = figuresOf(this.states())?.problems, rc = this.rc(), l = this.links();
    const rs = this.recon()?.status;
    return [
      { label: 'Failed', value: formatCount(p?.failed ?? 0), link: l.tx?.('failed') ?? null },
      { label: 'Expired', value: formatCount(p?.expired ?? 0), link: l.tx?.('expired') ?? null },
      { label: 'Refunded', value: formatCount(p?.refunded ?? 0), link: l.tx?.('refunded') ?? null },
      { label: 'Reconciliation discrepancies', value: rc ? formatCount(rc.discrepancies) : rs === 'denied' ? 'Not in your access' : this.recon()?.reasons.includes('NOT_BY_METHOD') ? 'Not by method' : 'Not available', link: rc ? l.recon : null },
    ];
  });
  protected readonly methodRows = computed(() => {
    const by = figuresOf(this.coll())?.by_method ?? [];
    return METHODS.map((m) => by.find((x) => x.method === m) ?? { method: m, payments: 0, net_centavos: 0 })
      .map((x) => ({ key: x.method, label: x.method, value: x.net_centavos, text: peso(x.net_centavos) + ' · ' + plural(x.payments, 'payment', 'payments') }));
  });
  protected readonly serviceRows = computed(() => {
    const rows = [...(figuresOf(this.coll())?.by_service ?? [])].sort((x, y) => y.net_centavos - x.net_centavos || x.item.localeCompare(y.item));
    const top = rows.slice(0, 7).map((x) => ({ key: x.item, label: x.item, value: x.net_centavos, text: peso(x.net_centavos) }));
    const rest = rows.slice(7);
    if (rest.length) { const v = rest.reduce((n, x) => n + x.net_centavos, 0); top.push({ key: '_rest', label: plural(rest.length, 'other service', 'other services'), value: v, text: peso(v) }); }
    return top;
  });
  protected readonly recent = computed(() => (figuresOf(this.coll())?.recent ?? []).slice(0, this.phone() ? 5 : 10));
  protected readonly pendingRows = computed((): PaymentRow[] => (figuresOf(this.pend())?.oldest ?? []).slice(0, this.phone() ? 5 : 10));
  protected date = manilaDate;
  /** UX-20: desktop rows. */
  protected readonly rows = computed(() => rowRuns([[this.problemState(), this.collectState()], [this.collectState(), this.reconState()], [this.recentState()], [this.pendingState()]]));
}
