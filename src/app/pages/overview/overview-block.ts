import { Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { InfoTip } from '../info-tip';
import { BlockState, Source, blockSentence } from '../../core/overview';

let nextId = 0;

/**
 * One overview block (OVERVIEW-SPEC §2, DB-02): a card with an h2 that reads its own source and shows one of seven
 * states. Only `ok` and `partial` show the body; a denied, unavailable, failed or loading block shows its sentence in
 * the same place, so the layout never changes by role and nothing reads as a 0.
 */
@Component({
  selector: 'app-overview-block',
  imports: [RouterLink, InfoTip],
  host: { '[class]': 'spanClass()', '[class.tight]': 'tight()' },
  template: `
    <section class="card blk" [attr.aria-labelledby]="id" [attr.aria-busy]="state() === 'loading' ? 'true' : null">
      <div class="head">
        <span class="hname"><h2 [id]="id">{{ heading() }}</h2>@if (info()) { <app-info [about]="heading()"><p>{{ info() }}</p></app-info> }</span>
        @if (state() === 'partial') { <span class="pill tone-gold">Partial data</span> }
        @if (state() === 'ok' || state() === 'partial') { @for (c of chips(); track c) { <span class="pill plain tone-slate">{{ c }}</span> } }
        <!-- GF-12: the boards' header extras (a legend, "View as table", a short caption at the right), only with figures. -->
        @if (aside() && (state() === 'ok' || state() === 'partial' || (state() === 'empty' && !bareEmpty()))) { <span class="aside">{{ aside() }}</span> }
        @if (state() === 'ok' || state() === 'partial' || (state() === 'empty' && !bareEmpty())) { <ng-content select="[head]" /> }
      </div>
      <!-- UX-22: the caption describes figures, so it shows only with them (or with the empty sentence). -->
      @if (caption() && (state() === 'ok' || state() === 'partial' || (state() === 'empty' && !bareEmpty()))) { <p class="muted">{{ caption() }}</p> }
      @switch (state()) {
        @case ('loading') { <p class="muted" role="status">Loading {{ lower() }}…</p> }
        @case ('error') {
          <p class="note bad" role="alert">{{ sentence() }}</p>
          <button type="button" class="btn small" (click)="retry.emit()">Try again</button>
        }
        @case ('denied') { <p class="say none" role="status">{{ sentence() }}</p> }
        @case ('unavailable') { <p class="say none" role="status">{{ sentence() }}</p> }
      }
      <!-- GF-12 (§8, decided 11 Nov 2026): an empty block draws the board's chart frame (axes, gridlines, zero marks) with its sentence inside it. -->
      <!-- UI review FE-10 (3 Dec 2026): a bare empty card says its empty sentence once, with its link, and no zero tiles or bars. -->
      @if (state() === 'empty' && bareEmpty()) {
        <p class="say none" role="status">{{ filteredOut() ? 'Your filters leave these out.' : emptyText() }}</p>
      } @else if (state() === 'ok' || state() === 'partial' || state() === 'empty') {
        <div class="body" [class.empty]="state() === 'empty'"><ng-content />
          @if (state() === 'empty') { <p class="say over" role="status">{{ filteredOut() ? 'Your filters leave these out.' : emptyText() }}</p> }
        </div>
        @if (state() === 'partial') { <p class="note warn" role="status">{{ sentence() }}</p> }
      }
      @if (state() === 'ok' || state() === 'partial' || (state() === 'empty' && !bareEmpty())) {
        @for (n of notes(); track n) { <p class="muted">{{ n }}</p> }
        @if (footnote()) { <p class="muted">{{ footnote() }}</p> }
      }
      @if (link(); as l) { <a class="open" [routerLink]="l.path" [queryParams]="l.query ?? null">{{ l.label }}</a> }
    </section>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    /* UX-08: explicit desktop rows on a six-column grid: half (3), two thirds (4), one third (2) or the full row. */
    @media (min-width: 1000px) { :host(.span-half) { grid-column: span 3; } :host(.span-two) { grid-column: span 4; } :host(.span-one) { grid-column: span 2; } :host(.span-full) { grid-column: 1 / -1; } }
    .blk { display: flex; flex-direction: column; gap: var(--s-3); min-height: calc(var(--s-8) * 4); height: 100%; padding: var(--s-4) calc(var(--s-4) + var(--s-0)); box-shadow: none; }
    .head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .hname { display: inline-flex; align-items: center; gap: var(--s-1); margin-right: auto; }
    .head h2 { font-size: var(--fs-lg); font-weight: 600; }
    .aside { font-size: var(--fs-xs); color: var(--muted); }
    /* No dead space (Ella, 27 Dec 2026): the figures take the height the card has, so a chart in them grows to its last line. */
    .body { flex: 1 1 auto; display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .say { font-size: var(--fs-sm); color: var(--text); }
    /* A card with nothing to show says so in the middle of a quiet box as tall as the card, not in a corner of a blank one. */
    .say.none { flex: 1 1 auto; display: flex; align-items: center; justify-content: center; margin: 0; padding: var(--s-4); border-radius: var(--r-md); background: var(--paper); text-align: center; }
    .body.empty { position: relative; min-height: calc(var(--s-8) * 2); }
    /* The sentence sits over the chart's plot when the block draws one; over lists and tiles it leads the frame instead, so nothing is hidden. */
    .over { order: -1; align-self: center; width: fit-content; max-width: calc(100% - var(--s-6)); margin: 0; padding: var(--s-2) var(--s-4); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); box-shadow: var(--shadow-sm); text-align: center; pointer-events: none; }
    .body.empty:has(svg[role="img"]) > .over { position: absolute; inset: 0; z-index: 1; margin: auto; height: fit-content; }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); }
    .note.warn { background: var(--gold-50); color: var(--gold-800); } .note.bad { background: var(--rose-50); color: var(--rose); }
    .open { align-self: flex-start; font-size: var(--fs-sm); margin-top: auto; min-height: var(--ctl-sm); display: inline-flex; align-items: center; }
    /* QA (1 Dec 2026): a tight block is as tall as its content, with its link right under it, not at the foot of a taller row. */
    :host(.tight) { align-self: start; } :host(.tight) .blk { height: auto; min-height: 0; } :host(.tight) .open { margin-top: 0; }
    button { align-self: flex-start; }
  `,
})
export class OverviewBlock {
  protected readonly id = 'ovb-' + ++nextId;
  /** The h2. */
  readonly heading = input.required<string>();
  /** Words for an "i" beside the h2 (pages/info-tip.ts, round 6): a rule the figures follow, not a caption. */
  readonly info = input('');
  /** The plural noun phrase of the state sentences: "Incident figures", "Response times". */
  readonly subject = input.required<string>();
  readonly state = input.required<BlockState>();
  /** The source the state came from, for its reason codes. */
  readonly source = input<Source<unknown> | null | undefined>(null);
  /** The failed request, for "Could not load …". */
  readonly error = input<unknown>(undefined);
  readonly caption = input('');
  readonly emptyText = input('Nothing recorded in this range.');
  /** The person's filter rules the whole source out. */
  readonly filteredOut = input(false);
  /** Chips beside the heading: "Test data", "Test stock", "Sample". */
  readonly chips = input<string[]>([]);
  readonly footnote = input('');
  /** A short caption at the right of the heading, as the boards draw ("Command phases", "In range"). */
  readonly aside = input('');
  /** Parts of a several-source block that can't be read ("Older-app reports are not in your access."), shown with the figures or the empty sentence. */
  readonly notes = input<string[]>([]);
  readonly link = input<{ label: string; path: string; query?: Record<string, string> } | null>(null);
  /** Spans the row on desktop (a trend, the centres table). */
  readonly wide = input(false);
  /** Its width in the desktop row (UX-08): half (default), two (two thirds), one (one third) or full. */
  readonly span = input<'half' | 'two' | 'one' | 'full'>('half');
  /**
   * UI review FE-10: when there is nothing to count, show only the heading, the empty sentence and the link (no zero
   * tiles, bars or chart frame). Cards whose empty chart frame is the owner-approved look (GF-12) leave it off.
   */
  readonly bareEmpty = input(false);
  /** As tall as its content, with the link right under it (QA, 1 Dec 2026: the Sakuna incident map). */
  readonly tight = input(false);
  protected readonly spanClass = computed(() => 'span-' + (this.wide() ? 'full' : this.span()));
  readonly retry = output<void>();
  protected readonly lower = computed(() => this.heading().toLowerCase());
  protected readonly sentence = computed(() => blockSentence(this.state(), this.subject(), this.source(), this.error() ?? undefined));
}
