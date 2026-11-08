import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {ActivatedRoute,convertToParamMap} from '@angular/router';
import {of} from 'rxjs';
import {AccessService,Person} from '../../core/access';
import {CommandApi,CommandBundle,CommandOverview} from '../../core/command-api';
import {ApiError} from '../../core/api-client';
import {LiveCommandPage} from './command-live';

function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>resolve=r);return {promise,resolve};}
const person=(actions:string[]=[],scope:Person['scope']='lgu'):Person=>({id:'staff',name:'Synthetic',role:'test',superAdmin:false,scope,tabs:{sakuna:{subs:['command-and-response'],items:{'Command & response':actions}}}});
function setup(view='intake'){
 const current=signal(person());
 const api={context:vi.fn().mockResolvedValue({offices:[],barangays:[]}),events:vi.fn().mockResolvedValue({items:[],next_cursor:null}),overview:vi.fn(),closure:vi.fn(),review:vi.fn()};
 TestBed.configureTestingModule({imports:[LiveCommandPage],providers:[{provide:AccessService,useValue:{current}},{provide:CommandApi,useValue:api},{provide:ActivatedRoute,useValue:{snapshot:{data:{view}},paramMap:of(convertToParamMap({}))}}]}).overrideComponent(LiveCommandPage,{set:{template:'',imports:[]}});
 const fixture=TestBed.createComponent(LiveCommandPage);fixture.detectChanges();
 return {page:fixture.componentInstance,fixture,current,api};
}
describe('S03 protected command state',()=>{
 beforeEach(()=>localStorage.clear());
 afterEach(()=>{vi.restoreAllMocks();localStorage.clear();});
 it('does not restore an overview response after authority is cleared',async()=>{
  const {page,fixture,current,api}=setup('command');const pending=deferred<CommandOverview>();api.overview.mockReturnValue(pending.promise);
  current.set(person(['View']));fixture.detectChanges();await Promise.resolve();await Promise.resolve();expect(api.overview).toHaveBeenCalled();
  current.set(person());fixture.detectChanges();pending.resolve({phases:{received:99},scope:{office_ids:null,barangay_ids:[],event_ids:null},resources:null,centres:null,stock:null,advisory_coverage:null,dependencies:[]});await Promise.resolve();await Promise.resolve();
  expect(page.overview()).toBeNull();expect(page.context()).toBeNull();expect(page.canView()).toBe(false);
 });
 it('uses a stable UUID for identical retry and replaces it when the payload changes',()=>{
  const {page}=setup();const first=page['uuid']('edit',{expected_version:2,title:'A'});
  expect(page['uuid']('edit',{expected_version:2,title:'A'})).toBe(first);
  expect(page['uuid']('edit',{expected_version:2,title:'B'})).not.toBe(first);
 });
 it('invalidates suitability and readiness on material input changes and reversions',()=>{
  const {page}=setup();page.suitability.set(true);page.setDispatch('instructions','changed');expect(page.suitability()).toBe(false);
  page.suitability.set(true);page.setDispatch('instructions','');expect(page.suitability()).toBe(false);
  page.readiness.update(r=>({...r,roster_checked:true,equipment_checked:true,comms_checked:true}));page.setResource('name','changed');
  expect(page.readiness()).toMatchObject({roster_checked:false,equipment_checked:false,comms_checked:false});
 });
 it('requires municipal resource authority even when barangay staff hold Edit',async()=>{
  const {page,current}=setup();current.set(person(['View','Edit'],['barangay']));page.busy.set(false);
  expect(page['canWrite']('Edit',true)).toBe(false);expect(page.error()).toContain('unavailable');
 });
 it('submits closure with Respond and reserves independent review for Close',()=>{
  const {page}=setup();page.bundle.set({incident:{id:'case',version:3}} as CommandBundle);
  const execute=vi.spyOn(page,'executeCase').mockResolvedValue();page.proposeClosure();expect(execute.mock.calls[0][1]).toBe('Respond');
  page.reviewDecision.set('return');page.review();expect(execute.mock.calls[1][1]).toBe('Close');
 });
 it('freezes uncertain intake and retries only its original UUID/body, then requires a fresh read',async()=>{
  const {page,current,fixture,api}=setup();current.set(person(['View','Edit']));fixture.detectChanges();await fixture.whenStable();page.busy.set(false);
  vi.spyOn(page as unknown as {applyCase:(b:CommandBundle)=>void},'applyCase').mockImplementation(()=>{});
  const create=vi.fn().mockRejectedValueOnce(new ApiError(0,'NETWORK','offline')).mockResolvedValue({incident:{id:'synthetic-case',version:1}});Object.assign(api,{create});
  page.reporter.set('PRIVATE REPORTER');page.fields.update(f=>({...f,title:'PRIVATE ORIGINAL'}));await page.create();
  const original=structuredClone(create.mock.calls[0][0]);expect(page.pending()?.client_uuid).toBe(original.client_uuid);expect(page.retryAvailable()).toBe(true);
  expect(JSON.stringify(localStorage)).not.toContain('PRIVATE');page.fields.update(f=>({...f,title:'CHANGED'}));page.newIntake();await page.create();expect(create).toHaveBeenCalledTimes(1);
  await page.retryPending();expect(create).toHaveBeenCalledTimes(2);expect(create.mock.calls[1][0]).toEqual(original);expect(page.pending()).toBeNull();expect(page.requiresReload()).toBe(true);
 });
 it('retains an unknown outcome after a later rejection and loses executable recovery on scope change',async()=>{
  const {page,current,fixture}=setup();current.set(person(['View','Edit']));fixture.detectChanges();await fixture.whenStable();page.busy.set(false);
  const send=vi.fn().mockRejectedValueOnce(new ApiError(0,'NETWORK','offline')).mockRejectedValueOnce(new ApiError(404,'NOT_FOUND','unknown'));
  await page['command']('resource-create',null,'same-reference',send,()=>{});await page.retryPending();expect(send).toHaveBeenCalledTimes(2);expect(page.pending()?.client_uuid).toBe('same-reference');
  current.set({...person(['View','Edit']),id:'different-actor'});fixture.detectChanges();await fixture.whenStable();expect(page.pending()).toBeNull();expect(page.retryAvailable()).toBe(false);
  current.set(person(['View','Edit']));fixture.detectChanges();await fixture.whenStable();expect(page.pending()?.client_uuid).toBe('same-reference');expect(page.retryAvailable()).toBe(false);await page.retryPending();expect(send).toHaveBeenCalledTimes(2);expect(page['canWrite']('Edit')).toBe(false);
 });
 it('blocks before dispatch when reference storage fails and retains malformed-success uncertainty',async()=>{
  const {page,current,fixture}=setup();current.set(person(['View','Edit']));fixture.detectChanges();await fixture.whenStable();page.busy.set(false);
  const send=vi.fn().mockResolvedValue(null),apply=vi.fn();const storage=vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('unavailable');});
  await page['command']('resource-create',null,'reference',send,apply);expect(send).not.toHaveBeenCalled();expect(page.pendingStorageError()).toBe(true);storage.mockRestore();
  await page['command']('resource-create',null,'reference',send,apply);expect(send).toHaveBeenCalledTimes(1);expect(apply).not.toHaveBeenCalled();expect(page.pending()).not.toBeNull();expect(page.retryAvailable()).toBe(true);
 });
 it('names the triage field a 400 rejects by its visible label, with the current and a friendlier server message',async()=>{
  const {page,current,fixture}=setup('validate');current.set(person(['View','Verify']));fixture.detectChanges();await fixture.whenStable();page.busy.set(false);
  const reject=(message:string)=>page['command']('verify','case','reference',()=>Promise.reject(new ApiError(400,'VALIDATION_FAILED','Invalid body',[{path:'/triage/notes',message}])),()=>{});
  await reject('Too small: expected string to have >=1 characters');
  expect(page.error()).toBe('Some details need fixing. Private triage notes: fill this in.');
  await reject('Add private triage notes');
  expect(page.error()).toBe('Some details need fixing. Private triage notes: add private triage notes.');
  expect(page.pending()).toBeNull();
 });
 it('releases a first explicit version rejection without enabling an automatic retry',async()=>{
  const {page,current,fixture}=setup();current.set(person(['View','Edit']));fixture.detectChanges();await fixture.whenStable();page.busy.set(false);const conflict=vi.fn();
  await page['command']('resource-edit','resource','reference',()=>Promise.reject(new ApiError(409,'VERSION_CONFLICT','changed')),()=>{},conflict);
  expect(page.pending()).toBeNull();expect(page.retryAvailable()).toBe(false);expect(conflict).toHaveBeenCalledTimes(1);
 });

 it('requires current admission revision and separate MDRRMO authority for transported approval',()=>{
  const {page}=setup();page.bundle.set({incident:{id:'case',version:5,phase:'closure_review',evacuees_transported:true,closure:{exception:'Synthetic fixture exception',evidence_ids:[],admission_revision:2}},evidence:[],evidence_digest:'digest'} as unknown as CommandBundle);page.reviewDecision.set('approve');page.reviewAttested.set(true);page.admissionAttested.set(true);const execute=vi.spyOn(page,'executeCase').mockResolvedValue();
  page.admissionReview.set({revision:2,ready:true,can_review:false});page.review();expect(execute).not.toHaveBeenCalled();
  page.admissionReview.set({revision:2,ready:false,can_review:true});page.review();expect(execute).not.toHaveBeenCalled();
  page.admissionReview.set({revision:2,ready:true,can_review:true});expect(page.closureEligible()).toBe(false);page.review();expect(execute).toHaveBeenCalledWith('review','Close',expect.objectContaining({expected_admission_revision:2,admission_review_attested:true}),expect.any(Function));
 });
 it('invalidates MDRRMO admission attestation when current proof is reloaded',()=>{const {page}=setup();page.admissionAttested.set(true);page.setAdmissionReview({revision:3,ready:true,can_review:true});expect(page.admissionAttested()).toBe(false);});

 it('allows a Respond proposal with complete admission proof without granting MDRRMO review authority',()=>{const {page}=setup();page.bundle.set({incident:{id:'case',version:6,phase:'responding',evacuees_transported:true}} as CommandBundle);const execute=vi.spyOn(page,'executeCase').mockResolvedValue();page.proposeClosure();expect(execute).not.toHaveBeenCalled();page.admissionReview.set({revision:3,ready:true,can_review:false});expect(page.closureEligible()).toBe(true);page.proposeClosure();expect(execute).toHaveBeenCalledWith('closure','Respond',expect.objectContaining({expected_admission_revision:3}),expect.any(Function));});
 it('blocks approval when the saved closure targets an older admission revision',()=>{const {page}=setup();page.bundle.set({incident:{id:'case',version:7,phase:'closure_review',evacuees_transported:true,closure:{admission_revision:1}}} as CommandBundle);page.admissionReview.set({revision:2,ready:true,can_review:true});page.admissionAttested.set(true);page.reviewDecision.set('approve');expect(page.reviewEligible()).toBe(false);});

 it('clears previous overview totals before refresh and keeps them cleared on a failed read',async()=>{const {page,fixture,current,api}=setup('command');const overview={phases:{responding:2},scope:{office_ids:null,barangay_ids:[],event_ids:null},resources:null,centres:null,stock:null,advisory_coverage:null,dependencies:[]} as CommandOverview;api.overview.mockResolvedValue(overview);current.set(person(['View']));fixture.detectChanges();await fixture.whenStable();await vi.waitFor(()=>expect(page.overview()).toEqual(overview));api.overview.mockRejectedValue(new ApiError(503,'SOURCE_UNAVAILABLE','Overview unavailable'));const refresh=page.load();expect(page.overview()).toBeNull();await refresh;expect(page.overview()).toBeNull();expect(page.busy()).toBe(false);expect(page.error()).not.toBe('');});

});
