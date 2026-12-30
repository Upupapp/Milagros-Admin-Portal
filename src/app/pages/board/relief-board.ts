import { batchName } from '../../core/relief-batch-name';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { BarangayIds } from '../../core/incident-register-api';
import { tabByKey } from '../../core/nav';
import { ReliefStockApi, InventoryContext, StockLot, readAllLots } from '../../core/relief-stock-api';
import { withWarehousesInUse } from '../../core/relief-warehouse-remove';
import { ReliefIntakeApi, ASSESSMENT_CONTRACT } from '../../core/relief-intake-api';
import { notReceivedYet } from '../../core/relief-intake-assessment';
import { plainQty, unitFor } from '../../core/relief-qty';
import { ReliefByBarangay, ReliefByItem, SakunaOverviewApi, SakunaSummary, newField, usable } from '../../core/sakuna-analytics-api';
import { BARANGAYS, bareBarangay } from '../../core/barangays';
import { PinnedDisasters } from '../../core/disasters-api';
import { BOARD_STYLES } from './board-kit';
import { KpiCard } from '../kpi-card';
import { ReliefTabs } from '../live/relief-kit';
import { ListState } from '../live/live-bits';
import { dateShort, daysAgo, manilaDay, oldest } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { STOCK_STATUS, StockStatus, stockStatus } from '../../core/relief-stock-status';
import { tallyRows, type ItemRow } from '../../core/relief-stock-tally';
import { CurrentRound } from '../../core/relief-current-round';
import { seesAllRelief } from '../../core/relief-catalogue-access';

const BASE = '/sakuna/relief-and-logistics';
/** Stock on hand lists the batches most in need first (21 Dec 2026). */
const URGENCY: StockStatus[] = ['expired', 'out', 'uncounted', 'low', 'available'];
/**
 * Needs attention: one line per kind of stock problem, in this order. Since Inventory became a plain tally (Ella, 22 Dec
 * 2026) they count its rows, each item in each warehouse, so "See them" opens exactly the rows counted.
 */
const ALERTS: { status: StockStatus; one: string; many: string }[] = [
  { status: 'expired', one: 'item has stock past its expiry date', many: 'items have stock past their expiry date' },
  { status: 'out', one: 'item has nothing left to give', many: 'items have nothing left to give' },
  { status: 'uncounted', one: 'item is not counted yet', many: 'items are not counted yet' },
  { status: 'low', one: 'item is low', many: 'items are low' },
];
const day = (d: Date) => manilaDay(d);
/**
 * The first two items by name, and how many more: "Rice pack, Hygiene kit and 2 more". There is a row for each item in
 * each warehouse, so an item in two of them says so: "1 item is low · Rice pack in 2 warehouses" (30 Dec 2026).
 */
function itemNames(rows: ItemRow[]): string {
  const at = new Map<string, number>();
  for (const r of rows) at.set(r.item.name, (at.get(r.item.name) ?? 0) + 1);
  const names = [...at].map(([name, n]) => (n > 1 ? name + ' in ' + n + ' warehouses' : name)),
    left = names.length - 2;
  return left > 0 ? names.slice(0, 2).join(', ') + ' and ' + left + ' more' : names.join(' and ');
}
/** When a request reached this step: its entry in the history ('' when the server doesn't say). */
const stepAt = (i: { history?: { kind: string; recorded_at: string }[] } | null | undefined, kind: string) =>
  i?.history?.find((e) => e.kind === kind)?.recorded_at ?? '';

/**
 * FE-01 Sakuna › Relief & logistics board (API builds). Figures come from the Sakuna summary for the last seven days
 * (`GET /staff/sakuna-analytics/summary`: requests waiting for review, releases, batches below their low-stock line),
 * and the stock block from the inventory (`GET /staff/relief-context`, `GET /staff/relief-inventory`). Reviews,
 * receipts, handoffs and corrections stay on their own views, which the chips and cards open.
 */
