import {Component,DestroyRef,computed,effect,inject,output,signal,untracked} from '@angular/core';
import {NgTemplateOutlet} from '@angular/common';
import {FormsModule} from '@angular/forms';
import {AccessService,can,canOpenSub,visibleBarangays} from '../../core/access';
import {API_CONFIG} from '../../core/api-config';
import {ApiError,describeError} from '../../core/api-client';
import {reliefLocalTime,reliefTimeFromPHT} from '../../core/relief-time';
import {exactDecimalValid} from '../../core/relief-stock-api';
import {ReliefApi} from '../../core/relief-api';
import type {ReliefBarangayOption,ReliefContext,ReliefCycle,ReliefCycleData,ReliefItem,ReliefItemData,ReliefOfficeOption,ReliefReferenceKind,ReliefWarehouse,ReliefWarehouseData} from '../../core/relief-api';

/** Everything the three create forms can hold. Each kind sends only its own fields. */
export interface ReferenceDraft{office_id:string;barangay_id:string;name:string;unit_code:string;precision:string;low_buffer:string;code:string;opens_at:string;closes_at:string;event_id:string;active:boolean;source:string;checked_at:string;expires_at:string;}
export type ReferenceData=ReliefWarehouseData|ReliefItemData|ReliefCycleData;
export type ReferenceRecord=ReliefWarehouse|ReliefItem|ReliefCycle;
/** A create whose outcome is not known yet. It keeps its UUID, which is also the new record's ID, so resending it can never make a second record. */
export interface ReferencePending{kind:ReliefReferenceKind;body:{client_uuid:string;data:ReferenceData}}

export const blankReferenceDraft=():ReferenceDraft=>({office_id:'',barangay_id:'',name:'',unit_code:'',precision:'0',low_buffer:'0',code:'',opens_at:'',closes_at:'',event_id:'',active:true,source:'',checked_at:'',expires_at:''});
export const referenceKindLabel:Record<ReliefReferenceKind,string>={warehouse:'Warehouse',item:'Item',cycle:'Relief cycle'};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text=(v:string,max=2000)=>!!v.trim()&&v.length<=max;

/**
 * Builds the create body for one kind from the shared draft, or says what is missing. It mirrors the server's
 * checks so most mistakes are caught before sending; the server still has the last word.
 */
export function referenceData(kind:ReliefReferenceKind,d:ReferenceDraft,now=Date.now()):{data:ReferenceData}|{problem:string}{
 if(!uuid.test(d.office_id))return{problem:'Choose the office this record belongs to.'};
 if(!text(d.name))return{problem:'Enter a name.'};
 if(!text(d.source))return{problem:'Enter where these details come from.'};
 const checked=Date.parse(d.checked_at),expires=Date.parse(d.expires_at);
 if(!Number.isFinite(checked)||!Number.isFinite(expires))return{problem:'Enter when the details were checked and when they need checking again.'};
 if(checked>now)return{problem:'The checked time cannot be in the future.'};
 if(expires<=now||expires<=checked)return{problem:'The re-check time must be in the future and after the checked time.'};
 const provenance={source:d.source.trim(),checked_at:d.checked_at,expires_at:d.expires_at},name=d.name.trim();
 if(kind==='warehouse'){
  if(!uuid.test(d.barangay_id))return{problem:'Choose the warehouse barangay.'};
  return{data:{office_id:d.office_id,barangay_id:d.barangay_id,name,active:d.active,provenance}};
 }
 if(kind==='item'){
  const precision=Number(d.precision);
  if(!text(d.unit_code,40))return{problem:'Enter the unit, for example kg or pack.'};
  if(!/^[0-6]$/.test(d.precision))return{problem:'Choose 0 to 6 decimal places.'};
  if(!exactDecimalValid(d.low_buffer,precision,true))return{problem:'Enter the low-stock level as an exact number with up to '+precision+' decimal places.'};
  return{data:{office_id:d.office_id,name,unit_code:d.unit_code.trim(),precision,low_buffer:d.low_buffer,active:d.active,provenance}};
 }
 const opens=Date.parse(d.opens_at),closes=Date.parse(d.closes_at);
 if(!text(d.code,80))return{problem:'Enter a short cycle code.'};
 if(!Number.isFinite(opens)||!Number.isFinite(closes))return{problem:'Enter when the cycle opens and closes.'};
 if(closes<=opens)return{problem:'The cycle must close after it opens.'};
 if(d.event_id.trim()&&!uuid.test(d.event_id.trim()))return{problem:'The damage event ID must be a full record ID, or left empty.'};
 return{data:{office_id:d.office_id,code:d.code.trim(),name,opens_at:d.opens_at,closes_at:d.closes_at,event_id:d.event_id.trim()||null,active:d.active,provenance}};
}

