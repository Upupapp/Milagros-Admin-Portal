import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ManilaPipe } from '../../core/dates';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { describeError } from '../../core/api-client';
import { admissionReference, rememberAdmission } from '../../core/command-admission-api';
import { NormalTransferApi } from '../../core/normal-transfer-api';
import { NormalTransferModel } from '../../core/normal-transfer-model';
import {
  arrivalByOthersText,
  counterText,
  physicalStageText,
  transferReasonText,
  transferStateText,
} from '../../core/normal-transfer-presentation';
import type { Current, Phase, Kind, TransferState } from '../../core/normal-transfer-types';
import { plainKey } from '../../core/plain-words';
import { plural } from '../../core/overview';
import { SuperAdminReceiving } from '../../core/super-admin-receiving';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import { ServerClock } from '../../core/server-clock';
import { NotHere } from '../not-here';
import { revealRefusals } from '../reveal-alert';
import { AdmissionReference } from './admission-reference';

@Component({
  selector: 'app-normal-transfer',
  imports: [AdmissionReference, FormsModule, RouterLink, ManilaPipe, NotHere],
  templateUrl: './normal-transfer.html',
  styleUrl: './normal-transfer.css',
})
export class NormalTransferPage {
  readonly w = plainKey;
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private readonly api = inject(NormalTransferApi);
  private readonly receiving = inject(SuperAdminReceiving);
  private readonly config = inject(API_CONFIG);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap);
  private readonly query = toSignal(this.route.queryParamMap);
  readonly model: NormalTransferModel = new NormalTransferModel(
    this.api,
    {
      getItem: (key) => sessionStorage.getItem(key),
      setItem: (key, value) => sessionStorage.setItem(key, value),
      removeItem: (key) => sessionStorage.removeItem(key),
    },
    this.config.baseUrl ?? 'none',
    () =>
      this.actual() && this.canView() && this.localAction()
        ? JSON.stringify([
            this.access.signedIn(),
            this.access.current(),
            this.access.scopeFilter(),
            this.access.viewingAs(),
            this.aggregateId(),
            this.query()?.get('transfer'),
            this.query()?.get('phase'),
          ])
        : null,
    () => this.serverClock.now(),
  );
  readonly enabled = this.config.mode === 'api' && !!this.config.baseUrl;
  readonly aggregateId = computed(() => this.params()?.get('id') ?? '');
  readonly starting = signal(false);
  readonly physical = signal(false);
  readonly manualSource = signal('');
  /**
   * How the family was checked, and the people and the destination chosen for a transfer that isn't reserved yet, aren't
   * lost to a link or Back unasked. On a later step the people and the destination are the transfer's own.
   */
  readonly typed = typedWork({
    read: () => {
      const { phase, selected, selection } = this.model,
        to = phase() === 'reserve' ? selection()?.destination : null;
      return {
        checked: this.manualSource().trim(),
        people: phase() === 'reserve' ? selected() : [],
        to: to ? [to.centre_id, to.room_id] : [],
      };
    },
    // Sent and not answered yet: the page keeps it and checks it when the family is opened again.
    saved: () => !!this.model.pending(),
    ask: () =>
      this.manualSource().trim()
        ? 'What you typed about this transfer isn’t recorded. Leave this page and discard it?'
        : 'This transfer isn’t reserved yet. Leave this page and discard what you chose?',
  });
  readonly finalReviewed = signal(false);
  /** By the server's clock, as the check's end is. */
  readonly now = signal(this.serverClock.now());
  readonly actual = computed(
    () => !!this.access.signedIn() && this.access.signedIn()?.id === this.access.current().id && !this.access.viewingAs(),
  );
  readonly canView = computed(
    () =>
      this.actual() &&
      canOpenSub(this.access.current(), 'sakuna', 'evacuee-monitoring') &&
      can(this.access.current(), 'sakuna', 'Evacuee monitoring', 'View'),
  );
  readonly physicalPhase = computed(() => this.model.phase() === 'depart' || this.model.phase() === 'receive');
  readonly localAction = computed(
    () =>
      this.actual() &&
      can(
        this.access.current(),
        'sakuna',
        'Evacuee monitoring',
        this.model.phase() === 'receive' ? 'Receive evacuation' : 'Manage evacuation',
      ),
  );
  /**
   * Who records the arrival, when this person can't at the chosen center: said before anything is reserved, and before the
   * family leaves (26 Dec 2026). On the arrival itself the server's own reason stands with the transfer.
   */
  readonly arrivalNote = computed(() => {
    const context = this.model.context(),
      to = this.model.selection()?.destination,
      phase = this.model.phase();
    if (!context || !to || (phase !== 'reserve' && phase !== 'depart')) return '';
    if (context.capabilities.receive.allowed && context.receiving_centre_ids.includes(to.centre_id)) return '';
    return arrivalByOthersText(to.centre_label, can(this.access.current(), 'sakuna', 'Evacuee monitoring', 'Receive evacuation'));
  });
  readonly confirmationLive = computed(() => {
    this.now();
    const confirmation = this.model.confirmation();
    return !!confirmation && Date.parse(confirmation.expires_at) > this.now();
  });
  readonly canAttest = computed(
    () =>
      this.localAction() &&
      this.model.canAttest() &&
      this.physical() &&
      !!this.manualSource().trim() &&
      Array.from(this.manualSource().trim()).length <= 2000,
  );
  readonly canExecute = computed(() => this.localAction() && this.model.canExecute() && this.confirmationLive() && this.finalReviewed());
  readonly pendingElsewhere = computed(() => !!this.model.pending() && this.model.pending()!.aggregate_id !== this.aggregateId());
  readonly ownDrafts = computed(
    () =>
      this.model.current()?.drafts.filter((draft) => draft.actor_user_id === this.model.context()?.actor.user_id && !draft.consumed_at) ??
      [],
  );
  /**
   * Live test E2.26 (24 Dec 2026): a destination receipt's reference, which the incident's admission step asks for. Only a
   * completed receipt has one: the server refuses a reservation, a departure or a draft there.
   */
  readonly admissionRef = computed(() => {
    const r = this.model.receipt();
    return r?.kind === 'receive' && r.transfer_state === 'received' ? admissionReference('transfer', r.client_uuid) : '';
  });
  /** N15: the address leads to no family (and no unfinished save waits to be checked): `app-not-here` in place of the page. */
  readonly gone = computed(() => this.model.missing() && !this.model.pending());
  /** N15: the link names a transfer this family doesn't have: said above the list, never passed over in silence. */
  readonly linkNote = signal('');
  /** CI-1 (25 Dec 2026): the records read when a check found that the last step was never saved: said while they are shown. */
  private readonly unsaved = signal<Current | null>(null);
  readonly notSaved = computed(() => !!this.unsaved() && this.unsaved() === this.model.current());
  private epoch = 0;

  constructor() {
    revealRefusals(() => this.model.error());
    effect(() => {
      const binding = JSON.stringify([
        this.aggregateId(),
        this.query()?.get('transfer'),
        this.query()?.get('phase'),
        this.access.signedIn(),
        this.access.current(),
        this.access.scopeFilter(),
        this.access.viewingAs(),
      ]);
      const allowed = this.canView();
      untracked(() => {
        void binding;
        void this.start(allowed);
      });
    });
    effect(() => {
      this.model.selection();
      this.model.draft();
      this.model.pending();
      untracked(() => this.clearPhysical());
    });
    // Kept on this computer so the incident's admission step can offer it as a choice (the server has no such list).
    effect(() => {
      const r = this.model.receipt(),
        reference = this.admissionRef();
      if (!r || !reference) return;
      untracked(() =>
        rememberAdmission(r.acting_person_id, {
          reference,
          kind: 'transfer',
          recorded_at: r.recorded_at,
          centre_label: r.selection.destination.centre_label,
          room_label: r.selection.destination.room_label,
          people: r.selection.member_ids.length,
        }),
      );
    });
    // What was recorded stands at the top of the page and its button far below: the corner says it, with the next step.
    effect(() => {
      const r = this.model.receipt();
      if (r) untracked(() => this.toasts.success(this.toldNext(r.kind, r.selection)));
    });
    const timer = setInterval(() => this.now.set(this.serverClock.now()), 1000);
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      clearInterval(timer);
      this.model.destroy();
    });
  }

  private async start(allowed: boolean) {
    const epoch = ++this.epoch;
    this.model.destroy();
    this.clearPhysical();
    this.linkNote.set('');
    this.starting.set(false);
    if (!allowed || !this.enabled || !this.aggregateId()) return;
    this.starting.set(true);
    try {
      // The Super Admin records arrivals at every center, also at one added just now; for anyone else nothing is asked.
      await this.receiving.ensure();
      if (epoch !== this.epoch) return;
      const context = await this.api.context();
      if (epoch !== this.epoch) return;
      if (!this.actual() || context.actor.person_id !== this.access.current().id)
        throw Error('Transfer access could not be verified for this staff account.');
      await this.model.initialize(context.actor, this.aggregateId(), context);
      if (epoch !== this.epoch || this.model.missing() || this.model.pending() || this.model.error()) return;
      const transferId = this.query()?.get('transfer'),
        phase = this.query()?.get('phase');
      if (transferId && !this.model.current()?.transfers.some((t) => t.id === transferId))
        this.linkNote.set('The transfer in that link isn’t one of this family’s. Their recorded transfers are below.');
      else if (transferId && ['depart', 'receive', 'cancel'].includes(phase ?? ''))
        await this.model.reviewTransfer(transferId, phase as 'depart' | 'receive' | 'cancel');
    } catch (error) {
      if (epoch === this.epoch) this.model.error.set(describeError(error));
    } finally {
      if (epoch === this.epoch) this.starting.set(false);
    }
  }

  refresh() {
    void this.start(this.canView());
  }
  /** A step whose answer never came: asks what was saved, and says so when it was nothing. */
  async recover() {
    const epoch = this.epoch,
      before = this.model.receipt();
    await this.model.recover();
    if (epoch !== this.epoch || this.model.pending() || this.model.receipt() !== before) return;
    this.unsaved.set(this.model.current());
    this.toasts.info('It was not saved. You can do it again.');
  }
  clearPhysical() {
    this.physical.set(false);
    this.manualSource.set('');
    this.finalReviewed.set(false);
  }
  source(value: string) {
    this.manualSource.set(value);
    this.model.confirmation.set(null);
    this.finalReviewed.set(false);
  }
  physicalChanged(value: boolean) {
    this.physical.set(value);
    this.model.confirmation.set(null);
    this.finalReviewed.set(false);
  }
  chooseMember(id: string, value: boolean) {
    this.clearPhysical();
    this.model.toggleMember(id, value);
  }
  chooseDestination(centreId: string, roomId: string) {
    this.clearPhysical();
    this.model.chooseDestination(centreId, roomId);
  }
  review(transferId: string, phase: 'depart' | 'receive' | 'cancel') {
    this.clearPhysical();
    void this.model.reviewTransfer(transferId, phase);
  }
  reserve() {
    if (this.localAction() && this.finalReviewed() && this.model.canReserve()) void this.model.reserve();
  }
  cancel() {
    if (this.localAction() && this.finalReviewed() && this.model.canCancel()) void this.model.cancel();
  }
  save() {
    if (this.localAction() && this.model.canSave()) void this.model.save();
  }
  attest() {
    if (this.canAttest()) void this.model.attest(this.manualSource());
  }
  execute() {
    if (this.canExecute()) void this.model.execute();
  }
  checked(event: Event) {
    return (event.target as HTMLInputElement).checked;
  }
  memberName(id: string) {
    return this.model.current()?.display.members.find((member) => member.member_id === id)?.name ?? 'Someone no longer in this family';
  }
  /** Both centers read this page, so the sentence names them. */
  stateText(state: TransferState, of: { source: { centre_label: string }; destination: { centre_label: string } }) {
    return transferStateText(state, { from: of.source.centre_label, to: of.destination.centre_label });
  }
  reasonText = transferReasonText;
  count = counterText;
  /**
   * Why Manual observation source, the in-person tick and Record the in-person check are greyed, or '' (live test D5.11,
   * 24 Dec 2026: they were greyed with no reason until Save this draft was pressed).
   */
  attestWhy(): string {
    if (!this.physicalPhase() || this.model.confirmation()) return '';
    const action = this.model.phase() === 'receive' ? 'Receive evacuation' : 'Manage evacuation';
    if (!this.localAction()) return 'Your access doesn’t include “' + action + '”, so you can’t record this check.';
    // Checking, an earlier save waiting, a refused step: the page already says so above.
    if (this.model.locked()) return '';
    if (!this.model.allowed()) return 'You can’t record this step here: the reason is under Recorded transfers above.';
    if (!this.model.canSave()) return '';
    if (!this.model.draft()) return 'Press Save this draft first. The in-person check opens once the draft is saved.';
    // The note above already asks to save the reviewed selection again.
    if (!this.model.canAttest()) return '';
    if (!this.manualSource().trim() && !this.physical())
      return 'Write how you checked in Manual observation source and tick the in-person check, then record it.';
    if (!this.manualSource().trim()) return 'Write how you checked in Manual observation source, then record it.';
    if (!this.physical()) return 'Tick the in-person check, then record it.';
    return '';
  }
  /** "1 family", "3 families", "Unknown families" (E2E 11 Dec 2026: "1 families"), as Record departures and arrivals say. */
  counted(n: number | null | undefined, one: string, many: string) {
    return n === null || n === undefined ? 'Unknown ' + many : plural(n, one, many);
  }
  physicalText() {
    return physicalStageText(this.model.phase() as 'depart' | 'receive');
  }
  phaseName(phase: Phase) {
    return {
      reserve: 'Reserve destination',
      depart: 'Record departure',
      receive: 'Record destination receipt',
      cancel: 'Cancel reservation',
    }[phase];
  }
  /** By the saved record's own step: after a reload the page itself starts at "Reserve" again. */
  private toldNext(kind: Kind, to: { phase: Phase; source: { centre_label: string }; destination: { centre_label: string } }) {
    const step = to.phase === 'receive' ? 'arrival' : 'departure';
    return {
      reserve: `Place reserved at ${to.destination.centre_label}. Next: record their departure when they leave.`,
      draft: 'Draft saved. Next: check in person who is here.',
      // An answer that came late: the check is saved, but it can't be used any more.
      confirm: this.model.confirmation()
        ? `In-person check recorded. Next: record their ${step}.`
        : `The in-person check was saved, but do it once more before you record their ${step}.`,
      depart: `Departure recorded. Next: ${to.destination.centre_label} records their arrival.`,
      receive: `Arrival recorded at ${to.destination.centre_label}.`,
      cancel: `Reservation cancelled. The family stays at ${to.source.centre_label}.`,
    }[kind];
  }
  receiptName(kind: Kind) {
    return {
      reserve: 'Reservation recorded',
      draft: 'Draft saved',
      confirm: 'In-person check recorded',
      depart: 'Departure recorded',
      receive: 'Destination receipt recorded',
      cancel: 'Reservation cancelled',
    }[kind];
  }
  centreName(id: string) {
    const selection = this.model.selection() ?? this.model.receipt()?.selection;
    if (selection?.source.centre_id === id) return selection.source.centre_label;
    if (selection?.destination.centre_id === id) return selection.destination.centre_label;
    for (const transfer of this.model.current()?.transfers ?? []) {
      if (transfer.source.centre_id === id) return transfer.source.centre_label;
      if (transfer.destination.centre_id === id) return transfer.destination.centre_label;
    }
    return this.model.context()?.receiving_centres.find((centre) => centre.id === id)?.label ?? 'Recorded source center';
  }
}
