import { AfterViewInit, Component, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import { ApiClient } from '../../core/api-client';
import { EXPORT_FORMATS, ExportFormat, OverviewSection, PREPARED_FOR_MAX, exportFileName } from '../../core/overview';
import { exportError, fileNameOf, saveBlob } from '../live/export-buttons';
import { Toasts } from '../../core/toast';

/**
 * The overview's Export panel (OVERVIEW-SPEC §1.6, Q-50): an inline panel under the banner, not a modal. PDF, Excel
 * or Word, built on the server from the same figures and filters, with an optional "Prepared for" of at most 120
 * characters that the server prints and records in the export audit. No recipients and no email (there is no email
 * channel). Nothing is preselected, so no file downloads by accident.
 */
@Component({
  selector: 'app-overview-export',
  // Escape closes it from anywhere while it is open (focus can be on the page while a file downloads).
  host: { '(document:keydown.escape)': 'cancel()' },
  template: `
    <section class="card stack panel" aria-labelledby="ov-export-h">
      <h2 id="ov-export-h" tabindex="-1" #heading>Export this overview</h2>
      <p class="muted">{{ filtersLine() }}</p>
      <p>The file holds the figures on this page, under your access, for these filters.</p>
      <fieldset>
        <legend>Format</legend>
        @for (f of formats; track f.key) {
          <label class="opt"><input type="radio" name="ov-format" [value]="f.key" [checked]="format() === f.key" (change)="pick(f.key)" /> <b>{{ f.label }}</b>{{ ' ' }}<span class="muted">— {{ f.hint }}</span></label>
        }
      </fieldset>
      <label class="prep" for="ov-prepared">Prepared for (optional)</label>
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
      @if (done()) { <p class="note ok" role="status">{{ done() }}</p> }
    </section>
  `,
  styles: `
    .panel { gap: var(--s-3); } .panel h2:focus { outline: none; } .panel h2:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    fieldset { margin: 0; padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--s-1); }
    legend { padding: 0 var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .opt { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); cursor: pointer; } .opt b { font-weight: 500; }
    .prep { font-size: var(--fs-sm); color: var(--slate); }
    .row { gap: var(--s-2); align-items: center; }
    input[type='text'] { flex: 1 1 240px; min-width: 0; min-height: var(--ctl); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); font-size: var(--fs-md); }
    input[type='text']:focus-visible { border-color: var(--brand); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); }
    .note.ok { background: var(--green-50); color: var(--green); } .note.bad { background: var(--rose-50); color: var(--rose); }
  `,
})
export class OverviewExport implements AfterViewInit {
  private readonly api = inject(ApiClient);
  private readonly toasts = inject(Toasts);
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');
  protected readonly formats = EXPORT_FORMATS;
  protected readonly max = PREPARED_FOR_MAX;
  readonly section = input.required<OverviewSection>();
  /** "Last 7 days · 4 to 10 Nov 2026 · All barangays · All incident types". */
  readonly filtersLine = input.required<string>();
  /** Builds the page's analytics query (the same filters the blocks used). */
  readonly query = input.required<() => Promise<Record<string, string>>>();
  readonly range = input.required<{ from: string; to: string }>();
  readonly closed = output<void>();
  readonly format = signal<ExportFormat | ''>('');
  readonly prepared = signal('');
  readonly busy = signal('');
  readonly problem = signal('');
  readonly done = signal('');

  ngAfterViewInit() {
    this.heading().nativeElement.focus();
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
    this.done.set('');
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
      const name = fileNameOf(r.headers, exportFileName(this.section(), this.range().from, this.range().to, f));
      saveBlob(r.blob, name);
      this.done.set('Downloaded ' + name + '.');
      this.toasts.success('Downloaded ' + name + '.');
    } catch (e) {
      this.problem.set(exportError(e));
    } finally {
      this.busy.set('');
    }
  }
}
