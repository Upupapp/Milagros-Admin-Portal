import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { AccessService, canOpenSub } from '../core/access';
import { ApiClient, ApiError, describeError } from '../core/api-client';
import { canOpenOverview } from '../core/overview';
import { PageData } from '../core/page-data';
import {
  CATEGORY_ICON,
  CATEGORY_LABEL,
  MISSING_FEED,
  NOTICE_GROUPS,
  NoticeFeed,
  StaffNotice,
  StaffNoticesApi,
  noticeLinkOpens,
} from '../core/staff-notices-api';
import { Icon, ROW_FILTER_CSS } from '../core/ui';
import { StaffWorkQueue, WorkCard, ago, cardFromLocal, cardFromServer, kindCounts, kindOf } from '../core/work-items';
import { statusText } from '../core/status';
import { manilaDay } from '../core/dates';
import { listHasKey } from '../pages/dialog';

export { ago, kindOf } from '../core/work-items';

/** One line in the bell's panel: a record waiting for an action from the person signed in. */
export interface BellItem {
  key: string;
  /** What the bell remembers as seen: the record and when its present step began, so a new step is new again (dash-06). */
  mark: string;
  kind: string;
  title: string;
  detail: string;
  since: string | null;
  commands: (string | number)[];
  query?: Record<string, string>;
}

/** A line of the panel: a record waiting for me, or a system notice (with the notices it stands for, UI review FE-08). */
type Row = { key: string; since: string | null } & (
  { type: 'work'; item: BellItem } | { type: 'notice'; notice: StaffNotice; all: StaffNotice[] }
);

const IMPORT_TITLE = /^Import (IMP-\d{4}-\d+) (finished|was undone)$/;
/**
 * UI review FE-08 (3 Dec 2026): notices about one import that follow each other (newest first) are one row,
 * "IMP-2026-0009 finished, then undone". The row is unread while any of them is, and opening it reads them all.
 */
export function groupImportNotices(notices: StaffNotice[]): { notice: StaffNotice; all: StaffNotice[] }[] {
  const out: { notice: StaffNotice; all: StaffNotice[] }[] = [];
  for (const n of notices) {
    const m = n.category === 'imports' ? IMPORT_TITLE.exec(n.title) : null;
    const last = out[out.length - 1];
    const lastRef = last && last.notice.category === 'imports' ? IMPORT_TITLE.exec(last.all[0].title)?.[1] : undefined;
    if (m && last && lastRef === m[1]) last.all.push(n);
    else out.push({ notice: n, all: [n] });
  }
  return out.map((g) => {
    if (g.all.length < 2) return g;
    // Oldest first in words: "finished, then undone".
    const steps = [...g.all].reverse().map((x) => (IMPORT_TITLE.exec(x.title)![2] === 'was undone' ? 'undone' : 'finished'));
    const ref = IMPORT_TITLE.exec(g.all[0].title)![1];
    const unread = g.all.some((x) => !x.read_at);
    return { notice: { ...g.all[0], title: ref + ' ' + steps.join(', then '), read_at: unread ? null : g.all[0].read_at }, all: g.all };
  });
}

/**
 * The most the server lists in one read. The bell counts what is waiting, so it asks for all of it: with 50, newer work
 * got no count once more than 50 records waited (dash-01). Newest first, so past this the oldest are the ones left out.
 */
const BELL_LIMIT = 500;

export type BellView = 'all' | 'action' | 'system';
const VIEWS: { key: BellView; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'action', label: 'Needs action' },
  { key: 'system', label: 'System' },
];

/** Lines the panel draws at most, the newest, so it opens quickly on a slow computer; My work queue has them all. */
const PANEL_ROWS = 100;

