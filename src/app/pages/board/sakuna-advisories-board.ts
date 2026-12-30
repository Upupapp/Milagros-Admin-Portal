import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { limitedArea } from '../../core/advisory-scope';
import { ScopeNote } from '../scope-note';
import { TownAdvisories } from './town-advisories';
import { ApiError, describeError } from '../../core/api-client';
import { AlertsApi, AlertTask, CanonicalAlert, everyAdvisory, writtenBy } from '../../core/alerts-api';
import { textHas } from '../../core/text-match';
import { tabByKey } from '../../core/nav';
import { dateTime, manilaDay } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { printSheet } from '../../core/print';
import { Icon } from '../../core/ui';
import { ListState } from '../live/live-bits';
import { OfficeAssignmentHint } from '../live/office-hint';
import { BannerFigure, PageFrame } from '../page-frame';
import { Pager, pageOf } from '../pager';
import { BOARD_STYLES, BoardTab, BoardTabs } from './board-kit';
import { SAKUNA_BOARD_STYLES } from './sakuna-chips';
import { TableSearch } from './table-tools';
import { num } from '../../core/money';

const LEVEL: Record<string, string> = { danger: 'Danger', warning: 'Warning', info: 'Information' };
const LEVEL_TONE: Record<string, string> = { danger: 'rose', warning: 'gold', info: 'blue' };
const BASE = '/sakuna/advisories-and-alerts';
type Step = 'review' | 'approve' | 'publish';
const VIEWS = ['live', 'approvals', 'history', 'followups'];
const viewOf = (v: string | null | undefined) => (v && VIEWS.includes(v) ? v : 'live');
const stepOf = (v: string | null | undefined): Step | '' => (v === 'review' || v === 'approve' || v === 'publish' ? v : '');
/** FI-19 (24 Dec 2026): a level figure opens Live now with that level only (`?level=danger|warning|info`). */
const levelOf = (v: string | null | undefined) => (v && v in LEVEL ? v : '');
/** Rows on one page of the list, and the page in the address (`?page=2` is the second). */
const PAGE = 20;
const pageIn = (v: string | null | undefined) => (/^[1-9]\d{0,4}$/.test(v ?? '') ? Number(v) - 1 : 0);

/**
 * FE-01 Sakuna › Advisories & alerts board (API builds). The advisories are the canonical ones the advisory page
 * already reads (`GET /staff/alert-advisories`); the selected one is read whole (`GET /staff/alert-advisories/:id`) for
 * its audience and reach. Writing, review, approval, publishing, withdrawing and replacing stay on the advisory's own
 * page (`/review/:id`) and the composer; this board links there. Delivery shows only what the server proves.
 */
