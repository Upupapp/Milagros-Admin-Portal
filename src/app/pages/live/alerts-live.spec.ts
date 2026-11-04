import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {ActivatedRoute,convertToParamMap} from '@angular/router';
import {of} from 'rxjs';
import {AccessService,Person} from '../../core/access';
import {AlertBundle,AlertsApi,emptyAlertContent} from '../../core/alerts-api';
import {LiveAlertsPage} from './alerts-live';
import {API_CONFIG} from '../../core/api-config';
import {ApiClient} from '../../core/api-client';
const actor=(actions:string[]=[]):Person=>({id:'staff',name:'Synthetic',role:'test',superAdmin:false,scope:'lgu',tabs:{sakuna:{subs:['advisories-and-alerts'],items:{'Advisories & alerts':actions}}}});
function setup(){const current=signal(actor()),api={context:vi.fn(),communities:vi.fn(),get:vi.fn()};TestBed.configureTestingModule({imports:[LiveAlertsPage],providers:[{provide:AccessService,useValue:{current,signedIn:current,viewingAs:()=>false}},{provide:AlertsApi,useValue:api},{provide:ActivatedRoute,useValue:{snapshot:{data:{view:'review'}},paramMap:of(convertToParamMap({}))}}]}).overrideComponent(LiveAlertsPage,{set:{template:'',imports:[]}});const fixture=TestBed.createComponent(LiveAlertsPage);fixture.detectChanges();return{page:fixture.componentInstance,fixture,current,api};}
function bundle():AlertBundle{return {advisory:{id:'a',version:2,state:'Published',content:{...emptyAlertContent(),issued_at:new Date(Date.now()-1000).toISOString(),expires_at:new Date(Date.now()+1000).toISOString()}},approval_current:true,audience:{current:true},server_time:new Date().toISOString()} as AlertBundle;}
describe('S04 connected authority',()=>{
 afterEach(()=>vi.unstubAllGlobals());
 it.each(['actual actor','permission','version','audience','reason','expiry'])('blocks reviewed publication after %s changes during real-client refresh',async(change)=>{
  const current=signal(actor()),signedIn=signal(actor()),viewingAs=signal(false);
  TestBed.configureTestingModule({imports:[LiveAlertsPage],providers:[{provide:API_CONFIG,useValue:{mode:'api',baseUrl:'http://api.test/api/v1'}},{provide:AccessService,useValue:{current,signedIn,viewingAs}},{provide:ActivatedRoute,useValue:{snapshot:{data:{view:'review'}},paramMap:of(convertToParamMap({}))}}]}).overrideComponent(LiveAlertsPage,{set:{template:'',imports:[]}});
  const fixture=TestBed.createComponent(LiveAlertsPage);fixture.detectChanges();const page=fixture.componentInstance,client=TestBed.inject(ApiClient);
  current.set(actor(['View','Publish']));page.bundle.set(bundle());page.reason.set('Synthetic');
  let release!:(v:boolean)=>void,calls=0;client.token=()=> 'token';client.tokenExpiring=()=>true;client.refreshSession=()=>new Promise<boolean>(r=>release=r);
  vi.stubGlobal('fetch',async()=>{calls++;return new Response(JSON.stringify(bundle()));});
  const pending=page.run('publish','Publish',{reason:'Synthetic'},(key,guard?:()=>boolean)=>(page.api.decision as any)('a','publish',{...key,reason:'Synthetic'},guard));
  if(change==='actual actor')signedIn.set({...actor(),id:'another-actual-staff'});
  if(change==='permission')current.set(actor(['View']));
  if(change==='version')page.bundle.update(b=>({...b!,advisory:{...b!.advisory,version:3}}));
  if(change==='audience')page.bundle.update(b=>({...b!,audience:{...b!.audience,fingerprint:'changed'}}));
  if(change==='reason')page.reason.set('Changed');
  if(change==='expiry')page.now.set(Date.parse(page.bundle()!.advisory.content.expires_at));
  release(true);await pending;expect(calls).toBe(0);
 });
 it('suppresses approval when the valid-until boundary is reached while open',()=>{const{page}=setup();const b=bundle();page.bundle.set(b);page.now.set(Date.parse(b.advisory.content.expires_at)-1);expect(page.approvedNow()).toBe(true);page.now.set(Date.parse(b.advisory.content.expires_at));expect(page.approvedNow()).toBe(false);});
 it('requires explicit fresh checks after content changes and reversions',()=>{const{page}=setup();page.checks.set({audience:true,action:true,equivalence:true});page.setField('title','changed');expect(Object.values(page.checks()).every(Boolean)).toBe(false);page.checks.set({audience:true,action:true,equivalence:true});page.setField('title','');expect(page.checks()).toEqual({audience:false,action:false,equivalence:false});});
 it('clears protected data and input on actor loss, ignoring a late detail response',async()=>{const{page,fixture,current,api}=setup();current.set(actor(['View']));api.context.mockResolvedValue({offices:[],barangays:[],server_time:new Date().toISOString()});api.communities.mockResolvedValue({items:[],next_cursor:null});fixture.detectChanges();await Promise.resolve();await Promise.resolve();let resolve!:(value:AlertBundle)=>void;api.get.mockReturnValue(new Promise<AlertBundle>(r=>resolve=r));page.bundle.set(bundle());page.draft.set({...emptyAlertContent(),body:'Private saved text'});const pending=page.refreshAuthority();current.set(actor());fixture.detectChanges();resolve(bundle());await pending;expect(page.bundle()).toBeNull();expect(page.draft().body).toBe('');expect(page.latest()).toBeNull();});
 it('clears official detail and loaded library when offline',()=>{const{page}=setup();page.bundle.set(bundle());page.rows.set([bundle().advisory]);window.dispatchEvent(new Event('offline'));expect(page.bundle()).toBeNull();expect(page.rows()).toEqual([]);expect(page.error()).toContain('offline');});
 it('does not restore a late refresh after offline and retains only the recovery ID',async()=>{const{page,fixture,current,api}=setup();current.set(actor(['View']));api.context.mockResolvedValue({offices:[],barangays:[],server_time:new Date().toISOString()});api.communities.mockResolvedValue({items:[],next_cursor:null});fixture.detectChanges();await Promise.resolve();await Promise.resolve();let resolve!:(value:AlertBundle)=>void;api.get.mockReturnValue(new Promise<AlertBundle>(r=>resolve=r));page.currentId.set('a');page.bundle.set(bundle());const pending=page.refreshAuthority();window.dispatchEvent(new Event('offline'));resolve(bundle());await pending;expect(page.bundle()).toBeNull();expect(page.currentId()).toBe('a');expect(page.busy()).toBe(false);expect(page.writing()).toBe(false);});
});
