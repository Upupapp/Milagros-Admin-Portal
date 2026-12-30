import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * One thing a record's state asks staff to do next. The page works these out from the record and lists only the ones
 * the person may do (and whose page they may open): the rail never shows a control that leads nowhere.
 */
export interface RailAction {
  key: string;
  /** The rail's headline when this is the next best action ("Validate family support needs"). */
  title: string;
  /** The reason, in a short line ("3 members need help · not yet validated"). */
  why: string;
  /** The button's words ("Validate"). */
  label: string;
  /** The row's words under "Also to do" ("Assess 2 members"). */
  short: string;
  /** A short mark before the row ("2", "?", "+"). */
  badge: string;
  tone?: 'gold' | 'brand' | 'slate';
  /** Where it leads: a page, or a step on this page. */
  link?: unknown[];
  run?: () => void;
}

/**
 * The right rail of a family or household (Proposal B, owner, 10 Dec 2026): the next best action as one primary button,
 * the rest as "Also to do" rows with a link each, then whatever the page adds (the evacuation readiness ring). When
 * nothing applies it says so calmly.
 */
@Component({
  selector: 'app-action-rail',
  imports: [RouterLink],
  host: { class: 'rail' },
  template: `
    <section class="card nba" aria-labelledby="nba-h">
      <p class="kick">Next best action</p>
      @if (next(); as a) {
        <h2 id="nba-h">{{ a.title }}</h2>
        <p class="why">{{ a.why }}</p>
        @if (a.link) { <a class="btn primary go" [routerLink]="a.link">{{ a.label }}</a> }
        @else { <button type="button" class="btn primary go" (click)="a.run?.()">{{ a.label }}</button> }
      } @else {
        <h2 id="nba-h">Nothing to do</h2>
        <p class="why">{{ calm() }}</p>
      }
    </section>
    @if (also().length) {
      <section class="card also" aria-labelledby="also-h">
        <h2 id="also-h">Also to do</h2>
        <ul>
          @for (a of also(); track a.key) {
            <li>
              <span class="badge" [class]="'badge b-' + (a.tone ?? 'brand')" aria-hidden="true">{{ a.badge }}</span>
              <span class="t">{{ a.short }}</span>
              @if (a.link) { <a class="link" [routerLink]="a.link" [attr.aria-label]="a.short + ': ' + a.label">{{ a.label }} ›</a> }
              @else { <button type="button" class="link" [attr.aria-label]="a.short + ': ' + a.label" (click)="a.run?.()">{{ a.label }} ›</button> }
            </li>
          }
        </ul>
      </section>
    }
    <ng-content />
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; container: rail / inline-size; }
    .card { display: flex; flex-direction: column; gap: var(--s-2); }
    .card h2 { margin: 0; }
    /* Beside taller cards it ends where they end, with its words in the middle. */
    .nba { flex: 1 0 auto; justify-content: center; border-color: var(--brand-200); background: linear-gradient(180deg, var(--brand-wash), var(--white)); }
    .kick { margin: 0; font-size: var(--fs-xs); font-weight: 500; letter-spacing: 0.06em; text-transform: uppercase; color: var(--brand-700); }
    .nba h2 { font-size: var(--fs-xl); font-weight: 600; color: var(--ink); }
    .why { margin: 0; font-size: var(--fs-sm); color: var(--muted); }
    .go { justify-content: center; margin-top: var(--s-2); min-height: var(--ctl-lg); }
    .also h2 { font-size: var(--fs-lg); }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    li { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl); }
    .badge { flex: none; display: inline-flex; align-items: center; justify-content: center; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: 50%; font-size: var(--fs-sm); font-weight: 600; }
    .b-gold { background: var(--gold-50); color: var(--gold-800); }
    .b-brand { background: var(--brand-50); color: var(--brand-700); }
    .b-slate { background: var(--slate-50); color: var(--slate); }
    .t { flex: 1; min-width: 0; font-size: var(--fs-sm); color: var(--ink); }
    .link { flex: none; color: var(--brand-700); font-size: var(--fs-sm); font-weight: 500; text-decoration: none; white-space: nowrap; }
    button.link { min-height: var(--ctl-sm); padding: 0; border: 0; background: none; font-family: inherit; cursor: pointer; }
    .link:hover { text-decoration: underline; }
    /* 30 Dec 2026: under the page on a tablet it is wide, so its button stands beside the words, not in a row of its own. */
    @container rail (min-width: 35rem) {
      .nba { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: var(--s-4); align-items: center; }
      .nba > * { grid-column: 1; }
      .nba > .go { grid-column: 2; grid-row: 1 / span 3; min-width: 12rem; margin-top: 0; }
      .also ul { flex-flow: row wrap; gap: var(--s-1) var(--s-5); }
      .also li { flex: 1 1 20rem; }
      .also .t { flex: 0 1 auto; }
    }
  `,
})
export class ActionRail {
  /** In order of importance: the first is the next best action. */
  readonly actions = input<RailAction[]>([]);
  /** What "Nothing to do" says underneath. */
  readonly calm = input('Everything on this record is up to date.');
  protected readonly next = computed(() => this.actions()[0] ?? null);
  protected readonly also = computed(() => this.actions().slice(1));
}
