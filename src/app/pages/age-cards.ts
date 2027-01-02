import { Component, computed, input } from '@angular/core';
import { Icon } from '../core/ui';

/** One age group on a card: its words, how tall its figure stands, and the counts as they may be shown. */
export interface AgeCard {
  key: string;
  name: string;
  ages: string;
  /** The figure's height: the older the group, the taller. */
  tall: number;
  /** The figure carries a cane. */
  senior?: boolean;
  /** The people in the group, as the server lets it be shown: "12", "<5", "12–20" or "hidden". */
  n: string;
  /** The same for each sex; left out where the figures do not split by sex. */
  male?: string;
  female?: string;
  /** More about the group, such as "2 not stated". */
  extra?: string[];
  /** People no group holds (no birth date): the yellow card, once there is anyone. */
  out?: boolean;
}
/** The total over the cards, with the male and female bar when both are exact. */
export interface AgeTotal {
  n: string;
  /** The words beside the number, on one or two lines. */
  words: [string, string?];
  male?: string;
  female?: string;
}
/** A count the server protects comes as this word; the card shows a dash, never a 0. */
const HIDDEN = 'hidden';
const exact = (v: string | undefined) => (v !== undefined && /^[\d,]+$/.test(v) ? Number(v.replace(/,/g, '')) : null);

/**
 * People by age group as cards (Kim, 16 and 18 Dec 2026): the total with a male and female bar, then one card per group
 * with a figure that grows with age. An empty group keeps its card with a 0, people without a birth date get the yellow
 * card, and a protected count reads as the server sends it. Used by File preview, Population Summary, the Residents and
 * Tulong overviews and the household page (`compact`: two short cards to a row).
 */
