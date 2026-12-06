import { Component, DestroyRef, ViewChild, computed, effect, inject, untracked } from '@angular/core';
import { ManilaPipe } from '../../core/dates';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { ReliefOperationModel } from '../../core/relief-operation-model';
import { projectAssessment } from '../../core/relief-operation-projections';
import { ReliefAssessmentEditor } from '../relief-assessment-editor';
import type { AssessmentEditorIntent } from '../relief-assessment-editor';
@Component({
  selector: 'app-live-relief-operation',
  imports: [ManilaPipe, RouterLink, ReliefAssessmentEditor],
  template: `
 <nav aria-label="Relief assessment navigation"><a [routerLink]="['/sakuna/relief-and-logistics/needs',id()]">Submitted need</a> · <a routerLink="/sakuna/relief-and-logistics/mapping-recovery">Recover an earlier mapping</a> · <a [routerLink]="['/sakuna/relief-and-logistics/needs',id(),'coverage']">Coverage register</a> · <a [routerLink]="['/sakuna/relief-and-logistics/needs',id(),'decision']">Decision</a> · <a [routerLink]="['/sakuna/relief-and-logistics/program-rules']">Program rules</a></nav>
 @if(!canView()||!enabled){<p role="status">Assessing this need requires current relief access on the live system.</p>}
 @else{
  @if(model.busy()&&!view()){<p role="status">Checking current assessment sources…</p>}
  @if(model.error()&&!view()){<p role="alert">{{model.error()}}</p><button type="button" class="btn" [disabled]="model.busy()" (click)="refresh()">Refresh current access</button>}
  @if(model.storageError()){<p role="alert">This browser could not read or save the backup of your unfinished work, so saving is paused to avoid recording anything twice. Make sure this browser allows site storage. If this message stays, keep this tab open and contact your coordinator.</p>}
  @if(pendingElsewhere()){<section class="card stack"><h2>Another mapping action is unconfirmed</h2><p>Resolve its original result before another mapping.</p><a [routerLink]="['/sakuna/relief-and-logistics/needs',model.pending()!.intake_id,'assessment']">Open pending assessment</a></section>}
  @if(!view()&&model.pending()&&!pendingElsewhere()){<section class="card stack"><h2>Mapping outcome unconfirmed</h2><p>Private assessment details are unavailable. This original reference remains pending and blocks another write.</p><code>{{model.pending()!.uuid}}</code><button type="button" class="btn" [disabled]="model.busy()" (click)="recoverMapping()">Check original mapping result</button></section>}
  @if(view();as context){<app-relief-assessment-editor [context]="context" [busy]="model.busy()" [error]="model.error()" [uncertain]="model.pending()?.uuid??''" [conflict]="model.conflict()||model.storageError()" (action)="dispatch($event)"/>}
  @if(model.original();as original){<section class="card stack"><h2>Original recorded mapping</h2><p>Mapping version {{original.mapping_version}} recorded {{original.recorded_at|manila:'exact'}} · operation version {{original.operation_version}}.</p><p>This original records assessment mapping only. Current evaluation is a separate read; no manual approval or stock movement occurred.</p><details><summary>Recorded action reference</summary><code>{{original.client_uuid}}</code></details></section>}
 }
 `,
  styleUrl: '../relief-rule-editor.css',
})
export class ReliefOperationPage {
  readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.paramMap);
  readonly id = computed(() => this.params()?.get('id') ?? '');
  readonly enabled = this.config.mode === 'api' && !!this.config.baseUrl;
  readonly actual = computed(
    () => !!this.access.signedIn() && this.access.signedIn()?.id === this.access.current().id && !this.access.viewingAs(),
  );
  readonly canView = computed(
    () =>
      this.actual() &&
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  readonly model = new ReliefOperationModel(
    inject(ReliefOperationsApi),
    {
      getItem: (k) => sessionStorage.getItem(k),
      setItem: (k, v) => sessionStorage.setItem(k, v),
      removeItem: (k) => sessionStorage.removeItem(k),
    },
    this.config.baseUrl ?? 'unconfigured',
  );
  readonly view = computed(() => {
    const c = this.model.context();
    return c ? { ...projectAssessment(c, this.access.current().name), separate_coverage_review: true } : null;
  });
  readonly pendingElsewhere = computed(() => !!this.model.pending() && this.model.pending()!.intake_id !== this.id());
  @ViewChild(ReliefAssessmentEditor) private editor?: ReliefAssessmentEditor;
  constructor() {
    effect(() => {
      const allowed = this.canView(),
        id = this.id(),
        binding = JSON.stringify([this.access.signedIn(), this.access.current(), this.access.viewingAs(), this.access.scopeFilter()]);
      untracked(() => {
        void binding;
        this.model.destroy();
        if (allowed && this.enabled) void this.model.initialize(this.access.current().id, id);
      });
    });
    inject(DestroyRef).onDestroy(() => this.model.destroy());
  }
  recoverMapping() {
    void this.router.navigate(['/sakuna/relief-and-logistics/mapping-recovery']);
  }
  refresh() {
    if (!this.canView() || !this.enabled) return;
    if (this.model.context() && !this.model.pending()) void this.model.refresh();
    else void this.model.initialize(this.access.current().id, this.id());
  }
  async dispatch(intent: AssessmentEditorIntent) {
    if (!this.canView() || !this.enabled || this.pendingElsewhere()) return;
    switch (intent.kind) {
      case 'map': {
        const f = intent.fields;
        if (f.lines.length !== 1) return;
        const line = f.lines[0];
        if (
          await this.model.map(
            {
              program_key: f.program_key,
              rule_revision: f.expected_rule_version,
              cycle_id: f.cycle_id,
              item_id: line.item_id,
              unit: line.unit,
              quantity: line.quantity,
            },
            f.expected_intake_version,
          )
        ) {
          const view = this.view();
          if (view) this.editor?.acknowledgeMapping(view);
        }
        break;
      }
      case 'evaluate':
        void this.router.navigate(['/sakuna/relief-and-logistics/needs', this.id(), 'decision']);
        break;
      case 'recover':
        this.recoverMapping();
        break;
      case 'compare':
      case 'refresh':
        this.refresh();
    }
  }
}
