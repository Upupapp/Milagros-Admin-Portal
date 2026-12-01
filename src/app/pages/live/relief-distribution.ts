import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { AccessService, can, canOpenSub, visibleBarangays } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { BARANGAYS } from '../../core/barangays';
import { dateTime } from '../../core/dates';
import { BarangayIds } from '../../core/incident-register-api';
import { tabByKey } from '../../core/nav';
import { BlockState, Source, figuresOf, formatCount, plural, rangeText, stateOf } from '../../core/overview';
import { printSheet } from '../../core/print';
import { ReliefDistribution, ReliefDistributionApi, ReliefItemFigures } from '../../core/relief-distribution-api';
import { last90 } from '../../core/sakuna-analytics-api';
import { BOARD_STYLES, BoardTab, BoardTabs } from '../board/board-kit';
import { KpiCard } from '../kpi-card';
import { OverviewBlock } from '../overview/overview-block';
import { PageFrame } from '../page-frame';
import { ExportButtons } from './export-buttons';

const BASE = '/sakuna/reports-and-executive';
const SUBJECT = 'Relief distribution figures';

/** "Family food pack 120 pack · Rice 50 kg" for one barangay's items. */
const itemsLine = (items: ReliefItemFigures[]) => items.map((i) => i.item + ' ' + i.quantity + ' ' + i.unit).join(' · ');

/**
 * Sakuna › Reports & executive › Relief distribution (owner, 1 Dec 2026; API builds): the relief releases recorded in a
 * period, by the barangay each went to and by item, with totals and the newest releases. The figures are the server's
 * (`GET /staff/sakuna-analytics/relief-distribution`, Relief & logistics View and a relief office); the page itself is a
 * Reports & executive page. Print uses the figures on screen; Excel and PDF ask the server (Export reports on Reports &
 * executive, audited), as the other Sakuna downloads do.
 */
