import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { ContentApi, ContentItem } from '../../core/content-api';
import { clockTime } from '../../core/overview';
import { Icon, toneOf } from '../../core/ui';
import { ContentThumb } from './content-thumb';
import { ConfirmDialog } from './live-bits';
import { AutoRefresh } from './live-refresh';
import type { StaffComment } from './post-comments';
import {
  BARANGAY_NAMES, BalitaFilters, Category, KINDS, NO_CATEGORY, NO_FILTERS, WHOLE_LGU, age, anyFilter, commentCounts, commentWords, dots, edited, eventMatches,
  last24h, matchesScope, matchesSearch, postBarangay, postCategory, shortDate, upcoming,
} from './balita-data';

type Load = 'loading' | 'ok' | 'error' | 'denied';
interface Figure { key: string; label: string; icon: string; tone: string; state: Load; value: number; sub: string; link: { path: string; query?: Record<string, string> } | null }

const PAGE = 20;

/**
 * Balita › Balita posts (BALITA-SPEC §2, BL-10 and BL-11; Kim's approved mockups 1, 3 and 4). Banner, three filters,
 * four figure cards, the Posts card, New comments and Published by category on the boards' mesh.
 */
@Component({
  selector: 'app-balita-posts',
  imports: [RouterLink, NgTemplateOutlet, Icon, ContentThumb, ConfirmDialog],
  template: `
    <section class="banner rise bl-banner">
      <svg class="rings" viewBox="0 0 600 240" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
        <circle class="halo" cx="560" cy="10" r="190" /><circle class="halo" cx="560" cy="10" r="120" />
        <path class="wave" d="M0 214 C 120 176, 230 240, 350 204 S 520 192, 600 218 L 600 240 L 0 240 Z" />
      </svg>
      <span class="chip"><app-icon name="news" [size]="24" /></span>
      <div class="stack txt">
        <h1>Balita posts</h1>
        <p>{{ bannerText() }}</p>
      </div>
      <div class="wrap pills">
        <span class="pill plain on-brand">{{ dataPill() }}</span>
        @if (canWrite()) { <a class="btn write" routerLink="/balita/balita-posts/new"><app-icon name="news" [size]="16" />Write a post</a> }
      </div>
    </section>

    <div class="frow">
      <label class="psel"><app-icon name="pin" [size]="15" /><span class="sr-only">Barangay</span>
        <select aria-label="Barangay" [value]="f().barangay" (change)="set({ barangay: $any($event.target).value })">
          <option value="">All barangays</option><option [value]="whole">Whole LGU posts</option>
          @for (b of barangays; track b) { <option [value]="b" [selected]="b === f().barangay">{{ b }}</option> }
        </select><app-icon class="chev" name="down" [size]="14" /></label>
      <label class="psel"><span class="sr-only">Kind</span>
        <select aria-label="Kind" [value]="f().kind" (change)="set({ kind: $any($event.target).value })">
          <option value="">All kinds</option>@for (k of kinds; track k) { <option [value]="k" [selected]="k === f().kind">{{ k }}</option> }
        </select><app-icon class="chev" name="down" [size]="14" /></label>
      <label class="psel"><span class="sr-only">Category</span>
        <select aria-label="Category" [value]="f().category" (change)="set({ category: $any($event.target).value })">
          <option value="">All categories</option>
          @for (c of activeCats(); track c.key) { <option [value]="c.key" [selected]="c.key === f().category">{{ c.name }}</option> }
          <option [value]="none" [selected]="f().category === none">No category</option>
          @for (c of hiddenCats(); track c.key) { <option [value]="c.key" [selected]="c.key === f().category">{{ c.name }} (hidden)</option> }
        </select><app-icon class="chev" name="down" [size]="14" /></label>
      @if (updated()) {
        <p class="upd" [class.bad]="stale()"><span class="dot" aria-hidden="true"></span><span>{{ updated() }}</span></p>
        <p class="sr-only" aria-live="polite">{{ stale() ? updated() : '' }}</p>
      }
    </div>

    <section class="figs" aria-label="Key figures">
      @for (k of figures(); track k.key) {
        @if (k.link && k.state === 'ok') {
          <a class="card fig lift" [routerLink]="k.link.path" [queryParams]="k.link.query ?? null"><ng-container *ngTemplateOutlet="fig; context: { $implicit: k }" /></a>
        } @else {
          <div class="card fig"><ng-container *ngTemplateOutlet="fig; context: { $implicit: k }" /></div>
        }
      }
    </section>
    <ng-template #fig let-k>
      <span class="flab"><span [class]="'kpi-ico ' + k.tone" aria-hidden="true"><app-icon [name]="k.icon" [size]="16" /></span>{{ k.label }}</span>
      @switch (k.state) {
        @case ('ok') {
          <b class="fval">{{ k.value }}</b><span class="fsub">{{ k.sub }}</span>
          <!-- The change over 30 days and the sparkline need the figure history (B0, API-BALITA.md): not drawn until then. -->
          <span class="fchg">Change over 30 days: not available yet</span>
        }
        @case ('loading') { <span class="fsay">Loading…</span> }
        @case ('denied') { <span class="fsay">Not in your access</span> }
        @default { <span class="fsay">Could not load</span> }
      }
    </ng-template>

    <div class="cols">
      <section class="card posts" aria-labelledby="bp-h">
        <div class="hrow"><h2 id="bp-h">Posts</h2>@if (canWrite()) { <a class="link" routerLink="/balita/balita-posts/new">Write a post</a> }</div>
        <div class="trow">
          <div class="tabs" role="group" aria-label="Filter by status">
            @for (t of tabs(); track t.key) { <button type="button" class="tab" [class.on]="f().status === t.key" [attr.aria-pressed]="f().status === t.key" (click)="set({ status: t.key })">{{ t.key }}@if (postsState() === 'ok') { <span class="n"> {{ t.n }}</span> }</button> }
          </div>
          <label class="srch"><app-icon name="search" [size]="15" /><span class="sr-only">Search posts</span>
            <input type="search" placeholder="Search posts" [value]="q()" (input)="typed($any($event.target).value)" (keydown.enter)="set({ q: q() })" /></label>
        </div>
        @if (postsState() === 'loading') { <p class="muted" role="status">Loading posts…</p> }
        @else if (postsState() === 'error') {
          <p class="note bad" role="alert">Could not load posts. {{ postsError() }}</p>
          <button type="button" class="btn small" (click)="reload()">Try again</button>
        } @else if (!shown().length) {
          @if (anyF()) { <p class="say">No posts match these filters.</p><button type="button" class="btn small" (click)="clear()">Clear filters</button> }
          @else { <p class="say">No posts yet.@if (canWrite()) { <a class="link" routerLink="/balita/balita-posts/new">Write the first one.</a> }</p> }
        } @else {
          <ul class="rows">
            @for (p of paged(); track p.id) {
              <li>
                <span class="th" aria-hidden="true">
                  @if (photo(p); as id) { <app-content-thumb [fileId]="id" ratio="76 / 56" /> } @else { <span class="tile"><app-icon name="news" [size]="20" /></span> }
                </span>
                <div class="main">
                  <a class="ttl" [routerLink]="['/balita/balita-posts', p.id]">{{ title(p) }}</a>
                  <span class="chips">
                    <span [class]="'chip-k ' + kindTone(p)">{{ p['kind'] }}</span>
                    @if (catName(p); as c) { <span class="chip-c">{{ c }}</span> }
                    <span class="chip-a">{{ audience(p) }}</span>
                  </span>
                  <span class="meta">{{ meta(p) }}</span>
                </div>
                <div class="side">
                  <span [class]="'pill tone-' + tone(p.status ?? '')">{{ p.status }}</span>
                  <a class="btn small" [routerLink]="['/balita/balita-posts', p.id]">{{ mayEdit(p) ? 'Edit' : 'Open' }}<span class="sr-only"> {{ title(p) }}</span></a>
                </div>
              </li>
            }
          </ul>
          @if (shown().length > paged().length) { <button type="button" class="btn small" (click)="more()">Show more</button> }
          <p class="muted foot">Showing {{ paged().length }} of {{ shown().length }} · newest first</p>
        }
      </section>

      <div class="side-col">
        <section class="card cm" aria-labelledby="bc-h">
          <div class="hrow"><h2 id="bc-h">New comments</h2><a class="link" routerLink="/balita/balita-posts/comments">All comments</a></div>
          @if (anyF() && commentsState() === 'ok') { <p class="muted">From all posts</p> }
          @switch (commentsState()) {
            @case ('loading') { <p class="muted" role="status">Loading comments…</p> }
            @case ('denied') { <p class="say">Comments are not in your access.</p> }
            @case ('error') { <p class="note bad" role="alert">Could not load comments.</p><button type="button" class="btn small" (click)="reload()">Try again</button> }
            @default {
              @if (!newest().length) { <p class="say">No comments yet.</p> }
              @else {
                <ul class="cms">
                  @for (c of newest(); track c.id) {
                    <li>
                      <span class="who"><span><b>{{ c.author }}</b> on <a class="plink" [routerLink]="['/balita/balita-posts', c.post_id]">{{ c.post_title }}</a></span><span class="age" [attr.title]="ageOf(c).words"><span aria-hidden="true">{{ ageOf(c).short }}</span><span class="sr-only">{{ ageOf(c).words }}</span></span></span>
                      <span class="body">{{ c.body }}</span>
                      @if (canPublish()) { <button type="button" class="btn small" [disabled]="busy()" (click)="ask(c)">Hide<span class="sr-only"> the comment by {{ c.author }}</span></button> }
                    </li>
                  }
                </ul>
              }
            }
          }
          @if (commentsState() !== 'denied') { <p class="muted">{{ canPublish() ? 'Hiding a comment needs Publish access; residents see “Hidden by the LGU”.' : 'Hiding a comment needs Publish access.' }}</p> }
          @if (cmProblem()) { <p class="note bad" role="alert">{{ cmProblem() }}</p> }
        </section>

        <section class="card cat" aria-labelledby="bk-h">
          <div class="hrow"><h2 id="bk-h">Published by category</h2>@if (canCats()) { <a class="link" routerLink="/balita/categories-and-tags">Categories &amp; tags</a> }</div>
          @if (postsState() === 'loading') { <p class="muted" role="status">Loading…</p> }
          @else if (postsState() === 'error') { <p class="note bad" role="alert">Could not load.</p><button type="button" class="btn small" (click)="reload()">Try again</button> }
          @else if (!byCategory().length) { <p class="say">No posts are live.</p> }
          @else {
            <ul class="cats">
              @for (r of byCategory(); track r.key) {
                <li><span>{{ r.name }}</span><span class="dots" aria-hidden="true">@for (i of [0, 1, 2]; track i) { <span [class.on]="i < r.dots"></span> }</span><b>{{ r.n }}</b></li>
              }
            </ul>
          }
        </section>
      </div>
    </div>
    <p class="muted">Times are Asia/Manila. Figures come from stored records under your access.</p>

    @if (hiding(); as c) {
      <app-confirm-dialog title="Hide comment" confirmLabel="Hide" [danger]="true" [busy]="busy()" [disabled]="reason().trim().length < 5" (confirm)="hide(c)" (cancel)="hiding.set(null)">
        <p>"{{ c.body }}" by {{ c.author }} leaves the app. You can restore it later.</p>
        <label class="field">Why is it hidden? (at least 5 characters)
          <textarea rows="3" maxlength="300" [value]="reason()" (input)="reason.set($any($event.target).value)"></textarea>
        </label>
      </app-confirm-dialog>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .bl-banner { align-items: center; }
    .bl-banner .txt { flex: 1 1 26rem; gap: var(--s-1); min-width: 0; } .bl-banner .txt p { max-width: 46rem; }
    .pills { gap: var(--s-2); align-items: center; }
    .btn.write { border-color: var(--white); background: var(--white); color: var(--brand-700); font-weight: 600; box-shadow: var(--shadow-lift); }
    .btn.write:hover { background: var(--brand-wash); }
    .frow { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .psel { position: relative; display: inline-flex; align-items: center; gap: var(--s-1); min-height: var(--ctl-sm); padding: 0 calc(var(--s-6) + var(--s-1)) 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid #e2e8f0; background: var(--white); color: var(--muted); }
    .psel select { appearance: none; -webkit-appearance: none; field-sizing: content; border: 0; background: transparent; padding: 0; min-height: calc(var(--ctl-sm) - 2px); color: var(--ink); font-size: var(--fs-sm); max-width: 12rem; cursor: pointer; }
    .psel select:focus-visible { outline: none; } .psel:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; }
    .psel .chev { position: absolute; right: var(--s-3); pointer-events: none; color: var(--muted); }
    .upd { margin-left: auto; display: inline-flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--muted); }
    .upd .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--green); } .upd.bad .dot { background: var(--gold); }
    .figs { display: grid; gap: var(--s-3); grid-template-columns: repeat(4, minmax(0, 1fr)); }
    @media (max-width: 1100px) { .figs { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 480px) { .figs { grid-template-columns: minmax(0, 1fr); } }
    .fig { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-4); color: var(--ink); text-decoration: none; min-width: 0; }
    .flab { display: flex; align-items: center; gap: calc(var(--s-2) + var(--s-0)); font-size: var(--fs-sm); color: var(--muted); }
    .kpi-ico { width: 32px; height: 32px; }
    .fval { font-size: var(--fs-2xl); font-weight: 600; font-variant-numeric: tabular-nums; line-height: 1.2; margin-top: var(--s-1); }
    .fsub { font-size: var(--fs-xs); color: var(--muted); }
    .fchg { margin-top: var(--s-2); padding-top: var(--s-2); border-top: 1px solid var(--line); font-size: var(--fs-xs); color: var(--muted); }
    .fsay { font-size: var(--fs-md); color: var(--text); margin-top: var(--s-1); }
    .cols { display: grid; gap: var(--s-3); grid-template-columns: minmax(0, 1fr); align-items: start; }
    @media (min-width: 1000px) { .cols { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); } }
    .side-col { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .card { padding: var(--s-4) calc(var(--s-4) + var(--s-0)); min-width: 0; }
    .posts, .cm, .cat { display: flex; flex-direction: column; gap: var(--s-3); }
    .hrow { display: flex; align-items: baseline; justify-content: space-between; gap: var(--s-2); } .hrow h2 { font-size: var(--fs-lg); font-weight: 600; }
    .link { color: var(--brand-700); font-size: var(--fs-sm); }
    .trow { display: flex; flex-wrap: wrap; gap: var(--s-2); align-items: center; }
    .tabs { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .tab { min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid #e2e8f0; background: var(--white); color: var(--ink); font-size: var(--fs-sm); cursor: pointer; }
    .tab .n { color: var(--muted); } .tab.on { background: var(--brand); border-color: var(--brand); color: var(--white); font-weight: 600; } .tab.on .n { color: var(--brand-100); }
    .srch { flex: 1 1 12rem; display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid #e2e8f0; background: var(--white); color: var(--muted); min-width: 0; }
    .srch input { flex: 1; min-width: 0; border: 0; background: transparent; font-size: var(--fs-sm); color: var(--ink); } .srch input:focus { outline: none; } .srch:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; }
    .rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .rows li { display: grid; grid-template-columns: 76px minmax(0, 1fr) auto; gap: var(--s-3); align-items: center; padding: var(--s-3) 0; border-top: 1px solid var(--line); }
    .th { width: 76px; height: 56px; border-radius: var(--r-md); overflow: hidden; display: block; } .th app-content-thumb { width: 100%; height: 100%; }
    .tile { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: linear-gradient(145deg, var(--brand-100), var(--brand-200)); color: var(--brand-700); }
    .main { display: flex; flex-direction: column; gap: var(--s-1); min-width: 0; }
    .ttl { color: var(--ink); font-weight: 600; font-size: var(--fs-md); text-decoration: none; overflow-wrap: break-word; } .ttl:hover { text-decoration: underline; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .chips > span { display: inline-flex; align-items: center; padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); font-size: var(--fs-xs); font-weight: 500; }
    .chip-k.abiso { background: var(--gold-50); color: var(--gold-800); } .chip-k.programa { background: var(--brand-50); color: var(--brand-700); } .chip-k.barangay { background: var(--slate-50); color: var(--slate); }
    .chip-c { background: var(--white); border: 1px solid var(--line); color: var(--text); } .chip-a { background: var(--brand-wash); color: var(--brand-700); }
    .meta { font-size: var(--fs-xs); color: var(--muted); }
    .side { display: flex; align-items: center; gap: var(--s-2); }
    .foot { font-size: var(--fs-xs); }
    .cms { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .cms li { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-1); padding: var(--s-3) 0; border-top: 1px solid var(--line); font-size: var(--fs-sm); }
    .cms li:first-child { border-top: 0; padding-top: 0; }
    .who { display: flex; justify-content: space-between; gap: var(--s-2); width: 100%; font-size: var(--fs-xs); color: var(--muted); } .who b { color: var(--text); font-weight: 600; }
    .plink { color: var(--muted); text-decoration: none; } .plink:hover { text-decoration: underline; color: var(--brand-700); }
    .age { flex: none; } .body { color: var(--ink); overflow-wrap: anywhere; white-space: pre-line; }
    .cats { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .cats li { display: grid; grid-template-columns: minmax(0, 1fr) auto 2rem; gap: var(--s-3); align-items: center; padding: var(--s-2) 0; border-top: 1px solid var(--line); font-size: var(--fs-sm); }
    .cats li:first-child { border-top: 0; } .cats b { text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; }
    .dots { display: inline-flex; gap: var(--s-1); } .dots span { width: 8px; height: 8px; border-radius: 50%; background: var(--slate-50); } .dots span.on { background: var(--brand); }
    .say { font-size: var(--fs-sm); color: var(--text); } .say .link { margin-left: var(--s-1); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.bad { background: var(--rose-50); color: var(--rose); }
    .btn.small { align-self: flex-start; }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field textarea { width: 100%; padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); font: inherit; resize: vertical; }
    /* Q-77: on phones a post row restacks (thumbnail and title, then chips and meta, then status and Edit). */
    @media (max-width: 480px) {
      .bl-banner .pills { flex: 1 1 100%; }
      .upd { margin-left: 0; flex: 1 1 100%; }
      .rows li { grid-template-columns: 56px minmax(0, 1fr); align-items: start; }
      .th { width: 56px; height: 42px; }
      .side { grid-column: 1 / -1; }
      .srch { flex-basis: 100%; }
    }
  `,
})
export class BalitaPosts {
  private readonly access = inject(AccessService);
  private readonly api = inject(ContentApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly barangays = BARANGAY_NAMES;
  protected readonly kinds = KINDS;
  protected readonly whole = WHOLE_LGU;
  protected readonly none = NO_CATEGORY;
  protected readonly tone = toneOf;

  private readonly me = computed(() => this.access.current());
  protected readonly canWrite = computed(() => can(this.me(), 'balita', 'Balita posts', 'Write'));
  protected readonly canPublish = computed(() => can(this.me(), 'balita', 'Balita posts', 'Publish'));
  protected readonly canEvents = computed(() => canOpenSub(this.me(), 'balita', 'events'));
  protected readonly canCats = computed(() => canOpenSub(this.me(), 'balita', 'categories-and-tags'));

  /** The filters live in the web address (spec §2.2). */
  protected readonly f = signal<BalitaFilters>(this.fromQuery());
  protected readonly q = signal(this.f().q);
  protected readonly anyF = computed(() => anyFilter(this.f()));

  private readonly posts = signal<ContentItem[]>([]);
  private readonly comments = signal<StaffComment[]>([]);
  private readonly events = signal<ContentItem[]>([]);
  private readonly cats = signal<Category[]>([]);
  protected readonly postsState = signal<Load>('loading');
  protected readonly postsError = signal('');
  protected readonly commentsState = signal<Load>('loading');
  private readonly eventsState = signal<Load>('loading');
  private readonly readAt = signal<string | null>(null);
  protected readonly stale = signal(false);
  private readonly limit = signal(PAGE);
  protected readonly busy = signal(false);
  protected readonly hiding = signal<StaffComment | null>(null);
  protected readonly reason = signal('');
  protected readonly cmProblem = signal('');

  private readonly refresher = new AutoRefresh(() => this.read(true));

  constructor() {
    effect(() => { this.me(); untracked(() => void this.read(false)); });
    this.refresher.start();
    inject(DestroyRef).onDestroy(() => { this.refresher.stop(); clearTimeout(this.typing); });
  }

  // ------------------------------------------------------------ data
  protected reload() { void this.read(false); }

  /** Reads the four lists. A quiet re-read that fails keeps what is shown and says so on the "Updated" line. */
  private async read(quiet: boolean): Promise<boolean> {
    if (!quiet) { this.postsState.set('loading'); this.commentsState.set('loading'); this.eventsState.set('loading'); }
    const deny = (e: unknown) => e instanceof ApiError && (e.status === 401 || e.status === 403);
    const [p, c, e, k] = await Promise.allSettled([
      this.api.list('/staff/posts'),
      this.api.read<{ items: StaffComment[] }>('/staff/comments'),
      this.canEvents() ? this.api.list('/staff/events') : Promise.reject(new ApiError(403, 'NO_ACCESS', 'Events')),
      this.api.list('/staff/categories'),
    ]);
    let ok = true;
    if (p.status === 'fulfilled') { this.posts.set(p.value.items); this.postsState.set('ok'); }
    else { ok = false; if (!quiet || this.postsState() !== 'ok') { this.postsState.set('error'); this.postsError.set(describeError(p.reason)); } }
    if (c.status === 'fulfilled') { this.comments.set(c.value.items); this.commentsState.set('ok'); }
    else if (deny(c.reason)) this.commentsState.set('denied');
    else { ok = false; if (!quiet || this.commentsState() !== 'ok') this.commentsState.set('error'); }
    if (e.status === 'fulfilled') { this.events.set(e.value.items); this.eventsState.set('ok'); }
    else if (deny(e.reason)) this.eventsState.set('denied');
    else { ok = false; if (!quiet || this.eventsState() !== 'ok') this.eventsState.set('error'); }
    if (k.status === 'fulfilled') this.cats.set(k.value.items.map((x) => ({ key: String(x['key']), name: String(x['name']), status: String(x['status']), sort: Number(x['sort'] ?? 0) })));
    if (ok) this.readAt.set(new Date().toISOString());
    this.stale.set(!ok && !!this.readAt());
    return ok;
  }

  // ------------------------------------------------------------ filters
  private fromQuery(): BalitaFilters {
    const m = this.route.snapshot.queryParamMap;
    const st = m.get('status') ?? 'All';
    return { barangay: m.get('barangay') ?? '', kind: KINDS.includes(m.get('kind') as never) ? m.get('kind')! : '', category: m.get('category') ?? '', status: ['All', 'Published', 'Draft', 'Archived'].includes(st) ? st : 'All', q: m.get('q') ?? '' };
  }
  protected set(change: Partial<BalitaFilters>) {
    const next = { ...this.f(), ...change };
    this.f.set(next);
    this.limit.set(PAGE);
    void this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { barangay: next.barangay || null, kind: next.kind || null, category: next.category || null, status: next.status === 'All' ? null : next.status, q: next.q.trim() || null } });
  }
  protected clear() { this.q.set(''); this.set({ ...NO_FILTERS }); }
  private typing: ReturnType<typeof setTimeout> | undefined;
  /** Search runs on Enter or after 300 ms (spec §2.4). */
  protected typed(v: string) {
    this.q.set(v);
    clearTimeout(this.typing);
    this.typing = setTimeout(() => this.set({ q: v }), 300);
  }
  protected more() { this.limit.update((n) => n + PAGE); }

  // ------------------------------------------------------------ what is shown
  private readonly scoped = computed(() => this.posts().filter((p) => matchesScope(p, this.f())));
  protected readonly tabs = computed(() => {
    const s = this.scoped().filter((p) => matchesSearch(p, this.f().q));
    const n = (st: string) => s.filter((p) => p.status === st).length;
    return [{ key: 'All', n: s.length }, { key: 'Published', n: n('Published') }, { key: 'Draft', n: n('Draft') }, { key: 'Archived', n: n('Archived') }];
  });
  protected readonly shown = computed(() => {
    const f = this.f();
    return this.scoped().filter((p) => (f.status === 'All' || p.status === f.status) && matchesSearch(p, f.q))
      .sort((a, b) => String(b['created_at'] ?? '').localeCompare(String(a['created_at'] ?? '')) || b.id.localeCompare(a.id));
  });
  protected readonly paged = computed(() => this.shown().slice(0, this.limit()));
  private readonly counts = computed(() => commentCounts(this.comments()));
  protected readonly activeCats = computed(() => this.cats().filter((c) => c.status !== 'Hidden').sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)));
  protected readonly hiddenCats = computed(() => this.cats().filter((c) => c.status === 'Hidden'));
  private readonly catMap = computed(() => new Map(this.cats().map((c) => [c.key, c.name])));

  protected readonly figures = computed<Figure[]>(() => {
    const ps = this.postsState(), s = this.scoped(), f = this.f();
    const pub = s.filter((p) => p.status === 'Published').length, dr = s.filter((p) => p.status === 'Draft').length;
    const st = (x: Load): Load => x;
    const evs = this.events().filter((e) => upcoming(e) && eventMatches(e, f)).length;
    return [
      { key: 'pub', label: 'Published posts', icon: 'news', tone: 'tone-brand-soft', state: st(ps), value: pub, sub: "Live in the app's Balita tab", link: { path: '/balita/balita-posts', query: { status: 'Published' } } },
      { key: 'dr', label: 'Drafts', icon: 'doc', tone: 'tone-slate', state: st(ps), value: dr, sub: 'Not published yet', link: { path: '/balita/balita-posts', query: { status: 'Draft' } } },
      { key: 'cm', label: 'New comments', icon: 'bell', tone: 'tone-gold', state: this.commentsState(), value: last24h(this.comments()), sub: 'In the last 24 hours', link: { path: '/balita/balita-posts/comments' } },
      { key: 'ev', label: 'Upcoming events', icon: 'calendar', tone: 'tone-gold', state: this.eventsState(), value: evs, sub: f.kind ? 'In the Events tab · not filtered by kind' : 'In the Events tab', link: this.canEvents() ? { path: '/balita/events' } : null },
    ];
  });

  protected readonly newest = computed(() => [...this.comments()].filter((c) => c.status === 'Visible').sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 3));

  /** Published posts by category, following Barangay and Kind only (spec §2.6). */
  protected readonly byCategory = computed(() => {
    const f = this.f();
    const live = this.posts().filter((p) => p.status === 'Published' && matchesScope(p, { barangay: f.barangay, kind: f.kind, category: '' }));
    const m = new Map<string, number>();
    for (const p of live) m.set(postCategory(p) || NO_CATEGORY, (m.get(postCategory(p) || NO_CATEGORY) ?? 0) + 1);
    const max = Math.max(0, ...m.values());
    return [...m.entries()].map(([key, n]) => ({ key, n, dots: dots(n, max), name: key === NO_CATEGORY ? 'No category' : this.catMap().get(key) ?? key }))
      .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  });

  protected readonly dataPill = computed(() => 'Live data');
  /** Built from the figures only (spec §2.1); the middle sentence is left out while loading or on error. */
  protected readonly bannerText = computed(() => {
    const lead = 'News, notices and reminders residents read from the Balita disc in the middle of the app.';
    const tail = this.canWrite() ? " Write a post and see how it will look on a resident's phone before it goes out." : '';
    if (this.postsState() !== 'ok') return lead + tail;
    const s = this.scoped(), p = s.filter((x) => x.status === 'Published').length, d = s.filter((x) => x.status === 'Draft').length;
    const where = this.f().barangay && this.f().barangay !== WHOLE_LGU ? ' in ' + this.f().barangay : '';
    const live = p === 0 ? 'No posts are live' + where : p === 1 ? '1 post is live' + where : p + ' posts are live' + where;
    const drafts = d === 0 ? '.' : d === 1 ? ' and 1 draft is not published yet.' : ' and ' + d + ' drafts are not published yet.';
    return lead + ' ' + live + drafts + tail;
  });
  protected readonly updated = computed(() => {
    const t = this.readAt();
    if (!t) return '';
    return this.stale() ? "Couldn't update; showing " + clockTime(t) + '. Trying again shortly.' : 'Updated ' + clockTime(t) + ' today';
  });

  // ------------------------------------------------------------ rows
  protected title(p: ContentItem) { return String(p['title'] ?? '') || 'Untitled'; }
  protected photo(p: ContentItem): string | null {
    const m = p['media'];
    return Array.isArray(m) && m.length && (m[0] as { type?: string }).type !== 'video' ? String((m[0] as { file_id: string }).file_id) : null;
  }
  protected kindTone(p: ContentItem) { return String(p['kind'] ?? '').toLowerCase(); }
  protected catName(p: ContentItem) { const k = postCategory(p); return k ? this.catMap().get(k) ?? k : ''; }
  protected audience(p: ContentItem) { return postBarangay(p) || 'Whole LGU'; }
  protected mayEdit(p: ContentItem) { return p.status === 'Draft' ? this.canWrite() : p.status === 'Published' ? this.canPublish() : false; }
  protected meta(p: ContentItem): string {
    if (p.status === 'Published') {
      const off = p['allow_comments'] === false;
      return 'Published ' + shortDate(String(p['published_at'] ?? '')) + (p['published_by'] ? ' by ' + p['published_by'] : '') + ' · ' + (off ? 'Comments off' : commentWords(this.counts().get(p.id) ?? 0));
    }
    if (p.status === 'Draft') {
      const sch = p['scheduled_at'] ? String(p['scheduled_at']) : '';
      return (sch ? 'Scheduled for ' + shortDate(sch) + ', ' + clockTime(sch) : 'Not published') + ' · last edited ' + edited(String(p['updated_at'] ?? ''));
    }
    return 'Archived · last change ' + shortDate(String(p['updated_at'] ?? ''));
  }

  // ------------------------------------------------------------ comments
  protected ageOf(c: StaffComment) { return age(c.created_at); }
  protected ask(c: StaffComment) { this.reason.set(''); this.cmProblem.set(''); this.hiding.set(c); }
  protected async hide(c: StaffComment) {
    this.busy.set(true);
    try {
      const saved = (await this.api.act('/staff/comments', c.id, 'moderate', { action: 'hide', reason: this.reason().trim() })) as unknown as StaffComment;
      this.comments.update((all) => all.map((x) => (x.id === c.id ? { ...x, ...saved } : x)));
      this.hiding.set(null);
    } catch (e) {
      this.hiding.set(null);
      this.cmProblem.set('That did not save: ' + describeError(e));
    } finally { this.busy.set(false); }
  }
}
