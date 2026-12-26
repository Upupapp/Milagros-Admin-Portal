import {
  AfterViewInit,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FILE_COPY, FileMeta, FilesApi, fileKind, fileName, fileProblem, fileSize, fileType } from '../core/files-api';
import { ApiError } from '../core/api-client';
import { OriginalViewer, ViewerHandle } from '../core/original-viewer';
import { Icon } from '../core/ui';

/**
 * How long a PDF or download object URL is kept after it is handed over. The new tab or the download reads it at
 * once; it is then released instead of living until the person leaves the page.
 */
const BLOB_KEEP_MS = 30_000;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2;
const ZOOM_STEP = 0.25;

/** One file the preview can show, with the requirement it was sent for. */
export interface PreviewItem {
  id: string;
  meta: FileMeta;
  /** The requirement's place in the request's list (0-based) and how many requirements the request has. */
  reqIndex: number;
  reqTotal: number;
  requirement: string;
  /** This file's place among the requirement's files (0-based) and how many it has. */
  fileIndex: number;
  fileCount: number;
  /** The requirement's state chip, as the list shows it. */
  chip: { label: string; tone: string };
}

let nextId = 0;

/**
 * FE-15: a requirement's file, large, in a modal dialog. Images show inline from memory (an object URL of bytes read
 * through a new signed link each time a file is shown, revoked when it is left or the dialog closes), with zoom and
 * rotate. PDFs open in the portal's original viewer tab (see {@link OriginalViewer}); anything else downloads. In the
 * sample-data build there is no file behind a row: the dialog says so and shows no document.
 *
 * Previous and Next requirement (and the ← → keys) move between requirements that have a file; Next file steps through
 * every file in order. Escape and Close close it, Tab stays inside, and focus goes back to the button that opened it.
 */