@Component({
  selector: 'app-sakuna-advisories-board',
  imports: [PageFrame, BoardTabs, RouterLink, Icon, ListState, OfficeAssignmentHint, ScopeNote, Pager, TableSearch, TownAdvisories],
  template: `
    <app-page-frame [tab]="tab" active="advisories-and-alerts" title="Advisories & alerts" [board]="true" [live]="true" icon="megaphone" [figures]="figures()" [desc]="desc">
      <app-scope-note inBanner />
      @if (canCompose()) { <a inBanner class="btn light" [routerLink]="base + '/compose'"><app-icon name="plus" [size]="16" />New advisory</a> }
      <!-- Connected modules (23 Dec 2026): Print only when something is live; with nothing live it printed an empty sheet. -->
      <!-- Test matrix B5.7: Print shows on every view only while something is live; it prints the live advisories. -->
      @if (canView() && !loading() && !error() && !noOffice() && lists().live.length) { <button inBanner type="button" class="btn light" (click)="print()"><app-icon name="doc" [size]="16" />Print live advisories</button> }
    </app-page-frame>
    <app-board-tabs label="Advisories views" [tabs]="chips()" [(selected)]="view" />
    <!-- Edge matrix M8 (25 Dec 2026): a limited person's list leaves out town-wide advisories, so it says so, empty or not. -->
    @if (leftOut(); as t) { <p class="notice" role="note">{{ t }}</p> }
    @if (view() === 'approvals' && canView() && !loading() && lists().approvals.length) {
      <!-- FI-37 (24 Dec 2026): Approvals by the step each advisory waits for, so the person finds their own work. -->
      <nav class="steps" aria-label="Approvals by next step">
        @for (s of stepChips(); track s.value) {
          <button type="button" class="stepchip" [class.on]="step() === s.value" [attr.aria-pressed]="step() === s.value" (click)="pickStep(s.value)">{{ s.label }} <b>{{ s.count }}</b></button>
        }
      </nav>
      @if (pastEnds()) { <p class="bnote">{{ pastEnds() === 1 ? '1 ended before it was published, so it isn’t counted as waiting. Open it to change its dates.' : pastEnds() + ' ended before they were published, so they aren’t counted as waiting. Open each one to change its dates.' }}</p> }
      @if (step() === 'approve' && mineLeftOut()) { <p class="bnote">{{ mineLeftOut() }} you wrote {{ mineLeftOut() === 1 ? 'is' : 'are' }} left out: someone else approves {{ mineLeftOut() === 1 ? 'it' : 'them' }}.</p> }
    }
    @if (view() === 'live' && levelPick() && canView() && !noOffice() && !loading() && !quiet()) {
      <p class="bnote" role="status">Showing {{ levelWord() }} advisories only. <button type="button" class="btn small" (click)="levelPick.set('')">Show all live advisories</button></p>
    }
    @if (!canView()) {
      <p class="bempty" role="status">Your access does not include advisories.</p>
    } @else {
      @if (noOffice()) { <app-office-assignment-hint domain="alert" /> }
      @if (quiet()) {
        <!-- Owner's pick (board Adv-B, 10 Dec 2026): nothing live reads as a quiet board with its next steps, not one plain line. -->
        <div class="quiet">
          <section class="qhero" aria-labelledby="q-h" role="status">
            <span class="qart" aria-hidden="true"><app-icon name="megaphone" [size]="56" /></span>
            <span class="qtext"><span class="qkick">Live now</span><h2 id="q-h">{{ mineOnly() ? 'No advisory only for ' + mineOnly() + ' is live' : 'All quiet · 0 advisories live' }}</h2><span class="qsub">{{ mineOnly() ? 'What the whole municipality is told now is in the card below.' : 'No advisory is in effect, so residents see none in the app. Danger, Warning and Information are all at 0.' }}</span></span>
          </section>
          <nav class="qacts" aria-label="Quick actions">
            @if (canCompose()) {
              <a class="qact" [routerLink]="base + '/compose'"><span class="qi" aria-hidden="true"><app-icon name="edit" [size]="16" /></span><b>Write an advisory</b><small>Start a draft for review</small></a>
            }
            <button type="button" class="qact" (click)="view.set('approvals')"><span class="qi" aria-hidden="true"><app-icon name="check" [size]="16" /></span><b>Approvals</b><small>{{ waiting().length }} waiting</small></button>
            <button type="button" class="qact" (click)="view.set('history')"><span class="qi" aria-hidden="true"><app-icon name="clock" [size]="16" /></span><b>History</b><small>{{ lists().history.length }} past {{ lists().history.length === 1 ? 'advisory' : 'advisories' }}</small></button>
            @if (canTarget()) {
              <!-- In place of "Print live advisories · Nothing to print now": who advisories go to, which a first advisory needs. -->
              <a class="qact" [routerLink]="base + '/audiences'"><span class="qi" aria-hidden="true"><app-icon name="users" [size]="16" /></span><b>Audiences</b><small>Who receives advisories</small></a>
            }
          </nav>
        </div>
      } @else {
        <app-list-state [loading]="loading()" [error]="error()" [count]="viewRows().length" what="advisories" [empty]="emptyText()" (retry)="load()" />
      }
      <!-- Owner (14 Dec 2026, canvas "Advisory section prototype"): one list for every advisory, in the tab it belongs to, in
           place of the small cards, the big card and the phone preview (the phone is on the advisory's own page now), and
           in place of the separate Advisory operations page. A row opens the advisory. -->
      @if (viewRows().length) {
        <section class="bcard alist" aria-label="Advisories">
          <!-- Every advisory is listed (25 Dec 2026), so a long list has pages, and a search by title for the older ones. -->
          @if (longList()) {
            <div class="bhead ltools"><app-table-search label="Search advisories by title" placeholder="Search by title" [(value)]="find" /><app-pager [total]="list().length" [size]="pageSize" [page]="page()" (pageChange)="page.set($event)" label="Pages of advisories" /></div>
          }
          @if (!list().length) { <p class="bnote ltools" role="status">No advisory here has “{{ find().trim() }}” in its title.</p> } @else {
          <div class="tscroll">
            <!-- FI-57 (24 Dec 2026): below 60rem each row is a short card (styles.css, table.as-cards.wide). -->
            <table class="as-cards wide">
              <thead><tr><th scope="col">Advisory</th><th scope="col">Level</th><th scope="col">Status</th><th scope="col">Area</th><th scope="col">{{ whenHead() }}</th><th scope="col">{{ view() === 'followups' ? 'Follow-ups' : 'Did it get through?' }}</th><th scope="col"><span class="sr-only">Open</span></th></tr></thead>
              <tbody>
                @for (a of paged().rows; track a.id) {
                  <tr (click)="open(a)">
                    <td data-label="Advisory"><b class="at">{{ a.content.title }}</b>@if (a.content.authority) { <small>from {{ a.content.authority }}</small> }</td>
                    <!-- E2E (11 Dec 2026): a withdrawn or replaced advisory shows no level, as the app shows none for it. -->
                    <td data-label="Level">@if (!ended(a)) { <span [class]="'tag tone-' + tone(a)">{{ level(a) }}</span> } @else { <span class="none">–</span> }</td>
                    <td data-label="Status"><span [class]="'tag ' + stateTone(a)">{{ stateWord(a) }}</span></td>
                    <td data-label="Area" class="muted">{{ area(a) }}</td>
                    <td [attr.data-label]="whenHead()" class="muted">{{ whenWord(a) }}</td>
                    <td [attr.data-label]="view() === 'followups' ? 'Follow-ups' : 'Did it get through?'" class="muted">@if (view() === 'followups') { <span [class.due]="toCreate(a).length > 0 || (followups().get(a.id)?.overdue ?? 0) > 0">{{ followupWord(a) }}</span> } @else { {{ reachWord(a) }} }</td>
                    <td class="go">@if (view() === 'followups') { <a class="btn small" [routerLink]="[base, 'coverage', a.id]" [queryParams]="followupQuery(a)" (click)="$event.stopPropagation()" [attr.aria-label]="'Follow-ups of ' + a.content.title">Follow-ups</a> } @else { <a class="btn small" [routerLink]="[base, 'review', a.id]" (click)="$event.stopPropagation()" [attr.aria-label]="'Open ' + a.content.title">Open</a> }</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          }
        </section>
      }
      <!-- 26 Dec 2026: what the whole municipality is told now, for staff limited to some barangays, with an office here or not. -->
      @if (view() === 'live' && townToo()) { <app-town-advisories /> }
    }
  `,
  styles:
    BOARD_STYLES +
    SAKUNA_BOARD_STYLES +
    `
    .quiet { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 22.5rem); gap: var(--s-3); align-items: stretch; }
    @media (max-width: 900px) { .quiet { grid-template-columns: minmax(0, 1fr); } }
    .qhero { display: flex; align-items: center; justify-content: center; gap: var(--s-5); padding: var(--s-6); border-radius: var(--r-xl); border: 1px solid var(--line); background: linear-gradient(135deg, var(--brand-wash), var(--white)); box-shadow: var(--shadow-sm); min-width: 0; }
    .qart { flex: none; width: 6rem; height: 6rem; border-radius: var(--r-xl); display: grid; place-items: center; background: var(--brand-100); color: var(--brand); }
    .qtext { display: flex; flex-direction: column; gap: var(--s-1); min-width: 0; }
    .qkick { font-size: var(--fs-xs); font-weight: 500; color: var(--brand-700); text-transform: uppercase; letter-spacing: .06em; }
    .qtext h2 { font-size: var(--fs-2xl); font-weight: 600; color: var(--ink); }
    .qsub { font-size: var(--fs-md); color: var(--muted); }
    .qacts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3); }
    .qact { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-xl); border: 1px solid var(--line); background: var(--white); box-shadow: var(--shadow-sm); color: var(--ink); font: inherit; text-align: left; text-decoration: none; cursor: pointer; min-width: 0; }
    .qact:hover { border-color: var(--brand); }
    .qact b { font-size: var(--fs-md); font-weight: 500; }
    .qact small { font-size: var(--fs-xs); color: var(--muted); }
    .qi { width: var(--ctl-sm); height: var(--ctl-sm); border-radius: var(--r-tile); display: grid; place-items: center; background: var(--brand-50); color: var(--brand); }
    @media (max-width: 560px) { .qhero { align-items: flex-start; gap: var(--s-3); padding: var(--s-4); } .qart { width: var(--ctl-xl); height: var(--ctl-xl); border-radius: var(--r-lg); } .qart app-icon { transform: scale(.55); } .qtext h2 { font-size: var(--fs-xl); } }
    /* The list sits in a white card on the page's own background: nothing grey touches the background. */
    .bempty { background: var(--white); border: 1px solid var(--line); }
    .alist { padding: 0; overflow: hidden; }
    .ltools { padding: var(--s-3); border-bottom: 1px solid var(--line); }
    .tscroll { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); }
    th { text-align: left; padding: var(--s-2) var(--s-3); font-size: var(--fs-xs); font-weight: 500; color: var(--muted); border-bottom: 1px solid var(--line); white-space: nowrap; }
    td { padding: var(--s-3); border-bottom: 1px solid var(--line); color: var(--ink); vertical-align: middle; }
    tbody tr:last-child td { border-bottom: 0; }
    tbody tr { cursor: pointer; }
    tbody tr:hover td { background: var(--brand-wash); }
    td small { display: block; font-size: var(--fs-xs); color: var(--muted); }
    .at { font-weight: 500; }
    td.muted { color: var(--text); }
    .none { color: var(--muted); }
    td.go { text-align: right; white-space: nowrap; }
    .due { color: var(--rose); font-weight: 500; }
    .steps { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .stepchip { min-height: var(--ctl-sm); padding: 0 var(--s-3); border: 1px solid var(--line); border-radius: var(--r-pill); background: var(--white); color: var(--ink); font: inherit; font-size: var(--fs-sm); cursor: pointer; }
    .stepchip.on { border-color: var(--brand); background: var(--brand-50); color: var(--brand-700); font-weight: 500; }
    .stepchip b { font-weight: 500; margin-left: var(--s-1); }
    .bnote { margin: 0; font-size: var(--fs-sm); color: var(--muted); }
    /* Below 60rem each row is a short card, and this list's white card has no padding of its own: the words stood 4 px from
       its edge (live check, 26 Dec 2026). With the cell's own s-1 they stand 16 px in, like every other list. */
    @media (max-width: 960px) { .alist .tscroll tbody tr { padding: var(--s-2) var(--s-3); } .ltools { padding-inline: var(--s-4); } }
  `,
})
export class SakunaAdvisoriesBoard {
  private readonly access = inject(AccessService);
  private readonly api = inject(AlertsApi);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly base = BASE;
  protected readonly when = dateTime;

