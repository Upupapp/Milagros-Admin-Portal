import { Component, DestroyRef, ElementRef, Injector, ViewChild, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefPhysicalApi } from '../../core/relief-physical-api';
import { ReliefPhysicalModel } from '../../core/relief-physical-model';
import { ReliefPhysicalEditor, physicalRecordLabels } from '../relief-physical-editor';
import type { PhysicalEditorIntent } from '../relief-physical-editor';
import { reliefReferenceValid } from '../../core/relief-qr';
import type { DistributionReference, ReliefQrResolution } from '../../core/relief-qr';
import { revealAlert } from '../reveal-alert';

@Component({
  selector: 'app-live-relief-physical',
  imports: [RouterLink, DatePipe, ReliefPhysicalEditor],
  template: `
<nav aria-label="Relief workflow"><a [routerLink]="['/sakuna/relief-and-logistics/needs',id()]">Submitted need</a> · <a [routerLink]="['/sakuna/relief-and-logistics/needs',id(),'decision']">Approval record</a> · <a [routerLink]="['/sakuna/relief-and-logistics/needs',id(),'coverage']">Coverage register</a> · <a routerLink="/sakuna/relief-and-logistics/stock-ledger">Stock ledger</a></nav>
@if(!canView()||!enabled){<p role="status">This page needs current relief access on the live system.</p>}@else{
 @if(lookupError()){<p role="alert">{{lookupError()}}</p>}
 @if(model.busy()&&!model.context()){<p role="status">Checking current physical records…</p>}
 @if(model.error()&&!model.context()){<p role="alert">{{model.error()}}</p><button type="button" class="btn" [disabled]="model.busy()" (click)="refresh()">Refresh current access</button>}
 @if(model.storageError()){<p role="alert">This browser could not read or save the backup of your unfinished work, so physical actions are paused to avoid recording anything twice. Make sure this browser allows site storage. If this message stays, keep this tab open and contact your coordinator.</p>}
 @if(model.blockingEarlier()){<section class="card stack"><h2>An earlier workflow action is unconfirmed</h2><p>Check the original assessment, coverage or decision result before a physical action. Nothing new is sent from here.</p></section>}
 @if(model.pending();as pending){@if(pendingElsewhere()){<section class="card stack"><h2>Another physical action is unconfirmed</h2><a [routerLink]="['/sakuna/relief-and-logistics/needs',pending.intake_id,'physical']">Open the pending physical record</a></section>}@else if(!model.context()){<section class="card stack"><h2>Original physical outcome unconfirmed</h2><p>Private details are unavailable. Keep this recovery reference.</p><code>{{pending.uuid}}</code><button type="button" class="btn" [disabled]="model.busy()" (click)="model.recover()">Check original physical result</button></section>}}
 @if(model.context();as context){@if(!lookupIntakeId()){<a class="btn" routerLink="/sakuna/relief-and-logistics/distribution-lookup" [queryParams]="{program:context.current_claim.program_key,cycle:context.current_claim.cycle_id}">Open QR lookup for this program and cycle</a>}<app-relief-physical-editor [context]="context" [options]="model.options()" [busy]="model.busy()" [blocked]="model.storageError()||model.blockingEarlier()||pendingElsewhere()" [conflict]="model.conflict()" [uncertain]="pendingElsewhere()?'':model.pending()?.uuid??''" [error]="model.error()" (action)="dispatch($event)"/>}
 @if(model.original();as original){<section class="card stack"><h2>Original recorded physical action</h2><p>{{recordLabels[original.kind]}} · {{original.recorded_at|date:'medium':'+0800'}} PHT</p><code>{{original.client_uuid}}</code><p>This immutable receipt is separate from any later current record.</p>@if(original.stock_effect;as movement){<h3>Stock movement recorded with this action</h3><code>{{movement.movement_id}}</code><p>Lot version {{movement.lot_before_version}} → {{movement.lot_after_version}} · {{movement.unit.unit_code}}.</p><div class="table-wrap"><table><caption>Original movement balances, not current inventory</caption><thead><tr><th>Recorded balance</th><th>Before</th><th>After</th></tr></thead><tbody><tr><th>On hand</th><td>{{movement.before.on_hand}}</td><td>{{movement.after.on_hand}}</td></tr><tr><th>Reserved</th><td>{{movement.before.reserved}}</td><td>{{movement.after.reserved}}</td></tr><tr><th>Quarantined</th><td>{{movement.before.quarantined}}</td><td>{{movement.after.quarantined}}</td></tr><tr><th>Available</th><td>{{movement.before.available}}</td><td>{{movement.after.available}}</td></tr></tbody></table></div>}@else{<p>No lot movement was recorded with this event.</p>}</section>}
 @if(model.history();as history){<section class="card stack"><h2>Loaded physical history</h2><p>{{history.items.length}} records loaded. {{history.next_cursor?'Further history pages remain.':'The history inventory is complete.'}}</p>@for(row of history.items;track row.id){<article class="entry"><h3>{{recordLabels[row.kind]}}</h3><p>{{row.recorded_at|date:'medium':'+0800'}} PHT · recorded staff reference {{row.actor.person_id}}</p><code>{{row.original.client_uuid}}</code>@if(row.original.cancellation;as cancelled){<p>Staff cancellation reason: {{cancelled.reason}}</p><p>Reason shown to citizen: {{cancelled.citizen_reason}}</p>}</article>}@empty{<p>No physical action is recorded in the full history.</p>}@if(history.next_cursor){<button type="button" class="btn" [disabled]="model.busy()||!!model.pending()" (click)="model.loadHistory()">Load more physical history</button>}</section>}
}`,
  styleUrl: '../relief-physical.css',
})
export class ReliefPhysicalPage {
  readonly lookupIntakeId = input('');
  readonly distributionReference = input<DistributionReference | null>(null);
  readonly lookupRecipient = input<ReliefQrResolution['recipient']>(null);
  readonly lookupError = signal('');
  readonly recordLabels = physicalRecordLabels;
  readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap);
  readonly id = computed(() => this.lookupIntakeId() || this.params()?.get('id') || '');
  readonly enabled = this.config.mode === 'api' && !!this.config.baseUrl;
  readonly canView = computed(
    () =>
      !!this.access.signedIn() &&
      this.access.signedIn()?.id === this.access.current().id &&
      !this.access.viewingAs() &&
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  readonly model = new ReliefPhysicalModel(
    inject(ReliefPhysicalApi),
    {
      getItem: (k) => sessionStorage.getItem(k),
      setItem: (k, v) => sessionStorage.setItem(k, v),
      removeItem: (k) => sessionStorage.removeItem(k),
    },
    this.config.baseUrl ?? 'unconfigured',
  );
  readonly pendingElsewhere = computed(() => !!this.model.pending() && this.model.pending()!.intake_id !== this.id());
  @ViewChild(ReliefPhysicalEditor) private editor?: ReliefPhysicalEditor;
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
  async dispatch(intent: PhysicalEditorIntent) {
    if (!this.canView() || !this.enabled || this.pendingElsewhere()) return;
    if ('fields' in intent) {
      this.lookupError.set('');
      if (this.lookupIntakeId() && (intent.kind === 'release' || intent.kind === 'receive')) {
        const reference = this.distributionReference(),
          recipient = this.lookupRecipient(),
          context = this.model.context();
        if (
          !reference ||
          !reliefReferenceValid(reference.reference) ||
          !Number.isSafeInteger(reference.reference_version) ||
          reference.reference_version < 1 ||
          !recipient ||
          !context?.recipients.some(
            (r) => r.member_id === recipient.member_id && r.identity_fingerprint === recipient.identity_fingerprint,
          ) ||
          (intent.kind === 'receive' &&
            (intent.fields.recipient.member_id !== recipient.member_id ||
              intent.fields.recipient.identity_fingerprint !== recipient.identity_fingerprint))
        ) {
          this.lookupError.set(
            'The current QR-linked recipient does not match this physical action. Recheck the reference and verify the actual recipient. Nothing was sent.',
          );
          return;
        }
        const ok = await this.model.command(intent.kind, { ...intent.fields, distribution_reference: { ...reference } });
        if (ok) this.editor?.acknowledgeRecorded();
        else revealAlert(this.host, this.injector);
        return;
      }
      const ok = await this.model.command(intent.kind, intent.fields);
      if (ok) this.editor?.acknowledgeRecorded();
      else revealAlert(this.host, this.injector);
      return;
    }
    switch (intent.kind) {
      case 'refresh':
      case 'compare':
        this.refresh();
        break;
      case 'stock':
        await this.model.refreshStock();
        break;
      case 'stock_more':
        await this.model.loadStock(true);
        break;
      case 'history':
        await this.model.loadHistory();
        break;
      case 'recover':
        await this.model.recover();
        break;
    }
  }
}
