import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import {
  BODY_MAX,
  ChatSettings,
  DAY_NAMES,
  MAX_QUICK_REPLIES,
  OpenDay,
  QUICK_REPLY_LABELS,
  QuickReply,
  SETTINGS_LABELS,
  TITLE_MAX,
  chatError,
  hoursLine,
  isTime,
  isVersionConflict,
} from '../core/chat';
import { RequestChats } from '../core/chat-api';
import { Icon } from '../core/ui';
import { ConfirmDialog } from './live/live-bits';
import { Toasts } from '../core/toast';
import { BackLink } from './back-link';

type Panel = 'replies' | 'auto';
interface DayRow {
  day: number;
  on: boolean;
  open: string;
  close: string;
}

const rowsOf = (days: OpenDay[]): DayRow[] =>
  DAY_NAMES.map((_, i) => {
    const d = days.find((x) => x.day === i + 1);
    return { day: i + 1, on: !!d, open: d?.open ?? '08:00', close: d?.close ?? '17:00' };
  });

/**
 * An office's chat tools: quick replies (saved answers staff insert with one tap, at most 30 per office) and the
 * after-hours automatic reply (one message outside office hours, at most once per chat per day). For people who work
 * a service of that office; in API builds the MDRRMO's (incident report chats) for people with Respond on Command &
 * response. The offices come from the server (`offices[].can_edit`). Every save sends the version it read, so a change
 * made by someone else in the meantime is shown, never overwritten.
 */
