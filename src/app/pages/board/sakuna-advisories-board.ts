import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { AlertBundle, AlertsApi, CanonicalAlert } from '../../core/alerts-api';
import { tabByKey } from '../../core/nav';
import { dateTime, fmtDate, timeOfDay, weekday } from '../../core/dates';
import { printSheet } from '../../core/print';
import { Icon } from '../../core/ui';
import { ListState } from '../live/live-bits';
import { OfficeAssignmentHint } from '../live/office-access';
import { BannerFigure, PageFrame } from '../page-frame';
import { PhoneFrame } from './phone-frame';
import { BOARD_STYLES, BoardTab, BoardTabs } from './board-kit';
import { SAKUNA_BOARD_STYLES } from './sakuna-chips';
import { num } from '../../core/money';
import { InfoTip } from '../info-tip';

const LEVEL: Record<string, string> = { danger: 'Danger', warning: 'Warning', info: 'Information' };
const LEVEL_TONE: Record<string, string> = { danger: 'rose', warning: 'gold', info: 'blue' };
const BASE = '/sakuna/advisories-and-alerts';

/**
 * FE-01 Sakuna › Advisories & alerts board (API builds). The advisories are the canonical ones the advisory page
 * already reads (`GET /staff/alert-advisories`); the selected one is read whole (`GET /staff/alert-advisories/:id`) for
 * its audience and reach. Writing, review, approval, publishing, withdrawing and replacing stay on the advisory's own
 * page (`/review/:id`) and the composer; this board links there. Delivery shows only what the server proves.
 */
