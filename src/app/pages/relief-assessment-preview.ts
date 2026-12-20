import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { API_CONFIG } from '../core/api-config';
import { ReliefAssessmentEditor } from './relief-assessment-editor';
import type { ReliefAssessmentContext } from './relief-assessment-editor';

const scenarios = ['unconfigured', 'mapping', 'mapped', 'overlap', 'evaluated', 'unassigned', 'changed', 'uncertain'] as const;
type Scenario = (typeof scenarios)[number];
const stamp = '2026-10-18T10:00:00Z';
function fixture(scenario: Scenario): ReliefAssessmentContext {
  const c: ReliefAssessmentContext = {
    request: {
      id: 'SYNTHETIC-request',
      version: 4,
      family_label: 'Sample family',
      need: 'Sample family need submitted for assessment.',
      stage: 'under_review',
    },
    actor_label: 'Sample reviewer',
    assignment: { id: 'SYNTHETIC-assignment', version: 1, label: 'Sample overall review assignment' },
    programs: [],
    mapped: null,
    identity: { status: 'current', source_label: 'Sample identity record', checked_at: stamp, reasons: [] },
    coverage: {
      status: 'unknown',
      includes_family_and_centre: false,
      binding: null,
      checked_at: null,
      reasons: ['A complete shared coverage check has not been supplied.'],
      entries: [],
    },
    evaluation: null,
    capabilities: { map: true, evaluate: true, reasons: [] },
    server_time: stamp,
  };
  if (scenario !== 'unconfigured')
    c.programs = [
      {
        key: 'SYNTHETIC-program',
        label: 'Sample relief program',
        rule_id: 'SYNTHETIC-rule',
        rule_version: 2,
        cycle: { id: 'SYNTHETIC-cycle', label: 'Sample relief operation' },
        items: [{ id: 'SYNTHETIC-item', label: 'Sample rice', unit: { unit_code: 'kg', precision: 3, item_version: 1 } }],
        // Ella (20 Dec 2026): two open operations, the newest picked; the family got relief in the earlier one.
        operations: [
          {
            id: 'SYNTHETIC-cycle',
            label: 'Sample relief operation',
            latest: true,
            rule_id: 'SYNTHETIC-rule',
            rule_version: 2,
            items: [{ id: 'SYNTHETIC-item', label: 'Sample rice', unit: { unit_code: 'kg', precision: 3, item_version: 1 } }],
            last_pack: null,
          },
          {
            id: 'SYNTHETIC-earlier-cycle',
            label: 'Sample earlier relief operation',
            latest: false,
            rule_id: 'SYNTHETIC-earlier-rule',
            rule_version: 1,
            items: [{ id: 'SYNTHETIC-item', label: 'Sample rice', unit: { unit_code: 'kg', precision: 3, item_version: 1 } }],
            last_pack: { date: '2026-10-11', quantity: '1.000', unit_code: 'kg', received: true },
          },
        ],
        last_pack: { date: '2026-10-11', quantity: '1.000', unit_code: 'kg', received: true, operation: 'Sample earlier relief operation' },
      },
    ];
  if (['mapped', 'overlap', 'evaluated'].includes(scenario))
    c.mapped = {
      program_key: 'SYNTHETIC-program',
      rule_version: 2,
      cycle_id: 'SYNTHETIC-cycle',
      item_id: 'SYNTHETIC-item',
      unit: { unit_code: 'kg', precision: 3, item_version: 1 },
      quantity: '1.000',
    };
  if (scenario === 'overlap') {
    c.coverage = {
      status: 'overlap',
      includes_family_and_centre: true,
      binding: 'SYNTHETIC-coverage',
      checked_at: stamp,
      reasons: ['Sample: a center allocation includes this family. Apply the published rule before a manual decision.'],
      entries: [
        {
          id: 'SYNTHETIC-entry',
          target_label: 'Sample center allocation',
          target_kind: 'centre',
          quantity: '1.000',
          unit_code: 'kg',
          stage: 'received',
        },
      ],
    };
  }
  if (scenario === 'evaluated') {
    c.coverage = {
      status: 'current',
      includes_family_and_centre: true,
      binding: 'SYNTHETIC-coverage',
      checked_at: stamp,
      reasons: [],
      entries: [],
    };
    c.evaluation = {
      status: 'eligible',
      program_key: 'SYNTHETIC-program',
      rule_id: 'SYNTHETIC-rule',
      rule_version: 2,
      request_version: 4,
      identity_fingerprint: 'SYNTHETIC-identity',
      coverage_binding: 'SYNTHETIC-coverage',
      reasons: [],
      evaluated_at: stamp,
      binding: 'SYNTHETIC-evaluation',
    };
  }
  if (scenario === 'unassigned') {
    c.assignment = null;
    c.capabilities = { map: false, evaluate: false, reasons: ['The current account has no actual review assignment.'] };
  }
  return c;
}
@Component({
  selector: 'app-relief-assessment-preview',
  imports: [ReliefAssessmentEditor],
  template: `
 @if(enabled){<section class="preview-surface"><h2>Sample assessment screen</h2><p>Sample data only. Nothing is mapped, checked, approved or moved.</p><label>Review scenario<select [value]="scenario()" (change)="choose($event)">@for(s of scenarios;track s){<option [value]="s">{{scenarioLabels[s]}}</option>}</select></label>@if(notice()){<p role="status">{{notice()}}</p>}</section><app-relief-assessment-editor [context]="context()" [conflict]="scenario()==='changed'" [uncertain]="scenario()==='uncertain'?'SYNTHETIC-command':''" (action)="notice.set('Sample screen only. Nothing was sent: '+$event.kind)"/>}
 @else{<p role="status">This sample screen is not available here.</p>}
 `,
  styles: `:host{display:grid;gap:var(--s-5)}.preview-surface{padding:var(--s-4);border:2px solid var(--brand);border-radius:var(--r-lg);background:var(--brand-50);color:var(--ink)}h2{font-size:var(--fs-lg)}select{display:block;min-height:var(--ctl-lg);font:inherit;max-width:100%;margin-block:var(--s-2)}p{overflow-wrap:anywhere}`,
})
export class ReliefAssessmentPreview {
  readonly enabled = inject(API_CONFIG).mode === 'local' && inject(ActivatedRoute).snapshot.queryParamMap.get('preview') === '1';
  readonly scenarios = scenarios;
  readonly scenarioLabels: Record<Scenario, string> = {
    unconfigured: 'No program set up',
    mapping: 'Ready to map',
    mapped: 'Mapped to a program',
    overlap: 'Overlaps a center allocation',
    evaluated: 'Eligibility checked',
    unassigned: 'No reviewer assigned',
    changed: 'Changed by someone else',
    uncertain: 'Earlier action unconfirmed',
  };
  readonly scenario = signal<Scenario>('unconfigured');
  readonly context = computed(() => fixture(this.scenario()));
  readonly notice = signal('');
  choose(event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    if (scenarios.includes(value as Scenario)) {
      this.scenario.set(value as Scenario);
      this.notice.set('');
    }
  }
}
