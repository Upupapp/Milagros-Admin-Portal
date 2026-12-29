import { Component, DestroyRef, ViewChild, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefCoverageApi } from '../../core/relief-coverage-api';
import { ReliefCoverageModel } from '../../core/relief-coverage-model';
import { verifyOperationContext } from '../../core/relief-operation-checks';
import { systemRelief, type SystemRelief } from '../../core/relief-operation-projections';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { ReliefCoverageEditor } from '../relief-coverage-editor';
import type { CoverageEditorIntent } from '../relief-coverage-editor';
import { ReliefSteps } from '../relief-steps';
import { ReliefTabs } from './relief-kit';
import { ReliefRefused } from './relief-step-record';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
@Component({
  selector: 'app-live-relief-coverage',
  host: { '[class.embedded]': 'embedded()' },
  imports: [RouterLink, ReliefCoverageEditor, ReliefSteps, ReliefTabs, Icon, ReliefRefused],
  template: `
@if(canView()&&enabled&&!embedded()){<app-relief-tabs scope="none" active="requests" sub="needs" />}
@if(!embedded()){<app-relief-steps [id]="id()" current="coverage" [stage]="model.context()?.intake_stage??(model.needsProgram()?'under_review':null)" [mapped]="model.context()?true:model.needsProgram()?false:null">@if(model.context()){<button type="button" class="btn" [disabled]="model.busy()||!!model.pending()" (click)="dispatch({kind:'refresh'})"><app-icon name="rotate" [size]="16"/>Reload lists</button>}</app-relief-steps>}
@if(!canView()||!enabled){<p role="status">Checking past relief needs your own staff account with Relief &amp; logistics access.</p>}@else{
@if(model.busy()&&!model.context()){<p role="status">Loading the relief lists…</p>}
@if(model.error()&&!model.context()){@if(model.needsProgram()){<section class="card nextcard"><div><h2>Choose a program first</h2><p>Past relief and the decision are checked against the program, item and amount you choose in step 2.</p></div><a class="btn primary" [routerLink]="['/sakuna/relief-and-logistics/needs',id(),'assessment']">Go to step 2: Choose what to give<app-icon name="arrow" [size]="16"/></a></section>}@else if(model.refused()){<app-relief-refused [code]="model.refused()" [message]="model.error()" />}@else{<p role="alert">{{model.error()}}</p><button type="button" class="btn" [disabled]="model.busy()" (click)="refresh()">Try again</button>}}
@if(model.blockingMapping();as mapping){<section class="card stack"><h2>An earlier program choice is not confirmed yet</h2><p>Check it before you save anything on this page.</p><a routerLink="/sakuna/relief-and-logistics/mapping-recovery">Check the earlier program choice</a></section>}
@if(model.storageError()){<p role="alert">This browser could not read or save the backup of your unfinished work, so saving is paused to avoid recording anything twice. Make sure this browser allows site storage. If this message stays, keep this tab open and contact your coordinator.</p>}
@if(model.blockingDecision();as pending){<section class="card stack"><h2>Another step on this request is not confirmed yet</h2><p>Check it before you save anything else here.</p><a [routerLink]="['/sakuna/relief-and-logistics/needs',pending.intake_id,'decision']">Open the decision</a></section>}
@if(model.pending();as pending){@if(pendingElsewhere()){<section class="card stack"><h2>Another past relief check is not confirmed yet</h2><a [routerLink]="['/sakuna/relief-and-logistics/needs',pending.intake_id,'coverage']">Open that request</a></section>}@else if(!model.context()){<section class="card stack"><h2>We could not confirm your last save</h2><p>Check whether it was saved before doing anything else.</p><details><summary>Reference for support</summary><code>{{pending.uuid}}</code></details><button type="button" class="btn" [disabled]="model.busy()" (click)="dispatch({kind:'recover'})">Check if it was saved</button></section>}}
@if(model.context();as context){<app-relief-coverage-editor [context]="context" [embedded]="embedded()" [sources]="model.sources()" [entries]="model.entries()" [sourcesComplete]="model.sourcesComplete()" [entriesComplete]="model.entriesComplete()" [busy]="model.busy()" [blocked]="model.storageError()||!!model.blockingMapping()||!!model.blockingDecision()||pendingElsewhere()" [conflict]="model.conflict()" [uncertain]="pendingElsewhere()?'':model.pending()?.uuid??''" [error]="model.error()" [savedRef]="model.original()?.client_uuid??null" [systemRelief]="systemRelief()" [autoConfirm]="autoConfirm()" (action)="dispatch($event)"/>}

}`,
  styleUrl: '../relief-rule-editor.css',
})
export class ReliefCoveragePage {
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.paramMap);
  /** Redesign A (16 Dec 2026): the request page shows this step inside its own card, for this request. */
  readonly intake = input('');
  readonly embedded = input(false);
  /** A saved check moves the request on: the request page reloads and opens the next step. */
  readonly changed = output<void>();
  /** 28 Dec 2026: What to give was just saved for a verified family, so a check that finds nothing saves itself. */
  readonly autoConfirm = input(false);
  /** The check that was saved found no relief (sent just before `changed`). */
  readonly foundNone = output<void>();
  readonly id = computed(() => this.intake() || this.params()?.get('id') || '');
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
  private readonly operations = inject(ReliefOperationsApi);
  /**
   * Ella (22 Dec 2026): the relief the family got through this system, read once per request from the same read as
   * step 2 (What to give), so this step never says "none" while step 2 names an earlier pack.
   */
  readonly systemRelief = signal<SystemRelief>({ state: 'unknown' });
  private systemFor = '';
  private systemRead?: AbortController;
  constructor() {
    effect(() => {
      const person = this.access.current().id,
        id = this.id(),
        key = this.canView() && this.enabled && !!this.model.context() ? JSON.stringify([person, id]) : '';
      untracked(() => {
        if (key === this.systemFor) return;
        this.systemRead?.abort();
        this.systemFor = key;
        this.systemRelief.set({ state: 'unknown' });
        if (key) void this.readSystemRelief(person, id, key);
      });
    });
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
    inject(DestroyRef).onDestroy(() => {
      this.model.destroy();
      this.systemRead?.abort();
    });
  }
  private async readSystemRelief(person: string, id: string, key: string) {
    const read = (this.systemRead = new AbortController());
    try {
      const c = await this.operations.operation(id, read.signal);
      verifyOperationContext(c, person, id);
      if (this.systemFor === key) this.systemRelief.set(systemRelief(c));
    } catch {
      // Past this step, or on a failed read, the program is not read again here: the lists below say what they hold.
    }
  }
  refresh() {
    if (!this.canView() || !this.enabled) return;
    if (this.model.context() && !this.model.pending()) void this.model.refresh();
    else void this.model.initialize(this.access.current().id, this.id());
  }
  async dispatch(intent: CoverageEditorIntent) {
    if (!this.canView() || !this.enabled) return;
    // Another request's check waits to be confirmed: only saving stops; reading further and the decision stay open (26 Dec 2026).
    if (this.pendingElsewhere() && !['sources', 'entries', 'compare', 'refresh', 'decision'].includes(intent.kind)) return;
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
      case 'recover': {
        const saved = (await this.model.recover()) ? this.model.context() : null;
        // Not known yet, or it was not saved: the message above says so, and what was typed stays.
        if (!saved) return;
        this.editor?.acknowledgeRecorded(saved);
        this.toasts.success('It was saved. Nothing was saved twice.');
        this.changed.emit();
        return;
      }
      case 'compare':
      case 'refresh':
        this.refresh();
        return;
      case 'decision':
        void this.router.navigate(['/sakuna/relief-and-logistics/needs', this.id(), 'decision']);
        return;
    }
    const context = this.model.context();
    if (ok && context) this.editor?.acknowledgeRecorded(context);
    if (ok)
      this.toasts.success(
        intent.kind === 'review'
          ? 'Past relief checked. Next: approve or decline.'
          : intent.kind === 'add_entry'
            ? 'Past relief added to the list.'
            : 'Past relief corrected.',
      );
    if (ok && intent.kind === 'review') {
      if (intent.fields.result === 'confirmed_no_records') this.foundNone.emit();
      this.changed.emit();
    }
  }
}
