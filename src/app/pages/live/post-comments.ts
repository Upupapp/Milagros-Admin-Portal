import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { describeError } from '../../core/api-client';
import { ContentApi } from '../../core/content-api';
import { manilaDate } from '../../core/residents-api';
import { ConfirmDialog } from './live-bits';

/** One resident comment as staff see it (`GET /staff/comments`). */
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
}

/**
 * Residents' comments on one Balita post, in the post's panel (API mode). Staff with Publish on Balita posts can
 * hide a comment (with a reason, kept in the audit log) or restore it; hidden comments leave the app. Everyone who
 * can open the post can read them.
 */
@Component({
  selector: 'app-post-comments',
  imports: [ConfirmDialog],
  template: `
    <h3>Comments ({{ items().length }})</h3>
    @if (error(); as e) {
      <p class="muted">{{ e }} <button type="button" class="btn link" (click)="load()">Try again</button></p>
    } @else if (loading()) {
      <p class="muted">Loading comments…</p>
    } @else if (!items().length) {
      <p class="muted">No comments on this post yet.</p>
    } @else {
      <ol class="cmts">
        @for (c of items(); track c.id) {
          <li [class.hidden]="c.status === 'Hidden'">
            <span class="who">{{ c.author }} <span class="muted">· {{ date(c.created_at) }}</span></span>
            <span class="body">{{ c.body }}</span>
            @if (c.status === 'Hidden') {
              <span class="muted">Hidden from the app by {{ c.moderated_by || 'staff' }}@if (c.moderation_reason) { : {{ c.moderation_reason }} }</span>
            }
            @if (canModerate()) {
              <button type="button" class="btn sm" [disabled]="busy()" (click)="c.status === 'Hidden' ? restore(c) : ask(c)">{{ c.status === 'Hidden' ? 'Restore' : 'Hide' }}<span class="sr-only"> the comment by {{ c.author }}</span></button>
            }
          </li>
        }
      </ol>
      @if (!canModerate()) { <p class="muted">Hiding a comment needs Publish on Balita posts.</p> }
    }
    @if (hiding(); as c) {
      <app-confirm-dialog title="Hide comment" confirmLabel="Hide" [danger]="true" [busy]="busy()" [disabled]="reason().trim().length < 5" (confirm)="hide(c)" (cancel)="hiding.set(null)">
        <p>"{{ c.body }}" by {{ c.author }} leaves the app. You can restore it later.</p>
        <label class="field full">Why is it hidden? (at least 5 characters)
          <textarea rows="3" maxlength="300" aria-label="Why is it hidden? At least 5 characters" [value]="reason()" (input)="reason.set($any($event.target).value)"></textarea>
        </label>
      </app-confirm-dialog>
    }
  `,
  styles: `
    h3 { font-size: var(--fs-sm); font-weight: 600; }
    .cmts { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: var(--s-3); font-size: var(--fs-sm); }
    .cmts li { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-1); }
    .cmts li.hidden .body { color: var(--muted); text-decoration: line-through; }
    .who { font-weight: 600; } .body { overflow-wrap: anywhere; white-space: pre-line; }
    .btn.sm { min-height: var(--ctl-sm); }
    .btn.link { background: none; border: 0; padding: 0; color: var(--brand); text-decoration: underline; min-height: 0; }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field textarea { width: 100%; box-sizing: border-box; padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid #e2e8f0; font: inherit; resize: vertical; }
  `,
})
export class PostComments {
  private readonly api = inject(ContentApi);
  readonly postId = input.required<string>();
  readonly canModerate = input(false);
  protected readonly items = signal<StaffComment[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly hiding = signal<StaffComment | null>(null);
  protected readonly reason = signal('');
  protected readonly date = manilaDate;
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
      this.items.set([...res.items].sort((a, b) => a.created_at.localeCompare(b.created_at)));
    } catch (e) {
      if (generation === this.generation) this.error.set('Comments could not be loaded: ' + describeError(e));
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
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

  private async moderate(c: StaffComment, body: { action: 'hide' | 'restore'; reason?: string }) {
    this.busy.set(true);
    try {
      const saved = (await this.api.act('/staff/comments', c.id, 'moderate', body)) as unknown as StaffComment;
      this.items.update((all) => all.map((x) => (x.id === c.id ? { ...x, ...saved } : x)));
    } catch (e) {
      this.error.set('That did not save: ' + describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
}
