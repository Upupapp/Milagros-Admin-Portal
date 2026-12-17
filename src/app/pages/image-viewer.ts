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
import { DomSanitizer } from '@angular/platform-browser';
import { AccessService } from '../core/access';
import { fileKind } from '../core/files-api';
import { OriginalFile, accessKey } from '../core/original-viewer';
import { Icon } from '../core/ui';

let nextId = 0;

/**
 * Whether this browser can show a PDF inside a page. Phones often cannot: Android has no viewer, and iPhone and iPad
 * show only the first page there.
 */
export function showsPdf(nav: Pick<Navigator, 'pdfViewerEnabled' | 'userAgent' | 'maxTouchPoints'> = navigator) {
  const ios = /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
  return nav.pdfViewerEnabled === true && !ios;
}

/** What a page keeps while its image pop-up is open: the checked bytes once they are read, or why they could not be. */
export interface ImagePopup {
  name: string;
  detail: string;
  file: OriginalFile | null;
  problem: string;
}

/**
 * An image staff open, large, in a pop-up on the page that opened it (tester, 14 Dec 2026: "when opening the closure
 * image or any other image please just have a pop up, dont open another tab"). Render it in an `@if` while it is open,
 * as `<app-file-preview>` and `<app-action-dialog>` are, and close it on `(closed)`.
 *
 * Give it `file`, bytes the caller has already checked (mime, size, digest): the dialog makes their object URL and
 * revokes it when it closes, when the file changes, on sign-out and on any change of the person's access (the same
 * {@link accessKey} that closes the original viewer tabs). Or give it `src` and `mime`, a URL the caller keeps (a
 * sample-data file's), which it never revokes. With neither, the file is still being read: it says so.
 *
 * A PDF is shown in the pop-up when `embed` is set (owner, 18 Dec 2026: a chosen file previews in a pop-up), which a page
 * sets only where {@link showsPdf}. Else it says the PDF opens in its own tab, with a button when `tab` is set
 * (`(openTab)`, a fresh press, so the new tab is not blocked). Any other type can only be downloaded. Escape, Close and a press on the backdrop close it,
 * Tab stays inside, the page behind does not scroll, and focus goes back to `opener` (else to what had it).
 */
@Component({
  selector: 'app-image-viewer',
  imports: [Icon],
  host: { '(document:keydown)': 'onKey($event)', '[class.window]': 'compact()', '[class.tall]': "kind() === 'pdf'" },
  template: `
    <div class="scrim" (click)="close()"></div>
    <div #box class="box" role="dialog" aria-modal="true" [attr.aria-labelledby]="uid + '-t'" [attr.aria-describedby]="detail() ? uid + '-d' : null">
      <div class="top">
        <div class="title">
          <h2 [id]="uid + '-t'">{{ name() }}</h2>
          @if (detail()) { <span class="detail" [id]="uid + '-d'">{{ detail() }}</span> }
        </div>
        @if (download() && url(); as u) { <a class="btn" [href]="u" [download]="saveName()"><app-icon name="download" [size]="16" />Download</a> }
        <button #closer type="button" class="round" aria-label="Close" (click)="close()"><app-icon name="close" [size]="16" /></button>
      </div>
      <div class="stage">
        @if (problem()) {
          <div class="say" role="alert"><app-icon name="alert" [size]="32" /><p>{{ problem() }}</p></div>
        } @else if (!url()) {
          <p class="say" role="status">Checking the file…</p>
        } @else if (kind() === 'image') {
          <img [src]="url()" [alt]="alt()" />
        } @else if (frame(); as src) {
          <iframe [src]="src" [title]="name()"></iframe>
        } @else if (kind() === 'pdf' && tab()) {
          <div class="say">
            <app-icon name="doc" [size]="32" />
            <p>This PDF opens in its own tab.</p>
            <button type="button" class="btn light" (click)="openTab.emit()">Open PDF in a new tab</button>
          </div>
        } @else {
          <div class="say">
            <app-icon [name]="download() ? 'download' : 'doc'" [size]="32" />
            <p>{{ download() ? 'This file type cannot be shown here. Download it to open it.' : 'This file type cannot be shown here.' }}</p>
          </div>
        }
      </div>
    </div>
  `,
  styles: `
    :host { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: var(--s-4); }
    .scrim { position: absolute; inset: 0; background: var(--brand-veil); }
    .box { position: relative; display: flex; flex-direction: column; width: min(1200px, 100%); height: 100%; border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow-card-on-brand); overflow: hidden; color: var(--ink); }
    .top { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-3) var(--s-4) var(--s-3) var(--s-5); border-bottom: 1px solid var(--line); }
    .title { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .detail { font-size: var(--fs-xs); color: var(--muted); overflow-wrap: anywhere; }
    .top .btn { flex: none; }
    .round { flex: none; width: var(--ctl); height: var(--ctl); border-radius: 50%; border: 1px solid var(--line); background: var(--white); color: var(--ink); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
    .stage { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; padding: var(--s-4); background: var(--brand-900); color: var(--white); }
    :host(.window) .box { width: min(860px, 100%); height: min(680px, 100%); } :host(.window.tall) .box { height: 100%; }
    .stage iframe { flex: 1; align-self: stretch; min-width: 0; border: 0; background: var(--white); }
    .stage img { display: block; width: 100%; height: 100%; object-fit: contain; }
    .say { display: flex; flex-direction: column; align-items: center; gap: var(--s-3); max-width: 420px; margin: 0; text-align: center; font-size: var(--fs-md); color: var(--brand-100); }
    .say p { margin: 0; }
    @media (max-width: 560px) {
      :host { padding: var(--s-2); }
      .top { flex-wrap: wrap; padding: var(--s-3); }
      .title { flex-basis: calc(100% - var(--ctl) - var(--s-3)); }
      .top .btn { order: 3; }
      .stage { padding: var(--s-2); }
    }
  `,
})
export class ImageViewer implements AfterViewInit {
  private readonly access = inject(AccessService);
  /** The file's name: the dialog's title. */
  readonly name = input.required<string>();
  /** A line under the name, e.g. "Closure proof · JPEG image · 1.2 MB". */
  readonly detail = input('');
  /** Checked bytes to show; the dialog owns their object URL. Null while they are read. */
  readonly file = input<OriginalFile | null>(null);
  /** Or a URL the caller keeps, with its type. */
  readonly src = input<string | null>(null);
  readonly mime = input('');
  /** Why the file cannot be shown (the caller's `describeError()`), instead of the file. */
  readonly problem = input('');
  /** A Download button next to Close, once there is a file. */
  readonly download = input(true);
  /** A PDF offers "Open PDF in a new tab" (`openTab`). */
  readonly tab = input(false);
  /** A PDF is shown here, in the pop-up, instead of in a tab. */
  readonly embed = input(false);
  /** A smaller window, so the page stays in view behind it. */
  readonly compact = input(false);
  /** Where focus goes back to on close (the button that opened it); else what had focus when it opened. */
  readonly opener = input<HTMLElement | null>(null);
  readonly closed = output<void>();
  readonly openTab = output<void>();

