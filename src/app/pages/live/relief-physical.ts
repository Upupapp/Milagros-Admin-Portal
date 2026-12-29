import { plainQty } from '../../core/relief-qty';
import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  ViewChild,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { ManilaPipe } from '../../core/dates';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { keepWarehouse } from '../../core/handout-desk';
import { ReliefPhysicalApi } from '../../core/relief-physical-api';
import { ReliefPhysicalModel } from '../../core/relief-physical-model';
import { ReliefPhysicalEditor, physicalRecordLabels } from '../relief-physical-editor';
import type { PhysicalEditorIntent } from '../relief-physical-editor';
import { reliefReferenceValid } from '../../core/relief-qr';
import type { DistributionReference, ReliefQrResolution } from '../../core/relief-qr';
import { revealAlert } from '../reveal-alert';
import { ReliefSteps } from '../relief-steps';
import { ReliefTabs } from './relief-kit';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';

@Component({
  selector: 'app-live-relief-physical',
  host: { '[class.embedded]': 'embedded()' },
  imports: [RouterLink, ManilaPipe, ReliefPhysicalEditor, ReliefSteps, ReliefTabs, Icon],
  template: `
@if(canView()&&enabled&&!lookupIntakeId()&&!embedded()){<app-relief-tabs scope="none" active="requests" sub="needs" />}
@if(!lookupIntakeId()&&!embedded()){<app-relief-steps [id]="id()" current="handout" [stage]="model.context()?.intake?.stage" [mapped]="model.context()?true:null">@if(model.context();as context){<a class="btn" routerLink="/sakuna/relief-and-logistics/distribution-lookup" [queryParams]="{program:context.current_claim.program_key}"><app-icon name="qr" [size]="16"/>Look up the family's relief QR</a><button type="button" class="btn" [disabled]="model.busy()||!!model.pending()" (click)="dispatch({kind:'refresh'})"><app-icon name="rotate" [size]="16"/>Reload</button>}</app-relief-steps>}
@if(!canView()||!enabled){<p role="status">This page needs Relief &amp; logistics access. Ask the Super Admin for it.</p>}@else{
 @if(lookupError()){<p role="alert">{{lookupError()}}</p>}
 @if(model.busy()&&!model.context()){<p role="status">Loading the records…</p>}
 @if(model.error()&&!model.context()){<p role="alert">{{model.error()}}</p><button type="button" class="btn" [disabled]="model.busy()" (click)="refresh()">Try again</button>}
 @if(model.storageError()){<p role="alert">This browser could not read or save the backup of your unfinished work, so saving is paused to avoid recording anything twice. Make sure this browser allows site storage. If this message stays, keep this tab open and contact your coordinator.</p>}
 @if(model.blockingEarlier()){<section class="card stack"><h2>An earlier step is not confirmed yet</h2><p>Finish steps 2 to 4 first (what to give, past relief, the decision). Nothing is sent from here until then.</p></section>}
 @if(model.pending();as pending){@if(pendingElsewhere()){<section class="card stack"><h2>Another hand-out step is not confirmed yet</h2><a [routerLink]="['/sakuna/relief-and-logistics/needs',pending.intake_id,'physical']">Open that request</a></section>}@else if(!model.context()){<section class="card stack"><h2>We could not confirm your last step</h2><p>Check whether it was saved before doing anything else.</p><details><summary>Reference for support</summary><code>{{pending.uuid}}</code></details><button type="button" class="btn" [disabled]="model.busy()" (click)="model.recover()">Check if it was saved</button></section>}}
 @if(model.context();as context){<app-relief-physical-editor [context]="context" [headless]="!lookupIntakeId()" [embedded]="embedded()" [options]="model.options()" [busy]="model.busy()||model.handingOver()" [blocked]="model.storageError()||model.blockingEarlier()||pendingElsewhere()" [conflict]="model.conflict()" [stockStopped]="model.moreStopped()" [uncertain]="pendingElsewhere()||model.sending()?'':model.pending()?.uuid??''" [error]="model.error()" [historyShown]="!!model.history()" [preferRecipient]="lookupRecipient()?.member_id??''" (action)="dispatch($event)"/>}
 @if(model.original();as original){@if(embedded()){<p class="notice" role="status">Saved: {{recordLabels[original.kind]}} · {{original.recorded_at|manila}}</p>}@else{<section class="card stack"><h2>Your last step was saved</h2><p>{{recordLabels[original.kind]}} · {{original.recorded_at|manila:'exact'}}</p><details><summary>Reference for support</summary><code>{{original.client_uuid}}</code></details>@if(original.stock_effect;as movement){<h3>Stock change from this step</h3><div class="table-wrap"><table><caption>Batch counts at the time of this step ({{movement.unit.unit_code}})</caption><thead><tr><th>Count</th><th>Before</th><th>After</th></tr></thead><tbody><tr><th>On hand</th><td>{{q(movement.before.on_hand)}}</td><td>{{q(movement.after.on_hand)}}</td></tr><tr><th>Held</th><td>{{q(movement.before.reserved)}}</td><td>{{q(movement.after.reserved)}}</td></tr><tr><th>Free to give</th><td>{{q(movement.before.available)}}</td><td>{{q(movement.after.available)}}</td></tr></tbody></table></div><details><summary>Reference for support</summary><code>{{movement.movement_id}}</code><p>Batch version {{movement.lot_before_version}} → {{movement.lot_after_version}}</p></details>}@else{<p>This step did not change stock.</p>}</section>}}
 @if(model.history();as history){<section class="card stack"><h2>History</h2><p>Showing {{ history.items.length }} {{ history.items.length === 1 ? 'step' : 'steps' }}. {{history.next_cursor?'There are more.':'That is all of them.'}}</p>@for(row of history.items;track row.id){<article class="entry"><h3>{{recordLabels[row.kind]}}</h3><p>{{row.recorded_at|manila:'exact'}}</p>@if(row.original.cancellation;as cancelled){<p>Staff reason: {{cancelled.reason}}</p><p>Reason shown to resident: {{cancelled.citizen_reason}}</p>}<details><summary>Reference for support</summary><p>Staff {{row.actor.person_id}}</p><code>{{row.original.client_uuid}}</code></details></article>}@empty{<p>No steps saved yet.</p>}@if(history.next_cursor){<button type="button" class="btn" [disabled]="model.busy()||(!!model.pending()&&!pendingElsewhere())" (click)="model.loadHistory()">Show more</button>}</section>}
}`,
  styleUrl: '../relief-physical.css',
})
export class ReliefPhysicalPage {
  /** New-user walk (16 Dec 2026): the stock change reads 47 and 45.75, not 47.000 and 45.750. */
  protected readonly q = plainQty;
  readonly lookupIntakeId = input('');
  /** Redesign A (16 Dec 2026): the request page shows the hand-out inside its own card, for this request. */
  readonly intake = input('');
  readonly embedded = input(false);
  /** A saved hand-out step: the request page reads itself again, and opens this step anew. */
  readonly changed = output<void>();
  readonly distributionReference = input<DistributionReference | null>(null);
  readonly lookupRecipient = input<ReliefQrResolution['recipient']>(null);
  readonly lookupError = signal('');
  readonly recordLabels = physicalRecordLabels;
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap);
  readonly id = computed(() => this.lookupIntakeId() || this.intake() || this.params()?.get('id') || '');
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
  /** A receipt with damaged or missing items isn't the end: someone still has to settle them. */
  private told(kind: keyof typeof physicalRecordLabels) {
    return kind === 'receive' && this.model.context()?.variance?.state === 'follow_up_pending'
      ? 'Receipt recorded. Next: settle the damaged or missing items.'
      : physicalRecordLabels[kind] + '.';
  }
  refresh() {
    if (!this.canView() || !this.enabled) return;
    if (this.model.context() && !this.model.pending()) void this.model.refresh();
    else void this.model.initialize(this.access.current().id, this.id());
  }
  async dispatch(intent: PhysicalEditorIntent) {
    if (!this.canView() || !this.enabled) return;
    // Another request's hand-out step waits to be checked: only saving stops; the history and reading again stay open (26 Dec 2026).
    if (this.pendingElsewhere() && !['history', 'compare', 'refresh'].includes(intent.kind)) return;
    if (intent.kind === 'handover') {
      // Improvements (14 Dec 2026): reserve, release and receipt in one confirmation. From a scanned QR, the person
      // receiving must be the QR's recipient, and the release and receipt carry its reference, as the separate steps do.
      this.lookupError.set('');
      let at = intent.at;
      if (this.lookupIntakeId()) {
        const reference = this.distributionReference(),
          recipient = this.lookupRecipient();
        if (
          !reference ||
          !reliefReferenceValid(reference.reference) ||
          !Number.isSafeInteger(reference.reference_version) ||
          reference.reference_version < 1 ||
          !recipient ||
          intent.at.recipient.member_id !== recipient.member_id ||
          intent.at.recipient.identity_fingerprint !== recipient.identity_fingerprint
        ) {
          this.lookupError.set(
            "The relief QR's recipient does not match the person you chose. Scan the relief QR again and check the person's identity. Nothing was sent.",
          );
          return;
        }
        at = { ...at, reference: { ...reference } };
      }
      const site = this.model.options()?.site_warehouse_id,
        r = await this.model.handOver(intent.reserve, at);
      if (r.saved.length) {
        // The next family starts from the same warehouse (28 Dec 2026).
        keepWarehouse(this.access.current().id, intent.reserve.warehouse_id, site);
        this.editor?.acknowledgeRecorded();
      }
      // Stopped half way (25 Dec 2026): what was saved, what was not and why stay on this step, which the page around would
      // open anew without them. The next saved step brings that page up to date.
      if (r.stopped) revealAlert(this.host, this.injector);
      else {
        this.toasts.success('Handed out. The family has received it.');
        this.changed.emit();
      }
      return;
    }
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
            "The relief QR's recipient does not match this step. Scan the relief QR again and check the person's identity. Nothing was sent.",
          );
          return;
        }
        const ok = await this.model.command(intent.kind, { ...intent.fields, distribution_reference: { ...reference } });
        if (ok) {
          this.editor?.acknowledgeRecorded();
          this.toasts.success(this.told(intent.kind));
          // FI-13: the hand-out desk moves to the next family once the receipt is recorded, by either path.
          this.changed.emit();
        } else revealAlert(this.host, this.injector);
        return;
      }
      const site = this.model.options()?.site_warehouse_id,
        ok = await this.model.command(intent.kind, intent.fields);
      if (ok) {
        if (intent.kind === 'reserve') keepWarehouse(this.access.current().id, intent.fields.warehouse_id, site);
        this.editor?.acknowledgeRecorded();
        this.toasts.success(this.told(intent.kind));
        this.changed.emit();
      } else revealAlert(this.host, this.injector);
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
      case 'stock_load':
        // FI-13: the batches for a record just read, without reading the record again.
        await this.model.loadStock();
        break;
      case 'stock_more':
        await this.model.loadStock(true);
        break;
      case 'history':
        await this.model.loadHistory();
        break;
      case 'recover': {
        const asked = this.model.pending(),
          saved = await this.model.recover();
        if (!asked || asked.intake_id !== this.id()) break;
        // Not known yet, or it was not saved: what was typed stays, and the message above says what to do.
        if (!saved) {
          revealAlert(this.host, this.injector);
          break;
        }
        // It was saved: its form closes, instead of saying that the records changed and nothing was sent.
        this.editor?.acknowledgeRecorded();
        this.toasts.success('It was saved. Nothing was saved twice.');
        // A receipt or a cancellation is the last one: no later step brings the page around up to date.
        const now = this.model.context();
        if (now?.receipt || now?.cancellation) this.changed.emit();
        break;
      }
    }
  }
}
