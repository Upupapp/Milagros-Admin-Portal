import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { describeError, noSuchRecord } from '../../core/api-client';
import { Affected, CasualtyListKept, DisastersApi, SECTORS, SECTOR_LABEL, SectorCell } from '../../core/disasters-api';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
import { BOARD_STYLES, BoardTabs } from '../board/board-kit';
import { NotHere } from '../not-here';
import { BannerFigure, PageFrame } from '../page-frame';
import { BASE, disasterViews, wholeMunicipality } from './disasters';
import { fileNameOf, saveBlob } from './export-buttons';
import { ListState } from './live-bits';
import { Toasts } from '../../core/toast';
import { num } from '../../core/money';
import { exportFileName } from '../../core/file-names';

const fmt = (v: SectorCell | number | null | undefined) => (v === null || v === undefined ? '–' : typeof v === 'number' ? num(v) : v);

/**
 * Sakuna step 5b (Kim, 19 Nov 2026; Sakuna restructure Option A, mockup A3): who a disaster affected, by barangay and
 * sector (`/sakuna/disasters/:id/affected`). "Affected" is the families named in the disaster's validated damage
 * assessments and everyone in them, each person counted once; sectors come from the resident registry. A count of 1 to
 * 4 shows as "<5". Municipal staff who consolidate assessments or manage disasters also see, and export, the named
 * farmers and fisherfolk for BFAR and DA reports.
 */
@Component({
  selector: 'app-disaster-affected',
  imports: [PageFrame, BoardTabs, Icon, ListState, RouterLink, NotHere],
  template: `
    @if (missing()) {
      <app-not-here what="disaster" why="There is no disaster record at this link." [to]="base" label="Back to disasters" />
    } @else {
    <app-page-frame [tab]="tab" active="disasters" title="Affected people" [board]="true" [live]="true" icon="users" [figures]="figures()" [desc]="desc()">
      @if (data()) { <button inBanner type="button" class="btn light" [disabled]="busyExport()" (click)="exportPart('sectors')"><app-icon name="download" [size]="16" />Export sector report</button> }
    </app-page-frame>
    <app-board-tabs label="Disaster views" [tabs]="views()" selected="affected" />
    @if (note()) { <p class="note" role="status">{{ note() }}</p> }
    <app-list-state [loading]="busy()" [error]="error()" [count]="data() ? 1 : 0" what="figures" empty="" (retry)="load()" />
    @if (data(); as a) {
      <p class="hint">Counts cover the {{ a.coverage.families_named }} {{ a.coverage.families_named === 1 ? 'family' : 'families' }} named in {{ a.coverage.assessments_validated }} validated damage {{ a.coverage.assessments_validated === 1 ? 'assessment' : 'assessments' }}@if (a.coverage.families_reported !== null && a.coverage.families_reported > a.coverage.families_named) {, of {{ a.coverage.families_reported }} families reported}. A person can be in more than one sector. 1 to 4 people show as "&lt;5".</p>
      <section class="bcard rise d1" aria-labelledby="af-h">
        <div class="bhead"><div><h2 id="af-h">By barangay</h2><p class="bnote">Sectors from the resident registry</p></div></div>
        @if (a.by_barangay.length) {
          <!-- FI-57 (24 Dec 2026): below 60rem each barangay is a short card (styles.css, table.as-cards.wide). -->
          <div class="scroll-x" tabindex="0" aria-label="Affected people by barangay and sector"><table class="as-cards wide"><caption class="sr-only">By barangay</caption>
            <thead><tr><th scope="col">Barangay</th><th scope="col" class="num">Families</th><th scope="col" class="num">People</th>@for (s of sectors; track s) { <th scope="col" class="num">{{ label[s] }}</th> }</tr></thead>
            <tbody>
              @for (r of a.by_barangay; track r.barangay) { <tr><td>@if (canDamage()) {<a routerLink="/sakuna/damage-and-needs" [queryParams]="{ event: id(), barangay: r.barangay }">{{ r.barangay }}</a>} @else {<ng-container>{{ r.barangay }}</ng-container>}</td><td class="num" data-label="Families">{{ fmt(r.families) }}</td><td class="num" data-label="People">{{ fmt(r.people) }}</td>@for (s of sectors; track s) { <td class="num" [attr.data-label]="label[s]">{{ fmt(r[s]) }}</td> }</tr> }
              <tr class="tot"><td>All barangays</td><td class="num" data-label="Families">{{ fmt(a.totals.families) }}</td><td class="num" data-label="People">{{ fmt(a.totals.people) }}</td>@for (s of sectors; track s) { <td class="num" [attr.data-label]="label[s]">{{ fmt(a.totals[s]) }}</td> }</tr>
            </tbody>
          </table></div>
        } @else { <p class="bempty">No family is named in a validated damage assessment for this disaster yet.</p> }
      </section>
      <section class="bcard rise d2" aria-labelledby="ff-h">
        <div class="bhead"><div><h2 id="ff-h">Farmers and fisherfolk</h2><p class="bnote">For BFAR and DA reports</p></div>
          @if (a.farmers_fisherfolk?.length) { <button type="button" class="btn" [disabled]="busyExport()" (click)="exportPart('farmers')"><app-icon name="download" [size]="16" />Export names (CSV)</button> }</div>
        <dl class="kvs"><div><dt>Farmers affected</dt><dd>{{ fmt(a.totals.farmers) }}</dd></div><div><dt>Fisherfolk affected</dt><dd>{{ fmt(a.totals.fisherfolk) }}</dd></div></dl>
        @if (a.farmers_fisherfolk; as list) {
          @if (list.length) {
            <div class="scroll-x" tabindex="0" aria-label="Affected farmers and fisherfolk; scroll sideways if needed"><table><caption class="sr-only">Farmers and fisherfolk</caption>
              <thead><tr><th scope="col">Name</th><th scope="col">Barangay</th><th scope="col">Sector</th><th scope="col">RSBSA number</th><th scope="col">FishR number</th></tr></thead>
              <tbody>@for (p of list; track $index) { <tr><td>{{ p.name }}</td><td>{{ p.barangay }}</td><td>{{ sectorOf(p) }}</td><td>{{ p.rsbsa_no ?? 'Not recorded' }}</td><td>{{ p.fishr_no ?? 'Not recorded' }}</td></tr> }</tbody>
            </table></div>
          } @else { <p class="bempty">No farmer or fisherfolk is among the people named so far.</p> }
        } @else { <p class="bnote">Names are shown to municipal staff who consolidate damage assessments or manage disasters.</p> }
      </section>
    }
    }
  `,
  styles:
    BOARD_STYLES +
    `
    .hint { margin: 0; font-size: var(--fs-sm); color: var(--muted); }
    table { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); }
    th, td { text-align: left; padding: var(--s-2); border-bottom: 1px solid var(--line); white-space: nowrap; }
    th { font-size: var(--fs-xs); color: var(--muted); font-weight: 600; }
    td.num, th.num { font-variant-numeric: tabular-nums; }
    tr.tot td { font-weight: 600; border-bottom: 0; }
    /* The figure at the tile's far end, so a tile across half the page is not empty beside a single number. */
    .kvs > div { flex-direction: row; align-items: center; justify-content: space-between; }
    .kvs dd { font-size: var(--fs-xl); font-weight: 600; }
    /* Nine short figures a barangay: three to a line, two on a phone, each under its label. */
    @media (max-width: 960px) {
      .as-cards.wide tbody tr { display: grid !important; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)) !important; gap: var(--s-2) var(--s-4) !important; }
      .as-cards.wide tbody td:first-child { grid-column: 1 / -1; }
    }
  `,
})
export class DisasterAffectedPage {
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly api = inject(DisastersApi);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly sectors = SECTORS;
  protected readonly label = SECTOR_LABEL;
  protected readonly fmt = fmt;
  protected readonly id = signal('');
  protected readonly data = signal<Affected | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** N4: the address leads to no disaster: a panel with the way back to the list. */
  protected readonly missing = signal(false);
  protected readonly base = BASE;
  protected readonly busyExport = signal(false);
  protected readonly note = signal('');
  private epoch = 0;
  /** FI-19 (24 Dec 2026): a barangay's row opens its damage report for this disaster, for those who open Damage & needs. */
  protected readonly canDamage = computed(() => canOpenSub(this.access.current(), 'sakuna', 'damage-and-needs'));

