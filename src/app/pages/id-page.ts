import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../core/access';
import { IdTemplateStore } from '../core/id-template-store';
import { ResidentStore } from '../core/resident-store';
import { Icon, initials } from '../core/ui';
import { toneOf } from '../core/status';
import { NotHere } from './not-here';
import { SampleNotice } from './sample-notice';

type View = 'card' | 'wallet' | 'scans' | 'history';
const SUSPEND_REASONS = [
  'Reported as shown by someone other than the holder.',
  'The resident asked for it after losing their phone.',
  'The account is under review as a possible duplicate.',
  'The resident has moved out of Milagros.',
];

/** One Milagros Resident ID: the card as the app shows it, the wallet, its QR checks, and suspend or reinstate. */
@Component({
  selector: 'app-id-page',
  host: { class: 'detail' },
  imports: [RouterLink, Icon, NotHere, SampleNotice],
  template: `
    <app-sample-notice />
    @if (rec(); as r) {
      <section class="banner rise">
        <span class="chip"><app-icon name="id" [size]="24" /></span>
        <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
          <h1>{{ r.card.number }}</h1>
          <p>{{ r.name }} · Brgy. {{ r.barangay }} · issued {{ r.card.issued }} · valid until {{ r.card.until }}</p>
        </div>
        <span class="pill" [class]="'pill tone-' + tone(r.card.status)">{{ r.card.status }}</span>
        @if (opens('resident-ids')) { <a class="btn" routerLink="/digital-id/resident-ids">Back to Resident IDs</a> }
      </section>

      <div class="tabs" role="tablist">
        @for (v of views(); track v.key) { <button type="button" role="tab" [attr.aria-selected]="view() === v.key" [class.on]="view() === v.key" (click)="view.set(v.key)">{{ v.label }}</button> }
      </div>

      <div class="wrap" style="gap: var(--s-3); align-items: flex-start">
        <section class="card stack" style="flex: 999 1 420px; min-width: 0; gap: var(--s-3)">
          @switch (view()) {
            @case ('card') {
              <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
                <h2>The card in the app</h2>
                <button type="button" class="btn small" (click)="back.set(!back())">Show the {{ back() ? 'front' : 'back' }}</button>
              </div>
              <div class="idcard" [class.dim]="r.card.status !== 'Active'" [attr.aria-label]="back() ? 'Back of the card' : 'Front of the card'">
                <div class="head"><span>Municipality of Milagros, Masbate</span><b>Resident ID</b></div>
                @if (!back()) {
                  <div class="wrap" style="gap: var(--s-3); align-items: center; flex-wrap: nowrap">
                    <span class="avatar tone-brand" style="width: var(--ctl-xl); height: var(--ctl-xl); font-size: var(--fs-lg)">{{ initialsOf(r.name) }}</span>
                    <dl class="mini"><div><dt>Name</dt><dd>{{ r.name }}</dd></div><div><dt>Resident number</dt><dd>{{ r.card.number }}</dd></div>@if (template.on('barangay')) { <div><dt>Barangay</dt><dd>{{ r.barangay }}</dd></div> }@if (template.on('until')) { <div><dt>Valid until</dt><dd>{{ r.card.until }}</dd></div> }@if (template.on('birthday')) { <div><dt>Birthday</dt><dd>{{ r.birthdate }}</dd></div> }@if (template.on('blood')) { <div><dt>Blood type</dt><dd>Chosen by the resident</dd></div> }</dl>
                  </div>
                } @else {
                  <div class="wrap" style="gap: var(--s-3); align-items: center; flex-wrap: nowrap">
                    @if (template.on('qr')) { <span class="qr" aria-hidden="true"><app-icon name="qr" [size]="40" /></span> }
                    <dl class="mini"><div><dt>Address</dt><dd>{{ r.address }}</dd></div><div><dt>Emergency contact</dt><dd>{{ r.emergency.name }} · {{ r.emergency.relationship }}</dd></div><div><dt>Issued</dt><dd>{{ r.card.issued }}</dd></div></dl>
                  </div>
                }
                <span class="foot">Sample ID. Not valid for official transactions.</span>
              </div>
              @if (r.card.status === 'Suspended') { <p class="note bad"><b>Suspended:</b> {{ r.card.reason }} A QR check on it reads "Suspended".</p> }
              @if (r.card.status === 'Expired') { <p class="note warn">This ID has expired. Reissue it to give it a new validity.</p> }
              <p class="muted">Which details the card shows is set under @if (opens('id-card-templates')) { <a routerLink="/digital-id/id-card-templates">ID card templates</a> } @else { ID card templates }.</p>
            }
            @case ('wallet') {
              <h2>Government IDs the resident added</h2>
              @for (w of wallet(); track w.key) {
                <a class="line" [routerLink]="['/digital-id/wallet', w.key]"><span><b>{{ w.label }}</b><small>{{ w.agency }} · {{ w.masked }} · added {{ w.added }}{{ w.expires ? ' · valid until ' + w.expires : '' }}</small></span>
                  <span class="wrap" style="gap: var(--s-1)">@if (w.state) { <span class="pill tone-gold">{{ w.state }}</span> }<span class="pill tone-slate">Not verified</span></span></a>
              }
              @if (!wallet().length) { <p class="muted">{{ r.wallet.length ? 'None of the ID types in your access.' : 'None added.' }}</p> }
              <p class="muted" style="line-height: 1.5">Typed in by the resident and kept on their phone. Numbers are masked here. The portal cannot check them with the issuing agency, so offices may still ask for the card.</p>
            }
            @case ('scans') {
              <h2>QR checks of this ID</h2>
              @for (s of scans(); track s.n) {
                @if (opens('qr-scan-log')) { <a class="line" [routerLink]="['/digital-id/scan', s.n]"><span><b>{{ s.where }}</b><small>{{ s.when }} today</small></span><span class="pill" [class]="'pill tone-' + tone(s.result)">{{ s.result }}</span></a> }
                @else { <div class="line"><span><b>{{ s.where }}</b><small>{{ s.when }} today</small></span><span class="pill" [class]="'pill tone-' + tone(s.result)">{{ s.result }}</span></div> }
              }
              @if (!scans().length) { <p class="muted">No checks on record.</p> }
            }
            @case ('history') {
              <h2>History</h2>
              @for (h of r.history.slice().reverse(); track $index) { <div class="line"><span>{{ h.what }}</span><span class="muted">{{ h.by }} · {{ h.at }}</span></div> }
            }
          }
        </section>

        <section class="card stack" style="flex: 1 1 300px; gap: var(--s-2)" aria-labelledby="ia-h" aria-live="polite">
          <h2 id="ia-h">Actions</h2>
          @if (asking()) {
            <label class="field">Reason for suspending<span class="req-mark" aria-hidden="true">*</span>
              <select (change)="reason.set($any($event.target).value)"><option value="">Choose a reason, or write one below</option>@for (x of reasons; track x) { <option>{{ x }}</option> }</select>
              <textarea rows="2" aria-required="true" [value]="reason()" (input)="reason.set($any($event.target).value)"></textarea>
            </label>
            <span class="muted">The resident keeps their account. The ID shows as suspended and a QR check fails.</span>
            <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn danger" [disabled]="reason().trim().length < 10" (click)="suspend()">Suspend the ID</button><button type="button" class="btn" (click)="asking.set(false)">Cancel</button></div>
          } @else {
            @if (canSeeResident()) { <a class="btn" [routerLink]="['/residents/resident', r.id]">Open the resident</a> }
            @if (r.card.status === 'Active') { <button type="button" class="btn danger" [disabled]="!canSuspend()" (click)="asking.set(true); reason.set('')">Suspend</button> }
            @if (r.card.status === 'Suspended') { <button type="button" class="btn primary" [disabled]="!canSuspend()" (click)="reinstate()">Reinstate</button> }
            @if (r.card.status !== 'Suspended') { <a class="btn" [class.off]="!canIssue()" [routerLink]="canIssue() ? ['/digital-id/issue'] : null" [queryParams]="{ for: r.id }" [attr.aria-disabled]="!canIssue()">{{ r.card.status === 'Expired' ? 'Renew' : 'Reissue' }}</a> }
            @else { <p class="muted">Reinstate it before issuing it again.</p> }
            @if (missing()) { <p class="muted">You can view this, but your access does not include: {{ missing() }}.</p> }
          }
        </section>
      </div>
    } @else {
      <app-not-here what="ID" why="It may not be issued yet, or it may be outside your barangays." />
    }
  `,
  styles: [
    `
    .idcard { display: flex; flex-direction: column; gap: var(--s-3); max-width: 440px; padding: var(--s-4); border-radius: var(--r-xl); background: var(--banner); color: var(--white); box-shadow: var(--shadow-feature); }
    /* QA9-07: a card that is not active is grayed, not faded, so its text keeps AA contrast. */
    .idcard.dim { filter: grayscale(.85); }
    .idcard .avatar.tone-brand { background: var(--brand-700); }
    .head { display: flex; flex-direction: column; font-size: var(--fs-xs); color: var(--brand-200); } .head b { font-size: var(--fs-lg); font-weight: 600; color: var(--gold); }
    .mini { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-2) var(--s-3); flex: 1; } .mini dt { font-size: var(--fs-xs); color: var(--brand-200); } .mini dd { margin: 0; font-size: var(--fs-sm); overflow-wrap: anywhere; }
    .qr { flex: none; display: flex; align-items: center; justify-content: center; width: var(--ctl-xl); height: var(--ctl-xl); border-radius: var(--r-md); background: var(--white); color: var(--brand-700); }
    .foot { font-size: var(--fs-xs); color: var(--brand-200); }
    .off { opacity: .5; pointer-events: none; }
  `,
  ],
})
export class IdPage {
  private readonly access = inject(AccessService);
  private readonly store = inject(ResidentStore);
  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')), { initialValue: '' });
  protected readonly reasons = SUSPEND_REASONS;
  protected readonly view = signal<View>('card');
  protected readonly back = signal(false);
  protected readonly asking = signal(false);
  protected readonly reason = signal('');

