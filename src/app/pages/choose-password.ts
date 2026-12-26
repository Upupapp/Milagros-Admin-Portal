import { Component, ElementRef, inject, input, output, signal } from '@angular/core';
import { ApiError, describeError } from '../core/api-client';
import { noAnswer } from '../core/lost-answer';
import { meetsPasswordRule } from '../core/staff-password';

type Field = 'next' | 'again';

/**
 * Two boxes and a button: a new password, typed twice. For the link in a staff member's email (set-password.ts) and for the
 * one-time password at sign-in (sign-in.ts), decided 26 Dec 2026. What is typed stays in the boxes only; `save` does the rest.
 */
@Component({
  selector: 'app-choose-password',
  template: `
    <form class="detail stack" (submit)="submit($event)" novalidate>
      <p id="np-rule">It needs 8 to 128 characters, with at least one capital letter, one small letter, one number and one special character such as ! or #.</p>
      @for (f of fields; track f.key) {
        <div class="field">
          <label [for]="'np-' + f.key">{{ f.label }}<span class="req-mark" aria-hidden="true">*</span></label>
          <span class="control">
            <input [id]="'np-' + f.key" [type]="shown() ? 'text' : 'password'" autocomplete="new-password" aria-required="true" spellcheck="false" autocapitalize="off"
              [value]="typed()[f.key]" (input)="type(f.key, $any($event.target).value)" [readOnly]="busy()"
              [attr.aria-invalid]="wrong()[f.key] ? 'true' : null" [attr.aria-describedby]="wrong()[f.key] ? 'np-' + f.key + '-e' : f.key === 'next' ? 'np-rule' : null" />
            @if (f.key === 'next') { <button type="button" class="eye" (click)="shown.set(!shown())" [attr.aria-label]="shown() ? 'Hide the passwords' : 'Show the passwords'" [attr.aria-pressed]="shown()">{{ shown() ? 'Hide' : 'Show' }}</button> }
          </span>
          @if (wrong()[f.key]; as w) { <p class="note bad" [id]="'np-' + f.key + '-e'" role="alert">{{ w }}</p> }
        </div>
      }
      @if (error()) { <p class="note bad" role="alert">{{ error() }}</p> }
      <button type="submit" class="btn primary" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save my password' }}</button>
    </form>
  `,
  styles: `
    form { gap: var(--s-3); } p { font-size: var(--fs-md); line-height: 1.55; }
    .control { position: relative; display: flex; align-items: center; }
    .control input { width: 100%; padding-right: calc(var(--s-8) + var(--s-7)); }
    .eye { position: absolute; right: var(--s-1); min-height: var(--ctl-sm); padding: 0 var(--s-3); border: 0; border-radius: var(--r-sm); background: transparent; color: var(--brand-700); font-size: var(--fs-sm); font-weight: 500; }
    .eye:hover { background: var(--brand-50); }
    .btn.primary { width: 100%; justify-content: center; }
  `,
})
export class ChoosePassword {
  /** Saves the password typed; what it throws is said here. */
  readonly save = input.required<(password: string) => Promise<void>>();
  /** The password they came with, which can't be the new one. */
  readonly not = input('');
  readonly saved = output();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly fields: readonly { key: Field; label: string }[] = [
    { key: 'next', label: 'New password' },
    { key: 'again', label: 'New password again' },
  ];
  protected readonly typed = signal<Record<Field, string>>({ next: '', again: '' });
  protected readonly wrong = signal<Partial<Record<Field, string>>>({});
  protected readonly shown = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected type(f: Field, value: string) {
    this.typed.update((t) => ({ ...t, [f]: value }));
    this.wrong.update((w) => ({ ...w, [f]: undefined }));
    this.error.set('');
  }
  private refuse(wrong: Partial<Record<Field, string>>) {
    this.wrong.set(wrong);
    this.host.nativeElement.querySelector<HTMLInputElement>('#np-' + (wrong.next ? 'next' : 'again'))?.focus();
  }

  protected async submit(event: Event) {
    event.preventDefault();
    if (this.busy()) return;
    this.error.set('');
    const { next, again } = this.typed();
    if (!meetsPasswordRule(next)) return this.refuse({ next: 'The new password does not meet the rule above.' });
    if (this.not() && next === this.not()) return this.refuse({ next: 'Choose a password that is different from the one-time password.' });
    if (next !== again) return this.refuse({ again: 'The two passwords are not the same.' });
    this.wrong.set({});
    this.busy.set(true);
    try {
      await this.save()(next);
      this.typed.set({ next: '', again: '' });
      this.saved.emit();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION_FAILED')
        this.refuse({ next: 'This new password is not accepted. Choose a stronger one.' });
      else
        this.error.set(
          noAnswer(e)
            ? 'No answer came back, so your password may already be saved. Try to sign in with the new one first.'
            : describeError(e),
        );
    } finally {
      this.busy.set(false);
    }
  }
}
