import { Component, DestroyRef, ViewChild, effect, inject, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefQrApi } from '../../core/relief-qr';
import { ReliefQrModel } from '../../core/relief-qr-model';
import { ReliefQrCapture } from '../relief-qr-capture';
import { ReliefQrResult } from '../relief-qr-result';
import { ReliefPhysicalPage } from './relief-physical';

@Component({
  selector: 'app-live-relief-qr-lookup',
  imports: [FormsModule, RouterLink, ReliefQrCapture, ReliefQrResult, ReliefPhysicalPage],
  template: `
 <header class="heading"><div><h1>QR-assisted distribution lookup</h1><p>Check a resident's own request reference, then review the current physical records.</p></div></header>
 <nav aria-label="Relief navigation"><a routerLink="/sakuna/relief-and-logistics/needs">Submitted relief needs</a> · <a routerLink="/sakuna/relief-and-logistics/program-rules">Program rules</a> · <a routerLink="/sakuna/relief-and-logistics/inventory">Stock inventory</a></nav>
 @if(!allowed()||!enabled){<p role="status">Use your own authorized relief staff account on the live system. No reference lookup is available here.</p>}
 @else{
  <app-relief-qr-capture [disabled]="model.busy()" (decoded)="model.update('reference',$event)"/>
  <form class="card stack" (ngSubmit)="lookup()">
   <h2>Check current request</h2><p>Open this lookup from a physical request record to prefill its program and cycle. Otherwise copy the values from the program and coverage records.</p>
   <label class="field">Program<input type="text" maxlength="200" autocomplete="off" [ngModel]="model.program()" name="program" (ngModelChange)="model.update('program',$event)" [disabled]="model.busy()" required /></label>
   <label class="field">Cycle ID<input type="text" maxlength="36" autocomplete="off" [ngModel]="model.cycle()" name="cycle" (ngModelChange)="model.update('cycle',$event)" [disabled]="model.busy()" required /></label>
   <label class="field">Readable relief reference<input type="text" maxlength="2048" autocomplete="off" spellcheck="false" autocapitalize="off" [ngModel]="model.reference()" name="reference" (ngModelChange)="model.update('reference',$event)" [disabled]="model.busy()" required aria-describedby="reference-help" /></label>
   <p id="reference-help">Enter the complete MLG-RD1. code shown in the resident's relief request. Resident ID QR codes cannot be used here.</p>
   <div class="actions"><button class="btn primary" type="submit" [disabled]="model.busy()">Check current request</button><button class="btn" type="button" (click)="clear()">Clear reference and private result</button></div>
  </form>
  @if(model.busy()){<p role="status">Checking current access, request and recipient…</p>}
  @if(model.error()){<p role="alert">{{model.error()}}</p>}
  @if(model.result();as result){<app-relief-qr-result [result]="result" (open)="model.open()"/>
   @if(model.physicalOpen()&&model.binding();as binding){<section class="stack"><h2>Current authorized physical workflow</h2><p>Recipient verification and physical confirmation are separate staff steps. Current rules, coverage, stock and permissions are checked again before anything is recorded.</p><app-live-relief-physical [lookupIntakeId]="result.intake.id" [distributionReference]="binding" [lookupRecipient]="result.recipient"/></section>}
  }
 }
 `,
  styleUrl: '../relief-rule-editor.css',
  styles: `h1,h2,h3,label,dt,dd{overflow-wrap:anywhere}.btn{white-space:normal;max-width:100%;overflow-wrap:anywhere;min-width:0}:host{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--s-3);min-width:0}.card,.field,.heading>div{min-width:0}.actions{display:flex;flex-wrap:wrap;gap:var(--s-2)}input{min-width:0;max-width:100%}p,nav{overflow-wrap:anywhere}`,
})
export class ReliefQrLookupPage {
  @ViewChild(ReliefQrCapture) private capture?: ReliefQrCapture;
  private readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly enabled = this.config.mode === 'api' && !!this.config.baseUrl;
  readonly model = new ReliefQrModel(inject(ReliefQrApi));
  allowed() {
    const a = this.access;
    return (
      !!a.signedIn() &&
      a.signedIn()?.id === a.current().id &&
      !a.viewingAs() &&
      canOpenSub(a.current(), 'sakuna', 'relief-and-logistics') &&
      can(a.current(), 'sakuna', 'Relief & logistics', 'View')
    );
  }
  constructor() {
    effect(() => {
      JSON.stringify([this.access.current(), this.access.signedIn(), this.access.viewingAs(), this.access.scopeFilter()]);
      const query = this.query();
      untracked(() => {
        this.model.clear();
        if (this.allowed()) {
          this.model.update('program', (query?.get('program') ?? '').slice(0, 200));
          this.model.update('cycle', (query?.get('cycle') ?? '').slice(0, 36));
        }
      });
    });
    inject(DestroyRef).onDestroy(() => this.model.clear());
  }
  lookup() {
    if (this.allowed() && this.enabled) void this.model.lookup();
    else this.model.clear();
  }
  clear() {
    this.capture?.stop();
    this.model.clear();
  }
}
