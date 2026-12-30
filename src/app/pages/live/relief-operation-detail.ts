import { Component, DestroyRef, ElementRef, Injector, afterRenderEffect, computed, effect, inject, signal, untracked } from '@angular/core';
import { Pager, pageOf } from '../pager';
import { fromUnits, planKey, siteDays, toUnits } from '../../core/relief-plan';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import { dayTime, fmtDate, oldest, shownFrom } from '../../core/dates';
import { isRefused, notTheirs } from '../../core/refused-read';
import {
  ReliefApi,
  type ReliefCloseImpact,
  type ReliefContextInventory,
  type ReliefCycle,
  type ReliefPlanRead,
} from '../../core/relief-api';
import { reliefCatalogueShown, seesAllRelief } from '../../core/relief-catalogue-access';
import { CurrentRound, canStartRound, getsByOperation } from '../../core/relief-current-round';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefListsApi } from '../../core/relief-lists-api';
import { DisastersApi, canReadDisasters } from '../../core/disasters-api';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { BackLink } from '../back-link';
import { NotHere } from '../not-here';
import { revealPart } from '../reveal-alert';
import { RELIEF_STYLES, ReliefRulePending, ReliefTabs } from './relief-kit';
import { ReliefUnfinished } from './relief-unfinished-note';
import { ReliefPlanChange } from './relief-plan-change';
import { ReliefListsCard } from './relief-lists-card';
import {
  archiveError,
  countHandedOut,
  handedOutText,
  operationDates,
  operationStatus,
  takesPlan,
  type HandedOut,
} from './relief-operations';
import { TypedParts, typedWork } from '../../core/typed-work';
import { barangaysText } from '../../core/barangays';
import { qtyUnit } from '../../core/relief-qty';
import { CloseReportInput, closeReport, closeReportSheet } from '../../core/relief-close-report';
import { printSheet } from '../../core/print';

/**
 * One relief operation on a page of its own (redesign brief, 21 Dec 2026), from today's data: what it is, what families
 * get in it (owner, 22 Dec 2026: each program's allowance, changed from here, and Add a program; the Programs tab is
 * gone), and its requests by stage, handed out included. Closing stays one form, on Operations (Close operation here opens it
 * there). Relief stage C: a draft is finished and started in New operation (Finish and start), and the distribution
 * plan shows each barangay's planned quantity against the stock free to give, the families waiting and those served.
 */
