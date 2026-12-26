import { NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, Injector, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { isVersionConflict } from '../../core/content-api';
import { dateTime } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { postTime } from './balita-phone';
import { ConfirmDialog } from './live-bits';
import type { StaffComment } from './post-comments';

/** One reply by the LGU under a comment, as staff see it. Residents see the post's source, never a staff name. */
export interface StaffCommentReply {
  id?: string;
  body: string;
  by: string;
  at: string;
  edited_by: string | null;
  edited_at: string | null;
}

const MAX = 1000;
/** The LGU's replies to a comment, oldest first. */
export const repliesOf = (c: Pick<StaffComment, 'reply' | 'replies'>): StaffCommentReply[] => c.replies ?? (c.reply ? [c.reply] : []);

/**
 * The LGU's replies under one comment, as many as staff write (Kim, 26 Dec 2026), with Reply, and Edit and Remove on
 * each, for people who can Publish (`/staff/comments/:id/replies`). What sits between the tags (Hide or Restore) shares
 * the row with Reply.
 */
@Component({
  selector: 'app-comment-reply',
  imports: [ConfirmDialog, NgTemplateOutlet],
  template: `
    @if (canPublish()) {
      <div class="acts">
        <ng-content />
        @if (served() && !writing()) {
          @if (!hidden() && live()) { <button type="button" class="act own" [disabled]="busy()" (click)="open()">Reply<span class="sr-only"> to {{ comment().by_lgu ? "the LGU's comment" : 'the comment by ' + comment().author }}</span></button> }
          @if (!live()) { <span class="muted out">Not in the app now, so no replies.</span> }
        }
      </div>
    }
    @if (replies().length) {
      <ul class="replies">
        @for (r of replies(); track r.id ?? $index) {
          <li>
            @if (r.id && writing() === r.id) { <ng-container [ngTemplateOutlet]="box" /> }
            @else {
              <span class="av" aria-hidden="true">M</span>
              <div class="rmain">
                <div class="bub"><b>{{ source() || 'The Municipality' }} <span class="pill plain tone-brand-soft">LGU</span></b><span class="rtext">{{ r.body }}</span></div>
                <div class="acts">
                  <span class="muted" [attr.title]="at(r.at)">{{ ago(r.at) }}</span>
                  <span class="muted">By {{ r.by }}@if (r.edited_at) { · Edited by {{ r.edited_by || 'staff' }}}</span>
                  @if (canPublish() && served() && r.id) {
                    @if (!hidden() && live()) { <button type="button" class="act" [disabled]="busy()" (click)="open(r)">Edit<span class="sr-only"> this reply to {{ comment().author }}</span></button> }
                    <button type="button" class="act" [disabled]="busy()" (click)="askRemove(r)">Remove<span class="sr-only"> this reply to {{ comment().author }}</span></button>
                  }
                </div>
              </div>
            }
          </li>
        }
        @if (hidden()) { <li class="muted">Hidden with the comment.</li> }
      </ul>
    }
    @if (writing() === 'new') { <ng-container [ngTemplateOutlet]="box" /> }
    <ng-template #box>
      <div class="box">
        <label class="field"><span class="sr-only">{{ writing() === 'new' ? 'Reply as the LGU' : 'Edit the reply' }}</span>
          <textarea rows="2" [attr.placeholder]="'Reply as ' + (source() || 'the Municipality') + '…'" [value]="text()" [disabled]="busy()" [attr.aria-describedby]="id + '-h'" (input)="text.set($any($event.target).value)"></textarea>
        </label>
        <span class="muted hintl"><span [id]="id + '-h'">Your name is not shown to residents.</span><span>{{ length() }} / {{ max }}</span></span>
        @if (hidden()) { <span class="muted">Restore the comment before you reply.</span> }
        <div class="acts">
          <button type="button" class="btn small primary" [disabled]="busy() || hidden() || !length() || length() > max" (click)="save()">{{ busy() ? 'Saving…' : writing() === 'new' ? 'Post reply' : 'Save reply' }}</button>
          <button type="button" class="btn small" [disabled]="busy()" (click)="close()">Cancel</button>
        </div>
      </div>
    </ng-template>
    @if (problem()) { <p class="note bad" role="alert">{{ problem() }}</p> }
    @if (removing()) {
      <app-confirm-dialog title="Remove reply" confirmLabel="Remove" [danger]="true" [busy]="busy()" (confirm)="remove()" (cancel)="removing.set(null)">
        <p>The reply leaves the app. The comment stays.</p>
      </app-confirm-dialog>
    }
  `,
  styles: `
    .act { min-height: var(--ctl-sm); padding: 0 var(--s-1); border: 0; border-radius: var(--r-sm); background: none; color: var(--slate); font: inherit; font-size: var(--fs-sm); font-weight: 600; cursor: pointer; } .act:hover:not(:disabled) { color: var(--brand); text-decoration: underline; } .act:disabled { color: var(--muted); cursor: default; } .act:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
    :host { display: flex; flex-direction: column; gap: var(--s-1); width: 100%; min-width: 0; }
    .replies { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .replies li { display: flex; gap: var(--s-2); min-width: 0; } .rmain { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    .av { flex: none; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: var(--brand); color: var(--white); box-shadow: 0 0 0 2px var(--gold-300); font-size: var(--fs-xs); font-weight: 600; }
    .bub { align-self: flex-start; display: flex; flex-direction: column; max-width: 100%; padding: var(--s-2) var(--s-3); border-radius: var(--r-lg); background: var(--brand-50); font-size: var(--fs-sm); } .bub b { font-weight: 600; color: var(--ink); }
    .rtext { color: var(--ink); overflow-wrap: anywhere; white-space: pre-line; }
    .acts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-3); padding: 0 var(--s-2); font-size: var(--fs-xs); } .acts:empty { display: none; }
    .box { flex: 1; display: flex; flex-direction: column; gap: var(--s-1); min-width: 0; } .box .acts { padding: 0; }
    .field { display: flex; flex-direction: column; }
    .field textarea { width: 100%; box-sizing: border-box; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); font: inherit; font-size: var(--fs-sm); resize: vertical; }
    .hintl { display: flex; justify-content: space-between; gap: var(--s-2); font-size: var(--fs-xs); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.bad { background: var(--rose-50); color: var(--rose); }
  `,
})
export class CommentReply {
  private static n = 0;
  private readonly api = inject(ApiClient);
  private readonly toasts = inject(Toasts);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  readonly comment = input.required<StaffComment>();
  /** Holds Publish on Balita posts. */
  readonly canPublish = input(false);
  /** The post's source as residents read it; empty when it is not on hand. */
  readonly source = input('');
  /** The server's copy after a change (or after someone else's): the list puts it in place. */
  readonly changed = output<StaffComment>();

  protected readonly id = 'reply-' + ++CommentReply.n;
  protected readonly max = MAX;
  protected readonly at = dateTime;
  protected readonly ago = (v: string) => postTime(v);
  protected readonly replies = computed(() => repliesOf(this.comment()));
  /** 'new', the id of the reply being edited, or null. */
  protected readonly writing = signal<string | null>(null);
  protected readonly removing = signal<StaffCommentReply | null>(null);
  protected readonly text = signal('');
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  protected readonly length = computed(() => this.text().trim().length);
  protected readonly hidden = computed(() => this.comment().status === 'Hidden');
  /** An older server sends no list of replies: they can be read, not written. */
  protected readonly served = computed(() => typeof this.comment().version === 'number' && !!this.comment().replies);

  /** Its post is in the app. An older server does not say, and its refusal is shown instead. */
  protected readonly live = computed(() => (this.comment().post_status ?? 'Published') === 'Published');

  protected open(r?: StaffCommentReply) {
    this.text.set(r?.body ?? '');
    this.problem.set('');
    this.writing.set(r?.id ?? 'new');
    this.focus('textarea');
  }
  protected close() {
    this.problem.set('');
    this.writing.set(null);
    this.focus('.own');
  }
  /** The button just pressed goes away with the change, so the keyboard goes on from what took its place. */
  private focus(sel: string) {
    afterNextRender(
      () => {
        const at = document.activeElement;
        if (!at || at === document.body || this.host.contains(at)) this.host.querySelector<HTMLElement>(sel)?.focus();
      },
      { injector: this.injector },
    );
  }
  protected askRemove(r: StaffCommentReply) {
    this.problem.set('');
    this.removing.set(r);
  }

  protected async save() {
    const at = this.writing();
    if (!at) return;
    const body = this.text().trim();
    await this.write(async (path, expected_version) => {
      this.changed.emit(
        at === 'new'
          ? await this.api.post<StaffComment>(path, { body, expected_version })
          : await this.api.put<StaffComment>(path + '/' + encodeURIComponent(at), { body, expected_version }),
      );
      this.writing.set(null);
      this.toasts.success(at === 'new' ? 'Reply posted.' : 'Reply saved.');
    }, 'save');
    if (!this.writing()) this.focus('.own');
  }
  protected async remove() {
    const r = this.removing();
    if (!r?.id) return;
    await this.write(async (path, expected_version) => {
      this.changed.emit(await this.api.delete<StaffComment>(path + '/' + encodeURIComponent(r.id!), { query: { expected_version } }));
      this.toasts.success('Reply removed.');
    }, 'remove it');
    this.removing.set(null);
    this.focus('.own');
  }

  private async write(run: (path: string, version: number) => Promise<void>, again: string) {
    const c = this.comment();
    if (this.busy() || typeof c.version !== 'number') return;
    this.busy.set(true);
    this.problem.set('');
    try {
      await run('/staff/comments/' + encodeURIComponent(c.id) + '/replies', c.version);
    } catch (e) {
      if (!isVersionConflict(e)) this.problem.set(describeError(e, { '/body': 'Reply' }));
      else
        this.problem.set(
          (await this.reload(c))
            ? `Someone else changed this comment. Check it, then ${again} again.`
            : 'Someone else changed this comment and it could not be read again. Reload the page.',
        );
    } finally {
      this.busy.set(false);
    }
  }

  /** Comments have no read of their own, so the post's list is paged until this one is found. */
  private async reload(c: StaffComment): Promise<boolean> {
    try {
      let cursor: string | null = null;
      do {
        const r: { items: StaffComment[]; next_cursor?: string | null } = await this.api.get('/staff/comments', {
          query: { post_id: c.post_id, limit: 50, cursor },
        });
        const hit = r.items.find((x) => x.id === c.id);
        if (hit) {
          this.changed.emit(hit);
          return true;
        }
        cursor = r.next_cursor ?? null;
      } while (cursor);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
    }
    return false;
  }
}
