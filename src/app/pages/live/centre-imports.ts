import { plainKey } from '../../core/plain-words';
import { Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { CentreProfilesApi, CentreContext, ManagedCentre } from '../../core/centre-profiles-api';
import {
  CentreImportsApi,
  ImportPreview,
  ImportPreviewRow,
  ImportCommand,
  ImportResult,
  ImportDecision,
} from '../../core/centre-imports-api';
import { parseCentreCsv, IntakeFields, INTAKE_COLUMNS } from '../../core/centre-intake';
import { download } from '../../core/csv';
import { manilaDateTime } from '../../core/dates';
interface ReviewRow {
  preview: ImportPreviewRow;
  fields: IntakeFields;
  decision: ImportDecision;
  confirmed: boolean;
  selected: boolean;
  command: ImportCommand | null;
  unresolved: boolean;
  result: ImportResult | null;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
@Component({
  selector: 'app-live-centre-imports',
  imports: [FormsModule, RouterLink],
  templateUrl: './centre-imports.html',
  styleUrls: ['../vulnerability.css', '../centres.css'],
  styles: [
    'pre{white-space:pre-wrap;overflow-wrap:anywhere}.stack{min-width:0} input,textarea,select{max-width:100%}.import-id{overflow-wrap:anywhere}',
  ],
})
export class LiveCentreImports {
  readonly w = plainKey;
  readonly when = manilaDateTime;
  readonly access = inject(AccessService);
  private api = inject(CentreImportsApi);
  private centres = inject(CentreProfilesApi);
  private destroy = inject(DestroyRef);
  readonly context = signal<CentreContext | null>(null);
  readonly rows = signal<ReviewRow[]>([]);
  readonly preview = signal<ImportPreview | null>(null);
  readonly csv = signal('');
  readonly fileName = signal('');
  readonly job = signal('');
  readonly recoveryJob = signal('');
  readonly results = signal<ImportResult[]>([]);
  readonly resultExpiry = signal('');
  readonly current = signal<ManagedCentre | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly confirmed = signal(false);
  readonly reconciled = signal(false);
  private generation = 0;
  private fileGeneration = 0;
  private controller = new AbortController();
  private elapsedStart = 0;
  private previewLifetime = 0;
  private nextCursor: string | null = null;
  private seenCursors = new Set<string>();
  constructor() {
    effect(() => {
      this.access.current();
      this.access.signedIn();
      this.access.viewingAs();
      untracked(() => {
        this.reset();
        void this.loadContext();
      });
    });
    this.destroy.onDestroy(() => {
      this.generation++;
      this.controller.abort();
      this.clearPrivate();
    });
  }
  private actor() {
    return this.access.signedIn()?.id ?? '';
  }
  private hintKey() {
    return 'milagros-centre-import-job:' + this.actor();
  }
  private clearPrivate() {
    this.fileGeneration++;
    this.context.set(null);
    this.csv.set('');
    this.fileName.set('');
    this.rows.set([]);
    this.preview.set(null);
    this.results.set([]);
    this.resultExpiry.set('');
    this.current.set(null);
    this.job.set('');
    this.recoveryJob.set('');
    this.confirmed.set(false);
    this.reconciled.set(false);
    this.nextCursor = null;
    this.seenCursors.clear();
  }
  private reset() {
    this.generation++;
    this.controller.abort();
    this.controller = new AbortController();
    this.clearPrivate();
    this.busy.set(false);
    this.error.set('');
    this.notice.set('');
    try {
      const hint = this.actor() ? sessionStorage.getItem(this.hintKey()) : null;
      if (hint && uuid.test(hint)) this.recoveryJob.set(hint);
    } catch {
      /* Recovery can use the copied job reference. */
    }
  }
  private async run(task: (g: number) => Promise<void>) {
    if (this.busy()) return;
    const g = this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      await task(g);
    } catch (e) {
      if (g === this.generation) {
        this.error.set(e instanceof ApiError ? describeError(e) : e instanceof Error ? e.message : 'The operation could not be completed.');
        if (e instanceof ApiError && [401, 403].includes(e.status)) {
          this.generation++;
          this.controller.abort();
          this.controller = new AbortController();
          this.clearPrivate();
          this.busy.set(false);
          this.notice.set(
            'Access changed. Private upload and review data cleared; authenticate and read the job result before further work.',
          );
        }
      }
    } finally {
      if (g === this.generation) this.busy.set(false);
    }
  }
  private async loadContext() {
    await this.run(async (g) => {
      const c = await this.centres.context(this.controller.signal);
      if (g === this.generation) this.context.set(c);
    });
  }
  canImport() {
    return (
      !this.access.viewingAs() &&
      ['View', 'Import centre profiles', 'Edit centre profiles', 'View centre private'].every((a) => this.context()?.actions.includes(a))
    );
  }
  hasStarted() {
    return this.rows().some((r) => !!r.command);
  }
  unresolved() {
    return this.rows().some((r) => r.unresolved);
  }
  previewValid() {
    return !!this.preview() && performance.now() - this.elapsedStart < this.previewLifetime;
  }
  template() {
    download('centre-intake-template.csv', INTAKE_COLUMNS.join(',') + '\n');
  }
  async pick(event: Event) {
    const input = event.target as HTMLInputElement,
      file = input.files?.[0];
    input.value = '';
    if (!file || this.busy() || this.hasStarted() || !this.canImport()) return;
    const g = this.generation,
      f = ++this.fileGeneration;
    this.csv.set('');
    this.fileName.set('');
    this.rows.set([]);
    this.preview.set(null);
    this.confirmed.set(false);
    this.current.set(null);
    this.notice.set('Previous uncommitted preview discarded. Validate and preview the selected file before reviewing rows again.');
    this.error.set('');
    try {
      if (file.size > 1048576) throw Error('Upload at most 1 MiB of UTF-8 CSV.');
      const text = await file.text();
      if (g !== this.generation || f !== this.fileGeneration) return;
      if (new TextEncoder().encode(text).length > 1048576) throw Error('Upload at most 1 MiB of UTF-8 CSV.');
      const parsed = parseCentreCsv(text);
      if (!parsed.length) throw Error('Include at least one data record.');
      this.csv.set(text);
      this.fileName.set(file.name);
    } catch (e) {
      if (g === this.generation && f === this.fileGeneration) this.error.set(e instanceof Error ? e.message : 'Could not read CSV.');
    }
  }
  requestPreview() {
    if (!this.canImport() || !this.csv() || this.hasStarted()) return;
    const csv = this.csv(),
      parsed = parseCentreCsv(csv),
      job = crypto.randomUUID();
    void this.run(async (g) => {
      const start = performance.now(),
        p = await this.api.preview(job, csv);
      if (g !== this.generation) return;
      if (
        p.job_id !== job ||
        p.writes !== 'none' ||
        p.rows.length !== parsed.length ||
        p.rows.some((r, i) => r.key !== String(i + 1) || r.line !== parsed[i].line)
      )
        throw Error('Preview did not match the submitted rows. Nothing was committed.');
      this.elapsedStart = start;
      this.previewLifetime = Math.min(900000, Math.max(0, Date.parse(p.expires_at) - Date.now()));
      this.preview.set(p);
      this.job.set(job);
      this.results.set([]);
      this.current.set(null);
      this.confirmed.set(false);
      this.reconciled.set(false);
      this.rows.set(
        p.rows.map((r, i) => ({
          preview: r,
          fields: parsed[i].fields,
          decision: r.suggested_decision,
          confirmed: false,
          selected: false,
          command: null,
          unresolved: false,
          result: null,
        })),
      );
      this.notice.set('Preview only. No records or import results were written. Review each selected row before committing.');
    });
  }
  choose(key: string, decision: ImportDecision) {
    this.change(key, (r) => (decision === 'Skip' || decision === r.preview.suggested_decision ? { ...r, decision, confirmed: false } : r));
  }
  select(key: string, value: boolean) {
    this.change(key, (r) => ({ ...r, selected: value }));
  }
  approveUpdate(key: string, value: boolean) {
    this.change(key, (r) => ({ ...r, confirmed: value }));
  }
  private change(key: string, fn: (r: ReviewRow) => ReviewRow) {
    if (this.busy()) return;
    this.rows.update((rows) => rows.map((r) => (r.preview.key === key && !r.command ? fn(r) : r)));
    this.confirmed.set(false);
  }
  private remember() {
    try {
      sessionStorage.setItem(this.hintKey(), this.job());
    } catch {
      /* No private payload is persisted. */
    }
    this.recoveryJob.set(this.job());
  }
  commitProblem() {
    const chosen = this.rows().filter((r) => r.selected && !r.command && r.preview.row_token && !r.preview.errors.length);
    return this.unresolved()
      ? 'Reconcile the unresolved operation before sending further rows.'
      : !this.previewValid()
        ? 'Preview expired or unavailable. Reconcile previous work before preparing a new job.'
        : !chosen.length
          ? 'Select at least one valid uncommitted row.'
          : chosen.some((r) => r.decision === 'Update' && !r.confirmed)
            ? 'Confirm the stable ID and expected version for every selected update.'
            : '';
  }
  async commitSelected() {
    if (!this.canImport() || !this.confirmed()) return;
    const problem = this.commitProblem();
    if (problem) {
      this.notice.set(problem);
      return;
    }
    const chosen = this.rows().filter((r) => r.selected && !r.command && r.preview.row_token && !r.preview.errors.length);
    await this.run(async (g) => {
      this.remember();
      for (const row of chosen) {
        if (g !== this.generation) return;
        if (!this.previewValid()) {
          this.notice.set('Preview expired. Remaining rows were not sent. Reconcile results before preparing a new job.');
          break;
        }
        const command: ImportCommand = {
          client_uuid: crypto.randomUUID(),
          row_token: row.preview.row_token!,
          decision: row.decision,
          confirmed_update: row.confirmed,
        };
        this.updateRow(row.preview.key, { command, unresolved: true });
        try {
          const result = await this.api.commit(this.job(), row.preview.key, command);
          if (g !== this.generation) return;
          this.acceptResult(row.preview.key, result, command);
        } catch (e) {
          if (g === this.generation) {
            this.reconciled.set(false);
            this.notice.set('A row is unresolved. Further rows stopped. Read job results before explicitly retrying the exact operation.');
          }
          throw e;
        }
      }
      if (g === this.generation) {
        this.confirmed.set(false);
        this.notice.set(
          this.unresolved()
            ? 'A row remains unresolved. Reconcile before any further work.'
            : 'Selected rows processed. Saved, Failed and Skipped are separate durable outcomes; inspect results and read current saved profiles.',
        );
      }
    });
  }
  private updateRow(key: string, patch: Partial<ReviewRow>) {
    this.rows.update((rows) => rows.map((r) => (r.preview.key === key ? { ...r, ...patch } : r)));
  }
  private acceptResult(key: string, result: ImportResult, command?: ImportCommand) {
    if (
      result.job_id !== this.job() ||
      result.row_key !== key ||
      (command && (result.client_uuid !== command.client_uuid || result.decision !== command.decision))
    )
      throw Error('Result did not match the submitted operation. Reconcile the job before continuing.');
    this.results.update((items) => [...items.filter((i) => i.row_key !== key), result]);
    this.updateRow(key, { result, unresolved: false, selected: false });
  }
  readResults(more = false) {
    const id = this.job() || this.recoveryJob().trim();
    if (!this.canImport() || !uuid.test(id)) return;
    void this.run(async (g) => {
      const cursor = more ? (this.nextCursor ?? undefined) : undefined;
      let p;
      try {
        p = await this.api.results(id, cursor, this.controller.signal);
      } catch (e) {
        if (g === this.generation && e instanceof ApiError && e.status === 404 && this.unresolved()) {
          this.reconciled.set(true);
          this.notice.set(
            'No job result was returned. This does not prove failure; only an explicit retry of the retained exact operation is available.',
          );
        }
        throw e;
      }
      if (g !== this.generation) return;
      if (p.job_id !== id) throw Error('Unexpected job response.');
      if (!more) {
        this.seenCursors.clear();
        this.results.set([]);
      }
      if (p.next_cursor && (p.next_cursor === cursor || this.seenCursors.has(p.next_cursor)))
        throw Error('Result paging repeated a cursor. Stop and reconcile with support.');
      if (cursor) this.seenCursors.add(cursor);
      this.job.set(id);
      this.resultExpiry.set(p.result_expires_at);
      this.nextCursor = p.next_cursor;
      for (const result of p.items) {
        const row = this.rows().find((r) => r.preview.key === result.row_key);
        this.acceptResult(result.row_key, result, row?.command ?? undefined);
      }
      this.reconciled.set(!p.next_cursor);
      this.notice.set(
        p.next_cursor
          ? 'More recorded results are available. Load all pages before retrying an unresolved row.'
          : 'Recorded results loaded. A receipt describes the original command; use Read current profile for current state. Uncommitted preview data is not recovered after reload.',
      );
    });
  }
  hasMore() {
    return !!this.nextCursor;
  }
  retry(key: string) {
    const row = this.rows().find((r) => r.preview.key === key);
    if (!this.canImport() || !row?.command || !row.unresolved || !this.reconciled()) return;
    const command = row.command;
    void this.run(async (g) => {
      this.reconciled.set(false);
      const result = await this.api.commit(this.job(), key, command);
      if (g === this.generation) this.acceptResult(key, result, command);
    });
  }
  readCurrent(id: string) {
    if (!this.canImport()) return;
    this.current.set(null);
    void this.run(async (g) => {
      const c = await this.centres.get(id, this.controller.signal);
      if (g === this.generation) this.current.set(c);
    });
  }
  discard() {
    if (this.busy() || this.unresolved()) return;
    this.fileGeneration++;
    this.csv.set('');
    this.fileName.set('');
    this.rows.set([]);
    this.preview.set(null);
    this.confirmed.set(false);
    this.current.set(null);
    this.job.set('');
    this.results.set([]);
    this.notice.set(
      'Local file and preview discarded. This does not revoke issued tickets or undo committed rows. A correction requires a new job containing only reconciled unsaved rows.',
    );
  }
}
