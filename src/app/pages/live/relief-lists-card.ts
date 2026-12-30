import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { shownFrom } from '../../core/dates';
import { noAnswer } from '../../core/lost-answer';
import { num } from '../../core/money';
import { ReliefApi } from '../../core/relief-api';
import { NoListWhy, ReliefList, ReliefListSource, ReliefLists, ReliefListsApi } from '../../core/relief-lists-api';
import { qtyUnit } from '../../core/relief-qty';
import { typedPart } from '../../core/typed-work';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { RELIEF_STYLES } from './relief-kit';

const WHY_NOT: Record<NoListWhy, string> = {
  NO_DISASTER: '',
  DISASTER_ENDED: 'The disaster has ended, so no new list is made for it.',
  OPERATION_NOT_OPEN: 'A list can be made while the operation is open.',
  NO_PROGRAM: 'No program gives each family relief in this operation yet. Add a program above first, then make a list.',
};

/**
 * On the page of a relief operation of a disaster (S9, decided 26 Dec 2026): its lists of families, and a new one. A list is
 * filled from who is inside the evacuation centers now and who stands in an approved damage report. It stays away on an older
 * server, and in an operation that belongs to no disaster.
 */
@Component({
  selector: 'app-relief-lists-card',
  imports: [FormsModule, RouterLink, Icon],
  template: `
    @if (data(); as d) {
      @if (d.why_not !== 'NO_DISASTER' || d.items.length) {
        <section class="rcard" aria-labelledby="op-lists">
          <div class="rtitle">
            <h2 id="op-lists">Relief by list</h2><span class="sp"></span>
            @if (d.can.make && !d.why_not && !making()) {
              <button type="button" class="btn small" (click)="start()"><app-icon name="plus" [size]="14" />Make a list</button>
            }
          </div>
          <p class="rhint">For many families at once: a list is approved one time, then each family gets its pack at the counter without a request in the app.</p>
          @if (failed()) {
            <p class="rnote warn" role="status">@if (reading()) { Reading the lists again… } @else { {{ failed() }} <button type="button" class="rlink" (click)="load()">Try again</button> }</p>
          }
          @if (making()) {
            <form class="make" (ngSubmit)="make()">
              <label class="rfield">Program
                <select name="rlc-program" [disabled]="sending()" [ngModel]="program()" (ngModelChange)="program.set($event)">
                  @for (p of d.programs; track p.key) {
                    <option [value]="p.key">{{ p.label }}: {{ amount(p.quantity, p.unit.unit_code) }} of {{ p.item.label }}</option>
                  }
                </select>
              </label>
              <label class="rfield">Barangay
                <select name="rlc-barangay" [disabled]="sending()" [ngModel]="barangay()" (ngModelChange)="barangay.set($event)">
                  <option value="">{{ whole() ? 'All barangays' : 'All my barangays' }}</option>
                  @for (b of places(); track b.id) { <option [value]="b.id">{{ b.name }}</option> }
                </select>
              </label>
              <label class="rfield">Name of the list
                <input name="rlc-name" maxlength="100" placeholder="For example: Covered court, morning" [disabled]="sending()" [ngModel]="name()" (ngModelChange)="name.set($event)" />
              </label>
              <fieldset [disabled]="sending()">
                <legend>Families</legend>
                <label class="tick"><input type="checkbox" name="rlc-centers" [ngModel]="centers()" (ngModelChange)="centers.set($event)" />Inside an evacuation center now</label>
                <label class="tick"><input type="checkbox" name="rlc-damage" [ngModel]="damage()" (ngModelChange)="damage.set($event)" />Named in an approved damage report of this disaster</label>
                <p class="rhint">{{ centers() || damage() ? 'You can add more families by hand afterwards.' : 'The list starts empty, and you add the families by hand.' }}</p>
              </fieldset>
              @if (problem()) {
                <p class="rnote bad" role="alert">{{ problem() }}</p>
              }
              <div class="racts">
                <button type="submit" class="btn primary" [disabled]="sending()">{{ sending() ? 'Making the list…' : unsure() ? 'Send again' : 'Make the list' }}</button>
                <button type="button" class="btn" [disabled]="sending()" (click)="stop()">Cancel</button>
              </div>
            </form>
          } @else if (d.why_not && words(d.why_not)) {
            <p class="rhint">{{ words(d.why_not) }}</p>
          }
          @if (d.items.length) {
            <ul class="lists">
              @for (l of d.items; track l.id) {
                <li>
                  <span class="who"><a class="rlink" [routerLink]="['/sakuna/relief-and-logistics/lists', l.id]">{{ l.name }}</a><small>{{ l.program.label }}, {{ amount(l.quantity, l.unit.unit_code) }} each</small></span>
                  <span class="pill {{ tone(l) }}">{{ status(l) }}</span>
                  <span class="n">{{ l.status === 'draft' ? families(l.families) : num(l.given) + ' of ' + families(l.families) + ' got their pack' }}</span>
                </li>
              }
            </ul>
          }
        </section>
      }
    } @else if (failed()) {
      <section class="rcard" aria-labelledby="op-lists">
        <div class="rtitle"><h2 id="op-lists">Relief by list</h2></div>
        <p class="rnote warn" role="status">@if (reading()) { Reading the lists again… } @else { {{ failed() }} <button type="button" class="rlink" (click)="load()">Try again</button> }</p>
      </section>
    }
  `,
  styles: [
    RELIEF_STYLES,
    `
      :host:empty { display: none; }
      .rcard > .rhint { font-size: var(--fs-sm); }
      .make { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: var(--s-3); padding: var(--s-3); border-radius: var(--r-md); background: var(--paper); }
      .make > :is(fieldset, .racts, .rnote) { grid-column: 1 / -1; }
      fieldset { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-5); margin: 0; padding: 0; border: 0; min-width: 0; }
      fieldset .rhint { flex: 1 0 100%; }
      legend { padding: 0 0 var(--s-1); font-size: var(--fs-sm); color: var(--text); }
      .tick { display: inline-flex; align-items: center; gap: var(--s-2); min-height: var(--ctl); font-size: var(--fs-sm); color: var(--ink); }
      .lists { margin: 0; padding: 0; list-style: none; display: grid; }
      .lists > li { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(9rem, auto); align-items: center; gap: var(--s-1) var(--s-4); padding: var(--s-2) 0; border-top: 1px solid var(--line); font-size: var(--fs-sm); }
      .who { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-0); min-width: 0; overflow-wrap: anywhere; }
      .who small { font-size: var(--fs-xs); color: var(--muted); }
      .n { text-align: right; color: var(--ink); }
      @media (max-width: 640px) { .lists > li { grid-template-columns: minmax(0, 1fr) auto; } .n { grid-column: 1 / -1; text-align: left; } }
    `,
  ],
})
export class ReliefListsCard {
  /** The operation's number. */
  readonly operation = input.required<string>();
  /** Goes up with every reading of the page, so the lists are as new as the rest. */
  readonly turn = input(0);
  private readonly toasts = inject(Toasts);
  private readonly api = inject(ReliefListsApi);
  private readonly relief = inject(ReliefApi);
  private readonly access = inject(AccessService);
  private readonly router = inject(Router);
  protected readonly num = num;
  protected readonly amount = qtyUnit;
  protected readonly families = (n: number) => `${num(n)} ${n === 1 ? 'family' : 'families'}`;
  readonly data = signal<ReliefLists | null>(null);
  protected readonly failed = signal('');
  readonly making = signal(false);
  protected readonly program = signal('');
  protected readonly barangay = signal('');
  protected readonly name = signal('');
  protected readonly centers = signal(true);
  protected readonly damage = signal(true);
  protected readonly sending = signal(false);
  protected readonly unsure = signal(false);
  protected readonly problem = signal('');
  protected readonly places = signal<{ id: string; name: string }[]>([]);
  protected readonly whole = computed(() => this.access.current().superAdmin || this.access.current().scope === 'lgu');
  private readAt = '';
  private key = '';
  private epoch = 0;

