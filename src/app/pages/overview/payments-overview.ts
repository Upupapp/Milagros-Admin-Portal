import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { Kpi, changeInWords, rowRuns, rowBlock, kpi, figuresOf, formatCount, plural } from '../../core/overview';
import { PaymentRow, PeopleAnalyticsApi, paymentWord } from '../../core/people-analytics-api';
import { previous } from '../../core/sakuna-analytics-api';
import { Legend, LegendItem, PairedBars, SemiGauge, StackedArea, dayShort } from './charts';
import { readableData, seriesOf, sparkPoints, weekAgoChange, withSpark } from '../../core/board-series';
import { SectionCard } from './section-cards';
import { daysIn, shiftDay, rangeText } from '../../core/overview';
import { OverviewBlock } from './overview-block';
import { OverviewController, phoneWidth, sourceFrom, stateFrom } from './overview-controller';
import { OverviewFrame } from './overview-frame';
import { fmtDate, dateTime } from '../../core/dates';
import { peso, pesoCompact } from '../../core/money';
import { toneOf } from '../../core/status';

const METHODS = ['GCash', 'Maya', 'Onsite'];
const time = (iso: string | null) => (iso ? dateTime(iso) : 'Not recorded');

/**
 * Payments overview (DB-33, OVERVIEW-SPEC §7.5) from `payment-analytics`, with the "Test payments only" bar (Q-20).
 * Only what the system stores: GCash, Maya and Onsite; pending (not paid yet, online or in cash at the office), paid, failed,
 * expired, refunded; and the provider reconciliation. No bank transfer, deposits, treasury confirmation, "Confirm"
 * action or payer name. Status words are the stored ones, capitalised as the Transactions page shows them (Q-05).
 */