  protected readonly rows = signal<CanonicalAlert[]>([]);
  /**
   * QA-04 H2: whether the person has an advisory office. Without one the server lists no advisory, so the board says
   * that, and never that nothing is reaching residents. The Super Admin sees every office (null: not asked).
   */
  private readonly offices = signal<number | null>(null);
  protected readonly noOffice = computed(() => this.offices() === 0);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  private readonly route = inject(ActivatedRoute);
  /** FI-37 (24 Dec 2026): the chosen view is in the address (`?view=`), so Back and a shared link return to it. */
  protected readonly view = signal(viewOf(this.route.snapshot.queryParamMap?.get('view')));
  /** FI-37: Approvals by the step each advisory waits for (`?step=review|approve|publish`), or all of them. */
  protected readonly step = signal(stepOf(this.route.snapshot.queryParamMap?.get('step')));
  /** FI-19: Live now narrowed to one level, from a level figure (`?level=`). */
  protected readonly levelPick = signal(levelOf(this.route.snapshot.queryParamMap?.get('level')));
  protected readonly levelWord = computed(() => LEVEL[this.levelPick()] ?? '');
  /** Words of the title looked for (`?q=`), and the page of the list (`?page=`), for Back from an advisory and a reload. */
  protected readonly find = signal(this.route.snapshot.queryParamMap?.get('q') ?? '');
  protected readonly page = signal(pageIn(this.route.snapshot.queryParamMap?.get('page')));
  protected readonly pageSize = PAGE;
  private readonly router = inject(Router);
  /**
   * Test matrix F1.3 (24 Dec 2026): each advisory's open follow-ups and how many are overdue, read from its follow-up
   * list (one read each, the 30 most recently changed advisories). Withdrawn and replaced ones count: their open
   * follow-ups can still be completed. Missing: not read.
   */
  private readonly followupDues = signal(new Map<string, string[]>());
  /** Edge check R2: overdue is worked out from the due days, so it follows the clock while the board stays open. */
  protected readonly followups = computed(() => {
    const today = manilaDay(this.now());
    return new Map(
      [...this.followupDues()].map(([id, dues]) => [id, { open: dues.length, overdue: dues.filter((d) => !!d && d < today).length }]),
    );
  });
  private readonly names = signal(new Map<string, string>());
  private readonly serverClock = inject(ServerClock);
  /** By the server's clock: a computer whose date is wrong called an advisory ended that still ran (26 Dec 2026). */
  protected readonly now = signal(this.serverClock.near());
  /**
   * E2E (11 Dec 2026): when each withdrawn or replaced advisory ended, by id, from its history (the server keeps no such
   * time on the advisory, and its `updated_at` moves with later changes). Read for the History view's rows only.
   */
  private readonly endedAt = signal(new Map<string, string>());
  private readonly endedAsked = new Set<string>();
  private epoch = 0;
  private abort: AbortController | null = null;
  /** What the page number counts through: the view, its step, level and search. */
  private pagedFor = '';
  /** The address this board wrote last (view, step, level, search and page). */
  private sent: string | null = null;
  private listKey() {
    return [this.view(), this.step(), this.levelPick(), this.find()].join('|');
  }