  /** Only an issued ID, in the person's barangays, and only with View on the Resident ID. */
  protected readonly rec = computed(() => {
    if (!can(this.access.current(), 'digital-id', 'Milagros Resident ID', 'View')) return null;
    return this.store.forIds().find((r) => r.id === this.id() && r.card.status !== 'Not issued') ?? null;
  });
  protected readonly template = inject(IdTemplateStore);
  /** Wallet access is granted per ID type. */
  protected readonly wallet = computed(() =>
    (this.rec()?.wallet ?? []).filter((w) => can(this.access.current(), 'digital-id', w.short, 'View')),
  );
  protected readonly canSeeResident = computed(() => !!this.rec() && this.store.forResidents().some((r) => r.id === this.rec()!.id));
  protected opens(slug: string) {
    return canOpenSub(this.access.current(), 'digital-id', slug);
  }
  protected readonly scans = computed(() => this.store.scans().filter((s) => s.name === this.rec()?.name));
  protected readonly views = computed<{ key: View; label: string }[]>(() => [
    { key: 'card', label: 'Card' },
    { key: 'wallet', label: 'Wallet (' + this.wallet().length + ')' },
    { key: 'scans', label: 'QR checks (' + this.scans().length + ')' },
    { key: 'history', label: 'History' },
  ]);
  protected readonly canSuspend = computed(() => can(this.access.current(), 'digital-id', 'Milagros Resident ID', 'Suspend'));
  protected readonly canIssue = computed(() => can(this.access.current(), 'digital-id', 'Milagros Resident ID', 'Issue'));
  protected readonly missing = computed(() =>
    [...(this.canSuspend() ? [] : ['Suspend']), ...(this.canIssue() ? [] : ['Issue'])].join(', '),
  );

  protected suspend() {
    if (!this.canSuspend() || this.reason().trim().length < 10 || this.rec()!.card.status !== 'Active') return;
    this.store.setCard(
      this.rec()!,
      { status: 'Suspended', reason: this.reason().trim() },
      'Resident ID suspended: ' + this.reason().trim(),
      this.access.actor(),
    );
    this.asking.set(false);
  }
  protected reinstate() {
    if (this.canSuspend() && this.rec()!.card.status === 'Suspended')
      this.store.setCard(this.rec()!, { status: 'Active', reason: '' }, 'Resident ID reinstated', this.access.actor());
  }
  protected tone = toneOf;
  protected initialsOf = initials;
}