  constructor() {
    typedPart(() => (this.making() && this.name().trim() ? { list: this.name() } : null));
    effect(() => {
      this.operation();
      this.turn();
      untracked(() => void this.load());
    });
  }
  protected words(why: NoListWhy) {
    return WHY_NOT[why];
  }
  protected status(l: ReliefList) {
    return l.status === 'draft' ? 'To approve' : l.given >= l.families ? 'All handed out' : 'Handing out';
  }
  protected tone(l: ReliefList) {
    return l.status === 'draft' ? 'tone-gold' : l.given >= l.families ? 'tone-green' : 'tone-blue';
  }
  async load() {
    const epoch = ++this.epoch;
    this.reading.set(true);
    try {
      const d = await this.api.lists(this.operation());
      if (epoch !== this.epoch) return;
      this.data.set(d);
      this.readAt = new Date().toISOString();
      this.failed.set('');
      if (!d.programs.some((p) => p.key === this.program())) this.program.set(d.programs[0]?.key ?? '');
    } catch (e) {
      if (epoch !== this.epoch) return;
      // An older server has no lists, and staff of another relief office aren't sent these.
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
        this.data.set(null);
        this.failed.set('');
      } else if (this.data()) this.failed.set('The lists could not be read again. ' + describeError(e) + shownFrom(this.readAt));
      else this.failed.set('The lists could not be read. ' + describeError(e));
    } finally {
      if (epoch === this.epoch) this.reading.set(false);
    }
  }
  protected readonly reading = signal(false);
  protected start() {
    this.key = crypto.randomUUID();
    this.problem.set('');
    this.unsure.set(false);
    this.name.set('');
    this.making.set(true);
    if (!this.places().length) void this.readPlaces();
  }
  protected stop() {
    this.making.set(false);
    // A press without an answer may have made the list all the same.
    if (this.unsure()) void this.load();
  }
  private async readPlaces() {
    try {
      const scope = this.access.current().scope,
        all = await this.relief.barangays();
      this.places.set(
        (this.whole() ? all : all.filter((b) => (scope as string[]).includes(b.name))).sort((a, b) => a.name.localeCompare(b.name)),
      );
    } catch {
      // Without the names the list is made for every barangay the person covers.
    }
  }
  protected async make() {
    if (this.sending()) return;
    this.sending.set(true);
    this.problem.set('');
    const sources: ReliefListSource[] = [
      ...(this.centers() ? (['centers'] as const) : []),
      ...(this.damage() ? (['damage'] as const) : []),
    ];
    try {
      const made = await this.api.make(this.operation(), {
        client_uuid: this.key,
        program_key: this.program(),
        name: this.name().trim(),
        sources,
        barangay_ids: this.barangay() ? [this.barangay()] : [],
      });
      this.making.set(false);
      this.toasts.success('Hand-out list made: ' + made.list.name + '.');
      void this.router.navigate(['/sakuna/relief-and-logistics/lists', made.list.id]);
    } catch (e) {
      this.unsure.set(noAnswer(e));
      if (!this.unsure()) this.key = crypto.randomUUID();
      this.problem.set(
        this.unsure() ? 'No answer came back, so the list may be made already. Press Send again: it is made only once.' : describeError(e),
      );
    } finally {
      this.sending.set(false);
    }
  }
}
