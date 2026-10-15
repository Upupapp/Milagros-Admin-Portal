import {TestBed} from '@angular/core/testing';
import {API_CONFIG} from './api-config';
import {ApiError} from './api-client';
import {AlertsApi,emptyAlertContent} from './alerts-api';
function setup(){TestBed.configureTestingModule({providers:[{provide:API_CONFIG,useValue:{mode:'api',baseUrl:'http://api.test/api/v1'}}]});return TestBed.inject(AlertsApi);}
describe('S04 canonical advisory transport',()=>{
 afterEach(()=>vi.unstubAllGlobals());
 it('keeps approval evidence distinct from publication reason and preserves the exact UUID/version',async()=>{
  const api=setup(),requests:{url:string;body:unknown}[]=[];vi.stubGlobal('fetch',async(url:string,init:RequestInit)=>{requests.push({url,body:JSON.parse(init.body as string)});return new Response('{}');});
  const key={client_uuid:'stable',expected_version:7},checks={audience:true,action:true,equivalence:true} as const;
  await api.approve('advisory',{...key,checks,source:'Synthetic review'});await api.decision('advisory','publish',{...key,reason:'Explicit publication'});
  expect(requests[0]).toEqual({url:'http://api.test/api/v1/staff/alert-advisories/advisory/approve',body:{...key,checks,source:'Synthetic review'}});
  expect(requests[1].body).toEqual({...key,reason:'Explicit publication'});
 });
 it('does not convert unavailable provider503 into a queue or delivery success',async()=>{
  const api=setup();let calls=0;vi.stubGlobal('fetch',async()=>{calls++;return new Response('{"error":{"code":"ADVISORY_PROVIDER_UNAVAILABLE","message":"Unavailable"}}',{status:503});});
  await expect(api.send('a',{client_uuid:'key',expected_version:2,channels:['sms']})).rejects.toMatchObject({status:503,code:'ADVISORY_PROVIDER_UNAVAILABLE'} satisfies Partial<ApiError>);expect(calls).toBe(1);
 });
 it('uses server filters/cursor and an explicit municipality-public content contract',async()=>{
  const api=setup();let url='',body:unknown;vi.stubGlobal('fetch',async(u:string,init:RequestInit)=>{url=u;if(init.body)body=JSON.parse(init.body as string);return new Response('{}');});
  await api.list({state:'Approved',office_id:'office',cursor:'page2'});expect(new URL(url).searchParams.get('cursor')).toBe('page2');expect(new URL(url).searchParams.get('state')).toBe('Approved');
  await api.create({client_uuid:'key',content:{...emptyAlertContent(),audience:'municipality_public'}});expect(body).toMatchObject({content:{audience:'municipality_public',community_ids:[],source_url:null}});
 });
});