@Component({
  selector: 'app-file-preview',
  imports: [Icon],
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    <div class="scrim" (click)="close()"></div>
    @if (item(); as it) {
      <div #box class="box" role="dialog" aria-modal="true" [attr.aria-labelledby]="uid + '-e ' + uid + '-t'">
        <div class="top">
          <div class="title">
            <span class="eyebrow" [id]="uid + '-e'">Requirement {{ it.reqIndex + 1 }} of {{ it.reqTotal }}@if (it.fileCount > 1) { · file {{ it.fileIndex + 1 }} of {{ it.fileCount }} }</span>
            <h2 [id]="uid + '-t'">{{ it.requirement }}</h2>
          </div>
          <button #closer type="button" class="round" aria-label="Close" (click)="close()"><app-icon name="close" [size]="16" /></button>
        </div>
        <div class="stage">
          @if (reqCount() > 1) {
            <button type="button" class="nav prev" aria-label="Previous requirement" (click)="moveRequirement(-1)"><app-icon name="back" [size]="18" /></button>
          }
          @if (sample()) {
            <div class="say"><app-icon [name]="kind() === 'image' ? 'image' : 'doc'" [size]="32" /><p>{{ copy.sample }}</p></div>
          } @else if (problem()) {
            <div class="say" role="alert"><p>{{ problem() }}</p>@if (retry()) { <button type="button" class="btn small" (click)="again()">Try again</button> }</div>
          } @else if (kind() === 'image') {
            @if (url(); as u) { <img [src]="u" [alt]="'File sent for ' + it.requirement + ': ' + name()" [style.transform]="'scale(' + zoom() + ') rotate(' + rot() + 'deg)'" /> }
            @else { <p class="say" role="status">Opening…</p> }
          } @else {
            <div class="say">
              <app-icon [name]="kind() === 'pdf' ? 'doc' : 'download'" [size]="32" />
              <p>{{ kind() === 'pdf' ? 'This PDF opens in its own tab.' : 'This file type cannot be shown here. Download it to open it.' }}</p>
              <button type="button" class="btn light" [attr.aria-disabled]="working()" (click)="handOver()">{{ working() ? 'Opening…' : kind() === 'pdf' ? 'Open PDF in a new tab' : 'Download' }}</button>
              @if (note()) { <p class="small" role="status">{{ note() }}</p> }
            </div>
          }
          @if (reqCount() > 1) {
            <button type="button" class="nav next" aria-label="Next requirement" (click)="moveRequirement(1)"><app-icon name="chevron" [size]="18" /></button>
          }
          @if (kind() === 'image' && !sample() && url()) {
            <div class="tools" role="group" aria-label="View">
              <button type="button" class="round" aria-label="Zoom out" [disabled]="zoom() <= zoomMin" (click)="zoomBy(-1)"><app-icon name="minus" [size]="16" /></button>
              <span class="pct" aria-live="polite">{{ pct() }}</span>
              <button type="button" class="round" aria-label="Zoom in" [disabled]="zoom() >= zoomMax" (click)="zoomBy(1)"><app-icon name="plus" [size]="16" /></button>
              <button type="button" class="round" aria-label="Rotate a quarter turn" (click)="rotate()"><app-icon name="rotate" [size]="16" /></button>
            </div>
          }
        </div>
        <div class="foot">
          <span class="meta"><span class="mono">{{ name() }}</span> · {{ type() }} · {{ size() }}</span>
          @if (sample()) { <span class="pill tone-gold">Sample data</span> }
          <span [class]="'pill tone-' + it.chip.tone">{{ it.chip.label }}</span>
          @if (items().length > 1) { <button type="button" class="btn primary" (click)="moveFile(1)">Next file</button> }
        </div>
      </div>
    }
  `,
  styles: `
    :host { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: var(--s-4); }
    .scrim { position: absolute; inset: 0; background: var(--brand-veil); }
    .box { position: relative; display: flex; flex-direction: column; width: min(960px, 100%); max-height: 100%; border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow-card-on-brand); overflow: hidden; color: var(--ink); }
    .top { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-3) var(--s-4) var(--s-3) var(--s-5); border-bottom: 1px solid var(--line); }
    .title { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    .eyebrow { font-size: var(--fs-xs); font-weight: 500; color: var(--muted); }
    h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .round { flex: none; width: var(--ctl); height: var(--ctl); border-radius: 50%; border: 1px solid var(--line); background: var(--white); color: var(--ink); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
    .round:disabled { opacity: .45; cursor: default; }
    .stage { position: relative; flex: 1; min-height: min(calc(var(--ctl-xl) * 8), 60vh); display: flex; align-items: center; justify-content: center; padding: var(--s-6) var(--s-8) calc(var(--ctl-lg) + var(--s-5)); background: var(--brand-900); color: var(--white); overflow: hidden; }
    .stage img { display: block; max-width: 100%; max-height: 56vh; border-radius: var(--r-sm); transition: transform .2s ease; }
    .say { display: flex; flex-direction: column; align-items: center; gap: var(--s-3); max-width: 420px; text-align: center; font-size: var(--fs-md); color: var(--brand-100); margin: 0; }
    .say .small { font-size: var(--fs-sm); }
    .stage .nav { position: absolute; z-index: 1; top: 50%; transform: translateY(-50%); width: var(--ctl-lg); height: var(--ctl-lg); border-radius: 50%; padding: 0; border: 0; background: var(--brand-800); box-shadow: inset 0 0 0 1px var(--on-brand-line); color: var(--white); display: flex; align-items: center; justify-content: center; cursor: pointer; }
    .stage .nav:hover { background: var(--brand-700); } .prev { left: var(--s-4); } .next { right: var(--s-4); }
    .tools { position: absolute; z-index: 1; left: 50%; bottom: var(--s-3); transform: translateX(-50%); display: flex; align-items: center; gap: var(--s-1); padding: var(--s-1); border-radius: var(--r-pill); background: var(--brand-veil); box-shadow: inset 0 0 0 1px var(--on-brand-line); }
    .tools .round { border: 0; background: transparent; color: var(--white); }
    .tools .round:hover:not(:disabled) { background: var(--on-brand-soft); }
    .pct { min-width: var(--ctl-lg); text-align: center; font-size: var(--fs-xs); font-weight: 500; }
    .foot { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3); padding: var(--s-3) var(--s-5); border-top: 1px solid var(--line); }
    .meta { flex: 1 1 200px; min-width: 0; font-size: var(--fs-sm); color: var(--muted); overflow-wrap: anywhere; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--ink); }
    .btn[aria-disabled='true'] { opacity: .6; cursor: progress; }
    @media (max-width: 560px) { .top { flex-wrap: wrap; } .title { flex-basis: calc(100% - var(--ctl) - var(--s-3)); } .stage { padding: var(--s-5) var(--s-4) calc(var(--ctl-lg) + var(--s-5)); } }
  `,
})
export class FilePreview implements AfterViewInit {
  private readonly files = inject(FilesApi);
  private readonly viewer = inject(OriginalViewer);
  /** Every file that can be shown, in the order of the requirements list. */
  readonly items = input.required<PreviewItem[]>();
  /** The file to show first. */
  readonly start = input.required<string>();
  /** Where focus goes on close when the button that opened the dialog is gone (an element id). */
  readonly fallbackFocus = input('');
  readonly closed = output<void>();
  /** Each file the dialog shows, as it shows it: the list enables that requirement's tick box (E2E 24 Dec 2026). */
  readonly viewed = output<string>();

  protected readonly uid = 'file-preview-' + ++nextId;
  protected readonly copy = FILE_COPY;
  protected readonly zoomMin = ZOOM_MIN;
  protected readonly zoomMax = ZOOM_MAX;
  readonly current = signal('');
  readonly zoom = signal(1);
  readonly rot = signal(0);
  /** The object URL of the image on show (never the signed link). */
  readonly url = signal<string | null>(null);
  protected readonly problem = signal('');
  protected readonly retry = signal(false);
  protected readonly working = signal(false);
  protected readonly note = signal('');

  protected readonly item = computed(() => this.items().find((x) => x.id === this.current()) ?? this.items()[0] ?? null);
  protected readonly sample = computed(() => !!this.item()?.meta.sample);
  protected readonly kind = computed(() => fileKind(this.item()?.meta.mime));
  protected readonly name = computed(() => fileName(this.item()?.meta, this.item()?.fileIndex ?? 0));
  protected readonly type = computed(() => fileType(this.item()?.meta.mime));
  protected readonly size = computed(() => fileSize(this.item()?.meta.size));
  protected readonly pct = computed(() => Math.round(this.zoom() * 100) + '%');
  /** Requirements with at least one file, in order. */
  protected readonly reqs = computed(() => [...new Set(this.items().map((x) => x.reqIndex))]);
  protected readonly reqCount = computed(() => this.reqs().length);

  private readonly opener = (typeof document !== 'undefined' ? document.activeElement : null) as HTMLElement | null;
  private readonly box = viewChild<ElementRef<HTMLElement>>('box');
  private readonly closer = viewChild<ElementRef<HTMLButtonElement>>('closer');
  private readonly abort = new AbortController();
  private readonly handles = new Set<ViewerHandle>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly held = new Set<string>();
  private shown = '';
  private reads = 0;
  private destroyed = false;

  constructor() {
    effect(() => {
      const start = this.start();
      untracked(() => this.current.set(start));
    });
    // Each file shown is read again: a new signed link every time, never a cached one.
    effect(() => {
      const it = this.item();
      untracked(() => {
        if (it) this.viewed.emit(it.id);
        this.show(it);
      });
    });
    // The list can lose every file (the request was reloaded): there is nothing left to show.
    effect(() => {
      if (!this.items().length) untracked(() => this.closed.emit());
    });
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.abort.abort();
      for (const h of this.handles) h.fail();
      this.handles.clear();
      for (const t of this.timers) clearTimeout(t);
      this.timers.clear();
      for (const u of this.held) URL.revokeObjectURL(u);
      this.held.clear();
      const back = this.opener && this.opener.isConnected && this.opener !== document.body ? this.opener : null;
      back?.focus();
      if (document.activeElement !== back && this.fallbackFocus()) document.getElementById(this.fallbackFocus())?.focus();
    });
  }

  ngAfterViewInit() {
    this.closer()?.nativeElement.focus();
  }

  private show(it: PreviewItem | null) {
    const key = it ? it.id : '';
    if (key === this.shown) return;
    this.shown = key;
    this.reads++;
    this.drop();
    this.zoom.set(1);
    this.rot.set(0);
    this.problem.set('');
    this.retry.set(false);
    this.note.set('');
    this.working.set(false);
    if (it && !it.meta.sample && fileKind(it.meta.mime) === 'image') void this.read(it);
  }

  /** Releases the image on show. */
  private drop() {
    const u = this.url();
    this.url.set(null);
    if (u) this.revoke(u);
  }

  private async read(it: PreviewItem) {
    const n = this.reads;
    try {
      const blob = await this.files.bytes(it.id, this.abort.signal);
      if (this.destroyed || n !== this.reads) return;
      const u = URL.createObjectURL(blob);
      this.held.add(u);
      this.url.set(u);
    } catch (e) {
      if (this.destroyed || n !== this.reads || (e as Error)?.name === 'AbortError') return;
      this.problem.set(fileProblem(e));
      this.retry.set(passing(e));
    }
  }

  protected again() {
    const it = this.item();
    if (!it) return;
    this.problem.set('');
    this.retry.set(false);
    this.reads++;
    if (fileKind(it.meta.mime) === 'image') void this.read(it);
  }

  /** A PDF goes to the original viewer tab (opened inside the press); anything else downloads under its name. */
  protected async handOver() {
    const it = this.item();
    if (!it || it.meta.sample || this.working()) return;
    const n = this.reads;
    const pdf = fileKind(it.meta.mime) === 'pdf';
    const name = this.name();
    this.working.set(true);
    this.note.set('');
    this.problem.set('');
    const handle = pdf ? this.viewer.open() : null;
    if (handle) this.handles.add(handle);
    try {
      let blob = await this.files.bytes(it.id, this.abort.signal);
      if (this.destroyed) return;
      if (handle) {
        if (blob.type !== 'application/pdf') blob = new Blob([blob], { type: 'application/pdf' });
        this.handles.delete(handle);
        handle.deliver({ mime: 'application/pdf', name, bytes: await blob.arrayBuffer() });
        if (n === this.reads) this.note.set(FILE_COPY.pdfOpened);
        return;
      }
      const u = URL.createObjectURL(blob);
      this.held.add(u);
      const a = document.createElement('a');
      a.href = u;
      a.download = name;
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
      const t = setTimeout(() => {
        this.timers.delete(t);
        this.revoke(u);
      }, BLOB_KEEP_MS);
      this.timers.add(t);
    } catch (e) {
      if (handle) {
        this.handles.delete(handle);
        handle.fail();
      }
      if (this.destroyed || (e as Error)?.name === 'AbortError' || n !== this.reads) return;
      this.problem.set(fileProblem(e));
      this.retry.set(false);
    } finally {
      if (!this.destroyed && n === this.reads) this.working.set(false);
    }
  }

  private revoke(u: string) {
    if (!this.held.has(u)) return;
    URL.revokeObjectURL(u);
    this.held.delete(u);
  }

  /** The first file of the previous or next requirement that has one (wrapping round). */
  moveRequirement(by: number) {
    const reqs = this.reqs();
    const it = this.item();
    if (!it || reqs.length < 2) return;
    const at = reqs.indexOf(it.reqIndex);
    const to = reqs[(at + by + reqs.length) % reqs.length];
    const first = this.items().find((x) => x.reqIndex === to);
    if (first) this.current.set(first.id);
  }

  /** The next file in the list, across requirements (wrapping round). */
  moveFile(by: number) {
    const list = this.items();
    const it = this.item();
    if (!it || list.length < 2) return;
    const at = list.findIndex((x) => x.id === it.id);
    this.current.set(list[(at + by + list.length) % list.length].id);
  }

  zoomBy(dir: number) {
    this.zoom.update((z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round((z + dir * ZOOM_STEP) * 100) / 100)));
  }

  rotate() {
    this.rot.update((r) => (r + 90) % 360);
  }

  close() {
    this.closed.emit();
  }

  protected onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      this.moveRequirement(e.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (e.key !== 'Tab') return;
    const box = this.box()?.nativeElement;
    if (!box) return;
    const items = Array.from(box.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'));
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (!active || !box.contains(active)) {
      e.preventDefault();
      first.focus();
    } else if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }
}

/** A failure worth trying again (network, server, storage); a 403 or 404 answer will not change. */
export function passing(e: unknown): boolean {
  return !(e instanceof ApiError && (e.status === 403 || e.status === 404));
}
