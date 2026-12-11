import { Component, DestroyRef, computed, effect, inject, input, output, signal } from '@angular/core';
import { AccessService } from '../../core/access';
import { OriginalViewer, ViewerHandle } from '../../core/original-viewer';
import { ApiError, describeError } from '../../core/api-client';
import { CommandApi, CommandEvidence, CommandUploaded } from '../../core/command-api';
import { fileSize, fileType } from '../../core/files-api';
@Component({
  selector: 'app-command-original',
  template: `<article class="member stack"><p>{{metadata()?.original_name||'Original file'}} · @if(metadata();as m){{{type(m.mime)}} · {{size(m.size)}}}@else{File details load when you open it}</p><p>Your access is checked each time you open the file. No public link is made.</p>@if(!available()){<p class="note warn">The original file was not available last time. Open or Download checks your access and the file again. You can still request a correction.</p>}@if(pendingAttachment()){<p>Uploaded original is not yet attached to this saved incident. Save the draft before inspecting through its authenticated evidence route.</p>}@else{<div class="wrap"><button type="button" class="btn" [disabled]="busy()" (click)="inspect('open')">Open {{legacy()?'older-app copy':'original'}} {{metadata()?.original_name||'file'}} ({{context()}})</button><button type="button" class="btn" [disabled]="busy()" (click)="inspect('download')">Download {{legacy()?'older-app copy':'original'}} {{metadata()?.original_name||'file'}} ({{context()}})</button></div>}@if(busy()){<p role="status" aria-busy="true">Fetching and checking original bytes…</p>}@if(error()){<p class="note bad" role="alert">{{error()}}</p>}@if(notice()){<p class="note" role="status">{{notice()}}</p>}@if(done()){<p class="note" role="status">{{doneText()}}</p>}</article>`,
  styleUrls: ['../vulnerability.css', '../command.css'],
})
export class CommandOriginal {
  readonly incident = input.required<string>();
  readonly fileId = input.required<string>();
  readonly context = input.required<string>();
  readonly metadata = input<CommandEvidence | CommandUploaded | null>(null);
  /** What the person does next once the file is opened (the closure review's tick), or '' when nothing follows. */
  readonly next = input('');
  /**
   * E2E (11 Dec 2026): the note after opening, in plain words: the file was opened and matches the one uploaded, an
   * older-app copy is said to be a copy, and the next step is named ("confirming your review is a separate step" was not).
   */
  readonly doneText = computed(() =>
    [
      this.legacy()
        ? 'File opened and checked. It is the older app’s copy, not the original.'
        : 'File opened and checked: it is the file that was uploaded.',
      this.next(),
    ]
      .filter(Boolean)
      .join(' '),
  );
  readonly inspected = output<{ id: string; sha256: string }>();
  readonly failed = output<unknown>();
  readonly busy = signal(true);
  readonly error = signal('');
  readonly done = signal(false);
  readonly api = inject(CommandApi);
  /** E2E (10 Dec 2026): "JPEG image · 1.2 MB", not the MIME type and a count of bytes. */
  readonly type = fileType;
  readonly size = fileSize;
  readonly access = inject(AccessService);
  private epoch = 0;
  private controller: AbortController | null = null;
  private urls = new Set<string>();
  readonly notice = signal('');
  private readonly viewer = inject(OriginalViewer);
  /** The viewer tab opened by the current Open press, until its checked bytes are handed over. */ private handle: ViewerHandle | null =
    null;
  /** Viewer tabs this page gave bytes to: closed if this record later refuses this person. */ private readonly shown = new Set<string>();
  readonly legacy = computed(() => {
    const m = this.metadata();
    return !!m && 'representation' in m && m.representation === 'legacy_normalized_copy';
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
      this.incident();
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
    this.notice.set('');
    this.busy.set(false);
  }
  async inspect(mode: 'open' | 'download') {
    if (this.busy() || this.pendingAttachment()) return;
    this.release();
    const epoch = this.epoch;
    this.controller = new AbortController();
    if (mode === 'open') {
      this.handle = this.viewer.open();
      this.notice.set('Opening in a new tab. The original shows there once its bytes are checked.');
    }
    this.busy.set(true);
    this.error.set('');
    this.done.set(false);
    try {
      const metadata = await this.api.metadata(this.fileId(), this.controller.signal);
      const bytes = await this.api.raw(this.incident(), this.fileId(), this.controller.signal);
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
      if (mode === 'open') {
        const h = this.handle;
        this.handle = null;
        if (h) {
          h.deliver({ mime: metadata.mime, name: metadata.original_name || this.fileId(), bytes: buffer });
          this.shown.add(h.nonce);
        }
        this.notice.set(
          'Opened in a new tab without this session. That tab clears itself when you sign out, your access changes or this portal is closed. If no tab opened, allow pop-ups for this site, or use Download.',
        );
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
        this.error.set(describeError(error));
        this.failed.emit(error);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
}