const seenKey = (personId: string) => `milagros.bell.seen.${personId}`;
function readSeen(personId: string): Set<string> {
  try {
    const raw = localStorage.getItem(seenKey(personId));
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}
function writeSeen(personId: string, keys: string[]) {
  try {
    localStorage.setItem(seenKey(personId), JSON.stringify(keys));
  } catch {
    // The count then stays as it is; nothing else depends on it.
  }
}

/** Seen in this step; a record remembered before steps were kept (no time) counts as seen. */
const wasSeen = (seen: ReadonlySet<string>, n: BellItem) => seen.has(n.mark) || seen.has(n.key);

function bellItem(c: WorkCard, server: boolean): BellItem {
  return {
    key: c.key,
    // The sample queues' times are made up on each read, so there the record alone is remembered.
    mark: server && c.since ? c.key + '@' + c.since : c.key,
    kind: c.kind,
    title: server && c.who ? `${c.title}: ${c.who}` : c.title,
    detail: [c.ref, c.barangay, statusText(c.status)].filter(Boolean).join(' · '),
    since: c.since,
    commands: c.to!.commands,
    query: c.to!.query,
  };
}

/**
 * The top bar's bell (Kim, 25 Nov 2026; filters and system notices, owner, 27 Nov 2026): a panel under the bell with
 * the records waiting for an action from me (verification, possible duplicates, Dokyu, Tulong, Sakuna incident reports,
 * support) and my system notices (imports, exports, advisories, access, Sakuna reports, announcements). One filter row:
 * All · Needs action · System, a dropdown of kinds (or categories), and Unread. The red count is the records I have not
 * seen plus the notices I have not read. Opening the panel marks the records seen (in this browser); a notice is read
 * when opened, or with Mark all as read.
 */
@Component({
  selector: 'app-notification-bell',
  imports: [Icon, RouterLink, NgTemplateOutlet],
  host: { '(document:click)': 'outside($event)', '(document:keydown.escape)': 'escape($event)' },
  template: `
    <button type="button" class="bell" (click)="toggle()" [attr.aria-expanded]="open()" aria-controls="bell-panel"
      [attr.aria-label]="count() ? count() + ' new notifications' : 'Notifications'" [title]="count() ? count() + ' new' : 'Notifications'">
      <app-icon name="bell" />@if (count()) { <span class="count">{{ count() > 99 ? '99+' : count() }}</span> }
    </button>
    @if (open()) {
      <section class="panel" id="bell-panel" aria-label="Notifications" animate.enter="opening" animate.leave="closing">
        <header>
          <h2>Notifications</h2>@if (count()) { <span class="muted">{{ count() }} new</span> <button type="button" class="linkish" (click)="markAll()">Mark all as read</button> }
        </header>
        <div class="filters" role="group" aria-label="Filter notifications">
          <!-- Without My work queue the bell holds only system notices, so there is no view to choose. -->
          @if (canQueue()) {
            <div class="seg" role="group" aria-label="Show">
              @for (v of views; track v.key) { <button type="button" [class.on]="view() === v.key" [attr.aria-pressed]="view() === v.key" (click)="view.set(v.key)">{{ v.label }}</button> }
            </div>
          }
          @if (shownView() === 'system') {
            <label class="fl"><span class="sr-only">Category</span>
              <select (change)="group.set($any($event.target).value)" [disabled]="notices.missing()">
                <option value="" [selected]="!group()">All</option>
                <!-- The chosen one leaves its count off (its notices are listed below), so the row stays one line at 480 px. -->
                @for (g of groups(); track g.key) { <option [value]="g.key" [selected]="group() === g.key">{{ g.label }}@if (g.n && group() !== g.key) { ({{ g.n }}) }</option> }
              </select>
            </label>
          } @else {
            <label class="fl"><span class="sr-only">Kind</span>
              <select (change)="kind.set($any($event.target).value)">
                <option value="" [selected]="!kind()">All</option>
                @for (k of kinds(); track k.label) { <option [value]="k.label" [selected]="kind() === k.label">{{ k.label }}@if (kind() !== k.label) { ({{ k.n }}) }</option> }
              </select>
            </label>
          }
          <label class="chk"><input type="checkbox" [checked]="unreadOnly()" (change)="unreadOnly.set($any($event.target).checked)" />Unread</label>
        </div>
        @if (error()) { <p class="note err" role="alert">{{ error() }}</p> }
        @if (tooMany() && shownView() !== 'system') { <p class="note" role="status">{{ tooMany() }} records are waiting, too many to list here, and the newest may be missing. Look for them on their own pages.</p> }
        @if (shownView() === 'system' && notices.missing()) { <p class="note muted" role="status">{{ missing }}</p> }
        @if (sections().length) {
          <div class="list">
            @for (g of sections(); track g.label) {
              <h3>{{ g.label }}</h3>
              <ul>
                @for (r of g.rows; track r.key) {
                  @if (r.type === 'work') {
                    <li><button type="button" class="row" [class.new]="newAtOpen().has(r.item.key)" (click)="go(r.item)">
                      <span class="ic"><app-icon [name]="kindOf(r.item.kind).icon" [size]="16" /></span>
                      <span class="txt"><small>{{ kindOf(r.item.kind).label }}@if (r.item.since) { · {{ ago(r.item.since) }} }</small><b>{{ r.item.title }}</b>@if (r.item.detail) { <small>{{ r.item.detail }}</small> }</span>
                      @if (newAtOpen().has(r.item.key)) { <i class="dot" aria-label="New"></i> }
                    </button></li>
                  } @else {
                    <li>
                      @if (target(r.notice) || !r.notice.read_at) {
                        <button type="button" class="row" [class.new]="!r.notice.read_at" (click)="openNotice(r.notice, r.all)">
                          <ng-container [ngTemplateOutlet]="noticeBody" [ngTemplateOutletContext]="{ $implicit: r.notice }" />
                        </button>
                      } @else {
                        <div class="row"><ng-container [ngTemplateOutlet]="noticeBody" [ngTemplateOutletContext]="{ $implicit: r.notice }" /></div>
                      }
                    </li>
                  }
                }
              </ul>
            }
            @if (older()) { <p class="note muted">{{ older() }} older {{ older() === 1 ? 'one is' : 'ones are' }} in My work queue.</p> }
          </div>
        } @else if (!error() && !(shownView() === 'system' && notices.missing())) {
          <p class="note muted">{{ loaded() ? emptyText() : 'Loading…' }}@if (loaded() && sakunaList()) { &ngsp;<a routerLink="/sakuna/overview" [queryParams]="{ part: 'mine' }" (click)="close()">See Waiting for me in Sakuna</a> }</p>
        }
        <!-- Both lead to My work queue (its System tab lists every notice): only for people who can open it. -->
        @if (canQueue()) {
          <footer>
            <a class="btn small" routerLink="/dashboard/my-work-queue" [queryParams]="{ tab: 'system' }" (click)="close()">See all notifications</a>
            <a class="btn small primary" routerLink="/dashboard/my-work-queue" (click)="close()">Open my work queue</a>
          </footer>
        }
      </section>
    }
    <ng-template #noticeBody let-n>
      <span class="ic sys"><app-icon [name]="iconOf(n)" [size]="16" /></span>
      <span class="txt"><small>{{ shownView() === 'system' ? labelOf(n) : 'System · ' + labelOf(n) }} · {{ ago(n.created_at) }}</small><b>{{ n.title }}</b>@if (n.detail || target(n)) { <small>{{ n.detail }}@if (n.detail && target(n)) { · }@if (target(n)) { <span class="go">{{ n.link_label || 'Open' }}</span> }</small> }</span>
      @if (!n.read_at) { <i class="dot" aria-label="New"></i> }
    </ng-template>
  `,
  styles: [
    ROW_FILTER_CSS,
    `
    :host { position: relative; display: block; }
    .bell { position: relative; width: var(--ctl); height: var(--ctl); border-radius: 50%; border: 1px solid var(--line); background: var(--white); box-shadow: var(--shadow-sm); color: var(--ink); display: flex; align-items: center; justify-content: center; cursor: pointer; }
    .count { position: absolute; top: -6px; right: -6px; min-width: 18px; height: 18px; padding: 0 var(--s-1); border-radius: var(--r-pill); background: var(--rose); color: var(--white); font-size: var(--fs-xs); font-weight: 600; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 0 2px var(--white); }
    .panel { position: absolute; top: calc(100% + 8px); right: 0; z-index: 40; width: 480px; max-width: calc(100vw - 32px); max-height: min(78vh, 640px); display: flex; flex-direction: column; background: var(--white); border: 1px solid var(--line); border-radius: var(--r-lg); box-shadow: var(--shadow); overflow: hidden; transform-origin: top right; }
    /* UI review FE-16 (3 Dec 2026): the panel grows from the bell (160ms) and leaves a little faster (120ms). */
    .panel.opening { animation: bell-in 160ms cubic-bezier(0.23, 1, 0.32, 1); }
    .panel.closing { animation: bell-out 120ms cubic-bezier(0.23, 1, 0.32, 1) forwards; pointer-events: none; }
    @keyframes bell-in { from { opacity: 0; transform: scale(0.97); } to { opacity: 1; transform: none; } }
    @keyframes bell-out { from { opacity: 1; transform: none; } to { opacity: 0; transform: scale(0.97); } }
    @keyframes bell-fade-in { from { opacity: 0; } to { opacity: 1; } }
    @keyframes bell-fade-out { from { opacity: 1; } to { opacity: 0; } }
    @media (prefers-reduced-motion: reduce) {
      .panel.opening { animation-name: bell-fade-in; }
      .panel.closing { animation-name: bell-fade-out; }
    }
    header { display: flex; align-items: baseline; gap: var(--s-2); padding: var(--s-3) var(--s-3) var(--s-2); }
    h2 { margin: 0; font-size: var(--fs-md); font-weight: 600; }
    .linkish { margin-left: auto; border: 0; background: none; padding: 0; color: var(--brand-700); font-size: var(--fs-xs); font-weight: 500; cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
    .filters { flex-wrap: wrap; gap: var(--s-2); padding: 0 var(--s-3) var(--s-2); border-bottom: 1px solid var(--line); }
    .seg { display: flex; gap: var(--s-0); padding: var(--s-0); border: 1px solid var(--line); border-radius: var(--r-md); }
    .seg button { min-height: var(--ctl-sm); padding: 0 calc(var(--s-1) + var(--s-0)); border: 0; border-radius: var(--r-sm); background: none; color: var(--slate); font-size: var(--fs-xs); font-weight: 500; white-space: nowrap; cursor: pointer; }
    .seg button.on { background: var(--brand); color: var(--white); }
    /* The right side keeps room for the chevron, so it never covers the word (D23, 25 Dec 2026). */
    .filters .fl select { --chev-x: var(--s-2); min-height: var(--ctl-sm); padding: 0 calc(var(--s-2) + var(--s-4)) 0 var(--s-2); font-size: var(--fs-xs); }
    .filters .chk { font-size: var(--fs-xs); }
    .list { overflow-y: auto; padding: 0 var(--s-2) var(--s-2); }
    h3 { margin: 0; padding: var(--s-2) var(--s-2) var(--s-1); font-size: var(--fs-xs); font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
    ul { list-style: none; margin: 0; padding: 0; }
    .row { width: 100%; display: flex; gap: var(--s-3); align-items: flex-start; text-align: left; padding: var(--s-2); border: 0; border-radius: var(--r-md); background: none; color: var(--ink); font: inherit; }
    button.row { cursor: pointer; }
    button.row:hover, button.row:focus-visible { background: var(--brand-50); }
    .row.new { background: var(--brand-wash); }
    .ic { flex: none; width: 32px; height: 32px; border-radius: 50%; background: var(--brand-50); color: var(--brand); display: flex; align-items: center; justify-content: center; }
    .ic.sys { background: var(--processing-50); color: var(--processing-700); }
    .txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    .txt small { color: var(--muted); font-size: var(--fs-xs); }
    .txt b { font-weight: 600; }
    .go { color: var(--brand-700); font-weight: 500; }
    .dot { flex: none; width: 8px; height: 8px; margin-top: var(--s-2); border-radius: 50%; background: var(--rose); }
    .note { margin: 0; padding: var(--s-3); }
    .err { color: var(--rose); }
    footer { padding: var(--s-2) var(--s-3) var(--s-3); border-top: 1px solid var(--line); display: flex; flex-wrap: wrap; gap: var(--s-2); justify-content: flex-end; }
    footer .btn { min-height: var(--ctl-sm); }
    @media (max-width: 600px) { .panel { position: fixed; top: var(--s-8); left: var(--s-4); right: var(--s-4); width: auto; max-width: none; } }
  `,
  ],
})
export class NotificationBell {
  private readonly access = inject(AccessService);
  private readonly api = inject(ApiClient);
  private readonly data = inject(PageData);
  protected readonly notices = inject(StaffNoticesApi);
  private readonly router = inject(Router);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url),
      startWith(this.router.url),
    ),
  );

  protected readonly open = signal(false);
  protected readonly loaded = signal(false);
  private readonly workError = signal('');
  private readonly serverItems = signal<BellItem[]>([]);
  /** How many records wait when that is more than the server lists (it leaves out the newest); 0 when they are all here. */
  protected readonly tooMany = signal(0);
  private readonly seen = signal<Set<string>>(new Set());
  protected readonly newAtOpen = signal<Set<string>>(new Set());
  private asked = 0;
  private gone = false;
  private readonly timer =
    this.access.mode === 'api' && typeof window !== 'undefined' ? setInterval(() => void this.load(true), 60_000) : null;

  protected readonly views = VIEWS;
  readonly view = signal<BellView>('all');
  /** The kind chosen in All and Needs action (its label); empty for all. */
  readonly kind = signal('');
  /** The category group chosen in System; empty for all. */
  readonly group = signal('');
  readonly unreadOnly = signal(false);
  protected readonly feed = new NoticeFeed(this.notices, 20);
  protected readonly missing = MISSING_FEED;
  protected readonly labelOf = (n: StaffNotice) => CATEGORY_LABEL[n.category];
  protected readonly iconOf = (n: StaffNotice) => CATEGORY_ICON[n.category];
  protected readonly kindOf = kindOf;
  protected readonly ago = ago;

  /**
   * Live test (19 Dec 2026): every signed-in staff member has the bell, for their own system notices ("Your access
   * changed", announcements). The records waiting for them, and the way to My work queue, are only for people who can
   * open My work queue: the server refuses its list to anyone else, so it is not asked for.
   */
  protected readonly canQueue = computed(() => canOpenSub(this.access.current(), 'dashboard', 'my-work-queue'));
  /** The view the panel shows: the one chosen, or System for someone without My work queue. */
  protected readonly shownView = computed<BellView>(() => (this.canQueue() ? this.view() : 'system'));

  protected readonly items = computed<BellItem[]>(() => {
    if (!this.canQueue()) return [];
    if (this.access.mode === 'api') return this.serverItems();
    const now = Date.now();
    return this.data
      .workQueue()
      .filter((w) => w.canAct)
      .map((w) => bellItem(cardFromLocal(w, now), false));
  });
  /** Records I have not seen yet (never opened the panel in this browser: everything waiting is new). */
  protected readonly fresh = computed(() => {
    const seen = this.seen();
    return this.items().filter((n) => !wasSeen(seen, n)).length;
  });
  private readonly unreadNotices = computed(() => (this.notices.missing() ? 0 : (this.notices.summary()?.unread ?? 0)));
  /** The red count: records not seen, and notices not read. */
  /**
   * The red count and the panel's "N new" (UI review FE-08: one number for both). Records are marked seen when the
   * panel closes, so the number stays the same while it is open, and falls only as the person reads.
   */
  protected readonly count = computed(() => this.fresh() + this.unreadNotices());

  protected readonly kinds = computed(() => kindCounts(this.items()));
  protected readonly groups = computed(() => {
    const counts = this.notices.summary()?.counts;
    return NOTICE_GROUPS.map((g) => ({ ...g, n: counts ? g.cats.reduce((a, c) => a + counts[c], 0) : 0 }));
  });
  /** Changes only when the notices asked for change (All and Needs action ask for the same). */
  private readonly noticeFilter = computed(
    () => ({
      cats: this.shownView() === 'system' ? (NOTICE_GROUPS.find((g) => g.key === this.group())?.cats ?? null) : null,
      unread: this.unreadOnly(),
      q: '',
      since: null,
    }),
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );

  /** Everything that matches the chosen view and filters, newest first. */
  private readonly matching = computed<Row[]>(() => {
    const view = this.shownView(),
      kind = this.kind(),
      unread = this.unreadOnly();
    const work: Row[] =
      view === 'system'
        ? []
        : this.items()
            .filter((i) => (!kind || kindOf(i.kind).label === kind) && (!unread || this.newAtOpen().has(i.key)))
            .map((item) => ({ type: 'work', key: 'w:' + item.key, since: item.since, item }));
    const notes: Row[] =
      view === 'action' || (view === 'all' && kind) || this.notices.missing()
        ? []
        : groupImportNotices(this.feed.items().filter((n) => !unread || !n.read_at)).map(({ notice, all }) => ({
            type: 'notice',
            key: 'n:' + notice.id,
            since: notice.created_at,
            notice,
            all,
          }));
    return [...work, ...notes].sort((a, b) => (b.since ?? '').localeCompare(a.since ?? ''));
  });
  /** What the panel lists: the newest of them, as Today and Earlier. */
  protected readonly rows = computed(() => this.matching().slice(0, PANEL_ROWS));
  protected readonly older = computed(() => this.matching().length - this.rows().length);
  protected readonly sections = computed(() => {
    const today = manilaDay(Date.now());
    const out: { label: string; rows: Row[] }[] = [];
    for (const r of this.rows()) {
      const label = r.since && manilaDay(r.since) === today ? 'Today' : 'Earlier';
      const last = out[out.length - 1];
      if (last?.label === label) last.rows.push(r);
      else out.push({ label, rows: [r] });
    }
    return out;
  });
  protected readonly error = computed(() => {
    const view = this.shownView();
    const work = view === 'system' ? '' : this.workError();
    const sys = view === 'action' ? '' : this.feed.error();
    return work || sys;
  });
  protected readonly emptyText = computed(() => {
    if (this.unreadOnly() || this.kind() || this.group()) return 'Nothing matches these filters.';
    if (this.shownView() === 'system') return 'No system notices.';
    if (this.sakunaList())
      return 'Nothing in My work queue is waiting for you. Advisories to approve and other Sakuna work have their own list.';
    return 'Nothing is waiting for you.';
  });
  /**
   * 25 Dec 2026: the server's list has no advisories, contacts, damage reports or relief batches, so a head with an advisory
   * to approve read "Nothing is waiting for you." Whoever acts on Sakuna records is sent to the list that has them.
   */
  protected readonly sakunaList = computed(() => {
    const me = this.access.current();
    if (this.access.mode !== 'api' || this.shownView() === 'system' || this.unreadOnly() || this.kind() || this.group()) return false;
    const acts = me.superAdmin || Object.values(me.tabs['sakuna']?.items ?? {}).some((own) => own.some((a) => a !== 'View'));
    return acts && canOpenOverview(me, 'sakuna');
  });

  constructor() {
    effect(() => {
      const id = this.access.current().id;
      untracked(() => this.seen.set(readSeen(id)));
    });
    effect(() => {
      this.url();
      this.access.current();
      untracked(() => void this.load(false));
    });
    // The notices follow the System filters; local mode also follows changes made on the page.
    effect(() => {
      const f = this.noticeFilter();
      this.access.current();
      if (this.notices.sample) this.notices.changed();
      untracked(() => {
        if (this.notices.sample || this.open()) void this.feed.reset(f);
      });
    });
    // "Your access changed" came in: the menu and the pages follow at once. The notice was there within a minute, and what it
    // told of up to five minutes later, so its own link was not offered yet (26 Dec 2026).
    let told: number | null = null;
    effect(() => {
      const now = this.notices.summary()?.counts.access ?? null;
      if (now === null) return;
      if (told !== null && now > told) untracked(() => void this.access.refresh());
      told = now;
    });
    inject(DestroyRef).onDestroy(() => {
      this.gone = true;
      this.feed.stop();
      if (this.timer) clearInterval(this.timer);
    });
  }

  private async load(force: boolean) {
    if (this.access.mode !== 'api' || !this.access.signedIn()) return;
    if (!force && Date.now() - this.asked < 15_000) return;
    this.asked = Date.now();
    const notices = this.notices.missing() ? Promise.resolve() : this.feed.reset(this.noticeFilter(), true);
    if (!this.canQueue()) {
      // Only their notices: My work queue's list is not asked for (the server would refuse it).
      this.serverItems.set([]);
      this.tooMany.set(0);
      this.workError.set('');
      await notices;
      if (!this.gone) this.loaded.set(true);
      return;
    }
    try {
      const q = await this.api.get<StaffWorkQueue>('/staff/work-queue', { query: { limit: BELL_LIMIT, sort: 'newest' } });
      if (this.gone) return;
      const items = q.items
        .map(cardFromServer)
        .filter((c) => !!c.to && !c.onResident)
        .map((c) => bellItem(c, true))
        .sort((a, b) => (b.since ?? '').localeCompare(a.since ?? ''));
      this.serverItems.set(items);
      this.tooMany.set(q.total > q.items.length ? q.total : 0);
      this.workError.set('');
    } catch {
      if (!this.gone && this.open()) this.workError.set('The notifications could not be loaded. Try again in a moment.');
    } finally {
      if (!this.gone) this.loaded.set(true);
    }
  }

  private markSeen(items: BellItem[]) {
    const keys = items.map((n) => n.mark);
    writeSeen(this.access.current().id, keys);
    this.seen.set(new Set(keys));
  }

  protected toggle() {
    if (this.open()) return this.close();
    const seen = this.seen();
    this.newAtOpen.set(
      new Set(
        this.items()
          .filter((n) => !wasSeen(seen, n))
          .map((n) => n.key),
      ),
    );
    // UI review FE-08: open on Needs action when something waits for me, otherwise on All.
    this.view.set(this.items().length ? 'action' : 'all');
    this.open.set(true);
    if (this.access.mode === 'api') void this.load(true);
    else this.loaded.set(true);
  }
  close() {
    if (!this.open()) return;
    this.open.set(false);
    // What was listed has now been seen; the count keeps only the notices still unread.
    this.markSeen(this.items());
  }
  /** Escape closes the panel, or only the list open in it; the keyboard is back on the bell (25 Dec 2026). */
  protected escape(e: Event) {
    if (!this.open() || e.defaultPrevented || listHasKey(e)) return;
    e.preventDefault();
    const host: HTMLElement = this.host.nativeElement,
      within = host.contains(document.activeElement);
    this.close();
    if (within) host.querySelector<HTMLElement>('.bell')?.focus();
  }
  protected outside(e: Event) {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.close();
  }
  protected go(n: BellItem) {
    this.close();
    void this.router.navigate(n.commands, n.query ? { queryParams: n.query } : {});
  }
  /** Where a notice leads, only when the person can open it. */
  protected target(n: StaffNotice): string | null {
    return noticeLinkOpens(this.access.current(), n.link, this.notices.sample ? 'local' : 'api') ? n.link : null;
  }
  /** A notice is read when opened; it opens its link only when the person can open it. */
  protected openNotice(n: StaffNotice, all: StaffNotice[] = [n]) {
    const to = this.target(n);
    for (const x of all)
      if (!x.read_at)
        this.notices.markRead(x).then(
          (y) => this.feed.patch(y),
          () => undefined,
        );
    if (to) {
      this.close();
      void this.router.navigateByUrl(to);
    }
  }
  protected async markAll() {
    this.newAtOpen.set(new Set());
    this.markSeen(this.items());
    if (this.notices.missing() || !this.unreadNotices()) return;
    try {
      await this.notices.markAllRead();
      this.feed.allRead();
      // A read that left before this one answered would show them unread again: read once more.
      void this.feed.reset(this.noticeFilter(), true);
    } catch (e) {
      this.workError.set(
        e instanceof ApiError && e.code === 'VIEW_AS_READ_ONLY'
          ? describeError(e)
          : 'The notices could not be marked as read. Try again in a moment.',
      );
    }
  }
}
