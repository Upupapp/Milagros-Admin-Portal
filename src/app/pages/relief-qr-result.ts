import { Component, computed, input, output } from '@angular/core';
import { ManilaPipe } from '../core/dates';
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
  declined: 'Not approved',
  reserved: 'Stock set aside',
  released: 'Released from the warehouse',
  delivery_recorded: 'Delivered',
  received: 'Received by the family',
  cancelled: 'Cancelled',
};
const approvalText: Record<ReliefQrResolution['approval_source'], string> = {
  current: 'Approved, and the approval still holds',
  changed: 'The approval changed after this code was made',
  unavailable: 'The approval could not be checked',
};
@Component({
  selector: 'app-relief-qr-result',
  imports: [ManilaPipe],
  template: `
 <section class="card stack" aria-labelledby="qr-result-title">
  <h2 id="qr-result-title">{{labels[result().result]}}</h2>
  <dl class="facts">@if(result().recipient;as recipient){<div><dt>Account owner</dt><dd><b>{{recipient.label}}</b></dd></div>}<div><dt>Status</dt><dd>{{stage(result().claim.state)}}@if(result().approval_source!=='current'){ · {{approval(result().approval_source)}}}</dd></div></dl>
  @if(result().recipient){<p class="notice">Check the ID of the person collecting before you hand anything over.</p>}
  @else{<p>We could not match this code to a family member. Check the resident's ID and record before you go on.</p>}
  @for(reason of shownReasons();track $index){<p class="notice">{{reasonText(reason)}}</p>}
  @if(result().capabilities.open_physical&&result().recipient&&!opened()){<button type="button" class="btn primary" (click)="open.emit()">ID checked: show the hand-out steps</button>}
 </section>
 `,
  styleUrl: './relief-rule-editor.css',
  styles: `h1,h2,h3,label,dt,dd{overflow-wrap:anywhere}.btn{white-space:normal;max-width:100%;overflow-wrap:anywhere;min-width:0}:host{display:block;min-width:0}.facts{display:grid;gap:var(--s-2)}.facts>div{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:var(--s-2)}dd{margin:0}p,dd{overflow-wrap:anywhere}@media(max-width:480px){.facts>div{grid-template-columns:1fr}}`,
})
export class ReliefQrResult {
  readonly result = input.required<ReliefQrResolution>();
  /** The hand-out steps already show below, so the button that opens them is hidden. */
  readonly opened = input(false);
  readonly open = output<void>();
  /** Flow 3 walk (17 Dec 2026): the ID check is said once, above, so its server reason is not repeated. */
  readonly shownReasons = computed(() => this.result().reasons.filter((r) => r !== 'RELIEF_QR_STAFF_VERIFICATION_REQUIRED'));
  readonly labels = qrResultLabels;
  readonly reasonText = reliefQrReason;
  stage(code: string) {
    return stageText[code] ?? code.replace(/_/g, ' ');
  }
  approval(code: ReliefQrResolution['approval_source']) {
    return approvalText[code] ?? code;
  }
}
