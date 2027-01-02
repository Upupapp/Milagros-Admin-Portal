import { Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub, canOpenTab } from '../../core/access';
import { readOverviewQuery } from '../../core/list-filters';
import { keepSearch } from '../../core/list-search';
import { describeError } from '../../core/api-client';
import { optionLabel } from '../../core/display-text';
import { canImportResidents } from '../../core/imports-api';
import { tabByKey } from '../../core/nav';
import { RemoteList } from '../../core/remote-list';
import { ResidentsApi } from '../../core/residents-api';
import {
  AGE_OPTIONS,
  RegistryApi,
  SECTOR_OPTIONS,
  SECTOR_SHORT,
  canAddResident,
  canExportRegistry,
  type RegistryPerson,
  type RegistryQuery,
  type ResidentRequests,
} from '../../core/registry-api';
import { Icon, initials } from '../../core/ui';
import { BarangayPick, noBarangayYet } from '../barangay-pick';
import { PageFrame } from '../page-frame';
import { FilterPanel } from '../filter-panel';
import { exportError, fileNameOf, saveBlob } from './export-buttons';
import { CursorPager, LIST_STYLES, ListState } from './live-bits';
import { Toasts } from '../../core/toast';
import { peso } from '../../core/money';
import { fmtDate } from '../../core/dates';
import { barangayName } from '../../core/barangays';
import { statusText, toneOf } from '../../core/status';
import { exportFileName } from '../../core/file-names';

/** A registry query without its record kind or page: the filters the kind counts belong to. */
type Rest = Omit<RegistryQuery, 'kind'>;
const restKey = (q: Rest) => JSON.stringify([q.q, q.status, q.sector, q.sex, q.age, q.life, q.imported, q.barangay]);
const LIFE: Record<RegistryPerson['life'], string> = { living: 'Living here', deceased: 'Deceased', moved_out: 'Moved out' };
/** A resident record still waiting for a decision (the stored labels the queue lists as open). */
const WAITING = /^(Pending|Resubmitted|Under)/;

/**
 * Residents › Resident registry (API mode), as Esperanza keeps its registry (Kim, 24 Nov 2026): everyone, resident
 * records (with an MM-RES number) and household members alike, with Esperanza's filters (record, status, sector, sex,
 * age, deceased or moved out, imported) and its list exports (CSV, PDF). The server limits it to the person's barangays.
 *
 * Residents board (owner, 24 Nov 2026): a split page. On the left the list as compact two-line cards, a page at a time,
 * with the pager beside the count; on the right a panel for the selected person that stays in view, its actions at the
 * top (the record, the household, the verification when it waits), then the details. The first person is selected
 * when the list loads. Below 1000 px the panel sits above the list and a chosen card scrolls it into view.
 */
