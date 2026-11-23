import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { ContentApi } from '../../core/content-api';
import { Icon } from '../../core/ui';
import { ConfirmDialog } from './live-bits';
import type { StaffComment } from './post-comments';
import { age } from './balita-data';

const PAGE = 20;

/**
 * Balita › All comments (`/balita/balita-posts/comments`, BALITA-SPEC §3.2, BL-11): every resident comment, newest
 * first, with Hide (a reason of at least 5 characters) and Restore for Balita posts Publish holders. No Reply in this
 * build (Q-72). No new sidebar item: it is reached from the posts page.
 */
@Component({
  selector: 'app-balita-comments',
  imports: [RouterLink, Icon, ConfirmDialog],
  template: `
    <a class="back" routerLink="/balita/balita-posts"><app-icon name="back" [size]="16" />Balita posts</a>
    <section class="card wrapc" aria-labelledby="ac-h">
      <h1 id="ac-h">All comments</h1>
      <p class="muted">Residents' comments on Balita posts, newest first. Hidden ones leave the app; residents see “Hidden by the LGU”.</p>
      <div class="frow">
        <div class="tabs" role="group" aria-label="Filter by visibility">
          @for (s of states; track s) { <button type="button" class="tab" [class.on]="status() === s" [attr.aria-pressed]="status() === s" (click)="pickStatus(s)">{{ s }}</button> }
        </div>
        <label class="psel"><span class="sr-only">Post</span>
          <select aria-label="Post" [value]="post()" (change)="pickPost($any($event.target).value)">
            <option value="">All posts</option>@for (p of posts(); track p.id) { <option [value]="p.id" [selected]="p.id === post()">{{ p.title }}</option> }
          </select><app-icon class="chev" name="down" [size]="14" /></label>
      </div>
      @switch (state()) {
        @case ('loading') { <p class="muted" role="status">Loading comments…</p> }
        @case ('denied') { <p class="say">Comments are not in your access.</p> }
        @case ('error') { <p class="note bad" role="alert">Could not load comments. {{ error() }}</p><button type="button" class="btn small" (click)="load()">Try again</button> }
        @default {
          @if (!items().length) { <p class="say">{{ status() !== 'All' || post() ? 'No comments match these filters.' : 'No comments yet.' }}</p> }
          @else {
            <ul class="cms">
              @for (c of items(); track c.id) {
                <li [class.hid]="c.status === 'Hidden'">
                  <span class="who"><span><b>{{ c.author }}</b> on <a class="plink" [routerLink]="['/balita/balita-posts', c.post_id]">{{ c.post_title }}</a></span><span class="age" [attr.title]="ageOf(c).words"><span aria-hidden="true">{{ ageOf(c).short }}</span><span class="sr-only">{{ ageOf(c).words }}</span></span></span>
                  <span class="body">{{ c.body }}</span>
                  @if (c.status === 'Hidden') { <span class="hmeta"><span class="pill tone-slate">Hidden</span> Hidden by {{ c.moderated_by || 'staff' }}@if (c.moderation_reason) { · {{ c.moderation_reason }} }</span> }
                  @if (canPublish()) {
                    <button type="button" class="btn small" [disabled]="busy()" (click)="c.status === 'Hidden' ? restore(c) : ask(c)">{{ c.status === 'Hidden' ? 'Restore' : 'Hide' }}<span class="sr-only"> the comment by {{ c.author }}</span></button>
                  }
                </li>
              }
            </ul>
            @if (next()) { <button type="button" class="btn small" [disabled]="moreBusy()" (click)="more()">{{ moreBusy() ? 'Loading…' : 'Show more' }}</button> }
            @if (moreError()) { <p class="note bad" role="alert">Could not load more comments. {{ moreError() }}</p> }
            <p class="muted foot">Showing {{ items().length }} of {{ total() }} · newest first</p>
          }
        }
      }
      @if (canPublish()) { <p class="muted">Residents see “Hidden by the LGU” in place of a hidden comment.</p> }
      @if (problem()) { <p class="note bad" role="alert">{{ problem() }}</p> }
    </section>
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
    .back { display: inline-flex; align-items: center; gap: var(--s-1); align-self: flex-start; color: var(--brand-700); font-size: var(--fs-sm); min-height: var(--ctl-sm); }
    .wrapc { display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-4) calc(var(--s-4) + var(--s-0)); }
    h1 { font-size: var(--fs-2xl); font-weight: 600; }
    .frow { display: flex; flex-wrap: wrap; gap: var(--s-2); align-items: center; }
    .tabs { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .tab { min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid #e2e8f0; background: var(--white); color: var(--ink); font-size: var(--fs-sm); cursor: pointer; }
    .tab.on { background: var(--brand); border-color: var(--brand); color: var(--white); font-weight: 600; }
    .psel { position: relative; display: inline-flex; align-items: center; min-height: var(--ctl-sm); padding: 0 calc(var(--s-6) + var(--s-1)) 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid var(--muted); background: var(--white); max-width: 100%; }
    .psel select { appearance: none; -webkit-appearance: none; border: 0; background: transparent; padding: 0; min-height: calc(var(--ctl-sm) - 2px); color: var(--ink); font-size: var(--fs-sm); max-width: 20rem; min-width: 0; cursor: pointer; }
    .psel select:focus-visible { outline: none; } .psel:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; }
    .psel .chev { position: absolute; right: var(--s-3); pointer-events: none; color: var(--muted); }
    .cms { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .cms li { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-1); padding: var(--s-3) 0; border-top: 1px solid var(--line); font-size: var(--fs-sm); }
    .who { display: flex; justify-content: space-between; gap: var(--s-2); width: 100%; font-size: var(--fs-xs); color: var(--muted); } .who b { color: var(--text); font-weight: 600; }
    .plink { color: var(--muted); text-decoration: none; } .plink:hover { text-decoration: underline; color: var(--brand-700); }
    .age { flex: none; } .body { color: var(--ink); overflow-wrap: anywhere; white-space: pre-line; }
    li.hid .body { color: var(--muted); } .hmeta { font-size: var(--fs-xs); color: var(--muted); display: flex; flex-wrap: wrap; gap: var(--s-1); align-items: center; }
    .say { font-size: var(--fs-sm); color: var(--text); } .foot { font-size: var(--fs-xs); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.bad { background: var(--rose-50); color: var(--rose); }
    .btn.small { align-self: flex-start; }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field textarea { width: 100%; padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); font: inherit; resize: vertical; }
  `,
})
export class BalitaComments {
  private readonly access = inject(AccessService);
  private readonly api = inject(ContentApi);
  protected readonly states = ['Visible', 'Hidden', 'All'] as const;
  protected readonly status = signal<'Visible' | 'Hidden' | 'All'>('Visible');
  protected readonly post = signal('');
  protected readonly items = signal<StaffComment[]>([]);
  protected readonly total = signal(0);
  protected readonly next = signal<string | null>(null);
  protected readonly moreBusy = signal(false);
  protected readonly moreError = signal('');
  protected readonly posts = signal<{ id: string; title: string }[]>([]);
  protected readonly state = signal<'loading' | 'ok' | 'error' | 'denied'>('loading');
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  protected readonly hiding = signal<StaffComment | null>(null);
  protected readonly reason = signal('');
  protected readonly canPublish = computed(() => can(this.access.current(), 'balita', 'Balita posts', 'Publish'));
  /** Each read is numbered, so a reply to an older filter never replaces a newer one. */
  private seq = 0;

