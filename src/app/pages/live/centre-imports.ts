import { plainKey } from '../../core/plain-words';
import { DidNote } from '../../core/did-note';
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
  BatchItem,
} from '../../core/centre-imports-api';
import { parseCentreCsv, IntakeFields, centreTemplateCsv, columnList } from '../../core/centre-intake';
import { download } from '../../core/csv';
import { dateTime } from '../../core/dates';
import { Pager } from '../pager';
import { Toasts } from '../../core/toast';
import { templateFileName } from '../../core/file-names';
import { Icon } from '../../core/ui';
import { ServerClock } from '../../core/server-clock';
import { InfoTip } from '../info-tip';
interface ReviewRow {
  preview: ImportPreviewRow;
  fields: IntakeFields;
  decision: ImportDecision;
  confirmed: boolean;
  selected: boolean;
  command: ImportCommand | null;
  /** In a batch on its way to the server. */
  sending: boolean;
  /** Sent, and no answer came back (the connection dropped, the server failed): it may or may not be saved. */
  unresolved: boolean;
  /** Why the server refused the row without saving it (in plain words). */
  refused: string;
  result: ImportResult | null;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * Imports QA (24 Nov 2026): rows go in batches (POST /staff/centre-imports/{id}/rows), 20 a request, so a 200-row file
 * is 10 writes under the server's per-person limit (it stopped one-request-per-row uploads after about 150 rows).
 */
export const SEND_BATCH = 20;
/** How often a batch the server asked to wait for ("too many requests") is sent again before the page stops. */
const MAX_WAITS = 5;
const ROWS_PER_PAGE = 20;
/** A saved row's outcome code, in plain words (the outcome itself reads Saved, Failed or Skipped). */
const OUTCOME_WORDS: Record<string, string> = {
  VERSION_CONFLICT: 'Not saved: someone changed this center after the preview. Open it, check it, and upload its current version.',
  CENTRE_DUPLICATE: 'Not saved: a center with this name is already in the center list.',
  CENTRE_IMPORT_DECISION: 'Not saved: the choice no longer matches the center you checked. Preview the file again.',
  CENTRE_IMPORT_CONFIRM_UPDATE: 'Not saved: the update was not confirmed.',
};
/** Why the server refused a row of a batch (nothing was saved for it), by its code. */
const REFUSED_WORDS: Record<string, string> = {
  CENTRE_IMPORT_PREVIEW_EXPIRED: 'Not sent: the preview expired. Preview the file again to send this row.',
  CENTRE_IMPORT_ROW_FINAL: 'This row already has a result. Load the saved results below.',
  CENTRE_IMPORT_TOKEN: 'Not sent: this row can’t be imported any more. Preview the file again.',
  CENTRE_IMPORT_BINDING: 'Not sent: this row belongs to another upload. Preview the file again.',
  IDEMPOTENCY_CONFLICT: 'Not sent: this row was already used for another choice. Preview the file again.',
};
export const outcomeWords = (r: ImportResult) => (r.error_code ? (OUTCOME_WORDS[r.error_code] ?? 'Not saved.') : '');
/** The template's columns a row can't leave blank (the template's own note says so). */
const REQUIRED_COLUMNS = ['name', 'barangay', 'address', 'manager'] as const;
/**
 * Live test D9.3 (24 Dec 2026): what to fix in a row, said in the row itself and by the template's column names: the
 * required columns left blank, then the server's reasons. The server's "Check these columns in this row: address." is
 * left out when it only repeats the blank columns.
 */
export function fixWords(fields: IntakeFields, errors: readonly string[]): string {
  const blank: string[] = REQUIRED_COLUMNS.filter((k) => !fields[k].trim());
  const server = errors.filter((e) => {
    const m = /^Check these columns in this row: (.+?)\.?$/.exec(e.trim());
    return !m || m[1].split(';').some((c) => !blank.includes(c.trim().split(' ')[0]));
  });
  const said = blank.length ? ['Fill in the ' + columnList(blank) + (blank.length === 1 ? ' column.' : ' columns.')] : [];
  return [...said, ...server].join(' ');
}
const refusedWords = (e: NonNullable<BatchItem['error']>) => REFUSED_WORDS[e.code] ?? describeError(new ApiError(409, e.code, e.message));
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
@Component({
  selector: 'app-live-centre-imports',
  imports: [DidNote, FormsModule, RouterLink, Pager, Icon, InfoTip],
  templateUrl: './centre-imports.html',
  styleUrls: ['./practice.css', './centre-imports.css'],
})
export class LiveCentreImports {
  readonly w = plainKey;
  readonly when = dateTime;
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private readonly toasts = inject(Toasts);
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
  /** Rows sent so far in the current send: "Saving 120 of 200…". */
  readonly progress = signal<{ done: number; total: number } | null>(null);
  /** Seconds the server asked to wait before the next batch (too many requests); 0 when not waiting. */
  readonly waiting = signal(0);
  /** The review table's page. */
  readonly page = signal(0);
  readonly perPage = ROWS_PER_PAGE;
  readonly outcome = outcomeWords;
  readonly fix = fixWords;
  /** The three steps (owner's pick A, 8 Dec 2026). Step 2 opens once the file is checked; Saved results always opens. */
  readonly steps = ['Choose the file', 'Choose the centers to save', 'Saved results'];
  readonly step = signal<1 | 2 | 3>(1);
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
    this.progress.set(null);
    this.waiting.set(0);
    this.page.set(0);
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
            'Your access changed, so the file and its rows were cleared from this page. Sign in again, then load the saved results to see what was saved.',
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
  /** Rows that were sent but got no answer, to send again with the same details. */
  unanswered() {
    return this.rows().filter((r) => r.unresolved && !r.sending);
  }
  /** Rows that can still be ticked: they passed the preview and were not sent. */
  selectable() {
    return this.rows().filter((r) => !r.command && !!r.preview.row_token && !r.preview.errors.length);
  }
  selectedCount() {
    return this.rows().filter((r) => r.selected && !r.command).length;
  }
  needsFixing() {
    return this.rows().filter((r) => r.preview.errors.length).length;
  }
  pageRows() {
    return this.rows().slice(this.page() * ROWS_PER_PAGE, (this.page() + 1) * ROWS_PER_PAGE);
  }
  /** "Saving 120 of 200…" while rows are on their way, then what happened to them. */
  progressLine() {
    const pr = this.progress();
    if (!pr) return '';
    if (!this.busy()) return this.savedLine();
    return this.waiting()
      ? 'The server asked us to wait ' + this.waiting() + ' seconds. Saving goes on by itself…'
      : 'Saving ' + pr.done + ' of ' + pr.total + '…';
  }
  /** What happened to the rows sent, in a line. */
  savedLine() {
    const by = { Saved: 0, Failed: 0, Skipped: 0 };
    for (const r of this.rows()) if (r.result) by[r.result.status]++;
    const refused = this.rows().filter((r) => r.refused).length;
    const parts = [
      by.Saved + ' saved',
      ...(by.Skipped ? [by.Skipped + ' skipped'] : []),
      ...(by.Failed + refused ? [by.Failed + refused + ' not saved'] : []),
      ...(this.unanswered().length ? [this.unanswered().length + ' with no answer yet'] : []),
    ];
    return parts.join(' · ');
  }
  /** The step shown: step 2 needs a checked file. */
  at(): 1 | 2 | 3 {
    return this.step() === 2 && !this.preview() ? 1 : this.step();
  }
  go(n: number) {
    if (n === 2 && !this.preview()) return;
    this.step.set(n as 1 | 2 | 3);
  }
  done(n: number) {
    if (n === 1) return !!this.preview();
    if (n === 2) return this.rows().some((r) => !!r.result);
    return false;
  }
  previewValid() {
    return !!this.preview() && performance.now() - this.elapsedStart < this.previewLifetime;
  }
  template() {
    const name = templateFileName('centers', 'csv');
    download(name, centreTemplateCsv());
    this.toasts.success('Downloaded ' + name + '.');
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
    this.notice.set('');
    this.error.set('');
    try {
      if (file.size > 1048576) throw Error('This file is larger than 1 MB. Split it into smaller files.');
      const text = await file.text();
      if (g !== this.generation || f !== this.fileGeneration) return;
      if (new TextEncoder().encode(text).length > 1048576) throw Error('This file is larger than 1 MB. Split it into smaller files.');
      const parsed = parseCentreCsv(text);
      if (!parsed.length) throw Error('The file has no centers under its column row.');
      this.csv.set(text);
      this.fileName.set(file.name);
    } catch (e) {
      if (g === this.generation && f === this.fileGeneration)
        this.error.set(e instanceof Error ? e.message : 'This file could not be read as CSV.');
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
        throw Error('The preview did not match the file. Nothing was saved. Preview the file again.');
      this.elapsedStart = start;
      this.previewLifetime = Math.min(900000, Math.max(0, Date.parse(p.expires_at) - this.serverClock.now()));
      this.preview.set(p);
      this.job.set(job);
      this.results.set([]);
      this.current.set(null);
      this.confirmed.set(false);
      this.reconciled.set(false);
      this.progress.set(null);
      this.page.set(0);
      this.rows.set(
        p.rows.map((r, i) => ({
          preview: r,
          fields: parsed[i].fields,
          decision: r.suggested_decision,
          confirmed: false,
          selected: false,
          command: null,
          sending: false,
          unresolved: false,
          refused: '',
          result: null,
        })),
      );
      this.notice.set('Nothing is saved yet. Tick the centers to save, then save them.');
      this.step.set(2);
    });
  }
  choose(key: string, decision: ImportDecision) {
    this.change(key, (r) => (decision === 'Skip' || decision === r.preview.suggested_decision ? { ...r, decision, confirmed: false } : r));
  }
  select(key: string, value: boolean) {
    this.change(key, (r) => ({ ...r, selected: value }));
  }
  /** Ticks every row that passed the preview and was not sent yet. */
  selectAll() {
    if (this.busy()) return;
    this.rows.update((rows) =>
      rows.map((r) => (!r.command && r.preview.row_token && !r.preview.errors.length ? { ...r, selected: true } : r)),
    );
    this.confirmed.set(false);
  }
  clearSelection() {
    if (this.busy()) return;
    this.rows.update((rows) => rows.map((r) => (r.command ? r : { ...r, selected: false })));
    this.confirmed.set(false);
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
    return this.unanswered().length
      ? 'Some rows got no answer. Send them again before saving more.'
      : !this.previewValid()
        ? 'The preview expired. Preview the file again to save more rows.'
        : !chosen.length
          ? 'Tick at least one center to save.'
          : chosen.some((r) => r.decision === 'Update' && !r.confirmed)
            ? 'Confirm each update you ticked: it changes a center already in the list.'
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
      for (const row of chosen)
        this.updateRow(row.preview.key, {
          command: {
            client_uuid: crypto.randomUUID(),
            row_token: row.preview.row_token!,
            decision: row.decision,
            confirmed_update: row.confirmed,
          },
          sending: true,
          unresolved: false,
          refused: '',
        });
      await this.send(
        g,
        chosen.map((r) => r.preview.key),
      );
    });
  }
  /**
   * Sends rows that have their details (command) in batches. The server answers "too many requests" before saving
   * anything, so the page waits the time it gives and sends the same batch again. A batch that gets no answer marks
   * only its own rows as unanswered (they keep their details, so sending them again never saves one twice), and the
   * rows after it go back to not sent.
   */
  private async send(g: number, keys: string[]) {
    this.progress.set({ done: 0, total: keys.length });
    this.notice.set('');
    for (let i = 0; i < keys.length; i += SEND_BATCH) {
      const part = keys.slice(i, i + SEND_BATCH);
      const body = part.map((key) => ({ key, ...this.rows().find((r) => r.preview.key === key)!.command! }));
      let reply: { job_id: string; items: BatchItem[] } | null = null;
      for (let tries = 0; !reply; tries++) {
        try {
          reply = await this.api.commitRows(this.job(), body);
        } catch (e) {
          if (g !== this.generation) return;
          if (e instanceof ApiError && e.status === 429 && tries < MAX_WAITS) {
            const seconds = Math.max(0, e.retryAfter ?? 5);
            this.waiting.set(seconds);
            await wait(seconds * 1000);
            this.waiting.set(0);
            if (g !== this.generation) return;
            continue;
          }
          this.waiting.set(0);
          for (const key of part) this.updateRow(key, { sending: false, unresolved: true });
          for (const key of keys.slice(i + SEND_BATCH)) this.updateRow(key, { sending: false, command: null });
          this.confirmed.set(false);
          this.reconciled.set(false);
          const left = keys.length - i - part.length;
          this.notice.set(
            `${part.length} ${part.length === 1 ? 'row' : 'rows'} got no answer from the server` +
              (left ? `, and ${left} ${left === 1 ? 'row was' : 'rows were'} not sent` : '') +
              '. Send the unanswered rows again: a row already saved is not saved twice.',
          );
          throw e;
        }
      }
      if (g !== this.generation) return;
      for (const item of reply.items) {
        const command = this.rows().find((r) => r.preview.key === item.row_key)?.command ?? undefined;
        if (item.result) this.acceptResult(item.row_key, item.result, command);
        else if (item.error)
          this.updateRow(item.row_key, { sending: false, unresolved: false, refused: refusedWords(item.error), selected: false });
      }
      this.progress.set({ done: i + part.length, total: keys.length });
    }
    if (g === this.generation) {
      this.confirmed.set(false);
      this.notice.set('Done: ' + this.savedLine() + '.');
      // Owner, 26 Nov 2026, worded per QA (1 Dec 2026): "Saved 2 centres, 1 not saved." A batch with nothing saved is an
      // error toast, so it is not read as done.
      const sent = new Set(keys);
      const mine = this.rows().filter((r) => sent.has(r.preview.key));
      const saved = mine.filter((r) => r.result?.status === 'Saved').length;
      const notSaved = mine.filter((r) => r.result?.status === 'Failed' || r.refused).length;
      const skipped = mine.filter((r) => r.result?.status === 'Skipped').length;
      const text =
        'Saved ' +
        saved +
        (saved === 1 ? ' center' : ' centers') +
        (skipped ? ', ' + skipped + ' skipped' : '') +
        (notSaved ? ', ' + notSaved + ' not saved' : '') +
        (this.fileName() ? ' from ' + this.fileName() : '') +
        '.';
      if (saved || !notSaved) this.toasts.success(text);
      else this.toasts.error(text);
    }
  }
  /** Sends the rows that got no answer again, with the same details: rows the server already saved answer with their result. */
  retryUnanswered() {
    const keys = this.unanswered().map((r) => r.preview.key);
    if (!this.canImport() || !keys.length || this.busy()) return;
    void this.run(async (g) => {
      for (const key of keys) this.updateRow(key, { sending: true, unresolved: false });
      await this.send(g, keys);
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
    this.updateRow(key, { result, sending: false, unresolved: false, refused: '', selected: false });
  }
  readResults(more = false) {
    const id = this.job() || this.recoveryJob().trim();
    if (!this.canImport()) return;
    if (!uuid.test(id)) {
      this.notice.set(
        id
          ? 'That upload number isn’t complete. Check it, then load the results again.'
          : 'There is no upload to look up yet. Its number shows here once you save centers from a file.',
      );
      return;
    }
    void this.run(async (g) => {
      const cursor = more ? (this.nextCursor ?? undefined) : undefined;
      let p;
      try {
        p = await this.api.results(id, cursor, this.controller.signal);
      } catch (e) {
        if (g === this.generation && e instanceof ApiError && e.status === 404 && this.unresolved()) {
          this.reconciled.set(true);
          this.notice.set('The server has no saved results for this upload yet. Send the unanswered rows again: nothing is saved twice.');
        }
        throw e;
      }
      if (g !== this.generation) return;
      if (p.job_id !== id) throw Error('The server answered for another upload. Load the saved results again.');
      if (!more) {
        this.seenCursors.clear();
        this.results.set([]);
      }
      if (p.next_cursor && (p.next_cursor === cursor || this.seenCursors.has(p.next_cursor)))
        throw Error('The saved results repeated a page. Stop here and ask the system administrator to check this upload.');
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
          ? 'More saved results are available: load them all before sending unanswered rows again.'
          : 'Saved results loaded. Open a center to see it as it is now. Rows that were never sent are not kept after a reload.',
      );
    });
  }
  hasMore() {
    return !!this.nextCursor;
  }
  /** Sends one unanswered row again with the same details. */
  retry(key: string) {
    const row = this.rows().find((r) => r.preview.key === key);
    if (!this.canImport() || !row?.command || !row.unresolved || this.busy()) return;
    void this.run(async (g) => {
      this.updateRow(key, { sending: true, unresolved: false });
      await this.send(g, [key]);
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
    this.progress.set(null);
    this.page.set(0);
    this.notice.set('The file was cleared from this page. Centers already saved stay saved; for a corrected file, leave them out.');
    this.step.set(1);
  }
}