@Component({
  selector: 'app-live-resident-registry',
  imports: [PageFrame, RouterLink, Icon, ListState, CursorPager, FilterPanel, BarangayPick],
  template: `
    <app-page-frame [tab]="tab" active="resident-registry" title="Resident registry" [desc]="desc" [live]="true">
      @if (canAdd()) { <a inBanner class="btn light" routerLink="/residents/resident-registry/new">Add resident</a> }
      @if (canImport()) { <a inBanner class="btn light" routerLink="/residents/imports">Import residents</a> }
      @if (canExport()) { <a inBanner class="btn light" routerLink="/residents/resident-registry/reports">Reports</a> }
    </app-page-frame>
    @if (!allowed()) { <p class="card" role="status">Your current access does not include the resident registry. No resident details are displayed.</p> } @else {
    <div class="topbar rise">
      <div class="seg segbar" role="group" aria-label="Record">
        @for (k of kinds(); track k.value) {
          <button type="button" [class.on]="kind() === k.value" [attr.aria-pressed]="kind() === k.value" (click)="kind.set(k.value)">{{ k.label }}@if (k.n !== null) { <span class="n"> {{ k.n }}</span> }</button>
        }
      </div>
      @if (canExport()) {
        <div class="exports">
          <button type="button" class="btn small" [disabled]="!!busy()" (click)="exportList('csv')"><app-icon name="download" [size]="14" />{{ busy() === 'csv' ? 'Preparing…' : 'Export CSV' }}</button>
          <button type="button" class="btn small" [disabled]="!!busy()" (click)="exportList('pdf')"><app-icon name="download" [size]="14" />{{ busy() === 'pdf' ? 'Preparing…' : 'Export PDF' }}</button>
        </div>
      }
    </div>
    <div class="toolbar tb rise">
      <label class="search">
        <span class="sr-only">Search the registry</span>
        <app-icon name="search" [size]="14" />
        <input type="search" [value]="typed()" (input)="type($any($event.target).value)" placeholder="Name or resident number" />
      </label>
      <label class="cs" [class.on]="!!status()"><span class="sr-only">Status</span>
        <select [value]="status()" (change)="status.set($any($event.target).value)">
          <option value="">Any status</option>@for (s of statuses; track s) { <option [value]="s">{{ s }}</option> }
        </select><app-icon class="chev" name="down" [size]="12" /></label>
      <app-barangay-pick />
      <app-filter-panel [active]="extrasOn()" [results]="list.total()" [noun]="['person', 'people']" (clear)="clearExtras()">
        <label class="fl"><span>Sector</span>
          <select [value]="sector()" (change)="sector.set($any($event.target).value)">
            <option value="">All sectors</option>@for (s of sectors; track s.key) { <option [value]="s.key" [selected]="s.key === sector()">{{ s.label }}</option> }
          </select></label>
        <label class="fl"><span>Sex</span>
          <select [value]="sex()" (change)="sex.set($any($event.target).value)">
            <option value="">Any sex</option><option value="Male">Male</option><option value="Female">Female</option><option value="Prefer not">Prefer not to say</option><option value="not_recorded">Sex not recorded</option>
          </select></label>
        <label class="fl"><span>Age</span>
          <select [value]="age()" (change)="age.set($any($event.target).value)">
            <option value="">All ages</option>@for (a of ages; track a.key) { <option [value]="a.key">{{ a.label }}</option> }
          </select></label>
        <label class="fl"><span>Living, deceased or moved out</span>
          <select [value]="life()" (change)="life.set($any($event.target).value)">
            <option value="living">Living here</option><option value="deceased">Deceased</option><option value="moved_out">Moved out</option><option value="all">Everyone on record</option>
          </select></label>
        <button type="button" class="filter" [class.on]="imported()" [attr.aria-pressed]="imported()" (click)="imported.set(!imported())">Imported</button>
      </app-filter-panel>
    </div>
    @if (note()) { <p class="note" [class.err]="noteErr()" role="status">{{ note() }}</p> }
    <div class="split rise d2">
      <section class="listcol" aria-labelledby="rr-h" [attr.aria-busy]="list.loading()">
        <div class="lhead">
          <div class="cnt"><h2 id="rr-h">Everyone in the registry</h2><span class="muted">{{ shown() }}</span></div>
          <app-cursor-pager [page]="list.pageNo()" [hasNext]="list.hasNext()" [total]="list.total()" [size]="list.size" [busy]="list.loading()" label="Pages of the registry" (prev)="list.prev()" (next)="list.next()" />
        </div>
        <app-list-state [loading]="list.loading()" [error]="list.error()" [count]="list.items().length" what="people" [empty]="emptyText()" (retry)="list.retry()" />
        @if (list.items().length) {
          <ul class="cards" aria-label="People on this page">
            @for (p of list.items(); track p.key) {
              <li>
                <button type="button" class="pc" [class.sel]="p.key === selected()?.key" [attr.aria-pressed]="p.key === selected()?.key" (click)="select(p)">
                  <span class="av" [class.res]="p.kind === 'resident'" aria-hidden="true">{{ initialsOf(p.name) }}</span>
                  <span class="who">
                    <span class="nm">{{ p.name }}</span>
                    <span class="sub"><span class="no">{{ p.resident_no ?? 'Household member' }}</span> · {{ p.barangay }} · {{ sexAge(p) }}</span>
                  </span>
                  <span class="tags">
                    @if (p.kind === 'resident') { <span [class]="'pill plain tone-' + tone(label(p))">{{ label(p) }}</span> }
                    @if (p.has_open_duplicate) { <span class="pill plain tone-rose dup" title="Possible duplicate: flagged in Duplicate accounts"><span aria-hidden="true">Duplicate?</span><span class="sr-only">Possible duplicate</span></span> }
                    @else if (p.life !== 'living') { <span class="pill plain tone-slate">{{ lifeWords(p) }}</span> }
                  </span>
                </button>
              </li>
            }
          </ul>
        }
      </section>
      @if (selected(); as p) {
        <aside #panel class="panel" aria-labelledby="rp-h">
          <div class="ph">
            <div class="id">
              <span class="av big" [class.res]="p.kind === 'resident'" aria-hidden="true">{{ initialsOf(p.name) }}</span>
              <div class="idt"><h2 id="rp-h">{{ p.name }}</h2><span class="muted">{{ p.resident_no ?? 'Household member' }}</span></div>
              <div class="ptags">
                @if (p.kind === 'resident') { <span [class]="'pill tone-' + tone(label(p))">{{ label(p) }}</span> }
                @if (p.has_open_duplicate) { <span class="pill tone-rose">Possible duplicate</span> }
              </div>
            </div>
            @if (recordLink(p) || householdLink(p)) {
              <div class="acts">
                @if (recordLink(p); as l) { <a class="btn primary small" [routerLink]="l">Open the record</a> }
                @if (householdLink(p); as l) { <a class="btn small" [routerLink]="l">Household</a> }
              </div>
            }
            @if (waiting(p)) {
              <button type="button" class="go" [disabled]="verifying() === p.key" (click)="openVerification(p)">{{ verifying() === p.key ? 'Finding the verification…' : verifyWords() }} ›</button>
              @if (verifyNote()?.key === p.key) { <p class="note err" role="alert">{{ verifyNote()!.text }}</p> }
            }
          </div>
          <div class="pb">
            <dl class="facts">
              <div><dt>Record</dt><dd>{{ p.kind === 'resident' ? 'Registered resident' : 'Household member' }}</dd></div>
              <div><dt>Barangay</dt><dd>{{ p.barangay }}@if (p.purok) { · {{ p.purok }} }</dd></div>
              <div><dt>Sex · age</dt><dd>{{ sexAge(p) }}</dd></div>
              <div><dt>Household</dt><dd>@if (p.household) { {{ p.household }}@if (p.relationship) { · {{ p.relationship }} } } @else { None yet }</dd></div>
              <div><dt>Sectors</dt><dd>{{ sectorWords(p) }}</dd></div>
              <div><dt>Living, deceased or moved out</dt><dd>{{ lifeWords(p) }}</dd></div>
              <div><dt>Imported</dt><dd>{{ p.imported ? 'Yes, brought in from a file' : 'No' }}</dd></div>
            </dl>
            @if (mayAskRequests(p)) {
              <div class="rq" [attr.aria-busy]="reqs()?.key === p.key && reqs()!.loading">
                <h3>Dokyu and Tulong</h3>
                @if (reqs()?.key === p.key ? reqs() : null; as r) {
                  @if (r.loading) { <p class="muted" role="status">Loading…</p> }
                  @else if (r.error) { <p class="note err" role="alert">{{ r.error }}</p><button type="button" class="btn small" (click)="loadRequests(p)">Try again</button> }
                  @else if (r.data; as d) {
                    @if (d.items.length) {
                      <p class="muted">{{ requestWords(d) }}@if (d.released_centavos) { · released in all <b>{{ peso(d.released_centavos) }}</b> }</p>
                      <ul class="rql">
                        @for (q of d.items.slice(0, FEW_REQUESTS); track q.id) {
                          <li>
                            <a class="link" [routerLink]="['/requests', q.kind, q.id]">{{ q.reference_no }}</a>
                            <span class="svc">{{ q.kind === 'dokyu' ? 'Dokyu' : 'Tulong' }} · {{ q.service }}@if (q.source === 'Imported') { · imported }</span>
                            <span [class]="'pill tone-' + tone(q.status)">{{ statusText(q.status) }}</span>
                            <span class="muted when">{{ day(q.submitted_at) }}</span>
                          </li>
                        }
                      </ul>
                      @if (d.items.length > FEW_REQUESTS) { <a class="link" [routerLink]="['/residents/resident', p.account_id]">See all {{ d.items.length }} on the record</a> }
                    } @else {
                      <p class="muted nothing">No Dokyu requests or Tulong applications yet.</p>
                    }
                    @if (d.withheld.length) { <p class="muted">Not shown: {{ withheldWords(d) }}, which your access does not include.</p> }
                  }
                }
              </div>
            }
          </div>
        </aside>
      }
    </div>
    }
  `,
  styles: [
    LIST_STYLES,
    `.note { margin: 0; color: var(--ink); font-size: var(--fs-sm); } .note.err { color: var(--rose); }
     /* 28 Dec 2026: whose records and the exports stand above; the search and its filters share one whole row at every width. */
     .topbar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); }
     .topbar .seg { flex: 1 1 20rem; } .topbar .seg button { flex: 1 1 auto; justify-content: center; }
     .tb { gap: var(--s-2); flex-wrap: nowrap; }
     .tb .search { flex: 1 1 12rem; } .tb > .cs, .tb > app-barangay-pick { flex: 0 1 11rem; min-width: 0; } .cs select { width: 100%; }
     @media (max-width: 640px) {
       .tb { flex-wrap: wrap; } .tb .search { flex: 1 1 100%; } .tb > .cs { flex: 1 1 5rem; } .tb > app-barangay-pick { flex: 1 1 7rem; }
       .exports { flex: 1 1 100%; } .exports .btn { flex: 1; justify-content: center; }
     }
     .tb .search input { min-height: var(--ctl-sm); padding-left: var(--s-7); font-size: var(--fs-xs); }
     .exports { display: flex; gap: var(--s-1); } .exports .btn.small { min-height: var(--ctl-sm); font-size: var(--fs-xs); }
     .cs { position: relative; display: inline-flex; align-items: center; }
     .cs select { appearance: none; -webkit-appearance: none; min-height: var(--ctl-sm); padding: 0 var(--s-6) 0 var(--s-3); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); color: var(--text); font: inherit; font-size: var(--fs-xs); font-weight: 500; cursor: pointer; }
     .cs.on select { border-color: var(--brand); background: var(--brand-50); color: var(--brand-700); }
     .cs .chev { position: absolute; right: var(--s-2); pointer-events: none; display: inline-flex; color: var(--slate); }
     /* Ella (27 Dec 2026): the facts share the wide side in columns; the list beside them scrolls inside, so neither leaves a blank corner. */
     .split { display: grid; grid-template-columns: min(400px, 40%) minmax(0, 1fr); gap: var(--s-4); align-items: start; }
     .listcol { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; }
     .lhead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-1) var(--s-2); }
     .cnt { display: flex; flex-direction: column; min-width: 0; } .cnt h2 { margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
     .cards { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 17rem), 1fr)); align-content: start; gap: calc(var(--s-1) + var(--s-0)); }
     .pc { width: 100%; display: flex; align-items: center; gap: calc(var(--s-2) + var(--s-0)); padding: calc(var(--s-1) + var(--s-0)) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); color: var(--ink); font: inherit; text-align: left; cursor: pointer; transition: border-color .15s ease; }
     .pc:hover { border-color: var(--brand-200); }
     .pc.sel { border-color: var(--brand); box-shadow: inset 3px 0 0 var(--brand); }
     .av { flex: none; width: 28px; height: 28px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: var(--fs-3xs); font-weight: 500; background: var(--slate-50); color: var(--slate); }
     .av.res { background: var(--processing-50); color: var(--processing-700); }
     .av.big { width: var(--ctl-lg); height: var(--ctl-lg); font-size: var(--fs-sm); }
     .who { flex: 1; display: flex; flex-direction: column; min-width: 0; }
     /* Whole on a second line where the card is narrow (28 Dec 2026): the age and the barangay were cut off. */
     .cards .pc { height: 100%; } .nm, .who .sub { overflow-wrap: anywhere; }
     .nm { font-size: var(--fs-sm); font-weight: 500; } .no { white-space: nowrap; }
     .who .sub { font-size: var(--fs-2xs); color: var(--muted); }
     .tags { flex: none; display: flex; gap: var(--s-1); } .tags .pill { padding: var(--s-0) calc(var(--s-1) + var(--s-0)); font-size: var(--fs-3xs); }
     .panel { position: sticky; top: var(--s-3); display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--brand-200); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow); overflow: hidden; }
     .ph { display: flex; flex-direction: column; gap: calc(var(--s-2) + var(--s-0)); padding: calc(var(--s-3) + var(--s-0)) var(--s-4); background: var(--brand-wash); border-bottom: 1px solid var(--line); }
     .id { display: flex; align-items: center; gap: calc(var(--s-2) + var(--s-0)); } .idt { display: flex; flex-direction: column; min-width: 0; }
     .idt h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; color: var(--ink); }
     .acts { display: flex; gap: calc(var(--s-1) + var(--s-0)); } .acts .btn { flex: 1; justify-content: center; min-height: var(--ctl-sm); font-size: var(--fs-xs); }
     .go { align-self: flex-start; min-height: var(--ctl-sm); padding: 0; border: 0; background: transparent; color: var(--brand-700); font: inherit; font-size: var(--fs-xs); font-weight: 500; cursor: pointer; }
     .go:hover { color: var(--brand-800); text-decoration: underline; } .go:disabled { color: var(--muted); cursor: progress; }
     .pb { flex: 1; display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3) var(--s-4) var(--s-4); font-size: var(--fs-xs); }
     .ptags { display: flex; flex-wrap: wrap; gap: var(--s-1); } .id > .ptags { flex: 0 1 auto; justify-content: flex-end; margin-left: auto; } .ptags:empty { display: none; }
     .facts { flex: 1 0 auto; margin: 0; display: flex; flex-wrap: wrap; gap: var(--s-1); }
     /* UI review FE-15 (3 Dec 2026): label and value side by side, every value starting at one line. Two columns fit beside the list
        (28 Dec 2026: in one, the right third of the panel stayed blank); the last odd one takes the whole line. */
     .facts div { flex: 1 1 min(100%, 16rem); display: grid; grid-template-columns: 7.5rem minmax(0, 1fr); align-items: center; column-gap: var(--s-3); padding: var(--s-1) var(--s-2); border-radius: var(--r-sm); background: var(--paper); }
     .facts dt { color: var(--muted); } .facts dd { margin: 0; text-align: left; color: var(--ink); min-width: 0; overflow-wrap: anywhere; }
     .rq { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-1); margin-top: var(--s-1); padding-top: calc(var(--s-2) + var(--s-0)); border-top: 1px solid var(--line); }
     .rql { list-style: none; margin: 0; padding: 0; width: 100%; display: flex; flex-direction: column; }
     .rql li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; align-items: center; gap: var(--s-2); padding: var(--s-1) 0; border-bottom: 1px solid var(--line); }
     .rql li:last-child { border-bottom: 0; }
     .rql .svc { color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .rql .when { white-space: nowrap; }
     .rq h3 { margin: 0; font-size: var(--fs-xs); font-weight: 600; color: var(--ink); } .rq p { margin: 0; } .rq .nothing { align-self: stretch; padding: var(--s-2); border-radius: var(--r-sm); background: var(--paper); text-align: center; } .rq b { font-weight: 500; color: var(--ink); }
     @media (max-width: 1000px) { .split { grid-template-columns: minmax(0, 1fr); } .panel { position: static; order: -1; } .cards { grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr)); } }
     @media (max-width: 480px) { .id { flex-wrap: wrap; } .idt { flex: 1 1 60%; } .id > .ptags { flex: 1 1 100%; justify-content: flex-start; } }
     @media (prefers-reduced-motion: reduce) { .pc { transition: none; } }`,
  ],
})
export class LiveResidentRegistry {
  protected readonly statusText = statusText;
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly api = inject(RegistryApi);
  private readonly residents = inject(ResidentsApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute, { optional: true });
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  protected readonly tab = tabByKey('residents')!;
  protected readonly desc = 'Residents and the members of their households.';
  protected readonly allowed = computed(
    () => !!this.access.signedIn() && canOpenSub(this.access.current(), 'residents', 'resident-registry'),
  );
  protected readonly statuses = ['Verified', 'Unverified', 'Rejected', 'Blocked'];
  protected readonly sectors = SECTOR_OPTIONS;
  protected readonly ages = AGE_OPTIONS;
  protected readonly kind = signal('');
  protected readonly status = signal('');
  /** A sector from the link that opened the list (the Residents overview's sector filter), else every sector. */
  protected readonly sector = signal(
    this.fromLink(
      'sector',
      SECTOR_OPTIONS.map((o) => o.key),
    ),
  );
  protected readonly sex = signal('');
  protected readonly age = signal('');
  protected readonly life = signal('living');
  /** Historical imports: only what staff imported from a file (`?imported=true` from an import's summary). */
  protected readonly imported = signal(this.fromLink('imported', ['true']) === 'true');
  /** Picker B: the less-used filters behind Filters (sector, sex, age, living or not, imported). */
  protected readonly extrasOn = computed(
    () =>
      Number(!!this.sector()) + Number(!!this.sex()) + Number(!!this.age()) + Number(this.life() !== 'living') + Number(this.imported()),
  );
  protected clearExtras() {
    this.sector.set('');
    this.sex.set('');
    this.age.set('');
    this.life.set('living');
    this.imported.set(false);
  }
  protected readonly canImport = computed(() => canImportResidents(this.access.current()));
  protected readonly canExport = computed(() => canExportRegistry(this.access.current()));
  protected readonly canAdd = computed(() => canAddResident(this.access.current()));
  protected readonly typed = signal('');
  private readonly query = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;
  protected readonly counts = signal<{ residents: number; members: number } | null>(null);
  /** The last reply, and the last reply for everyone, with the filters they answered (the record kind's counts). */
  private readonly loaded = signal<{ rest: string; kind: string; counts: { residents: number; members: number } } | null>(null);
  private readonly everyone = signal<{ rest: string; counts: { residents: number; members: number } } | null>(null);
  protected readonly busy = signal<'' | 'csv' | 'pdf'>('');
  protected readonly note = signal('');
  protected readonly noteErr = signal(false);
  /** The card picked by the person; none picked (or not on this page): the first card. */
  private readonly picked = signal<string | null>(null);
  protected readonly selected = computed(() => {
    const items = this.list.items(),
      k = this.picked();
    return items.find((p) => p.key === k) ?? items[0] ?? null;
  });
  /** The selected resident's Dokyu and Tulong, read as soon as the resident is selected (owner, 24 Nov 2026). */
  protected readonly reqs = signal<{ key: string; loading: boolean; error: string; data: ResidentRequests | null } | null>(null);
  protected readonly verifying = signal('');
  protected readonly verifyNote = signal<{ key: string; text: string } | null>(null);
  private seq = 0;
  /** Moves on when the person or the one acting changes, so a late answer for the last one is dropped. */
  private ctx = 0;

