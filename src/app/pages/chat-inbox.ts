import { Component, DestroyRef, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, Person, canManageChats, canOpenChatKind } from '../core/access';
import { StaffChatRow, chatError, chatLink, previewOf, rowTime } from '../core/chat';
import { RequestChats } from '../core/chat-api';
import { ChatSample } from '../core/chat-sample';
import { Icon, initials } from '../core/ui';
import { Pager, pageOf } from './pager';

/** How often the inbox asks for new chats while it is open. */
const INBOX_POLL_MS = 30_000;

/** The chat types, in the order the filter shows them, with the portal's names for them. */
const CHAT_TYPES = [
  { key: 'dokyu', label: 'Dokyu', noun: 'Dokyu' },
  { key: 'tulong', label: 'Tulong', noun: 'Tulong' },
  { key: 'incident', label: 'Incident reports', noun: 'incident report' },
] as const;
export type ChatType = (typeof CHAT_TYPES)[number]['key'];

/** The chat types this person can open: a request queue's, and (API builds) incident reports for Command & response readers. */
function chatTypesFor(p: Person, live: boolean): (typeof CHAT_TYPES)[number][] {
  return CHAT_TYPES.filter((t) => canOpenChatKind(p, t.key, live));
}

/**
 * The staff chat inbox, like a shop's web chat list: one row per request that has a conversation, newest first,
 * limited to the requests the person can open (the server's list in API builds; the person's barangays and items in
 * the sample build). A row opens the request on its Chat tab, where the request itself is the conversation's context.
 * API builds also list Sakuna incident reports' chats (owner, 23 Nov 2026) for Command & response readers; such a row
 * opens the report's Chat screen. Rows of a kind the portal cannot open are left out (`RequestChats.list`).
 * Filters (owner, 23 Nov 2026): All or Unread, the type (only the types the person can open, and only when there are
 * two or more) and the office (only when the rows name two or more). The whole list is read once (the server sends it
 * in one answer) and filtered here, so every count on a filter is the rows' own unread messages.
 */
