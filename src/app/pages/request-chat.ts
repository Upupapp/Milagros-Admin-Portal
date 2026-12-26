import { Component, DestroyRef, ElementRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canReplyChat } from '../core/access';
import { ApiError } from '../core/api-client';
import {
  BODY_MAX,
  ChatMessage,
  ChatPhoto,
  ChatState,
  INCIDENT_KIND,
  MESSAGE_LABELS,
  POLL_MS,
  QuickReply,
  StaffChatThread,
  byDay,
  chatError,
  chatTime,
  isRetryable,
  mergeMessages,
  newClientUuid,
} from '../core/chat';
import { RequestChats } from '../core/chat-api';
import { SAMPLE_PHOTO } from '../core/chat-sample';
import { ContentImages } from '../core/content-image';
import { FilesApi, fileProblem } from '../core/files-api';
import { Icon } from '../core/ui';
import { fmtDate } from '../core/dates';

/** A message the person typed that is on its way, or that did not get through (sent again with the same key). */
interface Pending {
  client_uuid: string;
  body: string;
  file_id?: string;
  state: 'sending' | 'failed';
  error: string;
}

/**
 * One photo in the chat. The resident's photo is private: its bytes are fetched through a fresh short-lived link
 * (`FilesApi.bytes`, as for requirement files) and held in memory only. In the sample-data build there is no file:
 * a drawn placeholder stands in for it.
 */
@Component({
  selector: 'app-chat-photo',
  imports: [Icon],
  template: `
    @if (sample()) {
      <button type="button" class="thumb" (click)="opened.set(true)" [attr.aria-label]="'Open the photo from ' + who()">
        <svg class="art" viewBox="0 0 160 120" aria-hidden="true"><rect class="paper" x="22" y="12" width="116" height="96" rx="6" /><rect class="line" x="36" y="30" width="70" height="7" rx="3" /><rect class="line" x="36" y="46" width="88" height="5" rx="2" /><rect class="line" x="36" y="58" width="80" height="5" rx="2" /><rect class="line" x="36" y="70" width="60" height="5" rx="2" /><circle class="seal" cx="112" cy="90" r="10" /></svg>
        <span class="cap">Sample photo</span>
      </button>
    } @else if (src()) {
      <button type="button" class="thumb" (click)="opened.set(true)" [attr.aria-label]="'Open the photo from ' + who()"><img [src]="src()" [alt]="'Photo from ' + who()" /></button>
    } @else if (problem()) {
      <p class="bad" role="alert">{{ problem() }} <button type="button" class="btn small" (click)="load()">Try again</button></p>
    } @else {
      <p class="muted" role="status">Loading the photo…</p>
    }
    @if (opened()) {
      <div class="scrim" (click)="opened.set(false)"></div>
      <div class="viewer" role="dialog" aria-modal="true" [attr.aria-label]="'Photo from ' + who()">
        @if (sample()) {
          <svg class="art big" viewBox="0 0 160 120" aria-hidden="true"><rect class="paper" x="22" y="12" width="116" height="96" rx="6" /><rect class="line" x="36" y="30" width="70" height="7" rx="3" /><rect class="line" x="36" y="46" width="88" height="5" rx="2" /><rect class="line" x="36" y="58" width="80" height="5" rx="2" /><rect class="line" x="36" y="70" width="60" height="5" rx="2" /><circle class="seal" cx="112" cy="90" r="10" /></svg>
          <p class="muted">Sample data: there is no real photo to open.</p>
        } @else { <img [src]="src()" [alt]="'Photo from ' + who()" /> }
        <button type="button" class="btn" (click)="opened.set(false)"><app-icon name="x" [size]="16" />Close</button>
      </div>
    }
  `,
  host: { '(document:keydown.escape)': 'opened.set(false)' },
  styles: `
    :host { display: block; }
    .thumb { display: block; padding: 0; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); overflow: hidden; cursor: zoom-in; width: 180px; max-width: 100%; }
    .thumb img { display: block; width: 100%; height: auto; max-height: 180px; object-fit: cover; }
    .thumb .cap { display: block; padding: var(--s-1) var(--s-2); font-size: var(--fs-xs); color: var(--muted); text-align: left; }
    .art { display: block; width: 100%; height: auto; background: var(--slate-50); }
    .art .paper { fill: var(--white); stroke: var(--line); } .art .line { fill: var(--line); } .art .seal { fill: var(--brand-100); stroke: var(--brand-300); }
    .bad { font-size: var(--fs-sm); color: var(--rose); }
    .scrim { position: fixed; inset: 0; z-index: 60; background: var(--brand-veil); }
    .viewer { position: fixed; z-index: 61; top: 50%; left: 50%; transform: translate(-50%, -50%); width: min(720px, calc(100vw - var(--s-7))); max-height: calc(100vh - var(--s-7)); overflow: auto; padding: var(--s-4); border-radius: var(--r-lg); background: var(--white); box-shadow: var(--shadow); display: flex; flex-direction: column; gap: var(--s-3); align-items: flex-start; }
    .viewer img, .viewer .big { width: 100%; height: auto; border-radius: var(--r-md); }
  `,
})
class ChatPhotoView {
  readonly photo = input.required<ChatPhoto>();
  readonly who = input('the resident');
  private readonly files = inject(FilesApi);
  private readonly images = inject(ContentImages);
  protected readonly sample = computed(() => this.photo().file_id.startsWith(SAMPLE_PHOTO));
  protected readonly src = signal('');
  protected readonly problem = signal('');
  protected readonly opened = signal(false);
  private url = '';
  private abort: AbortController | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.abort?.abort();
      if (this.url) URL.revokeObjectURL(this.url);
    });
    effect(() => {
      if (!this.sample()) untracked(() => void this.load());
    });
  }

  protected async load() {
    this.problem.set('');
    this.abort?.abort();
    const abort = (this.abort = new AbortController());
    const p = this.photo();
    try {
      const blob = await this.files.bytes(p.file_id, abort.signal);
      if (abort.signal.aborted) return;
      if (this.url) URL.revokeObjectURL(this.url);
      this.url = URL.createObjectURL(blob);
      this.src.set(this.url);
    } catch (e) {
      if (abort.signal.aborted) return;
      // The message's own link, when the server sent one, before giving up.
      if (p.url && !(e instanceof ApiError && e.status === 403)) this.src.set(this.images.resolve(p.url));
      else this.problem.set(fileProblem(e));
    }
  }
}