  /** A query value from the link that opened the page, kept only when it is one the list knows. */
  private fromLink(key: string, known: string[]): string {
    const v = this.route?.snapshot?.queryParamMap?.get(key) ?? '';
    return known.includes(v) ? v : '';
  }

  private rest(): Rest {
    return {
      q: this.query() || undefined,
      status: this.status() || undefined,
      sector: this.sector() || undefined,
      sex: this.sex() || undefined,
      age: this.age() || undefined,
      life: this.life(),
      imported: this.imported() ? 'true' : undefined,
      // The top bar's barangay filter is sent to the server; the server refuses a barangay outside the person's scope.
      barangay: this.access.scopeFilter() === 'ALL' ? undefined : this.access.scopeFilter(),
    };
  }
  private filters(): RegistryQuery {
    return { ...this.rest(), kind: (this.kind() || undefined) as RegistryQuery['kind'] };
  }

  protected readonly list = new RemoteList<RegistryPerson>(async (cursor) => {
    const actor = this.access.signedIn(),
      person = this.access.current();
    if (!actor || !canOpenSub(person, 'residents', 'resident-registry')) return { items: [], total: 0 };
    const page = Number(cursor ?? '1');
    const q = this.filters(),
      rest = restKey(q);
    const r = await this.api.people({ ...q, page, limit: 25 });
    if (actor !== this.access.signedIn() || person !== this.access.current()) return { items: [], total: 0 };
    this.counts.set(r.counts);
    this.loaded.set({ rest, kind: q.kind ?? '', counts: r.counts });
    if (!q.kind) this.everyone.set({ rest, counts: r.counts });
    return { items: r.items, total: r.total, next_cursor: page * 25 < r.total ? String(page + 1) : null };
  }, 25);