  private may(action: string) {
    const me = this.access.current();
    return canOpenSub(me, 'sakuna', 'advisories-and-alerts') && can(me, 'sakuna', 'Advisories & alerts', action);
  }
  protected readonly canView = computed(() => this.may('View'));
  /** The composer saves with Edit advisory; publishing and withdrawing need Publish (as on the advisory's page). */
  protected readonly canCompose = computed(() => this.may('Edit advisory'));
  protected readonly canTarget = computed(() => this.may('Manage advisory targeting'));
  protected readonly canPublish = computed(() => this.may('Publish'));
  protected readonly canCoverage = computed(() => this.may('View'));
  /** Final run (11 Dec 2026): Follow-up opens Coverage & outreach at its Follow-up step, for people who manage follow-ups. */
  protected readonly canFollowup = computed(() => this.may('View') && this.may('Manage advisory followup'));
  /** FE-24: Audiences writes communities and memberships, which the server checks with Manage advisory targeting. */
  protected readonly canAudiences = computed(() => this.may('View') && this.may('Manage advisory targeting'));

  protected live(a: CanonicalAlert) {
    return a.state === 'Published' && Date.parse(a.content.expires_at) > this.now() && Date.parse(a.content.issued_at) <= this.now();
  }
  /** An advisory a follow-up still applies to: not withdrawn or replaced, and not expired. */
  protected followable(a: CanonicalAlert) {
    return !this.ended(a) && Date.parse(a.content.expires_at) > this.now();
  }
  /**
   * Owner (28 Dec 2026): an advisory goes out first and is followed up after, so the communities still without a follow-up
   * are to do here until somebody creates one. An older server sends none: it refused to publish until they were made.
   */
  protected toCreate(a: CanonicalAlert) {
    return a.state === 'Published' && this.followable(a) ? (a.publication?.followup_needed ?? []) : [];
  }
  /** The link to an advisory's follow-ups; the one community still to do is filled in there at once. */
  protected followupQuery(a: CanonicalAlert) {
    const todo = this.toCreate(a);
    return { step: 'Follow-up', ...(todo.length === 1 ? { for: todo[0].community_id } : {}) };
  }
  /** Withdrawn or replaced: over whatever its expiry time says, as the server tells residents (withdrawn before expired). */
  protected ended(a: CanonicalAlert) {
    return a.state === 'Withdrawn' || a.state === 'Superseded';
  }
  private unpublished(a: CanonicalAlert) {
    return a.state === 'In_review' || a.state === 'Approved' || a.state === 'Draft';
  }
  /**
   * Edge matrix Q8 (25 Dec 2026): an advisory past its end time before it was published can't be reviewed, approved or
   * published until its dates change, so it says so and nobody's waiting count includes it.
   */
  protected pastEnd(a: CanonicalAlert) {
    return this.unpublished(a) && Date.parse(a.content.expires_at) <= this.now();
  }
  protected readonly waiting = computed(() => this.lists().approvals.filter((a) => !this.pastEnd(a)));
  protected readonly pastEnds = computed(() => this.lists().approvals.length - this.waiting().length);
  protected readonly lists = computed(() => {
    const all = this.rows(),
      f = this.followups();
    return {
      live: all.filter((a) => this.live(a)),
      approvals: all.filter((a) => this.unpublished(a)),
      history: all.filter((a) => this.ended(a) || (a.state === 'Published' && !this.live(a))),
      followups: all.filter((a) => (f.get(a.id)?.open ?? 0) > 0 || this.toCreate(a).length > 0),
    };
  });
  /** FI-37: who acts next on an advisory waiting for approval: review a draft, approve a reviewed one, publish an approved one. */
  private stepFor(a: CanonicalAlert): Step {
    return a.state === 'Draft' ? 'review' : a.state === 'In_review' ? 'approve' : 'publish';
  }
  /**
   * WA3 (25 Dec 2026): whoever wrote an advisory is not asked to approve it; whoever reviewed it is. Reviewing and
   * approving are two sends, so a line that dropped between them left it "In review", listed for nobody.
   */
  private readonly wrote = signal<ReadonlySet<string>>(new Set());
  private mine(a: CanonicalAlert) {
    return a.state === 'In_review' && this.wrote().has(a.id);
  }
  protected readonly mineLeftOut = computed(() => this.waiting().filter((a) => this.mine(a)).length);
  protected readonly stepChips = computed(() => {
    const rows = this.waiting(),
      n = (s: Step) => rows.filter((a) => this.stepFor(a) === s && !this.mine(a)).length;
    return [
      { value: '' as const, label: 'All', count: this.lists().approvals.length },
      { value: 'review' as const, label: 'To review', count: n('review') },
      { value: 'approve' as const, label: 'To approve', count: n('approve') },
      { value: 'publish' as const, label: 'To publish', count: n('publish') },
    ];
  });
  protected pickStep(s: Step | '') {
    this.step.set(s);
  }
  /** The rows of the open view that have the words looked for in their title. */
  protected readonly list = computed(() => this.viewRows().filter((a) => textHas(a.content.title, this.find())));
  /** Search and pages show once the list is longer than a page, and while a search from the address is on. */
  protected readonly longList = computed(() => this.viewRows().length > PAGE || !!this.find().trim());
  protected readonly paged = computed(() => pageOf(this.list(), this.page(), PAGE));
  protected readonly viewRows = computed(() => {
    const l = this.lists(),
      v = this.view(),
      s = this.step(),
      f = this.followups();
    if (v === 'followups')
      return [...l.followups].sort(
        (a, b) =>
          this.toCreate(b).length - this.toCreate(a).length ||
          (f.get(b.id)?.overdue ?? 0) - (f.get(a.id)?.overdue ?? 0) ||
          (f.get(b.id)?.open ?? 0) - (f.get(a.id)?.open ?? 0),
      );
    const lv = this.levelPick();
    const rows =
      v === 'approvals'
        ? l.approvals.filter((a) => !s || (this.stepFor(a) === s && !this.mine(a) && !this.pastEnd(a)))
        : v === 'history'
          ? l.history
          : l.live.filter((a) => !lv || a.content.level === lv);
    // Edge matrix O11 (25 Dec 2026): History starts with the one that ended last, whatever its level.
    if (v === 'history') return [...rows].sort((a, b) => this.overAt(b) - this.overAt(a));
    const rank: Record<string, number> = { danger: 0, warning: 1, info: 2 };
    return [...rows].sort(
      (a, b) =>
        (rank[a.content.level] ?? 3) - (rank[b.content.level] ?? 3) || Date.parse(a.content.expires_at) - Date.parse(b.content.expires_at),
    );
  });
  /** When it ended: its withdrawal or replacement (until that is read, its last change), else its end time. */
  private overAt(a: CanonicalAlert) {
    const at = this.ended(a) ? (this.endedAt().get(a.id) ?? a.updated_at) : a.content.expires_at;
    return Date.parse(at ?? '') || Date.parse(a.content.expires_at) || 0;
  }
  /** F1.3: open follow-ups across the advisories read, how many are overdue, and how many still have to be created. */
  protected readonly followupTotals = computed(() => {
    const create = this.rows().reduce((n, a) => n + this.toCreate(a).length, 0);
    let open = create,
      overdue = 0;
    for (const v of this.followups().values()) {
      open += v.open;
      overdue += v.overdue;
    }
    return { open, overdue, create };
  });
  /** "2 open · 1 overdue". */
  protected followupWord(a: CanonicalAlert) {
    const f = this.followups().get(a.id),
      todo = this.toCreate(a).length;
    if (todo) return todo + ' to create' + (f ? ' · ' + f.open + ' open' + (f.overdue ? ' · ' + f.overdue + ' overdue' : '') : '');
    if (!f) return 'Not read';
    return f.open + ' open' + (f.overdue ? ' · ' + f.overdue + ' overdue' : '');
  }

