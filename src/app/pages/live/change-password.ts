import { Component, ElementRef, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AccessService } from '../../core/access';
import { ApiError, describeError, fieldProblems } from '../../core/api-client';
import { noAnswer } from '../../core/lost-answer';
import { PasswordChanged, StaffPassword, meetsPasswordRule } from '../../core/staff-password';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { BackLink } from '../back-link';

type Field = 'current' | 'next' | 'again';
const SAY = {
  currentEmpty: 'Enter your current password.',
  currentWrong: 'The current password is not right.',
  rule: 'The new password does not meet the rule above.',
  // It met the rule here, so the server has a stricter one: "the rule above" would not help.
  refused: 'This new password is not accepted. Choose a stronger one.',
  same: 'Choose a password that is different from the current one.',
  again: 'The two new passwords are not the same.',
};

/**
 * W11: a staff member changes their own password, whatever their access. What is typed stays in the page's boxes only:
 * never in storage, an address, a toast or the typed-work saver, so leaving the page simply forgets it.
 */
@Component({
  selector: 'app-change-password',
  host: { class: 'detail' },
  imports: [BackLink, Icon],
  template: `
    <a class="back" appBackLink="/" #bk="back"><app-icon name="back" [size]="16" />{{ bk.label('My first page') }}</a>
    <section class="card stack box" aria-labelledby="cp-h">
      <h1 id="cp-h">Change password</h1>
      @if (access.viewingAs()) {
        <p class="note" role="status">You can change only your own password. Go back to your own view first.</p>
      } @else if (offered() === false) {
        <p class="note" role="status">Changing your password is not available here.</p>
      } @else if (problem(); as p) {
        <div class="note bad" role="alert">{{ p }} <button type="button" class="btn small" (click)="ask()">Try again</button></div>
      } @else if (offered() === null) {
        <p class="note" role="status">Loading…</p>
      } @else {
        <!-- Ella (27 Dec 2026): what the password needs stands beside the boxes, ticked off while it is typed, so no half of the page is blank. -->
        <div class="two"><div class="needs">
        <p id="cp-rule">Your new password needs 8 to 128 characters, with at least one capital letter, one small letter, one number and one special character such as ! or #.</p>
        <ul class="rules" aria-hidden="true">@for (n of needs(); track n.label) { <li [class.ok]="n.ok"><app-icon [name]="n.ok ? 'check' : 'minus'" [size]="16" />{{ n.label }}</li> }</ul>
        <p class="muted">Other places where you are signed in will be signed out. You stay signed in here.</p>
        </div><div class="stack fill">
        @if (done()) { <p class="note ok" role="status">{{ done() }}</p> }
        <form class="stack" (submit)="submit($event)" novalidate>
          @for (f of fields; track f.key) {
            <div class="field">
              <label [for]="'cp-' + f.key">{{ f.label }}<span class="req-mark" aria-hidden="true">*</span></label>
              <span class="control">
                <input [id]="'cp-' + f.key" [type]="shown()[f.key] ? 'text' : 'password'" [autocomplete]="f.auto" aria-required="true" spellcheck="false" autocapitalize="off"
                  [value]="typed()[f.key]" (input)="type(f.key, $any($event.target).value)" [readOnly]="busy()"
                  [attr.aria-invalid]="wrong()[f.key] ? 'true' : null" [attr.aria-describedby]="described(f.key)" />
                <button type="button" class="eye" (click)="toggle(f.key)" [attr.aria-label]="(shown()[f.key] ? 'Hide ' : 'Show ') + f.label.toLowerCase()" [attr.aria-pressed]="!!shown()[f.key]">{{ shown()[f.key] ? 'Hide' : 'Show' }}</button>
              </span>
              @if (wrong()[f.key]; as w) { <p class="note bad" [id]="'cp-' + f.key + '-e'" role="alert">{{ w }}</p> }
            </div>
          }
          @if (error()) { <p class="note bad" role="alert">{{ error() }}</p> }
          <button type="submit" class="btn primary" [disabled]="busy()">{{ busy() ? 'Changing…' : 'Change password' }}</button>
        </form></div></div>
      }
    </section>
  `,
  styles: `
    .box { gap: var(--s-3); } .fill { gap: var(--s-3); min-width: 0; }
    .two { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s-5); } @media (min-width: 900px) { .two { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
    .needs { display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-4); border-radius: var(--r-md); background: var(--brand-wash); } .needs p { margin: 0; }
    .rules { flex: 1 1 auto; list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; justify-content: space-evenly; gap: var(--s-2); }
    .rules li { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-md); color: var(--text); } .rules li.ok { color: var(--green); font-weight: 500; }
    .box form { flex: 1 1 auto; justify-content: space-between; }
    h1 { font-size: var(--fs-xl); font-weight: 600; } p { font-size: var(--fs-md); line-height: 1.55; }
    form { gap: var(--s-3); } form .btn.primary { align-self: flex-start; }
    .control { position: relative; display: flex; align-items: center; }
    .control input { width: 100%; padding-right: calc(var(--s-8) + var(--s-7)); }
    .eye { position: absolute; right: var(--s-1); min-height: var(--ctl-sm); padding: 0 var(--s-3); border: 0; border-radius: var(--r-sm); background: transparent; color: var(--brand-700); font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
    .eye:hover { background: var(--brand-50); }
  `,
})
export class ChangePasswordPage {
  protected readonly access = inject(AccessService);
  private readonly passwords = inject(StaffPassword);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly fields: readonly { key: Field; label: string; auto: 'current-password' | 'new-password' }[] = [
    { key: 'current', label: 'Current password', auto: 'current-password' },
    { key: 'next', label: 'New password', auto: 'new-password' },
    { key: 'again', label: 'New password again', auto: 'new-password' },
  ];
  protected readonly offered = this.passwords.offered;
  /** The server could not be asked whether it offers this. */
  protected readonly problem = signal('');
  protected readonly typed = signal<Record<Field, string>>({ current: '', next: '', again: '' });
  protected readonly shown = signal<Partial<Record<Field, boolean>>>({});
  /** What a new password needs, each ticked off as it is typed (the server checks the same). */
  protected readonly needs = computed(() => {
    const v = this.typed().next;
    return [
      { label: '8 to 128 characters', ok: v.length >= 8 && v.length <= 128 },
      { label: 'A capital letter', ok: /[A-Z]/.test(v) },
      { label: 'A small letter', ok: /[a-z]/.test(v) },
      { label: 'A number', ok: /\d/.test(v) },
      { label: 'A special character, such as ! or #', ok: /[^A-Za-z0-9]/.test(v) },
    ];
  });
  /** What is wrong with each box, shown under it. */
  protected readonly wrong = signal<Partial<Record<Field, string>>>({});
  protected readonly error = signal('');
  protected readonly done = signal('');
  protected readonly busy = signal(false);