@Component({
  selector: 'app-chat-inbox',
  host: { class: 'detail' },
  imports: [RouterLink, Icon, Pager],
  template: `
    <section class="banner rise">
      <span class="chip"><app-icon name="chat" [size]="24" /></span>
      <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
        <h1>Request chats</h1>
        <p>Messages residents send about their requests.</p>
      </div>
      <div class="wrap" style="gap: var(--s-2); align-items: center">
        @if (!live) { <span class="pill plain on-brand">Sample data</span> }
        @if (canSettings()) { <a class="btn light" routerLink="/chats/settings">Chat settings</a> }
      </div>
    </section>

    <section class="card stack" style="gap: var(--s-3)" aria-labelledby="inbox-h">
      <!-- One bar per page (owner, 11 Dec 2026): Show is the bar; Type and Office are dropdowns on its row, and the pager ends it. -->
      <div class="viewrow">
        <h2 id="inbox-h" style="margin-right: auto">Conversations</h2>
        <div class="segbar" role="group" aria-label="Show">
          <button type="button" class="filter" [class.on]="filter() === 'all'" [attr.aria-pressed]="filter() === 'all'" (click)="choose('all')">All</button>
          <button type="button" class="filter" [class.on]="filter() === 'unread'" [attr.aria-pressed]="filter() === 'unread'" (click)="choose('unread')">Unread@if (unreadTotal()) { ({{ unreadTotal() }}) }</button>
        </div>
        @if (kinds().length > 1 || offices().length > 1 || visible().length > 10) {
          <div class="vfields">
            @if (kinds().length > 1) {
              <label class="vfield"><span>Type</span>
                <select aria-label="Type" (change)="pickKind($any($event.target).value)">
                  <option value="" [selected]="!kind()">All types</option>
                  @for (k of kinds(); track k.key) { <option [value]="k.key" [selected]="kind() === k.key">{{ k.label }}@if (unreadOf(k.key, office())) { ({{ unreadOf(k.key, office()) }}) }</option> }
                </select>
              </label>
            }
            @if (offices().length > 1) {
              <label class="vfield"><span>Office</span>
                <select aria-label="Office" (change)="pickOffice($any($event.target).value)">
                  <option value="" [selected]="!office()">All offices</option>
                  @for (o of offices(); track o) { <option [value]="o" [selected]="o === office()">{{ o }}@if (unreadOf(kind(), o)) { ({{ unreadOf(kind(), o) }} unread) }</option> }
                </select>
              </label>
            }
            <app-pager [total]="visible().length" [(page)]="page" label="Pages of chats" />
          </div>
        }
      </div>
      @if (error()) {
        <div class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></div>
      } @else if (rows() === null) {
        <p class="muted" role="status">Loading the chats…</p>
      } @else if (!visible().length) {
        @if (narrowed()) {
          <div class="stack empty" style="gap: var(--s-2); align-items: flex-start">
            <p class="muted">{{ emptyText() }}</p>
            <button type="button" class="btn small" (click)="clearFilters()">Show all chats</button>
          </div>
        } @else {
          <p class="muted">{{ filter() === 'unread' ? 'No unread messages. Every resident message has been seen.' : 'No conversations yet. A chat appears here when a resident writes about a ' + (live ? 'request or report' : 'request') + ' you can open.' }}</p>
        }
      } @else {
        <ul class="rows">
          @for (r of shown().rows; track r.kind + r.request_id) {
            <li>
              <a class="row" [class.unread]="r.unread_count > 0" [routerLink]="link(r).commands" [queryParams]="link(r).query">
                <span class="avatar tone-brand-soft" aria-hidden="true">{{ initials(r.applicant_label) }}</span>
                <span class="main">
                  <span class="top"><b>{{ r.applicant_label }}</b><span class="muted">{{ r.reference }} · Brgy. {{ r.barangay }}</span></span>
                  <span class="what">@if (r.kind === 'incident') { Incident report: }{{ r.type_name }} · {{ r.office_name }}</span>
                  <span class="preview">{{ preview(r) }}</span>
                </span>
                <span class="side">
                  <span class="muted">{{ when(r) }}</span>
                  @if (r.unread_count) { <span class="badge" [attr.aria-label]="r.unread_count + ' unread'">{{ r.unread_count }}</span> }
                  @if (!r.state.open) { <span class="pill tone-slate">Closed</span> }
                </span>
              </a>
            </li>
          }
        </ul>
      }
    </section>
  `,
  styles: `
    .vfield { max-width: 100%; } .vfield select { min-width: 0; text-overflow: ellipsis; }
    .rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .row { display: flex; align-items: flex-start; gap: var(--s-3); padding: var(--s-3) var(--s-2); border-top: 1px solid var(--slate-50); text-decoration: none; color: var(--ink); border-radius: var(--r-md); }
    .row:hover { background: var(--brand-wash); }
    .avatar { flex: none; width: var(--ctl); height: var(--ctl); border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: var(--fs-xs); font-weight: 600; }
    .main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    .top { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--s-2); } .top b { font-weight: 500; }
    .what { font-size: var(--fs-sm); color: var(--slate); }
    .preview { font-size: var(--fs-sm); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    /* On a wide screen the message stands beside who wrote it, not under it, so a row uses its whole width. */
    @media (min-width: 1000px) { .main { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: var(--s-0) var(--s-5); } .preview { grid-column: 2; grid-row: 1 / span 2; align-self: center; white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; } }
    .unread .preview { color: var(--ink); font-weight: 500; }
    .side { flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: var(--s-1); }
    .badge { min-width: var(--s-6); height: var(--s-6); padding: 0 var(--s-2); border-radius: var(--r-pill); background: var(--gold); color: var(--ink); font-size: var(--fs-xs); font-weight: 600; display: inline-flex; align-items: center; justify-content: center; }
  `,
})
export class ChatInbox {
  private readonly chats = inject(RequestChats);
  private readonly access = inject(AccessService);
  protected readonly live = this.chats.live;
  protected readonly filter = signal<'all' | 'unread'>('all');
  protected readonly rows = signal<StaffChatRow[] | null>(null);
  protected readonly error = signal('');
  protected readonly page = signal(0);
  private readonly kindChoice = signal<ChatType | ''>('');
  protected readonly officeChoice = signal('');
  /** The type filter's chips: the types this person can open. */
  protected readonly kinds = computed(() => chatTypesFor(this.access.current(), this.live));
  /** The chosen type, while the person can open it and there is a choice to make. */
  protected readonly kind = computed(() =>
    this.kinds().length > 1 && this.kinds().some((k) => k.key === this.kindChoice()) ? this.kindChoice() : '',
  );
  /** The offices the rows name, for the office filter (shown with two or more). */
  protected readonly offices = computed(() => [...new Set((this.rows() ?? []).map((r) => r.office_name).filter(Boolean))].sort());
  /** The chosen office, while the rows still name it. */
  protected readonly office = computed(() => (this.offices().includes(this.officeChoice()) ? this.officeChoice() : ''));
  /** Rows of the chosen type and office (either may be all). */
  private readonly matching = computed(() =>
    (this.rows() ?? []).filter((r) => (!this.kind() || r.kind === this.kind()) && (!this.office() || r.office_name === this.office())),
  );
  protected readonly visible = computed(() =>
    this.filter() === 'unread' ? this.matching().filter((r) => r.unread_count > 0) : this.matching(),
  );
  protected readonly unreadTotal = computed(() => this.matching().reduce((n, r) => n + (r.unread_count || 0), 0));
  protected readonly narrowed = computed(() => !!this.kind() || !!this.office());
  protected readonly shown = computed(() => pageOf(this.visible(), this.page()));
  /** "No unread incident report chats for Municipal Disaster Risk Reduction Management Office." */
  protected readonly emptyText = computed(() => {
    const noun = CHAT_TYPES.find((t) => t.key === this.kind())?.noun;
    return (
      'No ' +
      (this.filter() === 'unread' ? 'unread ' : '') +
      (noun ? noun + ' ' : '') +
      'chats' +
      (this.office() ? ' for ' + this.office() : '') +
      '.'
    );
  });
  private readonly injector = inject(Injector);
  /** Chat settings is linked only for someone with an office to set up (the sample build knows exactly; the server lists them on the page). */
  protected readonly canSettings = computed(() =>
    this.live ? canManageChats(this.access.current(), true) : this.injector.get(ChatSample).offices(this.access.current()).length > 0,
  );
  private generation = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.generation++;
      if (this.timer) clearInterval(this.timer);
    });
    // The person (view-as) and their barangay filter decide what is listed.
    effect(() => {
      this.access.current();
      this.access.scopeFilter();
      untracked(() => void this.load());
    });
    if (typeof window !== 'undefined') this.timer = setInterval(() => void this.load(true), INBOX_POLL_MS);
  }

  protected choose(f: 'all' | 'unread') {
    if (f === this.filter()) return;
    this.filter.set(f);
    this.page.set(0);
  }

  protected pickKind(k: ChatType | '') {
    this.kindChoice.set(k);
    this.page.set(0);
  }

  protected pickOffice(o: string) {
    this.officeChoice.set(o);
    this.page.set(0);
  }

  protected clearFilters() {
    this.kindChoice.set('');
    this.officeChoice.set('');
    this.page.set(0);
  }

  /** Unread messages in the rows of a type and an office (either may be all), for the counts on the filters. */
  protected unreadOf(kind: string, office: string): number {
    return (this.rows() ?? [])
      .filter((r) => (!kind || r.kind === kind) && (!office || r.office_name === office))
      .reduce((n, r) => n + (r.unread_count || 0), 0);
  }

  async load(quiet = false) {
    if (quiet && typeof document !== 'undefined' && document.hidden) return;
    const gen = ++this.generation;
    if (!quiet) this.error.set('');
    try {
      // Always the whole list: the filters work on it here, so their counts are the rows' own.
      const r = await this.chats.list('all');
      if (gen !== this.generation) return;
      this.rows.set(r.items);
      this.error.set('');
    } catch (e) {
      if (gen !== this.generation || quiet) return;
      this.error.set(chatError(e));
    }
  }

  protected link(r: StaffChatRow) {
    return chatLink(r.kind, r.reference, r.request_id);
  }
  protected preview(r: StaffChatRow) {
    return previewOf(r.last_message);
  }
  protected when(r: StaffChatRow) {
    return r.last_message ? rowTime(r.last_message.at) : '';
  }
  protected initials = initials;
}
