import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink, UrlTree } from '@angular/router';
import { AccessService } from '../core/access';
import { describeError } from '../core/api-client';
import { dayLabel, manilaMidnight, timeOfDay } from '../core/dates';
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
import { Toasts } from '../core/toast';
import { Icon, ROW_FILTER_CSS } from '../core/ui';

const clock = (iso: string) => timeOfDay(iso);
const TONE = { info: 'tone-blue', success: 'tone-green', warning: 'tone-rose' } as const;

type Range = '7d' | 'today' | '30d' | 'all';

/**
 * My work queue › System notices (owner, 27 Nov 2026): one filter row (search, Category, Date, Unread only, Mark
 * all as read), the notices grouped by day, each with its link when the person can open it, and Load more.
 */
@Component({
  selector: 'app-system-notices',
  imports: [RouterLink, Icon],
  template: `
    @if (svc.missing()) {
      <p class="note calm" role="status">{{ missingText }}</p>
    } @else {
      <div class="filters" role="group" aria-label="Filter system notices">
        <label class="srch"><app-icon name="search" [size]="16" /><input type="search" placeholder="Search notices" aria-label="Search notices" [value]="typed()" (input)="type($any($event.target).value)" /></label>
        <label class="fl">Category
          <select (change)="group.set($any($event.target).value)">
            <option value="" [selected]="!group()">All categories@if (unread()) { ({{ unread() }}) }</option>
            @for (g of groups(); track g.key) { <option [value]="g.key" [selected]="group() === g.key">{{ g.label }}@if (g.n) { ({{ g.n }}) }</option> }
          </select>
        </label>
        <label class="fl">Date
          <select (change)="range.set($any($event.target).value)">
            <option value="7d" [selected]="range() === '7d'">Last 7 days</option>
            <option value="today" [selected]="range() === 'today'">Today</option>
            <option value="30d" [selected]="range() === '30d'">Last 30 days</option>
            <option value="all" [selected]="range() === 'all'">All</option>
          </select>
        </label>
        <label class="chk"><input type="checkbox" [checked]="unreadOnly()" (change)="unreadOnly.set($any($event.target).checked)" />Unread only</label>
        <button type="button" class="linkish" (click)="markAll()" [disabled]="!unread() || busy()">Mark all as read</button>
      </div>
      @if (error()) { <p class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" (click)="reload()">Try again</button></p> }
      @if (days().length) {
        <div class="list">
          @for (d of days(); track d.label) {
            <h3 class="day">{{ d.label }}</h3>
            <ul>
              @for (n of d.items; track n.id) {
                <li class="notice" [class.unread]="!n.read_at">
                  <span class="ic" [class]="'ic ' + tone[n.level]"><app-icon [name]="icon[n.category]" [size]="16" /></span>
                  <span class="txt"><small>{{ label[n.category] }} · {{ clock(n.created_at) }}</small><b>{{ n.title }}</b>@if (n.detail) { <small>{{ n.detail }}</small> }</span>
                  @if (!n.read_at) { <span class="pill plain tone-rose">New</span> }
                  @if (target(n); as to) {
                    <a class="btn small" [routerLink]="to" (click)="opened(n)">{{ n.link_label || 'Open' }}</a>
                  } @else if (!n.read_at) {
                    <button type="button" class="btn small" (click)="read(n)">Mark as read</button>
                  }
                </li>
              }
            </ul>
          }
        </div>
        @if (feed.more()) { <button type="button" class="btn small more" (click)="feed.loadMore()" [disabled]="feed.loading()">Load more</button> }
      } @else if (feed.loaded() && !feed.loading() && !error()) {
        <!-- Owner (18 Dec 2026): an empty list keeps a card, with the bell and a line, like the empty work lanes. -->
        <div class="nil" role="status"><span class="ic"><app-icon name="bell" [size]="22" /></span><strong>No new notices</strong>
          <span class="hint">{{ narrowed() ? 'No notices match these filters.' : 'Nothing in this time. New notices show here.' }}</span>
          @if (narrowed()) { <button type="button" class="btn small" (click)="clear()">Clear filters</button> }</div>
      } @else if (feed.loading()) {
        <p role="status" class="muted">Loading notices…</p>
      }
    }
  `,
  styles: [
    ROW_FILTER_CSS,
    `:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}
    .linkish{margin-left:auto;border:0;background:none;padding:0 var(--s-1);min-height:var(--ctl-sm);color:var(--brand-700);font-size:var(--fs-sm);font-weight:500;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
    .linkish:disabled{color:var(--muted);cursor:default;text-decoration:none}
    .list{display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--white);box-shadow:var(--shadow-sm)}
    .day{margin:0;padding:var(--s-2) var(--s-4);background:var(--brand-wash);font-size:var(--fs-xs);font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--muted)}
    ul{list-style:none;margin:0;padding:0}
    .notice{display:flex;align-items:center;gap:var(--s-3);padding:var(--s-3) var(--s-4);border-bottom:1px solid var(--line)}
    /* No dead space (Ella, 27 Dec 2026): on a wide window the notices stand two in a row; the last of an odd number takes the whole row. */
    @media(min-width:1101px){.list ul{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}.notice:nth-child(odd):not(:last-child){border-right:1px solid var(--line)}.notice:nth-child(odd):last-child{grid-column:1/-1}}
    .notice.unread{background:var(--brand-wash)}
    .ic{flex:none;width:var(--ctl-sm);height:var(--ctl-sm);border-radius:50%;display:flex;align-items:center;justify-content:center}
    .txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:var(--s-0)}
    .txt small{font-size:var(--fs-xs);color:var(--muted)}
    .txt b{font-weight:500;font-size:var(--fs-sm)}
    .notice .btn{flex:none}
    .more{align-self:center}
    .nil{display:flex;flex-direction:column;align-items:center;gap:var(--s-2);padding:var(--s-4) var(--s-3);text-align:center;border-radius:var(--r-md);background:var(--white);border:1px solid var(--line)}
    .nil .ic{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--slate-50);color:var(--brand-700)}
    .nil strong{font-size:var(--fs-sm);font-weight:600}
    .nil .hint{font-size:var(--fs-xs);color:var(--muted)}
    .calm{margin:0;padding:var(--s-3) var(--s-4);border-radius:var(--r-md);background:var(--white);border:1px solid var(--line);color:var(--text)}
    .bad{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s-2);color:var(--rose)}
    @media (max-width:640px){.notice{flex-wrap:wrap}.notice .btn{margin-left:calc(var(--ctl-sm) + var(--s-3))}}`,
  ],
})
export class SystemNotices {
  protected readonly svc = inject(StaffNoticesApi);
  private readonly access = inject(AccessService);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  protected readonly feed = new NoticeFeed(this.svc, 30);
  protected readonly missingText = MISSING_FEED;

