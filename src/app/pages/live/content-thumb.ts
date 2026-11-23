import { Component, effect, inject, input, output, signal } from '@angular/core';
import { ContentImages } from '../../core/content-image';

/**
 * A picture at its app ratio (16:9 banner, poster, phone), or a placeholder at the same ratio when there is no
 * picture yet or it cannot be loaded ("Image not available yet"; "No image yet" in the small list thumbnails).
 * With `builtIn` (QA-03 L4), a slot with no uploaded picture shows the LGU photo the app itself shows there,
 * marked "Built-in picture", so the portal and the app agree.
 */
@Component({
  selector: 'app-content-thumb',
  host: { '[style.aspect-ratio]': 'ratio()', '[class.big]': 'big()' },
  template: `
    @if (src()) {
      <img [src]="src()" [alt]="alt()" loading="lazy" (error)="failed()" />
    } @else if (!fileId() && builtIn()) {
      <img [src]="builtIn()" [alt]="alt()" title="Built-in picture: the app shows it until one is uploaded" loading="lazy" />
      @if (big()) { <span class="tag">Built-in picture</span> }
    } @else {
      <span class="none" [attr.title]="loading() ? null : 'Image not available yet'">{{ loading() ? 'Loading…' : big() ? 'Image not available yet' : 'No image yet' }}</span>
    }
  `,
  styles: `
    :host { position: relative; display: flex; align-items: center; justify-content: center; overflow: hidden; width: 100%; border-radius: var(--r-sm); background: var(--paper); border: 1px dashed #cbd5e1; }
    :host(.big) { border-radius: var(--r-md); }
    img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .tag { position: absolute; left: var(--s-1); bottom: var(--s-1); padding: 0 var(--s-1); border-radius: var(--r-pill); background: var(--white); color: var(--ink); font-size: var(--fs-xs); line-height: 1.45; }
    .none { padding: var(--s-1); text-align: center; font-size: var(--fs-xs); color: var(--muted); line-height: 1.3; }
    /* A list thumbnail is 96 px wide: the words stay on one line instead of showing only "image" (event pictures are optional). */
    :host(:not(.big)) .none { padding: 0 var(--s-1); font-size: var(--fs-3xs); white-space: nowrap; }
  `,
})
export class ContentThumb {
  private readonly images = inject(ContentImages);
  readonly fileId = input<string | null>(null);
  readonly ratio = input('16 / 9');
  readonly alt = input('');
  readonly big = input(false);
  /** The app's own picture for this slot (a bundled LGU photo), shown when nothing was uploaded. */
  readonly builtIn = input<string | null>(null);
  /** When a signed URL stops working (v1.1.3 `expires_at`). */
  readonly expiresAt = input<string | null>(null);
  /** The URL has expired or failed to load: the parent fetches the item again for fresh links. */
  readonly stale = output<void>();
  private warned = '';
  protected readonly src = signal('');
  protected readonly loading = signal(false);

  constructor() {
    effect(() => {
      const id = this.fileId();
      const until = this.expiresAt();
      this.src.set('');
      if (!id) return;
      if (until && Date.parse(until) <= Date.now() + 5_000) {
        this.ask(id);
        return;
      }
      this.loading.set(true);
      this.images
        .url(id)
        .then((u) => (this.fileId() === id ? this.src.set(u) : undefined))
        .catch(() => this.src.set(''))
        .finally(() => this.loading.set(false));
    });
  }

  /** A link that fails (usually expired) is signed again once; if that fails too, the parent reloads the item. */
  private retried = '';
  protected failed() {
    this.src.set('');
    const id = this.fileId();
    if (!id) return;
    if (this.retried !== id) {
      this.retried = id;
      this.images.forget(id);
      void this.images
        .url(id)
        .then((u) => (this.fileId() === id ? this.src.set(u) : undefined))
        .catch(() => this.ask(id));
      return;
    }
    this.ask(id);
  }

  /** Once per link: ask the parent for a fresh copy of the item. */
  private ask(id: string) {
    if (this.warned === id) return;
    this.warned = id;
    this.stale.emit();
  }
}
