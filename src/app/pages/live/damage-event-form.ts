import { Component, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DamageApi, DamageEvent, damageError } from '../../core/damage-api';
import { Toasts } from '../../core/toast';

/**
 * "New event": the disaster an assessment is filed under. One small card, opened from the New assessment form and from
 * the Damage & needs page when there is no event yet (owner, 17 Dec 2026). The host shows it only to municipal staff who
 * may consolidate assessments; the server checks again.
 */
@Component({
  selector: 'app-damage-event-form',
  imports: [FormsModule],
  template: `
    <section class="card evform" aria-labelledby="ev-h">
      <h2 id="ev-h">New event</h2>
      <p>Real disasters only. The name and date can’t be changed later.</p>
      <form (ngSubmit)="add()">
        <label class="field">Name of the disaster<span class="req-mark" aria-hidden="true">*</span><input name="ev-name" maxlength="200" aria-required="true" autocomplete="off" [ngModel]="name()" (ngModelChange)="edit(name, $event)" /></label>
        <label class="field">Date it started<span class="req-mark" aria-hidden="true">*</span><input name="ev-date" type="date" aria-required="true" [ngModel]="started()" (ngModelChange)="edit(started, $event)" /></label>
        <div class="acts"><button type="button" class="btn" (click)="closed.emit()">Cancel</button><button class="btn primary" [disabled]="busy() || !name().trim() || !started()">Add event</button></div>
      </form>
      @if (error()) { <p class="bad" role="alert">{{ error() }}</p> }
    </section>
  `,
  styles: `
    .evform { display: flex; flex-direction: column; gap: var(--s-3); text-align: left; }
    h2 { font-size: var(--fs-lg); font-weight: 600; color: var(--ink); } p { margin: 0; color: var(--slate); font-size: var(--fs-sm); }
    form { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) auto; align-items: end; gap: var(--s-3) var(--s-4); }
    .field { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; font-size: var(--fs-md); }
    input { width: 100%; min-height: var(--ctl-lg); padding: var(--s-2) var(--s-3); border: 1px solid var(--slate); border-radius: var(--r-md); background: var(--white); color: var(--ink); }
    .acts { display: flex; gap: var(--s-2); } .acts .btn { min-height: var(--ctl-lg); }
    .bad { color: var(--rose); }
    @media (max-width: 760px) { form { grid-template-columns: minmax(0, 1fr); } .acts .primary { flex: 1; justify-content: center; } }
  `,
})
export class DamageEventForm {
  private readonly api = inject(DamageApi);
  private readonly toasts = inject(Toasts);
  readonly added = output<DamageEvent>();
  readonly closed = output<void>();
  protected readonly name = signal('');
  protected readonly started = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** One key per set of details, so pressing twice (or again after a lost reply) adds one event. */
  private key = crypto.randomUUID();

  protected edit(field: typeof this.name, value: string) {
    field.set(value);
    this.key = crypto.randomUUID();
    this.error.set('');
  }
  async add() {
    if (this.busy() || !this.name().trim() || !this.started()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const event = await this.api.createEvent({ client_uuid: this.key, name: this.name(), started_on: this.started() });
      this.toasts.success('Disaster event added: ' + event.name + '.');
      this.added.emit(event);
    } catch (e) {
      this.error.set(damageError(e));
    } finally {
      this.busy.set(false);
    }
  }
}
