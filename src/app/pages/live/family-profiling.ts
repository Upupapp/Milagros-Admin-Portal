import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { AccessService, can } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { BANDS, DIFFERENCE_TEXT, EvacueeProfilingApi, GAP_TEXT, PROFILING_REASON, ProfilingCentre, ProfilingSummary } from '../../core/evacuee-profiling-api';
import { tabByKey } from '../../core/nav';
import { manilaDate } from '../../core/residents-api';
import { PageFrame } from '../page-frame';
import { fileNameOf, saveBlob } from './export-buttons';

const reason = (code: string) => PROFILING_REASON[code] ?? code;

/**
 * Sakuna › Evacuation centres › Evacuee family profiling (Sakuna v2 §5): the LGU's Pre-DisasterProfile template filled by
 * the server with the families recorded present in one centre (or one room). Before download the page shows what the
 * file will hold: counts, the age bands as the template defines them, the people the template's own formulas count
 * differently (Q-25), and the data gaps. A partial file (families outside the person's scope) needs an explicit yes.
 * No names or personal values are shown here; the file is built and audited by the server.
 */
@Component({
  selector: 'app-family-profiling',
  imports: [PageFrame],
  template: `
    <app-page-frame [tab]="tab" active="evacuee-monitoring" title="Evacuee family profiling" [live]="true"
      desc="The LGU's family profiling form (Pre-DisasterProfile), filled with the families recorded present in a centre. Check the summary, then download." />

    <section class="card stack" style="gap: var(--s-2)" aria-labelledby="fp-c" [attr.aria-busy]="loadingCentres()">
      <h2 id="fp-c">1. Choose a centre</h2>
      @if (centresError()) {
        <p class="note bad" role="alert">{{ centresError() }}</p>
        <button type="button" class="btn small" style="align-self: flex-start" (click)="loadCentres()">Try again</button>
      } @else if (loadingCentres() && !centres().length) {
        <p class="muted" role="status">Loading centres…</p>
      } @else if (!centres().length) {
        <p class="muted" role="status">No centre in your scope has people recorded present.</p>
      } @else {
        <div class="scroll-x"><table>
          <thead><tr><th></th><th>Centre</th><th>Barangay</th><th>People present (your scope)</th><th>Families (your scope)</th><th>Export</th></tr></thead>
          <tbody>@for (c of centres(); track c.centre_id) {
            <tr [class.on]="c.centre_id === centreId()">
              <td><input type="radio" name="fp-centre" [id]="'fp-' + c.centre_id" [checked]="c.centre_id === centreId()" (change)="pick(c.centre_id)" /></td>
              <td><label [for]="'fp-' + c.centre_id">{{ c.name }}</label></td>
              <td>{{ c.barangay }}</td><td>{{ c.present_people }}</td><td>{{ c.present_families }}</td>
              <td>@if (c.can_export) { Allowed } @else { <span class="muted">{{ reasonsText(c.reasons) }}</span> }</td>
            </tr>
          }</tbody>
        </table></div>
      }
    </section>

    @if (centreId()) {
      <section class="card stack" style="gap: var(--s-3)" aria-labelledby="fp-s" [attr.aria-busy]="loadingSummary()">
        <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
          <h2 id="fp-s">2. Check what the file will hold</h2>
          @if (roomOptions().length) {
            <label class="pick">Room<select [value]="roomId() ?? ''" (change)="roomId.set($any($event.target).value || null)">
              <option value="">Whole centre</option>
              @for (r of roomOptions(); track r.id) { <option [value]="r.id" [selected]="r.id === roomId()">{{ r.label }}</option> }
            </select></label>
          }
        </div>
        @if (summaryError()) {
          <p class="note bad" role="alert">{{ summaryError() }}</p>
        } @else if (loadingSummary() && !summary()) {
          <p class="muted" role="status">Loading the summary…</p>
        } @else if (summary(); as s) {
          <dl class="kv">
            <div><dt>Centre</dt><dd>{{ s.centre.name }} · {{ s.centre.barangay }}</dd></div>
            <div><dt>As of</dt><dd>{{ date(s.as_of) }} (Manila); ages are worked out on this date</dd></div>
            <div><dt>In the file</dt><dd>{{ s.families }} {{ s.families === 1 ? 'family' : 'families' }}, {{ s.people }} {{ s.people === 1 ? 'person' : 'people' }}</dd></div>
            <div><dt>Rows</dt><dd>{{ s.rows.rows_needed }} needed; the template has {{ s.rows.template_rows }}@if (s.rows.rows_added) {, so {{ s.rows.rows_added }} are added in the template's own format}</dd></div>
            @if (s.rooms.length) { <div><dt>By room</dt><dd>@for (r of s.rooms; track $index; let last = $last) { {{ r.label || 'Room not recorded' }}: {{ r.people }}{{ last ? '' : ' · ' }} }</dd></div> }
            @if (s.withheld_families) { <div><dt>Outside your scope</dt><dd>{{ s.withheld_families }} {{ s.withheld_families === 1 ? 'family' : 'families' }} ({{ s.withheld_people }} {{ s.withheld_people === 1 ? 'person' : 'people' }}) {{ s.withheld_families === 1 ? 'is' : 'are' }} left out</dd></div> }
          </dl>

          <div class="grid2">
            <div class="stack" style="gap: var(--s-1)">
              <h3 class="cap">Sex and age, as the template's bands define them</h3>
              <table><thead><tr><th>Age band</th><th>Male</th><th>Female</th></tr></thead>
                <tbody>@for (b of bands; track b[0]) { <tr><td>{{ b[1] }}</td><td>{{ s.distribution[b[0]].male }}</td><td>{{ s.distribution[b[0]].female }}</td></tr> }</tbody></table>
              <p class="muted">Not in any band: {{ s.distribution.not_classified.unknown_birthdate }} without a birth date, {{ s.distribution.not_classified.unknown_sex }} without a recorded sex. Nobody's age or sex is guessed.</p>
            </div>
            <div class="stack" style="gap: var(--s-2)">
              <h3 class="cap">Where the template's own totals will differ</h3>
              @if (differences().length) {
                <p class="note warn">The form's built-in formulas count some people differently from the bands on the left. The file keeps the LGU's formulas as supplied, so its TOTAL row will show these differences. Fixing the form is the LGU's decision (Q-25).</p>
                <ul class="plain">@for (d of differences(); track d.code) { <li>{{ d.text }} <b>{{ d.people }}</b> {{ d.people === 1 ? 'person' : 'people' }}.</li> }</ul>
              } @else {
                <p class="muted">None of the people in this file are affected by the template's formula differences.</p>
              }
              <h3 class="cap">Data not recorded</h3>
              @if (gaps().length) {
                <ul class="plain">@for (g of gaps(); track g.key) { <li><b>{{ g.value }}</b> with {{ g.text }}.</li> }</ul>
                <p class="muted">These cells stay blank in the file; nothing is filled in for them.</p>
              } @else { <p class="muted">No gaps.</p> }
            </div>
          </div>
        }
      </section>

      @if (summary(); as s) {
        <section class="card stack" style="gap: var(--s-2)" aria-labelledby="fp-d">
          <h2 id="fp-d">3. Download</h2>
          @if (nothingInScope()) {
            <!-- Nobody the person may see is present: no file can be made, so no tick and no button (QA follow-up). -->
            <p class="note warn" role="status">No one in your scope is recorded present here@if (s.withheld_families) {; the {{ s.withheld_families }} {{ s.withheld_families === 1 ? 'family' : 'families' }} there {{ s.withheld_families === 1 ? 'is' : 'are' }} outside your scope}. There is nothing to export.</p>
          } @else if (!canExport()) {
            <p class="note warn" role="status">Downloading this file needs "Export reports" on Evacuee monitoring, which your access does not include. Who may export personal data is an LGU decision (Q-17).</p>
          } @else if (!s.export.allowed && !s.export.needs_partial_confirmation) {
            <p class="note warn" role="status">The file cannot be made: {{ reasonsText(s.export.reasons) }}.</p>
          } @else {
            @if (s.export.needs_partial_confirmation || partialAsked()) {
              <label class="tick"><input type="checkbox" [checked]="partialOk()" (change)="partialOk.set($any($event.target).checked)" />
                I understand the file leaves out {{ s.withheld_families || withheld().families }} {{ (s.withheld_families || withheld().families) === 1 ? 'family' : 'families' }} outside my scope, and its name will end in "-PARTIAL".</label>
            }
            <p class="muted">The file holds personal data of the families listed. Keep it on LGU devices and share it only with those who need it. Each download is recorded.</p>
            <button type="button" class="btn primary" style="align-self: flex-start" [disabled]="busy() || ((s.export.needs_partial_confirmation || partialAsked()) && !partialOk())" (click)="download()">{{ busy() ? 'Preparing the file…' : 'Download Excel (.xlsx)' }}</button>
          }
          @if (done()) { <p class="note ok" role="status">{{ done() }}</p> }
          @if (downloadError()) { <p class="note bad" role="alert">{{ downloadError() }}</p> }
        </section>
      }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .pick { display: flex; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); }
    .pick select { min-height: var(--ctl-sm); padding: 0 var(--s-2); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); color: var(--ink); font-size: var(--fs-sm); }
    .grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: var(--s-4); }
    .cap { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .plain { margin: 0; padding-left: var(--s-4); display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); }
    .tick { display: flex; align-items: flex-start; gap: var(--s-2); font-size: var(--fs-sm); color: var(--ink); }
    tr.on { background: var(--brand-wash); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); line-height: 1.5; }
    .note.ok { background: var(--green-50); color: var(--green); } .note.warn { background: var(--gold-50); color: var(--gold-800); } .note.bad { background: var(--rose-50); color: var(--rose); }
  `,
})
export class FamilyProfiling {
  private readonly api = inject(EvacueeProfilingApi);
  private readonly access = inject(AccessService);
  readonly tab = tabByKey('sakuna')!;
  readonly bands = BANDS;
  readonly date = manilaDate;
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
  readonly canExport = computed(() => can(this.access.current(), 'sakuna', 'Evacuee monitoring', 'Export reports'));
  /** No one in the person's scope is present (the server says PROFILING_EMPTY, or the file would hold no one). */
  readonly nothingInScope = computed(() => { const s = this.summary(); return !!s && (s.people === 0 || s.export.reasons.includes('PROFILING_EMPTY')); });
  /** Rooms the server names with an id (a whole-centre file is always possible). */
  readonly roomOptions = signal<{ id: string; label: string }[]>([]);
  readonly differences = computed(() => (this.summary()?.template_differences ?? []).filter((d) => d.people > 0).map((d) => ({ ...d, text: DIFFERENCE_TEXT[d.code] ?? d.code })));
  readonly gaps = computed(() => Object.entries(this.summary()?.data_gaps ?? {}).filter(([, v]) => v > 0).map(([key, value]) => ({ key, value, text: GAP_TEXT[key] ?? key })));

