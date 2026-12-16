import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { AccessService, can } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { CentreProfilesApi } from '../../core/centre-profiles-api';
import { EvacBundle, EvacuationApi } from '../../core/evacuation-api';
import { formatFamilyRecordLocator } from '../../core/family-record-locator';
import { printSheet } from '../../core/print';
import {
  BANDS,
  DIFFERENCE_TEXT,
  EvacueeProfilingApi,
  GAP_TEXT,
  PROFILING_REASON,
  ProfilingCentre,
  ProfilingSummary,
} from '../../core/evacuee-profiling-api';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { fileNameOf, saveBlob } from './export-buttons';
import { Toasts } from '../../core/toast';
import { fmtDate } from '../../core/dates';
import { exportFileName } from '../../core/file-names';

const reason = (code: string) => PROFILING_REASON[code] ?? code;

/**
 * Sakuna › Evacuation centres › Evacuee family profiling (Sakuna v2 §5): the LGU's Pre-DisasterProfile template filled by
 * the server with the families recorded present in one centre (or one room). Before download the page shows what the
 * file will hold: counts, a card for each age band as the template defines it (Kim, 16 Dec 2026), the people the
 * template's own formulas count differently (Q-25), and the data gaps. A partial file (families outside the person's scope) needs an explicit yes.
 * No names or personal values are shown here; the file is built and audited by the server.
 */
