import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtDate } from '../core/dates';
import { Card } from '../core/page-config';
import { Icon, toneOf } from '../core/ui';

/** The cards of a list page (Balita posts, events, banners, officials), in the order residents see them. */
@Component({
  selector: 'app-card-grid',
  imports: [Icon, RouterLink],
  template: `
    <section class="cards" [attr.aria-label]="label()">
      @for (c of cards(); track $index; let i = $index) {
        <article class="tile rise lift d2">
          @if (c.img) { <div class="zoom"><img [src]="c.img" [alt]="c.alt ?? ''" loading="lazy" /></div> }
          <div class="stack" style="gap: var(--s-2); padding: var(--s-3)">
            <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
              @if (c.tag) { <span class="pill plain tone-blue" style="font-weight: 400">{{ c.tag }}</span> }
              @if (c.status) { <span class="pill" [class]="'pill tone-' + tone(c.status)">{{ c.status }}</span> }
            </div>
            <h2 style="font-size: var(--fs-md); font-weight: 500; line-height: 1.4">{{ c.title }}</h2>
            @if (c.sub) { <span style="font-size: var(--fs-sm); color: var(--slate)">{{ c.sub }}</span> }
            @if (c.extra?.['date']) { <span class="when"><app-icon name="calendar" [size]="14" />{{ dateOf(c) }}</span> }
            @if (c.extra?.['body']) { <p class="body">{{ c.extra?.['body'] }}</p> }
            @for (line of c.lines ?? []; track $index; let first = $first) {
              <span [style.font-weight]="first ? 500 : 400" [style.color]="first ? 'var(--ink)' : 'var(--slate)'" style="font-size: var(--fs-sm)">{{ line }}</span>
            }
            @if (previewBase(); as base) { <a class="btn small" style="align-self: flex-start" [routerLink]="base.concat(c.title)">Preview in the app</a> }
            @if (canWrite()) {
              <div class="wrap" style="gap: var(--s-2)">
                <button type="button" class="btn small" (click)="edit.emit(i)">{{ editLabel() }}</button>
                <button type="button" class="btn small" [disabled]="i === 0" (click)="move.emit({ i, by: -1 })" [attr.aria-label]="'Move ' + c.title + ' earlier'">Earlier</button>
                <button type="button" class="btn small" [disabled]="i === cards().length - 1" (click)="move.emit({ i, by: 1 })" [attr.aria-label]="'Move ' + c.title + ' later'">Later</button>
              </div>
            }
          </div>
        </article>
      }
    </section>
  `,
  styles: `
    :host { display: contents; }
    .when { display: flex; align-items: center; gap: var(--s-1); font-size: var(--fs-sm); color: var(--blue-800); } .body { font-size: var(--fs-sm); line-height: 1.5; color: var(--slate); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--s-3); }
    .tile { display: flex; flex-direction: column; border-radius: var(--radius); background: var(--white); border: 1px solid var(--line); overflow: hidden; }
    .tile .zoom { aspect-ratio: 16 / 9; } .tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
  `,
})
export class CardGrid {
  readonly cards = input.required<Card[]>();
  readonly label = input('');
  readonly editLabel = input('Edit');
  readonly canWrite = input(false);
  /** The route a card's preview hangs from; null where cards have no preview. */
  readonly previewBase = input<string[] | null>(null);
  readonly edit = output<number>();
  readonly move = output<{ i: number; by: number }>();

  protected dateOf(c: Card) {
    const e = c.extra ?? {};
    return fmtDate(e['date']) + (e['time'] ? ', ' + e['time'] : '');
  }

  protected tone = (v: string) => toneOf(v);
}
