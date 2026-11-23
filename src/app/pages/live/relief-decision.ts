import { Component, DestroyRef, ElementRef, Injector, ViewChild, computed, effect, inject, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefCoverageApi } from '../../core/relief-coverage-api';
import { ReliefDecisionModel } from '../../core/relief-decision-model';
import { ReliefDecisionEditor } from '../relief-decision-editor';
import type { DecisionEditorIntent } from '../relief-decision-editor';
import { revealAlert } from '../reveal-alert';
@Component({
  selector: 'app-live-relief-decision',
  imports: [RouterLink, ReliefDecisionEditor],
  template: `
<nav aria-label="Relief workflow"><a [routerLink]="['/sakuna/relief-and-logistics/needs',id()]">Submitted need</a> · <a [routerLink]="['/sakuna/relief-and-logistics/needs',id(),'assessment']">Assessment</a> · <a [routerLink]="['/sakuna/relief-and-logistics/needs',id(),'coverage']">Coverage register</a></nav>
@if(!canView()||!enabled){<p role="status">This page needs current relief access on the live system.</p>}@else{
@if(model.busy()&&!model.context()){<p role="status">Checking current decision evidence…</p>}
@if(model.error()&&!model.context()){<p role="alert">{{model.error()}}</p><button type="button" class="btn" [disabled]="model.busy()" (click)="refresh()">Refresh current access</button>}
@if(model.blockingMapping();as mapping){<section class="card stack"><h2>An earlier mapping is unconfirmed</h2><p>Check the original assessment mapping before another coverage or decision action.</p><a routerLink="/sakuna/relief-and-logistics/mapping-recovery">Recover the original mapping</a></section>}
@if(model.storageError()){<p role="alert">This browser could not read or save the backup of your unfinished work, so saving is paused to avoid recording anything twice. Make sure this browser allows site storage. If this message stays, keep this tab open and contact your coordinator.</p>}
@if(model.blockingCoverage();as pending){<section class="card stack"><h2>Another workflow action is unconfirmed</h2><p>Check its original result before another write on this request.</p><a [routerLink]="['/sakuna/relief-and-logistics/needs',pending.intake_id,'coverage']">Open pending coverage</a></section>}
@if(model.pending();as pending){@if(pendingElsewhere()){<section class="card stack"><h2>Another decision action is unconfirmed</h2><a [routerLink]="['/sakuna/relief-and-logistics/needs',pending.intake_id,'decision']">Open pending request</a></section>}@else if(!model.context()){<section class="card stack"><h2>Original outcome unconfirmed</h2><p>Private details are unavailable. The reference remains pending.</p><code>{{pending.uuid}}</code><button type="button" class="btn" [disabled]="model.busy()" (click)="model.recover()">Check original result</button></section>}}
@if(model.context();as context){<app-relief-decision-editor [context]="context" [noteAllowed]="canNote()" [busy]="model.busy()" [blocked]="model.storageError()||!!model.blockingMapping()||!!model.blockingCoverage()||pendingElsewhere()" [conflict]="model.conflict()" [uncertain]="pendingElsewhere()?'':model.pending()?.uuid??''" [error]="model.error()" (action)="dispatch($event)"/>}
@if(model.original();as original){<section class="card stack"><h2>Original recorded decision</h2><p>This receipt shows the original action. Current workflow evidence may have advanced since it was recorded.</p><code>{{original.client_uuid}}</code></section>}
}`,
  styleUrl: '../relief-rule-editor.css',
})
export class ReliefDecisionPage {
  readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.paramMap);
  readonly id = computed(() => this.params()?.get('id') ?? '');
  readonly enabled = this.config.mode === 'api' && !!this.config.baseUrl;
  readonly canView = computed(
    () =>
      !!this.access.signedIn() &&
      this.access.signedIn()?.id === this.access.current().id &&
      !this.access.viewingAs() &&
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  readonly canNote = computed(() => this.canView() && can(this.access.current(), 'sakuna', 'Relief & logistics', 'View relief notes'));
  readonly model = new ReliefDecisionModel(
    inject(ReliefCoverageApi),
    {
      getItem: (k) => sessionStorage.getItem(k),
      setItem: (k, v) => sessionStorage.setItem(k, v),
      removeItem: (k) => sessionStorage.removeItem(k),
    },
    this.config.baseUrl ?? 'unconfigured',
  );
  readonly pendingElsewhere = computed(() => !!this.model.pending() && this.model.pending()!.intake_id !== this.id());
  @ViewChild(ReliefDecisionEditor) private editor?: ReliefDecisionEditor;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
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
  refresh() {
    if (!this.canView() || !this.enabled) return;
    if (this.model.context() && !this.model.pending()) void this.model.refresh();
    else void this.model.initialize(this.access.current().id, this.id());
  }
  async dispatch(intent: DecisionEditorIntent) {
    if (!this.canView() || !this.enabled || this.pendingElsewhere()) return;
    let ok = false;
    switch (intent.kind) {
      case 'approve':
        ok = await this.model.decide('approve', intent.fields);
        break;
      case 'decline':
        ok = await this.model.decide('decline', intent.fields);
        break;
      case 'coverage':
        void this.router.navigate(['/sakuna/relief-and-logistics/needs', this.id(), 'coverage']);
        return;
      case 'mapping':
        void this.router.navigate(['/sakuna/relief-and-logistics/needs', this.id(), 'assessment']);
        return;
      case 'physical':
        void this.router.navigate(['/sakuna/relief-and-logistics/needs', this.id(), 'physical']);
        return;
      case 'recover':
        await this.model.recover();
        return;
      case 'compare':
      case 'refresh':
        this.refresh();
        return;
    }
    const context = this.model.context();
    if (ok && context) this.editor?.acknowledgeRecorded(context);
    else revealAlert(this.host, this.injector);
  }
}
