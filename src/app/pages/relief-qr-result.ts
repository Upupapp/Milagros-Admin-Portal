import { Component, input, output } from '@angular/core';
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
  <p>Checked {{result().server_time|manila}}.</p>
  <dl class="facts"><div><dt>Program</dt><dd>{{result().program.label}}</dd></div><div><dt>Relief cycle</dt><dd>{{result().cycle.label}}</dd></div><div><dt>Request status</dt><dd>{{stage(result().intake.stage)}}</dd></div><div><dt>Approval</dt><dd>{{approval(result().approval_source)}}</dd></div><div><dt>Relief status</dt><dd>{{stage(result().claim.state)}}</dd></div></dl>
  @if(result().recipient;as recipient){<h3>Account owner on this request</h3><p>{{recipient.label}}</p><p>Before you hand anything over, check the ID of the person in front of you.</p>}
  @else{<p>We could not match this code to a family member. Check the resident's ID and record before you go on.</p>}
  @for(reason of result().reasons;track $index){<p class="notice">{{reasonText(reason)}}</p>}
  <p>Looking up a code does not change anything. Nothing is approved, set aside or handed out yet.</p>
  @if(result().capabilities.open_physical&&result().recipient){<button type="button" class="btn primary" (click)="open.emit()">Go to hand-out steps</button>}
 </section>
 `,
  styleUrl: './relief-rule-editor.css',
  styles: `h1,h2,h3,label,dt,dd{overflow-wrap:anywhere}.btn{white-space:normal;max-width:100%;overflow-wrap:anywhere;min-width:0}:host{display:block;min-width:0}.facts{display:grid;gap:var(--s-2)}.facts>div{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:var(--s-2)}dd{margin:0}p,dd{overflow-wrap:anywhere}@media(max-width:480px){.facts>div{grid-template-columns:1fr}}`,
})
export class ReliefQrResult {
  readonly result = input.required<ReliefQrResolution>();
  readonly open = output<void>();
  readonly labels = qrResultLabels;
  readonly reasonText = reliefQrReason;
  stage(code: string) {
    return stageText[code] ?? code.replace(/_/g, ' ');
  }
  approval(code: ReliefQrResolution['approval_source']) {
    return approvalText[code] ?? code;
  }
}
