import { DOKYU_ACTIVE_ITEMS } from '../core/dokyu-scope';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub, canReadChat } from '../core/access';
import { tabByKey } from '../core/nav';
import { fmtDate } from '../core/dates';
import { PageData } from '../core/page-data';
import { pageFor } from '../core/pages';
import { QUEUE_SLUG, RequestRecord, RequestStore, APPEAL_DAYS, appealDeadline } from '../core/request-store';
import { roleByKey } from '../core/roles';
import { DEFAULT_REJECTION_REASONS, todayIso } from '../core/service-def';
import { DecisionContext, DecisionKind } from '../core/action-remarks';
import { ServiceStore } from '../core/service-store';
import { Icon, toneOf } from '../core/ui';
import { REQUEST_STAGES, nextSteps, stageOf } from '../core/workflow';
import { NotHere } from './not-here';
import { RequestFiles } from './live/request-files';
import { RequestChat } from './request-chat';
import { ActionDialog, DecisionValues } from './action-dialog';

type Panel = 'details' | 'requirements' | 'payment' | 'appeal' | 'history' | 'chat';
type Ask = null | { kind: 'release' | 'pay' | 'fee' | 'reverse' | 'appeal' };
/** FE-13: a decision waiting for its confirmation dialog, and the requirement a Flag was opened from. */
type Decision = null | { kind: DecisionKind; preselect: string };

