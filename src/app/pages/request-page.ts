import { DOKYU_ACTIVE_ITEMS } from '../core/dokyu-scope';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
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
import { isWithdrawal, wasWithdrawn, WITHDRAW_LABEL } from '../core/withdrawn';
import { ServiceStore } from '../core/service-store';
import { statusText, toneOf } from '../core/status';
import { nextSteps } from '../core/workflow';
import { NotHere } from './not-here';
import { RequestHead, stepDone } from './request-head';
import { releaseNeeds, whoDoesIt } from './step-owner';
import { ReqRow, RequestRequirements, TICK_NOTE, doneByOffice, receivedCount, reqState } from './request-requirements';
import { RequestChat } from './request-chat';
import { ActionDialog, DecisionValues } from './action-dialog';
import { Toasts } from '../core/toast';

const TICKABLE = ['Submitted', 'Pending Review', 'Resubmitted', 'Under Verification', 'Under Review'];

type Panel = 'details' | 'requirements' | 'payment' | 'appeal' | 'history' | 'chat';
type Ask = null | { kind: 'release' | 'pay' | 'fee' | 'reverse' | 'appeal' };
/** FE-13: a decision waiting for its confirmation dialog, and the requirement a Flag was opened from. */
type Decision = null | { kind: DecisionKind; preselect: string };

