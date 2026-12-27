import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { describeError } from '../../core/api-client';
import { ContentApi, isVersionConflict } from '../../core/content-api';
import { dateTime } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { initials } from '../../core/ui';
import { postTime } from './balita-phone';
import { CommentReply, repliesOf, type StaffCommentReply } from './comment-reply';
import { ConfirmDialog } from './live-bits';

/** One comment as staff see it (`GET /staff/comments`). */
export interface StaffComment {
  id: string;
  post_id: string;
  post_title: string;
  author: string;
  body: string;
  status: 'Visible' | 'Hidden';
  created_at: string;
  moderated_by: string | null;
  moderated_at: string | null;
  moderation_reason: string | null;
  /** Sent with a reply or its removal. Missing on an older server, which takes no replies. */
  version?: number;
  /** The first of `replies`, all an older server has. */
  reply?: StaffCommentReply | null;
  /** Every reply by the LGU, oldest first. */
  replies?: StaffCommentReply[];
  /** The LGU's own comment: `author` is the staff member, whom residents never see. */
  by_lgu?: boolean;
  edited_by?: string | null;
  edited_at?: string | null;
  /** Sent in lists only, not after a change. A comment under a post that is not Published takes no reply. */
  post_status?: string | null;
}

const MAX = 1000;
const SORTS = ['Most relevant', 'Newest', 'Oldest', 'Not replied yet'] as const;
const VIEWS = ['Visible', 'Hidden', 'All'] as const;
/** The number residents see: visible comments and the LGU's replies to them. */
export const commentTotal = (all: readonly StaffComment[]) =>
  all.reduce((n, c) => n + (c.status === 'Visible' ? 1 + repliesOf(c).length : 0), 0);

/**
 * The comments on one Balita post, laid out like a Facebook thread (Kim, 26 Dec 2026). Staff with Publish on Balita
 * posts comment and reply as the LGU as often as they need, hide a resident's comment (with a reason, kept in the audit
 * log) or restore it. Everyone who can open the post can read them. "Most relevant" puts the comments with the most
 * replies first, then the newest; comments have no likes to rank by.
 */