  constructor() {
    void this.ask();
  }

  /** The lines a screen reader reads with a box: the rule, and what is wrong. */
  protected described(f: Field) {
    return [f === 'next' ? 'cp-rule' : '', this.wrong()[f] ? 'cp-' + f + '-e' : ''].filter(Boolean).join(' ') || null;
  }

  protected async ask() {
    this.problem.set('');
    try {
      await this.passwords.ask();
    } catch (e) {
      this.problem.set(describeError(e));
    }
  }

  protected type(f: Field, value: string) {
    this.typed.update((t) => ({ ...t, [f]: value }));
    this.wrong.update((w) => ({ ...w, [f]: undefined }));
    this.error.set('');
    this.done.set('');
  }

  protected toggle(f: Field) {
    this.shown.update((s) => ({ ...s, [f]: !s[f] }));
  }

  /** Shows what is wrong and goes to the first box that needs fixing. */
  private refuse(wrong: Partial<Record<Field, string>>) {
    this.wrong.set(wrong);
    const first = this.fields.find((f) => wrong[f.key]);
    if (first) this.host.nativeElement.querySelector<HTMLInputElement>('#cp-' + first.key)?.focus();
  }

  protected async submit(event: Event) {
    event.preventDefault();
    if (this.busy()) return;
    this.done.set('');
    this.error.set('');
    const { current, next, again } = this.typed();
    const wrong: Partial<Record<Field, string>> = {};
    if (!current) wrong.current = SAY.currentEmpty;
    if (!meetsPasswordRule(next)) wrong.next = SAY.rule;
    else if (next === current) wrong.next = SAY.same;
    if (next !== again) wrong.again = SAY.again;
    if (Object.keys(wrong).length) return this.refuse(wrong);

    this.wrong.set({});
    this.busy.set(true);
    const who = this.access.signedIn()?.id;
    let reply: PasswordChanged;
    try {
      reply = await this.passwords.change(current, next);
    } catch (e) {
      this.busy.set(false);
      return this.failed(e);
    }
    this.busy.set(false);
    this.typed.set({ current: '', next: '', again: '' });
    this.shown.set({});
    if (reply.session_kept) {
      this.toasts.success('Your password is changed.');
      return this.done.set(changedText(reply.sessions_ended));
    }
    // This sign-in ended too: sign-in says why. The sign-in route signs the person out (`guestGuard`).
    if (this.access.signedIn()?.id === who)
      void this.router.navigateByUrl('/sign-in', { info: { signOut: true }, state: { passwordChanged: true } });
  }

  private failed(e: unknown) {
    if (e instanceof ApiError) {
      if (e.code === 'CURRENT_PASSWORD_WRONG') return this.refuse({ current: SAY.currentWrong });
      if (e.code === 'PASSWORD_SAME') return this.refuse({ next: SAY.same });
      if (e.code === 'VIEW_AS_FORBIDDEN') return this.error.set('You can change only your own password.');
      if (e.code === 'VALIDATION_FAILED')
        return this.refuse(
          fieldProblems(e).some((p) => p.path.includes('current_password')) ? { current: SAY.currentWrong } : { next: SAY.refused },
        );
    }
    // The change may have gone through even though no answer came back.
    this.error.set(
      noAnswer(e) && !(e instanceof ApiError && e.status === 501)
        ? 'No answer came back, so your password may or may not be changed. Try again. If your current password is not right any more, the new one is already in use.'
        : describeError(e),
    );
  }
}

/** "You were signed out in 2 other places." is left out when there were none. */
function changedText(places: number): string {
  const said = 'Your password is changed.';
  return places > 0 ? `${said} You were signed out in ${places} other ${places === 1 ? 'place' : 'places'}.` : said;
}
