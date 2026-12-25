import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { API_CONFIG } from '../core/api-config';
import type { DistributionEvidence, DistributionView } from '../core/relief-distribution-view';
import { ReliefDistributionView } from './relief-distribution-view';

const distributionScenarios = [
  'policy-required',
  'eligible-review',
  'coverage-overlap',
  'reserved',
  'in-transit',
  'variance',
  'received',
  'changed',
  'uncertain',
  'denied',
] as const;
export type DistributionScenario = (typeof distributionScenarios)[number];
const stamp = '2026-10-18T10:00:00Z';
/** Generated review records only. Never imported by a normal transport adapter. */
export function distributionFixture(scenario: DistributionScenario): DistributionView {
  const configured = scenario !== 'policy-required',
    evidence = (status: DistributionEvidence['status'], reference: string | null = null): DistributionEvidence => ({
      status,
      reference,
      revision: configured ? 'SYNTHETIC-2' : null,
      checked_at: stamp,
      reasons: [],
    });
  const actions = Object.fromEntries(
    ['submit', 'verify', 'approve', 'decline', 'reserve', 'release', 'deliver', 'receive'].map((kind) => [
      kind,
      {
        allowed: false,
        reasons: ['This action is not available in this sample.'],
        requires_note: kind === 'verify',
        requires_physical: kind === 'release' || kind === 'deliver' || kind === 'receive',
      },
    ]),
  ) as DistributionView['actions'];
  const view: DistributionView = {
    id: 'SYNTHETIC-REQUEST-001',
    version: 3,
    phase: 'submitted',
    checked_at: stamp,
    family_label: 'Sample family',
    recipient_label: 'Sample family record',
    recipient_kind: 'family',
    warehouse_label: configured ? 'Sample warehouse' : 'Awaiting staff mapping',
    item_label: configured ? 'Sample rice item' : 'Awaiting staff assessment',
    cycle_label: configured ? 'Sample relief operation' : 'Not assigned',
    lot_label: configured ? 'Sample batch A' : null,
    program: {
      label: configured ? 'Sample relief program' : 'Not selected — request for assessment',
      status: configured ? 'published' : 'draft',
      rule_revision: configured ? 2 : null,
      assigned_manager_label: configured ? 'Sample program manager' : null,
      supporting_reference: null,
    },
    evaluation: {
      status: configured ? 'eligible' : 'unavailable',
      rule_revision: configured ? 2 : null,
      reasons: configured
        ? []
        : ['Required program configuration is not published. Request assessment may continue; eligibility is not established.'],
      checked_at: configured ? stamp : null,
    },
    requested: {
      text: configured ? '1.250' : null,
      unit_code: configured ? 'kg' : 'Not mapped',
      precision: configured ? 3 : null,
      item_version: configured ? 4 : null,
    },
    authorized: null,
    request_need: 'Sample statement of need for staff assessment.',
    citizen_note: 'Sample: contact me through the app.',
    request_source: 'Sample own-family request',
    identity: evidence('current', 'Sample identity check'),
    authorization: evidence('not_supplied'),
    coverage: {
      status: configured ? 'current' : 'unknown',
      includes_family_and_centre: configured,
      checked_at: configured ? stamp : null,
      source: configured ? 'Sample reviewed coverage for this relief operation' : null,
      entries: [],
      reasons: configured ? [] : ['Shared family/center coverage has not been established.'],
    },
    stock: {
      status: configured ? 'current' : 'unknown',
      on_hand: configured ? '20.000' : null,
      reserved: configured ? '0.000' : null,
      available: configured ? '20.000' : null,
      lot_version: configured ? 5 : null,
      expiry_label: configured ? 'Sample batch expiry under the published test rule' : 'Expiry rule not configured',
      source: configured ? 'Sample stock record' : null,
    },
    rules: {
      reservation_lifetime: configured ? 'Sample hold period set by the program' : null,
      cancellation: configured ? 'Sample cancellation rule before release' : null,
      stock_expiry: configured ? 'Sample batch expiry rule' : null,
      actor_separation: configured ? 'Sample staff separation rule' : null,
      variance: configured ? 'Sample: a shortfall needs assigned follow-up. Stock is not restored automatically.' : null,
    },
    actions,
    receipt: null,
    history: [
      {
        id: 'SYNTHETIC-H1',
        label: 'Request submitted for assessment',
        recorded_at: stamp,
        actor_label: 'Sample resident',
        source: 'Sample own-family statement',
        quantity: null,
        unit_code: null,
      },
    ],
  };
  if (scenario === 'eligible-review') {
    view.actions.approve = { ...actions.approve, allowed: true, reasons: [] };
    view.actions.decline = { ...actions.decline, allowed: true, reasons: [] };
  }
  if (scenario === 'coverage-overlap') {
    view.coverage.status = 'overlap';
    view.coverage.entries = [
      {
        label: 'Sample center list that includes this family',
        target_kind: 'centre',
        phase: 'received',
        quantity: '1.000',
        unit_code: 'kg',
        reference: 'SYNTHETIC-COVERAGE-001',
      },
    ];
    view.coverage.reasons = ['A center allocation overlaps this family. Apply the published program coverage rule before approval.'];
    view.evaluation.status = 'needs_information';
    view.evaluation.reasons = [...view.coverage.reasons];
  }
  if (['reserved', 'in-transit', 'variance', 'received'].includes(scenario)) {
    view.authorization = evidence('current');
    view.authorized = { ...view.requested, text: '1.000' };
    view.phase = 'reserved';
    view.stock.reserved = '1.000';
    view.stock.available = '19.000';
    view.actions.release = { ...actions.release, allowed: true, reasons: [] };
    view.history.push({
      id: 'SYNTHETIC-H2',
      label: 'Assigned manual approval recorded',
      recorded_at: stamp,
      actor_label: 'Sample approver',
      source: 'Sample program revision 2; action history',
      quantity: '1.000',
      unit_code: 'kg',
    });
  }
  if (['in-transit', 'variance', 'received'].includes(scenario)) {
    view.phase = 'in_transit';
    view.stock.on_hand = '19.000';
    view.stock.reserved = '0.000';
    view.actions.release = { ...actions.release };
    view.actions.receive = { ...actions.receive, allowed: true, reasons: [] };
    view.receipt = {
      issued: '1.000',
      received: null,
      damaged: null,
      missing: null,
      unit_code: 'kg',
      variance_source: null,
      resolution: null,
    };
  }
  if (scenario === 'variance') {
    view.receipt = {
      issued: '1.000',
      received: '0.750',
      damaged: '0.050',
      missing: '0.250',
      unit_code: 'kg',
      variance_source: 'Sample receiving record',
      resolution: 'Sample open shortfall, not yet resolved',
    };
    view.actions.receive = {
      ...actions.receive,
      reasons: ['A variance already exists. Follow the configured resolution path; do not record another initial receipt.'],
    };
  }
  if (scenario === 'received') {
    view.phase = 'received';
    view.receipt = {
      issued: '1.000',
      received: '1.000',
      damaged: '0.000',
      missing: '0.000',
      unit_code: 'kg',
      variance_source: null,
      resolution: 'Sample full receipt recorded',
    };
    view.actions.receive = { ...actions.receive };
    view.history.push({
      id: 'SYNTHETIC-H3',
      label: 'Physical receipt recorded',
      recorded_at: stamp,
      actor_label: 'Sample receiving staff',
      source: 'Sample recipient handover',
      quantity: '1.000',
      unit_code: 'kg',
    });
  }
  if (scenario === 'changed') {
    view.program.status = 'changed';
    view.evaluation.status = 'changed';
    view.coverage.status = 'changed';
    view.stock.status = 'changed';
  }
  if (scenario === 'policy-required') {
    view.actions.submit = { ...actions.submit, allowed: true, reasons: [] };
  }
  if (scenario === 'denied')
    for (const action of Object.values(view.actions))
      action.reasons = ['The actual signed-in account is not assigned and authorized for this action.'];
  return view;
}

