import { Component, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { FILE_COPY, FileMeta, FilesApi, fileKind, fileName, fileProblem, fileSize, fileType, sampleFiles } from '../../core/files-api';
import { ApiError } from '../../core/api-client';
import { Icon } from '../../core/ui';

interface Row {
  id: string;
  meta: FileMeta | null;
  /** Reading the name, type and size. */
  loading: boolean;
  /** What Try again repeats after a failure that may pass (network, server, storage): reading the details or opening. */
  retry: 'details' | 'open' | null;
  problem: string;
  /** A plain status line after a PDF was handed to a new tab (the portal cannot see that tab). */
  note: string;
  opening: boolean;
  /** An in-memory object URL of an image being previewed (never the signed link). */
  preview: string | null;
  /** A PDF read after the click's activation ran out: opened by the next press, within {@link BLOB_KEEP_MS}. */
  ready: string | null;
}

/**
 * How long a PDF or download object URL is kept after it is handed over. The new tab or the download reads it at
 * once; it is then released instead of living until the person leaves the page.
 */
export const BLOB_KEEP_MS = 30_000;

/**
 * Opens a URL in a new tab with `noopener noreferrer`, through a temporary link. Never `window.open('', …)` with an
 * opener: a tab opened that way gets a copy of this tab's sessionStorage, which holds the session tokens
 * (`milagros-admin.api-session.v1`), and the copy outlives sign-out. With `noopener` the browser gives no handle back,
 * so whether a pop-up blocker stopped it cannot be known; the page says so instead of claiming the tab opened.
 */
export function openInNewTab(url: string) {
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** False only when the browser says the click's activation has run out (a slow read); unknown counts as active. */
function activationLeft(): boolean {
  const ua = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  return !ua || ua.isActive;
}

let nextId = 0;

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
                <!-- aria-disabled, not disabled: a disabled button drops keyboard focus to the page while it opens. -->
                <button type="button" class="btn small" [attr.aria-disabled]="f.opening" [attr.aria-busy]="f.opening"
                  [attr.aria-label]="aria(f, i)" [attr.aria-expanded]="kind(f) === 'image' ? !!f.preview : null"
                  [attr.aria-controls]="kind(f) === 'image' ? previewId(i) : null" (click)="open(f, i)">
                  @if (kind(f) === 'pdf') { <app-icon name="arrow" [size]="14" /> } @else if (kind(f) === 'other') { <app-icon name="down" [size]="14" /> }
                  {{ f.opening ? 'Opening…' : label(f) }}
                </button>
              }
            </div>
            @if (f.meta?.sample) { <p class="muted small">{{ copy.sample }}</p> }
            @if (f.note) { <p class="muted small" role="status">{{ f.note }}</p> }
            @if (f.problem) {
              <p class="problem" role="alert">{{ f.problem }}@if (f.retry) { <button type="button" class="btn small" [attr.aria-label]="'Try again: ' + name(f, i)" (click)="again(f, i)">Try again</button> }</p>
            }
            @if (f.preview) { <img class="preview" [id]="previewId(i)" [src]="f.preview" [alt]="'Preview of ' + name(f, i)" /> }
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
    .btn[aria-disabled='true'] { opacity: 0.6; cursor: progress; }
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
  private readonly uid = 'request-file-' + ++nextId;
  private readonly abort = new AbortController();
  /** Object URLs this list made and still holds; each is revoked when done with, at the latest when the list goes away. */
  private readonly urls = new Set<string>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private key: string | null = null;
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.abort.abort();
      for (const t of this.timers) clearTimeout(t);
      this.timers.clear();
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
    for (const [id, r] of before) {
      if (unique.includes(id)) continue;
      if (r.preview) this.revoke(r.preview);
      if (r.ready) this.revoke(r.ready);
    }
    this.rows.set(unique.map((id) => before.get(id) ?? this.row(id, null)));
    for (const id of unique) if (!before.has(id)) void this.details(id);
  }

  private row(id: string, meta: FileMeta | null): Row {
    return { id, meta, loading: !meta, retry: null, problem: '', note: '', opening: false, preview: null, ready: null };
  }

  private patch(id: string, change: Partial<Row>) {
    if (this.destroyed) return;
    this.rows.update((rows) => rows.map((r) => (r.id === id ? { ...r, ...change } : r)));
  }

  /** A failure worth trying again (network, server, storage); a 403 or 404 answer will not change. */
  private passing(e: unknown): boolean {
    return !(e instanceof ApiError && (e.status === 403 || e.status === 404));
  }

  /** Name, type and size (`GET /files/:id`). */
  protected async details(id: string) {
    this.patch(id, { loading: true, problem: '', retry: null });
    try {
      const meta = await this.files.meta(id);
      this.patch(id, { meta, loading: false });
    } catch (e) {
      this.patch(id, { loading: false, problem: fileProblem(e), retry: this.passing(e) ? 'details' : null });
    }
  }

  /** Try again, next to the problem: repeats what failed. */
  protected again(f: Row, index: number) {
    if (f.retry === 'details') void this.details(f.id);
    else if (f.retry === 'open') void this.open(f, index);
  }

  /**
   * Opens one file on request: a new signed link every time, bytes held in memory only. The file is read first and
   * then handed to the browser, so a PDF tab is opened with `noopener` (see {@link openInNewTab}) and never shares
   * this tab's session.
   */
  protected async open(f: Row, index: number) {
    const now = this.rows().find((r) => r.id === f.id);
    // The busy guard: the button stays focusable while opening (aria-disabled), so a second press lands here.
    if (!now?.meta || now.meta.sample || now.opening || this.destroyed) return;
    const kind = fileKind(now.meta.mime);
    const name = fileName(now.meta, index);
    if (kind === 'image' && now.preview) {
      this.revoke(now.preview);
      this.patch(f.id, { preview: null, problem: '', retry: null });
      return;
    }
    // A PDF already read and waiting for a press: this press is a fresh activation, so the tab opens now.
    if (kind === 'pdf' && now.ready) {
      const url = now.ready;
      this.patch(f.id, { ready: null });
      this.handOver(f.id, url, () => openInNewTab(url), FILE_COPY.pdfOpened);
      return;
    }
    this.patch(f.id, { opening: true, problem: '', retry: null, note: '' });
    try {
      let blob = await this.files.bytes(f.id, this.abort.signal);
      if (this.destroyed) return;
      // The server sends the stored type; a PDF is pinned to it so the browser's own viewer always takes it.
      if (kind === 'pdf' && blob.type !== 'application/pdf') blob = new Blob([blob], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      this.urls.add(url);
      if (kind === 'image') this.patch(f.id, { preview: url });
      else if (kind === 'pdf') {
        if (activationLeft()) this.handOver(f.id, url, () => openInNewTab(url), FILE_COPY.pdfOpened);
        else {
          // The read outlasted the click's permission to open a tab, so opening now would be blocked. Ask for a press.
          this.patch(f.id, { ready: url, note: FILE_COPY.pdfReady });
          this.later(url, () => this.clearReady(f.id, url));
        }
      } else {
        this.handOver(f.id, url, () => {
          const a = document.createElement('a');
          a.href = url;
          a.download = name;
          a.rel = 'noopener noreferrer';
          document.body.appendChild(a);
          a.click();
          a.remove();
        }, '');
      }
    } catch (e) {
      if (this.destroyed || (e as Error)?.name === 'AbortError') return;
      this.patch(f.id, { problem: fileProblem(e), retry: this.passing(e) ? 'open' : null });
    } finally {
      this.patch(f.id, { opening: false });
    }
  }

  /** Gives the object URL to the browser (tab or download), says so, and releases it shortly after. */
  private handOver(id: string, url: string, go: () => void, note: string) {
    go();
    this.patch(id, { note });
    this.later(url);
  }

  private clearReady(id: string, url: string) {
    if (this.rows().find((r) => r.id === id)?.ready === url) this.patch(id, { ready: null, note: '' });
  }

  /** Revokes an object URL after {@link BLOB_KEEP_MS}: long enough for the tab or the download to read it. */
  private later(url: string, then?: () => void) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      this.revoke(url);
      then?.();
    }, BLOB_KEEP_MS);
    this.timers.add(t);
  }

  private revoke(url: string) {
    if (!this.urls.has(url)) return;
    URL.revokeObjectURL(url);
    this.urls.delete(url);
  }

  protected kind = (f: Row) => fileKind(f.meta?.mime);
  protected name = (f: Row, i: number) => fileName(f.meta, i);
  protected type = (f: Row) => fileType(f.meta?.mime);
  protected size = (f: Row) => fileSize(f.meta?.size);
  protected previewId = (i: number) => this.uid + '-preview-' + i;
  protected label(f: Row): string {
    const k = this.kind(f);
    if (k === 'image') return f.preview ? 'Hide preview' : 'Preview';
    return k === 'pdf' ? 'Open PDF' : 'Download';
  }
  /** The button's name with the file in it, the visible words first: "Preview Synthetic ID.jpg". */
  protected aria(f: Row, i: number): string {
    const n = this.name(f, i);
    if (f.opening) return 'Opening ' + n;
    const k = this.kind(f);
    if (k === 'image') return (f.preview ? 'Hide preview of ' : 'Preview ') + n;
    return k === 'pdf' ? 'Open PDF ' + n + ' (opens in a new tab)' : 'Download ' + n;
  }
}
