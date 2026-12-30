import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, ParamMap, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { keepInAddress } from '../../core/address-filters';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
import { BOARD_STYLES, BoardTabs } from '../board/board-kit';
import { TABLE_STYLES, TableSearch } from '../board/table-tools';
import { PageFrame } from '../page-frame';
import { ListState } from './live-bits';
import { FoundStatus, STATUS_KINDS, StatusKind, StatusRow, findStatuses } from './status-guide';

/**
 * System settings › Status labels (API mode): what each status means for the resident, who acts next, how it goes on and
 * whether the resident can still cancel (a page of its own since 26 Dec 2026; the shared board listed 17 words with Yes
 * and No, and one of them, "Mark to Release", is on no screen).
 *
 * One kind of record at a time, all of it open at once. The search looks through every kind, by the word staff read and
 * by the word in the resident's app, so "Under Review" shows each thing it can mean. Nothing is read from the server: the
 * words are the pages' own (`status-guide.ts`), so the page also opens when the connection doesn't.
 */
@Component({
  selector: 'app-live-status-labels',
  imports: [BoardTabs, Icon, ListState, PageFrame, RouterLink, TableSearch],
  template: `
    <app-page-frame [tab]="tab" active="status-labels" title="Status labels" desc="What each status means for the resident, who acts next, and how it goes on." pill="A guide for staff" />
    <div class="viewrow">
      <app-board-tabs label="Kinds of records" [tabs]="tabs" [selected]="searching() ? '' : kind().key" (selectedChange)="choose($event)" />
      <div class="vfields"><div role="search"><app-table-search label="Find a status" placeholder="Find a status" [value]="find()" (valueChange)="find.set($event)" /></div></div>
    </div>
    @if (!searching()) {
      <div class="duo">
        <section class="card" aria-labelledby="sl-way">
          <h2 id="sl-way">How it goes</h2>
          <p>{{ kind().lead }}</p>
          <dl>
            <div><dt>The usual way</dt><dd><ol class="way">@for (s of way(); track $index) { <li>@if ($index) { <span class="then" aria-hidden="true"><app-icon name="chevron" [size]="14" /></span> }<span [class]="'pill ' + s.tone">{{ s.word }}</span></li> }</ol></dd></div>
            @for (t of turns(); track t.when) {
              <div><dt>{{ t.when }}</dt><dd><ol class="way">@for (s of t.pills; track $index) { <li>@if ($index && t.steps) { <span class="then" aria-hidden="true"><app-icon name="chevron" [size]="14" /></span> }<span [class]="'pill ' + s.tone">{{ s.word }}</span></li> }</ol></dd></div>
            }
          </dl>
        </section>
        <section class="card" aria-labelledby="sl-know">
          <h2 id="sl-know">Good to know</h2>
          <ul>@for (t of kind().know; track t) { <li>{{ t }}</li> }</ul>
          @if (opens()) { <a class="btn" [routerLink]="kind().page.path">{{ kind().page.text }}</a> }
        </section>
      </div>
    }
    <section class="bcard tcard" aria-labelledby="sl-h">
      <div class="bhead"><h2 id="sl-h">{{ searching() ? 'Statuses found' : 'Each status' }}</h2><span class="tcount">{{ rows().length }}</span></div>
      <app-list-state [loading]="false" error="" [count]="rows().length" what="the statuses" empty="No status matches this." icon="search" />
      @if (rows().length) {
        <table class="blist tlist as-cards wide says">
          <caption class="sr-only">Each status, what it means and who acts next</caption>
          <thead><tr><th>Status</th>@if (searching()) { <th>Where</th> }<th>What it means</th><th>Who acts next</th>@if (cancels()) { <th>Can still cancel</th> }</tr></thead>
          <tbody>
            @for (x of rows(); track $index) {
              <tr>
                <td data-label="Status"><span class="st"><span [class]="'pill ' + x.row.tone">{{ x.row.word }}</span>@if (x.row.when) { <span class="s">{{ x.row.when }}</span> }@if (x.row.app) { <span class="s">In the app: {{ x.row.app }}</span> }</span></td>
                @if (searching()) { <td data-label="Where"><button type="button" class="rowpick" (click)="choose(x.kind.key)">{{ x.kind.label }}</button></td> }
                <td data-label="What it means">{{ x.row.means }}</td>
                <td class="next" data-label="Who acts next"><span><b>{{ x.row.who }}</b> {{ x.row.does }}</span></td>
                @if (cancels()) { <td class="can" data-label="Can still cancel">{{ x.row.cancel ? 'Yes' : 'No' }}</td> }
              </tr>
            }
          </tbody>
        </table>
      } @else { <button type="button" class="btn small all" (click)="choose(kind().key)">Show {{ kind().label }}</button> }
    </section>
  `,
  styles:
    BOARD_STYLES +
    TABLE_STYLES +
    `
    :host { gap: var(--s-3); }
    .duo { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 3fr); gap: var(--s-3); }
    .duo .card { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; font-size: var(--fs-sm); color: var(--slate); }
    .duo h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; color: var(--ink); }
    .duo p { margin: 0; }
    .duo .btn { margin-top: auto; align-self: flex-start; }
    .duo ul { flex: 1 1 auto; justify-content: space-evenly; margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: var(--s-2); }
    .duo ul li { padding-left: var(--s-3); border-left: 2px solid var(--brand-200); }
    dl { flex: 1 1 auto; margin: 0; display: flex; flex-direction: column; } dl > div { flex: 1 1 auto; }
    dl > div { display: grid; grid-template-columns: minmax(0, 12rem) minmax(0, 1fr); align-items: center; gap: var(--s-1) var(--s-3); padding: var(--s-2) 0; border-top: 1px solid var(--line); }
    dt, dd { margin: 0; }
    .way { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-2); margin: 0; padding: 0; list-style: none; }
    .way li { display: inline-flex; align-items: center; gap: var(--s-2); }
    .then { display: inline-flex; color: var(--muted); }
    .tcard > .bhead { padding-bottom: var(--s-3); }
    .says tbody tr, .says tbody tr:hover { cursor: default; background: none; }
    .says th, .says td { text-align: left; vertical-align: top; }
    .says th:first-child { width: 24%; }
    .says b { font-weight: 500; color: var(--ink); }
    .st { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-1); } .st .s { font-weight: 400; }
    .says button.rowpick { color: var(--brand-700); text-decoration: underline; }
    .all { align-self: center; margin: 0 0 var(--s-4); }
    @media (max-width: 1100px) { .duo { grid-template-columns: minmax(0, 1fr); } }
    /* 30 Dec 2026 (no dead space): one under the other these two cards are as wide as the page, so their lines stand in two columns; the usual way, and one left over, take a whole line. */
    @media (min-width: 620px) and (max-width: 1100px) {
      .duo ul { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-2) var(--s-6); }
      .duo ul li:last-child:nth-child(odd) { grid-column: 1 / -1; }
      dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--s-6); }
      dl > div { grid-template-columns: minmax(0, 1fr); align-content: center; }
      dl > div:first-child, dl > div:last-child:nth-child(even) { grid-column: 1 / -1; grid-template-columns: minmax(0, 12rem) minmax(0, 1fr); }
    }
    /* As a card three short parts: the status, with "Can still cancel" at its right end; what it means; who acts next. */
    @media (max-width: 960px) {
      .says tbody tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--s-1) var(--s-3); }
      .says tbody td { grid-column: 1 / -1; justify-content: flex-start; align-items: baseline; }
      .says tbody td::before { content: none; }
      .says tbody td:first-child { grid-column: 1; }
      .says tbody td.next::before { content: 'Next:'; margin: 0; }
      .says tbody td.can { grid-area: 1 / 2; }
      .says tbody td.can::before { content: attr(data-label) ':'; margin: 0; }
    }
    /* The search takes what is left beside the kinds, or a whole line under them. */
    .vfields { flex: 1 1 14rem; } .vfields > [role='search'] { flex: 1 1 auto; }
    @media (max-width: 560px) { dl > div { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class LiveStatusLabels {
  private readonly access = inject(AccessService);
  protected readonly tab = tabByKey('settings')!;
  protected readonly tabs = STATUS_KINDS.map((k) => ({ label: k.label, value: k.key }));

  protected readonly find = signal('');
  protected readonly searching = computed(() => !!this.find().trim());
  /** The kind that was chosen, here or in a link. Until then it is the first one whose own list this person may open. */
  private readonly chosen = signal<string | null>(null);
  private readonly mayOpen = (k: StatusKind) => k.page.subs.some((sub) => canOpenSub(this.access.current(), k.page.tab, sub));
  protected readonly kind = computed(
    () => STATUS_KINDS.find((k) => k.key === this.chosen()) ?? STATUS_KINDS.find(this.mayOpen) ?? STATUS_KINDS[0],
  );
  protected readonly opens = computed(() => this.mayOpen(this.kind()));

  private readonly pills = (words: string[]) => words.map((w) => this.kind().rows.find((r) => r.word === w)!);
  protected readonly way = computed<StatusRow[]>(() => this.pills(this.kind().way));
  protected readonly turns = computed(() => this.kind().turns.map((t) => ({ ...t, pills: this.pills(t.words) })));
  protected readonly rows = computed<FoundStatus[]>(() =>
    this.searching() ? findStatuses(this.find()) : this.kind().rows.map((row) => ({ kind: this.kind(), row })),
  );
  /** Residents can cancel Dokyu requests and Tulong applications only: elsewhere the column would say No to the end. */
  protected readonly cancels = computed(() => this.rows().some((x) => x.row.cancel !== undefined));

  protected choose(key: string) {
    this.chosen.set(key);
    this.find.set('');
  }

  constructor() {
    this.readAddress(inject(ActivatedRoute).snapshot.queryParamMap);
    keepInAddress(
      () => ({ kind: this.chosen(), q: this.find().trim() || null }),
      (q) => this.readAddress(q),
    );
  }
  private readAddress(q: ParamMap) {
    const kind = q.get('kind');
    this.chosen.set(STATUS_KINDS.some((k) => k.key === kind) ? kind : null);
    this.find.set(q.get('q') ?? '');
  }
}
