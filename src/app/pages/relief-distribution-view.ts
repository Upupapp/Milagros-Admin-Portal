import {Component,effect,input,output,signal} from '@angular/core';
import {DatePipe} from '@angular/common';
import {FormsModule} from '@angular/forms';
import {distributionSteps,distributionPhaseLabel,quantityLabel,stockValue} from '../core/relief-distribution-view';
import type {DistributionStep,DistributionView} from '../core/relief-distribution-view';
import {exactDecimalValid} from '../core/relief-stock-api';

/** Shared presentation, no API adapter or local stock/entitlement mutation. */
@Component({selector:'app-relief-distribution-view',imports:[DatePipe,FormsModule],templateUrl:'./relief-distribution-view.html',styleUrl:'./relief-distribution-view.css'})
export class ReliefDistributionView {
  readonly record=input.required<DistributionView>();
  readonly busy=input(false);
  readonly readonly=input(false);
  readonly error=input('');
  readonly uncertain=input<string|null>(null);
  readonly conflict=input(false);
  readonly step=signal<DistributionStep>('request');
  readonly action=output<{kind:'submit'|'verify'|'approve'|'reserve'|'release'|'receive'|'refresh'|'compare'|'recover';note?:string;approved_quantity?:string;physical_confirmed?:boolean}>();
  readonly source=signal('');
  readonly physical=signal(false);
  readonly reviewed=signal(false);
  readonly proposedQuantity=signal('');
  readonly steps=distributionSteps;
  readonly phaseLabel=distributionPhaseLabel;
  readonly quantity=quantityLabel;
  readonly count=stockValue;
  constructor(){effect(()=>{this.record();this.readonly();this.uncertain();this.conflict();this.source.set('');this.physical.set(false);this.reviewed.set(false);this.proposedQuantity.set('');});}
  open(step:DistributionStep){this.step.set(step);this.source.set('');this.physical.set(false);this.reviewed.set(false);this.proposedQuantity.set('');}
  changeSource(value:string){this.source.set(value);this.physical.set(false);this.reviewed.set(false);}
  checked(event:Event){return(event.target as HTMLInputElement).checked;}
  locked(){return this.busy()||this.readonly()||!!this.uncertain()||this.conflict();}
  permitted(kind:'submit'|'verify'|'approve'|'reserve'|'release'|'receive'){
    return !this.locked()&&this.record().actions[kind].allowed;
  }
  approvalQuantityValid(){const precision=this.record().requested.precision;return precision!==null&&exactDecimalValid(this.proposedQuantity(),precision);}
  send(kind:'submit'|'verify'|'approve'|'reserve'|'release'|'receive'){
    const requirements=this.record().actions[kind];
    if(!this.permitted(kind)||!this.reviewed()||(kind==='approve'&&!this.approvalQuantityValid())||(requirements.requires_note&&!this.source().trim())||(requirements.requires_physical&&!this.physical()))return;
    this.action.emit({kind,...(this.source().trim()?{note:this.source().trim()}:{}),...(kind==='approve'?{approved_quantity:this.proposedQuantity()}:{}),...(requirements.requires_physical?{physical_confirmed:true}:{})});
  }
}
