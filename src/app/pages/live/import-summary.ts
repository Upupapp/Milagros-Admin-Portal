import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { dateTime } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { DisastersApi, canReadDisasters } from '../../core/disasters-api';
import { Import, ImportKind, ImportsApi, RowOutcome, StoredRow } from '../../core/imports-api';
import { RemoteList } from '../../core/remote-list';
import { fileNameOf, saveBlob } from './export-buttons';
import { IMPORT_KINDS, ROW_ORDER, importedIncidentRange } from './import-kinds';
import { ConfirmDialog, CursorPager, LIST_STYLES, ListState } from './live-bits';
import { Toasts } from '../../core/toast';
import { num } from '../../core/money';
import { toneOf, IMPORT_ROW } from '../../core/status';
import { exportFileName } from '../../core/file-names';

/** Who opens a disaster's Evacuee lists tab and reads the lists there (municipal staff; the server's canReadEvacueeRecords). */
const opensEvacueeLists = (p: ReturnType<AccessService['current']>) =>
  p.superAdmin ||
  (p.scope === 'lgu' && ['evacuee-monitoring', 'damage-and-needs', 'reports-and-executive'].some((s) => canOpenSub(p, 'sakuna', s)));

/**
 * A row's Record cell. Test matrix F6.10 (24 Dec 2026): an added evacuee row has no record number of its own (it is a
 * line on the disaster's list), and "Not recorded" beside "Added" read as if it had failed. "Not recorded" stays for rows
 * that were not saved.
 */
export function importRecordWord(r: Pick<StoredRow, 'record_ref' | 'outcome'>, kind: string): string {
  if (r.record_ref) return r.record_ref;
  if (r.outcome !== 'created' && r.outcome !== 'linked') return 'Not recorded';
  return kind === 'evacuees' ? 'On the evacuee list' : 'Saved, no number';
}

/** An import's state in a sentence (import states are not status labels). */
export function importState(i: Import): string {
  if (i.status === 'undone') return 'Undone on ' + dateTime(i.undone_at) + (i.undone_by ? ' by ' + i.undone_by : '') + '.';
  if (i.status === 'finished') return 'Finished on ' + dateTime(i.finished_at) + (i.finished_by ? ' by ' + i.finished_by : '') + '.';
  return 'Started on ' + dateTime(i.created_at) + ' by ' + i.created_by + ' and not finished yet.';
}
/** UI review FE-15: an import's state as a pill word and tone, with when and by whom ("1 Dec 2026, 5:34 PM by Super Admin"). */
export function importPill(i: Import): { word: string; tone: string; when: string } {
  if (i.status === 'undone')
    return { word: 'Undone', tone: toneOf('Undone'), when: dateTime(i.undone_at) + (i.undone_by ? ' by ' + i.undone_by : '') };
  if (i.status === 'finished')
    return { word: 'Finished', tone: toneOf('Finished'), when: dateTime(i.finished_at) + (i.finished_by ? ' by ' + i.finished_by : '') };
  return { word: 'Not finished', tone: toneOf('Not finished'), when: 'Started ' + dateTime(i.created_at) + ' by ' + i.created_by };
}
/** Rows the import saved an outcome for (every outcome counts: a row that failed was still sent). */
export const sentRows = (i: Import) => Object.values(i.counts).reduce((a, b) => a + b, 0);
/** An open import that stopped before the whole file was sent: how many rows were never sent (0 when unknown or none). */
export const unsentRows = (i: Import) => (i.status === 'open' && i.total_rows ? Math.max(0, i.total_rows - sentRows(i)) : 0);
/** The figure shown for an outcome: after undo, Added and Linked count what is still in the system. */
export function shownCount(i: Import, o: RowOutcome): number {
  const removed = i.status === 'undone' ? i.undo_removed : null;
  if (removed && (o === 'created' || o === 'linked')) return Math.max(0, i.counts[o] - removed[o]);
  return i.counts[o];
}
/** The counts in a line: "12 added · 3 linked · 1 needs fixing". */
export function countsText(i: Import): string {
  const c = i.counts;
  const parts = [
    [c.created, 'added'],
    [c.linked, 'linked'],
    [c.duplicate, 'already in the system'],
    [c.failed, c.failed === 1 ? 'needs fixing' : 'need fixing'],
    [c.skipped, 'left out'],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, w]) => num(n as number) + ' ' + w);
  return parts.join(' · ') || 'No rows saved';
}

