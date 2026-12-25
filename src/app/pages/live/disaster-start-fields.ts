import { Component, computed, effect, inject, input, model, untracked } from '@angular/core';
import { HAZARDS, HAZARD_LABEL, Hazard, LEVELS, LEVEL_LABEL, usesSignal } from '../../core/disasters-api';
import { Clock } from '../../core/clock';
import { ServerClock } from '../../core/server-clock';
import {
  DISASTER_NAME_MAX,
  DISASTER_START_MIN,
  DisasterStart,
  DisasterStartField,
  disasterStartErrors,
  freshDisasterStart,
  startLongAgo,
  withDisasterField,
} from '../../core/disaster-start';
import { fmtDate } from '../../core/dates';

/**
 * DR-1 (Sakuna data review, 24 Dec 2026): the fields of "Start a disaster", the same on the Disasters page, Damage &
 * needs' New event and Relief's new operation. The host keeps the draft, its buttons and where it is sent; this shows
 * Name, Kind (required, nothing chosen first), Signal level (typhoon and storm surge only) and Started on, each with the
 * line that says what to fix once Start was pressed with it missing. The fields flow into the host's grid.
 */
@Component({
  selector: 'app-disaster-start-fields',
  template: `
    <label class="field wide"
      >Name<span class="req-mark" aria-hidden="true">*</span
      ><input
        [id]="prefix() + '-name'"
        type="text"
        [attr.maxlength]="nameMax"
        required
        aria-required="true"
        autocomplete="off"
        [disabled]="disabled()"
        [attr.aria-invalid]="!!errors().name || null"
        [attr.aria-describedby]="errors().name ? prefix() + '-name-e' : null"
        [value]="value().name"
        (input)="set('name', $any($event.target).value)"
        placeholder="For example, Bagyong Opong"
      />@if (errors().name) {
        <span [id]="prefix() + '-name-e'" class="ferr">{{ errors().name }}</span>
      }</label
    >
    <label class="field"
      >Kind<span class="req-mark" aria-hidden="true">*</span
      ><select
        [id]="prefix() + '-hazard'"
        required
        aria-required="true"
        [disabled]="disabled()"
        [attr.aria-invalid]="!!errors().hazard || null"
        [attr.aria-describedby]="errors().hazard ? prefix() + '-hazard-e' : null"
        (change)="set('hazard', $any($event.target).value)"
      >
        <option value="" [selected]="!value().hazard">Choose the kind</option>
        @for (h of hazards; track h) {
          <option [value]="h" [selected]="h === value().hazard">{{ hazardLabel[h] }}</option>
        }</select
      >@if (errors().hazard) {
        <span [id]="prefix() + '-hazard-e'" class="ferr">{{ errors().hazard }}</span>
      }</label
    >
    <!-- FI-41: PAGASA signals are for typhoons and their storm surge; other kinds are saved with no signal. -->
    @if (signal()) {
      <label class="field"
        >Signal level<select [id]="prefix() + '-level'" [disabled]="disabled()" (change)="set('level', $any($event.target).value)">
          @for (l of levels; track l) {
            <option [value]="l" [selected]="l === value().level">{{ levelLabel[l] }}</option>
          }
        </select></label
      >
    }
    <label class="field"
      >Started on<span class="req-mark" aria-hidden="true">*</span
      ><input
        [id]="prefix() + '-start'"
        type="date"
        required
        aria-required="true"
        [min]="earliest"
        [max]="latest()"
        [disabled]="disabled()"
        [attr.aria-invalid]="!!errors().start || null"
        [attr.aria-describedby]="prefix() + '-start-h' + (errors().start ? ' ' + prefix() + '-start-e' : '')"
        [value]="value().started_on"
        (input)="set('started_on', $any($event.target).value)"
      />@if (errors().start) {
        <span [id]="prefix() + '-start-e'" class="ferr">{{ errors().start }}</span>
      }
      <!-- Matrix S S7.5 (25 Dec 2026): a damage report can't be dated before this day, and it can't be changed later; a
           drought is often declared weeks after it began. -->
      <span [id]="prefix() + '-start-h'" class="hint">The day it began, even if it is declared later. Damage reports can’t be dated before it.</span></label
    >
    <!-- J2 (25 Dec 2026): a slip of the year can’t be corrected after Start; a drought really can begin long before. -->
    @if (longAgo()) {
      <label class="year"
        ><input
          type="checkbox"
          [id]="prefix() + '-year-ok'"
          [disabled]="disabled()"
          [checked]="value().year_ok === value().started_on"
          (change)="confirmYear($any($event.target).checked)"
        />Yes, it started on {{ fmtDate(value().started_on) }}, more than a year ago</label
      >
    }
  `,
  styles: `
    :host { display: contents; }
    .wide { grid-column: 1 / -1; }
    /* In a form that lays its fields out in a wrapping row (Disasters): the name takes a row, the short ones share the next. */
    .field { flex: 1 1 220px; } .wide, .year { flex-basis: 100%; }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); font-weight: 500; color: var(--ink); min-width: 0; }
    .field input,
    .field select { min-height: var(--ctl); padding: 0 var(--s-3); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); font: inherit; font-weight: 400; color: var(--ink); width: 100%; }
    .field [aria-invalid='true'] { border-color: var(--rose); }
    .field .hint { font-size: var(--fs-xs); font-weight: 400; color: var(--muted); }
    .year { grid-column: 1 / -1; display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--ink); cursor: pointer; }
    .year input { flex: none; margin: 0; accent-color: var(--brand); }
  `,
})
export class DisasterStartFields {
  /** The draft, kept by the host (`[(value)]`). */
  readonly value = model.required<DisasterStart>();
  /** Start was pressed: each missing field says what to fix. */
  readonly tried = input(false);
  /** The id prefix, so a page with two forms keeps its ids apart ("dz", "ev", "rn"). */
  readonly prefix = input('dz');
  readonly disabled = input(false);
  protected readonly hazards = HAZARDS;
  protected readonly hazardLabel = HAZARD_LABEL;
  protected readonly levels = LEVELS;
  protected readonly levelLabel = LEVEL_LABEL;
  protected readonly nameMax = DISASTER_NAME_MAX;
  protected readonly earliest = DISASTER_START_MIN;
  private readonly clock = inject(Clock);
  private readonly serverClock = inject(ServerClock);
  /**
   * J1: from the shared clock, so the picker and its check move past midnight together with the host’s own check. By the
   * server's day (26 Dec 2026), as every host checks it: a computer a day ahead offered a start day the server refuses.
   */
  protected readonly latest = computed(() => this.serverClock.today(this.clock.now()));
  protected readonly fmtDate = fmtDate;
  protected readonly signal = computed(() => !!this.value().hazard && usesSignal(this.value().hazard as Hazard));
  protected readonly errors = computed(() =>
    this.tried() ? disasterStartErrors(this.value(), this.latest()) : { name: '', hazard: '', start: '' },
  );
  protected readonly longAgo = computed(() => startLongAgo(this.value().started_on, this.latest()));
  constructor() {
    // J1: a start day nobody picked follows today: when the form opens, and at midnight while it is still blank.
    let opening = true;
    effect(() => {
      const today = this.latest();
      untracked(() => {
        const d = this.value(),
          next = freshDisasterStart(d, today, opening);
        opening = false;
        if (next !== d) this.value.set(next);
      });
    });
  }
  protected confirmYear(on: boolean) {
    this.value.set({ ...this.value(), year_ok: on ? this.value().started_on : undefined });
  }
  protected set(k: DisasterStartField, v: string) {
    this.value.set(withDisasterField(this.value(), k, v));
  }
}