  protected readonly chips = computed<BoardTab[]>(() => {
    const l = this.lists(),
      // Not read, not counted: "History 0" stood beside the reason (30 Dec 2026).
      n = (x: unknown[]) => (this.loading() || this.error() ? null : x.length);
    return [
      { label: 'Live now', value: 'live', count: this.noOffice() ? null : n(l.live) },
      ...(this.canCompose() ? [{ label: 'Compose', link: BASE + '/compose' }] : []),
      ...(this.canAudiences() ? [{ label: 'Audiences', link: BASE + '/audiences' }] : []),
      { label: 'Approvals', value: 'approvals', count: this.noOffice() ? null : n(this.waiting()) },
      { label: 'History', value: 'history', count: this.noOffice() ? null : n(l.history) },
      // F1.3: open follow-ups have their own view while any are open. Matrix S S2.13 (25 Dec 2026): it counts advisories,
      // so it isn't named like the banner's "Open follow-ups", which counts the follow-ups themselves.
      ...(l.followups.length || this.view() === 'followups'
        ? [{ label: 'Needs follow-up', value: 'followups', count: n(l.followups) }]
        : []),
    ];
  });
  protected readonly figures = computed<BannerFigure[]>(() => {
    if (this.loading() || this.error() || !this.canView() || this.noOffice()) return [];
    const l = this.lists().live,
      n = (lv: string) => l.filter((a) => a.content.level === lv).length;
    const f = this.followupTotals();
    // FI-19: a level with advisories live opens Live now with that level only.
    const fig = (lv: 'danger' | 'warning' | 'info'): BannerFigure => ({
      value: String(n(lv)),
      label: LEVEL[lv],
      tone: lv,
      ...(n(lv) ? { link: BASE, query: { level: lv } } : {}),
    });
    return [
      fig('danger'),
      fig('warning'),
      fig('info'),
      // F1.3: the open follow-ups, overdue ones named, opening their list; only once some are open.
      ...(f.open
        ? [
            {
              value: String(f.open),
              label: ['Open follow-ups', f.create && f.create + ' to create', f.overdue && f.overdue + ' overdue']
                .filter(Boolean)
                .join(', '),
              ...(f.overdue ? { tone: 'danger' as const } : {}),
              link: BASE,
              query: { view: 'followups' },
            },
          ]
        : []),
    ];
  });
  protected readonly desc = 'Advisories and alerts that reach residents.';
  protected readonly emptyText = computed(() =>
    this.noOffice()
      ? 'No advisory office is assigned to you.'
      : this.view() === 'approvals'
        ? 'Nothing is waiting for review or approval.'
        : this.view() === 'history'
          ? 'No advisory has ended, been withdrawn or been replaced yet.'
          : this.view() === 'followups'
            ? 'No follow-up is open.'
            : this.levelPick()
              ? 'No ' +
                this.levelWord() +
                ' advisory ' +
                (this.mineOnly() ? 'that goes only to ' + this.mineOnly() + ' ' : '') +
                'is in effect.'
              : 'No advisory ' + (this.mineOnly() ? 'that goes only to ' + this.mineOnly() + ' ' : '') + 'is in effect.',
  );
  /** M8: the barangays a limited person's advisories are for; '' for whole-town staff, who are given every advisory. */
  protected readonly mineOnly = computed(() =>
    // A server that gives limited staff the town-wide advisories too leaves nothing to explain.
    this.rows().some((a) => a.content.audience === 'municipality_public') ? '' : limitedArea(this.access.current()),
  );
  protected readonly leftOut = computed(() =>
    this.mineOnly() && this.canView() && !this.noOffice() && !this.loading() && !this.quiet()
      ? `Listed here: the advisories that go to ${this.mineOnly()} and nowhere else.` +
        (this.view() === 'live' ? ' Those for the whole municipality are in the card below the list.' : '')
      : '',
  );
  /** Staff limited to some barangays, on a server that leaves the town-wide advisories out of their list. */
  protected readonly townToo = computed(() => !!this.mineOnly());