/**
 * Historical imports: one import's summary. What each row got (added, linked, already in the system, needs fixing,
 * left out), the failed rows to download and correct, and Undo with a reason.
 */
@Component({
  selector: 'app-import-summary',
  imports: [RouterLink, ListState, CursorPager, ConfirmDialog],
  template: `
    @if (!imp()) {
      @if (error()) { <div class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></div> }
      @else { <p class="muted" role="status">Loading the import…</p> }
    } @else {
      @let i = imp()!;
      <section class="card stack" aria-labelledby="is-h">
        <div class="wrap" style="justify-content: space-between; align-items: baseline; gap: var(--s-2)">
          <h2 id="is-h">{{ i.kind_label }} · {{ i.ref }}</h2>
          <span class="muted">{{ i.filename }}</span>
        </div>
        <p>{{ state() }}</p>
        @if (i.finish_note) { <p class="did-note">{{ i.finish_note }}</p> }
        @if (i.status === 'undone' && i.undone_reason) { <p class="muted">Reason: {{ i.undone_reason }}</p> }
        @if (i.undo_kept.length) {
          <div class="note warn"><b>These rows were kept:</b>
            <ul>@for (k of i.undo_kept; track k.row_no) { <li>Row {{ k.row_no }}: {{ k.reason }}</li> }</ul></div>
        }
        @if (removed(); as r) {
          <p class="did-note" role="status">Undo removed {{ num(r) }} {{ r === 1 ? 'record' : 'records' }} this import had added@if (i.undo_kept.length) {; {{ i.undo_kept.length }} kept}. The figures below count what is still in the system.</p>
        }
        @if (unsent(); as n) {
          <div class="note warn" role="status">This import stopped before the whole file was sent: {{ num(sent()) }} of {{ num(i.total_rows!) }} rows were saved, and {{ num(n) }} {{ n === 1 ? 'row was' : 'rows were' }} never sent. To add them, finish this import, then import the same file again: rows already saved are found and skipped, so nothing is added twice.</div>
        } @else if (i.status === 'open') {
          <p class="muted">This import is not finished. Finish it, or import the file again: rows already saved are skipped.</p>
        }
        <dl class="figs" aria-label="Rows">
          @for (o of order; track o) { <div><dt>{{ outcomes[o].label }}</dt><dd>{{ num(shown(i, o)) }}</dd></div> }
          @if (removed()) { <div><dt>Removed by undo</dt><dd>{{ num(removed()) }}</dd></div> }
          @if (blankLines()) { <div><dt>Blank lines skipped</dt><dd>{{ num(blankLines()) }}</dd></div> }
        </dl>
        @if (done()) { <p class="did-note" role="status">{{ done() }}</p> }
        @if (problem()) { <p class="note bad" role="alert">{{ problem() }}</p> }
        <div class="foot">
          @if (records(); as r) { <a class="btn small primary" id="is-open" [routerLink]="r.link" [queryParams]="r.query ?? null">{{ r.label }}</a> }
          @if (i.counts.failed) { <button type="button" class="btn small" [disabled]="busy()" (click)="downloadFailed()">Download failed rows</button> }
          @if (i.status === 'open') { <button type="button" class="btn small" [disabled]="busy()" (click)="finish()">Finish this import</button> }
          @if (i.status !== 'undone') { <button type="button" class="btn small danger" [disabled]="busy()" (click)="undoOpen.set(true)">Undo this import</button> }
          <button type="button" class="btn small" [class.primary]="!records() || i.counts.failed > 0 || unsent() > 0" (click)="again.emit(i.kind)">{{ unsent() ? 'Import the file again' : 'Import a corrected file' }}</button>
        </div>
        @if (i.counts.failed) { <p class="muted">Correct the failed rows in the downloaded file and import it again. Rows already saved are found and skipped, so nothing is added twice.</p> }
      </section>

      <section class="card stack" aria-labelledby="is-rows" [attr.aria-busy]="rows.loading()">
        <h2 id="is-rows">Rows</h2>
        <div class="toolbar">
          <div class="segbar" role="group" aria-label="Show rows">
            <button type="button" class="filter" [class.on]="!outcome()" [attr.aria-pressed]="!outcome()" (click)="outcome.set(null)">All</button>
            @for (o of order; track o) { <button type="button" class="filter" [class.on]="outcome() === o" [attr.aria-pressed]="outcome() === o" (click)="outcome.set(o)">{{ outcomes[o].label }}</button> }
          </div>
          <app-cursor-pager [page]="rows.pageNo()" [hasNext]="rows.hasNext()" [total]="rows.total()" [size]="rows.size" [busy]="rows.loading()" label="Pages of rows" (prev)="rows.prev()" (next)="rows.next()" />
        </div>
        <app-list-state [loading]="rows.loading()" [error]="rows.error()" [count]="rows.items().length" what="rows" empty="No rows here." (retry)="rows.retry()" />
        @if (rows.items().length) {
          <div class="scroll-x"><table style="min-width: 600px"><caption class="sr-only">Rows</caption>
            <thead><tr><th>Row</th><th>Result</th><th>Record</th><th>Details</th></tr></thead>
            <tbody>
              @for (r of rows.items(); track r.row_no) {
                <tr>
                  <td>{{ r.row_no }}</td>
                  <td><span [class]="'pill tone-' + outcomes[r.outcome].tone">{{ outcomes[r.outcome].label }}</span>@if (r.undone) { <span class="muted"> · removed by undo</span> }</td>
                  <td>{{ recordWord(r, i.kind) }}</td>
                  <td>{{ r.message }}</td>
                </tr>
              }
            </tbody>
          </table></div>
        }
      </section>

      @if (undoOpen()) {
        <app-confirm-dialog title="Undo this import?" confirmLabel="Undo this import" [danger]="true" [busy]="busy()" [disabled]="reason().trim().length < 5" (confirm)="undo()" (cancel)="undoOpen.set(false)">
          <p>This removes the records this import added, unless someone changed them since: those are kept and listed. Rows that were already in the system are not touched.</p>
          <label class="field">Reason (at least 5 characters)<span class="req-mark" aria-hidden="true">*</span><textarea id="is-reason" aria-required="true" rows="3" maxlength="500" [value]="reason()" (input)="reason.set($any($event.target).value)"></textarea></label>
        </app-confirm-dialog>
      }
    }
  `,
  styles:
    LIST_STYLES +
    `
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.bad { background: var(--rose-50); color: var(--rose); } .note.warn { background: var(--gold-50); color: var(--gold-800); }
    .note ul { margin: var(--s-1) 0 0; padding-left: var(--s-5); }
    .figs { display: flex; flex-wrap: wrap; gap: var(--s-2); margin: 0; }
    .figs div { flex: 1 1 120px; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); display: flex; flex-direction: column-reverse; }
    .figs dd { margin: 0; font-size: var(--fs-xl); font-weight: 600; font-variant-numeric: tabular-nums; } .figs dt { font-size: var(--fs-xs); color: var(--muted); }
    .foot { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field textarea { width: 100%; box-sizing: border-box; padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); font: inherit; resize: vertical; }
  `,
})
export class ImportSummary {
  private readonly api = inject(ImportsApi);
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private readonly disasters = inject(DisastersApi);
  protected readonly num = num;
  readonly id = input.required<string>();
  /** Blank lines the wizard saw skipped in this file (known only in the wizard that ran it). */
  readonly blankLines = input(0);
  /** "Import a corrected file", with the kind. */
  readonly again = output<string>();