/**
 * A request's chat with its resident, on the request's own page (the Chat tab). The request card above it is the
 * conversation's context, as an order is in a shop chat. Reading needs the request itself; replying needs a working
 * action on its item. It asks for new messages every 10 seconds while it is open. The same chat serves a Sakuna
 * incident report (`kind` `incident`, on the report's Chat screen in Command & response): replying there needs Respond,
 * it says the chat is not an emergency line, and a report with no resident account (`noResident`) has no chat at all.
 */
@Component({
  selector: 'app-request-chat',
  imports: [Icon, RouterLink, ChatPhotoView],
  template: `
    @if (noResident()) {
      <p class="muted">There is no resident to chat with: staff filed this report for a hotline call or walk-in, so it has no resident account in the app.</p>
    } @else if (!thread()) {
      @if (error()) { <div class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></div> }
      @else { <p class="muted" role="status">Loading the chat…</p> }
    } @else {
      @let t = thread()!;
      <div class="chat" aria-label="Chat with the resident">
        @if (incident()) {
          <p class="note warn sos" role="note"><app-icon name="phone" [size]="16" /><span><b>For emergencies call 911.</b> This chat is for following up the report with the office, not an emergency line, and replies can take time.</span></p>
        }
        @if (!state().open) {
          <div class="note closed" role="status"><b>This chat is closed.</b> The {{ noun() }} was closed more than 30 days ago, so neither the office nor the resident can send messages. The conversation stays here to read.</div>
        } @else if (state().closes_at) {
          <p class="muted">This chat closes on {{ date(state().closes_at) }}, 30 days after the {{ noun() }} was closed. After that it can only be read.</p>
        }
        <div class="log" #log role="log" aria-live="polite" [attr.aria-label]="'Messages about ' + t.request.reference">
          @for (d of days(); track d.day) {
            <p class="day"><span>{{ d.label }}</span></p>
            @for (m of d.messages; track m.id) {
              <div class="msg" [class.mine]="m.from !== 'resident'" [class.auto]="m.from === 'auto'">
                <span class="who">@if (m.from === 'auto') { <app-icon name="clock" [size]="12" /> }{{ m.from === 'resident' ? m.author_label || 'Resident' : m.author_label }}</span>
                <div class="bubble">
                  @if (m.photo) { <app-chat-photo [photo]="m.photo" [who]="m.from === 'resident' ? (m.author_label || 'the resident') : m.author_label" /> }
                  @if (m.body) { <p>{{ m.body }}</p> }
                </div>
                <span class="meta">{{ time(m.at) }}@if (m.id === readMark()) { · <b>Read</b> }</span>
              </div>
            }
          }
          @for (p of pending(); track p.client_uuid) {
            <div class="msg mine pending">
              <span class="who">{{ me() }}</span>
              <div class="bubble">@if (p.file_id) { <p class="muted">Photo</p> }@if (p.body) { <p>{{ p.body }}</p> }</div>
              @if (p.state === 'sending') { <span class="meta" role="status">Sending…</span> }
              @else {
                <span class="meta bad" role="alert">Not sent. {{ p.error }} <button type="button" class="btn small" (click)="retry(p)">Try again</button> <button type="button" class="btn small" (click)="discard(p)">Remove</button></span>
              }
            </div>
          }
          @if (!messages().length && !pending().length) { <p class="muted empty">No messages yet. The resident can write to the office from this {{ noun() }} in the app.</p> }
        </div>

        @if (problem()) { <div class="note bad" role="alert">{{ problem() }}</div> }

        @if (state().open) {
          @if (canReply()) {
            <div class="composer">
              @if (picker()) {
                <div class="picker" role="dialog" aria-label="Quick replies">
                  <div class="wrap head"><b>Quick replies</b><span class="muted">{{ t.request.office_name }}</span><button type="button" class="btn small" (click)="picker.set(false)">Close</button></div>
                  @if (repliesError()) { <p class="bad" role="alert">{{ repliesError() }}</p> }
                  @else if (replies() === null) { <p class="muted" role="status">Loading the quick replies…</p> }
                  @else if (!replies()!.length) {
                    <p class="muted">This office has no quick replies yet. @if (canManage()) {<a [routerLink]="['/chats/settings']" [queryParams]="{ office: t.request.office_name }">Add them in Chat settings</a>. }</p>
                  } @else {
                    <ul>
                      @for (q of replies(); track q.id) {
                        <li><button type="button" class="pick" (click)="insert(q)"><b>{{ q.title }}</b><span>{{ q.body }}</span></button></li>
                      }
                    </ul>
                    @if (canManage()) { <a class="muted" [routerLink]="['/chats/settings']" [queryParams]="{ office: t.request.office_name }">Edit this office's quick replies</a> }
                  }
                </div>
              }
              <label class="field">Reply to the resident<span class="req-mark" aria-hidden="true">*</span>
                <textarea #box rows="3" aria-required="true" [value]="draft()" (input)="draft.set($any($event.target).value)" (keydown)="key($event)" [attr.maxlength]="BODY_MAX" placeholder="Write a message. Ctrl+Enter sends it."></textarea>
              </label>
              <div class="wrap bar">
                <button type="button" class="btn small" [attr.aria-expanded]="picker()" (click)="togglePicker()"><app-icon name="copy" [size]="16" />Quick replies</button>
                @if (live) {
                  <label class="btn small file"><app-icon name="image" [size]="16" />Add a photo<input type="file" accept="image/jpeg,image/png,image/heic" (change)="photo($any($event.target))" /></label>
                }
                <span class="muted count" [class.over]="draft().length > BODY_MAX">{{ draft().trim().length }} / {{ BODY_MAX }}</span>
                <button type="button" class="btn primary" [disabled]="!ready() || uploading()" (click)="send()"><app-icon name="send" [size]="16" />{{ uploading() ? 'Uploading…' : 'Send' }}</button>
              </div>
              <p class="muted">Do not send full ID numbers. @if (incident()) { A photo here is not added to the report's evidence. } @else { A photo here does not replace a requirement. }</p>
            </div>
          } @else if (incident()) {
            <p class="muted">You can read this chat. Replying needs the Respond action on Command & response, which your access does not include.</p>
          } @else {
            <p class="muted">You can read this chat. Replying needs the Process, Approve or Release action on {{ item() }}, which your access does not include, or the service is one the municipal office handles.</p>
          }
        }
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    .chat { display: flex; flex-direction: column; gap: var(--s-3); }
    .log { display: flex; flex-direction: column; gap: var(--s-2); max-height: 440px; overflow-y: auto; padding: var(--s-3); border-radius: var(--r-md); background: var(--paper); border: 1px solid var(--line); }
    .day { display: flex; justify-content: center; margin: var(--s-1) 0; } .day span { padding: var(--s-0) var(--s-3); border-radius: var(--r-pill); background: var(--white); border: 1px solid var(--line); font-size: var(--fs-xs); color: var(--muted); }
    .msg { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-0); max-width: 78%; align-self: flex-start; }
    .msg.mine { align-items: flex-end; align-self: flex-end; }
    .who { display: inline-flex; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); font-weight: 500; }
    .bubble { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-2) var(--s-3); border-radius: var(--r-lg); border-top-left-radius: var(--r-sm); background: var(--white); border: 1px solid var(--line); color: var(--ink); font-size: var(--fs-md); line-height: 1.5; box-shadow: var(--shadow-sm); }
    .bubble p { white-space: pre-wrap; overflow-wrap: anywhere; }
    .mine .bubble { border-top-left-radius: var(--r-lg); border-top-right-radius: var(--r-sm); background: var(--brand-50); border-color: var(--brand-100); }
    .auto .bubble { background: var(--gold-50); border: 1px dashed var(--gold-600); color: var(--gold-800); box-shadow: none; }
    .auto .who { color: var(--gold-800); }
    .pending .bubble { opacity: .7; }
    .meta { font-size: var(--fs-xs); color: var(--muted); } .meta b { font-weight: 500; color: var(--brand-700); }
    .meta.bad, .bad { color: var(--rose); font-size: var(--fs-sm); display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--s-1); }
    .empty { text-align: center; padding: var(--s-4) 0; }
    .note.closed { background: var(--slate-50); color: var(--slate); }
    .note.sos { display: flex; align-items: flex-start; gap: var(--s-2); } .note.sos app-icon { flex: none; margin-top: var(--s-0); }
    .composer { position: relative; display: flex; flex-direction: column; gap: var(--s-2); }
    .bar { gap: var(--s-2); align-items: center; } .bar .count { margin-left: auto; } .count.over { color: var(--rose); }
    .file { position: relative; overflow: hidden; } .file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
    .picker { position: absolute; bottom: calc(100% + var(--s-1)); left: 0; right: 0; z-index: 5; max-height: 320px; overflow-y: auto; padding: var(--s-3); border-radius: var(--r-lg); background: var(--white); border: 1px solid var(--line); box-shadow: var(--shadow); display: flex; flex-direction: column; gap: var(--s-2); }
    .picker .head { gap: var(--s-2); align-items: center; } .picker .head b { font-weight: 600; } .picker .head .btn { margin-left: auto; }
    .picker ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    .pick { width: 100%; display: flex; flex-direction: column; gap: var(--s-0); text-align: left; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); cursor: pointer; font-size: var(--fs-sm); color: var(--text); }
    .pick:hover { background: var(--brand-wash); border-color: var(--brand-200); } .pick b { font-weight: 500; color: var(--ink); }
  `,
})
export class RequestChat {
  /** The id the server knows the request by (API builds: its uuid; sample build: its reference). */
  readonly requestId = input.required<string>();
  readonly kind = input.required<string>();
  readonly item = input.required<string>();
  /** An incident report filed by staff (hotline or walk-in): no resident account, so no chat to read or answer. */
  readonly noResident = input(false);

