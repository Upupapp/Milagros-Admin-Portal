import { Component, DestroyRef, ViewChild, computed, effect, inject, untracked } from '@angular/core';
import { ManilaPipe } from '../../core/dates';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { ReliefRuleModel } from '../../core/relief-rule-model';
import { projectRules } from '../../core/relief-operation-projections';
import { ruleDraftToForm } from '../../core/relief-rule-form';
import { ReliefRuleEditor } from '../relief-rule-editor';
import type { RuleEditorIntent } from '../relief-rule-editor';
@Component({
  selector: 'app-live-relief-program-rules',
  imports: [ManilaPipe, RouterLink, ReliefRuleEditor],
  template: `
 <nav aria-label="Relief configuration navigation"><a [routerLink]="['/sakuna/relief-and-logistics/needs']">Submitted relief needs</a> · <a [routerLink]="['/sakuna/relief-and-logistics/program-rules']">Accessible programs</a></nav>
 @if(!canView()||!enabled){<p role="status">Viewing program settings requires current relief access on the live system.</p>}
 @else{
  @if(model.busy()&&!view()){<p role="status">Checking accessible program configuration…</p>}
  @if(model.error()&&!view()){<p role="alert">{{model.error()}}</p><button type="button" class="btn" [disabled]="model.busy()" (click)="refresh()">Refresh current access</button>}
  @if(model.storageError()){<p role="alert">This browser could not read or save the backup of your unfinished work, so saving is paused to avoid recording anything twice. Make sure this browser allows site storage. If this message stays, keep this tab open and contact your coordinator.</p>}
  @if(pendingElsewhere()){<section class="card stack"><h2>Another program action is unconfirmed</h2><p>Resolve that original action before another rule change.</p><a [routerLink]="['/sakuna/relief-and-logistics/program-rules',model.pending()!.program_key]">Open pending program</a></section>}
  @if(!view()&&model.pending()&&!pendingElsewhere()){<section class="card stack"><h2>Rule change result unconfirmed</h2><p>Private settings are unavailable. This original reference remains pending and blocks another write.</p><code>{{model.pending()!.uuid}}</code><button type="button" class="btn" [disabled]="model.busy()" (click)="model.recover()">Check original rule result</button></section>}
  @if(!key()){
   <header class="heading"><div><h1>Relief program rules</h1><p>Open a scoped program to configure its rules.</p></div><button type="button" class="btn" [disabled]="model.busy()" (click)="refresh()">Refresh programs</button></header>
   @if(model.programs();as page){@for(row of page.items;track row.program.key){<article class="card stack"><h2>{{row.program.label}}</h2>@if(row.can_open.allowed){<a [routerLink]="['/sakuna/relief-and-logistics/program-rules',row.program.key]">Configure program rules</a>}@if(!row.can_open.allowed){@for(reason of row.can_open.reasons;track $index){<p class="note warn" role="status">Not open for rules: {{reason.detail}}</p>}@empty{<p class="note warn" role="status">Not open for rules with your current access.</p>}}</article>}@empty{<p>No programs are accessible in this checked page.</p>}@if(page.next_cursor){<button type="button" class="btn" [disabled]="model.busy()" (click)="model.next()">Next program page</button>}}
  }
  @if(view();as context){<app-relief-rule-editor [context]="context" [busy]="model.busy()" [error]="model.error()" [uncertain]="model.pending()?.uuid??''" [conflict]="model.conflict()||model.storageError()" (action)="dispatch($event)"/>@if(model.context()?.history_complete===false){<p class="notice">The loaded accountability history is incomplete. Missing entries are not inferred.</p>}}
  @if(model.original();as original){<section class="card stack"><h2>Original recorded rule change</h2><p>{{original.kind}} recorded {{original.recorded_at|manila:'exact'}} · record version {{original.record_version}}.</p><p>This is the result of the original action. Current rules above are a separate authorized read.</p><details><summary>Recorded action reference</summary><code>{{original.client_uuid}}</code></details></section>}
 }
 `,
  styleUrl: '../relief-rule-editor.css',
  styles: [
    `.note.warn{margin:0;padding:var(--s-2) var(--s-3);border-radius:var(--r-md);background:var(--gold-50);color:var(--gold-800);font-size:var(--fs-sm);line-height:1.5}`,
  ],
})
export class ReliefProgramRulesPage {
  readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap);
  readonly key = computed(() => this.params()?.get('programKey') ?? '');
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
  readonly model = new ReliefRuleModel(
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
    return c ? projectRules(c, this.access.current().name) : null;
  });
  readonly pendingElsewhere = computed(() => !!this.model.pending() && this.model.pending()!.program_key !== this.key());
  @ViewChild(ReliefRuleEditor) private editor?: ReliefRuleEditor;
  constructor() {
    effect(() => {
      const allowed = this.canView(),
        key = this.key(),
        binding = JSON.stringify([this.access.signedIn(), this.access.current(), this.access.viewingAs(), this.access.scopeFilter()]);
      untracked(() => {
        void binding;
        this.model.destroy();
        if (allowed && this.enabled) void this.model.initialize(this.access.current().id, key || undefined);
      });
    });
    inject(DestroyRef).onDestroy(() => this.model.destroy());
  }
  refresh() {
    if (!this.canView() || !this.enabled) return;
    if (this.model.context() && !this.model.pending()) void this.model.refresh();
    else void this.model.initialize(this.access.current().id, this.key() || undefined);
  }
  async dispatch(intent: RuleEditorIntent) {
    if (!this.canView() || !this.enabled || this.pendingElsewhere()) return;
    switch (intent.kind) {
      case 'save': {
        if (await this.model.save(ruleDraftToForm(intent.draft), intent.expected_version, intent.expected_material_version)) {
          const view = this.view();
          if (view) this.editor?.acknowledgeSave(view);
        }
        break;
      }
      case 'publish':
        await this.model.publish(intent.expected_version, intent.expected_material_version, intent.reviewed_material_hash);
        break;
      case 'revoke':
        await this.model.revoke(intent.reason, intent.expected_version);
        break;
      case 'recover':
        await this.model.recover();
        break;
      case 'compare':
      case 'refresh':
        this.refresh();
    }
  }
}
