import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtDate } from '../core/dates';
import { Card } from '../core/page-config';
import { Icon, toneOf } from '../core/ui';

/**
 * The original photos shipped in public/img must not be shown (Paul, Oct 4 2026): portraits come only from official
 * LGU files and every other picture will be a GPT-made replacement. The files stay in the repo; the seal is the only
 * picture from public/img the portal shows.
 */
export const RETIRED = /(^|\/)img\/(hero|banner1|banner2|banner3|park|pagdangan|parish|coast|mayor|vice_mayor)\.jpg$/;
const PORTRAIT = /(^|\/)img\/(mayor|vice_mayor)\.jpg$/;
/** A picture the portal may show: anything except the retired originals. */
export const photoAllowed = (src: string | null | undefined) => !!src && !RETIRED.test(src);

/** "Hon. Oscar P. Alba, Jr." -> "OA": titles, middle initials and suffixes are skipped. */
export function initialsOf(name: string): string {
  const words = name.replace(/,.*$/, '').split(/\s+/).filter((w) => w && !/^(hon|engr|dr|atty|mr|mrs|ms)\.?$/i.test(w) && !/^[A-Z]\.$/.test(w));
  const pick = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return pick.map((w) => w[0]!.toUpperCase()).join('') || '?';
}

/** The cards of a list page (Balita posts, events, banners, officials), in the order residents see them. */
@Component({
  selector: 'app-card-grid',
  imports: [Icon, RouterLink],
  template: `
    <section class="cards" [attr.aria-label]="label()">
      @for (c of cards(); track $index; let i = $index) {
        <article class="tile rise lift d2">
          @if (shown(c); as src) { <div class="zoom"><img [src]="src" [alt]="c.alt ?? ''" loading="lazy" /></div> }
          @else if (c.img && !placeholderOf(c)) { <div class="none" role="img" [attr.aria-label]="'No image yet for ' + c.title"><span>No image yet</span></div> }
          @else if (placeholderOf(c) === 'person') { <div class="ph" role="img" [attr.aria-label]="'No official portrait yet for ' + c.title"><span class="initials">{{ initials(c.title) }}</span></div> }
          @else if (placeholderOf(c) === 'people') { <div class="ph" role="img" [attr.aria-label]="'No official photo yet for ' + c.title"><app-icon name="users" [size]="32" /></div> }
          @else if (placeholderOf(c) === 'office') { <div class="ph" role="img" [attr.aria-label]="'No official logo yet for ' + c.title"><app-icon name="building" [size]="32" /></div> }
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
    .when { display: flex; align-items: center; gap: var(--s-1); font-size: var(--fs-sm); color: var(--brand-700); } .body { font-size: var(--fs-sm); line-height: 1.5; color: var(--slate); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--s-3); }
    .tile { display: flex; flex-direction: column; border-radius: var(--radius); background: var(--white); border: 1px solid var(--line); overflow: hidden; }
    .tile .zoom { aspect-ratio: 16 / 9; }
    .none { aspect-ratio: 16 / 9; display: flex; align-items: center; justify-content: center; background: var(--paper); border-bottom: 1px dashed #cbd5e1; } .none span { font-size: var(--fs-xs); color: var(--muted); }
    /* Directory placeholders sit shorter than 16:9 so names start higher (Ericson, A5). */
    .ph { aspect-ratio: 2 / 1; display: grid; place-items: center; background: var(--paper); color: var(--slate); }
    .initials { width: 64px; height: 64px; border-radius: 50%; display: grid; place-items: center; background: var(--white); border: 1px solid var(--line); font-size: var(--fs-lg); font-weight: 500; color: var(--ink); } .tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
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

  /** The card's picture, except retired ones (unofficial portraits stay in the repo but are never shown). */
  protected shown(c: Card): string | null {
    return c.img && !RETIRED.test(c.img) ? c.img : null;
  }
  /** Cards saved in the browser earlier may still name a retired portrait: show initials for those too. */
  protected placeholderOf(c: Card) {
    return c.placeholder ?? (c.img && PORTRAIT.test(c.img) ? 'person' : null);
  }
  protected initials(name: string) {
    return initialsOf(name);
  }

  protected dateOf(c: Card) {
    const e = c.extra ?? {};
    return fmtDate(e['date']) + (e['time'] ? ', ' + e['time'] : '');
  }

  protected tone = (v: string) => toneOf(v);
}