/** True when a record read from the server is the one this body asked for. */
export function referenceMatches(record:ReferenceRecord,body:ReferencePending['body']):boolean{
 if(!record||record.id!==body.client_uuid)return false;
 const r=record as unknown as Record<string,unknown>;
 return Object.entries(body.data).every(([key,value])=>{
  if(key!=='provenance')return r[key]===value;
  const got=r['provenance'] as Record<string,unknown>|undefined,want=value as unknown as Record<string,unknown>;
  return !!got&&Object.keys(want).every(k=>got[k]===want[k]);
 });
}

/** A 409 that means a record with this exact ID already exists, so an earlier send of the same body may have worked. */
function alreadyExists(e:unknown){
 if(!(e instanceof ApiError)||e.status!==409)return false;
 if(e.code==='RELIEF_REFERENCE_EXISTS')return true;
 const fields=(e.details as {fields?:unknown}|undefined)?.fields;
 return e.code==='DUPLICATE'&&Array.isArray(fields)&&fields.length===1&&fields[0]==='id';
}
/** Plain words for the refusals this form can meet; everything else uses the shared wording. */
export function referenceError(e:unknown):string{
 if(e instanceof ApiError&&e.status===409&&e.code==='DUPLICATE'){
  const fields=(e.details as {fields?:unknown}|undefined)?.fields;
  if(Array.isArray(fields)&&fields.includes('code'))return 'This office already has a relief cycle with that code. Use a different code.';
 }
 if(e instanceof ApiError&&e.code==='RELIEF_SOURCE_NOT_CURRENT')return 'The checked time must not be in the future, and the re-check time must still be ahead.';
 if(e instanceof ApiError&&e.code==='RELIEF_CYCLE_WINDOW')return 'The cycle must close after it opens.';
 if(e instanceof ApiError&&e.code==='RELIEF_NEGATIVE_BUFFER')return 'The low-stock level cannot be negative.';
 return describeError(e);
}
/** Outcomes where the server may have saved the record even though no answer arrived. */
function uncertain(e:unknown){return !(e instanceof ApiError)||e.status===0||e.status>=500;}

@Component({selector:'app-relief-references',imports:[FormsModule,NgTemplateOutlet],templateUrl:'./relief-references.html',styleUrls:['../vulnerability.css','../centres.css'],styles:[`:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}.wrap{display:flex;flex-wrap:wrap;gap:var(--s-2)}fieldset{min-width:0}.field{min-width:0}input,select,textarea{min-width:0;max-width:100%}p,code{overflow-wrap:anywhere}[aria-pressed=true]{background:var(--brand-50);border-color:var(--brand)}.note{margin:0;padding:var(--s-2) var(--s-3);border-radius:var(--r-md);background:var(--brand-wash);color:var(--text)}.note.warn{background:var(--gold-50);color:var(--gold-800)}.note.bad{background:var(--rose-50);color:var(--rose)}.muted{color:var(--slate)}`]})
export class ReliefReferencesPanel{
 readonly api=inject(ReliefApi);readonly access=inject(AccessService);private config=inject(API_CONFIG);
 /** Fires after a record is saved, so the host page can read its lists again. */
 readonly changed=output<{kind:ReliefReferenceKind;id:string}>();
 readonly sample=this.config.mode!=='api'||!this.config.baseUrl;
 readonly kindLabel=referenceKindLabel;readonly kinds:ReliefReferenceKind[]=['warehouse','item','cycle'];readonly precisions=['0','1','2','3','4','5','6'];
 readonly localTime=reliefLocalTime;
 readonly kind=signal<ReliefReferenceKind>('warehouse');readonly draft=signal<ReferenceDraft>(blankReferenceDraft());
 readonly context=signal<ReliefContext|null>(null);readonly directory=signal<ReliefOfficeOption[]|null>(null);readonly barangayList=signal<ReliefBarangayOption[]>([]);
 readonly pending=signal<ReferencePending|null>(null);readonly saved=signal<{kind:ReliefReferenceKind;record:ReferenceRecord}|null>(null);
 readonly lookupKind=signal<ReliefReferenceKind>('cycle');readonly lookupId=signal('');readonly found=signal<{kind:ReliefReferenceKind;record:ReferenceRecord}|null>(null);
 readonly busy=signal(false);readonly writing=signal(false);readonly error=signal('');readonly notice=signal('');
 readonly actual=computed(()=>!!this.access.signedIn()&&this.access.signedIn()?.id===this.access.current().id&&!this.access.viewingAs());
 readonly canView=computed(()=>canOpenSub(this.access.current(),'sakuna','relief-and-logistics')&&can(this.access.current(),'sakuna','Relief & logistics','View'));
 readonly canManage=computed(()=>this.canView()&&this.actual()&&can(this.access.current(),'sakuna','Relief & logistics','Manage relief catalogue'));
 /** Super Admin (office_ids null) chooses any canonical office; everyone else only the offices in their relief access. */
 readonly offices=computed<ReliefOfficeOption[]>(()=>{
  const c=this.context(),named=new Map((this.directory()??[]).map(o=>[o.id,o.name]));
  if(!c)return[];
  if(c.office_ids===null)return this.directory()??[];
  return c.office_ids.map(id=>({id,name:named.get(id)??null}));
 });
 readonly barangays=computed(()=>{const allowed=visibleBarangays(this.access.current());return allowed===null?this.barangayList():this.barangayList().filter(b=>allowed.includes(b.name));});
 /** Staff with an explicit warehouse list cannot use a new warehouse until it is added to their relief access. */
 readonly needsAssignment=computed(()=>this.context()?.warehouse_ids!==null);
 private epoch=0;private controller:AbortController|null=null;
 private key:{kind:ReliefReferenceKind;payload:string;uuid:string}|null=null;

