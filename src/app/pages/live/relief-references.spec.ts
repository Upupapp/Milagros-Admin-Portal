import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {AccessService,Person} from '../../core/access';
import {API_CONFIG} from '../../core/api-config';
import {ApiError} from '../../core/api-client';
import type {ReliefContext,ReliefCycle,ReliefItem,ReliefWarehouse} from '../../core/relief-api';
import {ReliefApi} from '../../core/relief-api';
import {ReliefReferencesPanel,ReferenceDraft,blankReferenceDraft,referenceData,referenceMatches} from './relief-references';

const office='00000000-0000-4000-8000-0000000000a1',barangay='00000000-0000-4000-8000-0000000000b1',other='00000000-0000-4000-8000-0000000000a2';
const now=Date.now(),HOUR=3600_000,DAY=24*HOUR,at=(ms:number)=>new Date(now+ms).toISOString();
const person=(actions=['View','Manage relief catalogue'],extra:Partial<Person>={}):Person=>({id:'staff-person',name:'Synthetic relief staff',role:'Test',superAdmin:false,scope:['Tawad'],tabs:{sakuna:{subs:['relief-and-logistics'],items:{'Relief & logistics':actions}}},...extra});
const source={source:'Sample setup (synthetic)',checked_at:at(-HOUR),expires_at:at(365*DAY)};
const draft=(over:Partial<ReferenceDraft>={}):ReferenceDraft=>({...blankReferenceDraft(),office_id:office,barangay_id:barangay,name:'Sample warehouse (synthetic)',...source,...over});
const context=(over:Partial<ReliefContext>={}):ReliefContext=>({office_ids:[office],warehouse_ids:[],policy:'unavailable',submission:'unavailable',stock:'unavailable',centre_dependency:'unavailable',server_time:'2026-11-09T02:00:00Z',...over});
const row={version:1,created_at:'2026-11-09T02:00:00Z',updated_at:'2026-11-09T02:00:00Z'};

async function setup(opts:{who?:Person;mode?:'api'|'local';ctx?:ReliefContext;viewingAs?:string|null}={}){
 const who=opts.who??person(),current=signal(who),signedIn=signal<{id:string}|null>({id:who.id}),viewingAs=signal<string|null>(opts.viewingAs??null);
 const api={context:vi.fn().mockResolvedValue(opts.ctx??context()),barangays:vi.fn().mockResolvedValue([{id:barangay,name:'Tawad'},{id:'00000000-0000-4000-8000-0000000000b2',name:'Bacolod'}]),offices:vi.fn().mockResolvedValue([{id:office,name:'Sample office'},{id:other,name:'Other office'}]),
  createWarehouse:vi.fn(),createItem:vi.fn(),createCycle:vi.fn(),warehouse:vi.fn(),item:vi.fn(),cycle:vi.fn()};
 TestBed.configureTestingModule({imports:[ReliefReferencesPanel],providers:[{provide:AccessService,useValue:{current,signedIn,viewingAs}},{provide:ReliefApi,useValue:api},{provide:API_CONFIG,useValue:opts.mode==='local'?{mode:'local',baseUrl:null}:{mode:'api',baseUrl:'https://api.test/api/v1'}}]});
 const fixture=TestBed.createComponent(ReliefReferencesPanel);fixture.detectChanges();await fixture.whenStable();
 const panel=fixture.componentInstance;await vi.waitFor(()=>expect(panel.busy()).toBe(false));fixture.detectChanges();
 const emitted:string[]=[];panel.changed.subscribe(e=>emitted.push(e.kind+':'+e.id));
 const text=()=>(fixture.nativeElement as HTMLElement).textContent??'';
 return{fixture,panel,api,current,signedIn,viewingAs,emitted,text};
}
const fill=(panel:ReliefReferencesPanel,d:ReferenceDraft)=>{for(const [k,v] of Object.entries(d))panel.set(k as keyof ReferenceDraft,v as never);};