@Component({
  selector: 'app-age-cards',
  imports: [Icon],
  host: { '[class.compact]': 'compact()', '[style.--cols]': 'cols() || cards().length', '[style.--few]': 'cols() || 3' },
  template: `
    @if (total(); as t) {
      <div class="who">
        <p class="total"><b>{{ t.n }}</b><span>{{ t.words[0] }}@if (t.words[1]) { <br />{{ t.words[1] }} }</span></p>
        @if (split(); as s) {
          <div class="split">
            <p><span class="m">Male {{ t.male }}</span><span class="f">Female {{ t.female }}</span></p>
            @if (s.male !== null && s.female !== null) {
              <div class="bar" aria-hidden="true">@if (s.male) { <i class="m" [style.flex-grow]="s.male"></i> }@if (s.female) { <i class="f" [style.flex-grow]="s.female"></i> }</div>
            }
          </div>
        } @else if (why()) {
          <p class="hid" role="status"><app-icon name="lock" [size]="18" />{{ why() }}</p>
        }
      </div>
    }
    <ul class="ages" [class.row]="!cols()" [class.odd]="!cols() && cards().length === 7" [attr.aria-label]="name()">
      @for (g of cards(); track g.key) {
        <li [class.none]="g.n === '0' || g.n === hidden" [class.out]="g.out && g.n !== '0' && g.n !== hidden">
          <b class="n" [class.long]="g.n.length > 4 && g.n !== hidden">@if (g.n === hidden) { <span aria-hidden="true">–</span><span class="sr-only">Hidden</span> } @else { {{ g.n }} }</b>
          @if (g.out) { <app-icon class="fig" name="alert" [size]="20" /> } @else {
            <svg class="fig" [attr.viewBox]="g.senior ? '0 0 30 36' : '4 0 16 36'" [attr.height]="g.tall" aria-hidden="true"><circle cx="12" cy="6" r="5" /><path d="M5 17a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v8h-3v10H8V25H5z" />@if (g.senior) { <path class="cane" d="M22 35V21a2.5 2.5 0 0 1 5 0" /> }</svg>
          }
          <span class="g">{{ g.name }} @if (g.ages) { <small>{{ g.ages }}</small> }</span>
          @if (pills(g).length) {
            <span class="mf">@for (p of pills(g); track p.text) { <span [class]="p.tone">@if (p.short) { <span aria-hidden="true">{{ p.short }}</span><span class="sr-only">{{ p.text }}</span> } @else { {{ p.text }} }</span> }</span>
          }
        </li>
      }
    </ul>
    @if (safe() && (!total() || split())) { <p class="safe" role="status"><app-icon name="lock" [size]="18" />{{ safe() }}</p> }
  `,
  styles: `
    :host { container-type: inline-size; display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; width: 100%; }
    .who { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3) var(--s-6); }
    .total { margin: 0; display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); line-height: 1.3; color: var(--text); }
    .total b { font-size: var(--fs-4xl); line-height: 1; font-weight: 700; color: var(--ink); }
    .split { flex: 1 1 11rem; min-width: 0; }
    .split p { margin: 0 0 var(--s-1); display: flex; justify-content: space-between; gap: var(--s-3); font-size: var(--fs-md); font-weight: 600; }
    .split p .m { color: var(--brand-700); } .split p .f { color: var(--purple-700); }
    .bar { display: flex; gap: var(--s-0); height: 12px; border-radius: var(--r-pill); overflow: hidden; }
    .bar i { flex: 0 1 0; min-width: 4px; } .bar .m { background: var(--brand); } .bar .f { background: var(--purple); }
    /* In the place of the male and female bar when the server protects the counts: why it is not there (30 Dec 2026). */
    .hid { flex: 1 1 16rem; margin: 0; padding: var(--s-2) var(--s-4); display: flex; align-items: center; gap: var(--s-2); border-radius: var(--r-md); background: var(--paper); font-size: var(--fs-sm); color: var(--text); } .hid app-icon { flex: none; color: var(--muted); }
    .ages { flex: 1 0 auto; list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(max(8rem, (100% - (var(--few) - 1) * var(--s-2)) / var(--few)), 1fr)); gap: var(--s-2); }
    .ages li { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-content: start; padding: var(--s-3); border: 1px solid var(--brand-100); border-radius: var(--r-md); background: var(--brand-wash); }
    .n { font-size: var(--fs-3xl); line-height: 1.2; font-weight: 700; color: var(--ink); } .n.long { font-size: var(--fs-lg); align-self: center; white-space: nowrap; }
    .fig { align-self: end; fill: currentColor; color: var(--slate); } .cane { fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; }
    app-icon.fig { align-self: center; fill: none; }
    .g { grid-column: 1 / -1; margin-top: var(--s-1); font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .g small { display: block; font-size: var(--fs-xs); font-weight: 400; line-height: 1.5; color: var(--muted); }
    .mf { grid-column: 1 / -1; margin-top: var(--s-2); display: flex; flex-wrap: wrap; gap: var(--s-1); }
    /* Long words ("1 prefers not to say", 2 Jan 2027) take a second line: held on one, they ran over the figure beside them. */
    .mf > span { padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); color: var(--muted); font-size: var(--fs-xs); font-weight: 500; }
    .mf > .m { background: var(--brand-100); color: var(--brand-700); } .mf > .f { background: color-mix(in srgb, var(--purple) 16%, var(--white)); color: var(--purple-700); }
    .ages .none { border-style: dashed; border-color: var(--line); background: var(--white); } .none .n, .none .g { color: var(--muted); font-weight: 500; } .none .fig { opacity: 0.4; }
    .ages .out { border-color: var(--gold-300); background: var(--gold-50); } .out .n, .out .g, .out .g small, .out .fig { color: var(--gold-800); } .out .mf > span { background: var(--white); color: var(--gold-800); }
    .safe { margin: 0; display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--text); } .safe app-icon { flex: none; }
    .ages.odd li:last-child { grid-column: 1 / -1; }
    @container (min-width: 42rem) {
      .ages { grid-template-columns: repeat(var(--cols), minmax(0, 1fr)); } .ages.odd li:last-child { grid-column: auto; }
      .ages.row li { padding-inline: var(--s-2); } .ages.row .mf { flex-direction: column; align-items: flex-start; }
    }
    :host(.compact) .ages { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    :host(.compact) .ages li { grid-template-columns: auto minmax(0, 1fr) auto; grid-template-rows: auto auto; align-content: center; align-items: center; column-gap: var(--s-2); padding: var(--s-2) var(--s-3); }
    :host(.compact) .ages li:last-child:nth-child(odd) { grid-column: 1 / -1; }
    :host(.compact) .n { font-size: var(--fs-2xl); line-height: 1.15; } :host(.compact) .n.long { font-size: var(--fs-md); }
    :host(.compact) .fig { grid-row: 1; grid-column: 3; align-self: center; }
    :host(.compact) .mf { grid-row: 1; grid-column: 2; margin: 0; }
    :host(.compact) .g { grid-row: 2; grid-column: 1 / -1; margin: var(--s-0) 0 0; font-size: var(--fs-sm); } :host(.compact) .g small { display: inline; margin-left: var(--s-1); }
  `,
})
export class AgeCards {
  readonly cards = input.required<AgeCard[]>();
  readonly total = input<AgeTotal | null>(null);
  readonly name = input('People by age group');
  /** Cards to a row on a wide card; all of them in one row when left out. */
  readonly cols = input(0);
  readonly compact = input(false);
  /** Why the counts are hidden, in one line: beside the total, or under the cards when that place is taken or there is no total. */
  readonly safe = input('');
  protected readonly hidden = HIDDEN;
  protected readonly why = computed(
    () =>
      this.safe() ||
      ([this.total()?.male, this.total()?.female].includes(HIDDEN)
        ? 'Male and female counts are hidden: too few people to show them safely.'
        : ''),
  );
  protected readonly split = computed(() => {
    const t = this.total();
    if (!t || t.male === undefined || t.female === undefined || t.male === HIDDEN || t.female === HIDDEN) return null;
    const male = exact(t.male),
      female = exact(t.female);
    return male === 0 && female === 0 ? null : { male, female };
  });
  protected pills(g: AgeCard): { text: string; tone: string; short?: string }[] {
    const small = this.compact();
    if (g.n === '0') return small ? [] : [{ text: 'No one', tone: '' }];
    if (g.n === HIDDEN) return small ? [] : [{ text: 'Hidden', tone: '' }];
    const more = (g.extra ?? []).map((text) => ({ text, tone: '' }));
    if (g.male === undefined || g.female === undefined) return more;
    if (g.male === HIDDEN && g.female === HIDDEN) return [{ text: 'Too few', tone: '' }, ...more];
    // No one's sex is on record: two zeros would say nothing beside "6 no sex".
    if (g.male === '0' && g.female === '0') return more;
    const one = (v: string, word: string, tone: string) => ({
      text: v === HIDDEN ? word + ' hidden' : v + ' ' + word,
      tone: v === '0' || v === HIDDEN ? '' : tone,
      ...(small && v !== HIDDEN ? { short: word[0].toUpperCase() + ' ' + v } : {}),
    });
    return [one(g.male, 'male', 'm'), one(g.female, 'female', 'f'), ...more];
  }
}