  protected readonly order = ROW_ORDER;
  protected readonly outcomes = IMPORT_ROW;
  protected readonly recordWord = importRecordWord;
  protected readonly imp = signal<Import | null>(null);
  protected readonly error = signal('');
  protected readonly problem = signal('');
  protected readonly done = signal('');
  protected readonly busy = signal(false);
  protected readonly undoOpen = signal(false);
  protected readonly reason = signal('');
  protected readonly outcome = signal<RowOutcome | null>(null);
  protected readonly state = computed(() => (this.imp() ? importState(this.imp()!) : ''));
  protected readonly shown = shownCount;
  /** Records undo removed (0 before undo, or for an import undone before the server reported it). */
  protected readonly removed = computed(() => {
    const r = this.imp()?.status === 'undone' ? this.imp()?.undo_removed : null;
    return r ? r.created + r.linked : 0;
  });
  protected readonly sent = computed(() => (this.imp() ? sentRows(this.imp()!) : 0));
  protected readonly unsent = computed(() => (this.imp() ? unsentRows(this.imp()!) : 0));
  /** The disaster an evacuee list was imported for, by name (people who can read disasters). */
  protected readonly disasterName = signal<string | null>(null);
  /** Where the imported rows now show, for people who can open it: an evacuee list on its disaster's Evacuee lists tab. */
  protected readonly records = computed<{ label: string; link: string | string[]; query?: Record<string, string> } | null>(() => {
    const i = this.imp(),
      me = this.access.current();
    if (!i || i.status === 'undone') return null;
    if (i.kind === 'evacuees') {
      const id = i.context?.event_id;
      if (!id || !opensEvacueeLists(me)) return null;
      return {
        label: 'Open ' + (this.disasterName() ?? 'the disaster') + ' › Evacuee lists',
        link: ['/sakuna/disasters', id, 'evacuee-lists'],
      };
    }
    const r = IMPORT_KINDS[i.kind as ImportKind]?.records;
    if (!r || !r.opens(me)) return null;
    // Imported reports are older than the register's default 90 days: open it on the imported ones over 10 years.
    return i.kind === 'incidents'
      ? { ...r, query: { ...r.query, source: 'imported', ...importedIncidentRange(this.serverClock.near()) } }
      : r;
  });

