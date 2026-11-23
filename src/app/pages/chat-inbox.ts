import { Component, DestroyRef, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canManageChats } from '../core/access';
import { StaffChatRow, chatError, chatLink, previewOf, rowTime } from '../core/chat';
import { RequestChats } from '../core/chat-api';
import { ChatSample } from '../core/chat-sample';
import { FILTER_CSS, Icon, initials } from '../core/ui';
import { Pager, pageOf } from './pager';

/** How often the inbox asks for new chats while it is open. */
export const INBOX_POLL_MS = 30_000;

/**
 * The staff chat inbox, like a shop's web chat list: one row per request that has a conversation, newest first,
 * limited to the requests the person can open (the server's list in API builds; the person's barangays and items in
 * the sample build). A row opens the request on its Chat tab, where the request itself is the conversation's context.
 * API builds also list Sakuna incident reports' chats (owner, 23 Nov 2026) for Command & response readers; such a row
 * opens the report's Chat screen. Rows of a kind the portal cannot open are left out (`RequestChats.list`).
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
        <p>Messages residents send about their Dokyu requests, Tulong applications@if (live) { and incident reports}. Open one to answer it on its Chat tab.</p>
      </div>
      <div class="wrap" style="gap: var(--s-2); align-items: center">
        <span class="pill plain on-brand">{{ live ? 'Live data' : 'Sample data' }}</span>
        @if (canSettings()) { <a class="btn light" routerLink="/chats/settings">Chat settings</a> }
      </div>
    </section>

    <section class="card stack" style="gap: var(--s-3)" aria-labelledby="inbox-h">
      <div class="wrap" style="gap: var(--s-2); align-items: center">
        <h2 id="inbox-h" style="margin-right: auto">Conversations</h2>
        <div class="wrap" style="gap: var(--s-2)" role="group" aria-label="Show">
          <button type="button" class="filter" [class.on]="filter() === 'all'" [attr.aria-pressed]="filter() === 'all'" (click)="choose('all')">All</button>
          <button type="button" class="filter" [class.on]="filter() === 'unread'" [attr.aria-pressed]="filter() === 'unread'" (click)="choose('unread')">Unread@if (unreadTotal()) { ({{ unreadTotal() }}) }</button>
        </div>
      </div>
      @if (error()) {
        <div class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></div>
      } @else if (rows() === null) {
        <p class="muted" role="status">Loading the chats…</p>
      } @else if (!rows()!.length) {
        <p class="muted">{{ filter() === 'unread' ? 'No unread messages. Every resident message has been seen.' : 'No conversations yet. A chat appears here when a resident writes about a ' + (live ? 'request or report' : 'request') + ' you can open.' }}</p>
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
        <app-pager [total]="rows()!.length" [(page)]="page" label="Pages of chats" />
      }
    </section>
  `,
  styles: `
    ${FILTER_CSS}
    .rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .row { display: flex; align-items: flex-start; gap: var(--s-3); padding: var(--s-3) var(--s-2); border-top: 1px solid var(--slate-50); text-decoration: none; color: var(--ink); border-radius: var(--r-md); }
    .row:hover { background: var(--brand-wash); }
    .avatar { flex: none; width: var(--ctl); height: var(--ctl); border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: var(--fs-xs); font-weight: 600; }
    .main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    .top { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--s-2); } .top b { font-weight: 500; }
    .what { font-size: var(--fs-sm); color: var(--slate); }
    .preview { font-size: var(--fs-sm); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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
  protected readonly unreadTotal = signal(0);
  protected readonly error = signal('');
  protected readonly page = signal(0);
  protected readonly shown = computed(() => pageOf(this.rows() ?? [], this.page()));
  private readonly injector = inject(Injector);
  /** Chat settings is linked only for someone with an office to set up (the sample build knows exactly; the server lists them on the page). */
  protected readonly canSettings = computed(() => (this.live ? canManageChats(this.access.current(), true) : this.injector.get(ChatSample).offices(this.access.current()).length > 0));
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
    this.rows.set(null);
    void this.load();
  }

  async load(quiet = false) {
    if (quiet && typeof document !== 'undefined' && document.hidden) return;
    const gen = ++this.generation;
    if (!quiet) this.error.set('');
    try {
      const r = await this.chats.list(this.filter());
      if (gen !== this.generation) return;
      this.rows.set(r.items);
      this.unreadTotal.set(r.unread_total);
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