@Component({
  selector: 'app-payments-overview',
  imports: [OverviewFrame, OverviewBlock, RouterLink, PairedBars, Legend, SemiGauge, StackedArea],
  template: `
    <app-overview-frame section="payments" [ctl]="ctl" [serverExport]="canExportFlag()" [kpis]="kpis()" [allTest]="allTest()" [generated]="[r.data()?.generated_at]" [testPayments]="testOnly()" [sectionFilter]="methodFilter" [sections]="sections()">
      <!-- Designer (9 Dec 2026): a main and a side column on a wide screen, each card at its own height, so a short card is never
           stretched beside a tall one (.ovcols in styles.css). Below 1000px the columns dissolve and the cards keep the board's order. -->
      <div class="ovcols main">
      @if (rows()[0].show) {
      <!-- GF-32 (P-1, v0.9 GF-26): the board's stacked area per day with the stored methods (no bank transfer, Q-20), then its table. -->
      <app-overview-block style="order: 1" heading="Collections by method" span="two" subject="Payment figures" [state]="collectState()" [source]="coll()" [error]="r.error()" (retry)="r.retry()"
        info="Paid in this range, net of refunds" emptyText="No payments in this range.">
        <span head><app-legend [items]="methodLegend()" /></span>
        @if (methodArea(); as m) { <app-stacked-area name="Collected per day by method" [layers]="m.layers" [labels]="m.labels" [yFormat]="pesoAxis" [valueFormat]="pesoFull" /> }
        <div class="scroll-x fit tight" tabindex="0" role="region" aria-label="Collections by method table; scroll sideways for every column"><table class="as-cards"><caption class="sr-only">Collections by method</caption>
          <thead><tr><th>Method</th><th>This range</th><th>Share</th><th>Payments</th><th>Change</th></tr></thead>
          <tbody>@for (m of methodTable(); track m.method) {
            <tr><td><span class="sw" [style.background]="m.tone" aria-hidden="true"></span> {{ m.method }}</td><td data-label="This range">{{ m.net }}</td><td data-label="Share">{{ m.share }}</td><td data-label="Payments">{{ m.payments }}</td>
              <td data-label="Change">@if (m.change; as c) { <span [class]="'dchip ' + c.tone" [attr.title]="c.words"><span aria-hidden="true">{{ c.arrow }} {{ c.short }}</span><span class="sr-only">{{ c.words }}</span></span> } @else { <span class="muted">No earlier figure</span> }</td></tr>
          }</tbody>
        </table></div>
      </app-overview-block>
      } @else if (rows()[0].note) { <p class="muted rowfold" style="order: 1">{{ rows()[0].note }}</p> }
      @if (rows()[1].show) {
      <app-overview-block style="order: 3" heading="Recent payments" subject="Recent payments" [state]="recentState()" [source]="coll()" [error]="r.error()" (retry)="r.retry()" span="two"
        emptyText="No payments in this range." [link]="txLink()">
        <div class="scroll-x fit" tabindex="0" role="region" aria-label="Recent payments table; scroll sideways for every column"><table class="as-cards"><caption class="sr-only">Recent payments</caption>
          <thead><tr><th>Time</th><th>Payment ref</th><th>Request ref</th><th>For</th><th>Method</th><th>Amount</th><th>Status</th></tr></thead>
          <tbody>@for (p of recent(); track p.ref) {
            <tr><td>{{ when(p.paid_at || p.created_at) }}</td><td data-label="Payment ref">{{ p.ref }}</td><td data-label="Request ref">{{ p.request_ref }}</td><td data-label="For">{{ p.item }}</td>
              <td data-label="Method">{{ p.method }}</td><td data-label="Amount">{{ cash(p.amount_centavos) }}</td><td data-label="Status"><span [class]="'pill tone-' + tone(p.status)">{{ word(p.status) }}</span></td></tr>
          }</tbody>
        </table></div>
      </app-overview-block>
      } @else if (rows()[1].note) { <p class="muted rowfold" style="order: 3">{{ rows()[1].note }}</p> }
      @if (rows()[2].show) {
      <app-overview-block style="order: 5" heading="Pending, oldest first" subject="Pending payments" [state]="pendingState()" [source]="pend()" [error]="r.error()" (retry)="r.retry()"
        info="Not paid yet, online or at the office." emptyText="No payment is pending.">
        <div class="scroll-x fit" tabindex="0" role="region" aria-label="Pending payments table; scroll sideways for every column"><table class="as-cards"><caption class="sr-only">Pending payments, oldest first</caption>
          <thead><tr><th>Payment ref</th><th>Request ref</th><th>Method</th><th>Started</th><th>Amount</th></tr></thead>
          <tbody>@for (p of pendingRows(); track p.ref) {
            <tr><td>{{ p.ref }}</td><td data-label="Request ref">{{ p.request_ref }}</td><td data-label="Method">{{ p.method }}</td><td data-label="Started">{{ when(p.created_at) }}</td><td data-label="Amount">{{ cash(p.amount_centavos) }}</td></tr>
          }</tbody>
        </table></div>
      </app-overview-block>
      } @else if (rows()[2].note) { <p class="muted rowfold" style="order: 5">{{ rows()[2].note }}</p> }
      </div>
      <div class="ovcols side">
      @if (rows()[0].show) {
      <!-- GF-11 (P-2): the board's paired bars per service, this range against the one before (read with the same filters). -->
      <app-overview-block style="order: 2" heading="This range against the one before" span="one" subject="Payment figures" [state]="collectState()" [source]="coll()" [error]="r.error()" (retry)="r.retry()"
        emptyText="No payments in this range." [notes]="prevNote()">
        <span head><app-legend [items]="pairLegend()" /></span>
        @if (c(); as cc) {
          <p class="big"><b>{{ cash(cc.net_centavos) }}</b>@if (totalChange(); as t) { <span [class]="'dchip ' + t.tone" [attr.title]="t.words"><span aria-hidden="true">{{ t.arrow }} {{ t.short }}</span><span class="sr-only">{{ t.words }}</span></span> }@if (prevTotal() !== null) { <span class="muted">from {{ cash(prevTotal()!) }}</span> }</p>
        }
        <app-paired-bars name="Collected by service, this range and the one before" [rows]="pairRows()" [names]="pairNames()" />
      </app-overview-block>
      }
      @if (rows()[1].show) {
      <!-- GF-11 (P-3), Kim-approved substitute 3: two semicircle gauges from stored data and the discrepancy count (Q-20). -->
      <app-overview-block style="order: 4" heading="Reconciliation" span="one" subject="Reconciliation figures" [state]="reconState()" [source]="recon()" [error]="r.error()" (retry)="r.retry()" [aside]="rangeAside()"
        emptyText="No reconciliation recorded in this range." [link]="reconLink()">
        @if (rc(); as x) {
          <div class="gauges">
            <figure><app-semi-gauge [share]="x.days_in_range ? x.days_reconciled / x.days_in_range : 0" tone="var(--green)" [label]="'Days reconciled: ' + x.days_reconciled + ' of ' + x.days_in_range" /><figcaption><b>Days reconciled</b><span class="muted">{{ x.days_reconciled }} of {{ x.days_in_range }} days</span></figcaption></figure>
            <figure><app-semi-gauge [share]="x.matched + x.discrepancies ? matchedShare(x) : null" tone="var(--brand)" [label]="matchedLabel(x)" /><figcaption><b>Matched with the provider's records</b><span class="muted">@if (x.matched + x.discrepancies) { {{ formatCount(x.matched) }} of {{ formatCount(x.matched + x.discrepancies) }} payments } @else { None to measure }</span></figcaption></figure>
            <figure class="disc"><b class="dn">{{ formatCount(x.discrepancies) }}</b><figcaption><b>{{ x.discrepancies === 1 ? 'Discrepancy' : 'Discrepancies' }}</b><span class="muted">{{ kinds(x.by_kind) }}</span></figcaption></figure>
          </div>
        }
      </app-overview-block>
      }
      @if (rows()[2].show) {
      <!-- Not on the board: after the board's blocks (coordinator, 11 Nov 2026). -->
      <app-overview-block style="order: 6" heading="Problems" subject="Payment figures" [state]="problemState()" [source]="states()" [error]="r.error()" (retry)="r.retry()"
        [emptyText]="problemsEmpty()" [notes]="problemNotes()">
        <ul class="probs">
          @for (p of problems(); track p.label) {
            <li>@if (p.link) { <a class="prob" [routerLink]="p.link.path" [queryParams]="p.link.query ?? null"><span>{{ p.label }}</span><b>{{ p.value }}</b></a> } @else { <span class="prob"><span>{{ p.label }}</span><b>{{ p.value }}</b></span> }</li>
          }
        </ul>
      </app-overview-block>
      }
      </div>
    </app-overview-frame>
  `,
  styles: `
    :host { display: block; } /* UI review FE-14: times and amounts only; references keep normal hyphens. */ td:first-child, td[data-label="Amount"] { font-variant-numeric: tabular-nums; } .rowfold { grid-column: 1 / -1; }
    .probs { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s-2); grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr)); }
    .probs li { display: flex; border-radius: var(--r-md); border: 1px solid var(--line); font-size: var(--fs-sm); }
    .prob { flex: 1; display: flex; flex-direction: column; gap: var(--s-0); min-height: var(--ctl-lg); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); color: var(--ink); text-decoration: none; } a.prob span { color: var(--brand-700); text-decoration: underline; } a.prob:hover { background: var(--brand-wash); }
    .probs b { font-size: var(--fs-xl); font-weight: 600; font-variant-numeric: tabular-nums; }
    .sw { display: inline-block; width: 10px; height: 10px; border-radius: 3px; vertical-align: middle; }
    /* Designer (9 Dec 2026): the two gauges side by side, the discrepancy count under them, so the card is not taller than its column needs. */
    .gauges { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr)); gap: var(--s-4) var(--s-3); } .gauges figure { margin: 0; display: flex; flex-direction: column; align-items: center; gap: var(--s-1); text-align: center; min-width: 0; }
    .gauges .disc { grid-column: 1 / -1; }
    .gauges figcaption { display: flex; flex-direction: column; font-size: var(--fs-sm); } .gauges figcaption b { font-weight: 500; } .gauges .muted { font-size: var(--fs-xs); }
    .disc { justify-content: center; } .dn { font-size: var(--fs-4xl); font-weight: 600; color: var(--gold-800); line-height: 1.2; font-variant-numeric: tabular-nums; }
    .big { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--s-1) var(--s-2); font-size: var(--fs-sm); } .big b { font-size: var(--fs-3xl); font-weight: 600; color: var(--ink); }
    .dchip { display: inline-flex; white-space: nowrap; padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); font-size: var(--fs-xs); font-weight: 600; } .dchip.green { background: var(--green-50); color: var(--green); } .dchip.rose { background: var(--rose-50); color: var(--rose); } .dchip.muted { background: var(--slate-50); color: var(--slate); }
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
    collections: {
      payments: 'number',
      net_centavos: 'number',
      refunded_centavos: 'number',
      by_method: 'array',
      by_service: 'array',
      recent: 'array',
    },
    states: { 'problems.failed': 'number', 'problems.expired': 'number', 'problems.refunded': 'number' },
    pending: { pending: 'number', oldest: 'array' },
    reconciliation: { days_reconciled: 'number', days_in_range: 'number', matched: 'number', discrepancies: 'number' },
  });
  /** GF-11 (P-2): the same endpoint for the range before (the same number of days, ending the day before), so each service's earlier figure is a stored one. */
  readonly prev = this.ctl.reader(
    (q, s) => {
      const n = daysIn(q['from'], q['to']),
        to = shiftDay(q['from'], -1),
        from = shiftDay(q['from'], -n);
      const { compare: _c, ...rest } = q;
      return this.api.payments({ ...rest, from, to }, s);
    },
    { collections: { net_centavos: 'number', by_service: 'array' } },
  );
  private readonly phone = phoneWidth();
  protected readonly cash = peso;
  protected readonly tone = toneOf;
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
  protected readonly problemsEmpty = computed(() =>
    this.rc()
      ? 'No failed, expired or refunded payments, and no discrepancies, in this range.'
      : 'No failed, expired or refunded payments in this range.',
  );
  protected readonly problemNotes = computed(() =>
    this.rc() || !this.recon()
      ? []
      : [
          this.recon()!.status === 'denied'
            ? 'Reconciliation discrepancies are not in your access.'
            : this.recon()!.reasons.includes('NOT_BY_METHOD')
              ? 'Reconciliation discrepancies are not counted for one method.'
              : 'Reconciliation discrepancies could not be read.',
        ],
  );
  readonly problemState = computed(() => {
    const s = stateFrom(this.r, this.states());
    const p = figuresOf(this.states())?.problems,
      rc = this.rc();
    if (s !== 'ok' && s !== 'empty' && s !== 'partial') return s;
    const none = !!p && p.failed + p.expired + p.refunded === 0 && (!rc || rc.discrepancies === 0);
    return none ? 'empty' : s === 'partial' ? 'partial' : 'ok';
  });
  /** The bar shows whenever the server says every figure is a test payment (Q-20). */
  readonly testOnly = computed(() => {
    const d = this.r.data();
    return !d || d.test_payments_only === true || !!d.test_data_reasons?.includes('MOCK_PAYMENTS');
  });

  private readonly links = computed(() => {
    const me = this.access.current(),
      f = this.ctl.filters();
    const tx = canOpenSub(me, 'payments', 'transactions');
    const q = (status?: string) => ({
      path: '/payments/transactions',
      query: { from: f.from, to: f.to, ...(f.barangay ? { barangay: f.barangay } : {}), ...(status ? { status } : {}) },
    });
    const recon: { path: string; query?: Record<string, string> } | null = canOpenSub(me, 'payments', 'reconciliation')
      ? { path: '/payments/reconciliation' }
      : null;
    return { tx: tx ? q : null, recon };
  });
  protected readonly txLink = computed(() => (this.links().tx ? { label: 'Open Transactions', ...this.links().tx!('paid') } : null));
  protected readonly reconLink = computed(() =>
    this.links().recon ? { label: 'Open Reconciliation', path: '/payments/reconciliation' } : null,
  );

  readonly kpis = computed<Kpi[]>(() => {
    const a = this.r.data(),
      w = this.ctl.words(),
      e = this.r.error() ? 'x' : '',
      l = this.links();
    const c = figuresOf(this.coll()),
      s = figuresOf(this.states());
    const ch = (v: number | undefined, block: string, path: string, kind: 'count' | 'peso' = 'count') =>
      v === undefined ? null : changeInWords(v, previous(a, block, path), { kind, words: w });
    // GF-30: the board's six cards. P-k4 "Failed or expired" names both stored states; P-k5 is the e-wallet share (GCash and Maya).
    const pf = previous(a, 'states', 'problems.failed'),
      pe = previous(a, 'states', 'problems.expired');
    const failed = kpi('failed', 'Failed or expired', this.states(), {
      error: e,
      value: (d) => d.problems.failed + d.problems.expired,
      sub: (d) => formatCount(d.problems.failed) + ' failed · ' + formatCount(d.problems.expired) + ' expired, started in range',
      change:
        s && pf !== null && pe !== null
          ? changeInWords(s.problems.failed + s.problems.expired, pf + pe, { kind: 'count', words: w })
          : null,
      link: l.tx?.('failed-or-expired') ?? null,
    });
    const ewallet = kpi('ewallet', 'Paid by e-wallet', this.coll(), {
      error: e,
      value: (d) =>
        d.e_wallet_share && d.e_wallet_share.of_net_centavos
          ? Math.round((d.e_wallet_share.e_wallet_net_centavos / d.e_wallet_share.of_net_centavos) * 100)
          : null,
      format: (n) => n + '%',
      sub: () => 'GCash and Maya, of the amount collected',
      nullAs: { state: 'not_recorded', sub: 'Nothing collected in this range' },
    });
    const out = [
      kpi('collected', 'Collected', this.coll(), {
        error: e,
        value: (d) => d.net_centavos,
        format: peso,
        sub: () => 'Paid, net of refunds, in range',
        change: ch(c?.net_centavos, 'collections', 'net_centavos', 'peso'),
        link: l.tx?.('paid') ?? null,
      }),
      kpi('payments', 'Payments', this.coll(), {
        error: e,
        value: (d) => d.payments,
        // The server counts the refunded ones too, so the words and the list have them as well.
        sub: () => 'Paid in range, refunded ones included',
        change: ch(c?.payments, 'collections', 'payments'),
        link: l.tx?.('paid-or-refunded') ?? null,
      }),
      kpi('pending', 'Pending', this.pend(), {
        error: e,
        value: (d) => d.pending,
        sub: () => 'Not paid yet, online or at the office',
        link: l.tx
          ? {
              path: '/payments/transactions',
              query: { status: 'pending', ...(this.ctl.filters().barangay ? { barangay: this.ctl.filters().barangay } : {}) },
            }
          : null,
      }),
      failed,
      ewallet,
      // P-k6, Kim-approved mock-up 1b: the share of payments checked on reconciled days that matched the provider's records,
      // the same basis as the Reconciliation gauge (no deposit step is stored, Q-20).
      this.matchedTile(l.recon),
    ];
    // P-k6 (BE 854733d): the daily matched share is now on the card's own basis, matched ÷ (matched + discrepancies);
    // a day not reconciled is a gap (NOT_RECONCILED).
    const sr = seriesOf(a),
      keys = ['collected', 'payments', 'pending', 'failed_or_expired', 'e_wallet_share', 'matched_share'];
    out.forEach((k, i) => {
      if (i < keys.length && (k.state === 'ok' || k.state === 'partial') && !k.say) withSpark(k, sr, keys[i]);
    });
    if (out[2].state === 'ok' || out[2].state === 'partial')
      out[2].change ??= weekAgoChange(sr, ['pending'], figuresOf(this.pend())?.pending);
    return out;
  });

  /** v0.8: the server's sentences only (the export prints the same); a reply that did not arrive adds none. */
  readonly allTest = computed(() => this.r.data()?.test_data === true);
  /** Q-56: the server's export permission on this reply, when it sends one. */
  readonly canExportFlag = computed(() => (this.r.data() as { can_export?: boolean } | null | undefined)?.can_export);

  protected readonly problems = computed(() => {
    const p = figuresOf(this.states())?.problems,
      rc = this.rc(),
      l = this.links();
    const rs = this.recon()?.status;
    return [
      { label: 'Failed', value: formatCount(p?.failed ?? 0), link: l.tx?.('failed') ?? null },
      { label: 'Expired', value: formatCount(p?.expired ?? 0), link: l.tx?.('expired') ?? null },
      { label: 'Refunded', value: formatCount(p?.refunded ?? 0), link: l.tx?.('refunded') ?? null },
      {
        label: 'Reconciliation discrepancies',
        value: rc
          ? formatCount(rc.discrepancies)
          : rs === 'denied'
            ? 'Not in your access'
            : this.recon()?.reasons.includes('NOT_BY_METHOD')
              ? 'Not by method'
              : 'Not available',
        link: rc ? l.recon : null,
      },
    ];
  });

  protected readonly serviceRows = computed(() => {
    const rows = [...(figuresOf(this.coll())?.by_service ?? [])].sort(
      (x, y) => y.net_centavos - x.net_centavos || x.item.localeCompare(y.item),
    );
    const top = rows.slice(0, 7).map((x) => ({ key: x.item, label: x.item, value: x.net_centavos, text: peso(x.net_centavos) }));
    const rest = rows.slice(7);
    if (rest.length) {
      const v = rest.reduce((n, x) => n + x.net_centavos, 0);
      top.push({ key: '_rest', label: plural(rest.length, 'other service', 'other services'), value: v, text: peso(v) });
    }
    return top;
  });
  protected readonly recent = computed(() => (figuresOf(this.coll())?.recent ?? []).slice(0, this.phone() ? 5 : 10));
  protected readonly pendingRows = computed((): PaymentRow[] => (figuresOf(this.pend())?.oldest ?? []).slice(0, this.phone() ? 5 : 10));
  protected date = fmtDate;
  protected readonly formatCount = formatCount;
  // ------------------------------------------------------------ GF-32 (P-1)
  private readonly METHOD_TONE: Record<string, string> = { GCash: 'var(--brand-700)', Maya: 'var(--brand-300)', Onsite: 'var(--gold)' };
  protected readonly pesoAxis = pesoCompact;
  protected readonly pesoFull = peso;
  protected readonly methodArea = computed(() => {
    const m = readableData(seriesOf(this.r.data())?.net_by_method_by_day);
    if (!m) return null;
    return {
      labels: m.points.map((p) => dayShort(String(p.date))),
      layers: m.methods.map((k) => ({
        name: k,
        tone: this.METHOD_TONE[k] ?? 'var(--slate)',
        values: m.points.map((p) => Number(p[k] ?? 0)),
      })),
    };
  });
  protected readonly methodTable = computed(() => {
    const c = figuresOf(this.coll()),
      a = this.r.data(),
      tot = c?.net_centavos ?? 0;
    return METHODS.map((m) => {
      const x = c?.by_method.find((y) => y.method === m) ?? { method: m, payments: 0, net_centavos: 0 };
      const ch = changeInWords(x.net_centavos, previous(a, 'collections', 'by_method.' + m + '.net_centavos'), {
        kind: 'peso',
        words: this.ctl.words(),
      });
      return {
        method: m,
        tone: this.METHOD_TONE[m],
        net: peso(x.net_centavos),
        share: tot ? Math.round((x.net_centavos / tot) * 100) + '%' : '0%',
        payments: formatCount(x.payments),
        change: ch
          ? {
              arrow: ch.arrow === '▲' ? '↑' : ch.arrow === '▼' ? '↓' : '=',
              short: ch.short ?? '',
              words: ch.text,
              tone: ch.arrow === '▲' ? 'green' : ch.arrow === '▼' ? 'rose' : 'muted',
            }
          : null,
      };
    });
  });
  protected readonly methodLegend = computed<LegendItem[]>(() =>
    this.methodTable().map((m) => ({ label: m.method + ' · ' + m.share, tone: m.tone })),
  );
  /** P-k6: matched ÷ (matched + discrepancies) on reconciled days; with no reconciled day there is no share at all. */
  private matchedTile(link: Kpi['link']): Kpi {
    const label = "Matched with provider's records";
    const t = kpi('matched', label, this.recon(), { error: this.r.error() ? 'x' : '', value: (d) => d.days_reconciled, link });
    const x = this.rc();
    if (!x || (t.state !== 'ok' && t.state !== 'partial')) return t;
    if (!x.days_reconciled) return { key: 'matched', label, state: 'ok', say: 'No days reconciled in this range', link };
    const checked = x.matched + x.discrepancies;
    const a = this.r.data(),
      pm = previous(a, 'reconciliation', 'matched'),
      pd = previous(a, 'reconciliation', 'discrepancies'),
      pdays = previous(a, 'reconciliation', 'days_reconciled');
    const change =
      t.state === 'ok' && checked && pm !== null && pd !== null && pm + pd > 0 && pdays
        ? changeInWords((x.matched / checked) * 100, (pm / (pm + pd)) * 100, { kind: 'share', words: this.ctl.words() })
        : null;
    return {
      ...t,
      value: checked ? Math.round((x.matched / checked) * 100) + '%' : '0%',
      say: checked ? undefined : 'No payments checked on the reconciled days',
      sub:
        formatCount(x.matched) +
        ' of ' +
        formatCount(checked) +
        ' payments checked · ' +
        plural(x.days_reconciled, 'day', 'days') +
        ' reconciled',
      change,
    };
  }
  protected readonly plural = plural;
  protected readonly rangeAside = computed(() => this.ctl.rangeLine().replace(' (Manila)', ''));
  protected matchedLabel(x: { matched: number; discrepancies: number }) {
    return (
      "Matched with the provider's records: " +
      (x.matched + x.discrepancies
        ? formatCount(x.matched) + ' of ' + formatCount(x.matched + x.discrepancies) + ' payments'
        : 'none to measure')
    );
  }
  protected matchedShare(x: { matched: number; discrepancies: number }) {
    const n = x.matched + x.discrepancies;
    return n ? x.matched / n : 0;
  }
  protected kinds(by: Record<string, number> | null | undefined) {
    const k = by ?? {};
    const words: Record<string, string> = {
      missing_at_provider: 'missing at the provider',
      missing_here: 'missing here',
      amount_mismatch: k['amount_mismatch'] === 1 ? 'amount differs' : 'amounts differ',
    };
    const parts = Object.entries(k)
      .filter(([, v]) => v > 0)
      .map(([key, v]) => v + ' ' + (words[key] ?? key.replace(/_/g, ' ')));
    return parts.join(' · ') || 'None';
  }
  // ------------------------------------------------------------ GF-11 (P-2) and GF-03 (P-s1 to P-s3)
  protected readonly c = computed(() => figuresOf(this.coll()));
  private readonly pc = computed(() => figuresOf(sourceFrom(this.prev, (d) => d.collections)));
  protected readonly prevRange = computed(() => {
    const f = this.ctl.filters(),
      n = daysIn(f.from, f.to);
    return rangeText(shiftDay(f.from, -n), shiftDay(f.from, -1));
  });
  protected readonly pairNames = computed<[string, string]>(() => ['Before', 'This range']);
  protected readonly pairLegend = computed<LegendItem[]>(() => [
    { label: 'Before (' + this.prevRange() + ')', tone: 'var(--line)' },
    { label: 'This range', tone: 'var(--brand)' },
  ]);
  protected readonly prevNote = computed(() =>
    this.c() && !this.pc() && !this.prev.busy() ? ['The range before could not be read, so only this range is drawn.'] : [],
  );
  protected readonly prevTotal = computed(() => this.pc()?.net_centavos ?? null);
  /** Money collected: more is better (green), less is worse (rose); the arrow and the words say which. */
  private chip(cur: number, before: number | null | undefined) {
    const ch = changeInWords(cur, before, { kind: 'peso', words: this.ctl.words() });
    if (!ch) return null;
    return {
      arrow: ch.arrow === '▲' ? '↑' : ch.arrow === '▼' ? '↓' : '=',
      short: ch.short ?? '',
      words: ch.text,
      tone: ch.arrow === '▲' ? 'green' : ch.arrow === '▼' ? 'rose' : 'muted',
    };
  }
  protected readonly totalChange = computed(() => {
    const c = this.c();
    return c ? this.chip(c.net_centavos, this.prevTotal()) : null;
  });
  protected readonly pairRows = computed(() => {
    const cur = this.c()?.by_service ?? [],
      pre = this.pc()?.by_service ?? null;
    const names = [...new Set([...cur.map((x) => x.item), ...(pre ?? []).map((x) => x.item)])];
    const rows = names
      .map((item) => {
        const a = cur.find((x) => x.item === item)?.net_centavos ?? 0,
          b = pre ? (pre.find((x) => x.item === item)?.net_centavos ?? 0) : null;
        return {
          label: item,
          prev: b ?? 0,
          cur: a,
          prevText: b === null ? 'Not available' : peso(b),
          curText: peso(a),
          change: b === null ? null : this.chip(a, b),
        };
      })
      .sort((x, y) => y.cur - x.cur || y.prev - x.prev || x.label.localeCompare(y.label));
    return rows.slice(0, this.phone() ? 5 : 8);
  });
  protected readonly sections = computed<SectionCard[]>(() => {
    const me = this.access.current(),
      c = this.c(),
      out: SectionCard[] = [];
    if (canOpenSub(me, 'payments', 'transactions')) {
      // GF-31 (P-s1): payments per day, the busiest day darker.
      const pp = sparkPoints(seriesOf(this.r.data()), 'payments');
      out.push({
        key: 'tx',
        title: 'Transactions',
        icon: 'card',
        path: '/payments/transactions',
        value: c ? formatCount(c.payments) : '',
        say: !c && this.collectState() === 'denied' ? 'Not in your access' : '',
        sub: c ? 'Payments in this range' : '',
        chips: ['Test'],
        mini: pp ? { kind: 'columns', values: pp.slice(-7) } : null,
      });
    }
    // P-s2, Kim-approved substitute 2: the ring shows days reconciled with the provider, with the discrepancy count (no treasury step, Q-20).
    if (canOpenSub(me, 'payments', 'reconciliation')) {
      const x = this.rc(),
        denied = this.recon()?.status === 'denied';
      out.push({
        key: 'recon',
        title: 'Reconciliation',
        icon: 'check',
        path: '/payments/reconciliation',
        value: x ? x.days_reconciled + ' of ' + x.days_in_range : '',
        say: x ? '' : denied ? 'Shown to LGU-wide staff only' : '',
        sub: x ? 'Days reconciled · ' + plural(x.discrepancies, 'discrepancy', 'discrepancies') : '',
        mini: x ? { kind: 'ring', share: x.days_in_range ? x.days_reconciled / x.days_in_range : 0 } : null,
      });
    }
    if (canOpenSub(me, 'payments', 'transactions')) {
      const by = [...(c?.by_service ?? [])].sort((a, b) => b.net_centavos - a.net_centavos),
        tones = ['var(--brand)', 'var(--brand-300)', 'var(--gold-600)', 'var(--gold-300)', 'var(--slate)'];
      const parts = by.slice(0, 4).map((x, i) => ({ label: x.item, value: x.net_centavos, tone: tones[i] }));
      if (by.length > 4)
        parts.push({ label: 'Other services', value: by.slice(4).reduce((n, x) => n + x.net_centavos, 0), tone: tones[4] });
      out.push({
        key: 'fees',
        title: 'Fees',
        icon: 'peso',
        path: '/payments/transactions',
        query: { status: 'paid' },
        value: c ? peso(c.net_centavos) : '',
        sub: c ? 'Collected' + (by[0] ? ' · most from ' + by[0].item : '') : '',
        mini: c && c.net_centavos > 0 ? { kind: 'segments', parts } : null,
      });
    }
    return out;
  });
  /** UX-20: desktop rows. */
  protected readonly rows = computed(() =>
    rowRuns([
      [
        rowBlock(this.collectState(), 'Collections by method', this.coll()),
        rowBlock(this.collectState(), 'This range against the one before', this.coll()),
      ],
      [rowBlock(this.recentState(), 'Recent payments', this.coll()), rowBlock(this.reconState(), 'Reconciliation', this.recon())],
      [rowBlock(this.pendingState(), 'Pending, oldest first', this.pend()), rowBlock(this.problemState(), 'Problems', this.states())],
    ]),
  );
}