  private readonly casualtyList = inject(CasualtyListKept);
  protected readonly views = computed(() =>
    disasterViews(
      this.id(),
      (slug) => canOpenSub(this.access.current(), 'sakuna', slug),
      null,
      undefined,
      wholeMunicipality(this.access.current()),
      this.casualtyList.here(),
    ),
  );
  /** The disaster's name, so the page says whose figures these are (test matrix A3). */
  protected readonly name = signal('');
  protected readonly desc = computed(() =>
    this.name() ? `People affected by ${this.name()}, by barangay and sector.` : 'People affected, by barangay and sector.',
  );
  protected readonly figures = computed<BannerFigure[]>(() => {
    const a = this.data();
    if (!a) return [];
    return [
      { value: fmt(a.totals.families), label: 'families named' },
      { value: fmt(a.totals.people), label: 'people' },
      { value: fmt(a.totals.farmers), label: 'farmers' },
      { value: fmt(a.totals.fisherfolk), label: 'fisherfolk' },
    ];
  });
  protected sectorOf(p: { farmer: boolean; fisherfolk: boolean }) {
    return [p.farmer ? 'Farmer' : '', p.fisherfolk ? 'Fisherfolk' : ''].filter(Boolean).join(', ');
  }

  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((p) => {
        this.id.set(p.get('id') ?? '');
        this.name.set('');
        void this.load();
        const id = this.id();
        if (id)
          void Promise.resolve()
            .then(() => this.api.get(id))
            .then(
              (it) => this.id() === id && this.name.set(it.disaster.name),
              () => {},
            );
      });
  }
  async load() {
    const epoch = ++this.epoch;
    if (!this.id()) return;
    this.busy.set(true);
    this.error.set('');
    this.missing.set(false);
    try {
      const a = await this.api.affected(this.id());
      if (epoch === this.epoch) this.data.set(a);
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (noSuchRecord(e)) {
        this.data.set(null);
        this.missing.set(true);
      } else this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  protected async exportPart(part: 'sectors' | 'farmers') {
    if (this.busyExport()) return;
    this.busyExport.set(true);
    this.note.set('');
    try {
      const r = await this.api.exportAffected(this.id(), part);
      const name = fileNameOf(r.headers, exportFileName(part === 'farmers' ? 'farmers-fisherfolk' : 'affected-by-sector', 'csv'));
      saveBlob(r.blob, name);
      this.note.set('Downloaded ' + name + '.');
      this.toasts.success('Downloaded ' + name + '.');
    } catch (e) {
      this.note.set(describeError(e));
    } finally {
      this.busyExport.set(false);
    }
  }
}