@Component({
  selector: 'app-family-profiling',
  imports: [PageFrame, Icon],
  template: `
    <app-page-frame [tab]="tab" active="evacuee-monitoring" title="Evacuee family profiling" [live]="true"
      desc="The LGU's family profiling form, filled from a center's records.">
      @if (canExport() && (!summary() || canTake())) {
        <div inBanner class="wrap" style="gap: var(--s-2)">
          <button type="button" class="btn ghost" [disabled]="!canTake() || printing()" (click)="printRoster()"><app-icon name="print" [size]="16" />{{ printing() ? 'Preparing the roster…' : 'Print roster' }}</button>
          <button type="button" class="btn light" [disabled]="!canTake() || busy() || (needsPartial() && !partialOk())" (click)="download()"><app-icon name="download" [size]="16" />{{ busy() ? 'Preparing the file…' : 'Download Excel' }}</button>
        </div>
      }
    </app-page-frame>

    <div class="fgrid">
      <section class="card stack" style="gap: var(--s-2)" aria-labelledby="fp-c" [attr.aria-busy]="loadingCentres()">
        <h2 id="fp-c">Center</h2>
        @if (centresError()) {
          <p class="note bad" role="alert">{{ centresError() }}</p>
          <button type="button" class="btn small" style="align-self: flex-start" (click)="loadCentres()">Try again</button>
        } @else if (loadingCentres() && !centres().length) {
          <p class="muted" role="status">Loading centers…</p>
        } @else if (!centres().length) {
          <p class="muted" role="status">No center in your scope has people recorded present.</p>
        } @else {
          <div class="clist" role="radiogroup" aria-labelledby="fp-c">
            @for (c of centres(); track c.centre_id) {
              <label class="crow" [class.on]="c.centre_id === centreId()">
                <input type="radio" name="fp-centre" [checked]="c.centre_id === centreId()" (change)="pick(c.centre_id)" />
                <span class="cname"><b>{{ c.name }}</b>
                  <small>{{ c.barangay }} · {{ c.present_people }} {{ c.present_people === 1 ? 'person' : 'people' }} · {{ c.present_families }} {{ c.present_families === 1 ? 'family' : 'families' }} · @if (c.can_export) { export allowed } @else { {{ reasonsText(c.reasons) }} }</small>
                </span>
              </label>
            }
          </div>
        }
        @if (roomOptions().length) {
          <label class="field">Room<select [value]="roomId() ?? ''" (change)="roomId.set($any($event.target).value || null)">
            <option value="">Whole center</option>
            @for (r of roomOptions(); track r.id) { <option [value]="r.id" [selected]="r.id === roomId()">{{ r.label }}</option> }
          </select></label>
        }
        @if (summary()) {
          <div class="checks">
            @if (!differences().length && !unbanded() && !gaps().length) {
              <p class="ok"><app-icon name="check" [size]="16" />Nothing is missing</p>
            }
            @if (differences().length) {
              <div class="warn"><app-icon name="alert" [size]="16" /><span><b>The file's TOTAL row will differ.</b> It keeps the LGU's own formulas. Fixing the form is the LGU's decision.
                <ul class="plain">@for (d of differences(); track d.code) { <li>{{ d.text }} {{ d.people }} {{ d.people === 1 ? 'person' : 'people' }}.</li> }</ul></span></div>
            }
            @if (gaps().length) {
              <h3><app-icon name="alert" [size]="16" />Missing details</h3>
              <p class="muted">People whose details stay blank in the file.</p>
              <dl class="gaps">@for (g of gaps(); track g.key) { <div><dt>{{ g.text }}</dt><dd>{{ g.value }} of {{ summary()!.people }}</dd><dd class="meter" aria-hidden="true"><span [style.width.%]="(g.value / summary()!.people) * 100"></span></dd></div> }</dl>
            }
          </div>
        }
      </section>

      <section class="card stack" style="gap: var(--s-3)" aria-labelledby="fp-s" [attr.aria-busy]="loadingSummary()">
        <div class="shead">
          <span class="xls" aria-hidden="true">XLS</span><h2 id="fp-s">File preview</h2>
          @if (summary(); as s) {
            <small>Ages as of {{ date(s.as_of) }} · {{ s.rows.rows_needed }} of {{ s.rows.template_rows }} rows@if (s.rows.rows_added) { · {{ s.rows.rows_added }} added in the template's format}</small>
          }
        </div>
        @if (!centreId()) {
          <div class="empty"><span class="ring"><app-icon name="building" [size]="40" /></span><h3>Choose a center</h3><p>The people in its file will show here.</p></div>
        } @else if (summaryError()) {
          <p class="note bad" role="alert">{{ summaryError() }}</p>
        } @else if (loadingSummary() && !summary()) {
          <p class="muted" role="status">Loading the summary…</p>
        } @else if (summary(); as s) {
          @if (s.people) {
            <div class="who">
              <p class="total"><b>{{ s.people }}</b><span>{{ s.people === 1 ? 'person' : 'people' }}<br />in {{ s.families }} {{ s.families === 1 ? 'family' : 'families' }}</span></p>
              @if (male() + female()) {
                <div class="split">
                  <p><span class="m">Male {{ male() }}</span><span class="f">Female {{ female() }}</span></p>
                  <div class="bar" aria-hidden="true">@if (male()) { <i class="m" [style.flex-grow]="male()"></i> }@if (female()) { <i class="f" [style.flex-grow]="female()"></i> }</div>
                </div>
              }
            </div>
            <ul class="ages" aria-label="People by age group">
              @for (g of groups(); track g.key) {
                <li [class.none]="!g.total">
                  <b class="n">{{ g.total }}</b>
                  <svg class="fig" [attr.viewBox]="g.key === 'senior_60_plus' ? '0 0 30 36' : '4 0 16 36'" [attr.height]="g.tall" aria-hidden="true"><circle cx="12" cy="6" r="5" /><path d="M5 17a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v8h-3v10H8V25H5z" />@if (g.key === 'senior_60_plus') { <path class="cane" d="M22 35V21a2.5 2.5 0 0 1 5 0" /> }</svg>
                  <span class="g">{{ g.name }}</span><small>{{ g.ages }}</small>
                  <span class="mf">@if (g.total) { <span [class.m]="g.male">{{ g.male }} male</span><span [class.f]="g.female">{{ g.female }} female</span> } @else { <span>No one</span> }</span>
                </li>
              }
              @if (unbanded()) {
                <li class="out"><b class="n">{{ unbanded() }}</b><app-icon class="fig" name="alert" [size]="20" /><span class="g">Not in a group</span><small>{{ outside() }}</small></li>
              }
            </ul>
          }
          @if (s.people && (s.rooms.length || s.withheld_families)) {
            <ul class="rooms" aria-label="People by room">
              @for (r of s.rooms; track $index) { <li>{{ r.label || 'Room not recorded' }}: {{ r.people }}</li> }
              @if (s.withheld_families) { <li>{{ s.withheld_families }} {{ s.withheld_families === 1 ? 'family' : 'families' }} ({{ s.withheld_people }} {{ s.withheld_people === 1 ? 'person' : 'people' }}) outside your scope left out</li> }
            </ul>
          }
          <div class="foot">
            @if (nothingInScope()) {
              <!-- Nobody the person may see is present: no file can be made, so no tick and no button (QA follow-up). -->
              <p class="note warn" role="status">No one in your scope is recorded present here@if (s.withheld_families) {; the {{ s.withheld_families }} {{ s.withheld_families === 1 ? 'family' : 'families' }} there {{ s.withheld_families === 1 ? 'is' : 'are' }} outside your scope}. There is nothing to export.</p>
            } @else if (!canExport()) {
              <p class="note warn" role="status">Downloading this file or printing the roster needs "Export reports" on Evacuee monitoring, which your access does not include. Who may export personal data is an LGU decision.</p>
            } @else if (!s.export.allowed && !s.export.needs_partial_confirmation) {
              <p class="note warn" role="status">The file cannot be made: {{ reasonsText(s.export.reasons) }}.</p>
            } @else {
              @if (needsPartial()) {
                <label class="tick"><input type="checkbox" [checked]="partialOk()" (change)="partialOk.set($any($event.target).checked)" />
                  I understand the file leaves out {{ s.withheld_families || withheld().families }} {{ (s.withheld_families || withheld().families) === 1 ? 'family' : 'families' }} outside my scope, and its name will end in "-PARTIAL".</label>
              }
              <p class="priv"><app-icon name="lock" [size]="18" />Personal data. Keep on LGU devices, share only as needed, destroy printed copies after use. Every download is logged.</p>
            }
            @if (done()) { <p class="note ok" role="status">{{ done() }}</p> }
            @if (downloadError()) { <p class="note bad" role="alert">{{ downloadError() }}</p> }
            @if (printError()) { <p class="note bad" role="alert">{{ printError() }}</p> }
          </div>
        }
      </section>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .fgrid { display: grid; grid-template-columns: minmax(16rem, 22rem) minmax(0, 1fr); gap: var(--s-3); align-items: stretch; }
    .fgrid > .card { margin: 0; min-width: 0; }
    .clist { display: flex; flex-direction: column; gap: var(--s-2); }
    .crow { display: flex; align-items: flex-start; gap: var(--s-2); padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); cursor: pointer; }
    .crow.on { border-color: var(--brand); background: var(--brand-wash); box-shadow: inset 0 0 0 1px var(--brand); }
    .crow input { margin: var(--s-1) 0 0; accent-color: var(--brand); flex: none; }
    .cname { display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; }
    .cname b { font-weight: 500; color: var(--ink); }
    .cname small { font-size: var(--fs-xs); color: var(--muted); }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); font-weight: 500; color: var(--text); }
    .field select { min-height: var(--ctl); padding: 0 var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-md); }
    .checks { display: flex; flex-direction: column; gap: var(--s-2); border-top: 1px solid var(--line); padding-top: var(--s-3); }
    .checks .ok, .checks .warn { margin: 0; display: flex; align-items: flex-start; gap: var(--s-2); font-size: var(--fs-sm); line-height: 1.45; }
    .checks .ok { color: var(--brand-700); }
    .checks .warn { background: var(--gold-50); color: var(--gold-800); border-radius: var(--r-md); padding: var(--s-2) var(--s-3); }
    .checks b { font-weight: 500; }
    .checks h3 { margin: 0; display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .checks h3 app-icon { color: var(--gold-800); }
    .checks .muted { margin: 0; font-size: var(--fs-sm); }
    .gaps { margin: 0; font-size: var(--fs-sm); }
    .gaps > div { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--s-1) var(--s-3); padding: var(--s-1) 0; }
    .gaps dt { color: var(--text); }
    .gaps dd { flex: none; margin: 0; font-weight: 600; color: var(--ink); }
    .gaps .meter { flex: 0 0 100%; height: 8px; border-radius: var(--r-pill); background: var(--gold-50); overflow: hidden; }
    .meter span { display: block; height: 100%; border-radius: var(--r-pill); background: var(--gold-600); }
    .checks app-icon { flex: none; margin-top: var(--s-0); }
    .shead { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .shead h2 { margin: 0; }
    .shead small { margin-left: auto; font-size: var(--fs-xs); color: var(--muted); }
    .xls { width: var(--ctl-sm); height: var(--ctl-sm); border-radius: var(--r-sm); background: var(--brand-50); color: var(--brand-700); display: grid; place-items: center; font-size: var(--fs-2xs); font-weight: 600; }
    .who { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3) var(--s-6); }
    .total { margin: 0; display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); line-height: 1.3; color: var(--text); }
    .total b { font-size: var(--fs-4xl); line-height: 1; font-weight: 700; color: var(--ink); }
    .split { flex: 1 1 14rem; min-width: 0; }
    .split p { margin: 0 0 var(--s-1); display: flex; justify-content: space-between; gap: var(--s-3); font-size: var(--fs-md); font-weight: 600; }
    .split p .m { color: var(--brand-700); } .split p .f { color: var(--purple-700); }
    .bar { display: flex; gap: var(--s-0); height: 12px; border-radius: var(--r-pill); overflow: hidden; }
    .bar i { flex: 0 1 0; min-width: 4px; } .bar .m { background: var(--brand); } .bar .f { background: var(--purple); }
    .ages, .rooms { list-style: none; margin: 0; padding: 0; }
    .ages { display: grid; grid-template-columns: repeat(auto-fill, minmax(max(8.5rem, (100% - 3 * var(--s-2)) / 4), 1fr)); gap: var(--s-2); }
    .ages li { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-content: start; padding: var(--s-3); border: 1px solid var(--brand-100); border-radius: var(--r-md); background: var(--brand-wash); }
    .ages .n { font-size: var(--fs-3xl); line-height: 1.2; font-weight: 700; color: var(--ink); }
    .ages .fig { align-self: end; fill: currentColor; color: var(--slate); } .ages .cane { fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; }
    .ages .g { grid-column: 1 / -1; margin-top: var(--s-1); font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .ages small { grid-column: 1 / -1; font-size: var(--fs-xs); color: var(--muted); }
    .mf { grid-column: 1 / -1; margin-top: var(--s-2); display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .mf span { padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); color: var(--muted); font-size: var(--fs-xs); font-weight: 500; white-space: nowrap; }
    .mf .m { background: var(--brand-100); color: var(--brand-700); } .mf .f { background: color-mix(in srgb, var(--purple) 16%, var(--white)); color: var(--purple-700); }
    .ages .none { border-style: dashed; border-color: var(--line); background: var(--white); } .none .n, .none .g { color: var(--muted); font-weight: 500; } .none .fig { opacity: 0.4; }
    .ages .out { border-color: var(--gold-300); background: var(--gold-50); } .out .n, .out .g, .out small, .out .fig { color: var(--gold-800); } .ages .out .fig { align-self: center; fill: none; }
    .rooms { display: flex; flex-wrap: wrap; gap: var(--s-2); } .rooms li { padding: var(--s-1) var(--s-3); border-radius: var(--r-pill); background: var(--paper); color: var(--text); font-size: var(--fs-sm); }
    .empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--s-3); padding-block: var(--s-8); text-align: center; }
    .empty h3, .empty p { margin: 0; } .empty p { color: var(--muted); }
    .ring { display: grid; place-items: center; width: 5.5rem; height: 5.5rem; margin: var(--s-2); border-radius: var(--r-pill); background: var(--brand-50); color: var(--brand); box-shadow: 0 0 0 10px var(--brand-wash); }
    .plain { margin: var(--s-1) 0 0; padding-left: var(--s-4); display: flex; flex-direction: column; gap: var(--s-1); }
    .tick { display: flex; align-items: flex-start; gap: var(--s-2); font-size: var(--fs-sm); color: var(--ink); }
    .foot { margin-top: auto; display: flex; flex-direction: column; gap: var(--s-2); padding-top: var(--s-3); border-top: 1px solid var(--line); }
    .priv { margin: 0; display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--text); }
    .priv app-icon { flex: none; color: var(--gold-800); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); line-height: 1.5; }
    .note.ok { background: var(--green-50); color: var(--green); } .note.warn { background: var(--gold-50); color: var(--gold-800); } .note.bad { background: var(--rose-50); color: var(--rose); }
    @media (max-width: 900px) { .fgrid { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class FamilyProfiling {
  private readonly api = inject(EvacueeProfilingApi);
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  private readonly evac = inject(EvacuationApi);
  private readonly refs = inject(CentreProfilesApi);
  readonly tab = tabByKey('sakuna')!;
  readonly date = fmtDate;
  readonly centres = signal<ProfilingCentre[]>([]);
  readonly loadingCentres = signal(false);
  readonly centresError = signal('');
  readonly centreId = signal<string | null>(null);
  readonly roomId = signal<string | null>(null);
  readonly summary = signal<ProfilingSummary | null>(null);
  readonly loadingSummary = signal(false);
  readonly summaryError = signal('');
  readonly busy = signal(false);
  readonly done = signal('');
  readonly downloadError = signal('');
  readonly partialOk = signal(false);
  /** The server asked for a yes after the summary (families left scope meanwhile). */
  readonly partialAsked = signal(false);
  readonly withheld = signal({ families: 0, people: 0 });
  readonly printing = signal(false);
  readonly printError = signal('');
  readonly canExport = computed(() => can(this.access.current(), 'sakuna', 'Evacuee monitoring', 'Export reports'));
  /** No one in the person's scope is present (the server says PROFILING_EMPTY, or the file would hold no one). */
  readonly nothingInScope = computed(() => {
    const s = this.summary();
    return !!s && (s.people === 0 || s.export.reasons.includes('PROFILING_EMPTY'));
  });
  /** A file can be made for the people chosen, whole or with a yes to a partial one. */
  readonly canTake = computed(() => {
    const e = this.summary()?.export;
    return !!e && this.canExport() && !this.nothingInScope() && (e.allowed || e.needs_partial_confirmation);
  });
  readonly needsPartial = computed(() => !!this.summary()?.export.needs_partial_confirmation || this.partialAsked());
  /** Rooms the server names with an id (a whole-centre file is always possible). */
  readonly roomOptions = signal<{ id: string; label: string }[]>([]);
  readonly differences = computed(() =>
    (this.summary()?.template_differences ?? [])
      .filter((d) => d.people > 0)
      .map((d) => ({ ...d, text: DIFFERENCE_TEXT[d.code] ?? d.code })),
  );
  /** Each age group with its people, the sexes added up (the file keeps them apart). */
  readonly groups = computed(() => {
    const d = this.summary()?.distribution;
    return d ? BANDS.map((b) => ({ ...b, ...d[b.key], total: d[b.key].male + d[b.key].female })) : [];
  });
  readonly male = computed(() => this.groups().reduce((n, g) => n + g.male, 0));
  readonly female = computed(() => this.groups().reduce((n, g) => n + g.female, 0));
  /** People the template's bands cannot hold: no date of birth or no recorded sex. */
  readonly unbanded = computed(() => {
    const n = this.summary()?.distribution.not_classified;
    return n ? n.unknown_birthdate + n.unknown_sex : 0;
  });
  readonly outside = computed(() => {
    const n = this.summary()?.distribution.not_classified;
    if (!n) return '';
    if (!n.unknown_sex) return 'No date of birth on record';
    if (!n.unknown_birthdate) return 'No sex on record';
    return n.unknown_birthdate + ' with no date of birth, ' + n.unknown_sex + ' with no sex on record';
  });
  readonly gaps = computed(() =>
    Object.entries(this.summary()?.data_gaps ?? {})
      .filter(([, v]) => v > 0)
      .map(([key, value]) => ({ key, value, text: GAP_TEXT[key] ?? key }))
      .sort((a, b) => b.value - a.value),
  );

  private sEpoch = 0;
  private sAbort: AbortController | null = null;
  private cAbort: AbortController | null = null;

  constructor() {
    effect(() => {
      this.access.current();
      untracked(() => void this.loadCentres());
    });
    effect(() => {
      this.centreId();
      this.roomId();
      untracked(() => void this.loadSummary());
    });
    inject(DestroyRef).onDestroy(() => {
      this.cAbort?.abort();
      this.sAbort?.abort();
      this.sEpoch++;
    });
  }

  reasonsText(codes: string[]) {
    return codes.length ? codes.map(reason).join('; ') : 'not allowed';
  }
  pick(id: string) {
    if (id === this.centreId()) return;
    this.roomId.set(null);
    this.roomOptions.set([]);
    this.centreId.set(id);
  }

  async loadCentres() {
    this.cAbort?.abort();
    const abort = (this.cAbort = new AbortController());
    this.loadingCentres.set(true);
    this.centresError.set('');
    try {
      const r = await this.api.centres(abort.signal);
      this.centres.set(r.items);
      if (this.centreId() && !r.items.some((c) => c.centre_id === this.centreId())) {
        this.centreId.set(null);
        this.summary.set(null);
      }
    } catch (e) {
      if (abort.signal.aborted) return;
      this.centres.set([]);
      this.centresError.set(
        e instanceof ApiError && e.status === 403 ? 'Family profiling is not available to you: ' + reason(e.code) + '.' : describeError(e),
      );
    } finally {
      if (!abort.signal.aborted) this.loadingCentres.set(false);
    }
  }

  async loadSummary() {
    this.sEpoch++;
    this.sAbort?.abort();
    this.summary.set(null);
    this.summaryError.set('');
    this.done.set('');
    this.downloadError.set('');
    this.partialOk.set(false);
    this.partialAsked.set(false);
    const id = this.centreId();
    if (!id) return;
    const epoch = this.sEpoch,
      abort = (this.sAbort = new AbortController());
    this.loadingSummary.set(true);
    try {
      const s = await this.api.summary(id, this.roomId(), abort.signal);
      if (epoch !== this.sEpoch) return;
      this.summary.set(s);
      if (!this.roomId())
        this.roomOptions.set(
          s.rooms.filter((r) => !!r.room_id).map((r) => ({ id: r.room_id as string, label: (r.label || 'Room') + ' (' + r.people + ')' })),
        );
    } catch (e) {
      if (epoch !== this.sEpoch || abort.signal.aborted) return;
      this.summaryError.set(
        e instanceof ApiError && [403, 404, 409].includes(e.status)
          ? 'The summary cannot be shown: ' + reason(e.code) + '.'
          : describeError(e),
      );
    } finally {
      if (epoch === this.sEpoch) this.loadingSummary.set(false);
    }
  }

  /**
   * FE-27: the families recorded present in the chosen centre (or room), as an A4 roster to keep working when the portal
   * cannot be reached. Shown only to those who may take this roster out of the portal (the download's own rule, above). The
   * families are the Evacuee monitoring registry's (`GET /staff/evacuation-families`, the server's office and barangay
   * scope); a family is on the roster for the members whose recorded stay is present here. No needs or date of births.
   */
  async printRoster() {
    const id = this.centreId(),
      centre = this.centres().find((c) => c.centre_id === id),
      s = this.summary(),
      room = this.roomId();
    if (!id || !centre || !s || this.printing()) return;
    this.printing.set(true);
    this.printError.set('');
    try {
      const all: EvacBundle[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 20; page++) {
        const p = await this.evac.list(cursor);
        all.push(...p.items);
        if (!p.next_cursor) break;
        cursor = p.next_cursor;
      }
      const barangays = new Map(
        (await this.refs.barangays().catch(() => ({ items: [] as { id: string; name: string }[] }))).items.map((b) => [b.id, b.name]),
      );
      const roomName = new Map(s.rooms.filter((r) => r.room_id).map((r) => [r.room_id as string, r.label || 'Room not named']));
      type Stay = { member_id: string; state: string; placement: { centre_id: string; room_id: string } | null };
      const rows: { family: string; members: string; people: number; barangay: string; room: string; ref: string }[] = [];
      for (const f of all) {
        const here = (f.aggregate.state.stays as Stay[]).filter(
          (st) => st.state === 'present' && st.placement?.centre_id === id && (!room || st.placement.room_id === room),
        );
        if (!here.length) continue;
        const ids = new Set(here.map((st) => st.member_id));
        const members = f.display.members.filter((m) => ids.has(m.member_id)).sort((a, b) => Number(b.is_head) - Number(a.is_head));
        const rooms = [...new Set(here.map((st) => roomName.get(st.placement!.room_id) ?? 'Room not named'))].join(', ');
        rows.push({
          family: f.display.family_name,
          members: members.map((m) => m.name + (m.is_head ? ' (head)' : '')).join('\n') || here.length + ' members, names not available',
          people: here.length,
          barangay: barangays.get(f.aggregate.barangay_id) ?? 'Not recorded',
          room: rooms,
          ref: formatFamilyRecordLocator(f.aggregate.family_id) ?? f.aggregate.family_id,
        });
      }
      rows.sort((a, b) => a.room.localeCompare(b.room) || a.family.localeCompare(b.family));
      const people = rows.reduce((n, r) => n + r.people, 0);
      const roomLabel = room ? (roomName.get(room) ?? 'Room not named') : '';
      const lines = [
        centre.name + ' · ' + centre.barangay + (roomLabel ? ' · ' + roomLabel : ''),
        rows.length +
          (rows.length === 1 ? ' family, ' : ' families, ') +
          people +
          (people === 1 ? ' person' : ' people') +
          ' recorded present',
      ];
      if (!room && rows.length < centre.present_families)
        lines.push(
          centre.present_families -
            rows.length +
            ' more ' +
            (centre.present_families - rows.length === 1 ? 'family is' : 'families are') +
            " recorded present here but could not be listed. Check the centre's own records.",
        );
      if (s.withheld_families)
        lines.push(
          s.withheld_families +
            (s.withheld_families === 1 ? ' family' : ' families') +
            ' outside your scope ' +
            (s.withheld_families === 1 ? 'is' : 'are') +
            ' not listed.',
        );
      printSheet({
        title: 'Evacuee roster',
        by: this.access.current().role,
        confidential: true,
        empty: 'No family in your scope is recorded present here.',
        lines,
        heads: ['Family', 'Members present', 'People', 'Barangay', 'Room', 'Family record reference'],
        codes: [5],
        rows: rows.map((r) => [r.family, r.members, r.people, r.barangay, r.room, r.ref]),
      });
    } catch (e) {
      this.printError.set('The roster could not be read, so nothing was printed. ' + describeError(e));
    } finally {
      this.printing.set(false);
    }
  }

  async download() {
    const s = this.summary(),
      id = this.centreId();
    if (!s || !id || this.busy()) return;
    const partial = (s.export.needs_partial_confirmation || this.partialAsked()) && this.partialOk();
    this.busy.set(true);
    this.done.set('');
    this.downloadError.set('');
    try {
      const r = await this.api.export(id, this.roomId(), partial);
      const name = fileNameOf(r.headers, exportFileName('pre-disaster-profile', 'xlsx'));
      saveBlob(r.blob, name);
      const people = r.headers.get('x-export-rows'),
        families = r.headers.get('x-export-families'),
        isPartial = r.headers.get('x-export-partial') === 'true';
      this.done.set(
        'Downloaded ' +
          name +
          (people !== null ? ': ' + people + (people === '1' ? ' person' : ' people') : '') +
          (families !== null ? ' in ' + families + (families === '1' ? ' family' : ' families') : '') +
          (isPartial ? ', partial (families outside your scope are left out)' : '') +
          '.',
      );
      this.toasts.success(this.done());
    } catch (e) {
      if (e instanceof ApiError && e.code === 'PROFILING_SCOPE_INCOMPLETE') {
        const d = (e.details ?? {}) as { withheld_families?: number; withheld_people?: number };
        this.withheld.set({ families: d.withheld_families ?? 0, people: d.withheld_people ?? 0 });
        this.partialAsked.set(true);
        this.partialOk.set(false);
        this.downloadError.set(
          'Some families there are outside your scope. Tick the box to download a partial file, or ask for wider access.',
        );
      } else {
        this.downloadError.set(
          e instanceof ApiError && [403, 404, 409, 503].includes(e.status)
            ? 'The file was not made: ' + reason(e.code) + '.'
            : describeError(e),
        );
      }
    } finally {
      this.busy.set(false);
    }
  }
}
