import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { ContentApi, ContentItem, ContentList } from '../../core/content-api';
import { clockTime } from '../../core/overview';
import { Icon, toneOf } from '../../core/ui';
import { BalitaExport } from './balita-export';
import { ContentThumb } from './content-thumb';
import { ConfirmDialog } from './live-bits';
import { AutoRefresh } from './live-refresh';
import type { StaffComment } from './post-comments';
import { Sparkline } from './sakuna-charts';
import {
  BARANGAY_NAMES,
  BalitaFilters,
  BalitaSummary,
  Category,
  Change,
  KINDS,
  NO_CATEGORY,
  NO_FILTERS,
  SourceOf,
  WHOLE_LGU,
  age,
  anyFilter,
  change,
  commentWords,
  dots,
  edited,
  postBarangay,
  postCategory,
  scopeQuery,
  shortDate,
  whenText,
} from './balita-data';

type Load = 'loading' | 'ok' | 'error' | 'denied' | 'unavailable';
interface Figure {
  key: string;
  label: string;
  icon: string;
  tone: string;
  state: Load;
  value: number;
  sub: string;
  chg: Change | null;
  daily: number[];
  link: { path: string; query?: Record<string, string> } | null;
}
type Counts = { Draft: number; Published: number; Archived: number };

const PAGE = 20;
/** The server's page size limit on `GET /staff/posts` (1–50). */
const MAX_PAGE = 50;

/**
 * Balita › Balita posts (BALITA-SPEC §2, BL-10, BL-11 and BL-31; Kim's approved mockups 1 to 4). Banner, three
 * filters, four figure cards, the Posts card, New comments and Published by category on the boards' mesh. Every figure
 * is the server's (API-BALITA.md v0.2): the summary for the cards and the category panel, the filtered and paged list
 * with its counts for the Posts card, and the three newest visible comments.
 */
/** Every day the same: a flat line says nothing, so the tile says "No change" instead. */
const flatDays = (d: readonly number[]) => d.length > 1 && d.every((v) => v === d[0]);

