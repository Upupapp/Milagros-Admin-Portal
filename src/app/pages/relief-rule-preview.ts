import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { API_CONFIG } from '../core/api-config';
import { blankRuleDraft } from '../core/relief-rule-editor';
import type { RuleEditorContext } from '../core/relief-rule-editor';
import { ReliefRuleEditor } from './relief-rule-editor';
import type { RuleEditorIntent } from './relief-rule-editor';
export function ruleEditorFixture(mode = 'empty'): RuleEditorContext {
  const draft = blankRuleDraft();
  const context: RuleEditorContext = {
    program: { key: 'generated-program', label: 'Sample relief program' },
    actor: { person_id: 'generated-manager', label: 'Sample manager' },
    assignment: { id: 'generated-assignment', version: 1, label: 'Sample overall Tulong assignment' },
    eligibility: [{ key: 'generated-source', label: 'Sample published program', service_version: 2, window_version: 3 }],
    cycles: [{ id: 'generated-cycle', label: 'Sample relief operation' }],
    items: [{ id: 'generated-item', label: 'Sample rice item', unit: { unit_code: 'kg', precision: 3, item_version: 1 } }],
    record: null,
    capabilities: { save: true, publish: true, revoke: true, reasons: [] },
    history: [],
    server_time: '2026-10-18T09:00:00.000Z',
  };
  if (['ready', 'published', 'published-edit', 'changed', 'uncertain'].includes(mode)) {
    Object.assign(draft, {
      eligibility: 'generated-source',
      cycle: 'generated-cycle',
      item: 'generated-item',
      quantityKind: 'maximum',
      quantity: '1.000',
      citizenSelectable: 'no',
      coverage: 'canonical_family',
      repeat: 'once_per_cycle',
      lifetime: 'no_auto_expiry',
      expiry: 'known_current_or_not_applicable',
      separateApproverIssuer: 'no',
      separateIssuerReceiver: 'no',
      receipt: 'record_variance_for_assigned_resolution',
      delivery: 'yes',
    });
    context.record = {
      id: 'generated-rule',
      version: 2,
      material_version: 1,
      state: mode === 'published' ? 'published' : 'draft',
      reviewed_material_hash: 'a'.repeat(64),
      draft,
      missing: [],
      published_at: mode === 'published' ? context.server_time : null,
    };
    context.history = [
      {
        id: 'generated-event',
        actor_label: context.actor.label,
        action: 'Sample draft saved',
        recorded_at: context.server_time,
        rule_version: 2,
        outcome: 'Sample only',
      },
    ];
  }
  if (['published', 'published-edit'].includes(mode) && context.record) {
    context.record.state = 'published';
    context.record.active = {
      revision: 1,
      material_hash: 'a'.repeat(64),
      published_at: context.server_time,
      item_label: 'Sample rice item',
      quantity: '1.000',
      unit_code: 'kg',
      quantity_kind: 'maximum',
    };
    context.capabilities.publish = mode === 'published-edit';
    if (mode === 'published-edit') {
      context.record.draft!.quantity = '0.500';
      context.record.reviewed_material_hash = 'b'.repeat(64);
    }
  }
  if (mode === 'unassigned') {
    context.assignment = null;
    context.capabilities = { save: false, publish: false, revoke: false, reasons: ['Sample: no rule manager is assigned.'] };
  }
  return context;
}
@Component({
  selector: 'app-relief-rule-preview',
  imports: [FormsModule, ReliefRuleEditor],
  template: `@if(enabled){<section class="rule-preview-banner"><h2>Sample rule screen</h2><p>Sample data only. Nothing here is published, decided or moved.</p><label>Review scenario <select [ngModel]="mode()" (ngModelChange)="mode.set($event);message.set('')">@for(value of modes;track value){<option [value]="value">{{modeLabels[value]??value}}</option>}</select></label><p role="status">{{message()}}</p></section><app-relief-rule-editor [context]="context()" [uncertain]="mode()==='uncertain'?'GENERATED-UUID':''" [conflict]="mode()==='changed'" (action)="intent($event)"/>}@else{<p>This sample screen is not available here.</p>}`,
  styles: [
    `.rule-preview-banner{color:var(--ink);border:2px solid var(--brand);border-radius:var(--r-md);padding:var(--s-4);margin-block-end:var(--s-5);background:var(--brand-50)}select{font:inherit;max-width:100%;min-height:var(--ctl-lg)}`,
  ],
})
export class ReliefRulePreview {
  readonly enabled = inject(API_CONFIG).mode === 'local' && inject(ActivatedRoute).snapshot.queryParamMap.get('preview') === '1';
  readonly modes = ['empty', 'ready', 'published', 'published-edit', 'unassigned', 'changed', 'uncertain'];
  readonly modeLabels: Record<string, string> = {
    empty: 'New rule, nothing filled in',
    ready: 'Draft ready to publish',
    published: 'Published rule',
    'published-edit': 'Editing a published rule',
    unassigned: 'No rule manager assigned',
    changed: 'Changed by someone else',
    uncertain: 'Earlier action unconfirmed',
  };
  readonly mode = signal('empty');
  readonly context = computed(() => ruleEditorFixture(this.mode()));
  readonly message = signal('');
  intent(intent: RuleEditorIntent) {
    this.message.set('Sample screen only. Nothing was sent: ' + intent.kind);
  }
}