  private sEpoch = 0;
  private sAbort: AbortController | null = null;
  private cAbort: AbortController | null = null;

  constructor() {
    effect(() => { this.access.current(); untracked(() => void this.loadCentres()); });
    effect(() => { this.centreId(); this.roomId(); untracked(() => void this.loadSummary()); });
    inject(DestroyRef).onDestroy(() => { this.cAbort?.abort(); this.sAbort?.abort(); this.sEpoch++; });
  }

  reasonsText(codes: string[]) {
    return codes.length ? codes.map(reason).join('; ') : 'not allowed';
  }
  pick(id: string) {
    if (id === this.centreId()) return;
    this.roomId.set(null); this.roomOptions.set([]); this.centreId.set(id);
  }

  async loadCentres() {
    this.cAbort?.abort();
    const abort = (this.cAbort = new AbortController());
    this.loadingCentres.set(true); this.centresError.set('');
    try {
      const r = await this.api.centres(abort.signal);
      this.centres.set(r.items);
      if (this.centreId() && !r.items.some((c) => c.centre_id === this.centreId())) { this.centreId.set(null); this.summary.set(null); }
    } catch (e) {
      if (abort.signal.aborted) return;
      this.centres.set([]);
      this.centresError.set(e instanceof ApiError && e.status === 403 ? 'Family profiling is not available to you: ' + reason(e.code) + '.' : describeError(e));
    } finally {
      if (!abort.signal.aborted) this.loadingCentres.set(false);
    }
  }

