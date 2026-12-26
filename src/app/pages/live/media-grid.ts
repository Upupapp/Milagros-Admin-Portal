import { Component, computed, input, output } from '@angular/core';
import { Icon } from '../../core/ui';
import { ContentThumb } from './content-thumb';

/** A photo or video of a Balita post, as the grid needs it. */
export interface GridItem {
  id: string;
  video?: boolean;
  /** The video's file name. */
  name?: string;
  /** The video's link, when its first frame may be shown. */
  src?: string;
}
/** Tiles shown at most; the last one says "+N" for the rest. */
export const GRID_MAX = 5;

/**
 * The photos and videos of a post, laid out as Facebook lays out landscape photos (Kim, 27 Dec 2026): one wide; two
 * stacked; one wide over two; one wide over three; or two on the left and three on the right, with "+N" on the last.
 * The app draws the same grid (post_card.dart, BalitaPhotoGrid). With `opens` each tile is a button.
 */
@Component({
  selector: 'app-media-grid',
  imports: [ContentThumb, Icon],
  template: `
    <span [class]="'mg n' + shown().length">
      @for (m of shown(); track m.id; let i = $index) {
        @if (opens()) {
          <button type="button" class="mt" [attr.aria-label]="label(m, i)" (click)="open.emit(i)">
            @if (m.video) { @if (m.src) { <video preload="metadata" muted tabindex="-1" [src]="m.src"></video> } <span class="play" aria-hidden="true"><app-icon name="play" [size]="20" /></span> }
            @else { <app-content-thumb [fileId]="m.id" ratio="auto" [big]="true" /> }
            @if (i === shown().length - 1 && more()) { <span class="mmore">+{{ more() }}</span> }
          </button>
        } @else {
          <span class="mt">
            @if (m.video) { <span class="play"><app-icon name="play" [size]="16" /></span> } @else { <app-content-thumb [fileId]="m.id" ratio="auto" /> }
            @if (i === shown().length - 1 && more()) { <span class="mmore">+{{ more() }}</span> }
          </span>
        }
      }
    </span>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .mg { display: grid; gap: var(--s-1); grid-template-columns: minmax(0, 1fr); }
    .mt { position: relative; display: block; min-width: 0; min-height: 0; padding: 0; border: 0; border-radius: var(--r-photo); overflow: hidden; background: var(--ink); aspect-ratio: 1; }
    button.mt { cursor: pointer; font: inherit; } button.mt:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    .mt app-content-thumb { position: absolute; inset: 0; height: 100%; border: 0; border-radius: 0; }
    .mt video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
    .play { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); display: grid; place-items: center; width: min(var(--ctl-lg), 60%); aspect-ratio: 1; border-radius: 50%; background: rgb(15 23 42 / 0.55); box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.5); color: var(--white); }
    .mmore { position: absolute; inset: 0; display: grid; place-items: center; background: rgb(15 23 42 / 0.6); color: var(--white); font-size: var(--fs-2xl); font-weight: 600; }
    .n1 .mt { aspect-ratio: 16 / 9; } .n2 .mt { aspect-ratio: 2; }
    .n3 { grid-template-columns: repeat(2, minmax(0, 1fr)); } .n3 .mt:first-child { grid-column: 1 / -1; aspect-ratio: 2; }
    .n4 { grid-template-columns: repeat(3, minmax(0, 1fr)); } .n4 .mt:first-child { grid-column: 1 / -1; aspect-ratio: 3 / 2; }
    .n5 { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: repeat(6, minmax(0, 1fr)); aspect-ratio: 1; }
    .n5 .mt { grid-column: 2; grid-row: span 2; aspect-ratio: auto; } .n5 .mt:nth-child(-n + 2) { grid-column: 1; grid-row: 1 / 4; } .n5 .mt:nth-child(2) { grid-row: 4 / 7; }
    .n5 .mt:nth-child(3) { grid-row: 1 / 3; } .n5 .mt:nth-child(4) { grid-row: 3 / 5; } .n5 .mt:nth-child(5) { grid-row: 5 / 7; }
  `,
})
export class MediaGrid {
  readonly items = input<readonly GridItem[]>([]);
  readonly opens = input(false);
  /** The place of the tile that was pressed. */
  readonly open = output<number>();
  protected readonly shown = computed(() => this.items().slice(0, GRID_MAX));
  protected readonly more = computed(() => this.items().length - this.shown().length);
  protected label(m: GridItem, i: number) {
    const all = this.items().length,
      rest = i === GRID_MAX - 1 && this.more() ? ', and ' + this.more() + ' more' : '';
    return 'Open ' + (m.video ? 'video' : 'photo') + (all > 1 ? ' ' + (i + 1) + ' of ' + all : '') + rest;
  }
}