/** One request, on its own page: what was asked, what was attached, payment, history, and the next step. */
@Component({
  selector: 'app-request-page',
  host: { class: 'detail' },
  imports: [NotHere, RequestChat, ActionDialog, RequestHead, RequestRequirements],
  template: `
    @if (rec(); as r) {
      <app-request-head [back]="'/' + r.tab + '/' + slug()" [backLabel]="r.tab === 'tulong' ? 'Applications' : 'Request queue'" [icon]="tab()!.icon" [title]="r.item" [reference]="r.id" [resident]="r.resident" [barangay]="r.barangay"
        [filed]="(r.source === 'Mobile App' ? 'in the mobile app' : 'at the counter') + (r.filedIso ? ' on ' + date(r.filedIso) : '')" [status]="status()" [tone]="tone(status())" [switchedOff]="offService()" [notice]="notice()" />
      @if (offService()) { <p class="svc-off" role="note" style="padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); background: var(--slate-50); color: var(--slate)">This service is switched off: it is no longer in the app and takes no new requests. This request carries on as usual.</p> }

      <div class="body">
        <section class="card stack main">
          <div class="tabs" role="tablist" [attr.aria-label]="r.tab === 'tulong' ? 'Application' : 'Request'">
            @for (p of panels(); track p.key) { <button type="button" role="tab" [attr.aria-selected]="panel() === p.key" [class.on]="panel() === p.key" (click)="panel.set(p.key)">{{ p.label }} @if (p.count) { <span class="count">{{ p.count }}</span> }</button> }
          </div>

          @switch (panel()) {
            @case ('details') {
              <dl class="facts">
                <div><dt>Resident</dt><dd>{{ r.resident }}</dd></div>
                <div><dt>Barangay</dt><dd>{{ r.barangay }}</dd></div>
                @for (a of r.answers; track a[0]) { <div><dt>{{ a[0] }}</dt><dd>{{ a[1] || 'Not answered' }}</dd></div> }
              </dl>
              @if (status() === 'Rejected' && !r.appeal && appealUntil()) { <p class="note">{{ appealClosed() ? 'The time to appeal has passed: it ended on ' + appealUntil() + '.' : 'Can be appealed until ' + appealUntil() + ' (' + appealDays + ' days from the ' + (withdrawn() ? 'withdrawal' : 'rejection') + ').' }}</p> }
              @if (r.adminRemarks) {
                <div class="note warn"><b>{{ withdrawn() && status() === 'Rejected' ? 'Approval withdrawn. ' : '' }}Reason given to the resident:</b> {{ r.adminRemarks }}@if (r.guidance) { <br /><b>What they can do:</b> {{ r.guidance }} }</div>
              }
              @if (r.claimedBy) { <div class="note ok">Released to {{ r.claimedBy }}.</div> }
            }
            @case ('requirements') {
              <app-request-requirements [rows]="reqRows()" [canTick]="canTick()" [canFlag]="!!flagStep()" [note]="tickNote()" [purpose]="purposeText()" fallbackFocus="n-h"
                (tick)="setReceived($event.label, $event.received)" (flag)="openDecision('flag', $event)" />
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
              @if (r.payment.reference && status() === 'Rejected') { <p class="note warn">{{ withdrawn() ? 'The approval was withdrawn' : 'This request was rejected' }} after it was paid. Reverse the payment so the money is returned.</p> }
              <p class="muted">Sample fees. Nothing is charged: the LGU has no payment provider set up yet.</p>
            }
            @case ('appeal') {
              @if (r.appeal; as a) {
                <dl class="facts">
                  <div><dt>Grounds given by the resident</dt><dd>{{ a.grounds }}</dd></div>
                  <div><dt>Recorded</dt><dd>{{ a.at }} · by {{ a.by }}</dd></div>
                  <div><dt>{{ withdrawn() ? 'Approval withdrawn by' : 'Rejected by' }}</dt><dd>{{ a.rejectedBy || 'Not recorded' }}</dd></div>
                  <div><dt>Outcome</dt><dd>{{ a.state === 'Open' ? 'Waiting for a decision' : a.state + ' by ' + a.decidedBy + ': ' + a.decision }}</dd></div>
                </dl>
                <p class="muted" style="line-height: 1.5">One appeal per request. Someone other than the person who {{ withdrawn() ? 'withdrew the approval' : 'rejected it' }} decides, or a Super Admin. Granted, the request goes back to verification; denied, the {{ withdrawn() ? 'withdrawal' : 'rejection' }} is final and the resident may file a new request.</p>
              }
            }
            @case ('chat') {
              <app-request-chat [requestId]="r.id" [kind]="r.tab" [item]="r.item" />
            }
            @case ('history') {
              <ol class="hist">
                @for (h of r.history; track $index) {
                  <li><span class="pill" [class]="'pill tone-' + tone(h.status)">{{ statusText(h.status) }}</span><span><b>{{ h.actor }}</b>@if (isWithdrawal(r.history, $index)) { · Approval withdrawn }@if (h.remarks) { · {{ statusText(h.remarks) }} }</span><span class="muted">{{ h.at }}</span></li>
                }
              </ol>
            }
          }
        </section>

        <section class="card stack next" aria-labelledby="n-h" aria-live="polite">
          <h2 id="n-h" tabindex="-1">Next step</h2>
          @if (ask(); as a) {
            @switch (a.kind) {
              @case ('appeal') {
                <label class="field">Why the resident says the {{ withdrawn() ? 'withdrawal' : 'rejection' }} was wrong<span class="req-mark" aria-hidden="true">*</span><textarea class="remarks" rows="4" aria-required="true" [value]="reason()" (input)="reason.set($any($event.target).value)" placeholder="The enrollment certificate was for the current term; a clearer copy is attached."></textarea></label>
                <span class="muted">Use the resident's own words. The request waits as Under Review until the appeal is decided.</span>
                <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn primary" [disabled]="reason().trim().length < 10" (click)="fileAppeal()">Record the appeal</button><button type="button" class="btn" (click)="ask.set(null)">Cancel</button></div>
              }
              @case ('pay') {
                <label class="field">How was it paid?
                  <select (change)="method.set($any($event.target).value)">@for (m of methods(); track m) { <option [selected]="m === method()">{{ m }}</option> }</select>
                </label>
                <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn primary" (click)="pay()">Record {{ r.payment.fee }}</button><button type="button" class="btn" (click)="ask.set(null)">Cancel</button></div>
              }
              @case ('fee') {
                <label class="field">Fee for this request, in pesos<span class="req-mark" aria-hidden="true">*</span><input type="number" aria-required="true" min="1" step="1" [value]="amount()" (input)="amount.set($any($event.target).value)" /></label>
                <span class="muted">The resident sees the amount in the app and pays it before release.</span>
                <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn primary" [disabled]="!feeOk()" (click)="setFee()">Set the fee</button><button type="button" class="btn" (click)="ask.set(null)">Cancel</button></div>
              }
              @case ('reverse') {
                <label class="field">Why is the payment being reversed?<span class="req-mark" aria-hidden="true">*</span><textarea class="remarks" rows="4" aria-required="true" [value]="reason()" (input)="reason.set($any($event.target).value)" placeholder="Recorded on the wrong request."></textarea></label>
                <span class="muted">The transaction stays in Payments, marked Refunded. The request waits for payment again.</span>
                <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn danger" [disabled]="reason().trim().length < 10" (click)="reverse()">Reverse the payment</button><button type="button" class="btn" (click)="ask.set(null)">Cancel</button></div>
              }
              @case ('release') {
                <label class="field">Released to<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" [value]="claimant()" (input)="claimant.set($any($event.target).value)" /></label>
                <span class="muted">Check their Resident ID before handing it over.</span>
                <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn primary" [attr.aria-describedby]="releaseHint() ? 'rel-needs' : null" [disabled]="!claimant().trim()" (click)="release()">Mark as released</button><button type="button" class="btn" (click)="ask.set(null)">Cancel</button></div>
                @if (releaseHint()) { <p class="fill" id="rel-needs">{{ releaseHint() }}</p> }
              }
            }
          } @else {
            @for (s of openSteps(); track s.label) {
              <button type="button" class="btn" [class.primary]="$first && !s.blocked" [class.danger]="s.danger" [disabled]="!!s.blocked" (click)="take(s)">{{ s.label }}</button>
              @if (s.blocked) { <span class="muted">{{ s.blocked }}</span> }
            }
            @if (!steps().length) { <p class="muted">{{ r.appeal?.state === 'Denied' ? 'The appeal was denied, so the rejection is final. The resident may file a new request.' : 'Nothing more to do on this request.' }}</p> }
            @if (wrongLevel()) { <p class="muted">The municipal office handles this service for the whole LGU. People with a barangay role can follow it but not act on it.</p> }
            @else if (lockedLine()) { <p class="muted">{{ lockedLine() }}</p> }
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
  styleUrl: './request-page.css',
  styles: `.fill { margin: 0; font-size: var(--fs-sm); color: var(--gold-800); }`,
})
export class RequestPage {
  protected readonly statusText = statusText;
  private readonly access = inject(AccessService);
  /** DOKYU-TWO-SERVICES (sample build): a request filed under one of the switched-off Dokyu services. */
  protected offService() {
    const r = this.rec();
    return !!r && r.tab === 'dokyu' && !DOKYU_ACTIVE_ITEMS.includes(r.item);
  }
  private readonly data = inject(PageData);
  private readonly requests = inject(RequestStore);
  private readonly services = inject(ServiceStore);
  private readonly route = inject(ActivatedRoute);
  private readonly toasts = inject(Toasts);
  private readonly params = toSignal(this.route.paramMap.pipe(map((p) => ({ tab: p.get('tab') ?? '', id: p.get('id') ?? '' }))), {
    initialValue: { tab: '', id: '' },
  });
  /** `?panel=chat` (a chat inbox row) opens the request on its Chat tab. */
  private readonly askedPanel = toSignal(this.route.queryParamMap.pipe(map((q) => q.get('panel') ?? '')), { initialValue: '' });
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
    return (
      this.requests.find(tab, id) ??
      this.requests.ensure(tab, { id, item: get('item'), resident: get('resident'), barangay: get('barangay'), status: get('status') })
    );
  });

  protected readonly status = computed(() => (this.rec() ? this.requests.statusOf(this.rec()!) : ''));
  protected readonly done = computed(() => !nextSteps('dokyu', this.status()).length);
  protected readonly panels = computed(() => {
    const r = this.rec();
    const list: { key: Panel; label: string; count?: string }[] = [
      { key: 'details', label: 'Details' },
      { key: 'requirements', label: 'Requirements', count: r?.requirements.length ? receivedCount(r.requirements) : '' },
    ];
    if (r?.payment.required) list.push({ key: 'payment', label: 'Payment' });
    if (r?.appeal) list.push({ key: 'appeal', label: 'Appeal' });
    list.push({ key: 'history', label: 'History' });
    // FE-12: the conversation with the resident, for anyone who can open this request.
    if (r && canReadChat(this.access.current(), r.tab, r.item)) list.push({ key: 'chat', label: 'Chat' });
    return list;
  });
  constructor() {
    effect(() => {
      const asked = this.askedPanel();
      this.params();
      untracked(() => {
        this.panel.set(asked === 'chat' ? 'chat' : 'details');
        this.notice.set('');
      });
    });
  }

  /** The sample service's own rejection reasons (Service builder), offered after the standard suggestions. */
  protected readonly serviceReasons = computed(() =>
    (this.services.byKey(this.rec()?.serviceKey ?? '')?.rejectionReasons ?? DEFAULT_REJECTION_REASONS).map((text, i) => ({
      name: 'Service reason ' + (i + 1),
      text,
    })),
  );

  /** FE-13: Approve, Reject, Flag a requirement and the appeal decisions are confirmed in a dialog first. */
  protected readonly decision = signal<Decision>(null);
  protected readonly decisionCtx = computed<DecisionContext>(() => {
    const r = this.rec();
    return {
      program: r?.item ?? '',
      reference: r?.id ?? '',
      noun: r?.tab === 'tulong' ? 'application' : 'request',
      days: APPEAL_DAYS,
      appealUsed: !!r?.appeal,
    };
  });
  protected readonly flaggable = computed(() =>
    (this.rec()?.requirements ?? []).filter((q) => !doneByOffice(q.label, [])).map((q) => ({ label: q.label, flagged: !!q.flag })),
  );
  /** The "Flag a requirement" step when this person can take it now: the Requirements tab offers it per requirement. */
  protected readonly flagStep = computed(
    () => this.steps().find((s) => s.to === 'Under Review' && s.label === 'Flag a requirement' && s.allowed && !s.blocked) ?? null,
  );
  /** The step a decision runs, while it can still be taken. */
  private stepFor(kind: DecisionKind) {
    const label = {
      approve: 'Approve',
      reject: 'Reject',
      withdraw: WITHDRAW_LABEL,
      flag: 'Flag a requirement',
      grant: 'Grant the appeal',
      deny: 'Deny the appeal',
    }[kind];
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
    const step = d ? this.stepFor(d.kind) : null;
    if (!d || !r || !step) return this.decision.set(null);
    const actor = this.actor();
    switch (d.kind) {
      case 'approve':
        this.requests.change(r, {}, { to: 'Approved', actor, remarks: v.text });
        break;
      case 'reject':
      case 'withdraw':
        if (v.text.length < 10) return;
        this.requests.change(
          r,
          { adminRemarks: v.text, guidance: v.guidance || 'Submit a new ' + r.item + (r.tab === 'tulong' ? ' application.' : ' request.') },
          { to: 'Rejected', actor, remarks: v.text },
        );
        break;
      case 'flag': {
        const i = r.requirements.findIndex((q) => q.label === v.requirement);
        if (i < 0 || r.requirements[i].flag || v.text.length < 5) return;
        this.requests.change(
          r,
          { requirements: r.requirements.map((q, j) => (j === i ? { ...q, received: false, flag: v.text } : q)) },
          { to: 'Under Review', actor, remarks: v.requirement + ': ' + v.text },
        );
        this.panel.set('requirements');
        break;
      }
      case 'grant':
      case 'deny':
        if (v.text.length < 10) return;
        this.requests.decideAppeal(r, d.kind === 'grant', v.text, actor, !!this.access.current()?.superAdmin);
        break;
    }
    this.moved(stepDone(step.label, step.to));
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

  /** The latest rejection took an approval back (Kim, 28 Dec 2026). */
  protected readonly withdrawn = computed(() => wasWithdrawn(this.rec()?.history ?? []));
  protected readonly isWithdrawal = isWithdrawal;

  protected readonly steps = computed(() => {
    const r = this.rec();
    if (!r) return [];
    // An appeal has its own two steps, decided by someone other than the person who rejected the request, or by a Super Admin (Kim, 27 Dec 2026).
    if (r.appeal?.state === 'Open') {
      const same =
        !this.access.current()?.superAdmin && this.actor() === r.appeal.rejectedBy
          ? this.withdrawn()
            ? 'The person who withdrew the approval cannot decide its appeal.'
            : 'The person who rejected it cannot decide its appeal.'
          : '';
      return [
        { label: 'Grant the appeal', action: 'Approve', to: 'Under Verification', allowed: this.canDo('Approve'), blocked: same },
        { label: 'Deny the appeal', action: 'Approve', to: 'Rejected', danger: true, allowed: this.canDo('Approve'), blocked: same },
      ];
    }
    if (this.status() === 'Rejected' && !r.appeal)
      return [
        {
          label: 'Record an appeal',
          action: 'Process',
          to: 'Under Review',
          allowed: this.canDo('Process'),
          blocked: this.appealClosed()
            ? 'The ' + APPEAL_DAYS + ' days to appeal ended on ' + fmtDate(appealDeadline(r)) + '. The resident may file a new request.'
            : '',
        },
      ];
    return nextSteps(r.tab, this.status()).map((s) => {
      let blocked = '';
      if (s.to === 'Approved' && r.requirements.some((q) => !q.received)) blocked = 'Tick every requirement as received first.';
      if (s.to === 'Mark to Release' && r.payment.required && !r.payment.reference)
        blocked = this.needsFee() ? 'Set the fee and record the payment first.' : 'Record the payment first.';
      if (s.to === 'Under Review' && !r.requirements.some((q) => !q.flag))
        blocked = r.requirements.length ? 'Every requirement is already flagged.' : 'This service has no requirements to flag.';
      return { ...s, allowed: this.canDo(s.action), blocked };
    });
  });
  /** Kim, 25 Dec 2026: only the steps this person can take; the line under them says who takes the others. */
  protected readonly openSteps = computed(() => this.steps().filter((s) => s.allowed));
  protected readonly lockedLine = computed(() => {
    const r = this.rec();
    const def = this.services.byKey(r?.serviceKey ?? '');
    return whoDoesIt(this.steps(), { tab: r?.tab, item: r?.item, office: def?.office, handledBy: def?.handledBy });
  });
  /** Under a grey Mark as released button: what is still missing. */
  protected readonly releaseHint = computed(() => releaseNeeds(this.claimant().trim() ? [] : ['Released to']));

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
    if (s.to === 'Rejected') return this.openDecision(s.label === WITHDRAW_LABEL ? 'withdraw' : 'reject');
    if (s.to === 'Under Review') return this.openDecision('flag');
    if (s.to === 'Approved') return this.openDecision('approve');
    if (s.to === 'Released') {
      this.claimant.set(r.resident);
      return this.ask.set({ kind: 'release' });
    }
    // The resident's corrected papers count as received again, and read Replaced (as in the app's own flow).
    const patch =
      s.to === 'Resubmitted'
        ? { requirements: r.requirements.map((q) => (q.flag ? { ...q, flag: '', received: true, replaced: true } : q)) }
        : {};
    this.requests.change(r, patch, {
      to: s.to,
      actor: this.actor(),
      remarks: s.to === 'Resubmitted' ? 'Resident sent the corrected requirement.' : '',
    });
    this.moved(stepDone(s.label, s.to));
  }

  protected readonly appealDays = APPEAL_DAYS;
  /** The last day to appeal, as "2 Nov 2026"; '' for a sample row with no rejection date. */
  protected readonly appealUntil = computed(() => {
    const d = this.rec() ? appealDeadline(this.rec()!) : '';
    return d ? fmtDate(d) : '';
  });
  protected readonly appealClosed = computed(() => {
    const d = this.rec() ? appealDeadline(this.rec()!) : '';
    return !!d && todayIso() > d;
  });

  protected fileAppeal() {
    if (!this.steps().some((x) => x.label === 'Record an appeal' && x.allowed)) return;
    this.requests.fileAppeal(this.rec()!, this.reason(), this.actor());
    this.moved(stepDone('Record an appeal', 'Under Review'));
    this.ask.set(null);
    this.panel.set('appeal');
  }

  /** True while a fee the office assesses per request has no amount yet. */
  protected readonly needsFee = computed(() => !!this.rec()?.payment.required && this.rec()!.payment.fee === 'Assessed by the office');
  /** Whole pesos, from 1 to 1,000,000. */
  protected readonly feeOk = computed(() => {
    const n = Number(this.amount());
    return Number.isInteger(n) && n >= 1 && n <= 1_000_000;
  });
  /** The ways this service takes payment; a request from the app's own catalogue takes all three. */
  protected readonly methods = computed(() => {
    const m = this.services.byKey(this.rec()?.serviceKey ?? '')?.payment.methods;
    return m?.length ? m : ['Onsite', 'GCash', 'Maya'];
  });
  /** Requirements are ticked while the request is being checked, not after the approval they gated. */
  protected readonly canTick = computed(() => this.canDo('Process') && TICKABLE.includes(this.status()));
  protected openPay() {
    this.method.set(this.methods()[0]);
    this.ask.set({ kind: 'pay' });
  }
  protected readonly amount = signal('');

  protected setFee() {
    if (!this.canDo('Process') || !this.feeOk()) return;
    this.requests.setFee(this.rec()!, Number(this.amount()), this.actor());
    this.said('Fee set. The resident sees it in the app.');
    this.ask.set(null);
  }

  protected reverse() {
    if (!this.canDo('Approve') || this.reason().trim().length < 10) return;
    this.requests.reversePayment(this.rec()!, this.reason().trim(), this.actor());
    this.said('Payment reversed. The transaction stays in Payments, marked Refunded.');
    this.ask.set(null);
  }

  protected pay() {
    if (
      !this.canDo('Process') ||
      this.needsFee() ||
      this.rec()!.payment.reference ||
      this.done() ||
      !this.methods().includes(this.method())
    )
      return;
    this.requests.recordPayment(this.rec()!, this.method(), this.actor());
    this.said(
      this.method() === 'Onsite'
        ? "Payment recorded at the counter. The resident's receipt was issued."
        : 'Test payment recorded. A receipt was issued.',
    );
    this.ask.set(null);
  }

  protected release() {
    if (!this.steps().some((x) => x.to === 'Released' && x.allowed) || !this.claimant().trim()) return;
    this.requests.change(
      this.rec()!,
      { claimedBy: this.claimant().trim() },
      { to: 'Released', actor: this.actor(), remarks: 'Released to ' + this.claimant().trim() + '.' },
    );
    this.moved(stepDone('Release', 'Released'));
    this.ask.set(null);
  }

  /** Ticks or unticks one requirement as received (never a flagged one: the resident sends a new file first). */
  protected setReceived(label: string, received: boolean) {
    const r = this.rec();
    const i = r ? r.requirements.findIndex((q) => q.label === label) : -1;
    if (!r || i < 0 || !this.canTick() || r.requirements[i].flag) return;
    this.requests.change(r, { requirements: r.requirements.map((q, j) => (j === i ? { ...q, received } : q)) });
  }

  /** The requirements list's rows: state, and the staff reason on a flagged one. */
  protected readonly reqRows = computed<ReqRow[]>(() =>
    (this.rec()?.requirements ?? []).map((q) => ({
      label: q.label,
      optional: false,
      received: q.received,
      state: reqState(q.received, !!q.flag, !!q.replaced),
      reason: q.flag,
      fileIds: [],
    })),
  );
  /** The resident's Purpose answer, where the details of a record being requested are written. */
  protected readonly purposeText = computed(() => String((this.rec()?.answers ?? []).find((a) => a[0] === 'Purpose')?.[1] ?? ''));
  /** Under the list: how ticking works while it applies, otherwise why it does not. */
  protected readonly tickNote = computed(() => {
    if (!this.rec()?.requirements.length) return '';
    if (this.canTick()) return TICK_NOTE;
    return TICKABLE.includes(this.status())
      ? 'Your access does not include ticking requirements here.'
      : 'Requirements are ticked while the request is being checked.';
  });

  /** The result of the last action on this page, shown beside the progress. */
  protected readonly notice = signal('');
  /** The page's notice, and a toast (owner, 26 Nov 2026) naming the request and the status it now has. */
  private moved(done: string) {
    this.notice.set(done);
    const r = this.rec();
    if (r) this.toasts.success((r.tab === 'tulong' ? 'Application ' : 'Request ') + r.id + ' moved to ' + statusText(this.status()) + '.');
  }
  private said(done: string) {
    this.notice.set(done);
    this.toasts.success(done);
  }
  protected date = fmtDate;

  protected tone = toneOf;
}