  async loadSummary() {
    this.sEpoch++; this.sAbort?.abort();
    this.summary.set(null); this.summaryError.set(''); this.done.set(''); this.downloadError.set(''); this.partialOk.set(false); this.partialAsked.set(false);
    const id = this.centreId();
    if (!id) return;
    const epoch = this.sEpoch, abort = (this.sAbort = new AbortController());
    this.loadingSummary.set(true);
    try {
      const s = await this.api.summary(id, this.roomId(), abort.signal);
      if (epoch !== this.sEpoch) return;
      this.summary.set(s);
      if (!this.roomId()) this.roomOptions.set(s.rooms.filter((r) => !!r.room_id).map((r) => ({ id: r.room_id as string, label: (r.label || 'Room') + ' (' + r.people + ')' })));
    } catch (e) {
      if (epoch !== this.sEpoch || abort.signal.aborted) return;
      this.summaryError.set(e instanceof ApiError && [403, 404, 409].includes(e.status) ? 'The summary cannot be shown: ' + reason(e.code) + '.' : describeError(e));
    } finally {
      if (epoch === this.sEpoch) this.loadingSummary.set(false);
    }
  }

  async download() {
    const s = this.summary(), id = this.centreId();
    if (!s || !id || this.busy()) return;
    const partial = (s.export.needs_partial_confirmation || this.partialAsked()) && this.partialOk();
    this.busy.set(true); this.done.set(''); this.downloadError.set('');
    try {
      const r = await this.api.export(id, this.roomId(), partial);
      const name = fileNameOf(r.headers, 'Pre-DisasterProfile.xlsx');
      saveBlob(r.blob, name);
      const people = r.headers.get('x-export-rows'), families = r.headers.get('x-export-families'), isPartial = r.headers.get('x-export-partial') === 'true';
      this.done.set('Downloaded ' + name + (people !== null ? ': ' + people + (people === '1' ? ' person' : ' people') : '') + (families !== null ? ' in ' + families + (families === '1' ? ' family' : ' families') : '') + (isPartial ? ', partial (families outside your scope are left out)' : '') + '.');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'PROFILING_SCOPE_INCOMPLETE') {
        const d = (e.details ?? {}) as { withheld_families?: number; withheld_people?: number };
        this.withheld.set({ families: d.withheld_families ?? 0, people: d.withheld_people ?? 0 });
        this.partialAsked.set(true); this.partialOk.set(false);
        this.downloadError.set('Some families there are outside your scope. Tick the box to download a partial file, or ask for wider access.');
      } else {
        this.downloadError.set(e instanceof ApiError && [403, 404, 409, 503].includes(e.status) ? 'The file was not made: ' + reason(e.code) + '.' : describeError(e));
      }
    } finally {
      this.busy.set(false);
    }
  }
}
