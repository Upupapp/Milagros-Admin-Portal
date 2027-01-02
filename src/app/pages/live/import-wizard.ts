import {
  Component,
  ElementRef,
  HostListener,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { describeError } from '../../core/api-client';
import { download, toCsv } from '../../core/csv';
import { fmtDate } from '../../core/dates';
import { DisastersApi, canManageDisasters, canReadDisasters } from '../../core/disasters-api';
import {
  BATCH,
  CheckItem,
  CheckOutcome,
  Import,
  ImportContext,
  ImportField,
  ImportKind,
  ImportMapping,
  ImportsApi,
  MAX_FILE_BYTES,
  ParsedFile,
  RowChoice,
  RowIn,
} from '../../core/imports-api';
import { fileNameOf, saveBlob } from './export-buttons';
import { CHECK_ORDER, IMPORT_KINDS, ImportKindConfig, squash } from './import-kinds';
import { ImportSummary, countsText } from './import-summary';
import { FIELD_STYLES } from './live-bits';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { num } from '../../core/money';
import { IMPORT_CHECK } from '../../core/status';
import { exportFileName, templateFileName } from '../../core/file-names';

const STEPS = ['Choose the file', 'Match the columns', 'Check the rows', 'Import', 'Summary'];
const PAGE = 50;
/** At most this many unmatched values per column are offered for matching. */
const MAX_VALUES = 30;

/** Rows in batches of at most `size`, keeping rows with the same group value together (a household's rows). */
export function batchesOf(rows: RowIn[], groupCol: number | null, size = BATCH): RowIn[][] {
  const groups = new Map<string, RowIn[]>();
  for (const r of rows) {
    const v = groupCol === null ? '' : squash(r.values[groupCol] ?? '');
    const key = v ? 'g:' + v : 'r:' + r.row_no;
    const g = groups.get(key);
    if (g) g.push(r);
    else groups.set(key, [r]);
  }
  const out: RowIn[][] = [];
  let cur: RowIn[] = [];
  for (const g of groups.values()) {
    if (cur.length && cur.length + g.length > size) {
      out.push(cur);
      cur = [];
    }
    for (let i = 0; i < g.length; i += size) {
      const part = g.slice(i, i + size);
      if (cur.length + part.length > size) {
        out.push(cur);
        cur = [];
      }
      cur.push(...part);
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * Historical imports (Kim, 20 Nov 2026): the import wizard, the same for every kind. 1 Choose the file (and the
 * disaster, for kinds that need one) → 2 Match the columns (and values that are not one of the choices) → 3 Check the
 * rows (the server's dry run) → 4 Import (in batches) → 5 Summary. Nothing is saved before step 4.
 */
@Component({
  selector: 'app-import-wizard',
  imports: [Icon, ImportSummary, RouterLink],
  template: `
    <ol class="steps" aria-label="Import steps">
      @for (s of steps; track s; let i = $index) { <li [class.on]="step() === i + 1" [class.done]="step() > i + 1" [attr.aria-current]="step() === i + 1 ? 'step' : null"><span class="n">{{ i + 1 }}</span>{{ s }}</li> }
    </ol>

    @switch (step()) {
      @case (1) {
        <section class="card stack" aria-labelledby="iw-1">
          <h2 id="iw-1" tabindex="-1">Choose the file</h2>
          @if (kinds().length > 1) {
            <fieldset class="field kinds"><legend>What are you importing?</legend>
              @for (k of kindConfigs(); track k.kind) {
                <label class="field check"><input type="radio" name="iw-kind" [value]="k.kind" [checked]="kind() === k.kind" (change)="pickKind(k.kind)" /><span><b>{{ k.title }}</b><br /><span class="muted">{{ k.description }}</span></span></label>
              }
            </fieldset>
          } @else if (cfg(); as c) { <p class="muted">{{ c.description }}</p> }
          @if (cfg()?.note; as n) { <p class="muted">{{ n }}</p> }
          @if (cfg(); as c) {
            <!-- A tester overlooked the small button (28 Dec 2026): the template has its own line, before the file. Since
                 2 Jan 2027 its button is solid green too. -->
            <div class="tpl">
              <span class="tplw"><b>No file yet? Start with the template.</b><span class="muted">{{ c.kind === 'evacuees' ? 'The LGU’s Pre-Disaster Profile form, empty, as an Excel file.' : 'Excel file with the columns, two example rows and instructions.' }} Your own file works too: you match its columns next.</span></span>
              <button type="button" class="btn primary" [disabled]="busy()" (click)="downloadTemplate()"><app-icon name="download" [size]="16" />Download the template</button>
            </div>
            @if (c.needsDisaster) {
              <p class="muted" id="iw-where">The list is added to the disaster you choose, and shows on that disaster’s Evacuee lists tab. Importing it does not start a disaster record.</p>
              @if (canStart() || kinds().includes('disasters')) {
                <p class="wrap" style="gap: var(--s-2); align-items: center"><span class="muted">Disaster not in the system yet?</span>
                  @if (canStart()) { <a class="btn small" routerLink="/sakuna/disasters" [queryParams]="{ start: 1, then: 'evacuees' }">Start a disaster record</a> }
                  @if (kinds().includes('disasters')) { <button type="button" class="btn small" (click)="pastDisastersFirst()">Import past disasters</button> }
                </p>
              }
              <label class="field">Which disaster is this list for?<span class="req-mark" aria-hidden="true">*</span>
                <select id="iw-disaster" aria-required="true" (change)="disaster.set($any($event.target).value)">
                  <option value="" [selected]="!chosen()">Choose the disaster</option>
                  @for (d of disasters(); track d.id) { <option [value]="d.id" [selected]="disaster() === d.id">{{ d.name }} · started {{ date(d.started_on) }}</option> }
                </select>
              </label>
              @if (disasterError()) { <div class="note bad" role="alert">The disasters couldn’t be read. {{ disasterError() }} <button type="button" class="btn small" (click)="loadDisasters()">Try again</button></div> }
              @if (unknownDisaster()) { <p class="note warn" role="status">The link names a disaster that isn’t in your list. Choose the disaster.</p> }
            }
            @for (n of [fileKey()]; track n) {
              <label class="field">Excel or CSV file (5 MB and 5,000 rows at most)<span class="req-mark" aria-hidden="true">*</span>
                <input id="iw-file" type="file" aria-required="true" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" (change)="pickFile($any($event.target).files?.[0] ?? null)" />
              </label>
            }
          }
          @if (error()) { <p class="note bad" role="alert">{{ error() }}</p> }
          <div class="foot">@if (readWhy()) { <span class="muted" id="iw-why">{{ readWhy() }}</span> }<button type="button" class="btn primary" [disabled]="busy() || !file() || !cfg() || (cfg()!.needsDisaster && !chosen())" [attr.aria-describedby]="readWhy() ? 'iw-why' : null" (click)="read()">{{ busy() ? 'Reading the file…' : 'Read the file' }}</button></div>
        </section>
      }
      @case (2) {
        @if (parsed(); as p) {
          <section class="card stack" aria-labelledby="iw-2">
            <h2 id="iw-2" tabindex="-1">Match the columns</h2>
            <p class="muted">{{ file()?.name }}: the column names are in row {{ p.header_row }}, and {{ p.rows.length }} {{ p.rows.length === 1 ? 'row is' : 'rows are' }} under it. Choose the column of the file for each item. Items marked Required need one.</p>
            <div class="scroll-x"><table class="preview" aria-label="First rows of the file">
              <thead><tr>@for (c of p.columns; track $index) { <th>{{ c }}</th> }</tr></thead>
              <tbody>@for (r of p.rows.slice(0, 3); track $index) { <tr>@for (v of r; track $index) { <td>{{ v }}</td> }</tr> }</tbody>
            </table></div>
            <div class="map">
              @for (f of p.fields; track f.key) {
                <div class="mrow">
                  <label class="field" [for]="'iw-f-' + f.key"><span><b>{{ f.label }}@if (f.required) {<span class="req-mark" aria-hidden="true">*</span>}</b></span><span class="muted hint">{{ f.hint }}</span></label>
                  <select [id]="'iw-f-' + f.key" [attr.aria-required]="f.required ? 'true' : null" (change)="setColumn(f.key, $any($event.target).value)">
                    <option value="" [selected]="mapping()[f.key] === null || mapping()[f.key] === undefined">Not in the file</option>
                    @for (c of p.columns; track $index) { <option [value]="$index" [selected]="mapping()[f.key] === $index">{{ c }}</option> }
                  </select>
                </div>
                @if (unmatched()[f.key]; as vals) {
                  @if (vals.length) {
                    <div class="values" role="group" [attr.aria-label]="'Values for ' + f.label">
                      <p class="muted">Values in the file that are not one of the choices for {{ f.label }}. Choose what each means, or leave it for the check.</p>
                      @for (v of vals; track v) {
                        <label class="vrow"><span>“{{ v }}”</span>
                          <select (change)="setValue(f.key, v, $any($event.target).value)">
                            <option value="" [selected]="!valueOf(f.key, v)">Leave as it is</option>
                            @for (o of f.options ?? []; track o) { <option [value]="o" [selected]="valueOf(f.key, v) === o">{{ f.option_labels?.[o] ?? o }}</option> }
                          </select>
                        </label>
                      }
                    </div>
                  }
                }
              }
            </div>
            @if (missing().length) { <p class="note warn" role="status">Choose the file's column for {{ missing().join(', ') }}.</p> }
            @if (error()) { <p class="note bad" role="alert">{{ error() }}</p> }
            <div class="foot">
              <button type="button" class="btn" (click)="step.set(1)">Back</button>
              <button type="button" class="btn primary" [disabled]="busy() || missing().length > 0" (click)="runCheck()">{{ busy() ? 'Checking the rows…' : 'Check the rows' }}</button>
            </div>
          </section>
        }
      }
      @case (3) {
        <section class="card stack" aria-labelledby="iw-3">
          <h2 id="iw-3" tabindex="-1">Check the rows</h2>
          <p class="muted">Nothing is saved yet. Rows already in the system are skipped when you import, and rows that need fixing are listed afterwards so you can correct them and import them again.</p>
          @if (blankLines()) { <p class="muted" role="status">{{ blankLines() }} blank {{ blankLines() === 1 ? 'line' : 'lines' }} skipped.</p> }
          @if (kind() === 'residents') {
            <fieldset class="onmatch"><legend>Residents already in the registry</legend>
              <label class="field check"><input type="radio" name="iw-onmatch" value="skip" [checked]="onMatch() === 'skip'" (change)="onMatch.set('skip')" /><span>Leave their records as they are</span></label>
              <label class="field check"><input type="radio" name="iw-onmatch" value="fill" [checked]="onMatch() === 'fill'" (change)="onMatch.set('fill')" /><span>Fill in details their records are missing (nothing already filled in is changed; Undo empties them again)</span></label>
            </fieldset>
          }
          <div class="segbar" role="group" aria-label="Show rows">
            <button type="button" class="filter" [class.on]="show() === 'all'" [attr.aria-pressed]="show() === 'all'" (click)="filter('all')">All ({{ checked().length }})</button>
            @for (o of shownOrder(); track o) { <button type="button" class="filter" [class.on]="show() === o" [attr.aria-pressed]="show() === o" (click)="filter(o)">{{ outcomes[o].label }} ({{ counts()[o] }})</button> }
          </div>
          @if (counts().possible) { <p class="note warn" role="status">{{ counts().possible }} {{ counts().possible === 1 ? 'row matches' : 'rows match' }} more than one resident. Choose the resident for each, or None of these. Rows left unchosen are saved with the name in the file and can be linked later.</p> }
          <div class="scroll-x">
            <table style="min-width: 640px"><caption class="sr-only">Rows to check</caption>
              <thead><tr><th>Row</th><th>Result</th><th>Details</th></tr></thead>
              <tbody>
                @for (it of pageRows(); track it.row_no) {
                  <tr>
                    <td>{{ it.row_no }}</td>
                    <td><span [class]="'pill tone-' + outcomes[it.outcome].tone">{{ outcomes[it.outcome].label }}</span></td>
                    <td>
                      @for (m of it.messages; track $index) { <div>{{ m }}</div> }
                      @if (it.outcome === 'possible') {
                        <label class="vrow"><span class="sr-only">Resident for row {{ it.row_no }}</span>
                          <select (change)="choose(it.row_no, $any($event.target).value)">
                            <option value="" [selected]="!choiceKey(it.row_no)">Choose the resident</option>
                            @for (c of it.candidates ?? []; track c.id) { <option [value]="'id:' + c.id" [selected]="choiceKey(it.row_no) === 'id:' + c.id">{{ c.name }} · {{ c.detail }}</option> }
                            <option value="none" [selected]="choiceKey(it.row_no) === 'none'">None of these (keep the name only)</option>
                            <option value="skip" [selected]="choiceKey(it.row_no) === 'skip'">Leave this row out</option>
                          </select>
                        </label>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (pages() > 1) {
            <nav class="wrap pager" aria-label="Pages of checked rows"><span class="muted">Page {{ page() + 1 }} of {{ pages() }}</span>
              <button type="button" class="btn small" [disabled]="page() === 0" (click)="page.set(page() - 1)">Previous</button>
              <button type="button" class="btn small" [disabled]="page() + 1 >= pages()" (click)="page.set(page() + 1)">Next</button></nav>
          }
          @if (error()) { <p class="note bad" role="alert">{{ error() }}</p> }
          <div class="foot">
            <button type="button" class="btn" (click)="step.set(2)">Back to the columns</button>
            @if (counts().error) { <button type="button" class="btn" (click)="downloadProblems()">Download rows that need fixing</button> }
            <button type="button" class="btn" [disabled]="busy()" (click)="runCheck()">Check again</button>
            @if (checked().length && !importable()) {
              <span class="muted">{{ counts().error ? 'Nothing can be imported yet: fix the rows that need fixing, then check again.' : 'Every row is already in the system or left out.' }}</span>
            }
            <button type="button" class="btn primary" [disabled]="busy() || !importable()" (click)="runImport()">{{ importable() ? 'Import ' + importable() + (importable() === 1 ? ' row' : ' rows') : 'Nothing new to import' }}</button>
          </div>
        </section>
      }
      @case (4) {
        <section class="card stack" aria-labelledby="iw-4" aria-live="polite">
          <h2 id="iw-4" tabindex="-1">Import</h2>
          <p role="status">{{ progressText() }}</p>
          <!-- 25 Dec 2026: a list sent in one go (up to 500 rows) has nothing to count on the way, so its bar moves by itself. -->
          @if (oneGo()) { <progress aria-label="Saving the rows"></progress> }
          @else { <progress [max]="total()" [value]="sent()" aria-label="Rows saved"></progress> }
          @if (error()) {
            <p class="note bad" role="alert">{{ error() }} {{ unsentText() }} Rows already saved are not saved twice when you try again.</p>
            <div class="foot"><button type="button" class="btn primary" (click)="runImport()">Try again</button></div>
          }
        </section>
      }
      @case (5) {
        @if (thenEvacuees() && kind() === 'disasters' && imp()?.status !== 'undone') {
          <section class="card stack" aria-labelledby="iw-then">
            <h2 id="iw-then" tabindex="-1">Now the evacuee list</h2>
            <p class="muted">The past disasters are in the system. Choose one of them for the evacuee list.</p>
            <div class="foot"><button type="button" class="btn primary" (click)="backToEvacuees()">Continue with the evacuee list</button></div>
          </section>
        }
        @if (imp(); as i) { <app-import-summary [id]="i.id" [blankLines]="blankLines()" (again)="restart()" /> }
      }
    }
  `,
  styles:
    FIELD_STYLES +
    `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .onmatch { border: 0; padding: 0; margin: 0; display: flex; flex-direction: column; gap: var(--s-1); } .onmatch legend { font-weight: 600; margin-bottom: var(--s-1); }
    .steps { display: flex; flex-wrap: wrap; gap: var(--s-2); margin: 0; padding: 0; list-style: none; font-size: var(--fs-sm); color: var(--muted); }
    .steps li { display: inline-flex; align-items: center; gap: var(--s-1); }
    .steps .n { display: inline-flex; align-items: center; justify-content: center; width: var(--s-6); height: var(--s-6); border-radius: 50%; background: var(--slate-50); font-size: var(--fs-xs); }
    .steps li.on { color: var(--ink); font-weight: 500; } .steps li.on .n { background: var(--brand); color: var(--white); } .steps li.done .n { background: var(--brand-50); color: var(--brand-700); }
    /* The kinds of file share the card's width, not a list down its left edge (25 Dec 2026). */
    .kinds { border: 0; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: var(--s-2) var(--s-4); }
    .tpl { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-4); margin-block: var(--s-2); padding: var(--s-3) var(--s-4); border: 1px solid var(--brand-200); border-radius: var(--r-md); background: var(--brand-wash); }
    .tplw { flex: 1 1 20rem; display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; } .tplw b { font-weight: 500; color: var(--ink); }
    .foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--s-2) var(--s-3); margin-top: var(--s-2); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.bad { background: var(--rose-50); color: var(--rose); } .note.warn { background: var(--gold-50); color: var(--gold-800); }
    .map { display: flex; flex-direction: column; gap: var(--s-2); }
    .mrow { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 16rem); gap: var(--s-2); align-items: center; padding-bottom: var(--s-2); border-bottom: 1px solid var(--line); }
    .mrow select, .vrow select { min-height: var(--ctl); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font: inherit; padding: 0 var(--s-2); max-width: 100%; }
    .hint { font-size: var(--fs-xs); }
    .values { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); font-size: var(--fs-sm); }
    .vrow { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .preview th, .preview td { font-size: var(--fs-xs); white-space: nowrap; }
    td { font-size: var(--fs-sm); color: var(--slate); vertical-align: top; }
    .stack > .segbar { align-self: flex-start; }
    .pager { justify-content: flex-end; align-items: center; gap: var(--s-2); }
    progress { width: 100%; }
    @media (max-width: 640px) { .mrow { grid-template-columns: 1fr; } }
  `,
})
export class ImportWizard {
  private readonly api = inject(ImportsApi);
  private readonly toasts = inject(Toasts);
  private readonly disastersApi = inject(DisastersApi);
  readonly kinds = input.required<ImportKind[]>();
  /** The kind to start with (from the address), when it is one of `kinds`. */
  readonly start = input<string | null>(null);
  /** The disaster to choose first for a kind that needs one (from the address, `?event=`). */
  readonly event = input<string | null>(null);
  /** The import was finished (its summary shows). */
  readonly finished = output<Import>();

  protected readonly steps = STEPS;
  protected readonly outcomes = IMPORT_CHECK;
  protected readonly order = CHECK_ORDER;
  /** QA (1 Dec 2026): "Will link" and "Choose the resident" are about residents; past disasters and incidents link to none. */
  protected readonly shownOrder = computed(() =>
    this.kind() === 'disasters' || this.kind() === 'incidents'
      ? CHECK_ORDER.filter((o) => (o !== 'linked' && o !== 'possible') || this.counts()[o] > 0)
      : CHECK_ORDER,
  );
  protected readonly date = fmtDate;
  protected readonly step = signal(1);
  /** Test matrix F6.1 (24 Dec 2026): why Read the file is greyed, said beside it. */
  protected readonly readWhy = computed(() => {
    const c = this.cfg();
    if (this.busy()) return '';
    if (!c) return 'Choose what you are importing first.';
    const noDisaster = c.needsDisaster && !this.chosen();
    if (!this.file()) return noDisaster ? 'Choose the disaster and the file first.' : 'Choose the file first.';
    return noDisaster ? 'Choose the disaster first.' : '';
  });
  /**
   * Test matrix F6.13 (24 Dec 2026): once the file is read (steps 2 and 3) leaving asks first, since the file and the
   * matched columns would be lost; nothing is imported before step 4. The page's route guard and the browser ask this.
   */
  leave(): boolean {
    const s = this.step();
    return (
      (s !== 2 && s !== 3) ||
      confirm('Leave this import? The file you read and the columns you matched will be lost. Nothing was imported yet.')
    );
  }
  @HostListener('window:beforeunload', ['$event'])
  protected unload(e: BeforeUnloadEvent) {
    if (this.step() === 2 || this.step() === 3) e.preventDefault();
  }
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private readonly picked = signal<ImportKind | null>(null);
  protected readonly kind = computed<ImportKind | null>(() => {
    const ks = this.kinds();
    const p = this.picked() ?? (this.start() as ImportKind | null);
    return p && ks.includes(p) ? p : ks.length === 1 ? ks[0] : null;
  });
  protected readonly kindConfigs = computed(() => this.kinds().map((k) => IMPORT_KINDS[k]));
  protected readonly cfg = computed<ImportKindConfig | null>(() => (this.kind() ? IMPORT_KINDS[this.kind()!] : null));

  protected readonly disasters = signal<{ id: string; name: string; started_on: string }[]>([]);
  protected readonly disaster = signal('');
  private readonly disastersRead = signal(false);
  /** N9 (25 Dec 2026): the disaster chosen. One from the address counts only once the list has it. */
  protected readonly chosen = computed(() => (this.disasters().some((d) => d.id === this.disaster()) ? this.disaster() : ''));
  protected readonly unknownDisaster = computed(() => this.disastersRead() && !!this.disaster() && !this.chosen());
  protected readonly disasterError = signal('');
  protected readonly file = signal<File | null>(null);
  protected readonly parsed = signal<ParsedFile | null>(null);
  protected readonly mapping = signal<Record<string, number | null>>({});
  private readonly values = signal<Record<string, Record<string, string>>>({});
  protected readonly checked = signal<CheckItem[]>([]);
  /** Blank lines the server skipped when reading the file and checking it: "N blank lines skipped". */
  private readonly checkBlank = signal(0);
  protected readonly blankLines = computed(() => (this.parsed()?.blank_lines ?? 0) + this.checkBlank());
  private readonly choices = signal<Record<number, RowChoice>>({});
  protected readonly show = signal<'all' | CheckOutcome>('all');
  protected readonly page = signal(0);
  protected readonly imp = signal<Import | null>(null);
  protected readonly sent = signal(0);
  protected readonly total = signal(0);
  /** In how many parts the rows are sent. */
  private readonly parts = signal(0);
  protected readonly oneGo = computed(() => this.parts() === 1 && !this.error());
  private uuid = '';
  private batchesDone = 0;

  private disastersAsked = false;
  private readonly access = inject(AccessService);
  /** "Start a disaster record" from step 1: for people who may start one and open the Disasters page. */
  protected readonly canStart = computed(() => {
    const p = this.access.current();
    return canManageDisasters(p) && canReadDisasters(p);
  });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private shownStep = 1;
  /** The person went to Import past disasters from the evacuee list; the summary offers the way back. */
  protected readonly thenEvacuees = signal(false);

  constructor() {
    // A kind that needs a disaster reads the disasters once, when it is chosen (or given by the address).
    effect(() => {
      if (this.cfg()?.needsDisaster && !this.disastersAsked) untracked(() => void this.loadDisasters());
    });
    effect(() => {
      const e = this.event();
      if (e) untracked(() => this.disaster.set(e));
    });
    // S7 (25 Dec 2026): a new step takes the focus to its heading, so a screen reader reads it and Tab goes on from there.
    effect(() => {
      const s = this.step();
      if (s === this.shownStep) return;
      this.shownStep = s;
      afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('h2[tabindex]')?.focus(), { injector: this.injector });
    });
  }

  /** Step 1 of an evacuee list: import the past disasters first, then come back to the list. */
  protected pastDisastersFirst() {
    this.thenEvacuees.set(true);
    this.pickKind('disasters');
    // A file chosen for the evacuee list is not the disasters file.
    this.file.set(null);
    this.fileKey.update((n) => n + 1);
  }
  /** Bumped to clear the file picker. */
  protected readonly fileKey = signal(0);
  protected backToEvacuees() {
    this.thenEvacuees.set(false);
    this.pickKind('evacuees');
    this.disaster.set('');
    this.restart();
    // The disasters just imported are in the list now.
    void this.loadDisasters();
  }

  protected pickKind(k: ImportKind) {
    this.picked.set(k);
    this.error.set('');
  }
  protected async loadDisasters() {
    this.disastersAsked = true;
    this.disasterError.set('');
    try {
      this.disasters.set((await this.disastersApi.list()).items.map((i) => i.disaster));
      this.disastersRead.set(true);
    } catch (e) {
      this.disastersAsked = false;
      this.disasterError.set(describeError(e));
    }
  }

  protected async downloadTemplate() {
    const k = this.kind();
    if (!k) return;
    this.error.set('');
    try {
      const r = await this.api.template(k);
      const name = fileNameOf(r.headers, templateFileName(k, 'xlsx'));
      saveBlob(r.blob, name);
      this.toasts.success('Downloaded ' + name + '.');
    } catch (e) {
      this.error.set(describeError(e));
    }
  }

  protected pickFile(f: File | null) {
    this.error.set('');
    this.file.set(f);
    if (f && f.size > MAX_FILE_BYTES) {
      this.error.set('This file is larger than 5 MB. Split it into smaller files.');
      this.file.set(null);
    }
    // An empty file never reaches the server (it refuses an empty upload as a malformed request, not as "the file is empty").
    else if (f && f.size === 0) {
      this.error.set('This file is empty. Choose the file with your records.');
      this.file.set(null);
    } else if (f && !/\.(xlsx|csv)$/i.test(f.name)) {
      this.error.set('Choose an Excel (.xlsx) or CSV file. Save an older .xls file as .xlsx first.');
      this.file.set(null);
    }
  }

  protected async read() {
    const k = this.kind(),
      f = this.file();
    if (!k || !f || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const p = await this.api.parse(k, f);
      this.parsed.set(p);
      this.mapping.set({ ...Object.fromEntries(p.fields.map((x) => [x.key, null])), ...p.suggested_mapping.fields });
      this.values.set({ ...(p.suggested_mapping.values ?? {}) });
      this.checked.set([]);
      this.checkBlank.set(0);
      this.choices.set({});
      this.imp.set(null);
      this.uuid = crypto.randomUUID();
      this.batchesDone = 0;
      this.sent.set(0);
      this.step.set(2);
    } catch (e) {
      this.error.set(describeError(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected setColumn(key: string, v: string) {
    this.mapping.update((m) => ({ ...m, [key]: v === '' ? null : Number(v) }));
  }
  protected valueOf(field: string, raw: string) {
    return this.values()[field]?.[raw] ?? '';
  }
  protected setValue(field: string, raw: string, option: string) {
    this.values.update((all) => {
      const one = { ...(all[field] ?? {}) };
      if (option) one[raw] = option;
      else delete one[raw];
      return { ...all, [field]: one };
    });
  }
  protected readonly missing = computed(() =>
    (this.parsed()?.fields ?? [])
      .filter((f) => f.required && (this.mapping()[f.key] === null || this.mapping()[f.key] === undefined))
      .map((f) => f.label),
  );
  /** Per choice field with a column: the file's values that are not one of its options as written. */
  protected readonly unmatched = computed(() => {
    const p = this.parsed(),
      m = this.mapping(),
      out: Record<string, string[]> = {};
    if (!p) return out;
    for (const f of p.fields as ImportField[]) {
      const col = m[f.key];
      if (f.kind !== 'enum' || !f.options?.length || col === null || col === undefined) continue;
      const known = new Set(f.options.map(squash));
      const seen = new Set<string>(),
        vals: string[] = [];
      for (const r of p.rows) {
        const v = (r[col] ?? '').trim();
        // Values the server already understands under another spelling ("Bagyo" → Typhoon) are matched for staff.
        if (!v || known.has(squash(v)) || seen.has(v) || p.suggested_mapping.values?.[f.key]?.[v]) continue;
        seen.add(v);
        vals.push(v);
        if (vals.length >= MAX_VALUES) break;
      }
      out[f.key] = vals;
    }
    return out;
  });
  private currentMapping(): ImportMapping {
    const values = Object.fromEntries(Object.entries(this.values()).filter(([, v]) => Object.keys(v).length));
    return { fields: this.mapping(), values };
  }
  /** Residents: Esperanza's choice for people already in the registry (Kim, 24 Nov 2026). Leave as they are by default. */
  protected readonly onMatch = signal<'skip' | 'fill'>('skip');
  private context(): ImportContext | undefined {
    if (this.cfg()?.needsDisaster) return { event_id: this.chosen() };
    return this.kind() === 'residents' && this.onMatch() === 'fill' ? { on_match: 'fill' } : undefined;
  }
  private rowsIn(): RowIn[] {
    const p = this.parsed()!,
      ch = this.choices();
    return p.rows.map((values, i) => {
      const row_no = p.row_numbers[i];
      return ch[row_no] ? { row_no, values, choice: ch[row_no] } : { row_no, values };
    });
  }
  private batches(): RowIn[][] {
    const g = this.cfg()?.groupBy;
    const col = g ? this.mapping()[g] : null;
    return batchesOf(this.rowsIn(), col === undefined ? null : col);
  }

  protected async runCheck() {
    const k = this.kind();
    if (!k || !this.parsed() || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      // Imports QA (24 Nov 2026): the whole file in one check (the server takes up to 5,000 rows), so a person listed
      // twice far apart is found as the import will find it; checking in parts of 500 counted both as OK.
      const reply = await this.api.check(k, this.currentMapping(), this.rowsIn(), this.context());
      const items = [...reply.items].sort((a, b) => a.row_no - b.row_no);
      this.checkBlank.set(reply.summary?.blank ?? 0);
      this.checked.set(items);
      this.show.set('all');
      this.page.set(0);
      this.step.set(3);
    } catch (e) {
      this.error.set(describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
  protected readonly counts = computed(() => {
    const c: Record<CheckOutcome, number> = { ok: 0, linked: 0, possible: 0, duplicate: 0, error: 0 };
    for (const it of this.checked()) c[it.outcome]++;
    return c;
  });
  /** Rows the import will save: ready, linking, or waiting for a resident choice. Already in the system and need-fixing rows are skipped. */
  protected readonly importable = computed(() => {
    const c = this.counts();
    return c.ok + c.linked + c.possible;
  });
  private readonly shownRows = computed(() =>
    this.show() === 'all' ? this.checked() : this.checked().filter((i) => i.outcome === this.show()),
  );
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.shownRows().length / PAGE)));
  protected readonly pageRows = computed(() => this.shownRows().slice(this.page() * PAGE, (this.page() + 1) * PAGE));
  protected filter(o: 'all' | CheckOutcome) {
    this.show.set(o);
    this.page.set(0);
  }
  protected choiceKey(row: number) {
    const c = this.choices()[row];
    return !c ? '' : c.skip ? 'skip' : c.link_to === 'none' ? 'none' : c.link_to ? 'id:' + c.link_to : '';
  }
  protected choose(row: number, v: string) {
    this.choices.update((all) => {
      const next = { ...all };
      if (!v) delete next[row];
      else next[row] = v === 'skip' ? { skip: true } : v === 'none' ? { link_to: 'none' } : { link_to: v.slice(3) };
      return next;
    });
  }
  /** The rows the check says need fixing, as CSV: the file's own columns, then the row number and the reasons. */
  protected downloadProblems() {
    const p = this.parsed();
    if (!p) return;
    const bad = new Map(
      this.checked()
        .filter((i) => i.outcome === 'error')
        .map((i) => [i.row_no, i.messages.join(' ')]),
    );
    const rows = p.rows.flatMap((r, i) =>
      bad.has(p.row_numbers[i]) ? [[...p.columns.map((_, c) => r[c] ?? ''), p.row_numbers[i], bad.get(p.row_numbers[i])!]] : [],
    );
    const name = exportFileName((this.file()?.name ?? 'import').replace(/\.[^.]+$/, '') + '-needs-fixing', 'csv');
    download(name, toCsv([...p.columns, 'Row in file', 'Problem'], rows));
    this.toasts.success('Downloaded ' + name + '.');
  }

  /** Starts the import (once per file), sends the rows in batches, then finishes it. Safe to run again after a failure. */
  protected async runImport() {
    const k = this.kind(),
      p = this.parsed(),
      f = this.file();
    if (!k || !p || !f) return;
    const batches = this.batches();
    this.total.set(p.rows.length);
    this.parts.set(batches.length);
    this.error.set('');
    this.step.set(4);
    try {
      let imp = this.imp();
      if (!imp) {
        const ctx = this.context();
        imp = await this.api.start({
          client_uuid: this.uuid,
          kind: k,
          filename: f.name,
          columns: p.columns,
          mapping: this.currentMapping(),
          ...(ctx ? { context: ctx } : {}),
          total_rows: p.rows.length,
        });
        this.imp.set(imp);
      }
      for (let i = this.batchesDone; i < batches.length; i++) {
        const r = await this.api.saveRows(imp.id, batches[i]);
        this.imp.set(r.import);
        this.batchesDone = i + 1;
        this.sent.update((n) => n + batches[i].length);
      }
      const done = imp.status === 'open' ? await this.api.finish(imp.id) : imp;
      this.imp.set(done);
      this.step.set(5);
      // Owner, 26 Nov 2026: the rows the server reports it saved (added or linked), and what it did with the rest.
      const n = done.counts.created + done.counts.linked;
      this.toasts.success('Imported ' + num(n) + (n === 1 ? ' row' : ' rows') + ' from ' + done.filename + ' (' + countsText(done) + ').');
      // QA (1 Dec 2026): the summary gets its own address (the page replaces …/imports/new), unless the past disasters
      // lead on to the evacuee list here.
      if (!(this.thenEvacuees() && k === 'disasters')) this.finished.emit(done);
    } catch (e) {
      this.error.set(describeError(e));
    }
  }
  /** After a failed batch: how many rows of the file were not sent yet. */
  protected readonly unsentText = computed(() => {
    const n = this.total() - this.sent();
    return n > 0 ? num(n) + ' of ' + num(this.total()) + (n === 1 ? ' row was' : ' rows were') + ' not sent yet.' : '';
  });
  protected readonly progressText = computed(() => {
    if (this.sent() >= this.total() && !this.error()) return 'All rows sent. Finishing the import…';
    // The same number as on the Import button; "0 of 120" stood still until the end.
    if (this.oneGo()) return 'Saving ' + num(this.importable()) + (this.importable() === 1 ? ' row…' : ' rows…');
    return 'Saving rows: ' + num(this.sent()) + ' of ' + num(this.total()) + '.';
  });

  /** "Import a corrected file": back to step 1 with the same kind (and disaster). */
  restart() {
    this.file.set(null);
    this.parsed.set(null);
    this.checked.set([]);
    this.checkBlank.set(0);
    this.choices.set({});
    this.imp.set(null);
    this.error.set('');
    this.sent.set(0);
    this.total.set(0);
    this.batchesDone = 0;
    this.uuid = '';
    this.step.set(1);
  }
}
