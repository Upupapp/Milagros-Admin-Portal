import { Component, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { tabByKey } from '../core/nav';
import { SAKUNA_FAQ, groupOfAnchor, searchFaq } from '../core/sakuna-faq';
import { PageFrame } from './page-frame';

/**
 * Sakuna › FAQ (FE-17): how staff read Sakuna figures and records. The content is `core/sakuna-faq.ts`.
 * One group opens at a time, so the page stays about one scroll; a search shows every matching answer, open.
 * `/sakuna/faq#<group or answer id>` opens that group (and answer).
 */
@Component({
  selector: 'app-sakuna-faq',
  imports: [PageFrame, RouterLink],
  template: `
    <!-- Owner (18 Dec 2026): named "Sakuna staff guide" so it is never taken for the residents' Help & FAQ under Support. -->
    <app-page-frame [tab]="tab" active="faq" title="Sakuna staff guide" pill="Staff only"
      desc="How to read Sakuna figures and records. For staff only: residents never see this." />

    <section class="card stack find" aria-label="Find an answer">
      <label class="search">
        <span class="sr-only">Search the Sakuna staff guide</span>
        <input type="search" placeholder="Search the staff guide, e.g. reservation, unknown, delivered" autocomplete="off"
          [value]="query()" (input)="query.set($any($event.target).value)" />
      </label>
      <nav class="jump segbar" aria-label="Staff guide topics">
        @for (g of groups; track g.id) {
          <a routerLink="." [fragment]="g.id" [class.on]="!searching() && open() === g.id" (click)="show(g.id)">{{ g.title }} <span class="n">{{ g.items.length }}</span></a>
        }
      </nav>
      @if (searching()) {
        <p class="muted" role="status">{{ matchCount() === 0 ? 'No answer matches "' + query().trim() + '".' : matchCount() === 1 ? '1 answer matches.' : matchCount() + ' answers match.' }}
          <button type="button" class="linkish" (click)="query.set('')">Clear the search</button></p>
      }
    </section>

    @for (g of shown(); track g.id) {
      <details class="card group" [id]="'faq-' + g.id" [open]="searching() || open() === g.id" (toggle)="toggled(g.id, $any($event.target).open)">
        <summary><h2>{{ g.title }}</h2><span class="muted">{{ searching() ? g.items.length + ' of ' + total(g.id) : g.items.length }} {{ (searching() ? g.items.length : total(g.id)) === 1 ? 'question' : 'questions' }}</span></summary>
        <div class="qs">
          @for (i of g.items; track i.id) {
            <details class="q" [id]="'faq-' + i.id" [open]="searching() || item() === i.id">
              <summary>{{ i.q }}</summary>
              @for (p of i.a; track $index) { <p>{{ p }}</p> }
              <p class="muted">Applies to: {{ i.where }}</p>
            </details>
          }
        </div>
      </details>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .find { gap: var(--s-3); }
    .search input { width: 100%; min-height: var(--ctl); padding: 0 var(--s-4); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-md); }
    .search input:focus-visible { border-color: var(--brand); }
    /* Picker B: the topics are one segmented bar (global .segbar) that wraps, on a phone too; they navigate, so no More. */
    .jump { align-self: flex-start; flex-wrap: wrap; overflow-x: visible; }
    .linkish { min-height: var(--ctl-sm); border: 0; background: transparent; color: var(--brand-700); font-size: var(--fs-xs); text-decoration: underline; cursor: pointer; }
    .group > summary { display: flex; align-items: baseline; gap: var(--s-2); cursor: pointer; list-style: none; }
    .group > summary::-webkit-details-marker { display: none; }
    .group > summary::before { content: '›'; color: var(--brand); font-weight: 600; transition: transform .15s ease; }
    .group[open] > summary::before { transform: rotate(90deg); }
    .group > summary h2 { font-size: var(--fs-lg); font-weight: 600; }
    .qs { display: flex; flex-direction: column; gap: var(--s-2); margin-top: var(--s-3); }
    .q { border: 1px solid var(--line); border-radius: var(--r-md); padding: var(--s-2) var(--s-3); background: var(--paper); }
    .q > summary { cursor: pointer; font-size: var(--fs-md); font-weight: 500; color: var(--ink); min-height: var(--ctl-sm); display: flex; align-items: center; }
    .q[open] { background: var(--white); }
    .q p { margin: var(--s-2) 0 0; font-size: var(--fs-md); line-height: 1.5; max-width: 72ch; }
    .q p.muted { font-size: var(--fs-xs); }
  `,
})
export class SakunaFaqPage {
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly injector = inject(Injector);
  private readonly fragment = toSignal(inject(ActivatedRoute).fragment, { initialValue: null });
  readonly tab = tabByKey('sakuna')!;
  readonly groups = SAKUNA_FAQ;
  readonly query = signal('');
  /** The open group (one at a time) and the answer a link opened. */
  readonly open = signal<string | null>(SAKUNA_FAQ[0].id);
  readonly item = signal<string | null>(null);

  readonly searching = computed(() => this.query().trim().length > 0);
  private readonly matches = computed(() => searchFaq(this.query()));
  readonly matchCount = computed(() => this.matches().size);
  /** All groups, or while searching only the groups with a matching answer, holding just those answers. */
  readonly shown = computed(() => {
    if (!this.searching()) return SAKUNA_FAQ;
    const m = this.matches();
    return SAKUNA_FAQ.map((g) => ({ ...g, items: g.items.filter((i) => m.has(i.id)) })).filter((g) => g.items.length);
  });
  total(id: string) {
    return SAKUNA_FAQ.find((g) => g.id === id)?.items.length ?? 0;
  }

  constructor() {
    // A link to `#<group>` or `#<answer>` opens it and scrolls to it.
    effect(() => {
      const anchor = this.fragment();
      const g = groupOfAnchor(anchor);
      if (!g) return;
      untracked(() => {
        this.query.set('');
        this.open.set(g.id);
        this.item.set(anchor !== g.id ? anchor : null);
        afterNextRender(() => this.host.nativeElement.querySelector('#faq-' + anchor)?.scrollIntoView?.({ block: 'start' }), {
          injector: this.injector,
        });
      });
    });
  }

  show(id: string) {
    this.query.set('');
    this.open.set(id);
  }
  /** Opening a group closes the others; closing the open one leaves none open. Searching opens every match, so it is left alone. */
  toggled(id: string, isOpen: boolean) {
    if (this.searching()) return;
    if (isOpen) this.open.set(id);
    else if (this.open() === id) this.open.set(null);
  }
}
