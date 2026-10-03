import { Component, computed, inject, signal } from '@angular/core';
import { AccessService, can } from '../core/access';
import { tabByKey } from '../core/nav';
import { pageFor } from '../core/pages';
import { PageFrame } from './page-frame';

const FIELDS: { key: string; label: string; note: string; locked?: boolean; on: boolean }[] = [
  { key: 'name', label: 'Full name', note: 'Always shown', locked: true, on: true },
  { key: 'photo', label: 'Photo', note: 'Always shown', locked: true, on: true },
  { key: 'number', label: 'Resident ID number', note: 'Always shown', locked: true, on: true },
  { key: 'barangay', label: 'Barangay', note: '', on: true },
  { key: 'until', label: 'Valid until', note: '', on: true },
  { key: 'qr', label: 'QR code', note: 'On the back', on: true },
  { key: 'birthday', label: 'Birthday', note: '', on: false },
  { key: 'blood', label: 'Blood type', note: 'Resident chooses', on: false },
];

/** The Resident ID as it appears in the app, changing as details are switched on or off. */
@Component({
  selector: 'app-id-template',
  imports: [PageFrame],
  template: `
    <app-page-frame [tab]="tab" active="id-card-templates" title="ID card templates" [desc]="config.desc" [stats]="stats()" />
    <div class="wrap" style="gap: 16px; align-items: flex-start">
      <section class="card stack rise d2" style="flex: 1 1 380px; gap: 14px" aria-labelledby="c-h">
        <h2 id="c-h">Resident ID, front</h2>
        <div class="idcard lift" role="img" [attr.aria-label]="'Sample resident ID showing ' + shownLabels()">
          <svg viewBox="0 0 300 190" aria-hidden="true"><circle cx="270" cy="20" r="95" fill="none" stroke="#1D47D6" opacity=".6" /><circle class="orbit" cx="270" cy="20" r="58" fill="none" stroke="#F2D24F" stroke-width="1.5" stroke-dasharray="4 8" opacity=".7" /></svg>
          <div class="wrap" style="align-items: center; gap: 10px; flex-wrap: nowrap">
            <img src="img/seal.png" alt="" width="38" height="38" />
            <div class="stack"><span class="dim">Municipality of Milagros, Masbate</span><span style="font-size: 14px; font-weight: 500">Resident Digital ID</span></div>
          </div>
          <div class="wrap" style="align-items: center; gap: 14px; flex-wrap: nowrap">
            <span class="photo">PQ</span>
            <div class="stack" style="gap: 3px">
              <span style="font-size: 18px; font-weight: 600">Perlita Quiambao</span>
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

      <section class="card stack rise d3" style="flex: 1 1 320px; gap: 4px" aria-labelledby="f-h">
        <h2 id="f-h" style="padding-bottom: 8px">Details on the card</h2>
        @for (f of fields(); track f.key) {
          <label class="row"><input type="checkbox" [checked]="f.on" [disabled]="f.locked || !canEdit()" (change)="toggle(f.key)" /><span style="flex: 1">{{ f.label }}</span><span class="muted">{{ f.note }}</span></label>
        }
        @if (!canEdit()) { <p class="muted" style="padding-top: 8px">You can view this, but your access does not include: Issue.</p> }
      </section>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 18px; }
    .idcard { position: relative; overflow: hidden; max-width: 440px; padding: 22px; border-radius: 18px; background: var(--navy); color: var(--white); display: flex; flex-direction: column; gap: 18px; }
    .idcard > svg { position: absolute; inset: 0; width: 100%; height: 100%; } .idcard > div { position: relative; }
    .idcard img { border-radius: 50%; background: var(--white); padding: 2px; }
    .dim { font-size: 12px; color: var(--blue-200); }
    .photo { width: 64px; height: 76px; flex: none; border-radius: 12px; background: var(--navy-700); color: var(--gold); font-size: 20px; font-weight: 500; display: flex; align-items: center; justify-content: center; }
    .qr { width: 56px; height: 56px; margin-left: auto; flex: none; padding: 6px; border-radius: 10px; background: var(--white); fill: none; stroke: var(--navy); stroke-width: 1.6; }
    .row { display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 0 8px; border-radius: 10px; font-size: 13px; cursor: pointer; } .row:hover { background: var(--paper); }
    input { width: 18px; height: 18px; accent-color: var(--blue); }
  `,
})
export class IdTemplate {
  private readonly access = inject(AccessService);
  protected readonly tab = tabByKey('digital-id')!;
  protected readonly config = pageFor('digital-id', 'id-card-templates')!;
  protected readonly fields = signal(FIELDS.map((f) => ({ ...f })));

  protected readonly canEdit = computed(() => can(this.access.current(), 'digital-id', 'Milagros Resident ID', 'Issue'));
  protected readonly shownLabels = computed(() => this.fields().filter((f) => f.on).map((f) => f.label.toLowerCase()).join(', '));
  protected readonly stats = computed(() => this.config.stats.map((s) => (s[0] === 'Fields shown' ? [s[0], String(this.fields().filter((f) => f.on).length), s[2], s[3]] : s)));

  protected on(key: string) {
    return this.fields().find((f) => f.key === key)?.on ?? false;
  }
  protected toggle(key: string) {
    if (!this.canEdit()) return;
    this.fields.update((list) => list.map((f) => (f.key === key && !f.locked ? { ...f, on: !f.on } : f)));
  }
}
