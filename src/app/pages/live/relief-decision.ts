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
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import { Toasts } from '../../core/toast';
import { ReliefCoverageApi } from '../../core/relief-coverage-api';
import { ReliefDecisionModel, decisionOpen } from '../../core/relief-decision-model';
import { ReliefDecisionEditor } from '../relief-decision-editor';
import type { DecisionEditorIntent } from '../relief-decision-editor';
import { revealAlert } from '../reveal-alert';
import { ReliefSteps } from '../relief-steps';
import { ReliefTabs } from './relief-kit';
import { ReliefRefused } from './relief-step-record';
import { Icon } from '../../core/ui';
/**
 * Live test G1.7 (24 Dec 2026): why taking a request off the waiting list didn't go through, with the next step. A server
 * without the route (staging before the 24 Dec backend) answers 404 NOT_FOUND; the button shows only when the server
 * offers the action, so that message is a safety net.
 */
export function offListError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'DECISION_STAGE_REQUIRED') return 'This request is no longer on the waiting list. Reload it to see where it is now.';
    if (e.code === 'NOT_FOUND')
      return 'Taking a request off the waiting list isn’t open on this server yet. It comes back to To review by itself on its date.';
  }
  return describeError(e);
}
@Component({
  selector: 'app-live-relief-decision',
  host: { '[class.embedded]': 'embedded()' },
  imports: [RouterLink, ReliefDecisionEditor, ReliefSteps, ReliefTabs, Icon, ReliefRefused],
  template: `
@if(canView()&&enabled&&!embedded()){<app-relief-tabs scope="none" active="requests" sub="needs" />}
@if(!embedded()){<app-relief-steps [id]="id()" current="decision" [stage]="model.context()?.intake?.stage??(model.needsProgram()?'under_review':null)" [mapped]="model.context()?true:model.needsProgram()?false:null">@if(model.context()){<button type="button" class="btn" [disabled]="model.busy()||!!model.pending()" (click)="dispatch({kind:'refresh'})"><app-icon name="rotate" [size]="16"/>Reload request</button>}</app-relief-steps>}
@if(!canView()||!enabled){<p role="status">Deciding on this request needs your own staff account with Relief &amp; logistics access.</p>}@else{
@if(model.busy()&&!model.context()){<p role="status">Loading the request…</p>}
@if(model.error()&&!model.context()){@if(model.needsProgram()){<section class="card nextcard"><div><h2>Choose a program first</h2><p>Past relief and the decision are checked against the program, item and amount you choose in step 2.</p></div><a class="btn primary" [routerLink]="['/sakuna/relief-and-logistics/needs',id(),'assessment']">Go to step 2: Choose what to give<app-icon name="arrow" [size]="16"/></a></section>}@else if(model.refused()){<app-relief-refused [code]="model.refused()" [message]="model.error()" />}@else{<p role="alert">{{model.error()}}</p><button type="button" class="btn" [disabled]="model.busy()" (click)="refresh()">Try again</button>}}
@if(model.blockingMapping();as mapping){<section class="card stack"><h2>An earlier program choice is not confirmed yet</h2><p>Check it before you save anything on this page.</p><a routerLink="/sakuna/relief-and-logistics/mapping-recovery">Check the earlier program choice</a></section>}
@if(model.storageError()){<p role="alert">This browser could not read or save the backup of your unfinished work, so saving is paused to avoid recording anything twice. Make sure this browser allows site storage. If this message stays, keep this tab open and contact your coordinator.</p>}
@if(model.blockingCoverage();as pending){<section class="card stack"><h2>Another step on this request is not confirmed yet</h2><p>Check it before you save anything else here.</p><a [routerLink]="['/sakuna/relief-and-logistics/needs',pending.intake_id,'coverage']">Open Past relief</a></section>}
@if(model.pending();as pending){@if(pendingElsewhere()){<section class="card stack"><h2>Another decision is not confirmed yet</h2><a [routerLink]="['/sakuna/relief-and-logistics/needs',pending.intake_id,'decision']">Open that request</a></section>}@else if(!model.context()){<section class="card stack"><h2>We could not confirm your last decision</h2><p>Check whether it was saved before doing anything else.</p><details><summary>Reference for support</summary><code>{{pending.uuid}}</code></details><button type="button" class="btn" [disabled]="model.busy()" (click)="dispatch({kind:'recover'})">Check if it was saved</button></section>}}
@if(model.context();as context){<app-relief-decision-editor [context]="context" [embedded]="embedded()" [waitsUntil]="waitsUntil()" [noteAllowed]="canNote()" [busy]="model.busy() || acting()" [blocked]="model.storageError()||!!model.blockingMapping()||!!model.blockingCoverage()||pendingElsewhere()" [conflict]="model.conflict()" [uncertain]="pendingElsewhere()?'':model.pending()?.uuid??''" [error]="model.error()" [savedRef]="model.original()?.client_uuid??null" [makeUpApprover]="canApproveMakeUp()" (action)="dispatch($event)"/>}

}`,
  styleUrl: '../relief-rule-editor.css',
})
export class ReliefDecisionPage {
  readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.paramMap);
  /** Redesign A (16 Dec 2026): the request page shows this step inside its own card, for this request. */
  readonly intake = input('');
  readonly embedded = input(false);
  /** The day a waiting request comes back, as the request page knows it. */
  readonly waitsUntil = input<string | null | undefined>(null);
  /** A saved decision moves the request on: the request page reloads and opens the next step. */
  readonly changed = output<void>();
  /** Live test G1.7: the request was taken off the waiting list and is in To review again (sent just before `changed`). */
  readonly backInReview = output<void>();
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
  readonly canNote = computed(() => this.canView() && can(this.access.current(), 'sakuna', 'Relief & logistics', 'View relief notes'));
  /** FI-30: only someone with Approve make-up packs sees that make-up pack's Approve and Refuse. The server asks for Approve relief too. */
  readonly canApproveMakeUp = computed(
    () =>
      this.canView() &&
      ['Approve make-up packs', 'Approve relief'].every((a) => can(this.access.current(), 'sakuna', 'Relief & logistics', a)),
  );
  /**
   * Live test G1.7 (24 Dec 2026): a waiting request comes off the list, back to To review, only when the server says so
   * (`capabilities.back_to_review.allowed`: on the waiting list, with Approve relief). An older server sends no such field:
   * the action is not offered there.
   */
  readonly canBackToReview = computed(() => this.canView() && this.model.context()?.capabilities?.back_to_review?.allowed === true);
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
  private readonly coverageApi = inject(ReliefCoverageApi);
  /** A waiting-list or make-up save is on its way: the buttons wait, so a second press can't send a second write (audit 21 Dec 2026). */
  protected readonly acting = signal(false);
  /** Relief plan 4.5: put the request on the waiting list until the family's next pack date, then read it again. */
  private async waitingList() {
    const c = this.model.context();
    if (!c || this.acting()) return;
    this.acting.set(true);
    try {
      await this.coverageApi.waitingList(this.id(), {
        contract: 'S07-RELIEF-DECISION-1',
        client_uuid: crypto.randomUUID(),
        attempt_id: crypto.randomUUID(),
        expected_intake_version: c.intake.version,
        note: null,
      });
      this.toasts.success('Put on the waiting list. It comes back to To review by itself.');
      await this.model.refresh();
      this.changed.emit();
    } catch (e) {
      this.model.error.set(describeError(e));
      revealAlert(this.host, this.injector);
    } finally {
      this.acting.set(false);
    }
  }
  private readonly toasts = inject(Toasts);
  /**
   * Live test G1.7 (24 Dec 2026): take the request off the waiting list before its date. It is Under review again, so the
   * page reads it again and the request shows back in To review, ready to decide.
   */
  private async backToReview() {
    const c = this.model.context();
    if (!c || this.acting() || !this.canBackToReview() || c.intake.stage !== 'waiting') return;
    this.acting.set(true);
    try {
      await this.coverageApi.backToReview(this.id(), {
        contract: 'S07-RELIEF-DECISION-1',
        client_uuid: crypto.randomUUID(),
        attempt_id: crypto.randomUUID(),
        expected_intake_version: c.intake.version,
        note: null,
      });
      this.toasts.success('Taken off the waiting list. It is back in To review: decide it now.');
      await this.model.refresh();
      this.backInReview.emit();
      this.changed.emit();
    } catch (e) {
      this.model.error.set(offListError(e));
      revealAlert(this.host, this.injector);
    } finally {
      this.acting.set(false);
    }
  }
  /** Relief plan 4.6: the second person approves or refuses a make-up pack, then the page reads it again. */
  private async makeUp(approve: boolean, reason: string | null) {
    const c = this.model.context();
    if (!c || this.acting()) return;
    this.acting.set(true);
    try {
      await this.coverageApi.makeUpApproval(this.id(), {
        contract: 'S07-RELIEF-DECISION-1',
        client_uuid: crypto.randomUUID(),
        attempt_id: crypto.randomUUID(),
        expected_intake_version: c.intake.version,
        approve,
        reason,
      });
      this.toasts.success(approve ? 'Make-up pack approved. It can be handed out next.' : 'Make-up pack refused.');
      await this.model.refresh();
      this.changed.emit();
    } catch (e) {
      this.model.error.set(describeError(e));
      revealAlert(this.host, this.injector);
    } finally {
      this.acting.set(false);
    }
  }
  async dispatch(intent: DecisionEditorIntent) {
    if (!this.canView() || !this.enabled) return;
    // While another request's decision waits to be checked nothing is saved here; opening another step and reading again still
    // work (26 Dec 2026: those buttons did nothing then, and said nothing).
    if (this.pendingElsewhere() && !['coverage', 'mapping', 'physical', 'compare', 'refresh'].includes(intent.kind)) return;
    let ok = false;
    switch (intent.kind) {
      case 'approve':
        ok = await this.model.decide('approve', intent.fields);
        break;
      case 'decline':
        ok = await this.model.decide('decline', intent.fields);
        break;
      case 'coverage':
        void this.router.navigate(['/sakuna/relief-and-logistics/needs', this.id(), 'coverage'], { queryParamsHandling: 'preserve' });
        return;
      case 'mapping':
        void this.router.navigate(['/sakuna/relief-and-logistics/needs', this.id(), 'assessment'], { queryParamsHandling: 'preserve' });
        return;
      case 'physical':
        void this.router.navigate(['/sakuna/relief-and-logistics/needs', this.id(), 'physical'], { queryParamsHandling: 'preserve' });
        return;
      case 'waiting':
        await this.waitingList();
        return;
      case 'back-to-review':
        await this.backToReview();
        return;
      case 'make-up-approve':
        await this.makeUp(true, null);
        return;
      case 'make-up-refuse':
        await this.makeUp(false, intent.reason);
        return;
      case 'recover': {
        const saved = await this.model.recover(),
          now = this.model.context();
        if (saved && now) {
          this.editor?.acknowledgeRecorded(now);
          this.toasts.success('It was saved. Nothing was saved twice.');
          this.changed.emit();
        } else if (now && !this.model.pending() && !decisionOpen(now)) {
          // Someone else was first: the step closes, so the corner says it (30 Dec 2026).
          this.toasts.info(this.model.error());
          this.changed.emit();
        }
        // Not known yet, or it was not saved: the message above says so, and what was typed stays.
        else revealAlert(this.host, this.injector);
        return;
      }
      case 'compare':
      case 'refresh':
        this.refresh();
        return;
    }
    const context = this.model.context();
    if (ok && context) {
      this.editor?.acknowledgeRecorded(context);
      const d = context.manual_decision;
      this.toasts.success(
        intent.kind === 'decline'
          ? 'Relief declined.'
          : d?.kind === 'approve' && !!d.make_up && !d.make_up.approval
            ? 'Make-up pack sent for a second approval. Someone else approves it next.'
            : 'Relief approved. Next: scan the family’s relief QR on hand-out day.',
      );
      this.changed.emit();
    } else revealAlert(this.host, this.injector);
  }
}
