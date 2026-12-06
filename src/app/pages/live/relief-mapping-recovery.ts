import { Component, DestroyRef, effect, inject, computed, untracked } from '@angular/core';
import { ManilaPipe } from '../../core/dates';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiClient } from '../../core/api-client';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefMappingRecoveryModel } from '../../core/relief-mapping-recovery';
import { distributionPhaseLabel } from '../../core/relief-distribution-view';
@Component({
  selector: 'app-relief-mapping-recovery',
  imports: [ManilaPipe, RouterLink],
  template: `
<header class="heading"><div><h1>Recover an earlier assessment mapping</h1><p>Check the original saved action separately from the request's current stage.</p></div><a routerLink="/sakuna/relief-and-logistics/needs">Submitted needs</a></header>
@if(!allowed()||!enabled){<p role="status">Use your own authorized relief staff account on the live system.</p>}@else{
@if(model.busy()){<p role="status">Checking original mapping access…</p>}
@if(model.error()){<p role="alert">{{model.error()}}</p>}
@if(model.storageError()){<p role="alert">The saved action reference is invalid or unavailable. Preserve it before another mapping.</p>}
@if(model.pending();as pending){<section class="card stack"><h2>Mapping outcome unconfirmed</h2><p>This original reference may already be recorded. Checking it does not send another mapping.</p><code>{{pending.uuid}}</code><button type="button" class="btn" [disabled]="model.busy()||model.storageError()" (click)="model.recover()">Check original mapping outcome</button></section>}
@else if(!model.result()&&!model.busy()&&!model.error()&&!model.storageError()){<p role="status">No unconfirmed assessment mapping is saved for this account.</p>}
@if(model.result();as result){<section class="card stack"><h2>Original mapping confirmed</h2><p>Recorded {{result.original.recorded_at|manila:'exact'}} · original operation version {{result.original.operation_version}} · mapping version {{result.original.mapping_version}} · publication revision {{result.original.publication_revision}}.</p><code>{{result.original.client_uuid}}</code><p>The matching unconfirmed reference has been resolved.</p></section><section class="card stack"><h2>Current authorized request</h2><p>{{stageLabel(result.current.intake.stage)}} · current request version {{result.current.intake.version}} · current operation version {{result.current.operation.version}}</p><p>{{result.current.intake.family_label}}</p><p>{{result.current.intake.need}}</p><p>Current details may have advanced after the original mapping. This read does not record approval or a physical stock movement.</p><a [routerLink]="['/sakuna/relief-and-logistics/needs',result.current.intake.id,result.current.intake.stage==='under_review'?'assessment':'decision']">Continue current relief workflow</a></section>}
@if(!model.pending()&&!model.result()){<button type="button" class="btn" [disabled]="model.busy()" (click)="initialize()">Refresh current access</button>}
}`,
  styleUrl: '../relief-rule-editor.css',
})
export class ReliefMappingRecoveryPage {
  readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  readonly enabled = this.config.mode === 'api' && !!this.config.baseUrl;
  readonly allowed = computed(
    () =>
      !!this.access.signedIn() &&
      this.access.signedIn()?.id === this.access.current().id &&
      !this.access.viewingAs() &&
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  readonly model = new ReliefMappingRecoveryModel(
    inject(ReliefIntakeApi),
    inject(ApiClient),
    {
      getItem: (k) => sessionStorage.getItem(k),
      setItem: (k, v) => sessionStorage.setItem(k, v),
      removeItem: (k) => sessionStorage.removeItem(k),
    },
    this.config.baseUrl ?? 'unconfigured',
  );
  readonly stageLabel = distributionPhaseLabel;
  constructor() {
    effect(() => {
      const allowed = this.allowed(),
        binding = JSON.stringify([this.access.signedIn(), this.access.current(), this.access.viewingAs(), this.access.scopeFilter()]);
      untracked(() => {
        void binding;
        this.model.destroy();
        if (allowed && this.enabled) void this.model.initialize(this.access.current().id);
      });
    });
    inject(DestroyRef).onDestroy(() => this.model.destroy());
  }
  initialize() {
    if (this.allowed() && this.enabled) void this.model.initialize(this.access.current().id);
  }
}