@Component({
  selector: 'app-balita-posts',
  imports: [RouterLink, NgTemplateOutlet, Icon, ContentThumb, ConfirmDialog, Sparkline, BalitaExport],
  template: `
    <div class="btop">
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
        @if (canPublish()) { <button type="button" class="btn exp" #expBtn [class.open]="exporting()" [attr.aria-expanded]="exporting()" aria-controls="bl-export" (click)="exporting() ? closeExport() : exporting.set(true)"><app-icon name="download" [size]="16" />Export summary</button> }
      </div>
    </section>
    @if (exporting()) { <app-balita-export id="bl-export" class="xpanel" (closed)="closeExport()" /> }
    </div>
    @if (done()) { <p class="note ok" role="status" tabindex="-1" #doneEl>{{ done() }}</p> }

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
          <a class="card fig lift" [routerLink]="k.link.path" [queryParams]="k.link.query ?? null" [queryParamsHandling]="k.link.query ? 'merge' : null"><ng-container *ngTemplateOutlet="fig; context: { $implicit: k }" /></a>
        } @else {
          <div class="card fig"><ng-container *ngTemplateOutlet="fig; context: { $implicit: k }" /></div>
        }
      }
    </section>
    <ng-template #fig let-k>
      <span class="flab"><span [class]="'kpi-ico ' + k.tone" aria-hidden="true"><app-icon [name]="k.icon" [size]="16" /></span>{{ k.label }}</span>
      @switch (k.state) {
        @case ('ok') {
          <b class="fval">{{ k.value.toLocaleString('en-PH') }}</b><span class="fsub">{{ k.sub }}</span>
          @if (k.chg; as c) {
            <span class="fchg">
              @if (c.n === 0 && flatDays(k.daily)) {
                <span class="chg none">No change</span>
              } @else {
                <span [class]="'chg ' + c.tone" [attr.title]="c.words"><span aria-hidden="true">{{ c.arrow }} {{ c.n.toLocaleString('en-PH') }}</span><span class="sr-only">{{ c.words }}</span></span>
                <app-sparkline [values]="k.daily" [tone]="c.tone" />
              }
            </span>
          }
        }
        @case ('loading') { <span class="fsay">Loading…</span> }
        @case ('denied') { <span class="fsay">Not in your access</span> }
        @case ('unavailable') { <span class="fsay">Not available</span> }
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
        } @else if (!rows().length) {
          @if (anyF()) { <p class="say">No posts match these filters.</p><button type="button" class="btn small" (click)="clear()">Clear filters</button> }
          @else { <p class="say">No posts yet.@if (canWrite()) { <a class="link" routerLink="/balita/balita-posts/new">Write the first one.</a> }</p> }
        } @else {
          <ul class="rows">
            @for (p of rows(); track p.id) {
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
          @if (next()) { <button type="button" class="btn small" [disabled]="moreBusy()" (click)="more()">{{ moreBusy() ? 'Loading…' : 'Show more' }}</button> }
          @if (moreError()) { <p class="note bad" role="alert">Could not load more posts. {{ moreError() }}</p> }
          <p class="muted foot">Showing {{ rows().length }} of {{ total() }} · newest first</p>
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
          @if (commentsState() !== 'denied' && canPublish()) { <p class="muted">Residents see “Hidden by the LGU” in place of a hidden comment.</p> }
          @if (cmProblem()) { <p class="note bad" role="alert">{{ cmProblem() }}</p> }
        </section>

        <section class="card cat" aria-labelledby="bk-h">
          <div class="hrow"><h2 id="bk-h">Published by category</h2>@if (canCats()) { <a class="link" routerLink="/balita/categories-and-tags">Categories &amp; tags</a> }</div>
          @if (catState() === 'loading') { <p class="muted" role="status">Loading…</p> }
          @else if (catState() !== 'ok') { <p class="note bad" role="alert">Could not load.</p><button type="button" class="btn small" (click)="reload()">Try again</button> }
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
    .btop { position: relative; display: flex; flex-direction: column; gap: var(--s-3); }
    .btn.exp { border: 1px solid var(--on-brand-edge); background: var(--on-brand-chip); color: var(--white); font-weight: 500; }
    .btn.exp:hover, .btn.exp.open { background: var(--on-brand-line); }
    .btn.exp:focus-visible { outline: 2px solid var(--white); outline-offset: 2px; }
    /* BL-31: a floating panel under the banner's right edge; inline on phones (spec §6). */
    .xpanel { position: absolute; z-index: 20; right: 0; top: calc(100% + var(--s-2)); width: min(46rem, 100%); }
    .frow { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .psel { position: relative; display: inline-flex; align-items: center; gap: var(--s-1); min-height: var(--ctl-sm); padding: 0 calc(var(--s-6) + var(--s-1)) 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid var(--muted); background: var(--white); color: var(--muted); }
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
    .fchg { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--s-2); margin-top: var(--s-2); padding-top: var(--s-2); border-top: 1px solid var(--line); font-size: var(--fs-xs); color: var(--muted); }
    .chg { font-size: var(--fs-sm); font-weight: 600; font-variant-numeric: tabular-nums; } .chg.good { color: var(--green); } .chg.bad { color: var(--rose); } .chg.none { color: var(--muted); }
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
    .srch { flex: 1 1 12rem; display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid var(--muted); background: var(--white); color: var(--muted); min-width: 0; }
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
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.bad { background: var(--rose-50); color: var(--rose); } .note.ok { background: var(--green-50); color: var(--green); }
    .btn.small { align-self: flex-start; }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field textarea { width: 100%; padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); font: inherit; resize: vertical; }
    /* Q-77: on phones a post row restacks (thumbnail and title, then chips and meta, then status and Edit). */
    @media (max-width: 480px) {
      .bl-banner .pills { flex: 1 1 100%; }
      .btn.exp { flex: 1 1 100%; justify-content: center; }
      .xpanel { position: static; width: auto; }
      .upd { margin-left: 0; flex: 1 1 100%; }
      .rows li { grid-template-columns: 56px minmax(0, 1fr); align-items: start; }
      .th { width: 56px; height: 42px; }
      .side { grid-column: 1 / -1; }
      .srch { flex-basis: 100%; }
    }
  `,
})
export class BalitaPosts {
  protected readonly flatDays = flatDays;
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

