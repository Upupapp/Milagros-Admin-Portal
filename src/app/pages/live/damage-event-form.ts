import { Component, inject, output, signal } from '@angular/core';
import { Clock } from '../../core/clock';
import { ServerClock } from '../../core/server-clock';
import { DamageApi, DamageEvent, damageError, noAnswerLine } from '../../core/damage-api';
import { PinnedDisasters } from '../../core/disasters-api';
import { noAnswer } from '../../core/lost-answer';
import {
  DisasterStart,
  blankDisasterStart,
  disasterStartBody,
  disasterStartErrors,
  firstDisasterStartError,
} from '../../core/disaster-start';
import { Toasts } from '../../core/toast';
import { typedPart, typedWork } from '../../core/typed-work';
import { DisasterStartFields } from './disaster-start-fields';

/**
 * "New event": the disaster an assessment is filed under. One small card, opened from the New assessment form and from
 * the Damage & needs page when there is no event yet (owner, 17 Dec 2026). The host shows it only to municipal staff who
 * may consolidate assessments; the server checks again. DR-1 (24 Dec 2026): it asks what the Disasters page's start form
 * asks (`app-disaster-start-fields`), so a disaster started here keeps its kind and signal level instead of "Other".
 */
@Component({
  selector: 'app-damage-event-form',
  imports: [DisasterStartFields],
  template: `
    <section class="card evform" aria-labelledby="ev-h">
      <h2 id="ev-h">Start a disaster record</h2>
      <p>Real disasters only. The name and start day can’t be changed later.</p>
      <!-- DR-1 (24 Dec 2026): the same fields and rules as the Disasters page's start form; the kind is required. -->
      <form novalidate (submit)="$event.preventDefault(); add()">
        <div class="evgrid"><app-disaster-start-fields prefix="ev" [(value)]="draft" [tried]="tried()" [disabled]="busy()" /></div>
        @if (error()) { <p class="bad" role="alert">{{ error() }}</p> }
        <div class="acts"><button type="button" class="btn" (click)="cancel()">Cancel</button><button type="submit" class="btn primary" [disabled]="busy()">Start disaster record</button></div>
      </form>
    </section>
  `,
  styles: `
    .evform { display: flex; flex-direction: column; gap: var(--s-3); text-align: left; }
    h2 { font-size: var(--fs-lg); font-weight: 600; color: var(--ink); } p { margin: 0; color: var(--slate); font-size: var(--fs-sm); }
    form { display: flex; flex-direction: column; gap: var(--s-3); }
    .evgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 200px), 1fr)); gap: var(--s-3); }
    .acts { display: flex; justify-content: flex-end; gap: var(--s-2); } .acts .btn { min-height: var(--ctl-lg); }
    .bad { color: var(--rose); }
    @media (max-width: 760px) { .acts .primary { flex: 1; justify-content: center; } }
  `,
})
export class DamageEventForm {
  private readonly api = inject(DamageApi);
  private readonly pinned = inject(PinnedDisasters);
  private readonly toasts = inject(Toasts);
  private readonly clock = inject(Clock);
  private readonly serverClock = inject(ServerClock);
  readonly added = output<DamageEvent>();
  readonly closed = output<void>();
  protected readonly draft = signal<DisasterStart>(blankDisasterStart(this.serverClock.today(this.clock.now())));
  protected readonly tried = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** One key per set of details, so pressing twice (or again after a lost reply) adds one event. */
  private key = crypto.randomUUID();
  private sent = '';
  /** Cancel, and the button that opened this card, ask before what was typed is lost; the page asks for a link or Back. */
  readonly typed = typedWork({
    read: () => this.draft(),
    ask: 'The new disaster isn’t started yet. Close this and discard what you typed?',
  });

  constructor() {
    typedPart(() => (this.typed.dirty() ? this.draft() : null));
  }

  cancel() {
    if (this.typed.leave()) this.closed.emit();
  }

  async add() {
    if (this.busy()) return;
    this.clock.tick();
    const errors = disasterStartErrors(this.draft(), this.serverClock.today(this.clock.now())),
      first = firstDisasterStartError(errors);
    if (first) {
      this.tried.set(true);
      document.getElementById('ev-' + first)?.focus();
      return;
    }
    const body = disasterStartBody(this.draft()),
      same = JSON.stringify(body);
    // Changed details are a new event; the same details sent again keep their key.
    if (this.sent && this.sent !== same) this.key = crypto.randomUUID();
    this.sent = same;
    this.busy.set(true);
    this.error.set('');
    try {
      const event = await this.api.createEvent({ client_uuid: this.key, ...body });
      void this.pinned.refresh(true);
      this.toasts.success('Disaster record started: ' + event.name + '.');
      this.typed.settled();
      this.added.emit(event);
    } catch (e) {
      // RG4g (25 Dec 2026): the record may be started already; the same details keep their key, so pressing again is safe.
      this.error.set(
        noAnswer(e)
          ? noAnswerLine(
              e,
              'it isn’t clear whether the disaster record was started. What you typed is kept.',
              'press Start disaster record again with the same details: it is never started twice.',
            )
          : damageError(e),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