@Component({
  selector: 'app-sakuna-advisories-board',
  imports: [PageFrame, BoardTabs, RouterLink, Icon, ListState, PhoneFrame, OfficeAssignmentHint, InfoTip],
  template: `
    <app-page-frame [tab]="tab" active="advisories-and-alerts" title="Advisories & alerts" [board]="true" [live]="true" icon="megaphone" [figures]="figures()" [desc]="desc">
      @if (canCompose()) { <a inBanner class="btn light" [routerLink]="base + '/compose'"><app-icon name="plus" [size]="16" />New advisory</a> }
      @if (canView() && !loading() && !error() && !noOffice()) { <button inBanner type="button" class="btn light" (click)="print()"><app-icon name="doc" [size]="16" />Print live advisories</button> }
    </app-page-frame>
    <app-board-tabs label="Advisories views" [tabs]="chips()" [(selected)]="view" />
    @if (!canView()) {
      <p class="bempty" role="status">Your access does not include advisories.</p>
    } @else {
      @if (noOffice()) { <app-office-assignment-hint domain="alert" /> }
      @if (quiet()) {
        <!-- Owner's pick (board Adv-B, 10 Dec 2026): nothing live reads as a quiet board with its next steps, not one plain line. -->
        <div class="quiet">
          <section class="qhero" aria-labelledby="q-h" role="status">
            <span class="qart" aria-hidden="true"><app-icon name="megaphone" [size]="56" /></span>
            <span class="qtext"><span class="qkick">Live now</span><h2 id="q-h">All quiet · 0 advisories live</h2><span class="qsub">No advisory is in effect, so residents see none in the app. Danger, Warning and Information are all at 0.</span></span>
          </section>
          <nav class="qacts" aria-label="Quick actions">
            @if (canCompose()) {
              <a class="qact" [routerLink]="base + '/compose'"><span class="qi" aria-hidden="true"><app-icon name="edit" [size]="16" /></span><b>Write an advisory</b><small>Start a draft for review</small></a>
            }
            <button type="button" class="qact" (click)="view.set('approvals')"><span class="qi" aria-hidden="true"><app-icon name="check" [size]="16" /></span><b>Approvals</b><small>{{ lists().approvals.length }} waiting</small></button>
            <button type="button" class="qact" (click)="view.set('history')"><span class="qi" aria-hidden="true"><app-icon name="clock" [size]="16" /></span><b>History</b><small>{{ lists().history.length }} past {{ lists().history.length === 1 ? 'advisory' : 'advisories' }}</small></button>
            <button type="button" class="qact" (click)="print()"><span class="qi" aria-hidden="true"><app-icon name="print" [size]="16" /></span><b>Print live advisories</b><small>Nothing to print now</small></button>
          </nav>
        </div>
      } @else {
        <app-list-state [loading]="loading()" [error]="error()" [count]="list().length" what="advisories" [empty]="emptyText()" (retry)="load()" />
      }
      @if (list().length) {
        <div class="cards" role="list" aria-label="Advisories">
          @for (a of list(); track a.id) {
            <!-- E2E (11 Dec 2026): a withdrawn or replaced advisory shows no level, as the app shows none for it. -->
            <button type="button" role="listitem" [class]="'acard' + (ended(a) ? '' : ' lv-' + a.content.level)" [class.on]="a.id === pickedId()" [attr.aria-pressed]="a.id === pickedId()" (click)="pickedId.set(a.id)">
              @if (!ended(a)) { <span [class]="'lv tone-' + tone(a)">{{ level(a) }}</span> }
              <span class="at">{{ a.content.title }}</span>
              <span class="ends"><app-icon name="clock" [size]="14" />{{ ends(a) }}</span>
            </button>
          }
        </div>
      }
      @if (picked(); as a) {
        <div class="agrid">
          <section class="bcard" aria-labelledby="ad-h" [attr.aria-busy]="detailLoading()">
            <div class="wrap" style="gap: var(--s-1)">@if (!ended(a)) { <span [class]="'tag tone-' + tone(a)">{{ level(a) }}</span> }<span [class]="'tag ' + (live(a) ? 'tone-green' : 'tone-slate')">{{ live(a) ? 'In effect' : stage(a) }}</span></div>
            <h2 id="ad-h" class="big">{{ a.content.title }}</h2>
            <p class="bnote">{{ scope() }}</p>
            <div class="time">
              <span class="tbar" aria-hidden="true"><i [style.width.%]="elapsed(a)"></i></span>
              <div class="tl"><span>{{ when(a.content.issued_at) }}</span><b>{{ ends(a) }}</b><span>{{ when(a.content.expires_at) }}</span></div>
            </div>
            <p class="msg">{{ a.content.body }}</p>
            <dl class="kvs">
              <div><dt>{{ reach()?.label ?? 'Residents it reaches' }}</dt><dd>{{ reach() ? people(reach()!.n) : '–' }}</dd></div>
              <div><dt>Getting help</dt><dd>{{ a.content.assistance || 'Not recorded' }}</dd></div>
            </dl>
            @if (detailError()) { <p class="notice bad" role="alert">{{ detailError() }}</p> }
            <div class="bfoot">
              <a class="btn primary" [routerLink]="[base, 'review', a.id]">Open advisory</a>
              @if (canCompose() && live(a)) { <a class="btn" [routerLink]="base + '/compose'"><app-icon name="send" [size]="14" />Post an update</a> }
              @if (canFollowup() && followable(a)) { <a class="btn" [routerLink]="[base, 'coverage', a.id]" [queryParams]="{ step: 'Follow-up' }">Follow-up</a> }
              @if (canPublish() && (a.state === 'Published' || a.state === 'Approved')) { <a class="btn danger" [routerLink]="[base, 'review', a.id]" [queryParams]="{ step: 'Withdraw' }">Withdraw</a> }
            </div>
          </section>

          <section class="bcard" aria-labelledby="dg-h">
            <div class="bhead"><h2 id="dg-h">Did it get through?</h2>@if (detail()) { <span class="bnote">As of {{ when(detail()!.server_time) }}</span> }</div>
            @if (detail(); as d) {
              @if (reach(); as r) { <div class="meter"><div class="mrow"><span>{{ r.label }}</span><b>{{ fmt(r.n) }}</b></div><span class="mbar" aria-hidden="true"><i style="width: 100%"></i></span></div> }
              @if (delivered(); as n) {
                <div class="meter"><div class="mrow"><span>Notification delivered</span><b>{{ fmt(n.count) }} · {{ n.pct }}%</b></div><span class="mbar" aria-hidden="true"><i class="dk" [style.width.%]="n.pct"></i></span></div>
              } @else {
                <p class="bempty">Delivery is not confirmed. {{ d.provider.state === 'unavailable' ? 'The message provider is not connected.' : 'The provider has not reported any delivery for this advisory yet.' }}</p>
              }
              @if (d.audience.communities.length) {
                <h3 class="bsub">By barangay</h3>
                <ul class="comm">@for (c of d.audience.communities; track c.community_id) {
                  <li><span>{{ communityName(c.community_id) }}</span><span class="bnote">{{ fmt(c.known_registered_eligible) }} in this audience now · {{ c.provider_delivered === null ? 'delivery not confirmed' : fmt(c.provider_delivered) + ' delivered' }}</span></li>
                }</ul>
              }
              @if (canCoverage()) { <a class="btn small" [routerLink]="[base, 'coverage', a.id]">See coverage</a> }
            } @else if (!detailLoading()) {
              <p class="bempty">No delivery details for this advisory.</p>
            }
          </section>

          <aside class="pv" aria-label="What residents get">
            <div class="named"><p class="bsub">What residents get</p
              ><app-info about="What residents get"
                ><p>The lock screen shows the push as the phone draws it, cutting a long message. A push goes out only while advisory push is switched on.</p>
                @if (a.content.level === 'danger') { <p>A danger advisory uses the Emergency channel and rings even in quiet hours.</p> }</app-info
              ></div>
            <div class="seg" role="tablist" aria-label="Preview">
              <button type="button" role="tab" [attr.aria-selected]="pv() === 'lock'" [class.on]="pv() === 'lock'" (click)="pv.set('lock')">Lock screen</button>
              <button type="button" role="tab" [attr.aria-selected]="pv() === 'app'" [class.on]="pv() === 'app'" (click)="pv.set('app')">In the app</button>
            </div>
            <!-- FE-02: copies of what the app shows (Milagros-Mobile): the Notifications screen's Advisories row
                 (notifications_screen.dart _tile, a server item from notification_feed.dart) and the system
                 notification (push_notifications.dart shows the push title and body). Since BE-04 the server sends the
                 advisory's own title and body (Milagros-Backend alerts/push.ts advisoryNotice; the body is capped at
                 1,500 bytes), and danger advisories push on the Emergency channel. -->
            @if (pv() === 'lock') {
              <app-phone-frame [lock]="true">
                <div class="clock"><b>{{ clock() }}</b><span>{{ today() }}</span></div>
                <div class="note"><span class="who"><span class="m" aria-hidden="true">M</span>Milagros</span><b>{{ a.content.title }}</b><span class="clip">{{ a.content.body }}</span></div>
              </app-phone-frame>
            } @else {
              <app-phone-frame title="Notifications" [center]="true">
                <div class="ichips"><span>All</span><span>Requests</span><span>Balita</span><span>Events</span><span class="on">Advisories</span></div>
                <span class="grp">TODAY</span>
                <div class="irow">
                  <span class="idisc" aria-hidden="true"><app-icon name="alert" [size]="16" /></span>
                  <span class="itext"><span class="ikind">Advisory</span><b>{{ a.content.title }}</b><span class="ibody">{{ a.content.body }}</span></span>
                  <span class="dot" aria-hidden="true"></span>
                </div>
              </app-phone-frame>
              <p class="cap">The app's Notifications, Advisories: the row a resident sees. Opening it shows the advisory itself.</p>
            }
          </aside>
        </div>
      }
    }
  `,
  styles:
    BOARD_STYLES +
    SAKUNA_BOARD_STYLES +
    `
    .quiet { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 22.5rem); gap: var(--s-3); align-items: stretch; }
    @media (max-width: 900px) { .quiet { grid-template-columns: minmax(0, 1fr); } }
    .qhero { display: flex; align-items: center; gap: var(--s-5); padding: var(--s-6); border-radius: var(--r-xl); border: 1px solid var(--line); background: linear-gradient(135deg, var(--brand-wash), var(--white)); box-shadow: var(--shadow-sm); min-width: 0; }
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
    @media (max-width: 560px) { .qhero { flex-direction: column; align-items: flex-start; } }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 210px), 1fr)); gap: var(--s-3); }
    .acard { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-4); text-align: left; border-radius: var(--r-xl); background: var(--white); border: 1px solid var(--line); border-top: 4px solid var(--slate); box-shadow: var(--shadow-sm); cursor: pointer; font: inherit; color: inherit; min-width: 0; }
    .acard.lv-danger { border-top-color: var(--rose); } .acard.lv-warning { border-top-color: var(--gold); } .acard.lv-info { border-top-color: var(--processing); }
    .acard.on { border-color: var(--brand); box-shadow: var(--shadow-brand); }
    .lv { font-size: var(--fs-xs); font-weight: 500; background: transparent; }
    .lv.tone-rose { color: var(--rose); } .lv.tone-gold { color: var(--gold-800); } .lv.tone-blue { color: var(--processing-700); }
    .at { color: var(--ink); font-weight: 500; font-size: var(--fs-md); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
    .ends { display: inline-flex; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); }
    .agrid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(260px, 300px); gap: var(--s-4); align-items: start; }
    @media (max-width: 1200px) { .agrid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } .pv { grid-column: 1 / -1; } }
    @media (max-width: 800px) { .agrid { grid-template-columns: minmax(0, 1fr); } }
    h2.big { font-size: var(--fs-xl); letter-spacing: -.3px; }
    .time { display: flex; flex-direction: column; gap: var(--s-1); }
    .tbar { display: block; height: var(--s-1); border-radius: var(--r-pill); background: var(--brand-100); overflow: hidden; } .tbar i { display: block; height: 100%; background: var(--brand); }
    .tl { display: flex; justify-content: space-between; gap: var(--s-2); font-size: var(--fs-xs); color: var(--muted); } .tl b { color: var(--ink); font-weight: 500; }
    .msg { font-size: var(--fs-sm); color: var(--text); line-height: 1.5; white-space: pre-line; overflow-wrap: anywhere; }
    .meter { display: flex; flex-direction: column; gap: var(--s-1); }
    .mrow { display: flex; justify-content: space-between; gap: var(--s-2); font-size: var(--fs-sm); color: var(--ink); } .mrow b { font-weight: 500; font-variant-numeric: tabular-nums; }
    .mbar { display: block; height: var(--s-3); border-radius: var(--r-sm); background: var(--slate-50); overflow: hidden; } .mbar i { display: block; height: 100%; background: var(--brand-300); } .mbar i.dk { background: var(--brand); }
    .comm { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .comm li { display: flex; flex-direction: column; padding: var(--s-2) 0; border-top: 1px solid var(--line); font-size: var(--fs-sm); color: var(--ink); }
    .pv { display: flex; flex-direction: column; gap: var(--s-2); }
    .clock { padding-top: var(--s-4); display: flex; flex-direction: column; align-items: center; } .clock b { font-size: var(--fs-4xl); font-weight: 600; } .clock span { font-size: var(--fs-xs); }
    .note { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-1); padding: var(--s-3); border-radius: var(--r-lg); background: var(--white); color: var(--text); }
    .note b { color: var(--ink); font-size: var(--fs-sm); font-weight: 600; }
    .who { display: inline-flex; align-items: center; gap: var(--s-1); font-size: var(--fs-2xs); color: var(--muted); }
    .m { width: var(--s-4); height: var(--s-4); border-radius: 50%; display: grid; place-items: center; background: var(--brand); color: var(--white); font-size: var(--fs-3xs); font-weight: 600; }
    .ichips { display: flex; gap: var(--s-1); overflow: hidden; } .ichips span { flex: none; padding: var(--s-1) var(--s-2); border-radius: var(--r-pill); background: var(--white); border: 1px solid var(--line); color: var(--slate); font-size: var(--fs-2xs); }
    .ichips .on { background: var(--brand); border-color: var(--brand); color: var(--white); font-weight: 500; }
    .grp { padding: var(--s-2) var(--s-0) 0; font-size: var(--fs-2xs); font-weight: 500; letter-spacing: .4px; color: var(--muted); }
    .irow { display: flex; align-items: flex-start; gap: var(--s-3); padding: var(--s-3); border-radius: var(--r-xl); background: var(--white); border: 1px solid var(--line); box-shadow: var(--shadow-sm); }
    .idisc { flex: none; width: var(--ctl-sm); height: var(--ctl-sm); border-radius: 50%; display: grid; place-items: center; background: var(--rose-50); color: var(--rose); }
    .itext { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    .ikind { font-size: var(--fs-2xs); font-weight: 500; color: var(--rose); }
    .itext b { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .ibody { color: var(--muted); line-height: 1.38; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
    .dot { flex: none; width: var(--s-2); height: var(--s-2); margin-top: var(--s-1); border-radius: 50%; background: var(--rose); }
    .clip { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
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
  protected readonly view = signal('live');
  protected readonly pickedId = signal('');
  protected readonly detail = signal<AlertBundle | null>(null);
  protected readonly detailLoading = signal(false);
  protected readonly detailError = signal('');
  protected readonly pv = signal<'lock' | 'app'>('lock');
  private readonly names = signal(new Map<string, string>());
  protected readonly now = signal(Date.now());
  /**
   * E2E (11 Dec 2026): when each withdrawn or replaced advisory ended, by id, from its history (the server keeps no such
   * time on the advisory, and its `updated_at` moves with later changes). Read for the History view's rows only.
   */
  private readonly endedAt = signal(new Map<string, string>());
  private readonly endedAsked = new Set<string>();
  private epoch = 0;
  private detailSeq = 0;
  private abort: AbortController | null = null;

  private may(action: string) {
    const me = this.access.current();
    return canOpenSub(me, 'sakuna', 'advisories-and-alerts') && can(me, 'sakuna', 'Advisories & alerts', action);
  }
  protected readonly canView = computed(() => this.may('View'));
  /** The composer saves with Edit advisory; publishing and withdrawing need Publish (as on the advisory's page). */
  protected readonly canCompose = computed(() => this.may('Edit advisory'));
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
  /** Withdrawn or replaced: over whatever its expiry time says, as the server tells residents (withdrawn before expired). */
  protected ended(a: CanonicalAlert) {
    return a.state === 'Withdrawn' || a.state === 'Superseded';
  }
  protected readonly lists = computed(() => {
    const all = this.rows();
    return {
      live: all.filter((a) => this.live(a)),
      approvals: all.filter((a) => a.state === 'In_review' || a.state === 'Approved' || a.state === 'Draft'),
      history: all.filter((a) => this.ended(a) || (a.state === 'Published' && !this.live(a))),
    };
  });
  protected readonly list = computed(() => {
    const l = this.lists(),
      v = this.view();
    const rows = v === 'approvals' ? l.approvals : v === 'history' ? l.history : l.live;
    const rank: Record<string, number> = { danger: 0, warning: 1, info: 2 };
    return [...rows].sort(
      (a, b) =>
        (rank[a.content.level] ?? 3) - (rank[b.content.level] ?? 3) || Date.parse(a.content.expires_at) - Date.parse(b.content.expires_at),
    );
  });
  protected readonly picked = computed(() => this.list().find((a) => a.id === this.pickedId()) ?? null);

  protected readonly chips = computed<BoardTab[]>(() => {
    const l = this.lists(),
      n = (x: unknown[]) => (this.loading() ? null : x.length);
    return [
      { label: 'Live now', value: 'live', count: this.noOffice() ? null : n(l.live) },
      ...(this.canCompose() ? [{ label: 'Compose', link: BASE + '/compose' }] : []),
      ...(this.canAudiences() ? [{ label: 'Audiences', link: BASE + '/audiences' }] : []),
      { label: 'Approvals', value: 'approvals', count: this.noOffice() ? null : n(l.approvals) },
      { label: 'History', value: 'history', count: this.noOffice() ? null : n(l.history) },
    ];
  });
  protected readonly figures = computed<BannerFigure[]>(() => {
    if (this.loading() || this.error() || !this.canView() || this.noOffice()) return [];
    const l = this.lists().live,
      c = (lv: string) => String(l.filter((a) => a.content.level === lv).length);
    return [
      { value: c('danger'), label: 'Danger', tone: 'danger' },
      { value: c('warning'), label: 'Warning', tone: 'warning' },
      { value: c('info'), label: 'Information', tone: 'info' },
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
          : 'No advisory is in effect.',
  );

  /** Live now with nothing in effect, read without error, for someone with an advisory office: the quiet board. */
  protected readonly quiet = computed(
    () => this.view() === 'live' && !this.loading() && !this.error() && !this.noOffice() && !this.list().length,
  );

  /**
   * E2E (10 Dec 2026): the reach figure, named for what it counts. A published advisory went to the residents it reached
   * at publication (`publication.recipient_count`; later audience changes don't change it); before that, the residents
   * with the app who are in its audience now (`known_registered_eligible`). It was labelled "On the app in these
   * barangays", which read as everyone with the app there.
   */
  protected readonly reach = computed<{ label: string; n: number } | null>(() => {
    const a = this.picked(),
      d = this.detail(),
      pub = (d && d.advisory.id === a?.id ? d.advisory.publication : null) ?? a?.publication;
    if (pub) return { label: 'Sent at publication', n: pub.recipient_count };
    if (d && d.advisory.id === a?.id) return { label: 'In the audience, with the app', n: d.audience.known_registered_eligible };
    return null;
  });
  protected people(n: number) {
    return this.fmt(n) + (n === 1 ? ' resident' : ' residents');
  }
  /** Notifications the provider confirmed delivered, out of the residents it reaches; null when nothing proves it. */
  protected readonly delivered = computed(() => {
    const d = this.detail();
    if (!d || d.provider.state === 'unavailable') return null;
    const parts = d.audience.communities.map((c) => c.provider_delivered);
    if (!parts.length || parts.some((p) => p === null)) return null;
    const count = parts.reduce<number>((s, p) => s + (p ?? 0), 0),
      of = this.reach()?.n ?? d.audience.known_registered_eligible;
    return { count, pct: of ? Math.round((count / of) * 100) : 0 };
  });
  protected readonly scope = computed(() => {
    const d = this.detail(),
      a = this.picked();
    if (!a) return '';
    if (a.content.audience === 'municipality_public') return 'Whole municipality';
    const ids = d ? d.audience.communities.map((c) => c.community_id) : a.content.community_ids;
    return ids.length ? ids.map((id) => this.communityName(id)).join(', ') : 'No barangay chosen';
  });

  constructor() {
    effect(() => {
      this.access.current();
      this.access.signedIn();
      this.access.viewingAs();
      untracked(() => void this.load());
    });
    // Keep the first card of the chosen view selected; read the chosen advisory whole.
    effect(() => {
      const l = this.list();
      untracked(() => {
        if (!l.some((a) => a.id === this.pickedId())) this.pickedId.set(l[0]?.id ?? '');
      });
    });
    effect(() => {
      const id = this.pickedId();
      untracked(() => void this.loadDetail(id));
    });
    // History: when each withdrawn or replaced advisory ended, for its card and its time line, in the order the cards
    // show. E2E (11 Dec 2026): the chosen one is read at once, on its own, so its time line never waits behind the others.
    effect(() => {
      const ended = this.view() === 'history' ? this.list().filter((a) => this.ended(a)) : [];
      untracked(() => void this.loadEndedTimes(ended));
    });
    effect(() => {
      const a = this.picked();
      untracked(() => {
        if (a && this.ended(a)) void this.loadEndedTimes([a]);
      });
    });
    const tick = setInterval(() => this.now.set(Date.now()), 30_000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(tick);
      this.epoch++;
      this.detailSeq++;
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
      const out: CanonicalAlert[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 5; page++) {
        const r = await this.api.list({ cursor }, abort.signal);
        out.push(...r.items);
        if (!r.next_cursor) break;
        cursor = r.next_cursor;
      }
      if (epoch !== this.epoch) return;
      this.rows.set(out);
      this.now.set(Date.now());
      if (out.some((a) => a.content.audience === 'communities')) void this.loadNames(epoch, abort.signal);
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

  private async loadDetail(id: string) {
    const seq = ++this.detailSeq;
    this.detail.set(null);
    this.detailError.set('');
    if (!id) {
      this.detailLoading.set(false);
      return;
    }
    this.detailLoading.set(true);
    try {
      const d = await this.api.get(id, this.abort?.signal);
      if (seq === this.detailSeq) this.detail.set(d);
    } catch (e) {
      if (seq === this.detailSeq) this.detailError.set(describeError(e));
    } finally {
      if (seq === this.detailSeq) this.detailLoading.set(false);
    }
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
      lines: [live.length + (live.length === 1 ? ' advisory' : ' advisories') + ' in effect'],
      heads: ['Level', 'Advisory', 'Where', 'Issued', 'Ends', 'Getting help'],
      rows: live.map((a) => [
        this.level(a),
        a.content.title + '\n' + a.content.body,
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
  protected elapsed(a: CanonicalAlert) {
    if (this.ended(a)) return 100;
    const s = Date.parse(a.content.issued_at),
      e = Date.parse(a.content.expires_at);
    return Number.isFinite(s) && Number.isFinite(e) && e > s ? Math.max(0, Math.min(100, ((this.now() - s) / (e - s)) * 100)) : 0;
  }
  protected clock() {
    return timeOfDay(this.now());
  }
  protected today() {
    return weekday(this.now(), true) + ', ' + fmtDate(this.now());
  }
  protected fmt(n: number) {
    return num(n);
  }
}