  private owner: ReturnType<AccessService['current']> | null = null;
  private actor: ReturnType<AccessService['signedIn']> | null = null;

  constructor() {
    // A link from Barangays opens the list on that barangay, for this page only.
    if (this.route) readOverviewQuery(this.route, this.access, 'residents');
    keepSearch('residents', this.query, (words) => this.find(words));
    effect(() => {
      this.query();
      this.kind();
      this.status();
      this.sector();
      this.sex();
      this.age();
      this.life();
      this.imported();
      this.access.scopeFilter();
      const person = this.access.current(),
        actor = this.access.signedIn();
      untracked(() => {
        if (this.owner !== person || this.actor !== actor) {
          // The page's first person keeps the search they came back to.
          if (this.owner) this.find('');
          this.owner = person;
          this.actor = actor;
          this.list.items.set([]);
          this.list.total.set(null);
          this.list.error.set('');
          this.list.hasNext.set(false);
          this.loaded.set(null);
          this.everyone.set(null);
          this.seq++;
          this.ctx++;
          this.reqs.set(null);
          this.verifyNote.set(null);
          this.verifying.set('');
        }
        this.picked.set(null);
        this.note.set('');
        void this.list.reload();
      });
    });
  }

  protected type(v: string) {
    this.typed.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.query.set(v.trim()), 300);
  }
  private find(words: string) {
    clearTimeout(this.timer);
    this.typed.set(words);
    this.query.set(words);
  }

  /** The record kinds with the server's counts for these filters; a count not read for them yet is left out. */
  protected readonly kinds = computed(() => {
    const rest = restKey(this.rest()),
      all = this.everyone(),
      last = this.loaded();
    const c = all?.rest === rest ? all.counts : null,
      one = last?.rest === rest ? last : null;
    const n = (k: string): number | null => {
      if (c) return k === '' ? c.residents + c.members : k === 'resident' ? c.residents : c.members;
      if (one?.kind === k) return k === 'resident' ? one.counts.residents : k === 'member' ? one.counts.members : null;
      return null;
    };
    return [
      { value: '', label: 'Everyone', n: n('') },
      { value: 'resident', label: 'Registered residents', n: n('resident') },
      { value: 'member', label: 'Household members', n: n('member') },
    ];
  });

  /** Loads the selected resident's Dokyu and Tulong once per selection (the owner wants them shown without a click). */
  private readonly autoRequests = effect(() => {
    const p = this.selected();
    untracked(() => {
      if (!p || !this.mayAskRequests(p) || this.reqs()?.key === p.key) return;
      void this.loadRequests(p);
    });
  });

  protected select(p: RegistryPerson) {
    this.picked.set(p.key);
    // One column (below 1000 px): the panel is above the list, so bring it into view.
    if (typeof matchMedia === 'function' && matchMedia('(max-width: 999px)').matches)
      queueMicrotask(() => this.panel()?.nativeElement.scrollIntoView?.({ block: 'start', behavior: 'smooth' }));
  }

  protected async exportList(format: 'csv' | 'pdf') {
    this.busy.set(format);
    this.note.set('');
    try {
      const r = await this.api.exportList('people', format, this.filters());
      const name = fileNameOf(r.headers, exportFileName('resident-registry', format));
      saveBlob(r.blob, name);
      const rows = r.headers.get('x-export-rows');
      this.noteErr.set(false);
      this.note.set(`Downloaded ${name}${rows ? ` (${rows} ${rows === '1' ? 'person' : 'people'})` : ''}.`);
      this.toasts.success(this.note());
    } catch (e) {
      this.noteErr.set(true);
      this.note.set(exportError(e));
    } finally {
      this.busy.set('');
    }
  }

  /** The resident's record page (the registry's own access); a household member has none of their own. */
  protected recordLink(p: RegistryPerson): string[] | null {
    return p.kind === 'resident' && p.account_id ? ['/residents/resident', p.account_id] : null;
  }
  /** The household page, only for a person who can open Households. */
  protected householdLink(p: RegistryPerson): string[] | null {
    return p.household_id && canOpenSub(this.access.current(), 'residents', 'households') ? ['/residents/household', p.household_id] : null;
  }
  /** A resident record waiting for a decision, for a person who can open the verification queue. */
  protected waiting(p: RegistryPerson): boolean {
    return (
      p.kind === 'resident' &&
      !!p.account_id &&
      !p.info_requested &&
      WAITING.test(p.stored_status || p.status) &&
      canOpenSub(this.access.current(), 'residents', 'verification-queue')
    );
  }
  protected readonly verifyWords = computed(() =>
    can(this.access.current(), 'residents', 'Verification queue', 'Verify') ? 'Review the verification' : 'Open the verification',
  );
  /** Finds the resident's open verification in the queue (by their number) and opens it. */
  protected async openVerification(p: RegistryPerson) {
    const mine = this.ctx;
    this.verifying.set(p.key);
    this.verifyNote.set(null);
    try {
      const r = await this.residents.queue({ status: 'open', q: p.resident_no ?? p.name, limit: 20 });
      if (mine !== this.ctx) return;
      const v = r.items.find((x) => x.resident_id === p.account_id);
      if (v) await this.router.navigate(['/residents/verification', v.id]);
      else this.verifyNote.set({ key: p.key, text: 'This verification is no longer waiting. Open the record to see its decision.' });
    } catch (e) {
      if (mine === this.ctx) this.verifyNote.set({ key: p.key, text: describeError(e) });
    } finally {
      if (mine === this.ctx) this.verifying.set('');
    }
  }

  /** Dokyu and Tulong on a resident record, for a person who can open either tab (the server leaves out a tab they cannot). */
  protected mayAskRequests(p: RegistryPerson): boolean {
    const me = this.access.current();
    return p.kind === 'resident' && !!p.account_id && (canOpenTab(me, 'dokyu') || canOpenTab(me, 'tulong'));
  }
  protected readonly FEW_REQUESTS = 5;
  protected day = (iso: string | null) => fmtDate(iso);
  protected async loadRequests(p: RegistryPerson) {
    const id = p.account_id;
    if (!id) return;
    const mine = ++this.seq;
    this.reqs.set({ key: p.key, loading: true, error: '', data: null });
    try {
      const d = await this.api.residentRequests(id);
      if (mine === this.seq) this.reqs.set({ key: p.key, loading: false, error: '', data: d });
    } catch (e) {
      if (mine === this.seq) this.reqs.set({ key: p.key, loading: false, error: describeError(e), data: null });
    }
  }
  protected requestWords(d: ResidentRequests): string {
    const n = d.items.length,
      past = d.items.filter((r) => r.source === 'Imported').length;
    if (!n) return 'No Dokyu requests or Tulong applications yet.';
    return (
      n +
      (n === 1 ? ' request' : ' requests') +
      (past ? ' · ' + past + (past === 1 ? ' imported past record' : ' imported past records') : '')
    );
  }
  protected withheldWords(d: ResidentRequests): string {
    return d.withheld.map((k) => (k === 'dokyu' ? 'Dokyu requests' : 'Tulong applications')).join(' and ');
  }

  protected readonly shown = computed(() => {
    const t = this.list.total(),
      c = this.counts();
    const f = this.access.scopeFilter();
    if (t === null) return '';
    const parts = [t + (t === 1 ? ' person' : ' people')];
    if (c)
      parts.push(
        `${c.residents} registered ${c.residents === 1 ? 'resident' : 'residents'}`,
        `${c.members} household ${c.members === 1 ? 'member' : 'members'}`,
      );
    return parts.join(' · ') + (f === 'ALL' ? '' : ' in ' + barangayName(f));
  });
  protected readonly emptyText = computed(
    () =>
      noBarangayYet(this.access.current()) ||
      (this.query() ||
      this.kind() ||
      this.status() ||
      this.sector() ||
      this.sex() ||
      this.age() ||
      this.life() !== 'living' ||
      this.imported() ||
      this.access.scopeFilter() !== 'ALL'
        ? 'No one matches these filters.'
        : 'No one is in the registry for your barangays yet.'),
  );
  protected initialsOf = initials;
  protected peso = peso;
  protected tone = (s: string) => toneOf(s);
  protected sexAge(p: RegistryPerson) {
    return (optionLabel(p.sex) || 'Sex not recorded') + ' · ' + (p.age === null ? 'age not recorded' : p.age);
  }
  protected lifeWords(p: RegistryPerson) {
    return LIFE[p.life] ?? p.life;
  }
  protected sectorWords(p: RegistryPerson) {
    return p.sectors.length
      ? p.sectors.map((s) => SECTOR_OPTIONS.find((o) => o.key === s)?.label ?? SECTOR_SHORT[s] ?? s).join(', ')
      : 'None recorded';
  }
  /** As the old list: Blocked, Verified, Info requested, Revoked (the account reads Rejected), else the stored label (Pending Review, Resubmitted …). */
  protected label(p: RegistryPerson) {
    return p.status === 'Blocked'
      ? 'Blocked'
      : p.status === 'Verified'
        ? 'Verified'
        : p.info_requested
          ? 'Info requested'
          : p.latest_verification_status === 'Revoked'
            ? 'Revoked'
            : p.stored_status || p.status;
  }
}