  private readonly chats = inject(RequestChats);
  private readonly access = inject(AccessService);
  private readonly images = inject(ContentImages);
  protected readonly live = this.chats.live;
  protected readonly BODY_MAX = BODY_MAX;

  protected readonly thread = signal<StaffChatThread | null>(null);
  protected readonly messages = signal<ChatMessage[]>([]);
  protected readonly state = signal<ChatState>({ open: true, closes_at: null, closed_reason: null });
  protected readonly residentRead = signal<string | null>(null);
  protected readonly error = signal('');
  protected readonly problem = signal('');
  protected readonly draft = signal('');
  protected readonly pending = signal<Pending[]>([]);
  protected readonly picker = signal(false);
  protected readonly replies = signal<QuickReply[] | null>(null);
  protected readonly repliesError = signal('');
  protected readonly uploading = signal(false);
  private readonly box = viewChild<ElementRef<HTMLTextAreaElement>>('box');
  private readonly logEl = viewChild<ElementRef<HTMLElement>>('log');

  protected readonly me = computed(() => this.access.current().name);
  /** A Sakuna incident report's chat, not a request's. */
  protected readonly incident = computed(() => this.kind() === INCIDENT_KIND);
  protected readonly noun = computed(() => (this.incident() ? 'report' : 'request'));
  /** The server's `can_reply` when it sent one (it is the authority); otherwise the same rule worked out here. */
  protected readonly canReply = computed(() => this.thread()?.can_reply ?? canReplyChat(this.access.current(), this.kind(), this.item()));
  /** May edit this office's quick replies: the server says so with the list (`offices[].can_edit`). */
  protected readonly canManage = signal(false);
  protected readonly days = computed(() => byDay(this.messages()));
  protected readonly ready = computed(() => {
    const n = this.draft().trim().length;
    return n > 0 && n <= BODY_MAX;
  });
  /** "Read" goes under the office's last message that the resident has read. */
  protected readonly readMark = computed(() => {
    const list = this.messages();
    const upTo = list.findIndex((m) => m.id === this.residentRead());
    for (let i = upTo; i >= 0; i--) if (list[i].from === 'staff') return list[i].id;
    return null;
  });