@Component({
  selector: 'app-relief-distribution',
  imports: [PageFrame, BoardTabs, KpiCard, OverviewBlock, ExportButtons],
  template: `
    <app-page-frame [tab]="tab" active="reports-and-executive" title="Relief distribution" [board]="true" [live]="true" icon="box"
      desc="Relief released to each barangay in the period you choose: what went out, how many releases and how many families. Relief stock is test data until the LGU confirms the stock records." />
    <app-board-tabs label="Report views" [tabs]="views" selected="relief" />
    @if (!canView()) {
      <p class="bempty">This page needs Reports &amp; executive access. Ask an administrator for it.</p>
    } @else {
      <section class="bcard" aria-labelledby="rd-f">
        <div class="bhead">
          <h2 id="rd-f">Period and barangays</h2>
          <div class="acts">
            <button type="button" class="btn small" [disabled]="!data()" (click)="print()">Print</button>
            @if (canExport()) { <app-export-buttons dataset="relief-distribution" [query]="query()" label="Download" /> }
          </div>
        </div>
        <div class="dates">
          <label class="fp"><span class="pl">From</span><input type="date" [value]="from()" [max]="to()" (change)="setDay('from', $any($event.target).value)" /></label>
          <label class="fp"><span class="pl">To</span><input type="date" [value]="to()" [min]="from()" (change)="setDay('to', $any($event.target).value)" /></label>
          <span class="muted">{{ rangeWords() }}</span>
        </div>
        <fieldset class="checks">
          <legend>Barangays <span class="muted">· none ticked: every barangay in your access</span></legend>
          @for (b of barangays(); track b.id) {
            <label class="check"><input type="checkbox" [checked]="chosen().includes(b.id)" (change)="toggle(b.id, $any($event.target).checked)" />{{ b.name }}</label>
          }
          @if (chosen().length) { <button type="button" class="linkish" (click)="chosen.set([])">Clear the barangays</button> }
        </fieldset>
      </section>

      @if (data(); as d) {
        <section class="cards" aria-label="Totals">
          <app-kpi-card label="Releases" icon="box" tone="tone-brand-soft" [value]="formatCount(d.totals.releases)" note="Relief releases recorded in this period" [chart]="false" />
          <app-kpi-card label="Families reached" icon="users" tone="tone-green" [value]="formatCount(d.totals.families)" [note]="familiesNote()" [chart]="false" />
          <app-kpi-card label="Barangays reached" icon="home" tone="tone-blue" [value]="formatCount(d.totals.barangays)" note="With at least one release" [chart]="false" />
          <app-kpi-card label="Items released" icon="tag" tone="tone-gold" [value]="formatCount(d.by_item.length)" note="Item and unit pairs" [chart]="false" />
        </section>
      }

      <div class="blocks">
        <app-overview-block heading="Releases by barangay" span="half" [subject]="subject" [state]="state()" [source]="source()" [error]="error()" (retry)="load()"
          caption="Most releases first · what each barangay received" emptyText="No relief was released in this period." [chips]="['Test stock']">
          <div class="scroll-x fit" tabindex="0" role="region" aria-label="Releases by barangay; scroll sideways for every column"><table class="as-cards"><caption class="sr-only">Releases by barangay</caption>
            <thead><tr><th>Barangay</th><th>Releases</th><th>Families</th><th>Items released</th></tr></thead>
            <tbody>@for (b of data()?.by_barangay ?? []; track b.barangay_id) {
              <tr><td>{{ b.barangay }}</td><td data-label="Releases"><b>{{ formatCount(b.releases) }}</b></td><td data-label="Families">{{ formatCount(b.families) }}</td><td data-label="Items released">{{ items(b.items) }}</td></tr>
            }</tbody>
          </table></div>
        </app-overview-block>

        <app-overview-block heading="Releases by item" span="half" [subject]="subject" [state]="state()" [source]="source()" [error]="error()" (retry)="load()"
          caption="Item name A to Z · quantities added up exactly" emptyText="No relief was released in this period." [chips]="['Test stock']">
          <div class="scroll-x fit" tabindex="0" role="region" aria-label="Releases by item; scroll sideways for every column"><table class="as-cards"><caption class="sr-only">Releases by item</caption>
            <thead><tr><th>Item</th><th>Quantity</th><th>Releases</th><th>Families</th><th>Barangays</th></tr></thead>
            <tbody>@for (i of data()?.by_item ?? []; track i.item_id + i.unit) {
              <tr><td>{{ i.item }}</td><td data-label="Quantity"><b>{{ i.quantity }}</b> {{ i.unit }}</td><td data-label="Releases">{{ formatCount(i.releases) }}</td><td data-label="Families">{{ formatCount(i.families) }}</td><td data-label="Barangays">{{ formatCount(i.barangays) }}</td></tr>
            }</tbody>
          </table></div>
        </app-overview-block>

        <app-overview-block heading="Newest releases" span="full" [subject]="subject" [state]="state()" [source]="source()" [error]="error()" (retry)="load()"
          caption="The 25 newest in this period, newest first · no family is named" emptyText="No relief was released in this period.">
          <div class="scroll-x fit" tabindex="0" role="region" aria-label="Newest releases; scroll sideways for every column"><table class="as-cards"><caption class="sr-only">Newest releases</caption>
            <thead><tr><th>Recorded</th><th>Barangay</th><th>Item</th><th>Quantity</th><th>Warehouse</th></tr></thead>
            <tbody>@for (r of data()?.newest ?? []; track $index) {
              <tr><td>{{ when(r.recorded_at) }}</td><td data-label="Barangay">{{ r.barangay }}</td><td data-label="Item">{{ r.item }}</td><td data-label="Quantity">{{ r.quantity }} {{ r.unit }}</td><td data-label="Warehouse">{{ r.warehouse }}</td></tr>
            }</tbody>
          </table></div>
        </app-overview-block>
      </div>
      @if (leftOut()) { <p class="bnote">{{ leftOut() }}</p> }
    }
  `,
  styles:
    BOARD_STYLES +
    `
    .acts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .dates { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); }
    .fp { display: inline-flex; align-items: center; gap: var(--s-1); min-height: var(--ctl); padding: 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-sm); max-width: 100%; }
    .fp:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; border-color: var(--brand); box-shadow: var(--focus-ring); }
    .fp input { border: 0; background: transparent; color: var(--ink); font: inherit; min-height: var(--ctl-sm); } .fp input:focus-visible { outline: none; }
    .pl { color: var(--muted); }
    .checks { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 10rem), 1fr)); gap: var(--s-1) var(--s-3); margin: 0; padding: 0; border: 0; min-width: 0; }
    .checks legend { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); margin-bottom: var(--s-2); padding: 0; }
    .check { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--ink); min-height: var(--ctl-sm); }
    .linkish { justify-self: start; }
    .cards { --kpi-h: 117.3px; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: var(--s-4); }
    .blocks { display: grid; gap: var(--s-3); grid-template-columns: minmax(0, 1fr); }
    @media (min-width: 1000px) { .blocks { grid-template-columns: repeat(6, minmax(0, 1fr)); } }
    td b { font-weight: 500; }
  `,
})
export class ReliefDistributionPage {
  private readonly access = inject(AccessService);
  private readonly api = inject(ReliefDistributionApi);
  private readonly ids = inject(BarangayIds);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly subject = SUBJECT;
  protected readonly formatCount = formatCount;
  protected readonly when = dateTime;
  protected readonly views: BoardTab[] = [
    { label: 'Executive brief', link: BASE, value: 'board' },
    { label: 'Report library', link: BASE + '/library' },
    { label: 'Relief distribution', link: BASE + '/relief', value: 'relief' },
    { label: 'After-action', link: BASE + '/afteraction' },
  ];

