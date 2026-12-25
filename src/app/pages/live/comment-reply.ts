import { Component, ElementRef, Injector, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { isVersionConflict } from '../../core/content-api';
import { dateTime } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { ConfirmDialog } from './live-bits';
import type { StaffComment } from './post-comments';

/** The LGU's one reply under a comment, as staff see it. Residents see the post's source, never a staff name. */
export interface StaffCommentReply {
  body: string;
  by: string;
  at: string;
  edited_by: string | null;
  edited_at: string | null;
}

const MAX = 1000;

/**
 * The LGU's reply under one resident comment, with Reply, Edit reply and Remove reply for people who can Publish
 * (`PUT` and `DELETE /staff/comments/:id/reply`). Used under a post and on All comments. What sits between the tags (the
 * Hide or Restore button) shares the row with the reply's buttons.
 */
@Component({
  selector: 'app-comment-reply',
  imports: [ConfirmDialog],
  template: `
    @if (comment().reply; as r) {
      <div class="reply">
        <span class="pill plain tone-brand-soft">LGU reply</span>
        <span class="rtext">{{ r.body }}</span>
        <span class="muted">By {{ r.by }} · {{ at(r.at) }}@if (r.edited_at) { · Edited by {{ r.edited_by || 'staff' }} · {{ at(r.edited_at) }}}</span>
        @if (hidden()) { <span class="muted">Hidden with the comment.</span> }
      </div>
    }
    @if (canPublish()) {
      <div class="acts">
        <ng-content />
        @if (served() && !writing()) {
          @if (!hidden() && live()) { <button type="button" class="btn small own" [disabled]="busy()" (click)="open()">{{ comment().reply ? 'Edit reply' : 'Reply' }}<span class="sr-only"> to the comment by {{ comment().author }}</span></button> }
          @if (comment().reply) { <button type="button" class="btn small own" [disabled]="busy()" (click)="askRemove()">Remove reply<span class="sr-only"> to the comment by {{ comment().author }}</span></button> }
          @if (!live()) { <span class="muted out">Not in the app now, so no replies.</span> }
        }
      </div>
    }
    @if (canPublish() && writing()) {
      <div class="box">
        <label class="field">Reply as the LGU
          <textarea rows="3" [value]="text()" [disabled]="busy()" [attr.aria-describedby]="id + '-h'" (input)="text.set($any($event.target).value)"></textarea>
        </label>
        <span class="muted count">{{ length() }} / {{ max }}</span>
        <span class="muted" [id]="id + '-h'">Residents see it under the comment, from {{ source() || 'the Municipality' }}. Your name is not shown to them.</span>
        @if (hidden()) { <span class="muted">Restore the comment before you reply.</span> }
        <div class="acts">
          <button type="button" class="btn small primary" [disabled]="busy() || hidden() || !length() || length() > max" (click)="save()">{{ busy() ? 'Saving…' : comment().reply ? 'Save reply' : 'Post reply' }}</button>
          <button type="button" class="btn small" [disabled]="busy()" (click)="close()">Cancel</button>
        </div>
      </div>
    }
    @if (problem()) { <p class="note bad" role="alert">{{ problem() }}</p> }
    @if (removing()) {
      <app-confirm-dialog title="Remove reply" confirmLabel="Remove" [danger]="true" [busy]="busy()" (confirm)="remove()" (cancel)="removing.set(false)">
        <p>The reply leaves the app. The comment stays.</p>
      </app-confirm-dialog>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-2); width: 100%; min-width: 0; }
    .reply { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-1); margin-left: var(--s-4); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); font-size: var(--fs-sm); }
    .rtext { color: var(--ink); overflow-wrap: anywhere; white-space: pre-line; }
    .acts { display: flex; flex-wrap: wrap; gap: var(--s-2); } .acts:empty { display: none; } .out { align-self: center; font-size: var(--fs-sm); }
    .box { display: flex; flex-direction: column; gap: var(--s-1); }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field textarea { width: 100%; box-sizing: border-box; padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); font: inherit; resize: vertical; }
    .count { align-self: flex-end; }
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
  protected readonly writing = signal(false);
  protected readonly removing = signal(false);
  protected readonly text = signal('');
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  protected readonly length = computed(() => this.text().trim().length);
  protected readonly hidden = computed(() => this.comment().status === 'Hidden');
  /** An older server gives a comment no version and takes no replies. */
  protected readonly served = computed(() => typeof this.comment().version === 'number');

  /** Its post is in the app. An older server does not say, and its refusal is shown instead. */
  protected readonly live = computed(() => (this.comment().post_status ?? 'Published') === 'Published');

  protected open() {
    this.text.set(this.comment().reply?.body ?? '');
    this.problem.set('');
    this.writing.set(true);
    this.focus('textarea');
  }
  protected close() {
    this.problem.set('');
    this.writing.set(false);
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
  protected askRemove() {
    this.problem.set('');
    this.removing.set(true);
  }

  protected async save() {
    const first = !this.comment().reply;
    const body = this.text().trim();
    await this.write(async (path, expected_version) => {
      this.changed.emit(await this.api.put<StaffComment>(path, { body, expected_version }));
      this.writing.set(false);
      this.toasts.success(first ? 'Reply posted.' : 'Reply saved.');
    }, 'save');
    if (!this.writing()) this.focus('.own');
  }
  protected async remove() {
    await this.write(async (path, expected_version) => {
      this.changed.emit(await this.api.delete<StaffComment>(path, { query: { expected_version } }));
      this.toasts.success('Reply removed.');
    }, 'remove it');
    this.removing.set(false);
    this.focus('.own');
  }

  private async write(run: (path: string, version: number) => Promise<void>, again: string) {
    const c = this.comment();
    if (this.busy() || typeof c.version !== 'number') return;
    this.busy.set(true);
    this.problem.set('');
    try {
      await run('/staff/comments/' + encodeURIComponent(c.id) + '/reply', c.version);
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