describe('relief reference body checks',()=>{
 it('builds each kind with only its own fields',()=>{
  expect(referenceData('warehouse',draft(),now)).toEqual({data:{office_id:office,barangay_id:barangay,name:'Sample warehouse (synthetic)',active:true,provenance:source}});
  expect(referenceData('item',draft({name:'Sample item (synthetic)',unit_code:'kg',precision:'3',low_buffer:'1.500'}),now)).toEqual({data:{office_id:office,name:'Sample item (synthetic)',unit_code:'kg',precision:3,low_buffer:'1.500',active:true,provenance:source}});
  expect(referenceData('cycle',draft({name:'Sample cycle (synthetic)',code:'SAMPLE-1',opens_at:'2026-11-10T00:00:00.000Z',closes_at:'2026-12-10T00:00:00.000Z'}),now)).toEqual({data:{office_id:office,code:'SAMPLE-1',name:'Sample cycle (synthetic)',opens_at:'2026-11-10T00:00:00.000Z',closes_at:'2026-12-10T00:00:00.000Z',event_id:null,active:true,provenance:source}});
 });
 it('names the problem instead of sending a body the server would refuse',()=>{
  const problem=(kind:'warehouse'|'item'|'cycle',over:Partial<ReferenceDraft>)=>{const r=referenceData(kind,draft(over),now);return 'problem' in r?r.problem:'';};
  expect(problem('warehouse',{office_id:''})).toContain('office');
  expect(problem('warehouse',{barangay_id:''})).toContain('barangay');
  expect(problem('warehouse',{checked_at:at(DAY)})).toContain('future');
  expect(problem('warehouse',{expires_at:at(-DAY)})).toContain('re-check');
  expect(problem('item',{unit_code:'kg',precision:'2',low_buffer:'1.125'})).toContain('2 decimal places');
  expect(problem('item',{unit_code:'kg',low_buffer:'-1'})).toContain('low-stock');
  expect(problem('cycle',{code:'C',opens_at:'2026-12-10T00:00:00.000Z',closes_at:'2026-11-10T00:00:00.000Z'})).toContain('close after');
  expect(problem('cycle',{code:'C',opens_at:'2026-11-10T00:00:00.000Z',closes_at:'2026-12-10T00:00:00.000Z',event_id:'event'})).toContain('damage event');
 });
 it('matches a read-back record only when the ID and every sent field agree',()=>{
  const r=referenceData('warehouse',draft(),now) as {data:ReliefWarehouse};const body={client_uuid:'00000000-0000-4000-8000-0000000000c1',data:r.data};
  const record={...r.data,...row,id:body.client_uuid} as ReliefWarehouse;
  expect(referenceMatches(record,body)).toBe(true);
  expect(referenceMatches({...record,name:'Other'},body)).toBe(false);
  expect(referenceMatches({...record,id:'00000000-0000-4000-8000-0000000000c2'},body)).toBe(false);
  expect(referenceMatches({...record,provenance:{...record.provenance,source:'Other'}},body)).toBe(false);
 });
});

