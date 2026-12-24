import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { dateTime } from '../../core/dates';
import { officeAccessGate } from '../../core/office-access-api';
import type { DecisionDetailR2 } from '../../core/relief-coverage-extension';
import type { StaffDetail } from '../../core/relief-intake-types';
import { qtyUnit } from '../../core/relief-qty';
import { OFFICE_ACCESS_PATH } from './office-access';

/** The steps a finished request shows as a record; the others keep their own pages. */
export type RecordStep = 'program' | 'coverage' | 'decision';
export interface RecordFact {
  label: string;
  value: string;
}

/**
 * Live run H1.3 and H1.4 (25 Dec 2026): a finished step of a request is a record, not a task. The server opens "What to
 * give" only while the request is under review, and past relief and the decision only for someone with the evacuation
 * office of the family's record; viewing the step then read "Start the assessment…" or "You don't have access…". What was
 * chosen and decided comes with the request itself, which the person already has: this shows that, read only.
 */
export function stepRecord(step: RecordStep, detail: StaffDetail, decision: DecisionDetailR2 | null): RecordFact[] {
  const intake = detail.intake,
    mapping = decision?.mapping ?? null,
    made = decision?.manual_decision ?? null,
    own = intake.decision ?? null,
    fact = (label: string, value: string | null | undefined): RecordFact[] => (value ? [{ label, value }] : []),
    amount = intake.approved_quantity ?? intake.requested_quantity ?? null;
  if (step === 'program')
    return [
      ...fact('Program', mapping?.program.label ?? detail.program?.label),
      ...fact(
        'What to give',
        mapping
          ? `${mapping.line.item.label}: ${qtyUnit(mapping.line.quantity, mapping.line.item.unit.unit_code)}`
          : intake.item && intake.item.label + (amount ? ': ' + qtyUnit(amount, intake.item.unit_code) : ''),
      ),
      ...fact('Relief operation', mapping?.cycle?.label ?? detail.operation?.name),
    ];
  if (step === 'coverage') return [{ label: 'Past relief', value: 'Checked before the decision' }];
  const kind = made?.kind ?? own?.kind ?? null,
    when = made?.recorded_at ?? own?.recorded_at ?? null,
    line = made?.line ?? null;
  return [
    ...fact('Decision', kind === 'approve' ? 'Approved' : kind === 'decline' ? 'Declined' : null),
    ...fact('Decided on', when ? dateTime(when) : null),
    ...fact(
      'Approved amount',
      line
        ? qtyUnit(line.quantity, line.unit.unit_code)
        : kind === 'approve' && intake.approved_quantity && intake.item
          ? qtyUnit(intake.approved_quantity, intake.item.unit_code)
          : null,
    ),
    ...fact('Reason the family was given', made?.citizen_reason ?? own?.citizen_reason),
  ];
}

@Component({
  selector: 'app-relief-step-record',
  template: `
    @if (facts().length) {
      <dl>
        @for (f of facts(); track f.label) {
          <div>
            <dt>{{ f.label }}</dt>
            <dd>{{ f.value }}</dd>
          </div>
        }
      </dl>
    } @else {
      <p>No more details of this step came with the request.</p>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; }
    dl { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: var(--s-3); }
    dt { font-size: var(--fs-xs); color: var(--muted); }
    dd { margin: 0; overflow-wrap: anywhere; }
    p { margin: 0; font-size: var(--fs-sm); color: var(--muted); }
  `,
})
export class ReliefStepRecord {
  readonly step = input.required<RecordStep>();
  readonly detail = input.required<StaffDetail>();
  readonly decision = input<DecisionDetailR2 | null>(null);
  protected readonly facts = computed(() => stepRecord(this.step(), this.detail(), this.decision()));
}

/**
 * Why past relief or the decision can't be opened, when the server refuses it: never "Try again", and never "ask the
 * Super Admin" to someone who gives office assignments themselves (live run H1.3, 25 Dec 2026).
 */
@Component({
  selector: 'app-relief-refused',
  imports: [RouterLink],
  template: `
    <p role="status">
      @if (evacuation()) {
        This family also has an evacuation center record, kept by an office you aren’t assigned to. Past relief and the decision’s
        details open only with that office.
        @if (mayAssign()) {
          <a [routerLink]="path" [queryParams]="{ domain: 'evacuation' }">Open Office assignments</a>
        } @else {
          Ask the Super Admin to assign it to you.
        }
      } @else {
        {{ message() }}
      }
    </p>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    p { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); color: var(--text); font-size: var(--fs-sm); }
    a { color: var(--brand-700); font-weight: 500; }
  `,
})
export class ReliefRefused {
  /** The server's code for the refusal. */
  readonly code = input.required<string>();
  /** What the page says for any other refusal. */
  readonly message = input('');
  private readonly access = inject(AccessService);
  protected readonly path = OFFICE_ACCESS_PATH;
  protected readonly evacuation = computed(() => this.code() === 'COVERAGE_EVAC_OFFICE_SCOPE');
  protected readonly mayAssign = computed(() => officeAccessGate(this.access.current()) === 'ok');
}