  /** The filters live in the web address (spec §2.2); a change of address (a card link, back) is read back here. */
  protected readonly f = signal<BalitaFilters>(this.fromQuery(this.route.snapshot.queryParamMap));
  protected readonly q = signal(this.f().q);
  protected readonly anyF = computed(() => anyFilter(this.f()));

  private readonly summary = signal<BalitaSummary | null>(null);
  protected readonly summaryState = signal<'loading' | 'ok' | 'error'>('loading');
  protected readonly rows = signal<ContentItem[]>([]);
  private readonly counts = signal<Counts | null>(null);
  protected readonly total = signal(0);
  protected readonly next = signal<string | null>(null);
  protected readonly moreBusy = signal(false);
  protected readonly moreError = signal('');
  protected readonly newest = signal<StaffComment[]>([]);
  private readonly cats = signal<Category[]>([]);
  protected readonly postsState = signal<Load>('loading');
  protected readonly postsError = signal('');
  protected readonly commentsState = signal<Load>('loading');
  private readonly readAt = signal<string | null>(null);
  protected readonly stale = signal(false);
  protected readonly busy = signal(false);
  protected readonly hiding = signal<StaffComment | null>(null);
  protected readonly reason = signal('');
  protected readonly cmProblem = signal('');
  protected readonly exporting = signal(false);
  private readonly expBtn = viewChild<ElementRef<HTMLButtonElement>>('expBtn');
  /** Each read is numbered, so a reply to an older filter never replaces a newer one. */
  private seqList = 0;
  private seqSummary = 0;

  private readonly refresher = new AutoRefresh(() => this.read(true));

  /** What a publish or a schedule on the post page did; it comes back here with that notice. */
  protected readonly done = signal((this.router.getCurrentNavigation()?.extras.state as { notice?: string } | undefined)?.notice ?? '');
  private readonly doneEl = viewChild<ElementRef<HTMLElement>>('doneEl');

  constructor() {
    if (this.done()) setTimeout(() => this.doneEl()?.nativeElement.focus());
    effect(() => {
      this.me();
      untracked(() => void this.read(false));
    });
    const sub = this.route.queryParamMap.subscribe((m) => {
      const next = this.fromQuery(m),
        cur = this.f();
      if (JSON.stringify(next) === JSON.stringify(cur)) return;
      const scope = next.barangay !== cur.barangay || next.kind !== cur.kind || next.category !== cur.category;
      this.f.set(next);
      this.q.set(next.q);
      if (scope) void this.readSummary(false);
      void this.readList(false);
    });
    this.refresher.start();
    inject(DestroyRef).onDestroy(() => {
      this.refresher.stop();
      clearTimeout(this.typing);
      sub.unsubscribe();
    });
  }

  // ------------------------------------------------------------ data
  protected reload() {
    void this.read(false);
  }

