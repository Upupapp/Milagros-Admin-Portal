import { Component, input } from '@angular/core';

/** One count tile on a family's head card: the family's own members, counted from its record. */
export interface CountTile {
  n: number | string;
  label: string;
  /** Tinted, for the members who need help. */
  alert?: boolean;
  /** A short breakdown beside the figure (the household page). */
  side?: string;
}

/**
 * The head card of a family or household (Proposal B, owner, 10 Dec 2026): its name and state, the address line, and the
 * count tiles on the right. The page's own buttons go in `[acts]` (a row under the name), notes in the default slot.
 * `level` is 1 where the card names the page (the household page), 2 under a page title (the vulnerability profile).
 */
@Component({
  selector: 'app-family-head',
  host: { class: 'card fhead' },
  template: `
    <div class="who">
      <div class="tl">
        @if (level() === 1) { <h1 [id]="headingId()">{{ title() }}</h1> } @else { <h2 [id]="headingId()">{{ title() }}</h2> }
        @if (pill(); as p) { <span class="pill plain" [class]="'pill plain tone-' + p.tone">{{ p.label }}</span> }
      </div>
      @if (sub()) { <span class="sub">{{ sub() }}</span> }
      @if (sub2()) { <span class="sub2">{{ sub2() }}</span> }
    </div>
    @if (tiles().length) {
      <ul class="counts" aria-label="Counts">
        @for (t of tiles(); track t.label) {
          <li [class.alert]="t.alert && t.n !== 0"><b>{{ t.n + ' ' }}</b><span>{{ t.label }}</span></li>
        }
      </ul>
    }
    <ng-content select="[acts]" />
    <ng-content />
  `,
  styles: `
    :host { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3) var(--s-4); }
    /* The name takes the room beside the counts; on a line of their own the counts take the whole line (30 Dec 2026). */
    .who { display: flex; flex-direction: column; gap: var(--s-1); flex: 1000 1 260px; min-width: 0; }
    .tl { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    h1, h2 { margin: 0; font-size: var(--fs-2xl); font-weight: 600; color: var(--ink); overflow-wrap: anywhere; }
    .sub { font-size: var(--fs-md); color: var(--muted); text-wrap: pretty; }
    .sub2 { font-size: var(--fs-sm); color: var(--muted); }
    .counts { flex: 1 1 auto; list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .counts li { flex: 1 1 auto; display: flex; flex-direction: column; justify-content: center; min-width: calc(var(--ctl-xl) * 1.6); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); }
    .counts b { font-size: var(--fs-2xl); font-weight: 600; line-height: 1.1; color: var(--ink); font-variant-numeric: tabular-nums; }
    .counts span { font-size: var(--fs-xs); color: var(--muted); }
    .counts li.alert { background: var(--gold-50); }
    .counts li.alert b { color: var(--gold-800); }
  `,
})
export class FamilyHead {
  readonly title = input.required<string>();
  readonly level = input<1 | 2>(2);
  readonly headingId = input('fh-h');
  /** The record's state, in its status tone. */
  readonly pill = input<{ label: string; tone: string } | null>(null);
  readonly sub = input('');
  readonly sub2 = input('');
  readonly tiles = input<CountTile[]>([]);
}
