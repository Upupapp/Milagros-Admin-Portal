import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {ActivatedRoute,convertToParamMap} from '@angular/router';
import {of} from 'rxjs';
import {AccessService,Person} from '../../core/access';
import {CommandApi,CommandBundle,CommandOverview} from '../../core/command-api';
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
});