  protected readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'reports-and-executive') &&
      can(this.access.current(), 'sakuna', 'Reports & executive', 'View'),
  );
  /** Excel and PDF: Export reports on Reports & executive, as the saved reports' downloads. The server checks it again. */
  protected readonly canExport = computed(
    () => this.canView() && can(this.access.current(), 'sakuna', 'Reports & executive', 'Export reports'),
  );

  readonly from = signal(last90().from);
  readonly to = signal(last90().to);
  /** Barangay ids ticked; none: every barangay in the person's access. */
  readonly chosen = signal<string[]>([]);
  /** The barangays the person may choose: their Sakuna scope, by id (ids from the server's barangay list). */
  private readonly idOf = signal<Map<string, string>>(new Map());
  protected readonly barangays = computed(() => {
    const names = visibleBarangays(this.access.current(), this.tab) ?? BARANGAYS.map((b) => b.name),
      ids = this.idOf();
    return names.flatMap((name) => (ids.has(name) ? [{ id: ids.get(name)!, name }] : []));
  });

  readonly query = computed(() => ({
    from: this.from(),
    to: this.to(),
    ...(this.chosen().length ? { barangay_ids: [...this.chosen()].sort().join(',') } : {}),
  }));
  readonly source = signal<Source<ReliefDistribution> | null>(null);
  readonly error = signal<unknown>(undefined);
  readonly data = computed(() => figuresOf(this.source()));
  readonly state = computed<BlockState>(() =>
    stateOf(this.source(), { error: this.error() ? 'x' : undefined, isEmpty: (d) => d.totals.releases === 0 }),
  );
  protected readonly rangeWords = computed(() =>
    this.from() && this.to() && this.from() <= this.to() ? rangeText(this.from(), this.to()) : '',
  );
  protected readonly familiesNote = computed(() => {
    const n = this.data()?.totals.releases_without_family ?? 0;
    return n ? plural(n, 'release has', 'releases have') + ' no family recorded' : 'Different families, as recorded';
  });
  protected readonly leftOut = computed(() => {
    const l = this.data()?.left_out;
    if (!l) return '';
    const parts = [
      l.no_barangay_recorded ? plural(l.no_barangay_recorded, 'release has', 'releases have') + ' no barangay recorded' : '',
      l.outside_your_barangays
        ? plural(l.outside_your_barangays, 'release went', 'releases went') + ' to barangays outside your access'
        : '',
    ].filter(Boolean);
    return parts.length ? 'Not in these figures: ' + parts.join('; ') + '.' : '';
  });
  protected items(items: ReliefItemFigures[]) {
    return itemsLine(items);
  }

  private epoch = 0;
  private controller: AbortController | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
    this.ids.byName().then(
      (m) => this.idOf.set(m),
      () => this.idOf.set(new Map()),
    );
    effect(() => {
      this.access.current();
      this.query();
      untracked(() => void this.load());
    });
  }

  setDay(k: 'from' | 'to', v: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
    (k === 'from' ? this.from : this.to).set(v);
  }
  toggle(id: string, on: boolean) {
    this.chosen.update((ids) => (on ? [...new Set([...ids, id])] : ids.filter((x) => x !== id)));
  }

  async load() {
    const epoch = ++this.epoch;
    this.controller?.abort();
    this.controller = new AbortController();
    this.source.set(null);
    this.error.set(undefined);
    if (!this.canView() || this.from() > this.to()) return;
    try {
      const d = await this.api.get(this.query(), this.controller.signal);
      if (epoch !== this.epoch) return;
      this.source.set({ status: 'available', reasons: [], complete: true, checked_at: d.generated_at, data: d });
    } catch (e) {
      if (epoch !== this.epoch || (e as Error)?.name === 'AbortError') return;
      // Relief & logistics refused (no View, no relief office, a barangay outside the person's access): the reason, never 0.
      if (e instanceof ApiError && e.status === 403)
        this.source.set({ status: 'denied', reasons: [e.code], complete: false, checked_at: new Date().toISOString(), data: null });
      else this.error.set(e);
    }
  }

  /** The figures on screen, on A4: by barangay and item, then the totals. Nothing is sent or stored. */
  print() {
    const d = this.data();
    if (!d) return;
    const rows: (string | number)[][] = d.by_barangay.flatMap((b) =>
      b.items
        .map((i) => [b.barangay, i.item, i.quantity + ' ' + i.unit, i.releases, ''])
        .concat([[b.barangay, 'All items', '', b.releases, b.families]]),
    );
    printSheet({
      title: 'Relief distribution',
      lines: [
        rangeText(d.range.from, d.range.to),
        this.chosen().length
          ? 'Barangays: ' +
            this.barangays()
              .filter((b) => this.chosen().includes(b.id))
              .map((b) => b.name)
              .join(', ')
          : 'Every barangay in your access',
        plural(d.totals.releases, 'release', 'releases') +
          ' · ' +
          plural(d.totals.families, 'family', 'families') +
          ' reached · relief stock is test data',
        this.leftOut(),
      ],
      heads: ['Barangay', 'Item', 'Quantity', 'Releases', 'Families'],
      rows,
      empty: 'No relief was released in this period.',
      by: this.access.current().role,
    });
  }
}
