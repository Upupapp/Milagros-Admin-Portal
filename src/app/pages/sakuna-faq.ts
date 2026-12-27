import { Component, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService } from '../core/access';
import { tabByKey } from '../core/nav';
import { FaqPart, SAKUNA_FAQ, faqParts, groupOfAnchor, markFaq, rankFaq, whereParts } from '../core/sakuna-faq';
import { groupOfUrl, landingTabs } from '../core/sakuna-groups';
import { Icon } from '../core/ui';
import { PageFrame } from './page-frame';

/**
 * Sakuna › Staff guide (FE-17): how staff read Sakuna figures and records. The content is `core/sakuna-faq.ts`.
 * One topic opens at a time, so the page stays about one scroll. `/sakuna/faq#<group or answer id>` opens that
 * topic (and answer).
 * Owner (18 Dec 2026, option B of the before/after drawing, without the numbers): the topics are a list on the left
 * (a dropdown on a phone), and a search lists the answers whose question holds the words first, with the words marked.
 */
@Component({
  selector: 'app-sakuna-faq',
  imports: [PageFrame, Icon, RouterLink, NgTemplateOutlet],
  template: `
    <!-- Owner (18 Dec 2026): named "Sakuna staff guide" so it is never taken for the residents' Help & FAQ under Support. -->
    <app-page-frame [tab]="tab" active="faq" title="Sakuna staff guide" pill="Staff only"
      desc="How to read Sakuna figures and records. For staff only: residents never see this." />

    <div class="layout">
      <nav class="card topics" aria-label="Staff guide topics">
        <p class="eyebrow">Topics</p>
        @for (g of groups; track g.id) {
          <button type="button" class="topic" [class.on]="isOn(g.id)" [attr.aria-pressed]="isOn(g.id)"
            [disabled]="searching() && !hits()[g.id]" (click)="pick(g.id)">{{ g.title }}</button>
        }
      </nav>

      <div class="col">
        <section class="card find" aria-label="Find an answer">
          <label class="pick">
            <span class="lbl">Topic</span>
            <select (change)="pick($any($event.target).value)">
              @if (searching()) { <option value="" [selected]="!only()">All topics</option> }
              @for (g of groups; track g.id) {
                <option [value]="g.id" [selected]="isOn(g.id)" [disabled]="searching() && !hits()[g.id]">{{ g.title }}</option>
              }
            </select>
          </label>
          <div class="search">
            <label>
              <span class="sr-only">Search the Sakuna staff guide</span>
              <app-icon name="search" [size]="18" />
              <input type="search" placeholder="Search the staff guide, e.g. stock, unknown, draft" autocomplete="off"
                [value]="query()" (input)="query.set($any($event.target).value)" />
            </label>
            @if (searching()) { <button type="button" class="x" aria-label="Clear the search" (click)="clear()"><app-icon name="close" [size]="16" /></button> }
          </div>
          @if (searching()) {
            <p class="status" role="status">
              @if (count() === 0) { No answer mentions “{{ query().trim() }}”. }
              @else {
                <b>{{ count() === 1 ? '1 answer' : count() + ' answers' }}</b> {{ count() === 1 ? 'mentions' : 'mention' }} “{{ query().trim() }}”.
                {{ ranked().inQuestion.length }} {{ ranked().inQuestion.length === 1 ? 'has' : 'have' }} it in the question.
                @if (onlyTitle()) { Showing {{ onlyTitle() }} only. }
              }
              <button type="button" class="linkish" (click)="clear()">Clear the search</button>
            </p>
          }
        </section>

        @if (searching()) {
          @if (count()) {
            <section class="card results" aria-label="Search results">
              @if (inQuestion().length) {
                <h2>In the question <span class="muted">{{ inQuestion().length }}</span></h2>
                <div class="qs">
                  @for (h of inQuestion(); track h.item.id; let first = $first) {
                    <details class="q" [id]="'faq-' + h.item.id" [open]="first">
                      <summary><span class="qline"><span>@for (p of mark(h.item.q); track $index) { @if (p.m) { <mark>{{ p.t }}</mark> } @else { <span>{{ p.t }}</span> } }</span><span class="tag">{{ h.group.title }}</span></span></summary>
                      @for (para of h.item.a; track $index) { <p><ng-container *ngTemplateOutlet="rich; context: { $implicit: answer(para) }" /></p> }
                      <p class="muted"><ng-container *ngTemplateOutlet="rich; context: { $implicit: applies(h.item.where) }" /></p>
                    </details>
                  }
                </div>
              }
              @if (also().length) {
                <h2 [class.next]="inQuestion().length">Also mentioned <span class="muted">{{ also().length }}</span></h2>
                <div class="qs">
                  @for (h of also(); track h.item.id) {
                    <details class="q" [id]="'faq-' + h.item.id">
                      <summary>
                        <span class="qline"><span>{{ h.item.q }}</span><span class="tag">{{ h.group.title }}</span></span>
                        <span class="snip">@for (p of mark(h.snippet); track $index) { @if (p.m) { <mark>{{ p.t }}</mark> } @else { <span>{{ p.t }}</span> } }</span>
                      </summary>
                      @for (para of h.item.a; track $index) { <p><ng-container *ngTemplateOutlet="rich; context: { $implicit: answer(para) }" /></p> }
                      <p class="muted"><ng-container *ngTemplateOutlet="rich; context: { $implicit: applies(h.item.where) }" /></p>
                    </details>
                  }
                </div>
              }
            </section>
          }
        } @else {
          @for (g of groups; track g.id) {
            <details class="card group" [id]="'faq-' + g.id" [open]="open() === g.id" (toggle)="toggled(g.id, $any($event.target).open)">
              <summary><h2>{{ g.title }}</h2><span class="muted">{{ g.items.length }} {{ g.items.length === 1 ? 'question' : 'questions' }}</span></summary>
              <div class="qs">
                @for (i of g.items; track i.id) {
                  <details class="q" [id]="'faq-' + i.id" [open]="item() === i.id">
                    <summary>{{ i.q }}</summary>
                    @for (p of i.a; track $index) { <p><ng-container *ngTemplateOutlet="rich; context: { $implicit: answer(p) }" /></p> }
                    <p class="muted"><ng-container *ngTemplateOutlet="rich; context: { $implicit: applies(i.where) }" /></p>
                  </details>
                }
              </div>
            </details>
          }
        }
      </div>
    </div>

    <!-- FI-58 (24 Dec 2026): an answer's words with the words searched marked, and each page it names a link for those who can open it. -->
    <ng-template #rich let-parts>
      @for (p of parts; track $index) {
        @if (p.to) {
          <a [routerLink]="p.to">@for (x of p.marks; track $index) { @if (x.m) { <mark>{{ x.t }}</mark> } @else { <span>{{ x.t }}</span> } }</a>
        } @else {
          @for (x of p.marks; track $index) { @if (x.m) { <mark>{{ x.t }}</mark> } @else { <span>{{ x.t }}</span> } }
        }
      }
    </ng-template>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    /* Ella (27 Dec 2026): the topics are a row above the answers. As a column beside them they left the page's left side blank. */
    .layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s-3); }
    .col { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }

    /* The open topic (or, while searching, the one narrowed to) is green. */
    .topics { display: flex; flex-direction: row; flex-wrap: wrap; align-items: center; gap: var(--s-1); padding: var(--s-2) var(--s-3); }
    .eyebrow { margin: 0; padding: 0 var(--s-2); font-size: var(--fs-xs); font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
    .topic { flex: 1 1 auto; min-height: var(--ctl); padding: var(--s-1) var(--s-3); border: 0; border-radius: var(--r-sm); background: transparent; font: inherit; font-size: var(--fs-md); color: var(--ink); text-align: center; cursor: pointer; }
    .topic:hover:not(:disabled, .on) { background: var(--paper); }
    .topic.on { background: var(--brand-50); color: var(--brand-700); font-weight: 600; box-shadow: inset 0 -3px 0 var(--brand); }
    .topic:disabled { color: var(--muted); opacity: .6; cursor: default; }

    .find { display: flex; flex-direction: column; gap: var(--s-3); }
    .pick { display: none; flex-direction: column; gap: var(--s-1); }
    .pick .lbl { font-size: var(--fs-xs); font-weight: 600; color: var(--muted); }
    .pick select { min-height: var(--ctl-lg); padding: 0 var(--s-3); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); color: var(--ink); font: inherit; font-size: var(--fs-md); }
    .search { position: relative; display: flex; align-items: center; }
    .search label { display: block; width: 100%; }
    .search app-icon { position: absolute; left: var(--s-3); top: 50%; transform: translateY(-50%); color: var(--muted); pointer-events: none; }
    .search input { width: 100%; min-height: var(--ctl-lg); padding: 0 var(--s-8) 0 var(--s-8); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); color: var(--ink); font-size: var(--fs-md); }
    .search input::-webkit-search-cancel-button { display: none; }
    .search input:focus-visible { border-color: var(--brand); }
    .search .x { position: absolute; right: var(--s-2); display: grid; place-items: center; width: var(--ctl-sm); height: var(--ctl-sm); border: 0; border-radius: 50%; background: var(--slate-50); color: var(--slate); cursor: pointer; }
    .status { margin: 0; font-size: var(--fs-sm); color: var(--muted); }
    .status b { color: var(--ink); }
    .linkish { margin-left: var(--s-2); min-height: var(--ctl-sm); border: 0; background: transparent; color: var(--brand-700); font-size: var(--fs-sm); text-decoration: underline; cursor: pointer; }

    .group > summary { display: flex; align-items: baseline; gap: var(--s-2); cursor: pointer; list-style: none; }
    .group > summary::-webkit-details-marker { display: none; }
    .group > summary::before { content: '›'; color: var(--brand); font-weight: 600; transition: transform .15s ease; }
    .group[open] > summary::before { transform: rotate(90deg); }
    .group > summary h2 { font-size: var(--fs-lg); font-weight: 600; }
    .results h2 { display: flex; align-items: baseline; gap: var(--s-2); margin: 0; font-size: var(--fs-lg); font-weight: 600; }
    .results h2 .muted { font-size: var(--fs-sm); font-weight: 400; }
    .results h2.next { margin-top: var(--s-5); }
    .qs { display: flex; flex-direction: column; gap: var(--s-2); margin-top: var(--s-3); }
    .q { border: 1px solid var(--line); border-radius: var(--r-md); padding: var(--s-2) var(--s-3); background: var(--paper); }
    .q > summary { cursor: pointer; font-size: var(--fs-md); font-weight: 500; color: var(--ink); min-height: var(--ctl-sm); display: flex; flex-direction: column; justify-content: center; gap: var(--s-1); }
    .qline { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); }
    .tag { flex: none; padding: 0 var(--s-2); border-radius: var(--r-pill); background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-xs); font-weight: 500; }
    .snip { font-size: var(--fs-sm); font-weight: 400; color: var(--muted); max-width: 72ch; }
    .q[open] { background: var(--white); }
    .q p { margin: var(--s-2) 0 0; font-size: var(--fs-md); line-height: 1.5; }
    .q p.muted { font-size: var(--fs-xs); }
    .q p a { color: var(--brand-700); text-decoration: underline; text-underline-offset: var(--s-0); }
    mark { padding: 0 var(--s-0); border-radius: 3px; background: var(--gold-50); color: inherit; font-weight: 600; }

    /* On a phone the topics become a dropdown above the search. */
    @media (max-width: 860px) {
      .layout { grid-template-columns: minmax(0, 1fr); }
      .topics { display: none; }
      .pick { display: flex; }
    }
  `,
})
export class SakunaFaqPage {
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly injector = inject(Injector);
  private readonly fragment = toSignal(inject(ActivatedRoute).fragment, { initialValue: null });
  private readonly access = inject(AccessService);
  readonly tab = tabByKey('sakuna')!;
  readonly groups = SAKUNA_FAQ;
  readonly query = signal('');
  /** The open topic (one at a time) and the answer a link opened. */
  readonly open = signal<string | null>(SAKUNA_FAQ[0].id);
  readonly item = signal<string | null>(null);
  /** While searching: the topic the results are narrowed to, or null for all. */
  readonly only = signal<string | null>(null);