describe('ReliefReferencesPanel',()=>{
 afterEach(()=>{TestBed.resetTestingModule();vi.restoreAllMocks();});

 it('says Sample data in the sample build and calls nothing',async()=>{
  const x=await setup({mode:'local'});
  expect(x.text()).toContain('Sample data.');expect(x.api.context).not.toHaveBeenCalled();
  x.panel.set('name','x');await x.panel.create();expect(x.api.createWarehouse).not.toHaveBeenCalled();
 });

 it('needs Manage relief catalogue on the actual account',async()=>{
  const viewer=await setup({who:person(['View'])});
  expect(viewer.text()).toContain('Manage relief catalogue');expect(viewer.api.context).not.toHaveBeenCalled();
  TestBed.resetTestingModule();
  const viewingAs=await setup({viewingAs:'someone-else'});
  expect(viewingAs.panel.canManage()).toBe(false);await viewingAs.panel.create();expect(viewingAs.api.createWarehouse).not.toHaveBeenCalled();
 });

 it('offers only the offices in the relief access, and every directory office to the Super Admin',async()=>{
  const staff=await setup();
  expect(staff.panel.offices()).toEqual([{id:office,name:'Sample office'}]);
  expect(staff.panel.barangays().map(b=>b.name)).toEqual(['Tawad']);
  TestBed.resetTestingModule();
  const sa=await setup({who:person([], {superAdmin:true,scope:'lgu',tabs:{}}),ctx:context({office_ids:null,warehouse_ids:null})});
  expect(sa.panel.offices().map(o=>o.name)).toEqual(['Sample office','Other office']);
  expect(sa.panel.barangays()).toHaveLength(2);expect(sa.panel.needsAssignment()).toBe(false);
 });

 it('still offers the assigned offices, by ID, when the office directory cannot be read',async()=>{
  const current=signal(person());
  TestBed.configureTestingModule({imports:[ReliefReferencesPanel],providers:[{provide:AccessService,useValue:{current,signedIn:signal({id:'staff-person'}),viewingAs:signal(null)}},{provide:API_CONFIG,useValue:{mode:'api',baseUrl:'https://api.test/api/v1'}},
   {provide:ReliefApi,useValue:{context:vi.fn().mockResolvedValue(context()),barangays:vi.fn().mockResolvedValue([]),offices:vi.fn().mockRejectedValue(new ApiError(403,'MISSING_ACTION','No directory'))}}]});
  const fixture=TestBed.createComponent(ReliefReferencesPanel);fixture.detectChanges();await vi.waitFor(()=>expect(fixture.componentInstance.context()).not.toBeNull());
  expect(fixture.componentInstance.error()).toBe('');
  expect(fixture.componentInstance.offices()).toEqual([{id:office,name:null}]);expect(fixture.componentInstance.officeName({id:office,name:null})).toBe('Office 00000000');
 });

 it('creates a warehouse once, reports it and asks for a warehouse assignment',async()=>{
  const x=await setup();fill(x.panel,draft());
  x.api.createWarehouse.mockImplementation(async (b:{client_uuid:string;data:object})=>({...b.data,...row,id:b.client_uuid}));
  await x.panel.create();
  const body=x.api.createWarehouse.mock.calls[0][0];
  expect(body.data).toEqual({office_id:office,barangay_id:barangay,name:'Sample warehouse (synthetic)',active:true,provenance:source});
  expect(x.panel.saved()?.record.id).toBe(body.client_uuid);expect(x.emitted).toEqual(['warehouse:'+body.client_uuid]);
  expect(x.panel.notice()).toContain('Ask a Super Admin to add it to your relief access');
  expect(x.panel.draft().name).toBe('');
  x.fixture.detectChanges();expect(x.text()).toContain('Warehouse saved');expect(x.text()).toContain(body.client_uuid);
 });

 it('sends nothing and names the problem when the entries are incomplete',async()=>{
  const x=await setup();x.panel.choose('item');fill(x.panel,draft({name:'Sample item (synthetic)'}));
  await x.panel.create();
  expect(x.api.createItem).not.toHaveBeenCalled();expect(x.panel.error()).toContain('unit');expect(x.panel.error()).toContain('Nothing was sent');
 });

 it('keeps the entries and uses a new UUID after a definite refusal',async()=>{
  const x=await setup();x.panel.choose('cycle');fill(x.panel,draft({name:'Sample cycle (synthetic)',code:'SAMPLE-1',opens_at:'2026-11-10T00:00:00.000Z',closes_at:'2026-12-10T00:00:00.000Z'}));
  x.api.createCycle.mockRejectedValueOnce(new ApiError(409,'DUPLICATE','Exists',{fields:['office_id','code']}));
  await x.panel.create();
  expect(x.panel.error()).toBe('This office already has a relief cycle with that code. Use a different code. Nothing was saved. Your entries are kept.');expect(x.panel.pending()).toBeNull();expect(x.panel.draft().code).toBe('SAMPLE-1');
  x.api.createCycle.mockImplementation(async (b:{client_uuid:string;data:object})=>({...b.data,...row,id:b.client_uuid}));
  x.panel.set('code','SAMPLE-2');await x.panel.create();
  expect(x.api.createCycle.mock.calls[1][0].client_uuid).not.toBe(x.api.createCycle.mock.calls[0][0].client_uuid);
  expect(x.panel.saved()?.kind).toBe('cycle');
 });

 it('retains an unanswered create, confirms it by reading the same ID, and never sends a second UUID',async()=>{
  const x=await setup();x.panel.choose('item');fill(x.panel,draft({name:'Sample item (synthetic)',unit_code:'kg',precision:'3',low_buffer:'0'}));
  x.api.createItem.mockRejectedValueOnce(new ApiError(0,'NETWORK','Offline'));
  await x.panel.create();
  const sent=x.api.createItem.mock.calls[0][0];
  expect(x.panel.pending()?.body).toEqual(sent);expect(x.panel.error()).toContain('may or may not have been saved');
  x.panel.set('name','Changed while pending');expect(x.panel.draft().name).toBe('Sample item (synthetic)');
  await x.panel.create();expect(x.api.createItem).toHaveBeenCalledTimes(1);
  x.api.item.mockRejectedValueOnce(new ApiError(404,'NOT_FOUND','Missing'));
  await x.panel.confirm();expect(x.panel.notice()).toContain('Not saved yet');expect(x.panel.pending()).not.toBeNull();
  x.api.createItem.mockRejectedValueOnce(new ApiError(409,'DUPLICATE','Exists',{fields:['id']}));
  x.api.item.mockResolvedValueOnce({...sent.data,...row,id:sent.client_uuid} as ReliefItem);
  await x.panel.resend();
  expect(x.api.createItem.mock.calls[1][0]).toEqual(sent);expect(x.panel.pending()).toBeNull();expect(x.panel.saved()?.record.id).toBe(sent.client_uuid);expect(x.emitted).toEqual(['item:'+sent.client_uuid]);
 });

 it('refuses to adopt a read-back record whose details differ',async()=>{
  const x=await setup();fill(x.panel,draft());
  x.api.createWarehouse.mockRejectedValueOnce(new ApiError(409,'RELIEF_REFERENCE_EXISTS','Exists'));
  x.api.warehouse.mockImplementationOnce(async (id:string)=>({...(referenceData('warehouse',draft({name:'Different'}),now) as {data:object}).data,...row,id}) as ReliefWarehouse);
  await x.panel.create();
  expect(x.panel.saved()).toBeNull();expect(x.panel.pending()).not.toBeNull();expect(x.panel.error()).toContain('details differ');expect(x.emitted).toEqual([]);
 });

 it('opens a saved cycle by ID',async()=>{
  const x=await setup();const id='00000000-0000-4000-8000-0000000000d1';
  x.api.cycle.mockResolvedValue({id,office_id:office,code:'SAMPLE-1',name:'Sample cycle (synthetic)',opens_at:'2026-11-10T00:00:00.000Z',closes_at:'2026-12-10T00:00:00.000Z',event_id:null,active:true,provenance:source,...row} as ReliefCycle);
  x.panel.lookupId.set('not-an-id');await x.panel.lookup();expect(x.api.cycle).not.toHaveBeenCalled();
  x.panel.lookupId.set(id);await x.panel.lookup();
  expect(x.api.cycle).toHaveBeenCalledWith(id,expect.anything());expect(x.panel.found()?.record.name).toBe('Sample cycle (synthetic)');
  x.fixture.detectChanges();expect(x.text()).toContain('Code SAMPLE-1');
 });

 it('drops a late answer after the account changes',async()=>{
  const x=await setup();fill(x.panel,draft());
  let resolve!:(w:ReliefWarehouse)=>void;x.api.createWarehouse.mockReturnValue(new Promise<ReliefWarehouse>(r=>resolve=r));
  const pending=x.panel.create();
  x.current.set(person(['View']));x.fixture.detectChanges();
  const body=x.api.createWarehouse.mock.calls[0][0];resolve({...body.data,...row,id:body.client_uuid});await pending;
  expect(x.panel.saved()).toBeNull();expect(x.emitted).toEqual([]);
 });
});
