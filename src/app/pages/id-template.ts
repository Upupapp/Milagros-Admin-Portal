import { Component, computed, inject } from '@angular/core';
import { AccessService, can } from '../core/access';
import { IdTemplateStore } from '../core/id-template-store';
import { tabByKey } from '../core/nav';
import { pageFor } from '../core/pages';
import { PageFrame } from './page-frame';
import { SampleNotice } from './sample-notice';

/** The Resident ID as it appears in the app, changing as details are switched on or off. */
@Component({
  selector: 'app-id-template',
  imports: [PageFrame, SampleNotice],
  template: `
    <app-page-frame [tab]="tab" active="id-card-templates" title="ID card templates" [desc]="config.desc" [stats]="stats()" />
    <app-sample-notice detail="The card design is kept in this browser and is not sent to the server or the app." />
    <div class="wrap" style="gap: var(--s-3); align-items: flex-start">
      <section class="card stack rise d2" style="flex: 1 1 380px; gap: var(--s-3)" aria-labelledby="c-h">
        <h2 id="c-h">Resident ID, front</h2>
        <div class="idcard lift" role="img" [attr.aria-label]="'Sample resident ID showing ' + shownLabels()">
          <svg class="rings" viewBox="0 0 300 190" aria-hidden="true"><circle class="halo" cx="290" cy="6" r="110" /><circle class="halo" cx="290" cy="6" r="66" /><path class="arc" d="M206 196 C 224 128, 256 96, 304 84" /></svg>
          <div class="wrap" style="align-items: center; gap: var(--s-2); flex-wrap: nowrap">
            <img src="img/seal.png" alt="" width="38" height="38" />
            <div class="stack"><span class="dim">Municipality of Milagros, Masbate</span><span style="font-size: var(--fs-md); font-weight: 500">Resident Digital ID</span></div>
          </div>
          <div class="wrap" style="align-items: center; gap: var(--s-3); flex-wrap: nowrap">
            <span class="photo">PQ</span>
            <div class="stack" style="gap: var(--s-0)">
              <span style="font-size: var(--fs-lg); font-weight: 600">Perlita Quiambao</span>
              <span class="dim">MM-RES-2024-9002</span>
              @if (on('barangay')) { <span class="dim">Brgy. Matanglad</span> }
              @if (on('birthday')) { <span class="dim">Born 4 Feb 2001</span> }
              @if (on('blood')) { <span class="dim">Blood type: sample</span> }
            </div>
            @if (on('qr')) {
              <svg class="qr" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM20 14v7M14 20h3" /></svg>
            }
          </div>
          <div class="wrap dim" style="justify-content: space-between"><span>{{ on('until') ? 'Valid until Dec 2027' : '' }}</span><span style="color: var(--gold); letter-spacing: 1px">SAMPLE</span></div>
        </div>
        <span class="muted">A synthetic demo resident. The real card carries a DEMO mark and no security features.</span>
      </section>

      <section class="card stack rise d3" style="flex: 1 1 320px; gap: var(--s-1)" aria-labelledby="f-h">
        <h2 id="f-h" style="padding-bottom: var(--s-2)">Details on the card</h2>
        @for (f of fields(); track f.key) {
          <label class="row"><input type="checkbox" [checked]="f.on" [disabled]="f.locked || !canEdit()" (change)="toggle(f.key)" /><span style="flex: 1">{{ f.label }}</span><span class="muted">{{ f.note }}</span></label>
        }
        <p class="muted" style="padding-top: var(--s-2)">Saved as you tick. Every Resident ID in the portal shows these details straight away.</p>
        @if (!canEdit()) { <p class="muted" style="padding-top: var(--s-2)">You can view this, but your access does not include: Issue.</p> }
      </section>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .idcard { position: relative; overflow: hidden; max-width: 440px; padding: var(--s-4); border-radius: var(--r-xl); background: var(--banner); color: var(--white); box-shadow: var(--shadow-feature); display: flex; flex-direction: column; gap: var(--s-3); }
    .idcard > svg { position: absolute; inset: 0; width: 100%; height: 100%; } .idcard > div { position: relative; }
    .idcard img { border-radius: 50%; background: var(--white); padding: var(--s-0); }
    .dim { font-size: var(--fs-xs); color: var(--brand-200); }
    .photo { width: 64px; height: 76px; flex: none; border-radius: var(--r-md); background: var(--on-brand-soft); color: var(--white); font-size: var(--fs-xl); font-weight: 500; display: flex; align-items: center; justify-content: center; }
    .qr { width: 56px; height: 56px; margin-left: auto; flex: none; padding: var(--s-1); border-radius: var(--r-md); background: var(--white); fill: none; stroke: var(--brand-700); stroke-width: 1.6; }
    .row { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl); padding: 0 var(--s-2); border-radius: var(--r-md); font-size: var(--fs-sm); cursor: pointer; } .row:hover { background: var(--paper); }
    input { width: 18px; height: 18px; accent-color: var(--brand); }
  `,
})
export class IdTemplate {
  private readonly access = inject(AccessService);
  protected readonly tab = tabByKey('digital-id')!;
  protected readonly config = pageFor('digital-id', 'id-card-templates')!;
  private readonly template = inject(IdTemplateStore);
  protected readonly fields = this.template.fields;

  protected readonly canEdit = computed(() => can(this.access.current(), 'digital-id', 'Milagros Resident ID', 'Issue'));
  protected readonly shownLabels = computed(() => this.fields().filter((f) => f.on).map((f) => f.label.toLowerCase()).join(', '));
  protected readonly stats = computed(() => this.config.stats.map((s) => (s[0] === 'Fields shown' ? [s[0], String(this.fields().filter((f) => f.on).length), s[2], s[3]] : s)));

  protected on(key: string) {
    return this.template.on(key);
  }
  protected toggle(key: string) {
    if (!this.canEdit()) return;
    this.template.toggle(key);
  }
}
