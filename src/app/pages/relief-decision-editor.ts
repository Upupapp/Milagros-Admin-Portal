import {Component,computed,effect,input,output,signal,untracked} from '@angular/core';
import {DatePipe} from '@angular/common';import {FormsModule} from '@angular/forms';
import {exactDecimalEquivalent,exactDecimalValid} from '../core/relief-stock-api';
import {distributionPhaseLabel} from '../core/relief-distribution-view';
import type {DecisionDetailR2} from '../core/relief-coverage-extension';
import type {Decide} from '../core/relief-coverage-types';
type Keys='contract'|'client_uuid'|'attempt_id';
export type DecisionEditorIntent={kind:'approve';fields:Omit<Extract<Decide,{decision:'approve'}>,Keys>}|{kind:'decline';fields:Omit<Extract<Decide,{decision:'decline'}>,Keys>}|{kind:'refresh'|'compare'|'recover'|'coverage'|'mapping'|'physical'};
type Form={decision:''|'approve'|'decline';quantity:string;citizenReason:string;note:string;reference:string};
const blank=():Form=>({decision:'',quantity:'',citizenReason:'',note:'',reference:''});
@Component({selector:'app-relief-decision-editor',imports:[DatePipe,FormsModule],templateUrl:'./relief-decision-editor.html',styleUrl:'./relief-rule-editor.css'})
export class ReliefDecisionEditor {
 readonly context=input.required<DecisionDetailR2>();readonly noteAllowed=input(false);readonly busy=input(false);readonly blocked=input(false);readonly uncertain=input('');readonly conflict=input(false);readonly error=input('');readonly action=output<DecisionEditorIntent>();
 readonly form=signal<Form>(blank());readonly reviewed=signal(false);readonly dirty=signal(false);readonly changed=signal(false);private baseline='';
 readonly locked=computed(()=>this.busy()||this.blocked()||!!this.uncertain()||this.conflict()||this.changed()||!this.context().applicable_assignment||this.context().intake.stage!=='under_review');
 readonly mayApprove=computed(()=>{const c=this.context(),e=c.evaluation;return !!c.mapping&&c.capabilities.approve.allowed&&e?.status==='eligible'&&!!e.binding&&c.identity.status==='current'&&c.coverage.status==='current'&&c.coverage.gaps.length===0;});
 readonly mayDecline=computed(()=>!!this.context().mapping&&this.context().capabilities.decline.allowed);
 readonly quantityValid=computed(()=>{const m=this.context().mapping;return !!m&&exactDecimalValid(this.form().quantity,m.line.item.unit.precision)&&exactDecimalEquivalent(this.form().quantity,m.line.quantity,m.line.item.unit.precision);});
 readonly canDecide=computed(()=>{const f=this.form();return !this.locked()&&this.reviewed()&&f.note.length<=2000&&(!f.note||this.noteAllowed())&&f.reference.length<=2000&&f.citizenReason.length<=2000&&(f.decision==='approve'&&this.mayApprove()&&this.quantityValid()||f.decision==='decline'&&this.mayDecline()&&!!f.citizenReason.trim());});
 private stamp(c:DecisionDetailR2){return JSON.stringify([c.actor,c.intake,c.operation,c.applicable_assignment,c.identity,c.coverage,c.mapping,c.evaluation,c.manual_decision,c.capabilities]);}
 constructor(){effect(()=>{if(!this.noteAllowed())untracked(()=>{this.form.update(f=>({...f,note:''}));this.reviewed.set(false);});});effect(()=>{const stamp=this.stamp(this.context());untracked(()=>{if(stamp===this.baseline)return;this.reviewed.set(false);if(this.baseline&&this.dirty()){this.changed.set(true);return;}this.baseline=stamp;this.clear();});});effect(()=>{this.busy();this.uncertain();this.conflict();untracked(()=>this.reviewed.set(false));});}
 private clear(){this.form.set(blank());this.reviewed.set(false);this.dirty.set(false);this.changed.set(false);}
 update(key:keyof Form,value:string){if(this.locked()||key==='note'&&!this.noteAllowed())return;if(key==='decision'&&!['','approve','decline'].includes(value))return;this.form.update(f=>({...f,[key]:value}));this.dirty.set(true);this.reviewed.set(false);}
 adopt(){if(this.busy()||this.uncertain()||this.conflict())return;this.baseline=this.stamp(this.context());this.clear();}
 acknowledgeRecorded(c:DecisionDetailR2){if(c.intake.id!==this.context().intake.id)return;this.baseline=this.stamp(c);this.clear();}
 decide(){if(!this.canDecide())return;const c=this.context(),m=c.mapping!,f=this.form(),common={expected_intake_version:c.intake.version,expected_operation_version:c.operation.version,expected_mapping_version:m.version,expected_publication_id:m.publication.id,expected_rule_revision:m.publication.revision,expected_material_hash:m.publication.material_hash,expected_identity_fingerprint:c.identity.fingerprint,expected_coverage_generation:c.coverage.generation,expected_scope_version:c.coverage.scope.version,note:f.note.trim()||null,supporting_reference:f.reference.trim()||null};
  if(f.decision==='approve'){this.action.emit({kind:'approve',fields:{...common,decision:'approve',evaluation_binding:c.evaluation!.binding!,lines:[{item_id:m.line.item.id,unit:structuredClone(m.line.item.unit),quantity:f.quantity}],citizen_reason:f.citizenReason.trim()||null}});}
  else this.action.emit({kind:'decline',fields:{...common,decision:'decline',evaluation_binding:null,lines:[],citizen_reason:f.citizenReason.trim()}});
 }
 readonly stageLabel=distributionPhaseLabel;
 checked(event:Event){return(event.target as HTMLInputElement).checked;}
}
