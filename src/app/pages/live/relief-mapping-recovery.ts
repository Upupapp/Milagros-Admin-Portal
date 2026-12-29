import { Component, DestroyRef, effect, inject, computed, untracked } from '@angular/core';
import { ManilaPipe } from '../../core/dates';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiClient } from '../../core/api-client';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefMappingRecoveryModel } from '../../core/relief-mapping-recovery';
import { distributionPhaseLabel } from '../../core/relief-distribution-view';
import { ReliefTabs } from './relief-kit';
@Component({
  selector: 'app-relief-mapping-recovery',
  imports: [ManilaPipe, RouterLink, ReliefTabs],
  template: `
@if(allowed()&&enabled){<app-relief-tabs scope="none" active="requests" desc="Check whether your last program choice was saved." />}

<!-- Relief plan 5.13 (18 Dec 2026): one sentence, Check again and Back to the request; no versions or IDs on screen. -->
<header class="rhead"><h2>Check your last program choice</h2></header>
@if(!allowed()||!enabled){<p role="status">Sign in with your own relief staff account to check it.</p>}@else{
@if(model.busy()){<p role="status">Checking…</p>}
@if(model.error()){<p role="alert">{{model.error()}}</p>}
@if(model.storageError()){<p role="alert">This browser could not read its note of your last program choice. Open the request and check its program before choosing again.</p>}
@if(model.pending();as pending){<section class="card stack"><h2>Your last program choice may not have saved</h2><p>Check it. Checking does not choose the program again.</p><div class="actions"><button type="button" class="btn primary" [disabled]="model.busy()||model.storageError()" (click)="model.recover()">Check again</button><a class="btn" [routerLink]="['/sakuna/relief-and-logistics/needs',pending.intake_id]">Back to the request</a></div><details><summary>Reference for support</summary><code>{{pending.uuid}}</code></details></section>}
@else if(!model.result()&&!model.notSaved()&&!model.busy()&&!model.error()&&!model.storageError()){<section class="card stack"><h2>Nothing to check</h2><p role="status">No program choice is waiting to be checked in this browser.</p><a class="btn" routerLink="/sakuna/relief-and-logistics/needs">Back to Requests</a></section>}
@if(model.notSaved();as request){<section class="card stack"><h2>Your program choice was not saved</h2><p role="status">It never reached the server. Open the request: if it still waits for a program, choose it there again.</p><a class="btn primary" [routerLink]="['/sakuna/relief-and-logistics/needs',request]">Open the request</a></section>}
@if(model.result();as result){<section class="card stack"><h2>Your program choice was saved</h2><p>{{result.current.intake.family_label}} · saved {{result.original.recorded_at|manila:'exact'}} · now {{stageLabel(result.current.intake.stage)}}</p><a class="btn primary" [routerLink]="['/sakuna/relief-and-logistics/needs',result.current.intake.id]">Back to the request</a></section>}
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
