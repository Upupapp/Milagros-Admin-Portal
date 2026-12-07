import { Component, inject, input, signal } from '@angular/core';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { filterQuery } from '../../core/incident-register-api';
import { Toasts } from '../../core/toast';
import { exportFileName } from '../../core/file-names';

/** Saves a downloaded file under the server's own name. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The file name from `Content-Disposition`, or a fallback; never a path. */
export function fileNameOf(headers: Headers, fallback: string): string {
  const cd = headers.get('content-disposition') ?? '';
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
  const name = m ? decodeURIComponent(m[1]).replace(/[\\/]/g, '_') : '';
  return name || fallback;
}

/** Plain words for the export refusals (API-CONTRACT §3, §4). */
export function exportError(e: unknown): string {
  if (!(e instanceof ApiError)) return describeError(e);
  const d = (e.details ?? {}) as { rows?: number; max?: number };
  switch (e.code) {
    case 'EXPORT_NOT_GRANTED':
      return 'Your access does not include exporting these records. Ask the person who manages Access control for "Export reports".';
    case 'EXPORT_TOO_LARGE':
      return (
        'Too many rows to export' +
        (d.rows ? ' (' + d.rows + '; the limit is ' + (d.max ?? 5000) + ')' : '') +
        '. Choose a shorter date range or a barangay.'
      );
    case 'EXPORT_POLICY_PENDING':
      return 'Export permission not decided yet.';
    case 'ACTUAL_ACTOR_REQUIRED':
      return 'Exports are made under your own account. Stop viewing as someone else, then export.';
    case 'ANALYTICS_UNAVAILABLE':
      return 'None of these figures can be read right now, so there is nothing to export.';
    case 'OUT_OF_SCOPE':
      return 'The chosen barangay is outside your access.';
    case 'NO_ACCESS':
      return 'Your access does not include these records.';
    default:
      return describeError(e);
  }
}

/**
 * Sakuna v2 §4: Excel and PDF buttons that ask the server for the file (`GET /staff/sakuna-exports/{dataset}`) with the
 * page's own filters, so the server applies the same access and scope as the page. Shows loading, then the row count
 * on success, or the reason on failure. The parent shows it only to people who may export.
 */
@Component({
  selector: 'app-export-buttons',
  template: `
    <div class="exp" role="group" [attr.aria-label]="label()">
      <span class="muted">{{ label() }}</span>
      <button type="button" class="btn small" [disabled]="!!busy()" (click)="run('xlsx')">{{ busy() === 'xlsx' ? 'Preparing Excel…' : 'Excel' }}</button>
      <button type="button" class="btn small" [disabled]="!!busy()" (click)="run('pdf')">{{ busy() === 'pdf' ? 'Preparing PDF…' : 'PDF' }}</button>
    </div>
    @if (done()) { <p class="note ok" role="status">{{ done() }}</p> }
    @if (error()) { <p class="note bad" role="alert">{{ error() }}</p> }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-1); }
    .exp { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .note { margin: 0; padding: var(--s-1) var(--s-2); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.ok { background: var(--green-50); color: var(--green); } .note.bad { background: var(--rose-50); color: var(--rose); }
  `,
})
export class ExportButtons {
  private readonly api = inject(ApiClient);
  private readonly toasts = inject(Toasts);
  readonly dataset = input.required<string>();
  readonly query = input<object>({});
  readonly label = input('Export');
  readonly busy = signal<'' | 'xlsx' | 'pdf'>('');
  readonly done = signal('');
  readonly error = signal('');

  async run(format: 'xlsx' | 'pdf') {
    if (this.busy()) return;
    this.busy.set(format);
    this.done.set('');
    this.error.set('');
    try {
      const r = await this.api.download('/staff/sakuna-exports/' + encodeURIComponent(this.dataset()), {
        query: { ...filterQuery(this.query()), format },
      });
      const name = fileNameOf(r.headers, exportFileName('sakuna-' + this.dataset(), format));
      saveBlob(r.blob, name);
      const rows = r.headers.get('x-export-rows');
      this.done.set('Downloaded ' + name + (rows !== null ? ' · ' + rows + (rows === '1' ? ' row' : ' rows') : '') + '.');
      this.toasts.success(this.done());
    } catch (e) {
      this.error.set(exportError(e));
    } finally {
      this.busy.set('');
    }
  }
}
