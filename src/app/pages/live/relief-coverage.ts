import { Component, DestroyRef, ViewChild, computed, effect, inject, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefCoverageApi } from '../../core/relief-coverage-api';
import { ReliefCoverageModel } from '../../core/relief-coverage-model';
import { ReliefCoverageEditor } from '../relief-coverage-editor';
import type { CoverageEditorIntent } from '../relief-coverage-editor';
@Component({
  selector: 'app-live-relief-coverage',
  imports: [RouterLink, ReliefCoverageEditor],
  template: `
<nav aria-label="Relief workflow"><a [routerLink]="['/sakuna/relief-and-logistics/needs',id()]">Submitted need</a> · <a [routerLink]="['/sakuna/relief-and-logistics/needs',id(),'assessment']">Assessment</a> · <a [routerLink]="['/sakuna/relief-and-logistics/needs',id(),'decision']">Decision</a></nav>
@if(!canView()||!enabled){<p role="status">This page needs current relief access on the live system.</p>}@else{
@if(model.busy()&&!model.context()){<p role="status">Checking current coverage evidence…</p>}
@if(model.error()&&!model.context()){<p role="alert">{{model.error()}}</p><button type="button" class="btn" [disabled]="model.busy()" (click)="refresh()">Refresh current access</button>}
@if(model.blockingMapping();as mapping){<section class="card stack"><h2>An earlier mapping is unconfirmed</h2><p>Check the original assessment mapping before another coverage or decision action.</p><a routerLink="/sakuna/relief-and-logistics/mapping-recovery">Recover the original mapping</a></section>}
@if(model.storageError()){<p role="alert">This browser could not read or save the backup of your unfinished work, so saving is paused to avoid recording anything twice. Make sure this browser allows site storage. If this message stays, keep this tab open and contact your coordinator.</p>}
@if(model.blockingDecision();as pending){<section class="card stack"><h2>Another workflow action is unconfirmed</h2><p>Check its original result before another write on this request.</p><a [routerLink]="['/sakuna/relief-and-logistics/needs',pending.intake_id,'decision']">Open pending decision</a></section>}
@if(model.pending();as pending){@if(pendingElsewhere()){<section class="card stack"><h2>Another coverage action is unconfirmed</h2><a [routerLink]="['/sakuna/relief-and-logistics/needs',pending.intake_id,'coverage']">Open pending request</a></section>}@else if(!model.context()){<section class="card stack"><h2>Original outcome unconfirmed</h2><p>Private details are unavailable. The reference remains pending.</p><code>{{pending.uuid}}</code><button type="button" class="btn" [disabled]="model.busy()" (click)="model.recover()">Check original result</button></section>}}
@if(model.context();as context){<app-relief-coverage-editor [context]="context" [sources]="model.sources()" [entries]="model.entries()" [sourcesComplete]="model.sourcesComplete()" [entriesComplete]="model.entriesComplete()" [busy]="model.busy()" [blocked]="model.storageError()||!!model.blockingMapping()||!!model.blockingDecision()||pendingElsewhere()" [conflict]="model.conflict()" [uncertain]="pendingElsewhere()?'':model.pending()?.uuid??''" [error]="model.error()" (action)="dispatch($event)"/>}
@if(model.original();as original){<section class="card stack"><h2>Original recorded coverage action</h2><p>This receipt shows the original action. Current workflow evidence may have advanced since it was recorded.</p><code>{{original.client_uuid}}</code></section>}
}`,
  styleUrl: '../relief-rule-editor.css',
})
export class ReliefCoveragePage {
  readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly route = inject(ActivatedRoute);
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
  readonly model = new ReliefCoverageModel(
    inject(ReliefCoverageApi),
    {
      getItem: (k) => sessionStorage.getItem(k),
      setItem: (k, v) => sessionStorage.setItem(k, v),
      removeItem: (k) => sessionStorage.removeItem(k),
    },
    this.config.baseUrl ?? 'unconfigured',
  );
  readonly pendingElsewhere = computed(() => !!this.model.pending() && this.model.pending()!.intake_id !== this.id());
  @ViewChild(ReliefCoverageEditor) private editor?: ReliefCoverageEditor;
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
  async dispatch(intent: CoverageEditorIntent) {
    if (!this.canView() || !this.enabled || this.pendingElsewhere()) return;
    let ok = false;
    switch (intent.kind) {
      case 'add_entry':
        ok = await this.model.add(intent.fields);
        break;
      case 'correct_entry':
        ok = await this.model.correct(intent.entry_id, intent.fields);
        break;
      case 'review':
        ok = await this.model.review(intent.fields);
        break;
      case 'sources':
        await this.model.nextSources();
        return;
      case 'entries':
        await this.model.nextEntries();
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
  }
}
