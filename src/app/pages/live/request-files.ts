import { Component, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { FILE_COPY, FileMeta, FilesApi, fileKind, fileName, fileProblem, fileSize, fileType, sampleFiles } from '../../core/files-api';
import { ApiError } from '../../core/api-client';
import { Icon } from '../../core/ui';

interface Row {
  id: string;
  meta: FileMeta | null;
  /** Reading the name, type and size. */
  loading: boolean;
  /** The details could not be read for a reason that may pass (network, server); offers Try again. */
  retry: boolean;
  problem: string;
  opening: boolean;
  /** An in-memory object URL of an image being previewed (never the signed link). */
  preview: string | null;
}

/**
 * The files a resident uploaded for one requirement (the request's `file_ids` for that label), with name, type and
 * size, for staff to open before ticking or approving (P2-TUL-02, IG-10, TUL-11).
 *
 * Nothing is fetched until a person asks: the details are read when the Requirements panel shows this list, and a
 * file's bytes only when its button is pressed, each time through a new signed link (see {@link FilesApi}). Images
 * preview inline, PDFs open in a new tab, anything else downloads. In sample mode the list is a synthetic placeholder.
 */
@Component({
  selector: 'app-request-files',
  imports: [Icon],
  template: `
    @if (rows().length) {
      <ul class="files" [attr.aria-label]="'Files uploaded for ' + requirement()">
        @for (f of rows(); track f.id; let i = $index) {
          <li>
            <div class="file">
              <app-icon [name]="kind(f) === 'image' ? 'image' : 'doc'" [size]="16" />
              <span class="name">{{ name(f, i) }}</span>
              @if (f.meta) { <span class="muted">{{ type(f) }} · {{ size(f) }}</span> }
              @else if (f.loading) { <span class="muted">Reading the file details…</span> }
              @if (f.meta?.sample) { <span class="pill tone-gold">Sample data</span> }
              @else if (f.meta) {
                <button type="button" class="btn small" [disabled]="f.opening" [attr.aria-expanded]="kind(f) === 'image' ? !!f.preview : null" (click)="open(f, i)">
                  @if (kind(f) === 'pdf') { <app-icon name="arrow" [size]="14" /> } @else if (kind(f) === 'other') { <app-icon name="down" [size]="14" /> }
                  {{ f.opening ? 'Opening…' : label(f) }}
                </button>
              }
            </div>
            @if (f.meta?.sample) { <p class="muted small">{{ copy.sample }}</p> }
            @if (f.problem) {
              <p class="problem" role="alert">{{ f.problem }}@if (f.retry) { <button type="button" class="btn small" (click)="details(f.id)">Try again</button> }</p>
            }
            @if (f.preview) { <img class="preview" [src]="f.preview" [alt]="'Preview of ' + name(f, i)" /> }
          </li>
        }
      </ul>
    } @else {
      <p class="muted small">No file uploaded for this requirement.</p>
    }
  `,
  styles: `
    :host { display: block; flex: 1 1 100%; min-width: 0; }
    .files { list-style: none; margin: 0; padding: 0 0 0 var(--s-5); display: flex; flex-direction: column; gap: var(--s-1); }
    .file { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); }
    .name { font-weight: 500; overflow-wrap: anywhere; }
    .small { font-size: var(--fs-sm); margin: 0; }
    p.small { padding-left: var(--s-5); }
    .problem { margin: var(--s-1) 0 0; padding: var(--s-1) var(--s-2); border-radius: var(--r-sm); background: var(--rose-50); color: var(--rose); font-size: var(--fs-sm); display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .btn.small { display: inline-flex; align-items: center; gap: var(--s-1); }
    .preview { display: block; margin-top: var(--s-2); max-width: 100%; max-height: 60vh; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--slate-50); }
  `,
})
export class RequestFiles {
  private readonly files = inject(FilesApi);
  /** The request's `file_ids` for this requirement. */
  readonly fileIds = input<string[]>([]);
  /** The requirement label (names the list; in sample mode it picks the placeholder). */
  readonly requirement = input('');
  protected readonly rows = signal<Row[]>([]);
  protected readonly copy = FILE_COPY;
  private readonly abort = new AbortController();
  /** Object URLs this list made; revoked when the list goes away. */
  private readonly urls = new Set<string>();
  private key: string | null = null;
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.abort.abort();
      for (const u of this.urls) URL.revokeObjectURL(u);
      this.urls.clear();
    });
    effect(() => {
      const ids = this.fileIds() ?? [];
      const requirement = this.requirement();
      untracked(() => this.sync(ids, requirement));
    });
  }

  /** Keeps rows (and an open preview) for files still listed; reads the details of new ones only. */
  private sync(ids: string[], requirement: string) {
    if (this.files.sample) {
      const key = 'sample:' + requirement;
      if (key !== this.key) this.rows.set(sampleFiles(requirement).map((m) => this.row(m.id, m)));
      this.key = key;
      return;
    }
    const unique = [...new Set(ids.filter((x) => typeof x === 'string' && x))];
    const key = unique.join(',');
    if (key === this.key) return;
    this.key = key;
    const before = new Map(this.rows().map((r) => [r.id, r]));
    for (const [id, r] of before) if (!unique.includes(id) && r.preview) this.revoke(r.preview);
    this.rows.set(unique.map((id) => before.get(id) ?? this.row(id, null)));
    for (const id of unique) if (!before.has(id)) void this.details(id);
  }

  private row(id: string, meta: FileMeta | null): Row {
    return { id, meta, loading: !meta, retry: false, problem: '', opening: false, preview: null };
  }

  private patch(id: string, change: Partial<Row>) {
    if (this.destroyed) return;
    this.rows.update((rows) => rows.map((r) => (r.id === id ? { ...r, ...change } : r)));
  }

  /** Name, type and size (`GET /files/:id`). A 403 or 404 is final; anything else can be tried again. */
  protected async details(id: string) {
    this.patch(id, { loading: true, problem: '', retry: false });
    try {
      const meta = await this.files.meta(id);
      this.patch(id, { meta, loading: false });
    } catch (e) {
      const final = e instanceof ApiError && (e.status === 403 || e.status === 404);
      this.patch(id, { loading: false, problem: fileProblem(e), retry: !final });
    }
  }

  /** Opens one file on request: a new signed link every time, bytes held in memory only. */
  protected async open(f: Row, index: number) {
    const now = this.rows().find((r) => r.id === f.id);
    if (!now?.meta || now.meta.sample || now.opening || this.destroyed) return;
    const kind = fileKind(now.meta.mime);
    const name = fileName(now.meta, index);
    if (kind === 'image' && now.preview) {
      this.revoke(now.preview);
      this.patch(f.id, { preview: null, problem: '' });
      return;
    }
    // The tab is opened inside the click, so the browser does not block it as a pop-up; the file goes in once read.
    let tab: Window | null = null;
    if (kind === 'pdf') {
      tab = window.open('', '_blank');
      if (!tab) {
        this.patch(f.id, { problem: FILE_COPY.popup });
        return;
      }
      try {
        tab.opener = null;
        tab.document.title = 'Opening ' + name;
        tab.document.body.textContent = 'Opening ' + name + '…';
      } catch {
        // A tab the portal cannot write into still receives the file below.
      }
    }
    this.patch(f.id, { opening: true, problem: '' });
    try {
      const blob = await this.files.bytes(f.id, this.abort.signal);
      if (this.destroyed) {
        tab?.close();
        return;
      }
      const url = URL.createObjectURL(blob);
      this.urls.add(url);
      if (kind === 'image') this.patch(f.id, { preview: url });
      else if (kind === 'pdf' && tab) {
        // The person may have closed the tab while the file was read; then there is nothing to show it in.
        try { if (!tab.closed) tab.location.href = url; } catch { /* closed meanwhile */ }
      }
      else {
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch (e) {
      tab?.close();
      if (this.destroyed || (e as Error)?.name === 'AbortError') return;
      this.patch(f.id, { problem: fileProblem(e) });
    } finally {
      this.patch(f.id, { opening: false });
    }
  }

  private revoke(url: string) {
    URL.revokeObjectURL(url);
    this.urls.delete(url);
  }

  protected kind = (f: Row) => fileKind(f.meta?.mime);
  protected name = (f: Row, i: number) => fileName(f.meta, i);
  protected type = (f: Row) => fileType(f.meta?.mime);
  protected size = (f: Row) => fileSize(f.meta?.size);
  protected label(f: Row): string {
    const k = this.kind(f);
    if (k === 'image') return f.preview ? 'Hide preview' : 'Preview';
    return k === 'pdf' ? 'Open PDF' : 'Download';
  }
}