  protected readonly uid = 'image-viewer-' + ++nextId;
  /** The URL on show: the object URL of `file`, or `src`. */
  readonly url = signal<string | null>(null);
  protected readonly kind = computed(() => fileKind(this.file()?.mime ?? this.mime()));
  protected readonly alt = computed(() => (this.detail() ? this.name() + ' (' + this.detail() + ')' : this.name()));
  private readonly sanitizer = inject(DomSanitizer);
  /** The PDF's own URL, with the browser's page list closed. Only for checked bytes this dialog made the URL of, never a URL given by the page. */
  protected readonly frame = computed(() => {
    const u = this.url();
    return this.embed() && u && this.file() && this.kind() === 'pdf'
      ? this.sanitizer.bypassSecurityTrustResourceUrl(u + '#navpanes=0')
      : null;
  });
  /** The name a download is saved under: no folder separators. */
  protected readonly saveName = computed(() => (this.file()?.name || this.name()).replace(/[\\/]/g, '_'));

  private readonly box = viewChild<ElementRef<HTMLElement>>('box');
  private readonly closer = viewChild<ElementRef<HTMLButtonElement>>('closer');
  private readonly active = (typeof document !== 'undefined' ? document.activeElement : null) as HTMLElement | null;
  private owned: string | null = null;

  constructor() {
    const root = document.documentElement,
      overflow = root.style.overflow;
    root.style.overflow = 'hidden';
    effect(() => {
      const f = this.file(),
        src = this.src();
      untracked(() => {
        this.release();
        if (f) this.url.set((this.owned = URL.createObjectURL(new Blob([f.bytes], { type: f.mime }))));
        else this.url.set(src || null);
      });
    });
    // Sign-out and access changes close the image now, as they close the original viewer tabs.
    let before: string | undefined;
    effect(() => {
      const key = accessKey(this.access);
      untracked(() => {
        if (before !== undefined && key !== before) {
          this.release();
          this.closed.emit();
        }
        before = key;
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.release();
      root.style.overflow = overflow;
      const back = [this.opener(), this.active].find((e) => !!e && e.isConnected && e !== document.body);
      back?.focus();
    });
  }

  ngAfterViewInit() {
    this.closer()?.nativeElement.focus();
  }

  private release() {
    if (this.owned) URL.revokeObjectURL(this.owned);
    this.owned = null;
    this.url.set(null);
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
    if (e.key !== 'Tab') return;
    const box = this.box()?.nativeElement;
    if (!box) return;
    const items = Array.from(box.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], iframe, [tabindex]:not([tabindex="-1"])'));
    if (!items.length) return;
    const first = items[0],
      last = items[items.length - 1],
      active = document.activeElement as HTMLElement | null;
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