 constructor(){
  effect(()=>{JSON.stringify([this.access.signedIn()?.id,this.access.current(),this.access.viewingAs()]);this.canManage();untracked(()=>this.reset());});
  inject(DestroyRef).onDestroy(()=>{this.epoch++;this.controller?.abort();});
 }
 officeName(o:ReliefOfficeOption){return o.name??'Office '+o.id.slice(0,8);}
 private reset(){
  this.epoch++;this.controller?.abort();this.controller=new AbortController();this.key=null;
  this.context.set(null);this.directory.set(null);this.barangayList.set([]);this.draft.set(blankReferenceDraft());this.pending.set(null);this.saved.set(null);this.found.set(null);this.lookupId.set('');
  this.busy.set(false);this.writing.set(false);this.error.set('');this.notice.set('');
  if(!this.sample&&this.canManage())void this.load();
 }
 async load(){
  if(this.busy()||this.sample||!this.canManage())return;
  const epoch=this.epoch,signal=this.controller?.signal;this.busy.set(true);
  try{
   const [context,barangays]=await Promise.all([this.api.context(signal),this.api.barangays(signal)]);
   if(epoch!==this.epoch)return;this.context.set(context);this.barangayList.set(barangays);this.error.set('');
   // Labels only: staff without the directory grant still create records, the office shows by ID.
   try{const offices=await this.api.offices(signal);if(epoch===this.epoch)this.directory.set(offices);}catch{if(epoch===this.epoch)this.directory.set(null);}
  }catch(e){if(epoch===this.epoch)this.error.set(describeError(e));}
  finally{if(epoch===this.epoch)this.busy.set(false);}
 }
 choose(kind:ReliefReferenceKind){if(this.writing()||this.pending())return;this.kind.set(kind);this.error.set('');this.notice.set('');}
 set<K extends keyof ReferenceDraft>(key:K,value:ReferenceDraft[K]){if(this.writing()||this.pending())return;this.draft.update(d=>({...d,[key]:value}));this.error.set('');}
 time(key:'checked_at'|'expires_at'|'opens_at'|'closes_at',value:string){this.set(key,reliefTimeFromPHT(value));}
 /** The same kind and body reuse one UUID, so an unanswered create can be resent safely. A changed body gets a new one. */
 private uuidFor(kind:ReliefReferenceKind,data:ReferenceData){const payload=JSON.stringify(data);if(this.key?.kind===kind&&this.key.payload===payload)return this.key.uuid;const id=crypto.randomUUID();this.key={kind,payload,uuid:id};return id;}
 private send(p:ReferencePending){
  const b=p.body;
  return p.kind==='warehouse'?this.api.createWarehouse(b as {client_uuid:string;data:ReliefWarehouseData}):p.kind==='item'?this.api.createItem(b as {client_uuid:string;data:ReliefItemData}):this.api.createCycle(b as {client_uuid:string;data:ReliefCycleData});
 }
 private read(kind:ReliefReferenceKind,id:string,signal?:AbortSignal):Promise<ReferenceRecord>{return kind==='warehouse'?this.api.warehouse(id,signal):kind==='item'?this.api.item(id,signal):this.api.cycle(id,signal);}
 async create(){
  if(this.sample||!this.canManage()||this.busy()||this.writing()||this.pending())return;
  const kind=this.kind(),checked=referenceData(kind,this.draft());
  if('problem' in checked){this.error.set(checked.problem+' Nothing was sent.');return;}
  await this.dispatch({kind,body:{client_uuid:this.uuidFor(kind,checked.data),data:checked.data}});
 }
 /** Sends exactly the retained body again (same UUID). */
 async resend(){const p=this.pending();if(p&&this.canManage()&&!this.busy()&&!this.writing())await this.dispatch(p);}
 private async dispatch(p:ReferencePending){
  const epoch=this.epoch;this.writing.set(true);this.error.set('');this.notice.set('');this.saved.set(null);
  try{
   const record=await this.send(p);if(epoch!==this.epoch)return;
   if(!referenceMatches(record,p.body)){this.pending.set(p);this.error.set('The server answered with a record that does not match what was sent. Check the saved record before sending anything else.');return;}
   this.accept(p.kind,record);
  }catch(e){
   if(epoch!==this.epoch)return;
   if(alreadyExists(e)){this.pending.set(p);this.writing.set(false);await this.confirm();return;}
   if(uncertain(e)){this.pending.set(p);this.error.set(describeError(e)+' The record may or may not have been saved. Check it before sending again.');return;}
   // A definite refusal saved nothing: keep the entries and use a new UUID next time.
   this.pending.set(null);this.key=null;this.error.set(referenceError(e)+' Nothing was saved. Your entries are kept.');
  }finally{if(epoch===this.epoch)this.writing.set(false);}
 }
 private accept(kind:ReliefReferenceKind,record:ReferenceRecord){
  this.pending.set(null);this.key=null;this.saved.set({kind,record});this.draft.set(blankReferenceDraft());
  this.notice.set(referenceKindLabel[kind]+' saved as version '+record.version+'.'+(kind==='warehouse'&&this.needsAssignment()?' Ask a Super Admin to add it to your relief access before you use it.':''));
  this.changed.emit({kind,id:record.id});
 }
 /** Reads the retained UUID back. Found and matching: it was saved. Not found: it was not, and resending is safe. */
 async confirm(){
  const p=this.pending();if(!p||this.busy()||this.writing())return;
  const epoch=this.epoch;this.busy.set(true);this.error.set('');this.notice.set('');
  try{
   const record=await this.read(p.kind,p.body.client_uuid,this.controller?.signal);if(epoch!==this.epoch)return;
   if(referenceMatches(record,p.body))this.accept(p.kind,record);
   else this.error.set('A record with this reference exists but its details differ from what was sent. Nothing else was sent.');
  }catch(e){
   if(epoch!==this.epoch)return;
   if(e instanceof ApiError&&e.status===404)this.notice.set('Not saved yet. Sending again uses the same reference, so it cannot make a second record.');
   else if(e instanceof ApiError&&e.status===403)this.error.set(describeError(e)+' The record may exist outside your relief access; ask a Super Admin to check it.');
   else this.error.set(describeError(e));
  }finally{if(epoch===this.epoch)this.busy.set(false);}
 }
 /** Drops the retained create without sending it. The entries stay for review. */
 discard(){if(this.writing()||this.busy())return;this.pending.set(null);this.key=null;this.notice.set('The unconfirmed create was set aside. Check the saved records before creating it again.');}
 async lookup(){
  const kind=this.lookupKind(),id=this.lookupId().trim();if(this.busy()||this.writing()||this.sample||!this.canManage())return;
  if(!uuid.test(id)){this.error.set('Enter a full record ID.');return;}
  const epoch=this.epoch;this.busy.set(true);this.found.set(null);this.error.set('');
  try{const record=await this.read(kind,id,this.controller?.signal);if(epoch===this.epoch)this.found.set({kind,record});}
  catch(e){if(epoch===this.epoch)this.error.set(describeError(e));}
  finally{if(epoch===this.epoch)this.busy.set(false);}
 }
 asWarehouse(r:ReferenceRecord){return r as ReliefWarehouse;}asItem(r:ReferenceRecord){return r as ReliefItem;}asCycle(r:ReferenceRecord){return r as ReliefCycle;}
 barangayName(id:string){return this.barangayList().find(b=>b.id===id)?.name??id;}
 officeLabel(id:string){const o=this.offices().find(o=>o.id===id)??this.directory()?.find(o=>o.id===id);return o?this.officeName(o):'Office '+id.slice(0,8);}
}