  readonly searching = computed(() => this.query().trim().length > 0);
  readonly ranked = computed(() => rankFaq(this.query()));
  /** Matching answers per topic (topics with none are dimmed while searching). */
  readonly hits = computed(() => {
    const n: Record<string, number> = {};
    const r = this.ranked();
    for (const h of [...r.inQuestion, ...r.also]) n[h.group.id] = (n[h.group.id] ?? 0) + 1;
    return n;
  });
  /** The narrowed topic, if it still has matches for what is typed now. */
  private readonly narrowed = computed(() => {
    const o = this.only();
    return o && this.hits()[o] ? o : null;
  });
  readonly onlyTitle = computed(() => SAKUNA_FAQ.find((g) => g.id === this.narrowed())?.title ?? '');
  readonly inQuestion = computed(() => this.ranked().inQuestion.filter((h) => !this.narrowed() || h.group.id === this.narrowed()));
  readonly also = computed(() => this.ranked().also.filter((h) => !this.narrowed() || h.group.id === this.narrowed()));
  readonly count = computed(() => this.ranked().inQuestion.length + this.ranked().also.length);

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
        this.scrollTo(anchor!);
      });
    });
  }

  mark(text: string) {
    return markFaq(text, this.query());
  }
  /** An answer paragraph in parts: each page it names leads there when this person can open it (FI-58). */
  answer(text: string) {
    return this.rich(faqParts(text));
  }
  /** "Applies to: …", each page it lists a link for this person when they can open it. */
  applies(where: string) {
    return this.rich(whereParts(where));
  }
  private rich(parts: FaqPart[]) {
    return parts.map((p) => ({ to: this.linkOf(p.pages), marks: this.mark(p.t) }));
  }
  /** The first of a page's addresses this person can open (the sidebar's own rule), or null: then the name stays words. */
  private linkOf(pages: string[] | undefined): string | null {
    const me = this.access.current(),
      mode = this.access.mode === 'local' ? 'local' : 'api';
    for (const to of pages ?? []) {
      const g = groupOfUrl(to);
      if (g && landingTabs(g, me, mode).some((t) => t.path === to)) return to;
    }
    return null;
  }
  isOn(id: string) {
    return this.searching() ? this.narrowed() === id : this.open() === id;
  }
  /** Without a search, a topic opens (and the page goes to it); while searching, it narrows the results, or widens them again. */
  pick(id: string) {
    if (this.searching()) {
      this.only.set(!id || this.narrowed() === id ? null : id);
      return;
    }
    if (!id) return;
    this.open.set(id);
    this.item.set(null);
    this.scrollTo(id);
  }
  clear() {
    this.query.set('');
    this.only.set(null);
  }
  /** Opening a topic closes the others; closing the open one leaves none open. */
  toggled(id: string, isOpen: boolean) {
    if (isOpen) this.open.set(id);
    else if (this.open() === id) this.open.set(null);
  }
  private scrollTo(id: string) {
    afterNextRender(() => this.host.nativeElement.querySelector('#faq-' + id)?.scrollIntoView?.({ block: 'start' }), {
      injector: this.injector,
    });
  }
}