@Component({
  selector: 'app-post-comments',
  imports: [CommentReply, ConfirmDialog],
  template: `
    <div class="top">
      <h3>Comments ({{ total() }})</h3>
      <label><span class="sr-only">Sort comments</span><select [value]="sort()" (change)="sort.set($any($event.target).value)">@for (s of sorts; track s) { <option [value]="s" [selected]="s === sort()">{{ s }}</option> }</select></label>
      <label><span class="sr-only">Show comments</span><select [value]="view()" (change)="view.set($any($event.target).value)">@for (v of views; track v) { <option [value]="v" [selected]="v === view()">{{ v === 'All' ? 'Visible and hidden' : v }}</option> }</select></label>
    </div>
    @if (error(); as e) {
      <p class="note bad" role="alert">{{ e }} <button type="button" class="btn link" (click)="load()">Try again</button></p>
    }
    @if (loading()) {
      <p class="muted" role="status">Loading comments…</p>
    } @else if (!shown().length && !error()) {
      <p class="muted">{{ items().length ? 'No comments match this choice.' : 'No comments on this post yet.' }}</p>
    }
    @if (shown().length) {
      <ol class="cmts">
        @for (c of shown(); track c.id) {
          <li [class.hidden]="c.status === 'Hidden'">
            <span class="av" [class.lgu]="c.by_lgu" aria-hidden="true">{{ c.by_lgu ? 'M' : short(c.author) }}</span>
            <div class="cmain">
              @if (editing()?.id === c.id) {
                <label><span class="sr-only">Edit the comment</span><textarea rows="2" [value]="editText()" [disabled]="busy()" (input)="editText.set($any($event.target).value)"></textarea></label>
                <div class="acts pad"><button type="button" class="btn small primary" [disabled]="busy() || !editText().trim() || editText().trim().length > max" (click)="saveEdit(c)">{{ busy() ? 'Saving…' : 'Save comment' }}</button><button type="button" class="btn small" [disabled]="busy()" (click)="editing.set(null)">Cancel</button></div>
              } @else {
                <div class="bub" [class.lgu]="c.by_lgu"><b class="who">{{ c.by_lgu ? source() || 'The Municipality' : c.author }} @if (c.by_lgu) { <span class="pill plain tone-brand-soft">LGU</span> }</b><span class="body">{{ c.body }}</span></div>
              }
              @if (c.status === 'Hidden') {
                <span class="muted why"><span class="pill tone-slate">Hidden</span> Hidden by {{ c.moderated_by || 'staff' }}@if (c.moderation_reason) { · {{ c.moderation_reason }} }</span>
              }
              <app-comment-reply [comment]="c" [canPublish]="canModerate()" [source]="source()" (changed)="put($event)">
                <span class="muted" [attr.title]="at(c.created_at)">{{ ago(c.created_at) }}@if (c.by_lgu) { · By {{ c.author }} }@if (c.edited_at) { · Edited by {{ c.edited_by || 'staff' }} }</span>
                @if (c.by_lgu && c.version !== undefined) {
                  <button type="button" class="act" [disabled]="busy()" (click)="edit(c)">Edit<span class="sr-only"> the LGU's comment</span></button>
                  <button type="button" class="act" [disabled]="busy()" (click)="removing.set(c)">Remove<span class="sr-only"> the LGU's comment</span></button>
                } @else {
                  <button type="button" class="act" [disabled]="busy()" (click)="c.status === 'Hidden' ? restore(c) : ask(c)">{{ c.status === 'Hidden' ? 'Restore' : 'Hide' }}<span class="sr-only"> the comment by {{ c.author }}</span></button>
                }
              </app-comment-reply>
              @if (!canModerate()) { <span class="muted when" [attr.title]="at(c.created_at)">{{ ago(c.created_at) }}</span> }
            </div>
          </li>
        }
      </ol>
    }
    @if (canModerate() && canComment()) {
      <div class="write">
        <span class="av lgu" aria-hidden="true">M</span>
        <label><span class="sr-only">Comment as the LGU</span><textarea rows="1" [attr.placeholder]="'Comment as ' + (source() || 'the Municipality') + '…'" [value]="text()" [disabled]="busy()" (input)="text.set($any($event.target).value)"></textarea></label>
        <button type="button" class="btn primary" [disabled]="busy() || !text().trim() || text().trim().length > max" (click)="add()">Comment</button>
      </div>
      @if (text().trim().length > max) { <p class="note bad" role="status">Use {{ max }} characters or fewer.</p> }
    }
    @if (hiding(); as c) {
      <app-confirm-dialog title="Hide comment" confirmLabel="Hide" [danger]="true" [busy]="busy()" [disabled]="reason().trim().length < 5" (confirm)="hide(c)" (cancel)="hiding.set(null)">
        <p>"{{ c.body }}" by {{ c.author }} leaves the app. Residents see “Hidden by the LGU” in its place. You can restore it later.</p>
        <label class="field full">Why is it hidden? (at least 5 characters)<span class="req-mark" aria-hidden="true">*</span>
          <textarea rows="3" aria-required="true" maxlength="300" aria-label="Why is it hidden? At least 5 characters" [value]="reason()" (input)="reason.set($any($event.target).value)"></textarea>
        </label>
      </app-confirm-dialog>
    }
    @if (removing(); as c) {
      <app-confirm-dialog title="Remove comment" confirmLabel="Remove" [danger]="true" [busy]="busy()" (confirm)="remove(c)" (cancel)="removing.set(null)">
        <p>The LGU's comment leaves the app{{ replies(c).length ? ', with its replies' : '' }}. This cannot be undone.</p>
      </app-confirm-dialog>
    }
  `,
  styles: `
    .act { min-height: var(--ctl-sm); padding: 0 var(--s-1); border: 0; border-radius: var(--r-sm); background: none; color: var(--slate); font: inherit; font-size: var(--fs-sm); font-weight: 600; cursor: pointer; } .act:hover:not(:disabled) { color: var(--brand); text-decoration: underline; } .act:disabled { color: var(--muted); cursor: default; } .act:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .top { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); } h3 { flex: 1; font-size: var(--fs-md); font-weight: 600; white-space: nowrap; }
    .top select { min-height: var(--ctl-sm); cursor: pointer; font-size: var(--fs-sm); }
    .cmts { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: var(--s-3); font-size: var(--fs-sm); }
    .cmts > li { display: flex; gap: var(--s-2); min-width: 0; } .cmain { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    .av { flex: none; display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; background: var(--slate-50); color: var(--slate); font-size: var(--fs-xs); font-weight: 600; } .av.lgu { background: var(--brand); color: var(--white); box-shadow: 0 0 0 2px var(--gold-300); }
    .bub { align-self: flex-start; display: flex; flex-direction: column; max-width: 100%; padding: var(--s-2) var(--s-3); border-radius: var(--r-lg); background: var(--slate-50); } .bub.lgu { background: var(--brand-50); }
    .who { font-weight: 600; color: var(--ink); } .body { color: var(--ink); overflow-wrap: anywhere; white-space: pre-line; }
    li.hidden .body { color: var(--muted); } .why, .when { padding: 0 var(--s-2); font-size: var(--fs-xs); }
    .acts { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .write { display: flex; align-items: flex-start; gap: var(--s-2); padding-top: var(--s-3); border-top: 1px solid var(--line); } .write label { flex: 1; min-width: 0; }
    textarea { width: 100%; box-sizing: border-box; min-height: var(--ctl); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); font: inherit; font-size: var(--fs-sm); resize: vertical; }
    .btn.link { background: none; border: 0; padding: 0; color: var(--brand); text-decoration: underline; min-height: 0; }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.bad { background: var(--rose-50); color: var(--rose); }
  `,
})
export class PostComments {
  private readonly api = inject(ContentApi);
  private readonly toasts = inject(Toasts);
  readonly postId = input.required<string>();
  readonly canModerate = input(false);
  /** The post is in the app and takes comments: the LGU can write one. */
  readonly canComment = input(true);
  /** The post's source as residents read it, for what the LGU writes. */
  readonly source = input('');
  /** The number of comments residents see, after every read and change. */
  readonly counted = output<number>();
  protected readonly max = MAX;
  protected readonly sorts = SORTS;
  protected readonly views = VIEWS;
  protected readonly sort = signal<(typeof SORTS)[number]>('Most relevant');
  protected readonly view = signal<(typeof VIEWS)[number]>('All');
  protected readonly items = signal<StaffComment[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly hiding = signal<StaffComment | null>(null);
  protected readonly removing = signal<StaffComment | null>(null);
  protected readonly editing = signal<StaffComment | null>(null);
  protected readonly editText = signal('');
  protected readonly text = signal('');
  protected readonly reason = signal('');
  protected readonly at = dateTime;
  protected readonly ago = (v: string) => postTime(v);
  protected readonly short = (name: string) => initials(name) || '?';
  protected readonly replies = repliesOf;
  protected readonly total = computed(() => commentTotal(this.items()));
  /** Comments just written here stay on top, whatever the order. */
  private readonly fresh = signal<ReadonlySet<string>>(new Set());
  protected readonly shown = computed(() => {
    const view = this.view(),
      sort = this.sort(),
      fresh = this.fresh();
    const newest = (a: StaffComment, b: StaffComment) => b.created_at.localeCompare(a.created_at);
    const rows = this.items().filter(
      (c) =>
        (view === 'All' || c.status === view) &&
        (sort !== 'Not replied yet' || (c.status === 'Visible' && !c.by_lgu && !repliesOf(c).length)),
    );
    rows.sort((a, b) =>
      sort === 'Oldest'
        ? -newest(a, b)
        : sort === 'Most relevant'
          ? repliesOf(b).length - repliesOf(a).length || newest(a, b)
          : newest(a, b),
    );
    return [...rows.filter((c) => fresh.has(c.id)), ...rows.filter((c) => !fresh.has(c.id))];
  });
  private generation = 0;

  constructor() {
    effect(() => {
      this.postId();
      untracked(() => void this.load());
    });
  }

  async load() {
    const id = this.postId();
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set(null);
    try {
      const res = await this.api.read<{ items: StaffComment[] }>('/staff/comments', { post_id: id });
      if (generation !== this.generation) return;
      this.fresh.set(new Set());
      this.show(res.items);
    } catch (e) {
      if (generation === this.generation) this.error.set('Comments could not be loaded: ' + describeError(e));
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }
  private show(items: StaffComment[]) {
    this.items.set(items);
    this.counted.emit(this.total());
  }

  /** The server's copy of one comment, put in place. */
  protected put(saved: StaffComment) {
    this.show(this.items().map((x) => (x.id === saved.id ? { ...x, ...saved } : x)));
  }

  protected async add() {
    await this.write(async () => {
      const c = await this.api.send<StaffComment>('POST', '/staff/posts/' + encodeURIComponent(this.postId()) + '/comments', {
        body: this.text().trim(),
      });
      this.fresh.update((s) => new Set([...s, c.id]));
      this.show([...this.items(), c]);
      this.text.set('');
      this.toasts.success('Comment posted.');
    });
  }
  protected edit(c: StaffComment) {
    this.editText.set(c.body);
    this.editing.set(c);
  }
  protected async saveEdit(c: StaffComment) {
    await this.write(async () => {
      this.put(
        await this.api.send<StaffComment>('PUT', '/staff/comments/' + encodeURIComponent(c.id), {
          body: this.editText().trim(),
          expected_version: c.version,
        }),
      );
      this.editing.set(null);
      this.toasts.success('Comment saved.');
    });
  }
  protected async remove(c: StaffComment) {
    await this.write(async () => {
      await this.api.send('DELETE', '/staff/comments/' + encodeURIComponent(c.id), undefined, { expected_version: c.version });
      this.show(this.items().filter((x) => x.id !== c.id));
      this.toasts.success('Comment removed.');
    });
    this.removing.set(null);
  }

  protected ask(c: StaffComment) {
    this.reason.set('');
    this.hiding.set(c);
  }
  protected async hide(c: StaffComment) {
    await this.moderate(c, { action: 'hide', reason: this.reason().trim() });
    this.hiding.set(null);
  }
  protected restore(c: StaffComment) {
    return this.moderate(c, { action: 'restore' });
  }
  private moderate(c: StaffComment, body: { action: 'hide' | 'restore'; reason?: string }) {
    return this.write(async () => {
      this.put((await this.api.act('/staff/comments', c.id, 'moderate', body)) as unknown as StaffComment);
    });
  }
  private async write(run: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await run();
    } catch (e) {
      this.error.set(
        isVersionConflict(e)
          ? 'Someone else changed this comment. Read the comments again before you change it.'
          : 'That did not save: ' + describeError(e, { '/body': 'Comment' }),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