  /** What is typed; the search runs a moment after typing stops. */
  protected readonly typed = signal('');
  private readonly q = signal('');
  private timer: ReturnType<typeof setTimeout> | null = null;
  protected readonly group = signal('');
  protected readonly range = signal<Range>('7d');
  protected readonly unreadOnly = signal(false);
  protected readonly busy = signal(false);
  private readonly actionError = signal('');
  protected readonly error = computed(() => this.actionError() || this.feed.error());

  protected readonly unread = computed(() => this.svc.summary()?.unread ?? 0);
  protected readonly groups = computed(() => {
    const counts = this.svc.summary()?.counts;
    return NOTICE_GROUPS.map((g) => ({ ...g, n: counts ? g.cats.reduce((a, c) => a + counts[c], 0) : 0 }));
  });
  /** Search, Category or Unread only is on: the date alone (Last 7 days by default) is not a filter to clear. */
  protected readonly narrowed = computed(() => !!(this.q() || this.group() || this.unreadOnly()));
  protected readonly days = computed(() => {
    const out: { label: string; items: StaffNotice[] }[] = [];
    for (const n of this.feed.items()) {
      const label = dayLabel(n.created_at);
      const last = out[out.length - 1];
      if (last?.label === label) last.items.push(n);
      else out.push({ label, items: [n] });
    }
    return out;
  });

  protected readonly label = CATEGORY_LABEL;
  protected readonly icon = CATEGORY_ICON;
  protected readonly tone = TONE;
  protected readonly clock = clock;

  constructor() {
    effect(() => {
      this.access.current();
      const f = this.filter();
      untracked(() => {
        this.actionError.set('');
        void this.feed.reset(f);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.feed.stop();
      if (this.timer) clearTimeout(this.timer);
    });
  }

  private since(r: Range): string | null {
    if (r === 'all') return null;
    if (r === 'today') return manilaMidnight();
    return new Date(Date.now() - (r === '7d' ? 7 : 30) * 86_400_000).toISOString();
  }
  protected type(v: string) {
    this.typed.set(v);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.q.set(v.trim()), 300);
  }
  protected clear() {
    this.typed.set('');
    this.q.set('');
    this.group.set('');
    this.unreadOnly.set(false);
    this.range.set('all');
  }
  private filter() {
    return {
      cats: NOTICE_GROUPS.find((g) => g.key === this.group())?.cats ?? null,
      unread: this.unreadOnly(),
      q: this.q(),
      since: this.since(this.range()),
    };
  }
  protected reload() {
    this.actionError.set('');
    void this.feed.reset(untracked(() => this.filter()));
  }

  /** The link, only when the person can open where it leads. */
  protected target(n: StaffNotice): UrlTree | null {
    return noticeLinkOpens(this.access.current(), n.link, this.svc.sample ? 'local' : 'api') ? this.router.parseUrl(n.link!) : null;
  }
  /** Opening a notice's link marks it read too. */
  protected opened(n: StaffNotice) {
    if (!n.read_at)
      this.svc.markRead(n).then(
        (x) => this.feed.patch(x),
        () => undefined,
      );
  }
  protected async read(n: StaffNotice) {
    try {
      this.feed.patch(await this.svc.markRead(n));
    } catch (e) {
      this.actionError.set(describeError(e));
    }
  }
  protected async markAll() {
    this.busy.set(true);
    try {
      const n = await this.svc.markAllRead();
      this.feed.allRead();
      this.toasts.success(n === 1 ? '1 notice marked as read.' : n + ' notices marked as read.');
    } catch (e) {
      this.actionError.set(describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
}
