import { Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { AccessService } from '../../core/access';
import { OriginalFile, OriginalViewer, VIEWER_OPENED, ViewerHandle } from '../../core/original-viewer';
import { ApiError } from '../../core/api-client';
import { DamageApi, DamageEvidence, DamageFile, damageError } from '../../core/damage-api';
import { fileKind, fileSize, fileType } from '../../core/files-api';
import { ImagePopup, ImageViewer, showsPdf } from '../image-viewer';
import { Icon } from '../../core/ui';

/**
 * Open and Download for one damage original, or with `row` one line of the Review page's file list, where the whole line
 * opens the file (owner, 18 Dec 2026). Tester (14 Dec 2026): an image (or a file whose type is not known yet) opens in a
 * pop-up on this page, `<app-image-viewer>`, not a new tab. A PDF does too where the browser can show one in a page; else
 * it, and any other file, opens in the original viewer tab ({@link OriginalViewer}). Either way the bytes are checked against their saved details first, and the file
 * counts as opened (`inspected`) only once the checked bytes are on show. Closing the pop-up before then stops the read.
 */
@Component({
  selector: 'app-damage-original',
  template: `@if(row()){<div class="line"><button #openBtn type="button" class="open" (click)="inspect('open')"><span class="ico"><app-icon [name]="metadata()?.mime==='application/pdf'?'doc':'image'" [size]="18" /></span><span class="what"><b>{{metadata()?.original_name||'Attached file'}}</b>@if(metadata();as m){<small>{{kind(m.mime)}} · {{size(m.size)}}</small>}</span>@if(opened()){<span class="ok"><app-icon name="tick" [size]="14" />Opened</span>}@else{<span class="see">View</span>}</button>@if(error()){<p class="note bad" role="alert">{{error()}}</p>}@else if(!available()){<p class="note warn">This file could not be opened last time. Try again, or return the assessment for correction.</p>}@if(notice()){<p class="note" role="status">{{notice()}}</p>}</div>}@else{<article class="member stack"><div class="filerow"><p><b>{{metadata()?.original_name||'Attached file'}}</b>@if(metadata();as m){<small>{{kind(m.mime)}} · {{size(m.size)}}</small>}</p>@if(!pendingAttachment()){<div class="wrap"><button #openBtn type="button" class="btn small" [disabled]="busy()" (click)="inspect('open')">Open<span class="sr-only"> original {{metadata()?.original_name||'file'}} ({{context()}})</span></button><button type="button" class="btn small" [disabled]="busy()" (click)="inspect('download')">Download<span class="sr-only"> original {{metadata()?.original_name||'file'}} ({{context()}})</span></button></div>}</div>@if(!available()){<p class="note warn">This file could not be opened last time. Try again, or return the assessment for correction.</p>}@if(pendingAttachment()){<p>Save the draft to attach this file.</p>}@if(busy()){<p role="status" aria-busy="true">Opening the file…</p>}@if(error()){<p class="note bad" role="alert">{{error()}}</p>}@if(notice()){<p class="note" role="status">{{notice()}}</p>}@if(done()){<p class="note" role="status">Opened.</p>}</article>}@if(popup();as p){<app-image-viewer [embed]="pdfHere" [compact]="true" [name]="p.name" [detail]="p.detail" [file]="p.file" [problem]="p.problem" [tab]="true" [opener]="openBtn()?.nativeElement??null" (openTab)="toTab()" (closed)="closePopup()" />}`,
  imports: [Icon, ImageViewer],
  styleUrls: ['../vulnerability.css', '../centres.css'],
  styles:
    '.wrap{gap:var(--s-2)} .filerow{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--s-2) var(--s-3)} .filerow p{margin:0;min-width:0;overflow-wrap:anywhere} .filerow b{font-weight:500} .line{display:flex;flex-direction:column;gap:var(--s-2)} .open{display:flex;align-items:center;gap:var(--s-3);width:100%;min-height:3.75rem;padding:var(--s-2) var(--s-3);border:1px solid var(--line);border-radius:var(--r-md);background:var(--white);color:var(--ink);font:inherit;text-align:left;cursor:pointer} .open:hover{background:var(--brand-50);border-color:var(--brand-300)} .ico{flex:none;display:grid;place-items:center;width:var(--ctl);height:var(--ctl);border-radius:var(--r-pill);background:var(--brand-50);color:var(--brand)} .open:hover .ico{background:var(--white)} .what{flex:1;min-width:0;font-size:var(--fs-md);line-height:1.3;overflow-wrap:anywhere} .what b{font-weight:500} .what small{font-size:var(--fs-xs)} .see{flex:none;color:var(--brand-700);font-size:var(--fs-sm);font-weight:600} .ok{flex:none;display:inline-flex;align-items:center;gap:var(--s-1);padding:var(--s-0) var(--s-2);border-radius:var(--r-pill);background:var(--green-50);color:var(--green);font-size:var(--fs-sm);font-weight:500}',
})
export class DamageOriginal {
  protected readonly kind = fileType;
  protected readonly size = fileSize;
  readonly assessment = input.required<string>();
  readonly fileId = input.required<string>();
  readonly context = input.required<string>();
  /** One line of a list: pressing it opens the file, and `opened` marks it. */
  readonly row = input(false);
  readonly opened = input(false);
  /** This browser shows a PDF in the pop-up. */
  protected readonly pdfHere = showsPdf();
  readonly metadata = input<DamageEvidence | DamageFile | null>(null);
  readonly inspected = output<{ id: string; sha256: string }>();
  readonly failed = output<unknown>();
  readonly busy = signal(true);
  readonly error = signal('');
  readonly done = signal(false);
  readonly api = inject(DamageApi);
  readonly access = inject(AccessService);
  private epoch = 0;
  private controller: AbortController | null = null;
  private urls = new Set<string>();
  readonly notice = signal('');
  private readonly viewer = inject(OriginalViewer);
  /** The viewer tab opened by the current Open press, until its checked bytes are handed over. */ private handle: ViewerHandle | null =
    null;
  /** Viewer tabs this page gave bytes to: closed if this record later refuses this person. */ private readonly shown = new Set<string>();
  /** The image pop-up, while it is open. */
  readonly popup = signal<ImagePopup | null>(null);
  /** A checked PDF waiting in the pop-up for its own tab: it counts as opened once that tab is opened. */
  private waiting: { id: string; sha256: string } | null = null;
  protected readonly openBtn = viewChild<ElementRef<HTMLButtonElement>>('openBtn');
  /** Open shows the file in the pop-up: it is an image, a PDF this browser can show there, or not known yet. */
  readonly inline = computed(() => {
    const m = this.metadata();
    return !m || fileKind(m.mime) === 'image' || (this.pdfHere && fileKind(m.mime) === 'pdf');
  });
  readonly pendingAttachment = computed(() => {
    const m = this.metadata();
    return !!m && 'attached' in m && !m.attached;
  });
  readonly available = computed(() => {
    const m = this.metadata();
    return !m || !('available' in m) || m.available;
  });
  constructor() {
    effect(() => {
      this.access.current();
      this.assessment();
      this.fileId();
      this.metadata();
      this.release();
      this.error.set('');
      this.done.set(false);
    });
    inject(DestroyRef).onDestroy(() => this.release());
  }
  private release() {
    this.epoch++;
    this.controller?.abort();
    this.controller = null;
    for (const url of this.urls) URL.revokeObjectURL(url);
    this.urls.clear();
    this.handle?.fail();
    this.handle = null;
    this.popup.set(null);
    this.waiting = null;
    this.notice.set('');
    this.busy.set(false);
  }
  /** "Review · PNG image · 1.2 MB". */
  private detail(m: { mime: string; size: number } | null) {
    return [this.context(), m ? fileType(m.mime) : '', m ? fileSize(m.size) : ''].filter(Boolean).join(' · ');
  }
  /** The pop-up was closed. Before the file was on show, the read stops and nothing counts as opened. */
  closePopup() {
    if (this.busy() && this.popup()) {
      this.epoch++;
      this.controller?.abort();
      this.controller = null;
      this.busy.set(false);
    }
    this.popup.set(null);
    this.waiting = null;
  }
  /**
   * A PDF that reached the pop-up (its type was not known before): the press opens the viewer tab with its checked
   * bytes, and only then does the file count as opened.
   */
  toTab() {
    const file = this.popup()?.file;
    if (!file) return;
    const h = this.viewer.open();
    h.deliver(file);
    this.shown.add(h.nonce);
    this.popup.set(null);
    this.notice.set(VIEWER_OPENED);
    const opened = this.waiting;
    this.waiting = null;
    if (opened) {
      this.done.set(true);
      this.inspected.emit(opened);
    }
  }
  async inspect(mode: 'open' | 'download') {
    if (this.busy() || this.pendingAttachment()) return;
    this.release();
    const epoch = this.epoch;
    this.controller = new AbortController();
    const inline = mode === 'open' && this.inline();
    if (inline)
      this.popup.set({
        name: this.metadata()?.original_name || 'Original file',
        detail: this.detail(this.metadata()),
        file: null,
        problem: '',
      });
    else if (mode === 'open') {
      this.handle = this.viewer.open();
      this.notice.set('Opening in a new tab. The original shows there once its bytes are checked.');
    }
    this.busy.set(true);
    this.error.set('');
    this.done.set(false);
    try {
      const metadata = await this.api.metadata(this.fileId(), this.controller.signal);
      const bytes = await this.api.raw(this.assessment(), this.fileId(), this.controller.signal);
      const buffer = await bytes.arrayBuffer();
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      if (epoch !== this.epoch) return;
      if (hash !== metadata.sha256 || bytes.size !== metadata.size || bytes.type !== metadata.mime)
        throw new ApiError(
          409,
          'EVIDENCE_INTEGRITY_FAILED',
          'This file doesn’t match its saved details. Don’t mark it reviewed; reload it or ask for it to be corrected.',
        );
      const file: OriginalFile = { mime: metadata.mime, name: metadata.original_name || this.fileId(), bytes: buffer };
      if (inline) {
        this.popup.set({ name: file.name, detail: this.detail(metadata), file, problem: '' });
        if (fileKind(file.mime) === 'pdf' && !this.pdfHere) {
          this.waiting = { id: this.fileId(), sha256: hash };
          return;
        }
      } else if (mode === 'open') {
        const h = this.handle;
        this.handle = null;
        if (h) {
          h.deliver(file);
          this.shown.add(h.nonce);
        }
        this.notice.set(VIEWER_OPENED);
      } else {
        const url = URL.createObjectURL(bytes);
        this.urls.add(url);
        const a = document.createElement('a');
        a.href = url;
        a.download = (metadata.original_name || this.fileId()).replace(/[\\/]/g, '_');
        a.click();
        URL.revokeObjectURL(url);
        this.urls.delete(url);
      }
      this.done.set(true);
      this.inspected.emit({ id: this.fileId(), sha256: hash });
    } catch (error) {
      if (epoch === this.epoch && (error as Error)?.name !== 'AbortError') {
        this.handle?.fail();
        this.handle = null;
        this.notice.set('');
        if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
          for (const n of this.shown) this.viewer.revoke(n, 'access');
          this.shown.clear();
        }
        this.error.set(damageError(error));
        if (inline) this.popup.update((p) => p && { ...p, file: null, problem: damageError(error) });
        this.failed.emit(error);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
}
