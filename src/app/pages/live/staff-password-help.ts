import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { ApiError, describeError } from '../../core/api-client';
import { dateTime } from '../../core/dates';
import { noAnswer } from '../../core/lost-answer';
import { StaffPassword } from '../../core/staff-password';
import type { StaffAccount } from '../../core/staff-accounts';
import { Toasts } from '../../core/toast';
import { ConfirmDialog } from './live-bits';

/**
 * How the Super Admin helps somebody who can't sign in (decided 26 Dec 2026): a link by email, or a one-time password for
 * whoever has no mailbox. It is shown once, to be read out; it opens nothing but the page where they choose their own.
 */
@Component({
  selector: 'app-staff-password-help',
  imports: [ConfirmDialog],
  template: `
    <span class="k">Password</span>
    <div class="v">
      @if (unread()) { <b>Couldn't be read now</b> <button type="button" class="btn small" (click)="read()">Try again</button> }
      @else if (can().reset === null) { <b>Reading…</b> }
      @else if (!can().reset) { <span class="s">Forgot their password? It can't be reset here yet. The system administrator can do it.</span> }
      @else if (given(); as g) {
        <b class="once">{{ g.password }}</b>
        <span class="s">Read it out to {{ name() }} now. It isn’t shown again. It works until {{ when(g.expires_at) }}, and only to choose their own password.</span>
        <button type="button" class="btn small" (click)="given.set(null)">I have read it out</button>
      } @else {
        <b>{{ said() || 'New here, or forgot it?' }}</b>
        @if (why()) { <span class="s">{{ why() }}</span> }
        <span class="acts">
          @if (can().link && email()) { <button type="button" class="btn small" [disabled]="busy()" (click)="link()">{{ busy() ? 'Sending…' : 'Email a password link' }}</button> }
          @if (!superAdmin()) { <button type="button" class="btn small" [disabled]="busy()" (click)="ask.set(true)">Give a one-time password</button> }
        </span>
      }
      @if (problem(); as p) { <p class="note bad" role="alert">{{ p }}</p> }
    </div>
    @if (ask()) {
      <app-confirm-dialog title="Give a one-time password?" confirmLabel="Give it" [busy]="busy()" (cancel)="ask.set(false)" (confirm)="oneTime()">
        <p>{{ name() }} is signed out everywhere, and the password they have now stops working. You see the new one once: read it out to them, by phone or in person.</p>
      </app-confirm-dialog>
    }
  `,
  styles: `
    :host { display: contents; } .k { color: var(--muted); } .v { grid-column: 2 / -1; min-width: 0; } .v > b { font-weight: 500; }
    .s { display: block; color: var(--muted); font-size: var(--fs-sm); line-height: 1.5; }
    .acts { display: flex; flex-wrap: wrap; gap: var(--s-2); margin-top: var(--s-2); }
    .v > b.once { display: block; font-size: var(--fs-xl); font-weight: 600; user-select: all; overflow-wrap: anywhere; }
    @media (max-width: 480px) { .v { grid-column: 1 / -1; order: 3; } }
  `,
})
export class StaffPasswordHelp {
  readonly user = input.required<StaffAccount>();
  private readonly passwords = inject(StaffPassword);
  private readonly toasts = inject(Toasts);
  protected readonly can = computed(() => ({ reset: this.passwords.reset(), link: this.passwords.link() }));
  protected readonly name = computed(() => this.user().name);
  protected readonly email = computed(() => this.user().email);
  protected readonly superAdmin = computed(() => this.user().super_admin);
  protected readonly why = computed(() =>
    this.superAdmin()
      ? this.can().link
        ? 'A Super Admin always gets a link by email.'
        : 'A Super Admin gets a link by email, and this server can’t send one yet.'
      : 'A link by email works for 24 hours. Without a mailbox, give a one-time password.',
  );
  /** The server didn't say what it can do. */
  protected readonly unread = signal(false);
  protected readonly ask = signal(false);
  protected readonly busy = signal(false);
  protected readonly said = signal('');
  protected readonly problem = signal('');
  protected readonly given = signal<{ password: string; expires_at: string } | null>(null);
  protected readonly when = dateTime;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.gone = true));
    this.read();
    // Another person in the same panel: nothing of the one before stays, least of all their password.
    effect(() => {
      this.user().id;
      untracked(() => {
        for (const s of [this.said, this.problem]) s.set('');
        this.given.set(null);
        this.ask.set(false);
      });
    });
  }

  protected read() {
    this.unread.set(false);
    void this.passwords.ask().catch(() => this.unread.set(true));
  }
  protected link() {
    return this.run(async (id) => {
      const r = await this.passwords.sendLink(id);
      const text = `Link sent to ${r.sent_to}. It works until ${dateTime(r.expires_at)}.`;
      // 29 Dec 2026: with another person open by now, only the corner says it; it names whose link it is.
      if (this.here(id)) this.said.set(text);
      this.toasts.success(text);
    });
  }
  protected oneTime() {
    return this.run(async (id) => {
      const name = this.user().name,
        given = await this.passwords.oneTime(id);
      if (this.here(id)) {
        this.given.set(given);
        this.toasts.success(`One-time password made for ${name}. Read it out to them now: it isn’t shown again.`);
      } else
        this.toasts.info(
          `A one-time password was made for ${name}, but ${this.gone ? 'this was closed before you could read it' : 'you opened someone else'}. Open ${name} again and make a new one.`,
        );
    });
  }
  /** Set when this part of the page was closed: what comes back then is said in the corner only. */
  private gone = false;
  private here(id: string) {
    return !this.gone && this.user().id === id;
  }
  private async run(act: (id: string) => Promise<unknown>) {
    if (this.busy()) return;
    const { id, name } = this.user();
    this.busy.set(true);
    this.problem.set('');
    this.said.set('');
    try {
      await act(id);
      if (this.user().id !== id) this.given.set(null);
    } catch (e) {
      const why =
        noAnswer(e) && !(e instanceof ApiError && e.status === 501)
          ? 'No answer came back. Try again: a newer link or password always replaces the one before.'
          : describeError(e);
      if (this.here(id)) this.problem.set(why);
      else this.toasts.error(`For ${name}: ${why}`);
    } finally {
      this.busy.set(false);
      this.ask.set(false);
    }
  }
}