/** One request, on its own page: what was asked, what was attached, payment, history, and the next step. */
@Component({
  selector: 'app-request-page',
  host: { class: 'detail' },
  imports: [RouterLink, Icon, NotHere, RequestFiles, RequestChat, ActionDialog],
  template: `
    @if (rec(); as r) {
      <section class="banner rise">
        <span class="chip"><app-icon [name]="tab()!.icon" [size]="24" /></span>
        <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
          <h1>{{ r.item }}</h1>
          <p>{{ r.id }} · {{ r.resident }} · Brgy. {{ r.barangay }} · filed {{ r.source === 'Mobile App' ? 'in the mobile app' : 'at the counter' }}</p>
        </div>
        <span class="pill" [class]="'pill tone-' + tone(status())">{{ status() }}</span>
        @if (offService()) { <span class="pill tone-slate">Service switched off</span> }
        <a class="btn" [routerLink]="['/', r.tab, slug()]">Back to the queue</a>
      </section>
      @if (offService()) { <p class="svc-off" role="note" style="padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); background: var(--slate-50); color: var(--slate)">This service is switched off: it is no longer in the app and takes no new requests. This request carries on as usual.</p> }

      <ol class="miles" aria-label="Progress">
        @for (m of stages; track m; let i = $index) { <li [class.done]="i <= stage()" [class.now]="i === stage()"><span>{{ i + 1 }}</span>{{ m }}</li> }
        @if (stage() < 0) { <li class="off"><span>!</span>{{ status() }}</li> }
      </ol>

      <div class="wrap" style="gap: var(--s-3); align-items: flex-start">
        <section class="card stack" style="flex: 999 1 480px; min-width: 0; gap: var(--s-3)">
          <div class="tabs" role="tablist">
            @for (p of panels(); track p.key) { <button type="button" role="tab" [attr.aria-selected]="panel() === p.key" [class.on]="panel() === p.key" (click)="panel.set(p.key)">{{ p.label }}</button> }
          </div>

          @switch (panel()) {
            @case ('details') {
              <dl class="facts">
                <div><dt>Resident</dt><dd>{{ r.resident }}</dd></div>
                <div><dt>Barangay</dt><dd>{{ r.barangay }}</dd></div>
                @for (a of r.answers; track a[0]) { <div><dt>{{ a[0] }}</dt><dd>{{ a[1] || 'Not answered' }}</dd></div> }
              </dl>
              @if (status() === 'Rejected' && !r.appeal && appealUntil()) { <p class="note">{{ appealClosed() ? 'The time to appeal has passed: it ended on ' + appealUntil() + '.' : 'Can be appealed until ' + appealUntil() + ' (' + appealDays + ' days from the rejection).' }}</p> }
              @if (r.adminRemarks) {
                <div class="note warn"><b>Reason given to the resident:</b> {{ r.adminRemarks }}@if (r.guidance) { <br /><b>What they can do:</b> {{ r.guidance }} }</div>
              }
              @if (r.claimedBy) { <div class="note ok">Released to {{ r.claimedBy }}.</div> }
            }
            @case ('requirements') {
              @for (q of r.requirements; track q.label; let i = $index) {
                <div class="req">
                  <label><input type="checkbox" [checked]="q.received" [disabled]="!canTick() || !!q.flag" (change)="toggleReceived(i)" /><span>{{ q.label }}</span></label>
                  @if (q.flag) { <span class="pill tone-gold">Flagged: {{ q.flag }}</span> } @else { <span class="req-end"><span class="muted">{{ q.received ? 'Received' : 'Not received' }}</span>@if (flagStep()) { <button type="button" class="btn small" [attr.aria-label]="'Flag ' + q.label" (click)="openDecision('flag', q.label)">Flag</button> }</span> }
                </div>
                <app-request-files [requirement]="q.label" />
              }
              @if (!r.requirements.length) { <p class="muted">This service asks for no attachments.</p> }
            }
            @case ('payment') {
              <dl class="facts">
                <div><dt>Fee</dt><dd>{{ r.payment.fee }}{{ needsFee() ? ' · not set yet' : '' }}</dd></div>
                <div><dt>Status</dt><dd>{{ r.payment.reference ? 'Paid · ' + r.payment.method + ' · ' + r.payment.reference : 'Not yet paid' }}</dd></div>
              </dl>
              <div class="wrap" style="gap: var(--s-2)">
                @if (!done() && needsFee()) { <button type="button" class="btn primary" [disabled]="!canDo('Process')" (click)="amount.set(''); ask.set({ kind: 'fee' })">Set the fee</button> }
                @if (!done() && !needsFee() && !r.payment.reference) { <button type="button" class="btn primary" [disabled]="!canDo('Process')" (click)="openPay()">Record a payment</button> }
                @if (!done() && r.payment.assessed && !r.payment.reference) { <button type="button" class="btn" [disabled]="!canDo('Process')" (click)="amount.set(''); ask.set({ kind: 'fee' })">Change the fee</button> }
                <!-- Money taken can be given back until the document is released, also after a rejection. -->
                @if (r.payment.reference && status() !== 'Released') { <button type="button" class="btn danger" [disabled]="!canDo('Approve')" (click)="reason.set(''); ask.set({ kind: 'reverse' })">Reverse the payment</button> }
              </div>
              @if (needsFee()) { <p class="muted">The office assesses this fee for each request. Set it before the resident pays.</p> }
              @if (r.payment.reference && status() === 'Rejected') { <p class="note warn">This request was rejected after it was paid. Reverse the payment so the money is returned.</p> }
              <p class="muted">Sample fees. Nothing is charged: the LGU has no payment provider set up yet.</p>
            }
            @case ('appeal') {
              @if (r.appeal; as a) {
                <dl class="facts">
                  <div><dt>Grounds given by the resident</dt><dd>{{ a.grounds }}</dd></div>
                  <div><dt>Recorded</dt><dd>{{ a.at }} · by {{ a.by }}</dd></div>
                  <div><dt>Rejected by</dt><dd>{{ a.rejectedBy || 'Not recorded' }}</dd></div>
                  <div><dt>Outcome</dt><dd>{{ a.state === 'Open' ? 'Waiting for a decision' : a.state + ' by ' + a.decidedBy + ': ' + a.decision }}</dd></div>
                </dl>
                <p class="muted" style="line-height: 1.5">One appeal per request. Someone other than the person who rejected it decides. Granted, the request goes back to verification; denied, the rejection is final and the resident may file a new request.</p>
              }
            }
            @case ('chat') {
              <app-request-chat [requestId]="r.id" [kind]="r.tab" [item]="r.item" />
            }
            @case ('history') {
              <ol class="hist">
                @for (h of r.history; track $index) {
                  <li><span class="pill" [class]="'pill tone-' + tone(h.status)">{{ h.status }}</span><span><b>{{ h.actor }}</b>@if (h.remarks) { · {{ h.remarks }} }</span><span class="muted">{{ h.at }}</span></li>
                }
              </ol>
            }
          }
        </section>

        <section class="card stack" style="flex: 1 1 300px; gap: var(--s-3)" aria-labelledby="n-h" aria-live="polite">
          <h2 id="n-h" tabindex="-1">Next step</h2>
          @if (ask(); as a) {
            @switch (a.kind) {
              @case ('appeal') {
                <label class="field">Why the resident says the rejection was wrong<textarea class="remarks" rows="4" [value]="reason()" (input)="reason.set($any($event.target).value)" placeholder="The enrollment certificate was for the current term; a clearer copy is attached."></textarea></label>
                <span class="muted">Use the resident's own words. The request waits as Under Review until someone else decides.</span>
                <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn primary" [disabled]="reason().trim().length < 10" (click)="fileAppeal()">Record the appeal</button><button type="button" class="btn" (click)="ask.set(null)">Cancel</button></div>
              }
              @case ('pay') {
                <label class="field">How was it paid?
                  <select (change)="method.set($any($event.target).value)">@for (m of methods(); track m) { <option [selected]="m === method()">{{ m }}</option> }</select>
                </label>
                <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn primary" (click)="pay()">Record {{ r.payment.fee }}</button><button type="button" class="btn" (click)="ask.set(null)">Cancel</button></div>
              }
              @case ('fee') {
                <label class="field">Fee for this request, in pesos<input type="number" min="1" step="1" [value]="amount()" (input)="amount.set($any($event.target).value)" /></label>
                <span class="muted">The resident sees the amount in the app and pays it before release.</span>
                <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn primary" [disabled]="!feeOk()" (click)="setFee()">Set the fee</button><button type="button" class="btn" (click)="ask.set(null)">Cancel</button></div>
              }
              @case ('reverse') {
                <label class="field">Why is the payment being reversed?<textarea class="remarks" rows="4" [value]="reason()" (input)="reason.set($any($event.target).value)" placeholder="Recorded on the wrong request."></textarea></label>
                <span class="muted">The transaction stays in Payments, marked Refunded. The request waits for payment again.</span>
                <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn danger" [disabled]="reason().trim().length < 10" (click)="reverse()">Reverse the payment</button><button type="button" class="btn" (click)="ask.set(null)">Cancel</button></div>
              }
              @case ('release') {
                <label class="field">Released to<input type="text" [value]="claimant()" (input)="claimant.set($any($event.target).value)" /></label>
                <span class="muted">Check their Resident ID before handing it over.</span>
                <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn primary" [disabled]="!claimant().trim()" (click)="release()">Mark as released</button><button type="button" class="btn" (click)="ask.set(null)">Cancel</button></div>
              }
            }
          } @else {
            @for (s of steps(); track s.label) {
              <button type="button" class="btn" [class.primary]="$first && s.allowed && !s.blocked" [class.danger]="s.danger" [disabled]="!s.allowed || !!s.blocked" (click)="take(s)">{{ s.label }}</button>
              @if (s.blocked) { <span class="muted">{{ s.blocked }}</span> }
            }
            @if (!steps().length) { <p class="muted">{{ r.appeal?.state === 'Denied' ? 'The appeal was denied, so the rejection is final. The resident may file a new request.' : 'Nothing more to do on this request.' }}</p> }
            @if (wrongLevel()) { <p class="muted">The municipal office handles this service for the whole LGU. People with a barangay role can follow it but not act on it.</p> }
            @else if (missing()) { <p class="muted">You can view this, but your access does not include: {{ missing() }}.</p> }
          }
        </section>
      </div>
      @if (decision(); as dc) {
        <app-action-dialog [kind]="dc.kind" [ctx]="decisionCtx()" [resident]="r.resident" [requirements]="flaggable()" [preselect]="dc.preselect" [extra]="dc.kind === 'reject' ? serviceReasons() : []" fallbackFocus="n-h" (confirm)="decide($event)" (cancel)="decision.set(null)" />
      }
    } @else {
      <app-not-here what="request" why="It may be outside your barangays or items, or the reference may be wrong." />
    }
  `,
  styles: [`
    .miles { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .miles li { min-height: var(--ctl-sm); padding: 0 var(--s-3) 0 var(--s-1); border-radius: var(--r-pill); border: 1px solid #e2e8f0; background: var(--white); color: var(--muted); font-size: var(--fs-sm); display: flex; align-items: center; gap: var(--s-2); }
    .miles span { width: 22px; height: 22px; border-radius: 50%; background: var(--slate-50); font-size: var(--fs-xs); font-weight: 600; display: flex; align-items: center; justify-content: center; }
    .miles .done { color: var(--ink); } .miles .done span { background: var(--brand); color: var(--white); } .miles .now { border-color: var(--brand); background: var(--brand-50); font-weight: 500; } .miles .off { border-color: var(--gold-600); color: var(--gold-800); }
    .tabs { display: flex; flex-wrap: wrap; gap: var(--s-1); border-bottom: 1px solid var(--line); padding-bottom: var(--s-2); }
    .tabs button { min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-pill); border: 0; background: transparent; color: var(--slate); font-size: var(--fs-sm); cursor: pointer; } .tabs button:hover { background: var(--brand-wash); color: var(--ink); } .tabs button.on { background: var(--brand); color: var(--white); font-weight: 500; }
    .req { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: var(--s-2); padding: var(--s-1) 0; border-top: 1px solid var(--slate-50); } .req label { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-md); cursor: pointer; }
    input[type='checkbox'] { width: 18px; height: 18px; accent-color: var(--brand); }
    .hist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); } .hist li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); } .hist b { font-weight: 500; } .hist li span:nth-child(2) { flex: 1 1 200px; }
    .note { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); line-height: 1.5; } .note.warn { background: var(--rose-50); color: var(--rose); }
    .req-end { display: flex; align-items: center; gap: var(--s-2); }
    .field textarea.remarks { min-height: calc(var(--ctl) * 3); }
    #n-h:focus { outline: none; }
  `],
})
export class RequestPage {
  private readonly access = inject(AccessService);
  /** DOKYU-TWO-SERVICES (sample build): a request filed under one of the switched-off Dokyu services. */
  protected offService() { const r = this.rec(); return !!r && r.tab === 'dokyu' && !DOKYU_ACTIVE_ITEMS.includes(r.item); }
  private readonly data = inject(PageData);
  private readonly requests = inject(RequestStore);
  private readonly services = inject(ServiceStore);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap.pipe(map((p) => ({ tab: p.get('tab') ?? '', id: p.get('id') ?? '' }))), { initialValue: { tab: '', id: '' } });
  /** `?panel=chat` (a chat inbox row) opens the request on its Chat tab. */
  private readonly askedPanel = toSignal(this.route.queryParamMap.pipe(map((q) => q.get('panel') ?? '')), { initialValue: '' });
  protected readonly stages = REQUEST_STAGES;
  protected readonly panel = signal<Panel>('details');
  protected readonly ask = signal<Ask>(null);
  protected readonly reason = signal('');
  protected readonly method = signal('Onsite');
  protected readonly claimant = signal('');

  protected readonly tab = computed(() => tabByKey(this.params().tab));
  protected readonly slug = computed(() => QUEUE_SLUG[this.params().tab as 'dokyu' | 'tulong'] ?? '');

  /** The record, if this person can open its queue, its item and its barangay. */
  protected readonly rec = computed<RequestRecord | null>(() => {
    const { tab, id } = this.params();
    if ((tab !== 'dokyu' && tab !== 'tulong') || !canOpenSub(this.access.current(), tab, this.slug())) return null;
    const p = pageFor(tab, this.slug())!;
    const col = (k: string) => p.cols!.findIndex((c) => c.key === k);
    // PageData already limits rows to the person's barangays and items.
    const row = this.data.rows(tab, this.slug()).find((r) => String(r.cells[col('ref')]) === id);
    if (!row) return null;
    const get = (k: string) => String(row.cells[col(k)]);
    return this.requests.find(tab, id) ?? this.requests.ensure(tab, { id, item: get('item'), resident: get('resident'), barangay: get('barangay'), status: get('status') });
  });

  protected readonly status = computed(() => (this.rec() ? this.requests.statusOf(this.rec()!) : ''));
  protected readonly stage = computed(() => stageOf(this.status()));
  protected readonly done = computed(() => !nextSteps('dokyu', this.status()).length);
  protected readonly panels = computed(() => {
    const r = this.rec();
    const list: { key: Panel; label: string }[] = [{ key: 'details', label: 'Details' }, { key: 'requirements', label: 'Requirements (' + (r?.requirements.length ?? 0) + ')' }];
    if (r?.payment.required) list.push({ key: 'payment', label: 'Payment' });
    if (r?.appeal) list.push({ key: 'appeal', label: 'Appeal' });
    list.push({ key: 'history', label: 'History (' + (r?.history.length ?? 0) + ')' });
    // FE-12: the conversation with the resident, for anyone who can open this request.
    if (r && canReadChat(this.access.current(), r.tab, r.item)) list.push({ key: 'chat', label: 'Chat' });
    return list;
  });
  constructor() {
    effect(() => {
      const asked = this.askedPanel();
      this.params();
      untracked(() => this.panel.set(asked === 'chat' ? 'chat' : 'details'));
    });
  }

  /** The sample service's own rejection reasons (Service builder), offered after the standard suggestions. */
  protected readonly serviceReasons = computed(() => (this.services.byKey(this.rec()?.serviceKey ?? '')?.rejectionReasons ?? DEFAULT_REJECTION_REASONS).map((text, i) => ({ name: 'Service reason ' + (i + 1), text })));

  /** FE-13: Approve, Reject, Flag a requirement and the appeal decisions are confirmed in a dialog first. */
  protected readonly decision = signal<Decision>(null);
  protected readonly decisionCtx = computed<DecisionContext>(() => {
    const r = this.rec();
    return { program: r?.item ?? '', reference: r?.id ?? '', noun: r?.tab === 'tulong' ? 'application' : 'request', days: APPEAL_DAYS };
  });
  protected readonly flaggable = computed(() => (this.rec()?.requirements ?? []).map((q) => ({ label: q.label, flagged: !!q.flag })));
  /** The "Flag a requirement" step when this person can take it now: the Requirements tab offers it per requirement. */
  protected readonly flagStep = computed(() => this.steps().find((s) => s.to === 'Under Review' && s.label === 'Flag a requirement' && s.allowed && !s.blocked) ?? null);
  /** The step a decision runs, while it can still be taken. */
  private stepFor(kind: DecisionKind) {
    const label = { approve: 'Approve', reject: 'Reject', flag: 'Flag a requirement', grant: 'Grant the appeal', deny: 'Deny the appeal' }[kind];
    return this.steps().find((s) => s.label === label && s.allowed && !s.blocked) ?? null;
  }
  protected openDecision(kind: DecisionKind, preselect = '') {
    if (!this.stepFor(kind)) return;
    this.ask.set(null);
    this.decision.set({ kind, preselect });
  }

  /** Runs the confirmed decision with the text as the staff member left it (an approval's remarks may be empty). */
  protected decide(v: DecisionValues) {
    const d = this.decision();
    const r = this.rec();
    if (!d || !r || !this.stepFor(d.kind)) return this.decision.set(null);
    const actor = this.actor();
    switch (d.kind) {
      case 'approve':
        this.requests.change(r, {}, { to: 'Approved', actor, remarks: v.text });
        break;
      case 'reject':
        if (v.text.length < 10) return;
        this.requests.change(r, { adminRemarks: v.text, guidance: v.guidance || 'Submit a new ' + r.item + ' application.' }, { to: 'Rejected', actor, remarks: v.text });
        break;
      case 'flag': {
        const i = r.requirements.findIndex((q) => q.label === v.requirement);
        if (i < 0 || r.requirements[i].flag || v.text.length < 5) return;
        this.requests.change(r, { requirements: r.requirements.map((q, j) => (j === i ? { ...q, received: false, flag: v.text } : q)) }, { to: 'Under Review', actor, remarks: v.requirement + ': ' + v.text });
        this.panel.set('requirements');
        break;
      }
      case 'grant':
      case 'deny':
        if (v.text.length < 10) return;
        this.requests.decideAppeal(r, d.kind === 'grant', v.text, actor);
        break;
    }
    this.decision.set(null);
  }

  protected canDo(action: string) {
    const r = this.rec();
    return !!r && !this.wrongLevel() && can(this.access.current(), r.tab, r.item, action);
  }
  /** A service the municipal office handles is not worked by barangay staff, who can still follow it. */
  protected readonly wrongLevel = computed(() => {
    const def = this.services.byKey(this.rec()?.serviceKey ?? '');
    const me = this.access.current();
    // Office staff may be assigned some barangays and still belong to the municipal office; what counts is a barangay role.
    return def?.handledBy === 'lgu' && !me.superAdmin && roleByKey(me.roleKey ?? '')?.group === 'Barangay';
  });

  protected readonly steps = computed(() => {
    const r = this.rec();
    if (!r) return [];
    // An appeal has its own two steps, decided by someone other than the person who rejected the request.
    if (r.appeal?.state === 'Open') {
      const same = this.actor() === r.appeal.rejectedBy ? 'The person who rejected it cannot decide its appeal.' : '';
      return [
        { label: 'Grant the appeal', action: 'Approve', to: 'Under Verification', allowed: this.canDo('Approve'), blocked: same },
        { label: 'Deny the appeal', action: 'Approve', to: 'Rejected', danger: true, allowed: this.canDo('Approve'), blocked: same },
      ];
    }
    if (this.status() === 'Rejected' && !r.appeal) return [{ label: 'Record an appeal', action: 'Process', to: 'Under Review', allowed: this.canDo('Process'), blocked: this.appealClosed() ? 'The ' + APPEAL_DAYS + ' days to appeal ended on ' + fmtDate(appealDeadline(r)) + '. The resident may file a new request.' : '' }];
    return nextSteps(r.tab, this.status()).map((s) => {
      let blocked = '';
      if (s.to === 'Approved' && r.requirements.some((q) => !q.received)) blocked = 'Tick every requirement as received first.';
      if (s.to === 'Mark to Release' && r.payment.required && !r.payment.reference) blocked = this.needsFee() ? 'Set the fee and record the payment first.' : 'Record the payment first.';
      if (s.to === 'Under Review' && !r.requirements.some((q) => !q.flag)) blocked = r.requirements.length ? 'Every requirement is already flagged.' : 'This service has no requirements to flag.';
      return { ...s, allowed: this.canDo(s.action), blocked };
    });
  });
  protected readonly missing = computed(() => Array.from(new Set(this.steps().filter((s) => !s.allowed).map((s) => s.action))).join(', '));

  private actor() {
    return this.access.actor();
  }

  protected take(s: { label: string; to: string; allowed?: boolean; blocked?: string }) {
    const r = this.rec()!;
    if (!this.steps().some((x) => x.label === s.label && x.allowed && !x.blocked)) return;
    this.reason.set('');
    if (s.label === 'Record an appeal') return this.ask.set({ kind: 'appeal' });
    if (s.label === 'Grant the appeal') return this.openDecision('grant');
    if (s.label === 'Deny the appeal') return this.openDecision('deny');
    if (s.to === 'Rejected') return this.openDecision('reject');
    if (s.to === 'Under Review') return this.openDecision('flag');
    if (s.to === 'Approved') return this.openDecision('approve');
    if (s.to === 'Released') { this.claimant.set(r.resident); return this.ask.set({ kind: 'release' }); }
    const patch = s.to === 'Resubmitted' ? { requirements: r.requirements.map((q) => (q.flag ? { ...q, flag: '', received: true } : q)) } : {};
    this.requests.change(r, patch, { to: s.to, actor: this.actor(), remarks: s.to === 'Resubmitted' ? 'Resident sent the corrected requirement.' : '' });
  }

  protected readonly appealDays = APPEAL_DAYS;
  /** The last day to appeal, as "2 Nov 2026"; '' for a sample row with no rejection date. */
  protected readonly appealUntil = computed(() => { const d = this.rec() ? appealDeadline(this.rec()!) : ''; return d ? fmtDate(d) : ''; });
  protected readonly appealClosed = computed(() => { const d = this.rec() ? appealDeadline(this.rec()!) : ''; return !!d && todayIso() > d; });

  protected fileAppeal() {
    if (!this.steps().some((x) => x.label === 'Record an appeal' && x.allowed)) return;
    this.requests.fileAppeal(this.rec()!, this.reason(), this.actor());
    this.ask.set(null);
    this.panel.set('appeal');
  }

  /** True while a fee the office assesses per request has no amount yet. */
  protected readonly needsFee = computed(() => !!this.rec()?.payment.required && this.rec()!.payment.fee === 'Assessed by the office');
  /** Whole pesos, from 1 to 1,000,000. */
  protected readonly feeOk = computed(() => { const n = Number(this.amount()); return Number.isInteger(n) && n >= 1 && n <= 1_000_000; });
  /** The ways this service takes payment; a request from the app's own catalogue takes all three. */
  protected readonly methods = computed(() => { const m = this.services.byKey(this.rec()?.serviceKey ?? '')?.payment.methods; return m?.length ? m : ['Onsite', 'GCash', 'Maya']; });
  /** Requirements are ticked while the request is being checked, not after the approval they gated. */
  protected readonly canTick = computed(() => this.canDo('Process') && ['Submitted', 'Pending Review', 'Resubmitted', 'Under Verification', 'Under Review'].includes(this.status()));
  protected openPay() {
    this.method.set(this.methods()[0]);
    this.ask.set({ kind: 'pay' });
  }
  protected readonly amount = signal('');

  protected setFee() {
    if (!this.canDo('Process') || !this.feeOk()) return;
    this.requests.setFee(this.rec()!, Number(this.amount()), this.actor());
    this.ask.set(null);
  }

  protected reverse() {
    if (!this.canDo('Approve') || this.reason().trim().length < 10) return;
    this.requests.reversePayment(this.rec()!, this.reason().trim(), this.actor());
    this.ask.set(null);
  }

  protected pay() {
    if (!this.canDo('Process') || this.needsFee() || this.rec()!.payment.reference || this.done() || !this.methods().includes(this.method())) return;
    this.requests.recordPayment(this.rec()!, this.method(), this.actor());
    this.ask.set(null);
  }

  protected release() {
    if (!this.steps().some((x) => x.to === 'Released' && x.allowed) || !this.claimant().trim()) return;
    this.requests.change(this.rec()!, { claimedBy: this.claimant().trim() }, { to: 'Released', actor: this.actor(), remarks: 'Released to ' + this.claimant().trim() + '.' });
    this.ask.set(null);
  }

  protected toggleReceived(i: number) {
    if (!this.canTick() || this.rec()!.requirements[i]?.flag) return;
    const r = this.rec()!;
    this.requests.change(r, { requirements: r.requirements.map((q, j) => (j === i ? { ...q, received: !q.received, flag: '' } : q)) });
  }

  protected tone = toneOf;
}
