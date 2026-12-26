import { Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { ApiClient } from '../../core/api-client';
import { EXPORT_FORMATS, ExportFormat, OverviewSection, PREPARED_FOR_MAX } from '../../core/overview';
import { exportFileName } from '../../core/file-names';
import { exportError, fileNameOf, saveBlob } from '../live/export-buttons';
import { Toasts } from '../../core/toast';
import { DialogKeys } from '../dialog';

/**
 * The overview's Export pop-up (OVERVIEW-SPEC §1.6, Q-50; a pop-up since Kim, 27 Dec 2026, which closes by itself once
 * the file has downloaded; the toast then names the file). PDF, Excel
 * or Word, built on the server from the same figures and filters, with an optional "Prepared for" of at most 120
 * characters that the server prints and records in the export audit. No recipients and no email (there is no email
 * channel). Nothing is preselected, so no file downloads by accident.
 */
@Component({
  selector: 'app-overview-export',
  imports: [DialogKeys],
  template: `
    <div class="veil">
    <section class="card stack panel" role="dialog" aria-modal="true" aria-labelledby="ov-export-h" appDialog (dismiss)="cancel()">
      <h2 id="ov-export-h" tabindex="-1" data-dialog-start>Export this overview</h2>
      <p class="muted">{{ filtersLine() }}</p>
      <p>The file holds the figures on this page, under your access, for these filters.</p>
      <fieldset>
        <legend>Format</legend>
        @for (f of formats; track f.key) {
          <label class="opt"><input type="radio" name="ov-format" [value]="f.key" [checked]="format() === f.key" (change)="pick(f.key)" /> <b>{{ f.label }}</b>{{ ' ' }}<span class="muted">— {{ f.hint }}</span></label>
        }
      </fieldset>
      <label class="prep" for="ov-prepared">Prepared for (Optional)</label>
      <div class="wrap row">
        <input id="ov-prepared" type="text" [maxLength]="max" [value]="prepared()" (input)="prepared.set($any($event.target).value)" aria-describedby="ov-prepared-hint ov-prepared-count" autocomplete="off" />
        <span id="ov-prepared-count" class="muted">{{ prepared().length }} of {{ max }}</span>
      </div>
      <p id="ov-prepared-hint" class="muted">Printed on the file and kept in the export record.</p>
      <div class="wrap row">
        <button type="button" class="btn primary" [disabled]="!!busy()" (click)="download()">{{ busy() ? 'Preparing ' + busy() + '…' : 'Download' }}</button>
        <button type="button" class="btn" (click)="cancel()">Cancel</button>
      </div>
      @if (problem()) { <p class="note bad" role="alert">{{ problem() }}</p> }
    </section>
    </div>
  `,
  styles: `
    .veil { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: var(--s-4); background: rgb(15 23 42 / 0.45); }
    .panel { width: min(36rem, 100%); max-height: calc(100dvh - 2 * var(--s-4)); overflow-y: auto; }
    .panel { gap: var(--s-3); } .panel h2:focus { outline: none; } .panel h2:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    fieldset { margin: 0; padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--s-1); }
    legend { padding: 0 var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .opt { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); cursor: pointer; } .opt b { font-weight: 500; }
    .prep { font-size: var(--fs-sm); color: var(--slate); }
    .row { gap: var(--s-2); align-items: center; }
    input[type='text'] { flex: 1 1 240px; min-width: 0; min-height: var(--ctl); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); font-size: var(--fs-md); }
    input[type='text']:focus-visible { border-color: var(--brand); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.bad { background: var(--rose-50); color: var(--rose); }
  `,
})
export class OverviewExport {
  private readonly api = inject(ApiClient);
  private readonly toasts = inject(Toasts);
  protected readonly formats = EXPORT_FORMATS;
  protected readonly max = PREPARED_FOR_MAX;
  readonly section = input.required<OverviewSection>();
  /** "Last 7 days · 4 to 10 Nov 2026 · All barangays · All incident types". */
  readonly filtersLine = input.required<string>();
  /** Builds the page's analytics query (the same filters the blocks used). */
  readonly query = input.required<() => Promise<Record<string, string>>>();
  readonly closed = output<void>();
  readonly format = signal<ExportFormat | ''>('');
  readonly prepared = signal('');
  readonly busy = signal('');
  readonly problem = signal('');
  /** Closed while the file was still being made: the file and its toast still come, but there is nothing left to close. */
  private gone = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.gone = true));
  }
  pick(f: ExportFormat) {
    this.format.set(f);
    this.problem.set('');
  }
  cancel() {
    this.closed.emit();
  }
  async download() {
    const f = this.format();
    if (!f) {
      this.problem.set('Choose PDF, Excel or Word.');
      return;
    }
    this.problem.set('');
    this.busy.set(EXPORT_FORMATS.find((x) => x.key === f)!.label);
    try {
      const q = await this.query()();
      delete q['compare'];
      const prepared = this.prepared().trim().slice(0, PREPARED_FOR_MAX);
      const r = await this.api.download('/staff/overview-exports/' + this.section(), {
        query: { ...q, format: f, ...(prepared ? { prepared_for: prepared } : {}) },
      });
      const name = fileNameOf(r.headers, exportFileName(this.section() + '-overview', f));
      saveBlob(r.blob, name);
      this.toasts.success('Downloaded ' + name + '.');
      if (!this.gone) this.closed.emit();
    } catch (e) {
      this.problem.set(exportError(e));
    } finally {
      this.busy.set('');
    }
  }
}