  /** Live now with nothing in effect, read without error, for someone with an advisory office: the quiet board. */
  protected readonly quiet = computed(
    () => this.view() === 'live' && !this.loading() && !this.error() && !this.noOffice() && !this.lists().live.length,
  );

  constructor() {
    effect(() => {
      this.access.current();
      this.access.signedIn();
      this.access.viewingAs();
      untracked(() => void this.load());
    });
    // FI-37: the view and step follow the address (a figure's link, Back), and the address follows them.
    const sub = this.route.queryParamMap?.subscribe((q) => {
      // The board's own change coming back is not read again: the person may have typed on since.
      if (this.sent === ['view', 'step', 'level', 'q', 'page'].map((k) => q.get(k) ?? '').join('|')) return;
      this.sent = null;
      this.view.set(viewOf(q.get('view')));
      this.step.set(stepOf(q.get('step')));
      this.levelPick.set(levelOf(q.get('level')));
      this.find.set(q.get('q') ?? '');
      this.page.set(pageIn(q.get('page')));
      this.pagedFor = this.listKey();
    });
    // Another view, step, level or search starts at its first page; a page in the address is kept.
    this.pagedFor = this.listKey();
    effect(() => {
      const key = this.listKey();
      untracked(() => {
        if (key === this.pagedFor) return;
        this.pagedFor = key;
        this.page.set(0);
      });
    });
    effect(() => {
      const view = this.view(),
        step = this.view() === 'approvals' ? this.step() : '',
        level = view === 'live' ? this.levelPick() : '',
        find = this.find().trim(),
        // Until the list is read, the page asked for stays; after it, the page really shown.
        at = this.loading() || this.error() ? this.page() : this.paged().page,
        page = at ? String(at + 1) : '';
      untracked(() => {
        // FI-19: another view drops the level, so coming back to Live now shows every level.
        if (view !== 'live' && this.levelPick()) this.levelPick.set('');
        const q = this.route.snapshot.queryParamMap;
        if (
          (q?.get('view') ?? 'live') === view &&
          (q?.get('step') ?? '') === step &&
          (q?.get('level') ?? '') === level &&
          (q?.get('q') ?? '') === find &&
          (q?.get('page') ?? '') === page
        )
          return;
        this.sent = [view === 'live' ? '' : view, step, level, find, page].join('|');
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: {
            view: view === 'live' ? null : view,
            step: step || null,
            level: level || null,
            q: find || null,
            page: page || null,
          },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
      });
    });
    // History: when each withdrawn or replaced advisory ended, for the rows of the page shown (one read each).
    effect(() => {
      const ended = this.view() === 'history' ? this.paged().rows.filter((a) => this.ended(a)) : [];
      untracked(() => void this.loadEndedTimes(ended));
    });
    const tick = setInterval(() => this.now.set(this.serverClock.near()), 30_000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(tick);
      sub?.unsubscribe();
      this.epoch++;
      this.abort?.abort();
    });
  }

  async load() {
    const epoch = ++this.epoch;
    this.abort?.abort();
    const abort = (this.abort = new AbortController());
    this.rows.set([]);
    this.error.set('');
    this.offices.set(null);
    this.endedAt.set(new Map());
    this.endedAsked.clear();
    this.followupDues.set(new Map());
    this.wrote.set(new Set());
    if (!this.canView()) {
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    if (!this.access.current().superAdmin) {
      this.api.context(abort.signal).then(
        (c) => {
          if (epoch === this.epoch) this.offices.set(c.offices.length);
        },
        () => {
          /* unknown: the board says nothing about offices */
        },
      );
    }
    try {
      const out = await everyAdvisory(this.api, {}, abort.signal);
      if (epoch !== this.epoch) return;
      this.rows.set(out);
      this.now.set(this.serverClock.near());
      if (out.some((a) => a.content.audience === 'communities')) void this.loadNames(epoch, abort.signal);
      if (this.may('Approve advisory')) void this.loadWrote(out, epoch, abort.signal);
      void this.loadFollowups(out, epoch, abort.signal);
    } catch (e) {
      if (epoch !== this.epoch || abort.signal.aborted) return;
      this.error.set(e instanceof ApiError && e.status === 403 ? 'Your access does not include advisories.' : describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }

  private async loadNames(epoch: number, signal: AbortSignal) {
    try {
      const map = new Map<string, string>();
      let cursor: string | undefined;
      for (let page = 0; page < 5; page++) {
        const r = await this.api.communities(cursor, signal);
        r.items.forEach((c) => map.set(c.id, c.name));
        if (!r.next_cursor) break;
        cursor = r.next_cursor;
      }
      if (epoch === this.epoch) this.names.set(map);
    } catch {
      /* names stay unknown; the advisory's page lists them */
    }
  }

  /** Which of the advisories waiting for approval the signed-in person wrote. */
  private async loadWrote(rows: CanonicalAlert[], epoch: number, signal: AbortSignal) {
    const waiting = rows.filter((a) => a.state === 'In_review'),
      mine = await writtenBy(this.api, waiting, this.access.signedIn()?.id, signal);
    if (epoch === this.epoch) this.wrote.set(mine);
  }

  /** F1.3: the open follow-ups of the 30 most recently changed advisories, six reads at a time; one that fails is left out. */
  private async loadFollowups(rows: CanonicalAlert[], epoch: number, signal: AbortSignal) {
    const changed = (a: CanonicalAlert) => a.updated_at ?? '';
    const want = [...rows].sort((a, b) => changed(b).localeCompare(changed(a))).slice(0, 30),
      found = new Map<string, string[]>();
    for (let i = 0; i < want.length; i += 6) {
      await Promise.all(
        want.slice(i, i + 6).map((a) =>
          this.api.tasks(a.id, undefined, signal).then(
            (r) => {
              const open = (r?.items ?? []).filter((t: AlertTask) => t.state === 'open');
              if (open.length)
                found.set(
                  a.id,
                  open.map((t) => t.due_on ?? ''),
                );
            },
            () => {
              /* not read: the advisory's own page lists its follow-ups */
            },
          ),
        ),
      );
      if (epoch !== this.epoch) return;
    }
    this.followupDues.set(found);
  }

  /** The withdrawal or replacement entry of each advisory not read yet, one after another; one that fails stays without a time. */
  private async loadEndedTimes(rows: CanonicalAlert[]) {
    const epoch = this.epoch,
      signal = this.abort?.signal;
    for (const a of rows) {
      if (this.endedAsked.has(a.id)) continue;
      this.endedAsked.add(a.id);
      const key = a.state === 'Withdrawn' ? /withdr/i : /supersed|replac/i;
      try {
        let cursor: string | undefined;
        for (let page = 0; page < 5; page++) {
          const r = await this.api.history(a.id, cursor, signal);
          if (epoch !== this.epoch) return;
          const h = r.items.find((x) => key.test(x.action));
          if (h) {
            this.endedAt.update((m) => new Map(m).set(a.id, h.recorded_at));
            break;
          }
          if (!r.next_cursor) break;
          cursor = r.next_cursor;
        }
      } catch {
        if (epoch !== this.epoch) return;
        /* its card says "Withdrawn" (or "Replaced") without the time */
      }
    }
  }

  /** FE-27: the advisories in effect now (whichever view is open), most urgent first, as an A4 list. */
  protected print() {
    const rank: Record<string, number> = { danger: 0, warning: 1, info: 2 };
    const live = [...this.lists().live].sort(
      (a, b) =>
        (rank[a.content.level] ?? 3) - (rank[b.content.level] ?? 3) || Date.parse(a.content.expires_at) - Date.parse(b.content.expires_at),
    );
    const area = (a: CanonicalAlert) =>
      a.content.audience === 'municipality_public'
        ? 'Whole municipality'
        : a.content.community_ids.map((id) => this.communityName(id)).join(', ') || 'No barangay chosen';
    printSheet({
      title: 'Advisories in effect',
      by: this.access.current().role,
      empty: 'No advisory is in effect.',
      lines: [
        live.length + (live.length === 1 ? ' advisory' : ' advisories') + ' in effect',
        ...(this.mineOnly()
          ? ['Only those that go to ' + this.mineOnly() + ' and nowhere else; ones for the whole municipality are not listed']
          : []),
      ],
      heads: ['Level', 'Advisory', 'Where', 'Issued', 'Ends', 'Getting help'],
      rows: live.map((a) => [
        this.level(a),
        // WA6 (25 Dec 2026): what to do is what the barangay reads out; the paper left it out.
        [a.content.title, a.content.body, a.content.protective_action?.trim() ? 'What to do: ' + a.content.protective_action.trim() : '']
          .filter(Boolean)
          .join('\n'),
        area(a),
        dateTime(a.content.issued_at),
        dateTime(a.content.expires_at),
        a.content.assistance || 'Not recorded',
      ]),
    });
  }

  protected communityName(id: string) {
    return this.names().get(id) ?? 'A listed community';
  }
  protected level(a: CanonicalAlert) {
    return LEVEL[a.content.level] ?? a.content.level;
  }
  protected tone(a: CanonicalAlert) {
    return LEVEL_TONE[a.content.level] ?? 'slate';
  }
  protected stage(a: CanonicalAlert) {
    return a.state === 'In_review' ? 'In review' : a.state === 'Published' ? 'Ended' : a.state === 'Superseded' ? 'Replaced' : a.state;
  }
  /**
   * E2E (11 Dec 2026): a withdrawn or replaced advisory reads "Withdrawn 11 Dec 2026, 2:05 PM" (or "Replaced …"), never a
   * countdown or "ended" at its expiry time: the server and the resident app treat it as withdrawn first.
   */
  protected ends(a: CanonicalAlert) {
    if (this.ended(a)) {
      const at = this.endedAt().get(a.id);
      return (a.state === 'Withdrawn' ? 'Withdrawn' : 'Replaced') + (at ? ' ' + dateTime(at) : '');
    }
    const left = Date.parse(a.content.expires_at) - this.now();
    if (!Number.isFinite(left)) return 'No end time';
    if (left <= 0) return 'ended ' + dateTime(a.content.expires_at);
    const m = Math.round(left / 60_000),
      h = Math.floor(m / 60);
    return 'ends in ' + (h ? h + ' h ' + (m % 60) + ' m' : m + ' m');
  }
  /** Owner (14 Dec 2026): a row opens the advisory's own page; in Follow-ups, its follow-up step. */
  protected open(a: CanonicalAlert) {
    if (this.view() === 'followups') void this.router.navigate([BASE, 'coverage', a.id], { queryParams: this.followupQuery(a) });
    else void this.router.navigate([BASE, 'review', a.id]);
  }
  protected area(a: CanonicalAlert) {
    if (a.content.audience === 'municipality_public') return 'Whole municipality';
    return a.content.community_ids.map((id) => this.communityName(id)).join(', ') || 'No barangay chosen';
  }
  /** The status in words, with its tone: in effect, waiting, or over. */
  protected stateWord(a: CanonicalAlert) {
    if (this.live(a)) return 'In effect';
    if (this.pastEnd(a)) return 'Expired, change the dates';
    if (a.state === 'Published') return Date.parse(a.content.issued_at) > this.now() ? 'Published, starts later' : 'Ended';
    if (a.state === 'Approved') return 'Approved, not published';
    return this.stage(a);
  }
  protected stateTone(a: CanonicalAlert) {
    if (this.live(a)) return 'tone-green';
    if (this.pastEnd(a)) return 'tone-rose';
    if (a.state === 'In_review' || a.state === 'Approved' || (a.state === 'Published' && Date.parse(a.content.issued_at) > this.now()))
      return 'tone-gold';
    return 'tone-slate';
  }
  protected readonly whenHead = computed(() => (this.view() === 'history' ? 'Ended' : this.view() === 'approvals' ? 'Starts' : 'Ends'));
  protected whenWord(a: CanonicalAlert) {
    if (this.view() === 'approvals') return dateTime(a.content.issued_at);
    const e = this.ends(a);
    return e.charAt(0).toUpperCase() + e.slice(1);
  }
  /** Only what the server proves: how many residents it was sent to at publication, or that it was not sent yet. */
  protected reachWord(a: CanonicalAlert) {
    const pub = a.publication;
    if (!pub) return 'Not sent yet';
    return 'Sent to ' + this.fmt(pub.recipient_count) + (pub.recipient_count === 1 ? ' resident' : ' residents');
  }
  protected fmt(n: number) {
    return num(n);
  }
}
