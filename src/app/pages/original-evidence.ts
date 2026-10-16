import {Component,HostListener,OnDestroy,inject,signal} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {ActivatedRoute,RouterLink} from '@angular/router';
import {toSignal} from '@angular/core/rxjs-interop';
import {map} from 'rxjs';
import {OriginalEvidenceExercise,RecoveryRef} from '../core/original-evidence';
import {environment} from '../../environments/environment';
@Component({selector:'app-original-evidence',imports:[FormsModule,RouterLink],templateUrl:'./original-evidence.html',styleUrl:'./original-evidence.css'})
export class OriginalEvidencePage implements OnDestroy {
 readonly enabled=!environment.apiBaseUrl;readonly model=new OriginalEvidenceExercise();readonly tick=signal(0);readonly view=toSignal(inject(ActivatedRoute).paramMap.pipe(map(p=>p.get('view')??'originals')),{initialValue:'originals'});
 readonly tabs=[['originals','OE01 Originals'],['select','OE02 Select'],['transfer','OE03 Transfer & recovery'],['attach','OE04 Review & attach'],['download','OE05 Original access'],['history','OE06 History & unlink']];
 readonly key='milagros:synthetic-originals:v1:ordinary-recorder:local:centre-01'; scenario='valid';recovery='found';reason='';expectedConfig=12;expectedEvidence=2;expectedProfile=1;notice='';
 constructor(){if(!this.enabled)return;try{const raw=JSON.parse(sessionStorage.getItem(this.key)??'null');if(raw&&Object.keys(raw).sort().join(',')==='centre,kind,uuid'&&raw.centre==='synthetic-centre-01'&&['upload','attach'].includes(raw.kind)&&/^[0-9a-f-]{36}$/.test(raw.uuid))this.model.hydrate(raw as RecoveryRef);}catch{sessionStorage.removeItem(this.key);}}
 act(action:()=>void){if(!this.enabled)return;action();this.notice='';this.reason='';this.persist();this.tick.update(n=>n+1);}
 persist(){try{if(this.model.pending)sessionStorage.setItem(this.key,JSON.stringify(this.model.pending));else sessionStorage.removeItem(this.key);}catch{this.notice='Recovery reference could not be persisted. Keep this page open and record the displayed UUID securely.';}}
 choose(){this.act(()=>this.model.choose(this.scenario as 'valid'));}start(){this.act(()=>this.model.start(crypto.randomUUID()));}advance(){this.act(()=>this.model.advance());}validate(){this.act(()=>this.model.validate(this.scenario==='malformed'));}cancel(){this.act(()=>this.model.cancel());}recover(){this.act(()=>this.model.recover(this.recovery as 'found'));}attach(){this.act(()=>this.model.attach(crypto.randomUUID(),this.expectedConfig,this.expectedEvidence,this.expectedProfile));}
 context(kind:'revoked'|'offline'|'failed'|'centre'){this.act(()=>this.model.setContext(kind));this.expectedConfig=0;this.expectedEvidence=0;this.expectedProfile=0;this.scenario='valid';this.recovery='found';}
 parent(){this.act(()=>{this.model.parentSaved=!this.model.parentSaved;this.model.clearPrivate();});}
 markMissing(){if(this.model.original)this.model.original={...this.model.original,available:false};}
 unlink(){const reason=this.reason;this.act(()=>this.model.unlink(reason));}
 download(){if(!this.model.authorized||!this.model.original?.available)return;this.notice='Synthetic interaction only: an authenticated original download would start here after fresh permission and exact historical linkage checks. No file bytes or URL exist in this prototype.';}
 @HostListener('window:offline') offline(){this.context('offline');}
 ngOnDestroy(){this.model.clearPrivate();this.reason='';}
}