@Component({
  selector: 'app-chat-settings',
  host: { class: 'detail' },
  imports: [BackLink, RouterLink, Icon, ConfirmDialog],
  template: `
    <a class="back" appBackLink="/chats" #bk="back"><app-icon name="back" [size]="16" />{{ bk.label('Request chats') }}</a>
    <section class="banner rise">
      <span class="chip"><app-icon name="gear" [size]="24" /></span>
      <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
        <h1>Chat settings</h1>
        <p>Quick replies and the after-hours reply.</p>
      </div>
      @if (!live) { <span class="pill plain on-brand">Sample data</span> }
    </section>

    @if (officesError()) {
      <div class="note bad" role="alert">{{ officesError() }} <button type="button" class="btn small" (click)="start()">Try again</button></div>
    } @else if (offices() === null) {
      <p class="muted" role="status">Loading your offices…</p>
    } @else if (!offices()!.length) {
      <section class="card stack" style="gap: var(--s-2)">
        <h2>No office to set up</h2>
        <p class="muted">An office's quick replies and automatic reply are set by people who work its services (Process, Approve or Release) at the office's own level@if (live) {, and the MDRRMO's by people with Respond on Command & response}. Your access includes none.</p>
        <a class="btn" routerLink="/chats" style="align-self: flex-start">Back to request chats</a>
      </section>
    } @else {
      <section class="card stack" style="gap: var(--s-3)">
        <div class="wrap" style="gap: var(--s-3); align-items: flex-end">
          @if (offices()!.length > 1) {
            <label class="field" style="flex: 1 1 320px">Office
              <select (change)="pick($any($event.target).value)">
                @for (o of offices(); track o) { <option [value]="o" [selected]="o === office()">{{ o }}</option> }
              </select>
            </label>
          } @else {
            <div class="stack" style="flex: 1 1 320px; gap: var(--s-0)"><span class="muted">Office</span><b class="office">{{ office() }}</b></div>
          }
          <div class="tabs" role="tablist">
            <button type="button" role="tab" [attr.aria-selected]="panel() === 'replies'" [class.on]="panel() === 'replies'" (click)="panel.set('replies')">Quick replies ({{ replies()?.length ?? 0 }} of {{ MAX }})</button>
            <button type="button" role="tab" [attr.aria-selected]="panel() === 'auto'" [class.on]="panel() === 'auto'" (click)="panel.set('auto')">After-hours reply</button>
          </div>
        </div>

        @if (notice()) { <div class="did-note" role="status">{{ notice() }}</div> }
        @if (conflict()) { <div class="note warn" role="alert">{{ conflict() }}</div> }
        @if (problem()) { <div class="note bad" role="alert">{{ problem() }}</div> }

        @if (panel() === 'replies') {
          @if (replies() === null) {
            <p class="muted" role="status">Loading the quick replies…</p>
          } @else {
            @if (!replies()!.length) { <p class="muted">No quick replies yet. Add the answers staff give most often.</p> }
            <ul class="replies">
              @for (q of replies(); track q.id) {
                <li>
                  @if (editing() === q.id) {
                    <div class="stack" style="gap: var(--s-2)">
                      <label class="field">Title<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" [value]="eTitle()" (input)="eTitle.set($any($event.target).value)" [attr.maxlength]="TITLE_MAX" /></label>
                      <label class="field">Reply text<span class="req-mark" aria-hidden="true">*</span><textarea rows="3" aria-required="true" [value]="eBody()" (input)="eBody.set($any($event.target).value)" [attr.maxlength]="BODY_MAX"></textarea></label>
                      <div class="wrap" style="gap: var(--s-2)">
                        <button type="button" class="btn primary" [disabled]="busy() || !eTitle().trim() || !eBody().trim()" (click)="saveEdit(q)">{{ busy() ? 'Saving…' : 'Save' }}</button>
                        <button type="button" class="btn" [disabled]="busy()" (click)="editing.set(null)">Cancel</button>
                      </div>
                    </div>
                  } @else {
                    <div class="reply">
                      <div class="stack" style="gap: var(--s-0); min-width: 0; flex: 1 1 320px"><b>{{ q.title }}</b><span class="body">{{ q.body }}</span></div>
                      <div class="wrap" style="gap: var(--s-2)">
                        <button type="button" class="btn small" [disabled]="busy()" (click)="edit(q)">Edit<span class="sr-only">: {{ q.title }}</span></button>
                        <button type="button" class="btn small danger" [disabled]="busy()" (click)="removing.set(q)">Delete<span class="sr-only">: {{ q.title }}</span></button>
                      </div>
                    </div>
                  }
                </li>
              }
            </ul>
            @if (replies()!.length < MAX) {
              <div class="add stack" style="gap: var(--s-2)">
                <h2>Add a quick reply</h2>
                <div class="wrap" style="gap: var(--s-2); align-items: flex-start">
                  <label class="field" style="flex: 1 1 200px">Title<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" [value]="nTitle()" (input)="nTitle.set($any($event.target).value)" [attr.maxlength]="TITLE_MAX" placeholder="Received" /></label>
                  <label class="field" style="flex: 3 1 360px">Reply text<span class="req-mark" aria-hidden="true">*</span><textarea rows="2" aria-required="true" [value]="nBody()" (input)="nBody.set($any($event.target).value)" [attr.maxlength]="BODY_MAX" placeholder="Thank you. We received your message and will check your request today."></textarea></label>
                </div>
                <button type="button" class="btn primary" style="align-self: flex-start" [disabled]="busy() || !nTitle().trim() || !nBody().trim()" (click)="add()">{{ busy() ? 'Saving…' : 'Add the quick reply' }}</button>
              </div>
            } @else {
              <p class="note warn">This office has {{ MAX }} quick replies, the most it can have. Delete one to add another.</p>
            }
          }
        } @else {
          @if (settings() === null) {
            <p class="muted" role="status">Loading the automatic reply…</p>
          } @else {
            @if (settings()!.auto_reply.sample) {
              <div class="note warn" role="note"><b>Sample hours.</b> These are the default hours, not this office's confirmed hours. Put in the hours the LGU has confirmed for the office and save them; until someone saves, they stay a sample.</div>
            }
            <label class="tick"><input type="checkbox" [checked]="enabled()" (change)="enabled.set($any($event.target).checked)" />Send an automatic reply when a resident writes outside office hours</label>
            <label class="field">Automatic reply<span class="req-mark" aria-hidden="true">*</span><textarea rows="3" aria-required="true" [value]="message()" (input)="message.set($any($event.target).value)" maxlength="500"></textarea></label>
            <p class="muted">Sent at most once a day in each chat, signed "Automatic reply". Say when staff will answer; do not promise a date.</p>
            <fieldset class="hours">
              <legend>Office hours, Manila time</legend>
              @for (d of days(); track d.day; let i = $index) {
                <div class="day">
                  <label class="tick"><input type="checkbox" [checked]="d.on" (change)="setDay(i, { on: $any($event.target).checked })" />{{ dayName(d.day) }}</label>
                  @if (d.on) {
                    <label class="field inline">Opens<span class="req-mark" aria-hidden="true">*</span><input type="time" aria-required="true" [value]="d.open" (input)="setDay(i, { open: $any($event.target).value })" /></label>
                    <label class="field inline">Closes<span class="req-mark" aria-hidden="true">*</span><input type="time" aria-required="true" [value]="d.close" (input)="setDay(i, { close: $any($event.target).value })" /></label>
                  } @else { <span class="muted">Closed</span> }
                </div>
              }
            </fieldset>
            <div class="wrap" style="gap: var(--s-2) var(--s-4); align-items: center">
              <p class="muted" style="flex: 1 1 20rem; margin: 0">{{ hoursText() }}</p>
              <button type="button" class="btn primary" [disabled]="busy() || !autoReady()" (click)="saveAuto()">{{ busy() ? 'Saving…' : 'Save the automatic reply' }}</button>
              @if (!autoReady()) { <span class="muted">Write a message, and give each open day a closing time after its opening time.</span> }
            </div>
          }
        }
      </section>
    }
    @if (removing(); as q) {
      <app-confirm-dialog title="Delete this quick reply?" confirmLabel="Delete" [danger]="true" [busy]="busy()" (confirm)="remove(q)" (cancel)="removing.set(null)">
        <p>"{{ q.title }}" is removed for everyone in {{ office() }}. Messages already sent with it do not change.</p>
      </app-confirm-dialog>
    }
  `,
  styles: `
    .office { font-weight: 500; }
    .replies { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .replies li { padding: var(--s-3) 0; border-top: 1px solid var(--slate-50); }
    .reply { display: flex; flex-wrap: wrap; gap: var(--s-2) var(--s-3); align-items: flex-start; } .reply b { font-weight: 500; }
    .reply .body { font-size: var(--fs-sm); color: var(--slate); white-space: pre-wrap; overflow-wrap: anywhere; }
    .add { padding-top: var(--s-3); border-top: 1px solid var(--line); } .add h2 { font-size: var(--fs-md); }
    .hours { border: 0; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 27rem), 1fr)); gap: var(--s-1) var(--s-6); min-width: 0; }
    .hours legend { font-size: var(--fs-sm); font-weight: 500; color: var(--slate); margin-bottom: var(--s-1); }
    .day { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-4); min-height: var(--ctl-lg); border-top: 1px solid var(--slate-50); }
    .day .tick { flex: 0 0 140px; }
    .field.inline { flex-direction: row; align-items: center; gap: var(--s-2); }
    .field.inline input { width: auto; }
  `,
})
export class ChatSettingsPage {
  private readonly chats = inject(RequestChats);
  private readonly toasts = inject(Toasts);
  protected readonly live = this.chats.live;
  protected readonly MAX = MAX_QUICK_REPLIES;
  protected readonly TITLE_MAX = TITLE_MAX;
  protected readonly BODY_MAX = BODY_MAX;
  private readonly asked = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((q) => q.get('office') ?? '')), { initialValue: '' });

  protected readonly offices = signal<string[] | null>(null);
  protected readonly office = signal('');
  protected readonly panel = signal<Panel>('replies');
  protected readonly replies = signal<QuickReply[] | null>(null);
  protected readonly settings = signal<ChatSettings | null>(null);
  protected readonly busy = signal(false);
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  protected readonly conflict = signal('');
  protected readonly editing = signal<string | null>(null);
  protected readonly removing = signal<QuickReply | null>(null);
  protected readonly eTitle = signal('');
  protected readonly eBody = signal('');
  protected readonly nTitle = signal('');
  protected readonly nBody = signal('');
  protected readonly enabled = signal(false);
  protected readonly message = signal('');
  protected readonly days = signal<DayRow[]>(rowsOf([]));

  protected readonly openDays = computed<OpenDay[]>(() =>
    this.days()
      .filter((d) => d.on)
      .map((d) => ({ day: d.day, open: d.open, close: d.close })),
  );
  protected readonly hoursText = computed(() => 'Open: ' + hoursLine(this.openDays()) + '.');
  protected readonly autoReady = computed(
    () =>
      !!this.message().trim() &&
      this.message().trim().length <= 500 &&
      this.openDays().every((d) => isTime(d.open) && isTime(d.close) && d.close > d.open),
  );

  constructor() {
    void this.start();
  }

  protected readonly officesError = signal('');

  protected async start() {
    this.officesError.set('');
    let list: string[];
    try {
      list = await this.chats.offices();
    } catch (e) {
      this.officesError.set(chatError(e));
      return;
    }
    this.offices.set(list);
    if (!list.length) return;
    const asked = this.asked();
    this.office.set(list.includes(asked) ? asked : list[0]);
    await this.loadOffice();
  }

  protected pick(office: string) {
    if (office === this.office()) return;
    this.office.set(office);
    this.clearNotes();
    this.editing.set(null);
    void this.loadOffice();
  }

  private clearNotes() {
    this.notice.set('');
    this.problem.set('');
    this.conflict.set('');
  }

  private async loadOffice() {
    const office = this.office();
    this.replies.set(null);
    this.settings.set(null);
    await Promise.all([this.loadReplies(office), this.loadSettings(office)]);
  }

  private async loadReplies(office = this.office()) {
    try {
      const r = await this.chats.quickReplies(office);
      if (office === this.office()) this.replies.set(r.items);
    } catch (e) {
      if (office === this.office()) {
        this.replies.set([]);
        this.problem.set(chatError(e));
      }
    }
  }

  private async loadSettings(office = this.office()) {
    try {
      const s = await this.chats.settings(office);
      if (office !== this.office()) return;
      this.settings.set(s);
      this.enabled.set(s.auto_reply.enabled);
      this.message.set(s.auto_reply.message);
      this.days.set(rowsOf(s.auto_reply.hours.days));
    } catch (e) {
      if (office === this.office()) this.problem.set(chatError(e));
    }
  }

  protected edit(q: QuickReply) {
    this.clearNotes();
    this.eTitle.set(q.title);
    this.eBody.set(q.body);
    this.editing.set(q.id);
  }

  /** Runs one save. A version conflict reloads what is there now and says so; anything else is explained. */
  private async write(
    run: () => Promise<unknown>,
    done: string,
    reload: () => Promise<void>,
    labels = QUICK_REPLY_LABELS,
  ): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.clearNotes();
    try {
      await run();
      this.notice.set(done);
      this.toasts.success(done);
      return true;
    } catch (e) {
      if (isVersionConflict(e)) {
        this.editing.set(null);
        await reload();
        this.conflict.set(chatError(e));
      } else this.problem.set(chatError(e, labels));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected async saveEdit(q: QuickReply) {
    const ok = await this.write(
      () => this.chats.editQuickReply(q.id, { title: this.eTitle().trim(), body: this.eBody().trim(), expected_version: q.version }),
      'Quick reply saved.',
      () => this.loadReplies(),
    );
    if (ok) {
      this.editing.set(null);
      await this.loadReplies();
    }
  }

  protected async add() {
    const ok = await this.write(
      () => this.chats.addQuickReply(this.office(), this.nTitle().trim(), this.nBody().trim()),
      'Quick reply added. Staff can insert it from Quick replies in any chat of this office.',
      () => this.loadReplies(),
    );
    if (ok) {
      this.nTitle.set('');
      this.nBody.set('');
    }
    await this.loadReplies();
  }

  protected async remove(q: QuickReply) {
    const ok = await this.write(
      () => this.chats.deleteQuickReply(q.id, q.version),
      'Quick reply deleted.',
      () => this.loadReplies(),
    );
    this.removing.set(null);
    if (ok) await this.loadReplies();
  }

  protected async saveAuto() {
    const s = this.settings();
    if (!s || !this.autoReady()) return;
    let saved: ChatSettings | null = null;
    const ok = await this.write(
      async () => {
        saved = await this.chats.saveSettings(
          {
            office: s.office,
            auto_reply: { enabled: this.enabled(), message: this.message().trim(), hours: { tz: 'Asia/Manila', days: this.openDays() } },
          },
          s.version,
        );
      },
      "Automatic reply saved. These are now the office's hours for the chat.",
      () => this.loadSettings(),
      SETTINGS_LABELS,
    );
    if (ok && saved) {
      const v = saved as ChatSettings;
      this.settings.set(v);
      this.enabled.set(v.auto_reply.enabled);
      this.message.set(v.auto_reply.message);
      this.days.set(rowsOf(v.auto_reply.hours.days));
    }
  }

  protected setDay(i: number, patch: Partial<DayRow>) {
    this.days.update((l) => l.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  }

  protected dayName(d: number) {
    return DAY_NAMES[d - 1];
  }
}
