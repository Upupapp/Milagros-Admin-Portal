import { Component, computed, input } from '@angular/core';
import type { ReliefQrResolution } from '../core/relief-qr';
import { reliefQrReason } from '../core/relief-qr-copy';
const qrResultLabels: Record<ReliefQrResolution['result'], string> = {
  matched: 'Request found: check who is collecting',
  recipient_unresolved: 'Request found, but the family member is not confirmed',
  already_released: 'Already released: check if the family received it',
  already_received: 'The family already received this relief',
  blocked: 'This relief cannot be handed out',
};
const stageText: Record<string, string> = {
  draft: 'Not sent yet',
  requested: 'Sent, waiting for review',
  under_review: 'Under review',
  approved: 'Approved',
  declined: 'Declined',
  // End-to-end run (22 Dec 2026): staff's word is Held (glossary), not Reserved.
  reserved: 'Held, ready to hand out',
  released: 'Released from the warehouse',
  delivery_recorded: 'Delivered',
  received: 'Collected',
  cancelled: 'Cancelled',
  // Edge matrix L19 (24 Dec 2026): the stages a request waits in, in the app's words where it has one
  // (relief_distribution_status_card.dart): Waiting, and Under Review for an appeal (owner ruling, 3 Oct 2026).
  waiting: 'Waiting for its next pack date',
  make_up_pending: 'Make-up pack, waiting for a second approval',
  appeal_under_review: 'Under Review',
};
/**
 * Edge matrix L19 (24 Dec 2026): a request that is not ready to hand out, and what the desk does next. Its own stage
 * is shown then, not the hand-out record's.
 */
const deskNext: Record<string, string> = {
  draft: 'Do not hand anything over. The family has not sent this request yet.',
  requested: 'Do not hand anything over yet. The request is waiting for staff to review and approve it under Requests.',
  under_review: 'Do not hand anything over yet. Staff are still reviewing the request under Requests.',
  declined: 'Do not hand anything over. The request was declined; the family can see the reason in the app.',
  waiting:
    'Do not hand anything over yet. The family is on the waiting list for its next pack date; the request goes back to review by itself then. Open it under Requests to see the date.',
  make_up_pending:
    'Do not hand anything over yet. This make-up pack needs a second staff member to approve it under Requests. Scan the code again once it is approved.',
  appeal_under_review:
    'Do not hand anything over yet. The family appealed a declined request and staff are reviewing it again under Requests. Scan the code again once it is approved.',
};
const approvalText: Record<ReliefQrResolution['approval_source'], string> = {
  current: 'Approved, and the approval still holds',
  changed: 'The approval changed after this code was made',
  unavailable: 'The approval could not be checked',
};
@Component({
  selector: 'app-relief-qr-result',
  imports: [],
  template: `
 <section class="card stack" aria-labelledby="qr-result-title">
  <h2 id="qr-result-title">{{title()}}</h2>
  <dl class="facts">@if(result().recipient;as recipient){<div><dt>Collecting</dt><dd><b>{{recipient.label}}</b></dd></div>}@if(family()){<div><dt>Family</dt><dd>{{family()}}</dd></div>}<div><dt>{{handOut()?'Hand over':'Relief'}}</dt><dd>{{give()||result().program.label}}</dd></div><div><dt>Status</dt><dd>{{stage(status())}}@if(result().approval_source!=='current'){ · {{approval(result().approval_source)}}}</dd></div></dl>
  @if(handedStage()){}@else if(next()){<p class="notice">{{next()}}</p>}@else if(result().recipient){@if(handOut()){<p class="notice">Check the ID of the person collecting, then hand over below.</p>}@else{<p class="notice">Check the ID of the person collecting before you hand anything over.</p>}}
  @else{<p>We could not match this code to a family member. Check the resident's ID and record before you go on.</p>}
  @for(reason of shownReasons();track $index){<p class="notice">{{reasonText(reason)}}</p>}
 </section>
 `,
  styleUrl: './relief-rule-editor.css',
  styles: `h1,h2,h3,label,dt,dd{overflow-wrap:anywhere}.btn{white-space:normal;max-width:100%;overflow-wrap:anywhere;min-width:0}:host{display:block;min-width:0}.facts{display:grid;gap:var(--s-2)}.facts>div{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:var(--s-2)}dd{margin:0}p,dd{overflow-wrap:anywhere}@media(max-width:480px){.facts>div{grid-template-columns:1fr}}`,
})
export class ReliefQrResult {
  readonly result = input.required<ReliefQrResolution>();
  /**
   * Relief plan 5.5 (19 Dec 2026): one result card, then the hand-out steps below it with no extra click. The family and
   * what to hand over come from those steps' records once they are read; until then the card names the program.
   */
  readonly family = input('');
  readonly give = input('');
  /**
   * Hand out (19 Dec 2026): the stage the hand-out steps' records show once the relief has left the warehouse
   * (released, delivered or received). The card then says it was handed over instead of Ready to hand over.
   */
  readonly handedStage = input('');
  /** The server allows the hand-out steps for this person: they show below the card. */
  readonly handOut = computed(() => this.result().capabilities.open_physical && !!this.result().recipient);
  /** L19: the request's own stage while it waits (waiting list, second approval, appeal…), else the hand-out record's. */
  readonly status = computed(() => {
    const intake = this.result().intake.stage;
    return this.handedStage() || (Object.hasOwn(deskNext, intake) ? intake : this.result().claim.state);
  });
  /** L19: what the desk does with a request that is not ready to hand out, or '' when it is. */
  readonly next = computed(() => (this.handedStage() ? '' : (deskNext[this.result().intake.stage] ?? '')));
  readonly title = computed(() =>
    // Live test, 21 Dec 2026: "Handed over" only once the receipt is recorded; released, it still waits for the receipt.
    this.handedStage() === 'received'
      ? 'Handed over'
      : this.handedStage()
        ? 'Released: record the receipt'
        : this.next()
          ? this.result().intake.stage === 'declined' || this.result().intake.stage === 'draft'
            ? qrResultLabels.blocked
            : 'Not ready to hand out yet'
          : this.result().result === 'matched' && this.handOut()
            ? 'Ready to hand over'
            : qrResultLabels[this.result().result],
  );
  /** Flow 3 walk (17 Dec 2026): the ID check is said once, above, so its server reason is not repeated. */
  // Once the receipt is saved, "Check if the family received it" is answered, so that reason is not shown again.
  readonly shownReasons = computed(() =>
    this.result().reasons.filter(
      (r) => r !== 'RELIEF_QR_STAFF_VERIFICATION_REQUIRED' && !(r === 'RELIEF_QR_ALREADY_RELEASED' && this.handedStage() === 'received'),
    ),
  );
  readonly reasonText = reliefQrReason;
  stage(code: string) {
    // L19: never a raw stage name; an unknown one sends the desk to the request itself.
    return stageText[code] ?? 'Not known here. Open the request under Requests to check it.';
  }
  approval(code: ReliefQrResolution['approval_source']) {
    return approvalText[code] ?? code;
  }
}
