import {Component,input,output} from '@angular/core';
import {DatePipe} from '@angular/common';
import type {ReliefQrResolution} from '../core/relief-qr';
import {reliefQrReason} from '../core/relief-qr-copy';
export const qrResultLabels:Record<ReliefQrResolution['result'],string>={matched:'Request matched — verify the recipient',recipient_unresolved:'Recipient identity needs review',already_released:'Already released — check receipt status',already_received:'Receipt already recorded',blocked:'Current request cannot proceed'};
@Component({selector:'app-relief-qr-result',imports:[DatePipe],template:`
 <section class="card stack" aria-labelledby="qr-result-title">
  <h2 id="qr-result-title">{{labels[result().result]}}</h2>
  <p>Lookup checked {{result().server_time|date:'medium':'+0800'}} PHT. This is a lookup snapshot; physical records are checked again separately.</p>
  <dl class="facts"><div><dt>Program</dt><dd>{{result().program.label}}</dd></div><div><dt>Cycle</dt><dd>{{result().cycle.label}}</dd></div><div><dt>Current request stage</dt><dd>{{result().intake.stage}}</dd></div><div><dt>Approval source</dt><dd>{{result().approval_source}}</dd></div><div><dt>Original allocation stage</dt><dd>{{result().claim.state}}</dd></div></dl>
  @if(result().recipient;as recipient){<h3>Recipient linked to this own-account reference</h3><p>{{recipient.label}}</p><p>The account owner is linked to this request. The QR does not prove who is presenting it. Verify the actual recipient before recording a handover.</p>}
  @else{<p>No recipient match is established. Use the current authorized assessment and identity-review workflow.</p>}
  @for(reason of result().reasons;track $index){<p class="notice">{{reasonText(reason)}}</p>}
  <p>No approval, reservation, release or receipt was recorded by this lookup.</p>
  @if(result().capabilities.open_physical&&result().recipient){<button type="button" class="btn primary" (click)="open.emit()">Review current physical records</button>}
 </section>
 `,styleUrl:'./relief-rule-editor.css',styles:`h1,h2,h3,label,dt,dd{overflow-wrap:anywhere}.btn{white-space:normal;max-width:100%;overflow-wrap:anywhere;min-width:0}:host{display:block;min-width:0}.facts{display:grid;gap:var(--s-2)}.facts>div{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:var(--s-2)}dd{margin:0}p,dd{overflow-wrap:anywhere}@media(max-width:480px){.facts>div{grid-template-columns:1fr}}`})
export class ReliefQrResult{
 readonly result=input.required<ReliefQrResolution>();readonly open=output<void>();readonly labels=qrResultLabels;readonly reasonText=reliefQrReason;
}