  /** Reads the summary, the list, the newest comments and the categories. A quiet re-read that fails keeps what is shown. */
  private async read(quiet: boolean): Promise<boolean> {
    const [s, l, c] = await Promise.all([this.readSummary(quiet), this.readList(quiet), this.readComments(quiet), this.readCats()]);
    const ok = s && l && c;
    if (ok) this.readAt.set(new Date().toISOString());
    this.stale.set(!ok && !!this.readAt());
    return ok;
  }
  private async readSummary(quiet: boolean): Promise<boolean> {
    const n = ++this.seqSummary;
    if (!quiet) this.summaryState.set('loading');
    try {
      const s = await this.api.read<BalitaSummary>('/staff/balita/summary', scopeQuery(this.f()));
      if (n !== this.seqSummary) return true;
      this.summary.set(s);
      this.summaryState.set('ok');
      return true;
    } catch {
      if (n === this.seqSummary && (!quiet || this.summaryState() !== 'ok')) this.summaryState.set('error');
      return false;
    }
  }
  private listQuery(limit: number, cursor?: string | null) {
    const f = this.f();
    return {
      ...scopeQuery(f),
      status: f.status === 'All' ? null : f.status,
      q: f.q.trim() || null,
      sort: 'created',
      limit,
      cursor: cursor ?? null,
    };
  }
  private adoptList(r: ContentList & { total?: number }) {
    const c = r.counts ?? {};
    this.counts.set({ Draft: c['Draft'] ?? 0, Published: c['Published'] ?? 0, Archived: c['Archived'] ?? 0 });
    this.total.set(r.total ?? r.items.length);
  }
  /** The first page (a quiet re-read keeps as many rows as are shown, up to the server's page limit). */
  private async readList(quiet: boolean): Promise<boolean> {
    const n = ++this.seqList;
    const shown = this.rows().length;
    if (!quiet) {
      this.postsState.set('loading');
      this.moreError.set('');
    }
    try {
      // More rows on screen than one page can hold: re-read only the counts and keep the rows.
      const keep = quiet && shown > MAX_PAGE;
      const r = (await this.api.list('/staff/posts', this.listQuery(keep ? 1 : quiet ? Math.max(PAGE, shown) : PAGE))) as ContentList & {
        total?: number;
      };
      if (n !== this.seqList) return true;
      this.adoptList(r);
      if (!keep) {
        this.rows.set(r.items);
        this.next.set(r.next_cursor ?? null);
      }
      this.postsState.set('ok');
      return true;
    } catch (e) {
      if (n === this.seqList && (!quiet || this.postsState() !== 'ok')) {
        this.postsState.set('error');
        this.postsError.set(describeError(e));
      }
      return false;
    }
  }
  protected async more() {
    const n = this.seqList;
    this.moreBusy.set(true);
    this.moreError.set('');
    try {
      const r = (await this.api.list('/staff/posts', this.listQuery(PAGE, this.next()))) as ContentList & { total?: number };
      if (n !== this.seqList) return;
      const seen = new Set(this.rows().map((x) => x.id));
      this.rows.update((v) => [...v, ...r.items.filter((x) => !seen.has(x.id))]);
      this.next.set(r.next_cursor ?? null);
      this.adoptList(r);
    } catch (e) {
      this.moreError.set(describeError(e));
    } finally {
      this.moreBusy.set(false);
    }
  }
  /** "New comments": the three newest visible ones, from all posts (API-BALITA.md §3). */
  private async readComments(quiet: boolean): Promise<boolean> {
    if (!quiet) this.commentsState.set('loading');
    try {
      this.newest.set(
        (await this.api.read<{ items: StaffComment[] }>('/staff/comments', { status: 'Visible', limit: 3 })).items.slice(0, 3),
      );
      this.commentsState.set('ok');
      return true;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        this.commentsState.set('denied');
        return true;
      }
      if (!quiet || this.commentsState() !== 'ok') this.commentsState.set('error');
      return false;
    }
  }
  private async readCats(): Promise<boolean> {
    try {
      const k = await this.api.list('/staff/categories');
      this.cats.set(
        k.items.map((x) => ({ key: String(x['key']), name: String(x['name']), status: String(x['status']), sort: Number(x['sort'] ?? 0) })),
      );
    } catch {
      /* The select then lists "No category" only; the rows show the category key. */
    }
    return true;
  }

  // ------------------------------------------------------------ filters
  private fromQuery(m: ParamMap): BalitaFilters {
    const st = m.get('status') ?? 'All';
    return {
      barangay: m.get('barangay') ?? '',
      kind: KINDS.includes(m.get('kind') as never) ? m.get('kind')! : '',
      category: m.get('category') ?? '',
      status: ['All', 'Published', 'Draft', 'Archived'].includes(st) ? st : 'All',
      q: m.get('q') ?? '',
    };
  }
  /** Writes the filters to the address; the subscription above reads them back and asks the server. */
  protected set(change: Partial<BalitaFilters>) {
    const next = { ...this.f(), ...change };
    void this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParams: {
        barangay: next.barangay || null,
        kind: next.kind || null,
        category: next.category || null,
        status: next.status === 'All' ? null : next.status,
        q: next.q.trim() || null,
      },
    });
  }
  protected clear() {
    this.q.set('');
    this.set({ ...NO_FILTERS });
  }
  private typing: ReturnType<typeof setTimeout> | undefined;
  /** Search runs on Enter or after 300 ms (spec §2.4). */
  protected typed(v: string) {
    this.q.set(v);
    clearTimeout(this.typing);
    this.typing = setTimeout(() => this.set({ q: v }), 300);
  }

  // ------------------------------------------------------------ what is shown
  protected readonly tabs = computed(() => {
    const c = this.counts() ?? { Draft: 0, Published: 0, Archived: 0 };
    return [
      { key: 'All', n: c.Draft + c.Published + c.Archived },
      { key: 'Published', n: c.Published },
      { key: 'Draft', n: c.Draft },
      { key: 'Archived', n: c.Archived },
    ];
  });
  protected readonly activeCats = computed(() =>
    this.cats()
      .filter((c) => c.status !== 'Hidden')
      .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)),
  );
  protected readonly hiddenCats = computed(() => this.cats().filter((c) => c.status === 'Hidden'));
  private readonly catMap = computed(() => new Map(this.cats().map((c) => [c.key, c.name])));

  /** A card's state from its Source: denied is "Not in your access", never 0 (API-BALITA.md §2). */
  private stateOf(s: SourceOf<unknown> | undefined): Load {
    if (this.summaryState() !== 'ok') return this.summaryState() === 'loading' ? 'loading' : 'error';
    if (!s || s.status === 'unavailable' || s.data === null) return s?.status === 'denied' ? 'denied' : 'unavailable';
    return s.status === 'denied' ? 'denied' : 'ok';
  }
  protected readonly figures = computed<Figure[]>(() => {
    const s = this.summary(),
      f = this.f();
    const pub = s?.published.data,
      dr = s?.drafts.data,
      cm = s?.comments.data,
      ev = s?.upcoming_events.data;
    const days = (d: { daily: { value: number }[] } | null | undefined) => (d?.daily ?? []).map((x) => x.value);
    const sched = dr?.scheduled ?? 0;
    return [
      {
        key: 'pub',
        label: 'Published posts',
        icon: 'news',
        tone: 'tone-brand-soft',
        state: this.stateOf(s?.published),
        value: pub?.now ?? 0,
        sub: "Live in the app's Balita tab",
        chg: pub ? change(pub.now, pub.then_30d, true, '30 days ago') : null,
        daily: days(pub),
        link: { path: '/balita/balita-posts', query: { status: 'Published' } },
      },
      {
        key: 'dr',
        label: 'Drafts',
        icon: 'doc',
        tone: 'tone-slate',
        state: this.stateOf(s?.drafts),
        value: dr?.now ?? 0,
        sub: sched ? 'Not published yet · ' + sched + ' scheduled' : 'Not published yet',
        chg: dr ? change(dr.now, dr.then_30d, false, '30 days ago') : null,
        daily: days(dr),
        link: { path: '/balita/balita-posts', query: { status: 'Draft' } },
      },
      {
        key: 'cm',
        label: 'New comments',
        icon: 'bell',
        tone: 'tone-gold',
        state: this.stateOf(s?.comments),
        value: cm?.last_24h ?? 0,
        sub: 'In the last 24 hours',
        chg: cm ? change(cm.last_24h, cm.previous_24h, false, 'the 24 hours before') : null,
        daily: days(cm),
        link: { path: '/balita/balita-posts/comments' },
      },
      {
        key: 'ev',
        label: 'Upcoming events',
        icon: 'calendar',
        tone: 'tone-gold',
        state: this.stateOf(s?.upcoming_events),
        value: ev?.now ?? 0,
        sub: f.kind ? 'In the Events tab · not filtered by kind' : 'In the Events tab',
        chg: ev ? change(ev.now, ev.then_30d, true, '30 days ago') : null,
        daily: days(ev),
        link: this.canEvents() ? { path: '/balita/events' } : null,
      },
    ];
  });

  /** Published posts by category, from the summary (Barangay and Kind apply, Category does not; spec §2.6). */
  protected readonly catState = computed<Load>(() => this.stateOf(this.summary()?.by_category));
  protected readonly byCategory = computed(() => {
    const rows = (this.summary()?.by_category.data ?? []).filter((r) => r.count > 0);
    const max = Math.max(0, ...rows.map((r) => r.count));
    return rows
      .map((r) => ({
        key: r.key ?? NO_CATEGORY,
        n: r.count,
        dots: dots(r.count, max),
        name: r.key === null ? 'No category' : (r.name || this.catMap().get(r.key) || r.key) + (r.hidden ? ' (hidden)' : ''),
      }))
      .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  });

  /** "Test data" when the server says its figures are (spec §8); otherwise "Live data". */
  protected readonly dataPill = computed(() => (this.summary()?.test_data ? 'Test data' : 'Live data'));
  /** Built from the figures only (spec §2.1); the middle sentence is left out while loading or on error. */
  protected readonly bannerText = computed(() => {
    const lead = 'News, notices and reminders residents read from the Balita disc in the middle of the app.';
    const tail = this.canWrite() ? " Write a post and see how it will look on a resident's phone before it goes out." : '';
    const s = this.summary(),
      pub = s?.published.data,
      dr = s?.drafts.data;
    if (this.summaryState() !== 'ok' || !pub || !dr) return lead + tail;
    const p = pub.now,
      d = dr.now;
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
  protected title(p: ContentItem) {
    return String(p['title'] ?? '') || 'Untitled';
  }
  protected photo(p: ContentItem): string | null {
    const m = p['media'];
    return Array.isArray(m) && m.length && (m[0] as { type?: string }).type !== 'video'
      ? String((m[0] as { file_id: string }).file_id)
      : null;
  }
  protected kindTone(p: ContentItem) {
    return String(p['kind'] ?? '').toLowerCase();
  }
  protected catName(p: ContentItem) {
    const k = postCategory(p);
    return k ? (this.catMap().get(k) ?? k) : '';
  }
  protected audience(p: ContentItem) {
    return postBarangay(p) || 'Whole LGU';
  }
  protected mayEdit(p: ContentItem) {
    return p.status === 'Draft' ? this.canWrite() : p.status === 'Published' ? this.canPublish() : false;
  }
  protected meta(p: ContentItem): string {
    if (p.status === 'Published') {
      const off = p['allow_comments'] === false;
      return (
        'Published ' +
        shortDate(String(p['published_at'] ?? '')) +
        (p['published_by'] ? ' by ' + p['published_by'] : '') +
        ' · ' +
        (off ? 'Comments off' : commentWords(Number(p['comment_count'] ?? 0)))
      );
    }
    if (p.status === 'Draft') {
      const sch = p['scheduled_at'] ? String(p['scheduled_at']) : '';
      return (sch ? 'Scheduled for ' + whenText(sch) : 'Not published') + ' · last edited ' + edited(String(p['updated_at'] ?? ''));
    }
    return 'Archived · last change ' + shortDate(String(p['updated_at'] ?? ''));
  }

  // ------------------------------------------------------------ comments
  protected ageOf(c: StaffComment) {
    return age(c.created_at);
  }
  protected ask(c: StaffComment) {
    this.reason.set('');
    this.cmProblem.set('');
    this.hiding.set(c);
  }
  protected async hide(c: StaffComment) {
    this.busy.set(true);
    try {
      await this.api.act('/staff/comments', c.id, 'moderate', { action: 'hide', reason: this.reason().trim() });
      this.newest.update((all) => all.filter((x) => x.id !== c.id));
      this.hiding.set(null);
      // The next newest visible comment moves up, and the card's count follows.
      void this.readComments(true);
      void this.readSummary(true);
    } catch (e) {
      this.hiding.set(null);
      this.cmProblem.set('That did not save: ' + describeError(e));
    } finally {
      this.busy.set(false);
    }
  }

  // ------------------------------------------------------------ export (BL-31)
  protected closeExport() {
    this.exporting.set(false);
    setTimeout(() => this.expBtn()?.nativeElement.focus());
  }
}
