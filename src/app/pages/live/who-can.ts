import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { Icon } from '../../core/ui';
import { WaitingStep, WhoCan, WhoCanApi, WhoCanRound, anyOf, staffArea, staffName } from '../../core/who-can';

/**
 * Where a page waits for somebody else, or has no button for the person who opened it: why, and who can (28 Dec 2026).
 *
 *   <app-who-can step="barangay-update" [record]="x.id" lead="This update waits for approval." verb="approve or reject it"
 *     mine="You sent this update, so somebody else approves it." orElse="the Civil Registrar's office or another Super Admin" />
 *   <app-who-can tab="sakuna" item="Command & response" action="Close" lead="…" verb="close an incident" orElse="…" />
 *
 * `orElse` says it in roles while the names are read, and when they can't be. Nothing here is a button of its own: the step's
 * own buttons are shown by the page to whoever may press them.
 */
@Component({
  selector: 'app-who-can',
  imports: [Icon, RouterLink],
  template: `
    @if (shown()) {
      <p class="who" [class.nobody]="nobody()" [class.plain]="plain()">
        @if (!plain()) { <app-icon name="users" [size]="18" /> }
        <span
          >@if (first()) {<b>{{ first() }}</b>{{ ' ' }}}{{ then() }}
          @if (nobody() && canGive()) {
            <a routerLink="/access/admin-users">Open Admin users</a>
          }
        </span>
      </p>
    }
  `,
  styles: `
    :host { display: block; }
    :host:empty { display: none; }
    .who { display: flex; align-items: flex-start; gap: var(--s-2); margin: 0; padding: var(--s-2) var(--s-3); border: 1px solid var(--brand-200); border-radius: var(--r-md); background: var(--brand-50); color: var(--ink); font-size: var(--fs-sm); line-height: 1.5; }
    .who app-icon { flex: none; margin-top: var(--s-0); color: var(--brand-700); }
    .who b { font-weight: 500; }
    .who a { font-weight: 500; color: var(--brand-700); }
    .who.nobody { border-color: var(--gold-300); background: var(--gold-50); }
    .who.nobody app-icon { color: var(--gold-800); }
    .who.plain { padding: 0; border: 0; background: none; color: inherit; font-size: inherit; }
  `,
})
export class WhoCanNote {
  private readonly api = inject(WhoCanApi);
  private readonly access = inject(AccessService);
  private readonly round = inject(WhoCanRound);
  /** The record that waits… */
  readonly step = input<WaitingStep | null>(null);
  readonly record = input('');
  /** …or a right on a page: its tab, the page as Access control saves it, and the action. */
  readonly tab = input('');
  readonly item = input('');
  readonly action = input('');
  /** Only the staff who work in this barangay (its name): for a page about one record. */
  readonly barangay = input('');
  /** Read again when this changes (the record's version), and with the page's Refresh. */
  readonly version = input<unknown>(null);
  /** Why there is nothing to press, in one sentence. */
  readonly lead = input('');
  /** One line inside a note that already says why: no box and no sign of its own. */
  readonly plain = input(false);
  /** The same for whoever did the step before this one. */
  readonly mine = input('');
  /** "approve or reject it": what somebody else can do. */
  readonly verb = input('do this');
  /** Who that is in roles, until the names are here. */
  readonly orElse = input('');
  /** What to say when nobody can, where "give somebody the right" isn't the whole answer. */
  readonly ifNobody = input('');

  readonly answer = signal<WhoCan | null>(null);
  private seq = 0;
  private about = '';
  constructor() {
    effect(() => {
      const step = this.step(),
        record = this.record(),
        right = [this.tab(), this.item(), this.action(), this.barangay()] as const;
      this.version();
      this.round.n();
      untracked(() => {
        // Another record or another right: the last one's names are not its names, also not for a moment.
        const about = JSON.stringify([step, record, ...right]);
        if (about !== this.about) this.answer.set(null);
        this.about = about;
        void this.read(step, record, right);
      });
    });
  }
  private async read(step: WaitingStep | null, record: string, [tab, item, action, barangay]: readonly [string, string, string, string]) {
    const mine = ++this.seq;
    if (!this.api.enabled || (step ? !record : !(tab && item && action))) return this.answer.set(null);
    try {
      let a: WhoCan;
      if (step) a = await this.api.record(step, record);
      else {
        const [r] = await this.api.rights(tab, item, [action], barangay);
        a = { waiting: true, mine: false, needs: { item, action }, people: r?.people ?? [], total: r?.total ?? 0 };
      }
      if (mine === this.seq) this.answer.set(a);
    } catch {
      // An older server, no signal, or a record this person can't ask about: the roles say it (`orElse`).
      if (mine === this.seq) this.answer.set(null);
    }
  }

  protected readonly shown = computed(() => this.answer()?.waiting !== false && !!(this.first() || this.then()));
  protected readonly nobody = computed(() => this.answer()?.total === 0);
  /** Admin users opens for people who only look, too: they ask, as everyone else does. */
  protected readonly canGive = computed(
    () => canOpenSub(this.access.current(), 'access', 'admin-users') && can(this.access.current(), 'access', 'Permissions', 'Grant'),
  );
  protected readonly first = computed(() => (this.answer()?.mine && this.mine()) || this.lead());
  protected readonly then = computed(() => {
    const a = this.answer(),
      can = `Who can ${this.verb()}: `;
    if (!a) return this.orElse() ? can + this.orElse() + '.' : '';
    // A list or a page of the whole town: whoever works in some barangays only can do it there only.
    if (a.total) return can + anyOf(a.people.map(this.step() || this.barangay() ? staffName : staffArea), a.total) + '.';
    return (
      this.ifNobody() ||
      `Nobody else can ${this.verb()} yet. ${this.canGive() ? 'Give' : 'Ask the Super Admin to give'} somebody the right “${a.needs.action}” on ${a.needs.item}, in Admin users.`
    );
  });
}