@Component({
  selector: 'app-relief-operation-detail',
  imports: [RouterLink, ReliefTabs, ReliefRulePending, ReliefUnfinished, ReliefPlanChange, ReliefListsCard, Icon, BackLink, Pager, NotHere],
  providers: [TypedParts],
  template: `
    <app-relief-tabs scope="none" active="operations" />
    @if (!allowed()) {
      <p class="rnote" role="status">Sign in with your own staff account to see relief operations.</p>
    } @else {
      <header class="rhead">
        <a class="rlink" appBackLink="/sakuna/relief-and-logistics/operations" #bk="back"
          ><app-icon name="back" [size]="14" />{{ bk.label('Operations') }}</a
        >
        @if (op(); as c) {
          <h2>{{ c.name }}</h2>
          @let st = statusOf(c);
          <span class="pill {{ st.tone }}">{{ st.label }}</span>
          <span class="sp"></span>
          <button type="button" class="ibtn" aria-label="Refresh" title="Refresh" [disabled]="busy()" (click)="load()">
            <app-icon name="rotate" [size]="16" />
          </button>
          @if (c.draft && !c.closed_at && mayStart()) {
            <a class="btn small primary" routerLink="/sakuna/relief-and-logistics/next-round" [queryParams]="{ draft: c.id }">Finish and start</a>
          }
          @if (open() && catalogue()) {
            <a class="btn small" routerLink="/sakuna/relief-and-logistics/operations" [queryParams]="{ close: c.id }">{{ c.draft ? 'Put the draft away' : 'Close operation' }}</a>
          } @else if (c.archived_at !== undefined && catalogue()) {
            <!-- Archived operations (22 Dec 2026): a closed operation is put away here or on Operations, and brought back. -->
            @if (c.archived_at) {
              <button type="button" class="btn small" [disabled]="busy()" (click)="archive(c, false)">Bring back</button>
            } @else if (c.closed_at || !c.active) {
              <button type="button" class="btn small" [disabled]="busy()" (click)="archive(c, true)">Archive</button>
            }
          }
        } @else {
          <h2>Relief operation</h2>
        }
      </header>
      @if (missing()) {
        <app-not-here what="relief operation" [why]="missing()" to="/sakuna/relief-and-logistics/operations" label="Back to Operations" />
      } @else if (failure(); as why) {
        <div class="rnote bad" role="alert">
          <p>{{ why }}</p>
          <div class="racts"><button type="button" class="btn small" [disabled]="busy()" (click)="load()">Try again</button></div>
        </div>
      } @else if (!op()) {
        <p class="rhint" role="status">Reading the operation…</p>
      }
      <app-relief-rule-pending />
      <!-- Matrix S S7.11: a program whose move out of or into this operation was left unfinished, with Finish the move. -->
      <app-relief-unfinished [operation]="id" (finished)="load()" />
      @if (archiveDone()) {
        <p class="rnote" role="status">{{ archiveDone() }}</p>
      } @else if (op()?.archived_at; as at) {
        <p class="rnote" role="note">Archived {{ day(at) }}. It is kept for the records, under Archived on Operations.</p>
      }
      @if (op(); as c) {
        <!-- Owner, 22 Dec 2026 ("no dead space"): the few facts about it run across one short strip, so the two cards
             below share the width instead of three narrow cards with an empty one. -->
        <section class="rcard about" aria-labelledby="op-about">
          <h3 id="op-about">Details</h3>
          <dl class="rrows">
            <!-- FI-32 (matrix G): the disaster it serves, by name, opening its page for someone who can open it. -->
            <div><dt>Kind</dt><dd>{{ c.kind === 'disaster' || c.event_id ? 'Disaster' : 'Regular' }}@if (disaster(); as d) { · <a class="rlink" [routerLink]="['/sakuna/disasters', d.id]">{{ d.name }}</a> }</dd></div>
            <div><dt>Dates</dt><dd>{{ dates(c) }}</dd></div>
            <div><dt>Code</dt><dd class="rmono">{{ c.code }}</dd></div>
            @if (served(c); as where) {
              <div><dt>Serves</dt><dd>{{ where }}</dd></div>
            }
            @if (!c.sites?.length) {
              <!-- Ella (22 Dec 2026), "where do the goods come from": without a plan, staff choose on hand-out day. -->
              <div><dt>Goods from</dt><dd>Chosen on hand-out day</dd></div>
            }
            @if (!open() && c.close_reason) {
              <div class="why"><dt>Why it closed</dt><dd>{{ c.close_reason }}</dd></div>
            }
          </dl>
        </section>
        <div class="opgrid" [class.one]="!showsGets()">
          @if (showsGets()) {
          <section class="rcard" aria-labelledby="op-programs">
            <h3 id="op-programs">What families get</h3>
            @if (gets(); as list) {
              @if (list.length) {
                <ul class="gets">
                  @for (g of list; track g.key) {
                    <li>
                      <div class="gh">
                        <b>{{ g.program }}</b>
                        <!-- Matrix S S2.79 (25 Dec 2026): a closed operation's allowances are not changed from it. -->
                        @if (g.canMove && open()) {
                          <a class="btn small" [routerLink]="['/sakuna/relief-and-logistics/program-rules', g.key]" [attr.aria-label]="'Change what families get from ' + g.program">Change</a>
                        }
                      </div>
                      @if (g.summary) {
                        <span class="gl">{{ g.summary }}</span>
                      }
                    </li>
                  }
                </ul>
              } @else if (!programsFailed()) {
                <!-- D2 (25 Dec 2026): only the Super Admin is sent every program, so only they read that there is none. -->
                <p class="rhint">{{ ownOnly() ? (open() ? 'No program you can see gives relief in it yet.' : 'None you can see.') : open() ? 'No program gives relief in it yet.' : 'None now.' }}</p>
              }
              @if (programsFrom(); as from) {
                <p class="rnote warn" role="status">What families get could not be read again.{{ from }} <button type="button" class="rlink" (click)="readPrograms()">Try again</button></p>
              } @else if (programsFailed()) {
                <p class="rnote warn" role="status">The relief programs could not all be read, so this can’t show everything families get. <button type="button" class="rlink" (click)="readPrograms()">Try again</button></p>
              }
            } @else {
              <p class="rhint" role="status">Reading what families get…</p>
            }
            @if (addable() && (others().length || canMakeProgram())) {
              <!-- The old Programs list's "Give relief from another program", moved here; a menu over the page, so opening
                   it does not stretch the cards beside it. Matrix S S7.13 (25 Dec 2026): a real button (a summary read as
                   plain text), and the programs giving relief in another operation are listed too, to move here. -->
              <div class="racts rfoot">
                <div class="addp" (keydown.escape)="addOpen.set(false)">
                  <button type="button" class="btn small" aria-controls="op-add-menu" [attr.aria-expanded]="addOpen()" (click)="addOpen.set(!addOpen())">
                    <app-icon name="plus" [size]="14" />Add a program
                  </button>
                  @if (addOpen()) {
                    <div class="menu" id="op-add-menu">
                      @if (others().length) {
                        <p class="rhint">Its allowance opens with {{ c.name }} chosen. Check it, then publish.</p>
                        <ul>
                          @for (p of others(); track p.key) {
                            <li>
                              <a [routerLink]="['/sakuna/relief-and-logistics/program-rules', p.key]" [queryParams]="{ operation: c.id }">{{ p.label }}</a>
                              @if (p.note) {
                                <small>{{ p.note }}</small>
                              }
                            </li>
                          }
                        </ul>
                      }
                      @if (canMakeProgram()) {
                        <a class="mk" routerLink="/tulong/programs">Make a new program in Tulong › Programs</a>
                      }
                    </div>
                  }
                </div>
              </div>
            }
          </section>
          }
          <section class="rcard fams" aria-labelledby="op-requests">
            <h3 id="op-requests">Families</h3>
            @if (impact(); as n) {
              <dl class="figs">
                <div><dt>Approved</dt><dd>{{ n.approved }}</dd></div>
                <div><dt>To review</dt><dd>{{ n.under_review }}</dd></div>
                <div><dt>Waiting</dt><dd>{{ n.waiting }}</dd></div>
                @if (handed(); as h) {
                  <!-- Owner, 22 Dec 2026: the families handed out to, as on Operations. -->
                  <div><dt>Handed out</dt><dd [class.wait]="h === 'reading' || h === 'failed'">{{ handedText(h) }}</dd></div>
                }
              </dl>
            } @else if (!impactError()) {
              <p class="rhint" role="status">{{ busy() ? 'Counting its requests…' : 'Its requests are not counted yet.' }}</p>
            }
            @if (countsNote(); as note) {
              <p class="rhint" role="status">{{ note }} <button type="button" class="rlink" [disabled]="busy()" (click)="load()">Try again</button></p>
            }
            <div class="racts rfoot">
              <a class="btn small" routerLink="/sakuna/relief-and-logistics/needs" [queryParams]="{ cycle_id: id, stage: 'all' }">Requests</a>
              <a class="btn small" routerLink="/sakuna/relief-and-logistics/distribution-lookup">Hand out</a>
            </div>
          </section>
        </div>
        @if (report(); as r) {
          <!-- DR-48 (24 Dec 2026): a closed operation gives its closing report, the assistance part of the DROMIC terminal
               report: who was served, what was given by barangay, and what was still open when it closed. -->
          <section class="rcard report" id="op-report" tabindex="-1" aria-labelledby="op-report-h">
            <div class="rtitle"><h2 id="op-report-h">Closing report</h2><span class="sp"></span><button type="button" class="btn small" [disabled]="reportReading()" (click)="printReport()"><app-icon name="print" [size]="14" />{{ reportReading() ? 'Reading…' : 'Print' }}</button></div>
            <dl class="figs rfigs">
              <div><dt>Families handed out to</dt><dd>{{ r.families }}</dd></div>
              <div><dt>Handed out</dt><dd class="txt">{{ r.given }}</dd></div>
              <div><dt>Approved, not collected</dt><dd>{{ r.approved }}</dd></div>
              <div><dt>Under review or waiting</dt><dd>{{ r.pending }}</dd></div>
            </dl>
            <!-- D2 (25 Dec 2026): that count comes from the requests this person may open; the others are the operation's own. -->
            @if (ownOnly()) { <p class="rhint">Families handed out to are counted only in the relief programs and barangays you can open.</p> }
            @if (r.rows.length) {
              <div class="scroll-x">
                <table class="ptable as-cards wide">
                  <caption class="sr-only">Handed out by barangay</caption>
                  <thead><tr><th scope="col">Barangay</th><th scope="col">Item</th><th scope="col" class="num">Handed out</th><th scope="col" class="num">Families</th></tr></thead>
                  <tbody>
                    @for (x of r.rows; track $index) {
                      <tr><td data-label="Barangay">{{ x.barangay }}</td><td data-label="Item">{{ x.item }}</td><td class="num" data-label="Handed out">{{ x.given }}</td><td class="num" data-label="Families">{{ x.families }}</td></tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </section>
        }
        @if (c.event_id && !c.draft) {
          <!-- S9 (decided 26 Dec 2026): in a disaster, families on a list approved once get their relief without a request. -->
          <app-relief-lists-card [operation]="c.id" [turn]="turn()" />
        }
        @if (c.sites?.length || mayPlan() || planDone()) {
          <section class="rcard" aria-labelledby="op-plan">
            <div class="rtitle">
              <h2 id="op-plan">Where goods come from</h2><span class="sp"></span>
              @if (c.sites?.length) {
                <span class="rhint">{{ c.sites!.length }} {{ c.sites!.length === 1 ? 'barangay row' : 'barangay rows' }}</span>
              }
              <!-- R6 (25 Dec 2026): needs that come in once it runs go into its plan, not into a second operation. -->
              @if (mayPlan() && planReady() && !planning() && !unassigned()) {
                <button type="button" class="btn small" (click)="openPlan()">{{ opening() ? 'Opening…' : c.sites?.length ? 'Change the plan' : 'Plan by barangay' }}</button>
              }
            </div>
            @if (planDone()) {
              <p class="rnote" role="status">{{ planDone() }}</p>
            }
            @if (planError()) {
              <p class="rnote bad" role="alert">{{ planError() }} <button type="button" class="btn small" (click)="load()">Try again</button></p>
            }
            <!-- 25 Dec 2026: someone with no warehouse of their own got empty boxes and a plan they could never save. -->
            @if (mayPlan() && unassigned() && !planning()) {
              <p class="rnote" role="status">You aren’t assigned to a warehouse yet, so you can’t {{ c.sites?.length ? 'change this plan' : 'plan this by barangay' }}. Ask the Super Admin.</p>
            }
            @if (planning() && mayPlan()) {
              <app-relief-plan-change [op]="c" [plan]="plan()" (saved)="planSaved($event)" (cancelled)="closePlan()" (again)="planAgain()" />
            } @else if (!c.sites?.length) {
              @if (mayPlan()) { <p class="rhint">No plan yet, so staff choose the warehouse on hand-out day. Plan by barangay when you know which ones need relief.</p> }
            } @else if (planRows(); as list) {
              <div class="scroll-x">
                <!-- FI-57 (24 Dec 2026): below 60rem each row is a short card (styles.css, table.as-cards.wide). -->
                <table class="ptable as-cards wide">
                  <caption class="sr-only">Where goods come from, against stock and requests now</caption>
                  <thead>
                    <tr>
                      <th scope="col">Barangay</th><th scope="col">From warehouse</th><th scope="col">Item</th>
                      <th scope="col" class="num">To give</th><th scope="col" class="num">Free to give</th>
                      <th scope="col" class="num">Approved</th><th scope="col" class="num">Handed out</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (r of shownPlan(); track r.id) {
                      <tr>
                        <!-- F3 (25 Dec 2026): the days set for the barangay were shown only while the plan was made. -->
                        <td data-label="Barangay">{{ r.barangay }}@if (r.days) { <small>{{ r.days }}</small> }</td><td data-label="From warehouse">{{ r.warehouse }}</td><td data-label="Item">{{ r.item }}</td>
                        <td class="num" data-label="To give">{{ r.planned }}</td>
                        <td class="num" data-label="Free to give" [class.short]="r.short">{{ r.free }}@if (r.short) { <span class="sr-only"> (less than is still to hand out)</span> }</td>
                        <td class="num" data-label="Approved">{{ r.waiting }}</td><td class="num" data-label="Handed out">{{ r.handed }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              <app-pager [total]="list.length" [(page)]="planPage" />
              @if (shortNote(); as note) {
                <p class="rnote warn" role="status">{{ note }}</p>
              }
            } @else if (!planError()) {
              <p class="rhint" role="status">{{ busy() || planReading() ? 'Reading the plan against the stock now…' : 'The plan is not read yet.' }}</p>
            }
          </section>
        }
      }
    }
  `,
  styles: [
    RELIEF_STYLES,
    `
      /* Review at 1017 px (22 Dec 2026): Families is the wider card, so its four figures sit on one line and What families
         get, beside it, has no empty band above its button. */
      .opgrid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr); gap: var(--s-3); align-items: stretch; }
      .fams { container-type: inline-size; }
      .fams .figs { flex: 1 1 auto; }
      @container (min-width: 22rem) { .fams .figs { grid-template-columns: repeat(4, minmax(0, 1fr)); } .fams .figs > div { padding: var(--s-2); } }
      .about { flex-direction: row; flex-wrap: wrap; align-items: baseline; column-gap: var(--s-5); }
      .about h3 { flex: 0 0 100%; }
      /* The facts spread evenly across the strip, so it never ends part-way with an empty right end. */
      .about .rrows { flex: 1 1 auto; display: flex; flex-flow: row wrap; gap: var(--s-2) var(--s-5); }
      .about .rrows > div { flex: 1 1 9rem; display: flex; flex-direction: column; gap: var(--s-0); padding: 0; border-top: 0; }
      .about .rrows > .why { flex-basis: 100%; }
      .opgrid.one { grid-template-columns: minmax(0, 1fr); }
      @media (max-width: 1000px) { .opgrid { grid-template-columns: minmax(0, 1fr); } }
      .gets { flex: 1 1 auto; margin: 0; padding: 0; list-style: none; display: grid; align-content: space-evenly; gap: var(--s-2); }
      .gets li { display: grid; gap: var(--s-0); padding-top: var(--s-2); border-top: 1px solid var(--line); }
      .gets li:first-child { padding-top: 0; border-top: 0; }
      .gets .gh { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); }
      .gets b { font-weight: 500; color: var(--ink); font-size: var(--fs-sm); }
      .gets .gl { color: var(--text); font-size: var(--fs-sm); }
      .addp { position: relative; }
      .addp .menu { position: absolute; z-index: 5; left: 0; top: calc(100% + var(--s-1)); width: max-content; min-width: 16rem; max-width: 22rem; max-height: 20rem; overflow: auto;
        display: grid; gap: var(--s-2); padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); box-shadow: var(--shadow); }
      .addp ul { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--s-1); }
      .addp li { display: flex; align-items: baseline; gap: var(--s-2); font-size: var(--fs-sm); }
      .addp li small { color: var(--muted); font-size: var(--fs-xs); }
      .addp a { color: var(--brand-700); font-weight: 500; text-decoration: none; } .addp a:hover { text-decoration: underline; }
      .addp .mk { padding-top: var(--s-2); border-top: 1px solid var(--line); font-size: var(--fs-sm); }
      .addp .menu > .mk:first-child { padding-top: 0; border-top: 0; }
      .figs dd.wait { font-size: var(--fs-sm); font-weight: 400; color: var(--muted); }
      /* Two by two where the card is narrow; on one line where it is wide enough (above). */
      .figs { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-2); }
      .ptable { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); }
      .report .rfigs { grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); }
      .report .figs dd.txt { font-size: var(--fs-sm); font-weight: 500; }
      .ptable th { text-align: left; font-weight: 500; color: var(--muted); padding: var(--s-1) var(--s-2); border-bottom: 1px solid var(--line); white-space: nowrap; }
      .ptable td { padding: var(--s-2); border-bottom: 1px solid var(--line); color: var(--ink); }
      /* The hand-out days sit under the barangay's name, on a phone's card too (its cells are flex rows there). */
      .ptable td:first-child { flex-wrap: wrap; }
      .ptable td small { display: block; flex: 1 0 100%; color: var(--muted); font-size: var(--fs-xs); font-weight: 400; }
      .ptable .num { white-space: nowrap; } .ptable td.short { color: var(--rose); font-weight: 500; }
      .figs > div { display: flex; flex-direction: column; justify-content: space-between; gap: var(--s-2); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); }
      .figs dt { font-size: var(--fs-sm); color: var(--text); }
      .figs dd { margin: 0; font-size: var(--fs-xl); font-weight: 600; color: var(--ink); }
    `,
  ],
})
export class ReliefOperationDetailPage {
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly api = inject(ReliefApi);
  private readonly current = inject(CurrentRound);
  private readonly intakes = inject(ReliefIntakeApi);
  private readonly lists = inject(ReliefListsApi);
  /** Goes up with every reading of the page: its lists are read again too. */
  protected readonly turn = signal(0);
  private readonly disasters = inject(DisastersApi);
  /** The disaster it serves, once read (FI-32); null for a regular operation or someone who can't open disasters. */
  readonly disaster = signal<{ id: string; name: string } | null>(null);
  readonly id: string = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  /** DR-48: reached from Close operation (`#op-report`): the closing report is brought into view once it shows. */
  private readonly toReport = inject(ActivatedRoute).snapshot.fragment === 'op-report';
  readonly allowed = computed(
    () =>
      this.config.mode === 'api' &&
      !!this.access.signedIn() &&
      !this.access.viewingAs() &&
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics'),
  );
  readonly catalogue = computed(() => reliefCatalogueShown(this.access, this.config));
  protected readonly ownOnly = computed(() => !seesAllRelief(this.access));
  readonly op = signal<ReliefCycle | null>(null);
  /** What Archive or Bring back just did, in words. */
  readonly archiveDone = signal('');
  readonly impact = signal<ReliefCloseImpact | null>(null);
  readonly impactError = signal('');
  /**
   * P3-7 (26 Dec 2026): what can't be read again stays on the page and says from when it is. When each part was last read
   * (ISO, '' before that); Handed out keeps its own time.
   */
  private readonly readAt = signal('');
  private readonly impactAt = signal('');
  private readonly planAt = signal('');
  /** The operation itself could not be read again, so everything on the page is from before. */
  private readonly stale = signal(false);
  /** The oldest figure here that could not be read again; '' while they are all as new as the page. */
  private readonly olderAt = computed(() => {
    const all = this.stale(),
      h = this.handed();
    return oldest([
      all ? this.readAt() : '',
      this.impact() && (all || this.impactError()) ? this.impactAt() : '',
      this.plan() && (all || this.planError()) ? this.planAt() : '',
      h && typeof h === 'object' && (all || h.old) ? (h.at ?? '') : '',
    ]);
  });
  /** Why the page isn't new, and from when it is: one message for all its parts. */
  readonly failure = computed(() => {
    if (!this.error() || !this.stale()) return this.error();
    const programs = this.current.stale?.() ? this.current.shownAt() : null;
    return this.error() + shownFrom(oldest([this.olderAt(), programs ? new Date(programs).toISOString() : '']));
  });
  /** Under Families, when its figures could not be counted again while the operation itself could be read. */
  protected readonly countsNote = computed(() => {
    if (this.stale()) return '';
    const h = this.handed(),
      handedAt = h && typeof h === 'object' && h.old && this.impact() ? (h.at ?? '') : '',
      why = this.impactError();
    if (why) return why + shownFrom(oldest([this.impact() ? this.impactAt() : '', handedAt]));
    return handedAt ? 'Handed out could not be counted again.' + shownFrom(handedAt) : '';
  });
  /** Barangay names by ID, read only when the operation names its barangays. */
  readonly barangayNames = signal(new Map<string, string>());
  /** Relief stage C: New operation opens for someone who can start one (the same check as Operations' New operation). */
  readonly mayStart = computed(() =>
    canStartRound(this.catalogue(), this.current.rows(), this.current.complete(), !this.ownOnly() || this.current.summaries().length > 0),
  );
  readonly plan = signal<ReliefPlanRead | null>(null);
  readonly planError = signal('');
  readonly stockNames = signal<ReliefContextInventory | null>(null);
  readonly planPage = signal(0);
  /** The plan read in words, one row per site; null until read. */
  readonly planRows = computed(() => {
    const p = this.plan(),
      inv = this.stockNames(),
      names = this.barangayNames(),
      // The plan's answer has no days; the operation's own rows carry them.
      days = new Map((this.op()?.sites ?? []).map((s) => [s.id, siteDays(s)]));
    if (!p) return null;
    // N2 (25 Dec 2026): what is free falls with every pack that leaves, so it is compared with what is still to hand out.
    // Compared with the whole plan, a hand-out going as planned asked for stock that nobody needs.
    // A pack on hold for a family is off the free stock already, so it needs no more of it (a newer server counts them).
    const left = new Map<string, bigint>(),
      kept = new Set<string>(),
      prec = (item: string) => inv?.items.find((i) => i.id === item)?.precision ?? 0;
    for (const s of p.sites) {
      const k = planKey(s.warehouse_id, s.item_id),
        units = (v: string | undefined) => toUnits(v, prec(s.item_id)) ?? 0n,
        held = units(s.held_quantity),
        rest = units(s.planned_quantity) - units(s.handed_out_quantity) - units(s.released_waiting_quantity) - held;
      if (held > 0n) kept.add(k);
      // A barangay that got more than planned takes nothing off what the others still need.
      if (rest > 0n) left.set(k, (left.get(k) ?? 0n) + rest);
    }
    return p.sites.map((s) => {
      const k = planKey(s.warehouse_id, s.item_id),
        free = toUnits(s.giveable_now, prec(s.item_id)) ?? 0n;
      return {
        id: s.id,
        barangay: names.get(s.barangay_id) ?? 'A barangay',
        days: days.get(s.id) ?? '',
        warehouse: inv?.warehouses.find((w) => w.id === s.warehouse_id)?.name ?? 'A warehouse not assigned to you',
        warehouseId: s.warehouse_id,
        item: inv?.items.find((i) => i.id === s.item_id)?.name ?? 'An item',
        // Beginner-clear pass (22 Dec 2026): "100 packs", and each figure says what it counts (families, packs).
        planned: qtyUnit(s.planned_quantity, s.unit_code),
        free: qtyUnit(s.giveable_now, s.unit_code),
        // A closed operation hands out nothing more, so it needs no stock.
        short: this.open() && (left.get(k) ?? 0n) > free,
        left: qtyUnit(fromUnits(left.get(k) ?? 0n, prec(s.item_id)), s.unit_code),
        kept: kept.has(k),
        waiting: s.approved_waiting === 1 ? '1 family' : `${s.approved_waiting} families`,
        handed: s.handed_out_quantity
          ? qtyUnit(s.handed_out_quantity, s.unit_code)
          : s.handed_out === 1
            ? '1 family'
            : `${s.handed_out} families`,
      };
    });
  });
  readonly shownPlan = computed(() => pageOf(this.planRows() ?? [], this.planPage()).rows);
  /** R6 (25 Dec 2026): the plan of an operation that is running is made or changed here. */
  readonly mayPlan = computed(() => {
    const c = this.op();
    return !!c && this.catalogue() && takesPlan(c);
  });
  /** The plan was read, so the rows whose packs already left the warehouse are known. */
  protected readonly planReady = computed(() => !this.op()?.sites?.length || !!this.plan());
  /** This person has no warehouse assigned (the Super Admin's list is null: all of them). */
  protected readonly unassigned = signal(false);
  readonly planning = signal(false);
  /** The plan is being read again, to open for a change. */
  protected readonly opening = signal(false);
  /** What Save the plan just did, in words. */
  readonly planDone = signal('');
  /** The address came from a disaster's needs (`?plan=1`): the plan opens by itself, once. */
  private readonly planAsked = signal(inject(ActivatedRoute).snapshot.queryParamMap.get('plan') === '1');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly parts = inject(TypedParts);
  /** A changed plan that is not saved is asked about before the page is left. */
  readonly typed = typedWork({
    read: () => ({ plan: this.parts.read() }),
    ask: () =>
      this.planning()
        ? 'The plan isn’t saved yet. Leave this page and discard your changes?'
        : 'The list isn’t made yet. Leave this page and lose what you typed?',
  });
  /**
   * On a hand-out day what was handed out and is on hold changes by the minute, and a row that gave packs has to stay. The
   * page may have been open since morning (25 Dec 2026), so the operation and its plan are read again before the plan opens
   * for a change: over a colleague's newer plan, everything typed here was refused at Save.
   */
  async openPlan() {
    if (this.opening()) return;
    const epoch = this.epoch,
      signal = this.controller!.signal;
    this.planDone.set('');
    this.planError.set('');
    this.opening.set(true);
    try {
      const c = await this.api.cycle(this.id, signal);
      if (epoch !== this.epoch) return;
      this.op.set(c);
      this.readAt.set(new Date().toISOString());
      if (!this.mayPlan()) {
        this.planDone.set('This operation was closed or changed meanwhile, so its plan can’t be changed any more.');
        // Its closing report counts what was handed out: everything is read again, and until then nothing older stands in it.
        this.plan.set(null);
        this.handed.set(null);
        this.impact.set(null);
        void this.load();
        return;
      }
      if (c.sites?.length) await this.readPlan(epoch, signal);
    } catch (e) {
      // "No plan yet" is from before too.
      if (epoch === this.epoch && !signal.aborted)
        this.planError.set(
          'The plan could not be read again. ' + describeError(e) + shownFrom(this.plan() ? this.planAt() : this.readAt()),
        );
      return;
    } finally {
      this.opening.set(false);
    }
    if (epoch === this.epoch && !this.planError()) this.showPlan();
  }
  private showPlan() {
    this.planning.set(true);
    revealPart(this.host, this.injector, '#op-plan');
  }
  protected closePlan() {
    this.planning.set(false);
    this.typed.settled();
    void this.load();
    revealPart(this.host, this.injector, '#op-plan');
  }
  protected planSaved(c: ReliefCycle) {
    this.op.set(c);
    this.readAt.set(new Date().toISOString());
    this.plan.set(null);
    this.planPage.set(0);
    this.planDone.set(c.sites?.length ? 'The plan is saved.' : 'Saved without a plan: staff choose the warehouse on hand-out day.');
    this.toasts.success(this.planDone());
    this.closePlan();
  }
  /** Someone else changed the operation meanwhile: it is read again, and its plan opens as it is now. */
  protected async planAgain() {
    this.planning.set(false);
    this.typed.settled();
    this.plan.set(null);
    await this.load();
    this.planAsked.set(true);
  }
  /** Stock is held on hand-out day, so a plan can come to need more than is free; said once per warehouse and item. */
  readonly shortNote = computed(() => {
    const seen = new Set<string>(),
      out: string[] = [];
    for (const r of this.planRows() ?? [])
      if (r.short && !seen.has(r.warehouseId + r.item)) {
        seen.add(r.warehouseId + r.item);
        const be = r.left.startsWith('1 ') ? 'is' : 'are';
        out.push(
          `${r.warehouse} has ${r.free} of ${r.item} free, and ${r.left} ${be} still to hand out${r.kept ? ' besides what is on hold for families' : ''}`,
        );
      }
    return out.length ? out.join('; ') + '. Receive or move stock there before the next hand-out.' : '';
  });
  readonly busy = signal(false);
  readonly error = signal('');
  /** Why the operation in the link can't be shown (not found or a wrong link). */
  readonly missing = signal('');
  readonly open = computed(() => {
    const c = this.op();
    return !!c && c.active && !c.closed_at;
  });
  /** What families get here: each program whose published allowance names this operation, from the Operations list's read. */
  readonly gets = computed(() =>
    this.current.rows() ? (getsByOperation(this.current.rows(), this.current.summaries()).get(this.id) ?? []) : null,
  );
  /** The relief programs, or one of them, could not be read: an empty list doesn't mean that nothing is given here. */
  readonly programsFailed = computed(() => !!this.current.rows() && !this.current.complete());
  /** Once an operation is closed and no program names it, "None now." is no card of its own (30 Dec 2026). */
  readonly showsGets = computed(
    () => this.open() || this.ownOnly() || !this.gets() || this.gets()!.length > 0 || this.programsFailed() || !!this.programsFrom(),
  );
  /** What families get stays when it can't be read again; '' while it is as new as the page, or the page itself says it. */
  protected readonly programsFrom = computed(() =>
    this.current.stale?.() && !this.current.reading?.() && !this.stale() ? shownFrom(this.current.shownAt()) : '',
  );
  protected readPrograms() {
    void this.current.load(true);
  }
  /** A program can be given an allowance in an open, started operation (a draft takes none; a closed one takes no requests). */
  readonly addable = computed(() => {
    const c = this.op();
    return !!c && this.open() && !c.draft && !c.archived_at;
  });
  /**
   * Add a program: the programs giving no relief now that this person may give an allowance (those with none yet, and
   * those whose allowance is saved but not published), as the Programs list's "Give relief from another program" did.
   */
  readonly others = computed(() => {
    const c = this.op(),
      // Matrix S S7.13: a program giving relief in another operation of the same office can be moved here (the server
      // offers only its own office's operations); it says where it gives now.
      elsewhere = (this.current.rows() ?? [])
        .filter((r) => r.canMove && r.cycleId !== this.id && !!c && r.office_id === c.office_id)
        .map((r) => ({
          key: r.program.key,
          label: r.program.label,
          note: (r.open ? 'Now in ' : 'Was in ') + r.label + (r.open ? '' : ' (closed)'),
        })),
      none = this.current
        .summaries()
        .filter((p) => p.state === 'none' && p.canMove)
        .map((p) => ({ key: p.key, label: p.label, note: p.hasRule ? 'not published' : '' }));
    return [...elsewhere, ...none.filter((p) => !elsewhere.some((e) => e.key === p.key))];
  });
  /** The Add a program menu is open. */
  readonly addOpen = signal(false);
  /** Make a new program opens Tulong › Programs, where programs are added: only for someone who can open it. */
  readonly canMakeProgram = computed(() => canOpenSub(this.access.current(), 'tulong', 'programs'));
  /** Handed out: shown on a server that names each request's operation (its operations carry archived_at). */
  readonly handed = signal<HandedOut | null>(null);
  /** DR-48: what the closing report is built from, as this page has read it. */
  private reportInput(c: ReliefCycle): CloseReportInput {
    const h = this.handed(),
      n = this.impact(),
      inv = this.stockNames(),
      names = this.barangayNames();
    return {
      name: c.name,
      code: c.code,
      dates: operationDates(c),
      reason: c.close_reason ?? null,
      families: h === 'reading' ? 'reading' : h && h !== 'failed' ? h : null,
      ownOnly: this.ownOnly(),
      open: n ? { approved: n.approved, under_review: n.under_review, waiting: n.waiting } : null,
      sites: (this.plan()?.sites ?? []).map((s) => ({
        barangay: names.get(s.barangay_id) ?? 'A barangay',
        item: inv?.items.find((i) => i.id === s.item_id)?.name ?? 'An item',
        unit_code: s.unit_code,
        families: s.handed_out,
        quantity: s.handed_out_quantity ?? null,
      })),
      ...(c.sites?.length && !this.plan()
        ? { unread: this.busy() || this.planReading() ? ('reading' as const) : ('failed' as const) }
        : {}),
      ...(this.olderAt() ? { olderFrom: dayTime(this.olderAt()) } : {}),
    };
  }
  /** DR-48: a closed operation's closing report (none while it is open or a draft). */
  readonly report = computed(() => {
    const c = this.op();
    return c && !c.draft && !this.open() ? closeReport(this.reportInput(c)) : null;
  });
  protected readonly planReading = signal(false);
  private readonly counting = signal(false);
  /** A figure of the closing report is on its way, so it isn't printed yet: the paper would keep the older one. */
  protected readonly reportReading = computed(() => this.busy() || this.planReading() || this.counting());
  printReport() {
    const c = this.op();
    if (c) printSheet(closeReportSheet(this.reportInput(c), this.access.current().role));
  }
  protected readonly handedText = handedOutText;
  protected readonly dates = operationDates;
  protected readonly statusOf = operationStatus;
  /** The barangays it serves (relief stage B), in words; empty when not set. */
  protected served(c: ReliefCycle) {
    return c.barangay_ids?.length ? barangaysText(c.barangay_ids.map((id) => this.barangayNames().get(id) ?? '').filter(Boolean)) : '';
  }
  private epoch = 0;
  private controller: AbortController | null = null;