@Component({
  selector: 'app-relief-distribution-preview',
  imports: [ReliefDistributionView],
  template: `
 @if(enabled){<section class="preview"><h2>Sample distribution screen</h2><p>Sample data only. Nothing here is published, moved, decided or handed over.</p><label>Review scenario <select (change)="choose($event);workflow.open('program')">@for(scenario of scenarios;track scenario){<option [value]="scenario">{{scenarioLabels[scenario]}}</option>}</select></label>@if(notice()){<p role="status">{{notice()}}</p>}</section><app-relief-distribution-view #workflow [record]="record()" [readonly]="scenario()==='denied'" [conflict]="scenario()==='changed'" [uncertain]="scenario()==='uncertain'?'00000000-0000-4000-8000-000000000001':null" (action)="notice.set('Sample screen only. Nothing was sent: '+$event.kind)"/>}
 @else{<p role="status">This sample screen is not available here. No action is available.</p>}
 `,
  styles: `:host{display:grid;gap:var(--s-5)}.preview{padding:var(--s-4);border:2px solid var(--brand);border-radius:var(--r-lg);background:var(--brand-50)}.preview h2{font-size:var(--fs-lg)}select{display:block;min-height:var(--ctl-lg);font:inherit;max-width:100%;margin-block:var(--s-2)}p{overflow-wrap:anywhere}`,
})
export class ReliefDistributionPreview {
  readonly enabled = inject(API_CONFIG).mode === 'local' && inject(ActivatedRoute).snapshot.queryParamMap.get('preview') === '1';
  readonly scenarios = distributionScenarios;
  readonly scenarioLabels: Record<DistributionScenario, string> = {
    'policy-required': 'Program rules not published',
    'eligible-review': 'Eligible, ready for review',
    'coverage-overlap': 'Overlaps a center allocation',
    reserved: 'Stock reserved',
    'in-transit': 'Being handed out',
    variance: 'Received with a shortfall',
    received: 'Received in full',
    changed: 'Changed by someone else',
    uncertain: 'Earlier action unconfirmed',
    denied: 'No permission',
  };
  readonly scenario = signal<DistributionScenario>('policy-required');
  readonly record = computed(() => distributionFixture(this.scenario()));
  readonly notice = signal('');
  choose(event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    if (this.scenarios.includes(value as DistributionScenario)) {
      this.scenario.set(value as DistributionScenario);
      this.notice.set('');
    }
  }
}
