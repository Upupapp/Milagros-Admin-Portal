import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {AccessService,Person} from '../../core/access';
import {CommandApi} from '../../core/command-api';
import {CommandOriginal} from './command-original';

// I-14: "Open original" hands the checked bytes to a noopener tab, so the tab gets no copy of this tab's session.
const person=(id='staff'):Person=>({id,name:'Synthetic staff',role:'Test',superAdmin:false,scope:'lgu',tabs:{}});
const bytes=new TextEncoder().encode('SYNTHETIC ORIGINAL BYTES');
const sha=async()=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(b=>b.toString(16).padStart(2,'0')).join('');
async function setup(hash?:string){
 const current=signal(person()),meta={id:'file-a',original_name:'synthetic.png',mime:'image/png',size:bytes.length,sha256:hash??await sha()};
 const api={metadata:vi.fn().mockResolvedValue(meta),raw:vi.fn(async()=>new Blob([bytes],{type:'image/png'}))};
 TestBed.configureTestingModule({imports:[CommandOriginal],providers:[{provide:AccessService,useValue:{current}},{provide:CommandApi,useValue:api}]});
 const f=TestBed.createComponent(CommandOriginal);
 f.componentRef.setInput('incident','record-a');f.componentRef.setInput('fileId','file-a');f.componentRef.setInput('context','Review');
 f.detectChanges();await f.whenStable();
 const inspected:{id:string;sha256:string}[]=[];f.componentInstance.inspected.subscribe(e=>inspected.push(e));
 return {f,page:f.componentInstance,api,current,inspected};
}
describe('CommandOriginal opens originals without sharing the session (I-14)',()=>{
 let clicked:HTMLAnchorElement[];let made:number;
 const blobUrls={create:URL.createObjectURL,revoke:URL.revokeObjectURL};
 beforeEach(()=>{
  clicked=[];made=0;
  vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement){clicked.push(this);});
  Object.assign(URL,{createObjectURL:vi.fn(()=>'blob:http://localhost/synthetic-'+ ++made),revokeObjectURL:vi.fn()});
 });
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();Object.assign(URL,{createObjectURL:blobUrls.create,revokeObjectURL:blobUrls.revoke});});
 it('opens the checked bytes through a noopener link and never window.open',async()=>{
  const {f,page,inspected}=await setup(),open=vi.spyOn(window,'open');
  await page.inspect('open');f.detectChanges();
  expect(open).not.toHaveBeenCalled();
  expect(clicked).toHaveLength(1);
  expect(clicked[0].target).toBe('_blank');expect(clicked[0].rel).toBe('noopener noreferrer');expect(clicked[0].href).toBe('blob:http://localhost/synthetic-1');
  expect(clicked[0].isConnected).toBe(false);
  expect(inspected).toEqual([{id:'file-a',sha256:await sha()}]);
  expect((f.nativeElement as HTMLElement).textContent).toContain('Opened in a new tab without this session');
 });
 it('after the click\'s activation ran out asks for another press, then opens the same checked bytes without reading again',async()=>{
  vi.stubGlobal('navigator',{...navigator,userActivation:{isActive:false}});
  const {f,page,api,inspected}=await setup();
  await page.inspect('open');f.detectChanges();
  expect(clicked).toEqual([]);expect(inspected).toEqual([]);
  expect((f.nativeElement as HTMLElement).textContent).toContain('press Open again');
  await page.inspect('open');
  expect(api.raw).toHaveBeenCalledOnce();
  expect(clicked).toHaveLength(1);expect(clicked[0].rel).toBe('noopener noreferrer');expect(clicked[0].href).toBe('blob:http://localhost/synthetic-1');
  expect(inspected).toHaveLength(1);
 });
 it('drops bytes waiting for a second press when access changes',async()=>{
  vi.stubGlobal('navigator',{...navigator,userActivation:{isActive:false}});
  const {f,page,api,current}=await setup();
  await page.inspect('open');
  current.set(person('other-staff'));f.detectChanges();await f.whenStable();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/synthetic-1');
  await page.inspect('open');
  expect(api.raw).toHaveBeenCalledTimes(2);expect(clicked).toEqual([]);
 });
 it('opens nothing when the bytes do not match their metadata',async()=>{
  const {f,page,inspected}=await setup('0'.repeat(64)),open=vi.spyOn(window,'open');
  await page.inspect('open');f.detectChanges();
  expect(clicked).toEqual([]);expect(open).not.toHaveBeenCalled();expect(inspected).toEqual([]);
  expect(page.error()).not.toBe('');
 });
 it('still downloads as a named file, not in a new tab',async()=>{
  const {page,inspected}=await setup();
  await page.inspect('download');
  expect(clicked).toHaveLength(1);expect(clicked[0].download).toBe('synthetic.png');expect(clicked[0].target).toBe('');
  expect(inspected).toHaveLength(1);
 });
});