  constructor() {
    effect(() => {
      this.access.current();
      untracked(() => {
        void this.load();
        void this.readPosts();
      });
    });
  }

  private query(cursor?: string | null) {
    return { status: this.status() === 'All' ? null : this.status(), post_id: this.post() || null, limit: PAGE, cursor: cursor ?? null };
  }
  /** The first page of 20, newest first, with the server's total (API-BALITA.md §3). */
  async load() {
    const n = ++this.seq;
    this.state.set('loading');
    this.moreError.set('');
    try {
      const r = await this.api.read<{ items: StaffComment[]; next_cursor?: string | null; total?: number }>(
        '/staff/comments',
        this.query(),
      );
      if (n !== this.seq) return;
      this.items.set(r.items);
      this.next.set(r.next_cursor ?? null);
      this.total.set(r.total ?? r.items.length);
      this.state.set('ok');
    } catch (e) {
      if (n !== this.seq) return;
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) this.state.set('denied');
      else {
        this.error.set(describeError(e));
        this.state.set('error');
      }
    }
  }
  protected async more() {
    const n = this.seq;
    this.moreBusy.set(true);
    this.moreError.set('');
    try {
      const r = await this.api.read<{ items: StaffComment[]; next_cursor?: string | null; total?: number }>(
        '/staff/comments',
        this.query(this.next()),
      );
      if (n !== this.seq) return;
      const seen = new Set(this.items().map((x) => x.id));
      this.items.update((v) => [...v, ...r.items.filter((x) => !seen.has(x.id))]);
      this.next.set(r.next_cursor ?? null);
      this.total.set(r.total ?? this.total());
    } catch (e) {
      this.moreError.set(describeError(e));
    } finally {
      this.moreBusy.set(false);
    }
  }
  /** The post select lists every post by title (the comments are paged, so they cannot list their posts). */
  private async readPosts() {
    try {
      const r = await this.api.list('/staff/posts', { sort: 'created' });
      this.posts.set(
        r.items.map((p) => ({ id: p.id, title: String(p['title'] ?? '') || 'Untitled' })).sort((a, b) => a.title.localeCompare(b.title)),
      );
    } catch {
      this.posts.set([]);
    }
  }
  protected pickStatus(s: 'Visible' | 'Hidden' | 'All') {
    this.status.set(s);
    void this.load();
  }
  protected pickPost(id: string) {
    this.post.set(id);
    void this.load();
  }
  protected ageOf(c: StaffComment) {
    return age(c.created_at);
  }

  protected ask(c: StaffComment) {
    this.reason.set('');
    this.problem.set('');
    this.hiding.set(c);
  }
  protected async hide(c: StaffComment) {
    await this.moderate(c, { action: 'hide', reason: this.reason().trim() });
    this.hiding.set(null);
  }
  protected restore(c: StaffComment) {
    return this.moderate(c, { action: 'restore' });
  }
  private async moderate(c: StaffComment, body: { action: 'hide' | 'restore'; reason?: string }) {
    this.busy.set(true);
    this.problem.set('');
    try {
      const saved = (await this.api.act('/staff/comments', c.id, 'moderate', body)) as unknown as StaffComment;
      // It stays in place on this page (it no longer matches a Visible or Hidden filter after the next read).
      this.items.update((all) => all.map((x) => (x.id === c.id ? { ...x, ...saved } : x)));
    } catch (e) {
      this.problem.set('That did not save: ' + describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
}
