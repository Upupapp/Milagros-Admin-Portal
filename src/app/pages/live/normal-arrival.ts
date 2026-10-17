import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { describeError } from '../../core/api-client';
import { NormalArrivalApi } from '../../core/normal-arrival-api';
import { NormalArrivalModel } from '../../core/normal-arrival-model';

@Component({selector:'app-normal-arrival',imports:[FormsModule,RouterLink],templateUrl:'./normal-arrival.html',styleUrl:'./normal-arrival.css'})
export class NormalArrivalPage {
  readonly access=inject(AccessService);private api=inject(NormalArrivalApi);private config=inject(API_CONFIG);
  private params=toSignal(inject(ActivatedRoute).paramMap);private epoch=0;
  readonly model=new NormalArrivalModel(this.api,{getItem:k=>sessionStorage.getItem(k),setItem:(k,v)=>sessionStorage.setItem(k,v),removeItem:k=>sessionStorage.removeItem(k)},this.config.baseUrl??'none');
  readonly starting=signal(false);readonly startError=signal('');readonly manualSource=signal('');readonly physicallyPresent=signal(false);readonly arrivalReviewed=signal(false);readonly now=signal(Date.now());
  readonly enabled=this.config.mode==='api'&&!!this.config.baseUrl;
  readonly aggregateId=computed(()=>this.params()?.get('id')??'');
  readonly pendingElsewhere=computed(()=>!!this.model.pending()&&this.model.pending()!.aggregate_id!==this.aggregateId());
  readonly pendingFamilyRoute=computed(()=>['/sakuna/evacuee-monitoring',this.model.pending()?.aggregate_id??'', 'arrival']);
  readonly canView=computed(()=>canOpenSub(this.access.current(),'sakuna','evacuee-monitoring')&&can(this.access.current(),'sakuna','Evacuee monitoring','View'));
  readonly actual=computed(()=>!!this.access.signedIn()&&this.access.signedIn()?.id===this.access.current().id&&!this.access.viewingAs());
  readonly canManage=computed(()=>this.actual()&&can(this.access.current(),'sakuna','Evacuee monitoring','Manage evacuation'));
  readonly centre=computed(()=>this.model.context()?.centres.find(c=>c.id===this.model.placement()?.centre_id)??null);
  readonly confirmed=computed(()=>{this.now();const f=this.model.confirmation(),d=this.model.draft();return !!f&&!!d&&!d.consumed_at&&Number.isFinite(Date.parse(f.expires_at))&&Date.parse(f.expires_at)>this.now()&&f.draft_id===d.id&&f.draft_version===d.version&&f.selection_revision===d.selection_revision;});
  readonly canAttest=computed(()=>this.canManage()&&!this.model.locked()&&!!this.model.context()?.capabilities.attest&&!!this.model.draft()&&!this.model.draft()!.consumed_at&&this.physicallyPresent()&&!!this.manualSource().trim()&&this.manualSource().length<=2000);
  readonly canArrive=computed(()=>this.canManage()&&!this.model.locked()&&!!this.model.context()?.capabilities.arrive&&this.confirmed()&&this.arrivalReviewed());
  constructor(){
    effect(()=>{const identity=JSON.stringify([this.access.signedIn(),this.access.current(),this.access.viewingAs(),this.access.scopeFilter(),this.params()?.get('id')]);const allowed=this.canView()&&this.actual();untracked(()=>{void identity;void this.start(allowed);});});
    effect(()=>{this.model.context();this.model.draft();this.model.confirmation();this.model.pending();untracked(()=>{this.manualSource.set('');this.physicallyPresent.set(false);this.arrivalReviewed.set(false);});});
    const timer=setInterval(()=>this.now.set(Date.now()),1000);inject(DestroyRef).onDestroy(()=>{clearInterval(timer);this.epoch++;this.model.destroy();});
  }
  private async start(allowed:boolean){const epoch=++this.epoch;this.model.destroy();this.startError.set('');this.starting.set(false);this.clearAttestation();if(!this.enabled||!allowed)return;const id=this.params()?.get('id');if(!id)return;this.starting.set(true);
    try{const context=await this.api.context(id);if(epoch!==this.epoch)return;if(context.aggregate_id!==id||context.actor.person_id!==this.access.current().id||context.actor.viewing_as)throw Error('Arrival access does not match the selected family and current staff identity.');await this.model.connect(context.actor,id);}catch(e){if(epoch===this.epoch)this.startError.set(describeError(e));}finally{if(epoch===this.epoch)this.starting.set(false);}
  }
  clearAttestation(){this.manualSource.set('');this.physicallyPresent.set(false);this.arrivalReviewed.set(false);}
  chooseMember(id:string,checked:boolean){this.clearAttestation();this.model.chooseMember(id,checked);}
  chooseRoom(centre:string,room:string){this.clearAttestation();this.model.chooseRoom(centre,room);}
  memberName(id:string){return this.model.context()?.members.find(m=>m.id===id)?.name??'Member details unavailable';}
  reasonLabel(value:string){const labels:Record<string,string>={NORMAL_AUTHORITY_UNAVAILABLE:'Normal arrival is not available for this destination.',MEMBER_ALREADY_PRESENT:'This person already has a current placement.',MEMBER_IN_TRANSIT:'This person is currently in transit.',MEMBER_LOCKED:'An active transfer locks this person.',NEEDS_UNSUPPORTED:'The selected room cannot meet the selected people’s recorded support needs.',CAPACITY_UNKNOWN:'Capacity is unknown. This room cannot accept an arrival.',CAPACITY_EXCEEDED:'There is insufficient available person capacity.',SOURCE_EXPIRED:'The reviewed source has expired. Recheck the current records.',SOURCE_CHANGED:'The reviewed source changed. Compare current records before continuing.',READINESS_NOT_APPROVED:'A current approved readiness declaration is required.',CONFIRMATION_EXPIRED:'Physical confirmation expired. Review and attest again.'};return labels[value]??(/^[A-Z][A-Z0-9_]+$/.test(value)?'Arrival could not be confirmed. Recheck the current source, support needs and access.':value);}
  count(value:number|null|undefined){return value===null||value===undefined?'Unknown':String(value);}
  async save(){if(this.canManage())await this.model.save();}
  async attest(){if(this.canAttest())await this.model.attest(this.manualSource());}
  async arrive(){if(this.canArrive())await this.model.arrive();}
  async recover(){if(!this.pendingElsewhere())await this.model.recover();}
}
