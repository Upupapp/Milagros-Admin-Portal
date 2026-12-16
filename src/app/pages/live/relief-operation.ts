import { Component, DestroyRef, ViewChild, computed, effect, inject, input, output, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { ReliefOperationModel } from '../../core/relief-operation-model';
import { projectAssessment } from '../../core/relief-operation-projections';
import { ReliefAssessmentEditor } from '../relief-assessment-editor';
import type { AssessmentEditorIntent } from '../relief-assessment-editor';
import { reasonTexts } from '../../core/relief-reason-text';
import { ReliefSteps } from '../relief-steps';
import { ReliefTabs } from './relief-kit';
import { Icon } from '../../core/ui';
type Reasons = { reasons: readonly { code: string }[] };
/**
 * Why mapping or the eligibility check is unavailable, in plain words. Before a program is saved the server marks the
 * check unavailable with a generic permission code; that only means "not yet" (the page's next step says to save the
 * program first), so the check's reasons show once a program is saved.
 */
export const capabilityReasons = (caps: { map: Reasons; evaluate: Reasons }, mapped: boolean) =>
  reasonTexts([...caps.map.reasons, ...(mapped ? caps.evaluate.reasons : [])]);

@Component({
  selector: 'app-live-relief-operation',
  host: { '[class.embedded]': 'embedded()' },
  imports: [RouterLink, ReliefAssessmentEditor, ReliefSteps, ReliefTabs, Icon],
  template: `
 @if(canView()&&enabled&&!embedded()){<app-relief-tabs active="requests" sub="needs" [menu]="true" />}
@if(!embedded()){<app-relief-steps [id]="id()" current="program" [stage]="view()?.request?.stage" [mapped]="view()?(!!view()!.mapped):null">@if(view()){<button type="button" class="btn" [disabled]="model.busy()||!!model.pending()" (click)="dispatch({kind:'refresh'})"><app-icon name="rotate" [size]="16"/>Reload request</button>}</app-relief-steps>}
 @if(!canView()||!enabled){<p role="status">Assessing this request needs your own relief staff account on the live system.</p>}
 @else{
  @if(model.busy()&&!view()){<p role="status">Loading the request…</p>}
  @if(model.error()&&!view()){<p role="alert">{{model.error()}}</p><button type="button" class="btn" [disabled]="model.busy()" (click)="refresh()">Try again</button>}
  @if(model.storageError()){<p role="alert">This browser could not read or save the backup of your unfinished work, so saving is paused to avoid recording anything twice. Make sure this browser allows site storage. If this message stays, keep this tab open and contact your coordinator.</p>}
  @if(pendingElsewhere()){<section class="card stack"><h2>Another program choice is not confirmed yet</h2><p>Check it before you choose a program here.</p><a [routerLink]="['/sakuna/relief-and-logistics/needs',model.pending()!.intake_id,'assessment']">Open that request</a></section>}
  @if(!view()&&model.pending()&&!pendingElsewhere()){<section class="card stack"><h2>We could not confirm your last save</h2><p>Check whether it was saved before doing anything else.</p><details><summary>Reference for support</summary><code>{{model.pending()!.uuid}}</code></details><button type="button" class="btn" [disabled]="model.busy()" (click)="recoverMapping()">Check if it was saved</button></section>}
  @if(view();as context){<app-relief-assessment-editor [context]="context" [embedded]="embedded()" [busy]="model.busy()" [error]="model.error()" [uncertain]="model.pending()?.uuid??''" [conflict]="model.conflict()||model.storageError()" [savedAt]="model.original()?.recorded_at??null" [savedRef]="model.original()?.client_uuid??null" (action)="dispatch($event)"/>}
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
  /** Redesign A (16 Dec 2026): the request page shows this step inside its own card, for this request. */
  readonly intake = input('');
  readonly embedded = input(false);
  /** A save that moves the request on: the request page reloads and opens the next step. */
  readonly changed = output<void>();
  readonly id = computed(() => this.intake() || this.params()?.get('id') || '');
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
  /** The editor shows each server reason as a plain sentence chosen by its code, never the server's message. */
  readonly view = computed(() => {
    const c = this.model.context();
    if (!c) return null;
    const v = projectAssessment(c, this.access.current().name);
    return {
      ...v,
      separate_coverage_review: true,
      capabilities: { ...v.capabilities, reasons: capabilityReasons(c.capabilities, !!v.mapped) },
      identity: { ...v.identity, reasons: reasonTexts(c.identity.reasons) },
      coverage: { ...v.coverage, reasons: reasonTexts(c.coverage.reasons) },
    };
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
          this.changed.emit();
        }
        break;
      }
      case 'evaluate':
        void this.router.navigate(['/sakuna/relief-and-logistics/needs', this.id(), 'decision']);
        break;
      case 'coverage':
        void this.router.navigate(['/sakuna/relief-and-logistics/needs', this.id(), 'coverage']);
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