  protected readonly rows = new RemoteList<StoredRow>(async (cursor) => {
    const r = await this.api.rows(this.id(), { outcome: this.outcome() ?? undefined, cursor, limit: 50 });
    return { items: r.items, total: r.total, next_cursor: r.next_cursor };
  }, 50);

  constructor() {
    effect(() => {
      this.id();
      untracked(() => void this.load());
    });
    effect(() => {
      this.outcome();
      if (untracked(() => this.imp())) untracked(() => void this.rows.reload());
    });
  }

  async load() {
    this.error.set('');
    try {
      const i = await this.api.get(this.id());
      this.imp.set(i);
      void this.rows.reload();
      void this.loadDisasterName(i);
    } catch (e) {
      this.error.set(describeError(e));
    }
  }
  private async loadDisasterName(i: Import) {
    const id = i.kind === 'evacuees' ? i.context?.event_id : null;
    if (!id || !canReadDisasters(this.access.current())) return;
    try {
      const d = await this.disasters.get(id);
      if (this.imp()?.id === i.id) this.disasterName.set(d.disaster.name);
    } catch {
      /* the button reads "Open the disaster › Evacuee lists" */
    }
  }

  protected async downloadFailed() {
    const i = this.imp();
    if (!i) return;
    this.problem.set('');
    this.done.set('');
    try {
      const r = await this.api.rowsCsv(i.id, 'failed');
      const name = fileNameOf(r.headers, exportFileName('import-' + i.ref + '-failed', 'csv'));
      saveBlob(r.blob, name);
      this.done.set('Downloaded ' + name + '.');
      this.toasts.success('Downloaded ' + name + '.');
    } catch (e) {
      this.problem.set(describeError(e));
    }
  }

  protected async finish() {
    const i = this.imp();
    if (!i || this.busy()) return;
    this.busy.set(true);
    this.problem.set('');
    try {
      const done = await this.api.finish(i.id);
      this.imp.set(done);
      this.toasts.success('Import ' + done.ref + ' finished (' + countsText(done) + ').');
    } catch (e) {
      this.problem.set(describeError(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected async undo() {
    const i = this.imp();
    if (!i || this.busy() || this.reason().trim().length < 5) return;
    this.busy.set(true);
    this.problem.set('');
    try {
      const undone = await this.api.undo(i.id, this.reason().trim(), i.version);
      this.imp.set(undone);
      this.undoOpen.set(false);
      this.toasts.success('Import ' + undone.ref + ' undone.');
      this.reason.set('');
      void this.rows.reload();
    } catch (e) {
      this.undoOpen.set(false);
      this.problem.set(e instanceof ApiError && e.code === 'ALREADY_UNDONE' ? 'This import was already undone.' : describeError(e));
      if (e instanceof ApiError && (e.code === 'VERSION_CONFLICT' || e.code === 'ALREADY_UNDONE')) void this.load();
    } finally {
      this.busy.set(false);
    }
  }
}