  private timer: ReturnType<typeof setInterval> | null = null;
  private generation = 0;
  private polling = false;
  private marked = '';

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.generation++;
      if (this.timer) clearInterval(this.timer);
    });
    effect(() => {
      this.requestId();
      const none = this.noResident();
      untracked(() => {
        this.generation++;
        this.thread.set(null);
        this.messages.set([]);
        this.pending.set([]);
        this.replies.set(null);
        this.picker.set(false);
        this.marked = '';
        if (!none) void this.load();
      });
    });
    if (typeof window !== 'undefined') this.timer = setInterval(() => void this.poll(), POLL_MS);
  }

  async load() {
    const gen = this.generation;
    this.error.set('');
    try {
      const t = await this.chats.thread(this.requestId(), null, this.kind());
      if (gen !== this.generation) return;
      this.take(t, true);
    } catch (e) {
      if (gen !== this.generation) return;
      this.error.set(chatError(e, undefined, this.kind()));
    }
  }

  /** Asks for messages newer than the last one shown. Skipped while the browser tab is hidden. */
  async poll() {
    if (this.polling || !this.thread() || (typeof document !== 'undefined' && document.hidden)) return;
    const gen = this.generation;
    this.polling = true;
    try {
      const list = this.messages();
      const t = await this.chats.thread(this.requestId(), list[list.length - 1]?.id ?? null, this.kind());
      if (gen === this.generation) this.take(t, false);
    } catch {
      // A missed poll is tried again on the next one; nothing on screen changes.
    } finally {
      this.polling = false;
    }
  }

  private take(t: StaffChatThread, whole: boolean) {
    const before = this.messages().length;
    this.thread.set(t);
    this.state.set(t.state);
    this.residentRead.set(t.resident_read_up_to);
    const next = whole ? t.messages : mergeMessages(this.messages(), t.messages);
    this.messages.set(next);
    // A message whose reply was lost arrives here: it is no longer pending.
    const sent = new Set(next.map((m) => m.client_uuid).filter(Boolean));
    if (this.pending().some((p) => sent.has(p.client_uuid))) this.pending.update((l) => l.filter((p) => !sent.has(p.client_uuid)));
    if (next.length !== before) this.scrollSoon();
    this.markRead();
  }

  /** Someone who can answer has seen the resident's messages: the server records how far. */
  private markRead() {
    const list = this.messages();
    const last = list[list.length - 1];
    // Seen by whoever looks as this person is not seen by the office.
    if (!last || !this.canReply() || this.access.viewingAs() || last.id === this.marked || !list.some((m) => m.from === 'resident')) return;
    this.marked = last.id;
    void this.chats.read(this.requestId(), last.id, this.kind()).catch(() => (this.marked = ''));
  }

  private scrollSoon() {
    setTimeout(() => {
      const el = this.logEl()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }

  protected key(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      this.send();
    }
  }

  protected send() {
    const body = this.draft().trim();
    if (!this.ready() || !this.canReply() || !this.state().open) return;
    const p: Pending = { client_uuid: newClientUuid(), body, state: 'sending', error: '' };
    this.pending.update((l) => [...l, p]);
    this.draft.set('');
    this.problem.set('');
    this.scrollSoon();
    void this.deliver(p);
  }

  protected retry(p: Pending) {
    void this.deliver(p);
  }

  protected discard(p: Pending) {
    this.pending.update((l) => l.filter((x) => x.client_uuid !== p.client_uuid));
  }

  /** Sends one message; a lost reply or a server failure keeps it here to send again with the same key. */
  private async deliver(p: Pending) {
    const gen = this.generation;
    this.setPending(p.client_uuid, { state: 'sending', error: '' });
    try {
      const m = await this.chats.send(
        this.requestId(),
        { client_uuid: p.client_uuid, ...(p.body ? { body: p.body } : {}), ...(p.file_id ? { file_id: p.file_id } : {}) },
        this.kind(),
      );
      if (gen !== this.generation) return;
      this.discard(p);
      this.messages.update((l) => mergeMessages(l, [m]));
      this.marked = m.id;
      this.scrollSoon();
    } catch (e) {
      if (gen !== this.generation) return;
      if (isRetryable(e)) {
        this.setPending(p.client_uuid, { state: 'failed', error: chatError(e, undefined, this.kind()) });
        return;
      }
      this.discard(p);
      // Refused for good: the text goes back in the box so it can be changed, and the reason is shown.
      if (p.body && !this.draft().trim()) this.draft.set(p.body);
      this.problem.set(chatError(e, MESSAGE_LABELS, this.kind()));
      if (e instanceof ApiError && e.code === 'CHAT_CLOSED') void this.load();
    }
  }

  private setPending(id: string, patch: Partial<Pending>) {
    this.pending.update((l) => l.map((x) => (x.client_uuid === id ? { ...x, ...patch } : x)));
  }

  protected async togglePicker() {
    this.picker.update((v) => !v);
    if (!this.picker() || this.replies() !== null) return;
    const office = this.thread()?.request.office_name ?? '';
    this.repliesError.set('');
    try {
      const r = await this.chats.quickReplies(office);
      this.replies.set(r.items);
      this.canManage.set(!!r.offices?.find((o) => o.office === office)?.can_edit);
    } catch (e) {
      this.repliesError.set(chatError(e));
    }
  }

  /** Puts a quick reply in the box, after what is already typed; the person can change it before sending. */
  protected insert(q: QuickReply) {
    const now = this.draft().trimEnd();
    this.draft.set(now ? now + ' ' + q.body : q.body);
    this.picker.set(false);
    setTimeout(() => this.box()?.nativeElement.focus());
  }

  /** API builds: uploads a photo (purpose `chat_photo`) and sends it as its own message. */
  protected async photo(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file || !this.live || !this.canReply()) return;
    this.problem.set('');
    this.uploading.set(true);
    const gen = this.generation;
    try {
      const up = await this.images.upload(file, 'chat_photo');
      if (gen !== this.generation) return;
      const p: Pending = { client_uuid: newClientUuid(), body: '', file_id: up.id, state: 'sending', error: '' };
      this.pending.update((l) => [...l, p]);
      void this.deliver(p);
    } catch (e) {
      if (gen === this.generation) this.problem.set(chatError(e, MESSAGE_LABELS, this.kind()));
    } finally {
      if (gen === this.generation) this.uploading.set(false);
    }
  }

  protected time = chatTime;
  protected date = fmtDate;
}
