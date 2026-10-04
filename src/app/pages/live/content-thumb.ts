import { Component, effect, inject, input, signal } from '@angular/core';
import { ContentImages } from '../../core/content-image';

/**
 * A picture at its app ratio (16:9 banner, poster, phone), or a placeholder at the same ratio when there is no
 * picture yet or it cannot be loaded ("Image not available yet"; "No image yet" in the small list thumbnails).
 */
@Component({
  selector: 'app-content-thumb',
  host: { '[style.aspect-ratio]': 'ratio()', '[class.big]': 'big()' },
  template: `
    @if (src()) {
      <img [src]="src()" [alt]="alt()" loading="lazy" (error)="src.set('')" />
    } @else {
      <span class="none" [attr.title]="loading() ? null : 'Image not available yet'">{{ loading() ? 'Loading…' : big() ? 'Image not available yet' : 'No image yet' }}</span>
    }
  `,
  styles: `
    :host { display: flex; align-items: center; justify-content: center; overflow: hidden; width: 100%; border-radius: var(--r-sm); background: var(--paper); border: 1px dashed #cbd5e1; }
    :host(.big) { border-radius: var(--r-md); }
    img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .none { padding: var(--s-1); text-align: center; font-size: var(--fs-xs); color: var(--muted); line-height: 1.3; }
  `,
})
export class ContentThumb {
  private readonly images = inject(ContentImages);
  readonly fileId = input<string | null>(null);
  readonly ratio = input('16 / 9');
  readonly alt = input('');
  readonly big = input(false);
  protected readonly src = signal('');
  protected readonly loading = signal(false);

  constructor() {
    effect(() => {
      const id = this.fileId();
      this.src.set('');
      if (!id) return;
      this.loading.set(true);
      this.images
        .url(id)
        .then((u) => (this.fileId() === id ? this.src.set(u) : undefined))
        .catch(() => this.src.set(''))
        .finally(() => this.loading.set(false));
    });
  }
}
