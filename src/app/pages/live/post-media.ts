import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { ContentImages } from '../../core/content-image';
import { Icon } from '../../core/ui';
import { DialogKeys } from '../dialog';
import { GridItem, MediaGrid } from './media-grid';

/** One attachment of a Balita post, as the server keeps it. Videos and documents carry their name and size. */
export interface PostAttachment {
  file_id: string;
  type?: 'image' | 'video' | 'document';
  name?: string;
  size?: number;
}
/** "2.4 MB", or "85 KB" under 1 MB (never "0.0 MB"). */
export const sizeText = (bytes: number) =>
  bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + ' KB' : (bytes / (1024 * 1024)).toFixed(1) + ' MB';

/**
 * Everything attached to one post, as residents get it: the photos and videos in one grid, then the documents to open.
 * A tile opens large, with arrows to the others; a post's only video plays where it is.
 */
@Component({
  selector: 'app-post-media',
  imports: [MediaGrid, Icon, DialogKeys],
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    @if (onlyVideo(); as v) {
      @if (v.src) { <video class="solo" controls preload="metadata" [src]="v.src" [attr.aria-label]="v.name || 'Video'"></video> }
    } @else if (visuals().length) {
      <app-media-grid [items]="visuals()" [opens]="true" (open)="at.set($event)" />
    }
    @for (d of documents(); track d.file_id) {
      <a class="doc" [href]="urls()[d.file_id] || null" target="_blank" rel="noopener"><span class="dic" aria-hidden="true"><app-icon name="file" [size]="18" /></span><span class="dn"><b>{{ d.name || 'Document' }}</b>@if (d.size) { <span class="muted">{{ size(d.size) }}</span> }</span></a>
    }
    @if (large(); as m) {
      <div class="lveil" role="dialog" aria-modal="true" [attr.aria-label]="count()" appDialog (dismiss)="at.set(null)" (click)="$event.target === $event.currentTarget && at.set(null)">
        <span class="lcount" aria-live="polite">{{ count() }}</span>
        <button type="button" class="round close" aria-label="Close" (click)="at.set(null)"><app-icon name="close" [size]="18" /></button>
        @if (visuals().length > 1) { <button type="button" class="round prev" aria-label="Previous" (click)="step(-1)"><app-icon name="back" [size]="18" /></button> }
        @if (m.src) {
          @if (m.video) { <video controls autoplay [src]="m.src" [attr.aria-label]="m.name || 'Video'"></video> }
          @else { <img [src]="m.src" [alt]="count()" /> }
        } @else { <p role="status">Opening…</p> }
        @if (visuals().length > 1) { <button type="button" class="round next" aria-label="Next" (click)="step(1)"><app-icon name="chevron" [size]="18" /></button> }
      </div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; } :host:empty { display: none; }
    .solo { width: 100%; max-height: 24rem; border-radius: var(--r-md); background: var(--ink); }
    .doc { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); color: var(--ink); text-decoration: none; font-size: var(--fs-sm); } .doc:hover { background: var(--slate-50); }
    .dic { flex: none; display: grid; place-items: center; width: 36px; height: 36px; border-radius: var(--r-sm); background: var(--brand-50); color: var(--brand-700); }
    .dn { display: flex; flex-direction: column; min-width: 0; overflow-wrap: anywhere; } .dn b { font-weight: 500; }
    .lveil { position: fixed; inset: 0; z-index: 60; display: flex; align-items: center; justify-content: center; padding: var(--s-8) var(--s-4); background: rgb(15 23 42 / 0.92); color: var(--white); } .lveil:focus { outline: none; }
    .lveil img, .lveil video { max-width: 100%; max-height: 100%; border-radius: var(--r-sm); object-fit: contain; }
    .lcount { position: absolute; top: var(--s-4); left: 50%; transform: translateX(-50%); font-size: var(--fs-sm); font-weight: 500; white-space: nowrap; }
    .round { position: absolute; z-index: 1; display: grid; place-items: center; width: var(--ctl-lg); height: var(--ctl-lg); padding: 0; border: 0; border-radius: 50%; background: var(--white); color: var(--ink); cursor: pointer; } .round:focus-visible { outline: 2px solid var(--gold-300); outline-offset: 2px; }
    .close { top: var(--s-2); right: var(--s-3); } .prev, .next { top: 50%; transform: translateY(-50%); } .prev { left: var(--s-3); } .next { right: var(--s-3); }
  `,
})
export class PostMediaView {
  private readonly images = inject(ContentImages);
  readonly media = input<readonly PostAttachment[]>([]);
  protected readonly size = sizeText;
  private readonly photos = computed(() => this.media().filter((m) => (m.type ?? 'image') === 'image'));
  private readonly videos = computed(() => this.media().filter((m) => m.type === 'video'));
  protected readonly documents = computed(() => this.media().filter((m) => m.type === 'document'));
  /** Links to the files, by file. */
  protected readonly urls = signal<Record<string, string>>({});
  /** The photos, then the videos, as the app orders them. */
  protected readonly visuals = computed<GridItem[]>(() =>
    [...this.photos(), ...this.videos()].map((m) => ({
      id: m.file_id,
      video: m.type === 'video',
      name: m.name,
      src: this.urls()[m.file_id],
    })),
  );
  protected readonly onlyVideo = computed(() => {
    const v = this.visuals();
    return v.length === 1 && v[0].video ? v[0] : null;
  });
  /** The place of the photo or video shown large, or null. */
  protected readonly at = signal<number | null>(null);
  protected readonly large = computed(() => (this.at() === null ? null : (this.visuals()[this.at()!] ?? null)));
  protected readonly count = computed(
    () => (this.large()?.video ? 'Video ' : 'Photo ') + ((this.at() ?? 0) + 1) + ' of ' + this.visuals().length,
  );

  constructor() {
    effect(() => {
      for (const m of this.media())
        this.images.url(m.file_id).then(
          (url) => this.urls.update((all) => ({ ...all, [m.file_id]: url })),
          () => undefined,
        );
    });
  }

  protected step(by: number) {
    const n = this.visuals().length;
    this.at.update((i) => (i === null ? null : (i + by + n) % n));
  }
  protected onKey(e: KeyboardEvent) {
    if (this.at() === null || this.visuals().length < 2 || (e.target as HTMLElement)?.tagName === 'VIDEO') return;
    if (e.key === 'ArrowLeft') this.step(-1);
    else if (e.key === 'ArrowRight') this.step(1);
  }
}
