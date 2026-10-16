import {TestBed} from '@angular/core/testing';
import {API_CONFIG} from './api-config';
import {ReliefApi,emptyReliefFields} from './relief-api';
describe('S07 bounded transport',()=>{
 afterEach(()=>vi.unstubAllGlobals());
 function setup(){TestBed.configureTestingModule({providers:[{provide:API_CONFIG,useValue:{mode:'api',baseUrl:'http://api.test/api/v1'}}]});return TestBed.inject(ReliefApi);}
 it('preserves exact decimal text and treats mutations as minimal receipts, not current drafts',async()=>{const api=setup();let body:unknown;vi.stubGlobal('fetch',async(_url:string,init:RequestInit)=>{body=JSON.parse(init.body as string);return new Response('{"entity_id":"draft","version":2,"kind":"request","command_uuid":"key","recorded_at":"now"}');});const r=await api.create({client_uuid:'key',fields:{...emptyReliefFields(),quantity:'1.125000'},private_note:'Private'});expect(body).toMatchObject({fields:{quantity:'1.125000'},private_note:'Private'});expect(r.entity_id).toBe('draft');expect(r).not.toHaveProperty('fields');});
 it('preserves null unavailable balances instead of converting them to zero',async()=>{const api=setup();vi.stubGlobal('fetch',async()=>new Response('{"authority":"unavailable","availability":"unavailable","on_hand":null,"reserved":null,"available":null,"quarantined":null,"low_stock":null}'));expect(await api.balance('lot')).toMatchObject({authority:'unavailable',on_hand:null,reserved:null,available:null,low_stock:null});});
 it('uses canonical by-ID draft/history routes and opaque cursor',async()=>{const api=setup();const urls:string[]=[];vi.stubGlobal('fetch',async(u:string)=>{urls.push(u);return new Response('{}');});await api.get('id');await api.history('id','page2');expect(urls[0]).toBe('http://api.test/api/v1/staff/relief-requests/id');expect(new URL(urls[1]).searchParams.get('cursor')).toBe('page2');});
});