@Component({
  selector: 'app-relief-board',
  imports: [ReliefTabs, RouterLink, KpiCard, ListState],
  template: `
    <!-- Owner's pick A (17 Dec 2026): the same banner and tabs as every relief page; the period sits at the tabs' right.
         Relief plan B13 (18 Dec 2026): the Stock tab follows the same rule here as on every relief page. -->
    <app-relief-tabs active="overview" [counts]="tabCounts()" [nowGiving]="false" scopePartial="hand-outs only; requests and stock are for the whole town">
      <!-- Beginner-clear pass (22 Dec 2026): no banner buttons here; How relief works and Needs you now lead to each
           tab, so the page's one main button is the first thing that needs the person. -->
      @if (canView()) {
        <div reliefAside class="vfields filters" role="group" aria-label="Handed out">
          <label class="vfield"><span>Handed out</span><select [value]="period()" (change)="setPeriod($any($event.target).value)">
          @for (p of periods; track p.key) { <option [value]="p.key" [selected]="p.key === period()">{{ p.label }}</option> }
          @for (d of disasters(); track d.id) { <option [value]="'event:' + d.id" [selected]="period() === 'event:' + d.id">{{ d.name }}</option> }
        </select></label>
        </div>
      }
    </app-relief-tabs>
    @if (canView()) {
      @if (error()) { <app-list-state [error]="error()" (retry)="load()" /> }
      @if (busy() && !summaryRead()) { <p class="loadline" role="status" aria-live="polite">Loading the relief figures…</p> }
      <!-- Beginner-clear pass (Ella, 22 Dec 2026): "How relief works" as one line of four steps, each opening its tab
           with its count, then what needs the person now, each with its button. 30 Dec 2026 (no dead space): with one line
           or none the two stand side by side; with more, the lines share the whole width. -->
      <div class="top" [class.one]="alerts().length < 2" [class.two]="alerts().length === 2">
      <nav class="bcard path rise d1" aria-labelledby="rp-h">
        <h2 id="rp-h" class="sr-only">How relief works</h2>
        <span class="ptitle" aria-hidden="true">How relief works</span>
        <ol>
          @for (s of path(); track s.n) {
            <!-- Test matrix C5.3: a step the person can't open is shown, not linked. -->
            <li>@if (s.link) { <a [routerLink]="s.link"><span class="pn">{{ s.n }}</span><span class="pt"><b>{{ s.label }}</b><small>{{ s.count }}</small></span></a> } @else { <span class="nolink"><span class="pn">{{ s.n }}</span><span class="pt"><b>{{ s.label }}</b><small>{{ s.count }}</small></span></span> }</li>
          }
        </ol>
      </nav>
      <section class="bcard rise d1 now" aria-labelledby="ra-h">
        <div class="bhead"><h2 id="ra-h">Needs you now</h2></div>
        @if (alerts().length) {
          <ul class="alerts">@for (a of alerts(); track a.key) {
            <li [class.third]="$index < inThrees()"><span [class]="'tag ' + a.tone">{{ a.n }}</span><span class="aw"><span class="at">{{ a.text }}</span>@if (a.more) { <small>{{ a.more }}</small> }</span>
              <a class="btn small" [class.primary]="$first" [routerLink]="a.link" [queryParams]="a.query" [attr.aria-label]="a.go + ': ' + a.text">{{ a.go }}</a></li>
          }</ul>
        } @else if (checking()) {
          <p class="loadline" role="status">Checking requests and stock…</p>
        } @else if (!unread()) {
          <app-list-state empty="Nothing needs you now." icon="tick" />
        }
        @if (unread(); as why) {
          <p class="unread" role="status"><span>{{ why }}</span>@if (!error()) { <button type="button" class="btn small" (click)="load()">Try again</button> }</p>
        }
      </section>
      </div>
      <!-- Relief plan (18 Dec 2026): each figure card has a small breakdown beside it (no empty space), and opens only a
           page that lists what it counts. The figures that need action come first (beginner-clear pass, 22 Dec 2026). -->
      <div class="kpis" [class.five]="showWaiting()">
        <app-kpi-card class="rise d1" label="Requests to review" icon="mail" tone="tone-blue" [value]="waitingValue()" [note]="waitingNote()"
          [chart]="false" [link]="needsOpen() ? [base, 'needs'] : null" linkWords="Open To review" [side]="!!waitingMix().length">
          <span kpiSide class="kb">@for (m of waitingMix(); track m.label) { <span class="kr"><i [class]="'d ' + m.tone"></i><span class="kl">{{ m.label }}</span><b>{{ m.n }}</b></span> }</span>
        </app-kpi-card>
        <!-- Relief plan 5.2 (18 Dec 2026): the families approved and not yet collected, approved or with stock reserved; opens Requests › Approved. -->
        <app-kpi-card class="rise d1" label="Ready to hand out" icon="tick" tone="tone-brand-soft" [value]="readyValue()" [note]="readyNote()"
          [chart]="false" [link]="ready()?.state === 'counted' && needsOpen() ? [base, 'needs'] : null" [query]="{ stage: 'approved' }" linkWords="See the approved requests" [side]="!!readyMix().length">
          <span kpiSide class="kb">@for (m of readyMix(); track m.label) { <span class="kr"><i [class]="'d ' + m.tone"></i><span class="kl">{{ m.label }}</span><b>{{ m.n }}</b></span> }</span>
        </app-kpi-card>
        <app-kpi-card class="rise d1" label="Batches low" icon="alert" [tone]="stock() && stock()!.low_stock_lots ? 'tone-gold' : 'tone-brand-soft'"
          [value]="num(stock()?.low_stock_lots)" [unit]="stock() ? 'of ' + stock()!.lots + (stock()!.lots === 1 ? ' batch' : ' batches') : ''"
          [note]="lowNote()" [chart]="false" [link]="stock() ? [base, 'inventory'] : null" [query]="lowQuery()" linkWords="See the low stock in Inventory"
          [side]="!!stock()">
          <span kpiSide class="kb">@for (m of stockMix(); track m.label) { <span class="kr"><i [class]="'d ' + m.tone"></i><span class="kl">{{ m.label }}</span><b>{{ m.n }}</b></span> }</span>
        </app-kpi-card>
        <!-- 19 Dec 2026: the families on the waiting list (they asked before their next pack date); opens Requests › Waiting.
             Shown only to someone who can see the requests list (a review assignment), counted as To review is. -->
        @if (showWaiting()) {
          <app-kpi-card class="rise d1" label="Families waiting" icon="clock" tone="tone-gold" [value]="waitValue()" [note]="waitNote()"
            [chart]="false" [link]="waitList()?.state === 'counted' && needsOpen() ? [base, 'needs'] : null" [query]="{ stage: 'waiting' }" linkWords="See the waiting requests" [side]="!!waitMix().length">
            <span kpiSide class="kb">@for (m of waitMix(); track m.label) { <span class="kr"><i [class]="'d ' + m.tone"></i><span class="kl">{{ m.label }}</span><b>{{ m.n }}</b></span> }</span>
          </app-kpi-card>
        }
        <app-kpi-card class="rise d1" [label]="'Handed out ' + periodWords()" icon="box" tone="tone-green" [value]="releasedValue()"
          [note]="releasedNote()" [chart]="false" [link]="releasedLink()?.link ?? null" [query]="releasedLink()?.query ?? null" [linkWords]="releasedLink()?.words ?? ''" [side]="!!byBrgy()">
          <span kpiSide class="kb">
            <span class="kr"><i class="d gr"></i><span class="kl">Families</span><b>{{ familiesReleased() }}</b></span>
            <span class="kr"><i class="d b"></i><span class="kl">Barangays</span><b>{{ byBrgy()?.length ?? 0 }}</b></span>
          </span>
        </app-kpi-card>
      </div>
      <!-- Review at 1017 px (22 Dec 2026): releases by barangay and by item sit side by side down to a narrow window, so
           a card with one row is not a full-width band. -->
      <div class="brow pair">
        <section class="bcard rise d2" aria-labelledby="rb-h" [attr.aria-busy]="pBusy()">
          <div class="bhead"><h2 id="rb-h">Handed out by barangay</h2>@if (byBrgy()?.length) { <span class="bnote">{{ brgyLine() }}</span> }</div>
          @if (pError()) { <app-list-state [error]="pError()" (retry)="setPeriod(period())" /> }
          @else if (byBrgySrc()?.reasons?.includes('NEEDS_LATEST_SERVER')) { <app-list-state empty="Hand-outs by barangay can’t be shown yet." icon="list" /> }
          @else if (byBrgy(); as rows) {
            @if (rows.length) {
              <table class="blist rb"><caption class="sr-only">Handed out by barangay, {{ periodWords() }}</caption>
                <thead><tr><th scope="col">Barangay</th><th scope="col"><span class="sr-only">Share</span></th><th scope="col" class="r">Hand-outs</th><th scope="col" class="r">Families</th></tr></thead>
                <tbody>@for (r of rows.slice(0, 5); track r.barangay) {
                  <tr><td>{{ r.barangay }}</td><td class="w"><span class="bar"><span [style.width.%]="r.pct"></span></span></td><td class="r"><b>{{ r.releases }}</b></td><td class="r">{{ r.families }}</td></tr>
                }</tbody>
              </table>
              @if (rows.length > 5 || noRelease()) { <p class="bnote">@if (rows.length > 5) { {{ rows.length - 5 }} more barangays with hand-outs. } {{ noRelease() }}</p> }
            } @else { <app-list-state [empty]="'No relief was handed out ' + fromMine() + periodWords() + '.'" icon="box" /> }
          } @else if (pBusy() || busy()) { <p class="loadline" role="status">Loading…</p> }
          @else { <app-list-state [empty]="notCounted()" icon="lock" /> }
          <!-- Relief plan 4.10 (18 Dec 2026): the releases list is Reports & executive's relief report, filtered by period. -->
          @if (reportsOpen()) { <a class="bfoot rlink" routerLink="/sakuna/reports-and-executive" [queryParams]="reportsQuery()">See all in Reports</a> }
          @else { <p class="bfoot">All hand-outs are in Reports &amp; executive.</p> }
        </section>
        <!-- Review run 3 (19 Dec 2026): laid out as the barangay card beside it (a note, a header, a share bar per item), so
             the card fills its height and width instead of leaving a blank band under one row. -->
        <section class="bcard rise d2" aria-labelledby="ri-h">
          <div class="bhead"><h2 id="ri-h">Handed out by item</h2>@if (itemRows().length) { <span class="bnote">{{ itemLine() }}</span> }</div>
          @if (byItemSrc()?.reasons?.includes('NEEDS_LATEST_SERVER')) { <app-list-state empty="Hand-outs by item can’t be shown yet." icon="list" /> }
          @else if (byItem(); as items) {
            @if (items.length) {
              <table class="blist ri"><caption class="sr-only">Handed out by item, {{ periodWords() }}</caption>
                <thead><tr><th scope="col">Item</th><th scope="col"><span class="sr-only">Share</span></th><th scope="col" class="r">Handed out</th></tr></thead>
                <tbody>@for (i of itemRows().slice(0, 5); track i.item + i.unit) {
                  <tr><td>{{ i.item }}</td><td class="w"><span class="bar"><span [style.width.%]="i.pct"></span></span></td><td class="r"><b>{{ qty(i.quantity) }} <small>{{ unitFor(i.quantity, i.unit) }}</small></b></td></tr>
                }</tbody>
              </table>
              @if (items.length > 5) { <p class="bnote">{{ items.length - 5 }} more items.</p> }
            } @else { <app-list-state [empty]="'Nothing was handed out ' + fromMine() + periodWords() + '.'" icon="box" /> }
          } @else if (pBusy() || busy()) { <p class="loadline" role="status">Loading…</p> }
          @else { <app-list-state [empty]="notCounted()" icon="lock" /> }
          <!-- Relief plan 4.10 (18 Dec 2026): the releases list is Reports & executive's relief report, filtered by period. -->
          @if (reportsOpen()) { <a class="bfoot rlink" routerLink="/sakuna/reports-and-executive" [queryParams]="reportsQuery()">See all in Reports</a> }
          @else { <p class="bfoot">All hand-outs are in Reports &amp; executive.</p> }
        </section>
      </div>
      <!-- What needs attention is at the top now (Needs you now, 22 Dec 2026); the stock list spans the width. -->
      <div class="brow one">
      <section class="bcard rise d3" aria-labelledby="rs-h" [attr.aria-busy]="busy()">
        <div class="bhead"><div class="named"><h2 id="rs-h">Stock on hand</h2></div>@if (lots().length) { <span class="bnote">{{ stockLine() }}</span> }</div>
        @if (lots().length) {
          <ul class="bars">@for (l of lowFirst().slice(0, stockRows); track l.lot_id) {
            <li><span class="bn"><span class="t">{{ l.item.name }}</span><span class="s">{{ l.warehouse.name }} · <span class="code">{{ batchName(l.lot_code) }}</span></span></span>
              @let st = status(l);
              <span [class]="'tag ' + st.tone" [attr.title]="st.title">{{ st.label }}</span>
              <!-- Review at 1017 px (22 Dec 2026): a batch not counted yet says so, with no empty bar beside it. -->
              @if (uncounted(l)) {
                <span class="bv nc">{{ st.title }}</span>
              } @else if (!freeShare(l)) {
                <!-- 30 Dec 2026: nor one with nothing free: words, not an empty bar and "0 free of 0 packs". -->
                <span class="bv nc">{{ noneFree(l) }}</span>
              } @else {
                <span class="bar"><span [class.low]="l.balance.low_stock" [style.width.%]="freeShare(l)"></span></span>
                <span class="bv">{{ q(l.balance.available) }} <small>free of {{ q(l.balance.on_hand) }} {{ unitFor(l.balance.on_hand, l.unit.unit_code) }}</small></span>
              }</li>
          }</ul>
          <a class="bfoot link" [routerLink]="[base, 'inventory']">See all stock ({{ inv()!.warehouses.length }} {{ inv()!.warehouses.length === 1 ? 'warehouse' : 'warehouses' }})</a>
        } @else if (busy()) {
          <p class="loadline" role="status">Loading stock…</p>
        } @else {
          <app-list-state [empty]="noStock()" icon="box" />
        }
      </section>
      </div>
    } @else {
      <app-list-state empty="This page needs Relief &amp; logistics access." hint="Ask an administrator for it." icon="lock" />
    }
  `,
  styles:
    BOARD_STYLES +
    `
    .kpis { --kpi-h: 100%; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--s-4); }
    /* 19 Dec 2026: with the Waiting card, five in a row; two by two below 1280px, the fifth across its row (no gap beside it). */
    .kpis.five { grid-template-columns: repeat(5, minmax(0, 1fr)); }
    /* Each card is a "kpi" container: five in a row on a laptop leaves too little room beside the figure, so the card puts its breakdown under it. */
    .kpis > app-kpi-card { container: kpi / inline-size; }
    /* Below 1280px four cards go two by two; five go three over two (review at 1017 px, 22 Dec 2026: three rows ran the page past two scrolls). */
    @media (max-width: 1280px) {
      .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .kpis.five { grid-template-columns: repeat(6, minmax(0, 1fr)); } .kpis.five > * { grid-column: span 2; } .kpis.five > :nth-child(n + 4) { grid-column: span 3; }
    }
    @media (max-width: 700px) { .kpis, .kpis.five { --kpi-notes: auto; grid-template-columns: minmax(0, 1fr); } .kpis.five > *, .kpis.five > :nth-child(n + 4) { grid-column: auto; } }
    .brow { display: grid; grid-template-columns: minmax(0, 1fr) minmax(320px, 410px); gap: var(--s-4); align-items: stretch; }
    @media (max-width: 1100px) { .brow { grid-template-columns: minmax(0, 1fr); } }
    .brow.pair { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .brow.one { grid-template-columns: minmax(0, 1fr); }
    /* How relief works: four numbered steps on one line, each a link to its tab with its count under the name. */
    .path { flex-direction: column; align-items: stretch; gap: var(--s-2); padding-block: var(--s-3); }
    .path .ptitle { font-size: var(--fs-sm); font-weight: 500; color: var(--muted); }
    .path ol { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--s-2); min-width: 0; }
    .path li { display: flex; align-items: center; gap: var(--s-2); min-width: 0; }
    .path li:not(:last-child)::after { content: '›'; color: var(--muted); font-size: var(--fs-lg); }
    .path a, .path .nolink { flex: 1 1 auto; display: flex; align-items: center; gap: var(--s-2); min-width: 0; padding: var(--s-1) var(--s-2); border-radius: var(--r-md); color: var(--ink); text-decoration: none; }
    .path a:hover { background: var(--brand-wash); } .path a:hover b { color: var(--brand-700); text-decoration: underline; }
    .path .pn { flex: none; width: var(--s-6); height: var(--s-6); border-radius: 50%; display: grid; place-items: center; background: var(--brand); color: var(--white); font-size: var(--fs-xs); font-weight: 500; }
    .path .pt { display: grid; min-width: 0; line-height: 1.25; }
    .path b { font-size: var(--fs-sm); font-weight: 500; }
    /* 25 Dec 2026: the words take a second line where a step is narrow; on a phone "None in your warehouses" was cut off. */
    .path small { font-size: var(--fs-xs); color: var(--muted); }
    @media (max-width: 700px) { .path ol { grid-template-columns: repeat(2, minmax(0, 1fr)); } .path li:nth-child(2)::after { content: none; } }
    /* Side by side, each card's count line sits under its title, so the two tables start level. */
    .brow.pair .bhead { flex-direction: column; align-items: flex-start; gap: var(--s-0); }
    @media (max-width: 700px) { .brow.pair { grid-template-columns: minmax(0, 1fr); } }
    a.bcard.go { color: inherit; text-decoration: none; cursor: pointer; }
    a.bcard.go:hover h2 { color: var(--brand-700); }
    a.bcard.go:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    .fl { display: inline-flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--text); max-width: 100%; min-width: 0; }
    /* the period list never runs past a phone screen (designer, 9 Dec 2026) */
    .filters .vfield { max-width: 100%; min-width: 0; } .filters .vfield select { flex: 1 1 auto; min-width: 0; text-overflow: ellipsis; }
    /* 30 Dec 2026: on a phone it takes the whole line under the tabs; it stood alone at the right, beside a blank. */
    @media (max-width: 700px) { .filters { flex: 1 1 100%; margin-left: calc(-1 * var(--s-2)); } .filters .vfield { width: 100%; } }
    .rb td.w, .ri td.w { width: 45%; } .rb .r, .ri .r { font-variant-numeric: tabular-nums; } .rb tbody tr, .ri tbody tr { cursor: default; } .rb b, .ri b { font-weight: 500; color: var(--ink); }
    .rb .bar, .ri .bar { display: block; height: 10px; }
    .bcard > app-list-state { flex: 1; display: grid; }
    .ri td.w { width: 35%; } .ri td.r { white-space: nowrap; } .ri small { color: var(--muted); font-size: var(--fs-xs); font-weight: 400; }
    /* 30 Dec 2026: one grid for all rows, so names, labels, bars and figures stand in line; two batches in a row on a wide page. */
    .bars { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 16rem) auto minmax(80px, 1fr) auto; gap: var(--s-3); }
    .bars li { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; }
    @media (min-width: 1480px) {
      .bars { grid-template-columns: repeat(2, minmax(0, 16rem) auto minmax(80px, 1fr) auto); }
      .bars li { grid-column: span 4; align-items: start; } .bars li:nth-child(even) { padding-left: var(--s-4); } .bars .bar { margin-top: var(--s-0); }
      .bars li:last-child:nth-child(odd) { grid-column: 1 / -1; } .bars li:last-child:nth-child(odd) .bar { grid-column: 3 / 8; } .bars li:last-child:nth-child(odd) .bv.nc { grid-column: 3 / 9; }
    }
    .bars .bv.nc { grid-column: 3 / 5; color: var(--muted); white-space: normal; }
    .bn .t { display: block; color: var(--ink); font-size: var(--fs-sm); } .bn .s { display: block; color: var(--muted); font-size: var(--fs-xs); overflow-wrap: anywhere; } .bn .code { white-space: nowrap; }
    .bar { height: 14px; border-radius: var(--r-sm); background: var(--slate-50); overflow: hidden; }
    .bar > span { display: block; height: 100%; background: var(--brand); } .bar > span.low { background: var(--gold); }
    .bv { font-size: var(--fs-sm); color: var(--ink); white-space: nowrap; } .bv small { color: var(--muted); font-size: var(--fs-xs); }
    @media (max-width: 640px) { .bars li { grid-template-columns: minmax(0, 1fr) auto; gap: var(--s-1) var(--s-3); } .bars .bar, .bars .bv, .bars .bv.nc { grid-column: 1 / -1; } }
    .loadline { margin: 0; color: var(--muted); font-size: var(--fs-sm); }
    .unread { margin: 0; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2) var(--s-3); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); }
    .bfoot { margin: auto 0 0; padding-top: var(--s-2); border-top: 1px solid var(--line); color: var(--muted); font-size: var(--fs-xs); }
    a.bfoot { color: var(--brand-700); font-size: var(--fs-sm); font-weight: 500; text-decoration: none; } a.bfoot:hover { text-decoration: underline; }
    .kb { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); }
    /* End-to-end run (22 Dec 2026): a card too narrow for its breakdown beside the figure puts it under the figure; a short
       breakdown then spreads over the room a longer one in the same row takes, so no card keeps a band of empty space. */
    @container kpi (max-width: 16rem) { .kb { flex: 1 1 auto; justify-content: space-evenly; } }
    .kr { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: var(--s-1); }
    .kl { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .kr i.d { width: 6px; height: 6px; border-radius: 50%; }
    .kb .g { background: var(--gold); } .kb .gr { background: var(--green); } .kb .s { background: var(--muted); } .kb .b { background: var(--brand); } .kb .p { background: var(--processing); }
    .kr b { font-weight: 500; color: var(--ink); font-variant-numeric: tabular-nums; text-align: right; }
    /* 30 Dec 2026 (no dead space): the lines share the card's width, one, two or three in a row, and every row is full. */
    .top { display: grid; gap: var(--s-4); }
    .now { container: now / inline-size; gap: var(--s-2); padding-block: var(--s-3); }
    .alerts { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: var(--s-2); }
    .alerts li { grid-column: span 6; min-width: 0; display: flex; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); color: var(--text); font-size: var(--fs-sm); }
    .alerts .aw { flex: 1 1 auto; min-width: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--s-2); } .aw small { color: var(--muted); font-size: var(--fs-xs); }
    @container now (min-width: 34rem) { .alerts li { grid-column: span 3; } }
    @container now (min-width: 34rem) and (max-width: 55.99rem) { .alerts li:last-child:nth-child(odd) { grid-column: span 6; } }
    @container now (min-width: 56rem) { .alerts li.third { grid-column: span 2; } }
    /* Two lines stand beside the title where the page is wide. */
    @media (min-width: 1280px) { .two > .now { flex-direction: row; align-items: center; gap: var(--s-4); } .two > .now > .alerts { flex: 1 1 auto; } }
    /* One line or none: beside "How relief works", as tall as it. The four steps stand two by two until the page is wide. */
    @media (min-width: 768px) {
      .top.one { grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); }
      .one > .path { justify-content: center; } .one > .path ol { grid-template-columns: repeat(2, minmax(0, 1fr)); } .one > .path li:nth-child(2)::after { content: none; }
      .one > .now > :not(.bhead) { flex: 1 1 auto; }
    }
    @media (min-width: 1520px) {
      .top.one { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
      .one > .path ol { grid-template-columns: repeat(4, minmax(0, 1fr)); } .one > .path li:nth-child(2)::after { content: '›'; }
    }
    .alerts .btn { flex: none; }
    .alerts .tag { min-width: var(--ctl-sm); justify-content: center; font-variant-numeric: tabular-nums; }
  `,
})
export class ReliefBoard {
  /** A batch's name as staff say it: `core/relief-batch-name.ts`. */
  protected readonly batchName = batchName;
  protected readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private readonly today = computed(() => this.serverClock.today());
  private readonly intakeApi = inject(ReliefIntakeApi);
  protected readonly q = plainQty;
  /**
   * New-user walk (16 Dec 2026): the family requests the Requests tab opens (Submitted relief needs), counted from that
   * queue, not the staff-draft count. Without a review assignment none show there, so the board says so and how to fix it.
   */
  protected readonly family = signal<
    { state: 'counted'; count: string; fresh: number; reviewing: number; oldest: string } | { state: 'no_assignment' | 'unknown' } | null
  >(null);
  protected readonly canAssign = computed(
    () =>
      !!this.access.signedIn() &&
      this.access.signedIn()?.id === this.access.current().id &&
      !this.access.viewingAs() &&
      (can(this.access.current(), 'access', 'Permissions', 'Grant') || can(this.access.current(), 'access', 'Permissions', 'Revoke')),
  );
  private readonly summaryApi = inject(SakunaOverviewApi);
  private readonly pinned = inject(PinnedDisasters);
  private readonly ids = inject(BarangayIds);
  private readonly stockApi = inject(ReliefStockApi);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly base = BASE;
  protected readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );

  private readonly summary = signal<SakunaSummary | null>(null);
  protected readonly inv = signal<InventoryContext | null>(null);
  protected readonly lots = signal<StockLot[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private epoch = 0;

  /**
   * D2 (25 Dec 2026): the stock and the hand-outs are counted from the person's own warehouses, and the programs are the
   * ones they are assigned to; what is left out reads 0 in an ordinary answer. The disaster office was told "No stock yet"
   * and "None giving now" while the MSWDO was handing out, so only the Super Admin, who is sent everything, reads "none".
   */
  protected readonly ownOnly = computed(() => !seesAllRelief(this.access));
  /** The person has no relief office or no warehouse: every stock and hand-out figure would be a 0 that means nothing. */
  protected readonly noWarehouse = computed(() => !!this.inv()?.unassigned);
  protected readonly fromMine = computed(() => (this.ownOnly() ? 'from your warehouses ' : ''));
  protected readonly noStock = computed(() => {
    // The line above the tabs says why, with its Try again (30 Dec 2026: "No stock yet." stood here meanwhile).
    if (this.stockFailed()) return 'The stock couldn’t be read, so nothing is listed here.';
    const c = this.inv();
    if (!c) return 'Stock recording is not available yet.';
    if (this.noWarehouse()) return 'You aren’t assigned to a warehouse yet, so no stock shows here. Ask the Super Admin.';
    if (!c.capabilities.view_inventory) return 'Your current access does not include the stock inventory.';
    return this.ownOnly() ? 'No stock yet in your warehouses. Receive stock to start.' : 'No stock yet. Receive stock to start.';
  });
  protected readonly notCounted = computed(() =>
    this.noWarehouse()
      ? 'Hand-outs are counted from your own warehouses, and you aren’t assigned to one yet.'
      : 'Relief figures are not available to you.',
  );
  protected readonly relief = computed(() => usable(this.summary()?.relief));
  protected readonly stock = computed(() => (this.noWarehouse() ? null : usable(this.summary()?.stock)));
  /** True once the week's summary has been read (or failed), so the loading line goes. */
  protected readonly summaryRead = computed(() => !!this.summary() || !!this.error());
  /**
   * Relief plan B4 (18 Dec 2026): the Requests badge and the first card count the same thing, the families' requests the
   * Requests list shows. The old staff-draft queue is no longer added in, and its tag is gone.
   */
  protected readonly tabCounts = computed(() => {
    const s = this.stock();
    return { requests: this.waitingCount(), stock: s && s.low_stock_lots ? s.low_stock_lots + ' low' : null };
  });
  protected waitingCount(): string | null {
    const f = this.family();
    return f?.state === 'counted' && f.count !== '0' ? f.count : null;
  }
  /** Beside the first figure: the requests not yet started, and those already being reviewed. */
  protected readonly waitingMix = computed(() => {
    const f = this.family();
    return f?.state === 'counted'
      ? [
          { label: 'Not started', n: f.fresh, tone: 'p' },
          { label: 'Started', n: f.reviewing, tone: 'g' },
        ]
      : [];
  });
  /** Beside the released figure: the families who got relief in the period. */
  protected readonly familiesReleased = computed(() => (this.byBrgy() ?? []).reduce((a, r) => a + r.families, 0));
  /** Beside Low stock: low, level unknown and fine, across every warehouse in the person's area. */
  protected readonly stockMix = computed(() => {
    const s = this.stock();
    if (!s) return [];
    return [
      { label: 'Low', n: s.low_stock_lots, tone: 'g' },
      { label: 'Not counted', n: s.unknown_lots, tone: 's' },
      { label: 'In stock', n: Math.max(0, s.lots - s.low_stock_lots - s.unknown_lots), tone: 'gr' },
    ];
  });
  /** Plan B5: Low stock opens Inventory's table with its Low filter on, across every warehouse (master table, 22 Dec 2026). */
  /** Inventory's rows (each item in each warehouse), as its Status filter sees them. */
  protected readonly tally = computed(() =>
    tallyRows(this.inv()?.warehouses ?? [], this.lots(), this.serverClock.near()).filter((r): r is ItemRow => r.kind === 'item'),
  );
  /** The low figure opens Inventory on Low only when one of its rows is Low, so the link never lands on an empty table. */
  protected readonly lowQuery = computed(() => (this.tally().some((r) => r.status === 'low') ? { status: 'low' } : null));
  /**
   * What the stock list covers: "5 of 12 batches in 3 warehouses, most urgent first". End-to-end run (22 Dec 2026): every
   * warehouse in use is read, not the first three, so a fourth warehouse's low or expired batch is never missed.
   */
  protected readonly stockLine = computed(() => {
    const n = this.lots().length,
      w = new Set(this.lots().map((l) => l.warehouse.id)).size;
    const where = w === 1 ? '1 warehouse' : w + ' warehouses';
    return `${Math.min(this.stockRows, n)} of ${n} ${n === 1 ? 'batch' : 'batches'} in ${where}, most urgent first`;
  });
  /** An even number, so that two in a row leave no gap at the end. */
  protected readonly stockRows = 6;
  /** A count for a card, or a dash when it is not known. */
  protected num(v: number | null | undefined) {
    return typeof v === 'number' ? String(v) : '–';
  }
  /**
   * Test matrix C5.3: Requests opens only for a reviewer of the program, or someone who can make one (the Super Admin);
   * for anyone else its links would end on "You need … a review assignment", so they are not links.
   */
  protected readonly needsOpen = computed(() => this.family()?.state !== 'no_assignment' || this.canAssign());
  /** The family requests in the first card. */
  protected waitingValue() {
    const f = this.family();
    return f?.state === 'counted' ? f.count : f ? '–' : '…';
  }
  protected waitingNote() {
    const f = this.family();
    if (f?.state === 'no_assignment')
      return this.canAssign() ? 'Open Requests to start reviewing' : 'Only reviewers see them. Ask the Super Admin.';
    if (f?.state === 'unknown') return 'Not counted';
    return 'Not decided yet';
  }
  /** Releases in the chosen period: the barangay rows' total when they are read, else the summary's count. */
  protected releasedValue() {
    if (this.noWarehouse()) return '–';
    const rows = this.byBrgy();
    if (rows) return String(rows.reduce((a, r) => a + r.releases, 0));
    const r = usable(this.periodSummary()?.relief);
    return r ? this.num(r.releases_in_range) : this.pBusy() || this.busy() ? '…' : '–';
  }
  /** Reports' own page opens only with its View (as Reports checks it). */
  protected readonly reportsOpen = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'reports-and-executive') &&
      can(this.access.current(), 'sakuna', 'Reports & executive', 'View'),
  );
  /**
   * Matrix G Q9 (24 Dec 2026): the figure counts the times relief was given in the period, so it opens the list that
   * counts the same: Reports' Relief given, on the same dates, disaster and barangay. Without Reports, it opens the
   * Handed out requests, and the note says that list has one row per family's request, on every date.
   */
  protected readonly releasedLink = computed<{ link: string[]; query: Record<string, string> | null; words: string } | null>(() => {
    if (this.reportsOpen())
      return { link: ['/sakuna/reports-and-executive'], query: this.reportsQuery(), words: 'See these hand-outs in Reports' };
    return this.needsOpen() ? { link: [this.base, 'needs'], query: { stage: 'given_out' }, words: 'See the handed-out requests' } : null;
  });
  protected releasedNote() {
    if (this.noWarehouse()) return 'You aren’t assigned to a warehouse yet';
    const what = this.ownOnly() ? 'Times relief was given, from your warehouses' : 'Times relief was given';
    return this.reportsOpen() || !this.needsOpen() ? what : what + '. The list shows each family’s request, all dates';
  }
  /** Reports on the board's period: the same days, the disaster when one is chosen, and the barangay chosen at the top. */
  protected readonly reportsQuery = computed<Record<string, string>>(() => {
    const today = this.today(),
      e = this.eventOf(),
      p = this.periods.find((x) => x.key === this.period()),
      b = this.barangay();
    const when: Record<string, string> = e
      ? { period: 'custom', from: e.started_on, to: e.ended_on ?? today, event: e.id }
      : p?.key === 'week'
        ? { period: '7' }
        : p?.key === 'month'
          ? { period: '30' }
          : { period: 'custom', from: today, to: today };
    return b ? { ...when, barangay: bareBarangay(b) } : when;
  });
  protected lowNote() {
    const s = this.stock(),
      own = this.ownOnly();
    if (this.noWarehouse()) return 'You aren’t assigned to a warehouse yet';
    if (!s) return 'Not counted';
    // 19 Dec 2026: with no batch at all, nothing is above its line yet.
    if (!s.lots) return own ? 'No stock yet in your warehouses' : 'No stock yet';
    if (!s.low_stock_lots) return own ? 'None low in your warehouses' : 'None below its low-stock level';
    return 'Below their low-stock level';
  }
  /** Stock on hand, the batches below their low-stock line first. */
  /** The batches most in need first: expired, out, uncounted, low, then the rest (21 Dec 2026). */
  protected readonly lowFirst = computed(() => {
    const now = this.serverClock.near();
    return [...this.lots()].sort((a, b) => URGENCY.indexOf(stockStatus(a, now)) - URGENCY.indexOf(stockStatus(b, now)));
  });
  protected readonly status = (l: StockLot) => STOCK_STATUS[stockStatus(l, this.serverClock.near())];
  protected readonly uncounted = (l: StockLot) => stockStatus(l) === 'uncounted';
  private readonly round = inject(CurrentRound);
  /** The stock could not be read: no line about it then means nothing. */
  private readonly stockFailed = signal(false);
  /** The server said whether this person reviews requests, or could not be asked: until then a refused list is not a failed one. */
  private readonly reviewerKnown = signal(false);
  protected readonly checking = computed(() => {
    const f = this.family(),
      r = this.ready();
    return (
      this.busy() ||
      !f ||
      !r ||
      ((f.state === 'unknown' || r.state === 'unknown') && !this.reviewerKnown()) ||
      (this.round.reading() && this.round.rows() === null)
    );
  });
  /**
   * 30 Dec 2026: with the requests unread this card said "Nothing needs you now.", with a tick. What could not be read is
   * named, also under the lines that were read. Someone without a review assignment is not told of lists that aren't theirs.
   */
  protected readonly unread = computed(() => {
    if (this.checking()) return '';
    const f = this.family()?.state;
    const what = [
      f === 'unknown' ? 'the requests to review' : '',
      f !== 'no_assignment' && this.ready()?.state === 'unknown' ? 'the families ready to hand out' : '',
      this.stockFailed() ? 'the stock' : '',
      this.round.rows() && !this.round.complete() ? 'the operations that end soon' : '',
    ].filter(Boolean);
    const last = what.pop();
    return last ? 'Couldn’t read ' + (what.length ? what.join(', ') + ' and ' + last : last) + ', so more may need you.' : '';
  });
  /**
   * Needs attention (redesign brief, 21 Dec 2026): the stock problems by kind, each opening Inventory's table with that
   * Status filter on, across every warehouse (master table, 22 Dec 2026), then the operations that end within a week.
   */
  protected readonly alerts = computed(() => {
    const out: {
      key: string;
      n: string;
      text: string;
      /** One fact that helps to choose what comes first: since when, or which items (30 Dec 2026). */
      more?: string;
      tone: string;
      go: string;
      link: string[];
      query: Record<string, string> | null;
    }[] = [];
    const now = this.serverClock.near(),
      since = (words: string, at: string) => (daysAgo(at, now) ? words + ' ' + daysAgo(at, now) : '');
    // Beginner-clear pass (Ella, 22 Dec 2026): what a person acts on first, the requests, then the stock.
    const f = this.family(),
      rd = this.ready();
    if (f?.state === 'counted' && f.count !== '0')
      out.push({
        key: 'review',
        n: f.count,
        text: f.count === '1' ? 'request to review' : 'requests to review',
        more: since(f.count === '1' ? 'sent' : 'oldest sent', f.oldest),
        tone: 'tone-blue',
        go: 'Review',
        link: [this.base, 'needs'],
        query: null,
      });
    if (rd?.state === 'counted' && rd.count !== '0')
      out.push({
        key: 'ready',
        n: rd.count,
        text: rd.count === '1' ? 'family ready to hand out' : 'families ready to hand out',
        more: since(rd.count === '1' ? 'approved' : 'first approved', rd.oldest),
        tone: 'tone-green',
        go: 'Hand out',
        link: [this.base, 'distribution-lookup'],
        query: null,
      });
    const rows = this.tally();
    for (const k of ALERTS) {
      const hit = rows.filter((r) => r.status === k.status),
        items = new Set(hit.map((r) => r.item.name)).size;
      if (items)
        out.push({
          key: k.status,
          n: String(items),
          text: items === 1 ? k.one : k.many,
          more: itemNames(hit),
          tone: STOCK_STATUS[k.status].tone,
          go: 'See them',
          link: [this.base, 'inventory'],
          query: { status: k.status },
        });
    }
    const seen = new Set<string>();
    for (const r of this.round.rows() ?? []) {
      const ends = Date.parse(r.closes_at),
        days = Math.ceil((ends - now) / 86400_000);
      // An operation set to stay open (far-off end) is not "ending".
      if (!r.open || seen.has(r.cycleId) || days < 0 || days > 7 || ends - Date.parse(r.opens_at) > 200 * 86400_000) continue;
      seen.add(r.cycleId);
      out.push({
        key: 'op:' + r.cycleId,
        n: dateShort(r.closes_at),
        text: r.label + (days === 0 ? ' ends today' : days === 1 ? ' ends tomorrow' : ' ends in ' + days + ' days'),
        tone: 'tone-sky',
        go: 'Open',
        link: [this.base, 'operations', r.cycleId],
        query: null,
      });
    }
    return out;
  });
  /** On a wide page the lines stand in threes, the last two or four of them in pairs, so that no line is alone in its row. */
  protected readonly inThrees = computed(() => {
    const n = this.alerts().length;
    return n - (n % 3 === 1 ? 4 : n % 3 === 2 ? 2 : 0);
  });
  /**
   * How relief works (Ella, 22 Dec 2026): stock in, an open operation, approving requests, handing out; each step opens
   * its tab and says its count.
   */
  protected readonly path = computed(() => {
    const s = this.stock(),
      f = this.family(),
      r = this.ready(),
      open = new Set((this.round.rows() ?? []).filter((o) => o.open).map((o) => o.cycleId)).size;
    const many = (n: number, one: string, more: string) => n + ' ' + (n === 1 ? one : more);
    return [
      {
        n: 1,
        label: 'Stock in',
        link: [this.base, 'inventory'],
        count: !s
          ? 'Inventory'
          : s.low_stock_lots
            ? s.low_stock_lots + ' low'
            : !s.lots && this.ownOnly()
              ? 'None in your warehouses'
              : many(s.lots, 'batch', 'batches'),
      },
      {
        n: 2,
        label: 'Open an operation',
        link: [this.base, 'operations'],
        // End-to-end run (22 Dec 2026): it counts the operations giving relief now, so it says so (Operations lists every open one).
        // D2: with none open among the programs read, only a full read of every program means that none gives relief.
        count: open
          ? open + ' giving now'
          : this.round.rows() === null || !this.round.complete()
            ? 'Operations'
            : this.ownOnly()
              ? 'None you can see'
              : 'None giving now',
      },
      {
        n: 3,
        label: 'Approve requests',
        link: this.needsOpen() ? [this.base, 'needs'] : null,
        count: f?.state === 'counted' ? f.count + ' to review' : this.needsOpen() ? 'Requests' : 'Reviewers only',
      },
      {
        n: 4,
        label: 'Hand out',
        link: [this.base, 'distribution-lookup'],
        count: r?.state === 'counted' ? r.count + ' ready' : 'Hand out',
      },
    ];
  });
  /** Reads the family-request queue, 20 at a time, up to 100. */
  /** Relief plan 5.2: families approved and not collected yet (Requests › Approved): approved, or stock reserved. */
  protected readonly ready = signal<
    { state: 'counted'; count: string; byBarangay: { label: string; n: number }[]; oldest: string } | { state: 'unknown' } | null
  >(null);
  protected readyValue() {
    const r = this.ready();
    return r?.state === 'counted' ? r.count : r ? '–' : '…';
  }
  protected readyNote() {
    const r = this.ready();
    return r?.state === 'counted'
      ? r.count === '0'
        ? 'None to hand out'
        : 'Approved, not handed out yet'
      : r
        ? this.family()?.state === 'no_assignment'
          ? 'Only reviewers see them. Ask the Super Admin.'
          : 'Could not be counted'
        : '';
  }
  /** Beside the figure: approved, and with stock reserved; both shown at zero too, so the card has no empty half. */
  protected readonly readyMix = computed(() => {
    const r = this.ready();
    if (r?.state !== 'counted') return [];
    const n = (label: string) => r.byBarangay.find((b) => b.label === label)?.n ?? 0;
    // Edge cases L23: packs released and not received yet, once the server lists them under Approved.
    const left = n('Left the warehouse');
    return [
      { label: 'Approved', n: n('Approved'), tone: 'gr' },
      { label: 'Stock held', n: n('Stock held'), tone: 'b' },
      ...(left ? [{ label: 'Left the warehouse', n: left, tone: 'b' }] : []),
    ];
  });
  /**
   * 19 Dec 2026: the requests on the waiting list (Requests › Waiting), read as Ready to hand out is: up to five pages of
   * 20, "100+" past them. Beside the figure, those whose next pack date is within a week, and the rest.
   */
  protected readonly waitList = signal<{ state: 'counted'; count: string; soon: number; later: number } | { state: 'unknown' } | null>(
    null,
  );
  /** Only for someone who can see the requests list: not while the person has no review assignment. */
  protected readonly showWaiting = computed(() => this.canView() && this.family()?.state !== 'no_assignment');
  protected waitValue() {
    const w = this.waitList();
    return w?.state === 'counted' ? w.count : w ? '–' : '…';
  }
  protected waitNote() {
    const w = this.waitList();
    return w?.state === 'counted'
      ? w.count === '0'
        ? 'None waiting'
        : 'Asked before their next pack date'
      : w
        ? 'Could not be counted'
        : '';
  }
  protected readonly waitMix = computed(() => {
    const w = this.waitList();
    // Shown at zero too (review at 1017 px, 22 Dec 2026), as To review is: the card never has an empty half.
    return w?.state === 'counted'
      ? [
          { label: 'Within 7 days', n: w.soon, tone: 'g' },
          { label: 'Later', n: w.later, tone: 's' },
        ]
      : [];
  });
  /** This page's reads still count: it was not read again, and the person is a reviewer as far as is known. */
  private counts(epoch: number) {
    return epoch === this.epoch && this.family()?.state !== 'no_assignment';
  }
  private async countWaiting(epoch: number) {
    try {
      const week = day(new Date(this.serverClock.near() + 7 * 86400_000));
      let count = 0,
        soon = 0,
        cursor: string | undefined;
      for (let page = 0; page < 5; page++) {
        const r = await this.intakeApi.queue({ contract: ASSESSMENT_CONTRACT, limit: 20, cursor, stage: 'waiting' });
        if (!this.counts(epoch)) return;
        count += r.items.length;
        soon += r.items.filter((i) => !!i.intake?.eligible_from && i.intake.eligible_from <= week).length;
        cursor = r.next_cursor ?? undefined;
        if (!cursor) break;
      }
      this.waitList.set({ state: 'counted', count: count + (cursor ? '+' : ''), soon, later: count - soon });
    } catch {
      if (this.counts(epoch)) this.waitList.set({ state: 'unknown' });
    }
  }
  private async countReady(epoch: number) {
    try {
      const by = new Map<string, number>(),
        approved: string[] = [];
      let count = 0,
        cursor: string | undefined;
      for (let page = 0; page < 5; page++) {
        const r = await this.intakeApi.queue({ contract: ASSESSMENT_CONTRACT, limit: 20, cursor, stage: 'approved' });
        if (!this.counts(epoch)) return;
        count += r.items.length;
        for (const i of r.items) {
          const s = i.intake?.stage,
            b = s === 'reserved' ? 'Stock held' : notReceivedYet(s) ? 'Left the warehouse' : 'Approved';
          by.set(b, (by.get(b) ?? 0) + 1);
          approved.push(stepAt(i.intake, 'approved'));
        }
        cursor = r.next_cursor ?? undefined;
        if (!cursor) break;
      }
      const byBarangay = [...by].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
      this.ready.set({ state: 'counted', count: count + (cursor ? '+' : ''), byBarangay, oldest: oldest(approved) });
    } catch {
      if (this.counts(epoch)) this.ready.set({ state: 'unknown' });
    }
  }
  /**
   * Live run X6 (25 Dec 2026): "Families waiting" stayed "…" for about 6 seconds, because the lists were read only after
   * the answer on whether the person reviews requests. All four are asked side by side now, and each figure shows as
   * soon as its own list is read to the end. For someone with no review assignment the lists are refused, and left out.
   */
  private async countFamily(epoch: number) {
    void this.countToReview(epoch);
    void this.countReady(epoch);
    void this.countWaiting(epoch);
    try {
      const ctx = await this.intakeApi.context();
      if (epoch !== this.epoch || ctx.capabilities.view_queue.allowed) return;
      this.family.set({ state: 'no_assignment' });
      this.ready.set({ state: 'unknown' });
      this.waitList.set({ state: 'unknown' });
    } catch {
      // Each list says for itself whether it could be counted.
    } finally {
      if (epoch === this.epoch) this.reviewerKnown.set(true);
    }
  }
  private async countToReview(epoch: number) {
    try {
      const sent: string[] = [];
      let count = 0,
        fresh = 0,
        cursor: string | undefined;
      for (let page = 0; page < 5; page++) {
        const r = await this.intakeApi.queue({ contract: ASSESSMENT_CONTRACT, limit: 20, cursor });
        if (!this.counts(epoch)) return;
        count += r.items.length;
        fresh += r.items.filter((i) => i.intake?.stage === 'requested').length;
        // An appeal waits since the family appealed, not since the request it is about.
        sent.push(
          ...r.items.map(
            (i) => (i.intake?.stage === 'appeal_under_review' && stepAt(i.intake, 'appeal_under_review')) || stepAt(i.intake, 'requested'),
          ),
        );
        if (!r.next_cursor) {
          this.family.set({ state: 'counted', count: String(count), fresh, reviewing: count - fresh, oldest: oldest(sent) });
          return;
        }
        cursor = r.next_cursor;
      }
      this.family.set({ state: 'counted', count: count + '+', fresh, reviewing: count - fresh, oldest: oldest(sent) });
    } catch {
      if (this.counts(epoch)) this.family.set({ state: 'unknown' });
    }
  }

  constructor() {
    inject(DestroyRef).onDestroy(() => this.epoch++);
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
    // Matrix G M11: another barangay at the top reads the hand-outs again (requests and stock stay the whole town).
    let first = true;
    effect(() => {
      this.barangay();
      if (first) {
        first = false;
        return;
      }
      untracked(() => void this.loadPeriod());
    });
  }

  async load() {
    const epoch = ++this.epoch;
    this.summary.set(null);
    this.family.set(null);
    this.ready.set(null);
    this.waitList.set(null);
    this.inv.set(null);
    this.lots.set([]);
    this.error.set('');
    this.stockFailed.set(false);
    this.reviewerKnown.set(false);
    if (!this.canView()) return;
    void this.loadPeriod();
    void this.countFamily(epoch);
    // D3 (25 Dec 2026): read for the person in view now, and again once the answer is old or a part of it was missing.
    void this.round.load(!!this.round.rows() && !this.round.complete());
    this.busy.set(true);
    const now = new Date(this.serverClock.near());
    const q: Record<string, string> = { from: day(new Date(now.getTime() - 6 * 86400_000)), to: day(now) };
    const errors: string[] = [];
    await Promise.all([
      this.summaryApi.summary(q).then(
        (s) => {
          if (epoch === this.epoch) this.summary.set(s);
        },
        (e) => errors.push(describeError(e)),
      ),
      this.loadStock(epoch).catch((e) => {
        errors.push(describeError(e));
        if (epoch === this.epoch) this.stockFailed.set(true);
      }),
    ]);
    if (epoch !== this.epoch) return;
    if (errors.length) this.error.set(errors[0]);
    this.busy.set(false);
  }

  private async loadStock(epoch: number) {
    // Remove warehouse (22 Dec 2026): the board counts and reads only the warehouses in use, as Inventory's list does.
    const c = withWarehousesInUse(await this.stockApi.context());
    if (epoch !== this.epoch) return;
    this.inv.set(c);
    if (!c?.capabilities.view_inventory) return;
    // Every batch: the server lists the oldest first, 50 at a time, so the newest were missed here (25 Dec 2026).
    const lots = await Promise.all(c.warehouses.map((w) => readAllLots(this.stockApi, w.id)));
    if (epoch === this.epoch) this.lots.set(lots.flat());
  }

  // ------------------------------------------------------------ board 5: releases by barangay and by item
  protected readonly periods = [
    { key: 'today', label: 'Today', words: 'today', days: 0 },
    { key: 'week', label: 'This week', words: 'this week', days: 6 },
    { key: 'month', label: 'Last 30 days', words: 'in the last 30 days', days: 29 },
  ] as const;
  /** Relief releases carry their disaster: an open disaster (as the sidebar pins them) is a period of its own. */
  /** Open disasters only (the pinned list leaves out ended ones), active first, then monitoring (matrix G). */
  protected readonly disasters = computed(() => this.pinned.ordered());
  protected readonly period = signal<string>('week');
  private readonly eventOf = computed(() => {
    const p = this.period();
    return p.startsWith('event:') ? (this.disasters().find((d) => d.id === p.slice(6)) ?? null) : null;
  });
  protected readonly periodWords = computed(() => {
    const e = this.eventOf();
    return e ? 'in ' + e.name : (this.periods.find((p) => p.key === this.period())?.words ?? 'this week');
  });
  /** The week is the page's own read; another period reads the summary for its own dates. */
  private readonly other = signal<SakunaSummary | null>(null);
  protected readonly pBusy = signal(false);
  protected readonly pError = signal('');
  private pEpoch = 0;
  /** Matrix G M11: the barangay chosen at the top, or '' for every barangay; the hand-out figures follow it. */
  protected readonly barangay = computed(() => {
    const f = this.access.scopeFilter();
    return f && f !== 'ALL' ? f : '';
  });
  private readonly periodSummary = computed(() => (this.period() === 'week' && !this.barangay() ? this.summary() : this.other()));
  protected readonly byBrgySrc = computed(() => newField<ReliefByBarangay[]>(this.periodSummary(), 'relief_by_barangay', ['relief']));
  protected readonly byItemSrc = computed(() => newField<ReliefByItem[]>(this.periodSummary(), 'relief_by_item', ['relief']));
  protected readonly byBrgy = computed(() => {
    const d = usable(this.byBrgySrc());
    if (!d || this.noWarehouse()) return null;
    const only = this.barangay() ? bareBarangay(this.barangay()).toLowerCase() : '';
    const rows = d
      .filter((r) => r.releases > 0 && (!only || bareBarangay(r.barangay).toLowerCase() === only))
      .sort((a, b) => b.releases - a.releases || a.barangay.localeCompare(b.barangay));
    const max = Math.max(1, ...rows.map((r) => r.releases));
    return rows.map((r) => ({ ...r, pct: Math.max(3, (r.releases / max) * 100) }));
  });
  protected readonly byItem = computed(() => (this.noWarehouse() ? null : usable(this.byItemSrc())));
  /** Each item's share bar, against the largest amount in the same unit (packs are not compared with litres). */
  protected readonly itemRows = computed(() => {
    const rows = this.byItem() ?? [],
      max = new Map<string, number>();
    for (const r of rows) max.set(r.unit, Math.max(max.get(r.unit) ?? 0, Number(r.quantity) || 0));
    return rows.map((r) => ({ ...r, pct: Math.max(3, ((Number(r.quantity) || 0) / (max.get(r.unit) || 1)) * 100) }));
  });
  protected readonly itemLine = computed(() => {
    const n = this.itemRows().length;
    return n + (n === 1 ? ' item ' : ' items ') + this.periodWords();
  });
  /** Review run 3 (19 Dec 2026): "1,200 packs", "1 pack"; measures stay as they are. */
  protected readonly unitFor = unitFor;
  protected readonly brgyLine = computed(() => {
    const rows = this.byBrgy() ?? [];
    const n = rows.reduce((a, r) => a + r.releases, 0),
      f = rows.reduce((a, r) => a + r.families, 0);
    return n + (n === 1 ? ' hand-out' : ' hand-outs') + ' · ' + f + (f === 1 ? ' family ' : ' families ') + this.periodWords();
  });
  /** The barangays in the person's scope with no release, as one line (never drawn as rows of zeros). */
  protected readonly noRelease = computed(() => {
    const me = this.access.current();
    const all = this.barangay() ? 1 : me.superAdmin || me.scope === 'lgu' ? BARANGAYS.length : me.scope.length;
    const n = Math.max(0, all - (this.byBrgy()?.length ?? 0));
    const mine = this.ownOnly() ? ' from your warehouses' : '';
    return n ? n + (n === 1 ? ' barangay: none handed out ' : ' barangays: none handed out ') + this.periodWords() + mine : '';
  });
  /** An exact decimal from the server ("1200.000") as staff read it ("1,200"), never rounded. */
  protected qty(q: string | number) {
    const [whole, frac = ''] = String(q).split('.');
    const f = frac.replace(/0+$/, '');
    return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? '.' + f : '');
  }
  protected setPeriod(p: string) {
    if (!['today', 'week', 'month'].includes(p) && !this.disasters().some((d) => 'event:' + d.id === p)) return;
    this.period.set(p);
    void this.loadPeriod();
  }
  private async loadPeriod() {
    const epoch = ++this.pEpoch;
    this.pError.set('');
    this.other.set(null);
    // Back to This week (the page's own read) while another period was still reading: that read no longer counts.
    this.pBusy.set(false);
    const e = this.eventOf(),
      p = this.periods.find((x) => x.key === this.period()),
      b = this.barangay();
    if ((!e && !b && (!p || p.key === 'week')) || !this.canView()) return;
    this.pBusy.set(true);
    const now = new Date(this.serverClock.near());
    try {
      const barangay_id = b ? (await this.ids.byName()).get(bareBarangay(b)) : undefined;
      if (b && !barangay_id) throw new ApiError(0, 'BARANGAY_UNKNOWN', 'Barangay not found');
      const s = await this.summaryApi.summary({
        ...(e
          ? { from: e.started_on, to: e.ended_on ?? day(now), event_id: e.id }
          : { from: day(new Date(now.getTime() - (p?.days ?? 6) * 86400_000)), to: day(now) }),
        ...(barangay_id ? { barangay_id } : {}),
      });
      if (epoch === this.pEpoch) this.other.set(s);
    } catch (e) {
      if (epoch === this.pEpoch) this.pError.set(describeError(e));
    } finally {
      if (epoch === this.pEpoch) this.pBusy.set(false);
    }
  }

  /** A batch with nothing free to give: used up, or all of what is there is held. */
  protected noneFree(l: StockLot): string {
    const on = l.balance.on_hand;
    return Number(on) > 0 ? `None free to give: ${plainQty(on)} ${unitFor(on, l.unit.unit_code)} on hand.` : 'Nothing left in this batch.';
  }
  protected freeShare(l: StockLot) {
    const on = Number(l.balance.on_hand),
      free = Number(l.balance.available);
    return on > 0 && Number.isFinite(free) ? Math.max(0, Math.min(100, (free / on) * 100)) : 0;
  }
}