  constructor() {
    if (this.allowed()) void this.load();
    effect(() => {
      if (!this.planAsked() || !this.mayPlan() || !this.planReady()) return;
      untracked(() => {
        this.planAsked.set(false);
        if (this.unassigned()) revealPart(this.host, this.injector, '#op-plan');
        else this.showPlan();
      });
    });
    let shown = false;
    afterRenderEffect(() => {
      if (!this.toReport || shown || !this.report()) return;
      shown = true;
      document.getElementById('op-report')?.focus();
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
  }

  /** Relief stage C: the plan against stock and requests now, with the warehouse and item names from the relief context. */
  private async readPlan(epoch: number, signal: AbortSignal) {
    this.planError.set('');
    this.planReading.set(true);
    try {
      const [plan, ctx] = await Promise.all([this.api.cyclePlan(this.id, signal), this.api.context(signal)]);
      if (epoch !== this.epoch) return;
      this.stockNames.set(ctx.inventory ?? null);
      this.unassigned.set(ctx.warehouse_ids?.length === 0);
      this.plan.set(plan);
      this.planAt.set(new Date().toISOString());
    } catch (e) {
      if (epoch === this.epoch && !signal.aborted) {
        if (isRefused(e)) this.plan.set(null);
        this.planError.set(
          'The plan could not be read against the stock now. ' + describeError(e) + (this.plan() ? shownFrom(this.planAt()) : ''),
        );
      }
    } finally {
      if (epoch === this.epoch) this.planReading.set(false);
    }
  }
  /**
   * Handed out in this operation (as on Operations); a draft takes no requests. The number counted before stays until the
   * new one is there, and when it can't be counted again.
   */
  private async countHanded(c: ReliefCycle, epoch: number, signal: AbortSignal) {
    if (c.draft) return this.handed.set({ n: 0, more: false });
    this.handed.update((h) => (h && typeof h === 'object' && h.at ? h : 'reading'));
    this.counting.set(true);
    try {
      const n = await countHandedOut(this.intakes, c.id, signal, this.lists);
      if (epoch === this.epoch) this.handed.set({ ...n, at: new Date().toISOString() });
    } catch (e) {
      if (epoch === this.epoch && !signal.aborted)
        this.handed.update((h) => (h && typeof h === 'object' && !isRefused(e) ? { ...h, old: true } : 'failed'));
    } finally {
      if (epoch === this.epoch) this.counting.set(false);
    }
  }
  protected day(iso: string) {
    return fmtDate(iso);
  }
  /** Puts this closed operation away (archive) or brings it back; both can be undone. */
  async archive(c: ReliefCycle, archive: boolean) {
    if (this.busy()) return;
    this.busy.set(true);
    // A page that could not be read again goes on saying so: only the operation itself is new after this.
    if (!this.stale()) this.error.set('');
    this.archiveDone.set('');
    try {
      this.op.set(await this.api.archiveCycle(c.id, { client_uuid: crypto.randomUUID(), expected_version: c.version }, archive));
      this.archiveDone.set(
        archive
          ? 'Archived. It is kept for the records, under Archived on Operations.'
          : 'Brought back. It is with the current operations again.',
      );
      this.toasts.success(c.name + (archive ? ' is archived.' : ' is back with the current operations.'));
    } catch (e) {
      this.error.set(archiveError(e) ?? describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
  async load() {
    this.controller?.abort();
    const controller = (this.controller = new AbortController()),
      epoch = ++this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.stale.set(false);
    this.missing.set('');
    this.impactError.set('');
    this.planError.set('');
    this.planReading.set(false);
    this.counting.set(false);
    void this.current.load(true);
    this.turn.update((n) => n + 1);
    try {
      const c = await this.api.cycle(this.id, controller.signal);
      if (epoch !== this.epoch) return;
      this.op.set(c);
      this.readAt.set(new Date().toISOString());
      if (c.event_id && canReadDisasters(this.access.current()))
        void this.disasters.get(c.event_id, controller.signal).then(
          (d) => epoch === this.epoch && d.disaster.id === c.event_id && this.disaster.set({ id: d.disaster.id, name: d.disaster.name }),
          () => undefined,
        );
      if (c.sites?.length) void this.readPlan(epoch, controller.signal);
      else if (this.mayPlan())
        void this.api.context(controller.signal).then(
          (x) => epoch === this.epoch && this.unassigned.set(x.warehouse_ids?.length === 0),
          () => undefined,
        );
      if (c.archived_at !== undefined) void this.countHanded(c, epoch, controller.signal);
      if (c.barangay_ids?.length || c.sites?.length)
        void this.api.barangays(controller.signal).then(
          (list) => epoch === this.epoch && this.barangayNames.set(new Map(list.map((b) => [b.id, b.name]))),
          () => undefined,
        );
    } catch (e) {
      // Edge matrix N22 (24 Dec 2026): a wrong or removed operation link says so, with a way back, not Try again.
      if (epoch === this.epoch && !controller.signal.aborted) {
        // This reading cut off the count of an earlier one, which would say "Counting" for good.
        this.handed.update((h) => (h === 'reading' ? 'failed' : h));
        // Refused, or not there for this person: what was read of it before goes too.
        if (notTheirs(e)) {
          this.op.set(null);
          this.impact.set(null);
          this.plan.set(null);
          this.handed.set(null);
        }
        if (e instanceof ApiError && (e.status === 404 || e.status === 400))
          this.missing.set('It may have been removed, or the link may be wrong.');
        else {
          this.error.set(describeError(e));
          this.stale.set(!!this.op());
        }
      }
      if (epoch === this.epoch) this.busy.set(false);
      return;
    }
    try {
      const n = await this.api.closeImpact(this.id, controller.signal);
      if (epoch === this.epoch) {
        this.impact.set(n);
        this.impactAt.set(new Date().toISOString());
      }
    } catch (e) {
      if (epoch === this.epoch && !controller.signal.aborted) {
        if (isRefused(e)) this.impact.set(null);
        this.impactError.set(`Its requests could not be counted${this.impact() ? ' again' : ''}. ` + describeError(e));
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
}
