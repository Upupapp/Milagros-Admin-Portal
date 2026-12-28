import { DokyuServiceState } from '../../core/dokyu-scope';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, convertToParamMap } from '@angular/router';
import { map, of } from 'rxjs';
import { AccessService, can, canOpenSub, canReadChat, canRecordPayment } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { dateTime, fmtDate } from '../../core/dates';
import { humanDates } from '../../core/residents-api';
import {
  HistoryEntry,
  OR_HINT,
  OR_NUMBER,
  RELEASE_ID_TYPES,
  REQUEST_COPY,
  Released,
  RequestDetail,
  ServicesApi,
  Step,
  Transition,
  hasSampleNote,
  isConflict,
  orNumberOk,
  orUsedText,
  sampleOnce,
  typedCentavos,
  withoutSampleNote,
} from '../../core/services-api';
import { Icon } from '../../core/ui';
import { NotHere } from '../not-here';
import { RequestHead, stepDone } from '../request-head';
import { releaseNeeds, whoDoesIt } from '../step-owner';
import { ReqRow, RequestRequirements, TICK_NOTE, doneByOffice, receivedCount, reqState } from '../request-requirements';
import { ConfirmDialog } from './live-bits';
import { ImportedRecord } from './imported-record';
import { RequestChat } from '../request-chat';
import { ActionDialog, DecisionValues, FieldErrors, decisionErrors } from '../action-dialog';
import { DecisionContext, DecisionKind } from '../../core/action-remarks';
import { isWithdrawal, wasWithdrawn, WITHDRAW_LABEL } from '../../core/withdrawn';
import { APPEAL_DAYS } from '../../core/request-store';
import { Toasts } from '../../core/toast';
import { peso } from '../../core/money';
import { statusText, toneOf } from '../../core/status';

type Panel = 'details' | 'requirements' | 'payment' | 'appeal' | 'history' | 'chat';
/** The form a chosen step needs, from the server's step and the request's state. */
type Form = 'plain' | 'release' | 'appeal';
/** FE-13: a decision waiting for its confirmation dialog: the server's step, and the requirement a Flag was opened from. */
type Decision = { kind: DecisionKind; step: Step; preselect: string; ctx: DecisionContext; resident: string };
const TICKABLE = new Set(['Submitted', 'Pending Review', 'Under Verification', 'Under Review', 'Resubmitted']);
const CLOSED = new Set(['Released', 'Rejected', 'Cancelled', 'Completed']);

/** What changed on a request between two reads, for the Updated tags after a conflict. */
function requestChanges(a: RequestDetail | null, b: RequestDetail | null): { key: string; text: string }[] {
  if (!a || !b) return [];
  const out: { key: string; text: string }[] = [];
  if (a.status !== b.status) out.push({ key: 'status', text: 'Status is now ' + statusText(b.status) });
  if (a.claimed_by_name !== b.claimed_by_name)
    out.push({ key: 'claimed', text: b.claimed_by_name ? 'Now handled by ' + b.claimed_by_name : 'No one is working on it now' });
  if (a.payment?.fee !== b.payment?.fee) out.push({ key: 'fee', text: 'Fee is now ' + (sampleOnce(b.payment?.fee) || 'not set') });
  if (a.paid !== b.paid) out.push({ key: 'paid', text: b.paid ? 'Payment recorded' : 'Payment no longer recorded' });
  if (a.open_flags !== b.open_flags)
    out.push({ key: 'flags', text: b.open_flags + ' open requirement flag' + (b.open_flags === 1 ? '' : 's') });
  if (!out.length && a.version !== b.version) out.push({ key: 'other', text: 'Details or history' });
  return out;
}

/**
 * Requirements whose flag the resident resolved by sending a new file (the request's own flaggedRequirements). A flag
 * cleared by granting an appeal is left out, as nothing was sent for it: the server says so in `cleared_by`; on an older
 * server it has the time of that decision.
 */
function resolvedFlags(d: RequestDetail): Set<string> {
  const list = (d.request as { flaggedRequirements?: unknown } | undefined)?.flaggedRequirements;
  const granted = d.appeal?.state === 'granted' ? d.appeal.decided_at : null;
  const out = new Set<string>();
  if (!Array.isArray(list)) return out;
  // Oldest first: when a requirement was flagged more than once, its last flag decides.
  for (const f of list as { requirementLabel?: unknown; resolvedAt?: unknown; cleared_by?: unknown }[]) {
    if (typeof f?.requirementLabel !== 'string') continue;
    if (f.resolvedAt && f.cleared_by !== 'appeal' && f.resolvedAt !== granted) out.add(f.requirementLabel);
    else out.delete(f.requirementLabel);
  }
  return out;
}

/** What a person reads for a request write that failed: the request copy first, then the shared copy. */
/** 403 codes that mean the record itself is no longer readable (the page is cleared); any other 403 refuses only the action. */
const RECORD_LOST = new Set(['NO_ACCESS', 'OUT_OF_SCOPE', 'SESSION_REVOKED']);

/** Why a request cannot be opened: the item it is for is not in the person's access (E2E2-15). */
function requestAccessText(e: ApiError): string {
  const item = (e.details as { item?: string } | undefined)?.item;
  return (
    (item
      ? 'This request is for ' + item + ', which your access does not include.'
      : 'This request is for an item your access does not include.') +
    ' Requests for it are handled by its own office. If you should handle them, ask the person who manages Access control.'
  );
}

/** Closed without the document: a fee already paid is owed back. */
const UNDELIVERED = new Set(['Cancelled', 'Rejected']);

/** Release refusals that are about the claim code or ID typed in the release form. */
const RELEASE_FIELD_CODES = new Set(['CLAIM_CODE_MISMATCH', 'CLAIM_CODE_EXPIRED', 'CLAIM_CODE_REQUIRED', 'FULL_ID_NOT_ALLOWED']);

/** Refusals that mean the request has moved on (another step, someone else's claim, paid or closed): it is read again. */
const MOVED_ON = new Set(['ILLEGAL_TRANSITION', 'ALREADY_CLAIMED', 'ALREADY_PAID', 'REQUEST_CLOSED']);
/** The step pressed is not this person's to take any more: nothing is sent, and it is said. */
const STEP_GONE = 'This step can’t be taken any more, so nothing was sent. What you can do now is shown on this page.';

export function requestError(e: unknown): string {
  if (e instanceof ApiError && REQUEST_COPY[e.code]) return REQUEST_COPY[e.code];
  if (e instanceof ApiError && e.status === 400 && e.serverMessage && e.code !== 'VALIDATION_FAILED')
    return e.serverMessage.replace(/\.?$/, '.');
  if (e instanceof ApiError && e.code === 'MISSING_ACTION' && e.serverMessage) return e.serverMessage + '.';
  return describeError(e);
}

/**
 * One Dokyu request or Tulong application from the server (API mode). The next steps are the server's own
 * (`steps[]`, with whether this person may take each and why not yet); the page renders them and sends the
 * `version` it read with every move, so a change by someone else is caught and reloaded, never overwritten.
 */
@Component({
  selector: 'app-live-request-page',
  host: { class: 'detail' },
  imports: [Icon, NotHere, ConfirmDialog, RequestChat, ActionDialog, RequestHead, RequestRequirements, RouterLink, ImportedRecord],
  template: `
    @if (uncertain()) {
      <section class="note warn" role="alert"><strong>Request transition outcome needs review.</strong>
        <p>The transition was not repeated. Read the current status and history before choosing another action. A current read alone does not prove whether the earlier attempt was recorded.</p>
        <button class="btn" [disabled]="busy()" (click)="load()">Read current request</button>
        @if (uncertainRead()) { <button class="btn" (click)="reviewUncertain()">I reviewed the current status and history</button> }
      </section>
    }
    @if (missing()) {
      <app-not-here what="request" [why]="missing()" [to]="queueUrl()" label="Back to the queue" />
    } @else if (!r()) {
      @if (error()) { <div class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></div> }
      @else { <p class="note" role="status" aria-live="polite">Loading the request…</p> }
    } @else {
      @let d = r()!;
      <app-request-head [back]="queueUrl()" [backLabel]="queueLabel()" [icon]="tabIcon()" [title]="d.type_name" [reference]="d.reference_no" [resident]="d.applicant_name" [barangay]="d.barangay"
        [filed]="(d.source === 'Imported' ? 'before the app (imported from a file)' : d.source === 'Mobile App' ? 'in the mobile app' : 'at the counter') + ' on ' + date(d.submitted_at)" [status]="d.status" [tone]="tone(d.status)" [switchedOff]="svc.isOff(d)" [imported]="d.source === 'Imported'" [updated]="changedKeys().has('status')" [notice]="notice()" />
      @if (svc.isOff(d)) { <p class="svc-off" role="note" style="padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); background: var(--slate-50); color: var(--slate)">This service is switched off: it is no longer in the app and takes no new requests. This request carries on as usual.</p> }

      @if (problem() && !step()) { <div class="note bad" role="alert">{{ problem() }}</div> }
      @if (conflict()) {
        <div class="note warn" role="alert">{{ conflict() }}
          @if (changed().length) { <ul class="upd-list">@for (c of changed(); track c) { <li><span class="pill tone-gold">Updated</span> {{ c }}</li> }</ul> }
        </div>
      }

      @if (d.request?.cleared_at; as at) {
        <p class="note" role="status">The answers and papers were deleted on {{ day(at) }}, as the data retention rule says. Who got this help, and when, stays on record.</p>
      }
      <!-- No dead space (Ella, 27 Dec 2026): the next step on top, over the whole width; beside a long request it left a blank corner. -->
      <div class="body wide">
        <section class="card stack next" aria-labelledby="n-h" aria-live="polite">
          <h2 id="n-h" tabindex="-1">Next step</h2>
          @if (canWork() && !CLOSED.has(d.status)) {
            <div class="claim">
              @if (d.claimed_by_name) {
                <span class="muted">{{ mineClaim() ? 'You are working on this.' : d.claimed_by_name + ' is working on this.' }}</span>
                @if (mineClaim()) { <button type="button" class="btn small" [disabled]="busy() || uncertain()" (click)="claim(false)">Stop working on this</button> }
              } @else {
                <span class="muted">Nobody is working on this yet.</span>
                <button type="button" class="btn small" [disabled]="busy() || uncertain()" (click)="claim(true)">Claim it</button>
              }
            </div>
          }
          <!-- Kim, 25 Dec 2026: a step this account can't take is not shown; one line below says who takes it. -->
          @for (s of openSteps(); track s.to + s.label) {
            <button type="button" class="btn step" [class.primary]="$first && !s.blocked && !s.danger" [class.danger]="s.danger" [class.off]="!!s.blocked" [disabled]="!!s.blocked || busy() || uncertain()" [attr.title]="s.blocked || null" (click)="choose(s)">@if (s.blocked) { <app-icon name="lock" [size]="14" /> }{{ s.label }}</button>
            @if (s.blocked) { <span class="muted">{{ s.blocked }}</span> }
          }
          @if (!d.steps.length && d.source === 'Imported') { <p class="muted">Imported history: a past record kept as it was in the file. There are no steps to take on it.</p> }
          @else if (!d.steps.length) { <p class="muted">{{ d.appeal?.state === 'denied' ? 'The appeal was denied, so the ' + (withdrawn() ? 'withdrawal' : 'rejection') + ' is final. The resident may file a new request.' : 'Nothing more to do on this request.' }}</p> }
          @if (d.wrong_level) { <p class="muted">The municipal office handles this service for the whole LGU. People with a barangay role can follow it but not act on it.</p> }
          @else if (lockedLine()) { <p class="muted">{{ lockedLine() }}</p> }
          @if (d.status === 'Mark to Release' && canWork()) { <button type="button" class="btn small" style="align-self: flex-start" [disabled]="busy() || uncertain()" (click)="confirmReissue.set(true)">Send the resident a new claim code</button> }
          @if (confirmReissue()) {
            <app-confirm-dialog title="Send a new claim code?" confirmLabel="Send new code" [busy]="busy()" (confirm)="reissue()" (cancel)="confirmReissue.set(false)">
              <p>The resident's current claim code stops working, and they get a notice with the new one. Send it only if they lost the code or it expired.</p>
            </app-confirm-dialog>
          }
        </section>
        <section class="card stack main">
          <div class="tabs" role="tablist" [attr.aria-label]="d.kind === 'tulong' ? 'Application' : 'Request'">
            @for (p of panels(); track p.key) { <button type="button" role="tab" [attr.aria-selected]="panel() === p.key" [class.on]="panel() === p.key" (click)="panel.set(p.key)">{{ p.label }} @if (p.count) { <span class="count">{{ p.count }}</span> }</button> }
          </div>
          @switch (panel()) {
            @case ('details') {
              <dl class="facts">
                <div><dt>Resident</dt><dd>{{ d.applicant_name }} @if (d.imported && !d.imported.linked) { <span class="muted"> · not linked to a resident yet</span> }</dd></div>
                <div><dt>Barangay</dt><dd>{{ d.barangay }}</dd></div>
                @if (d.request?.purpose && !purposeInAnswers()) { <div><dt>Purpose</dt><dd class="lines">{{ d.request?.purpose }}</dd></div> }
                <div><dt>Handled by</dt><dd>{{ d.handled_by === 'barangay' ? 'Barangay hall' : d.request?.office || 'Municipal office' }}</dd></div>
                @if (amountApproved(); as amt) { <div><dt>Amount approved</dt><dd>{{ amt }}</dd></div> }
                @if (amountReleased(); as amt) { <div><dt>Amount released</dt><dd>{{ amt }}</dd></div> }
                @if (releasedAs(); as how) { <div><dt>Given as</dt><dd>{{ how }}</dd></div> }
                @if (contactLine(); as c) { <div><dt>Contact for this {{ d.kind === 'tulong' ? 'application' : 'request' }}</dt><dd>{{ c }}</dd></div> }
                @for (a of d.answers; track a.key) { <div><dt>{{ a.label }}</dt><dd>{{ answer(a.value) }}</dd></div> }
              </dl>
              @if (d.imported) { <app-imported-record [d]="d" (linked)="r.set($event)" /> }
              @if (d.rejection; as j) {
                <div class="note warn"><b>{{ withdrawn() ? 'Approval withdrawn. ' : '' }}Reason given to the resident:</b> {{ j.reason }}@if (j.guidance) { <br /><b>What they can do:</b> {{ j.guidance }} }</div>
              }
              @if (d.release; as rel) {
                @if (rel.released_at) { <div class="note ok">Released to {{ rel.released_to }} on {{ date(rel.released_at) }} by {{ rel.released_by }}{{ rel.id_check ? ' after checking their ' + rel.id_check.label : rel.method === 'id_checked' ? ' after an ID check' : ' with the claim code' }}.</div> }
                @else { <div class="note">Ready for pickup at {{ rel.pickup }}. The resident has a claim code in the app@if (rel.expires_at) {, valid until {{ date(rel.expires_at) }}}.</div> }
              }
            }
            @case ('requirements') {
              @if (d.source === 'Imported') {
                <p class="muted">Imported history: the requirements of this past record were handled before the portal, so none are tracked here.</p>
              } @else {
              <app-request-requirements [rows]="reqRows()" [canTick]="canTick()" [canFlag]="!!flagStep()" [busy]="busy() || uncertain()" [note]="tickNote()" [purpose]="d.request?.purpose ?? ''" fallbackFocus="n-h"
                (tick)="tick($event.label, $event.received)" (flag)="openDecision(flagStep()!, $event)" />
              }
            }
            @case ('payment') {
              <dl class="facts">
                <div><dt>Fee</dt><dd>{{ sampleOnce(d.payment.fee) }}{{ d.payment.needs_fee ? ' · not set yet' : '' }}</dd></div>
                <div><dt>Status</dt><dd>{{ payStatus() }}</dd></div>
              </dl>
              @if (canSetFee()) {
                @if (d.payment.needs_fee || changingFee()) {
                  <div class="wrap" style="gap: var(--s-2); align-items: flex-end">
                    <label class="field" style="flex: 0 1 220px">Fee for this request, in pesos<span class="req-mark" aria-hidden="true">*</span><input type="number" aria-required="true" min="1" step="0.01" inputmode="decimal" [value]="amount()" (input)="amount.set($any($event.target).value)" [attr.aria-invalid]="feeBad() ? 'true' : null" [attr.aria-describedby]="feeBad() ? 'fee-bad' : null" /></label>
                    <button type="button" class="btn primary" [disabled]="busy() || uncertain() || !feeOk()" (click)="setFee()">{{ d.payment.needs_fee ? 'Set the fee' : 'Save the new fee' }}</button>
                    @if (!d.payment.needs_fee) { <button type="button" class="btn" [disabled]="busy()" (click)="changingFee.set(false)">Cancel</button> }
                  </div>
                  @if (feeBad()) { <p class="note bad" id="fee-bad" role="alert">Enter the fee in pesos, from 1 to 1,000,000 (for example 120 or 120.50).</p> }
                } @else {
                  <button type="button" class="btn small" style="align-self: flex-start" [disabled]="busy() || uncertain()" (click)="changeFee()">Change the fee</button>
                }
              }
              @if (d.payment.needs_fee || changingFee()) {
              } @else if (canPay()) {
                  <div class="wrap" style="gap: var(--s-2); align-items: flex-end">
                    <label class="field" style="flex: 0 1 220px">How was it paid?
                      <select (change)="method.set($any($event.target).value)">@for (m of methods; track m) { <option [selected]="m === method()">{{ m }}</option> }</select>
                    </label>
                    @if (method() === 'Onsite') {
                      <label class="field" style="flex: 1 1 220px">{{ OR_NUMBER.label }}<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" [attr.maxlength]="OR_NUMBER.max" autocomplete="off" [attr.aria-invalid]="orProblem() ? 'true' : null" aria-describedby="or-hint or-short or-used" [value]="orNumber()" (input)="orNumber.set($any($event.target).value); orProblem.set('')" /></label>
                    }
                    <button type="button" class="btn primary" [attr.aria-describedby]="method() === 'Onsite' && !orOk() ? 'or-short' : null" [disabled]="busy() || uncertain() || (method() === 'Onsite' && !orOk())" (click)="pay()">Record {{ withoutSampleNote(d.payment.fee) }}</button>
                  </div>
                  @if (method() === 'Onsite') {
                    @if (orProblem()) { <p class="note bad" id="or-used" role="alert">{{ orProblem() }}</p> }
                    <p class="muted" id="or-hint">{{ OR_HINT }}</p>
                    @if (!orOk()) { <p class="fill" id="or-short">To record the payment, fill in: {{ OR_NUMBER.label }}{{ orNumber().trim() ? ' (at least ' + OR_NUMBER.min + ' characters)' : '' }}</p> }
                  }
                  @if (hasSampleNote(d.payment.fee)) { <p class="muted">Sample fee: confirm the amount with the office before you record it.</p> }
                  <p class="muted">{{ method() === 'Onsite' ? 'Record it once the resident has paid in cash; the receipt is issued then.' : 'No real money is charged online yet.' }}</p>
              } @else if (!d.payment.paid && !CLOSED.has(d.status)) {
                <p class="muted">{{ cashierText() }}</p>
              }
              @if (d.payment.refund_due) {
                <p class="refund"><span class="pill tone-gold">Refund due</span> {{ refundWhy() }} The {{ refundOffice() }} refunds it. @if (canOpenTransactions()) {<a class="link" routerLink="/payments/transactions" [queryParams]="{ status: 'refund_due' }">Refund it in Transactions</a> }</p>
              }
            }
            @case ('appeal') {
              @if (d.appeal; as a) {
                <dl class="facts">
                  <div><dt>Grounds given by the resident</dt><dd>{{ a.grounds }}</dd></div>
                  <div><dt>Recorded</dt><dd>{{ date(a.filed_at) }} · by {{ a.filed_by }}</dd></div>
                  <div><dt>{{ withdrawn() ? 'Approval withdrawn by' : 'Rejected by' }}</dt><dd>{{ a.rejected_by || 'Not recorded' }}</dd></div>
                  <div><dt>Outcome</dt><dd>{{ a.state === 'open' ? 'Waiting for a decision' : (a.state === 'granted' ? 'Granted' : 'Denied') + ' by ' + a.decided_by + ' on ' + date(a.decided_at) + ': ' + a.decision }}</dd></div>
                </dl>
                <p class="muted" style="line-height: 1.5">One appeal per request. Someone other than the person who {{ withdrawn() ? 'withdrew the approval' : 'rejected it' }} decides, or a Super Admin. Granted, the request goes back to verification; denied, the {{ withdrawn() ? 'withdrawal' : 'rejection' }} is final and the resident may file a new request.</p>
              }
            }
            @case ('chat') {
              <app-request-chat [requestId]="d.id" [kind]="d.kind" [item]="d.item" />
            }
            @case ('history') {
              <ol class="hist">
                @for (h of d.history; track $index) {
                  @if (h.kind === 'note') {
                    <li class="note-row"><span class="pill plain tone-slate">Note</span><span><b>{{ h.actor }}</b>@if (h.remarks) { · {{ statusText(human(h.remarks)) }} }</span><span class="muted">{{ when(h.at) }}</span></li>
                  } @else {
                    <li><span [class]="'pill tone-' + tone(h.status)">{{ statusText(h.status) }}</span><span><b>{{ h.actor }}</b>@if (isWithdrawal(d.history, $index)) { · Approval withdrawn }@if (h.remarks) { · {{ statusText(human(h.remarks)) }} }@if (releasedLine(h); as amt) { · {{ amt }} }</span><span class="muted">{{ when(h.at) }}</span></li>
                  }
                }
              </ol>
            }
          }
        </section>
      </div>
    }
    <!-- Kim, 26 Dec 2026: a step asks in a pop-up at the first click; it used to open a form here with the same button again. -->
    @if (step(); as s) {
      <app-confirm-dialog [title]="stepTitle(s)" [confirmLabel]="s.label" [danger]="s.danger" [busy]="busy()" [disabled]="uncertain() || !ready()" [hintId]="releaseHint() ? 'rel-needs' : ''" (confirm)="submit()" (cancel)="step.set(null)">
        <p>{{ stepSays(s) }}</p>
        @if (problem()) { <p class="note bad" role="alert">{{ problem() }}</p> }
        @switch (form()) {
          @case ('appeal') {
            <label class="field">Why the resident says the {{ withdrawn() ? 'withdrawal' : 'rejection' }} was wrong<span class="req-mark" aria-hidden="true">*</span><textarea class="remarks" rows="4" aria-required="true" [value]="text()" (input)="text.set($any($event.target).value)" placeholder="The enrollment certificate was for the current term; a clearer copy is attached."></textarea></label>
            <span class="muted">Use the resident's own words (at least 10 characters). The request waits as Under Review until the appeal is decided.</span>
          }
          @case ('release') {
            <label class="field">Released to<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" [value]="releasedTo()" (input)="releasedTo.set($any($event.target).value)" placeholder="Full name of the person picking it up" /></label>
            <fieldset class="how"><legend>How did you check them?</legend>
              <label class="opt"><input type="radio" name="how" [checked]="!idChecked()" (change)="idChecked.set(false)" />The resident showed the claim code from the app</label>
              @if (!idChecked()) { <label class="field">Claim code<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" [value]="code()" (input)="code.set($any($event.target).value); releaseProblem.set('')" placeholder="XXXX-XXXX" autocomplete="off" [attr.aria-invalid]="releaseProblem() ? 'true' : null" [attr.aria-describedby]="releaseProblem() ? 'rel-problem' : null" /></label> }
              <label class="opt"><input type="radio" name="how" [checked]="idChecked()" (change)="idChecked.set(true)" />I checked a valid ID instead</label>
              @if (idChecked()) {
                <div class="wrap" style="gap: var(--s-2)">
                  <label class="field" style="flex: 1 1 180px">ID shown<span class="req-mark" aria-hidden="true">*</span><select aria-required="true" (change)="idType.set($any($event.target).value)"><option value="">Choose one</option>@for (t of idTypes; track t.key) { <option [value]="t.key" [selected]="idType() === t.key">{{ t.label }}</option> }</select></label>
                  <label class="field" style="flex: 0 1 140px">Last 4 digits<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" inputmode="numeric" pattern="[0-9]{4}" [value]="last4()" (input)="onLast4($any($event.target))" placeholder="9012" autocomplete="off" /></label>
                  @if (last4Trimmed()) { <p class="muted" role="status">Only the last 4 digits were kept. The full ID number is never saved.</p> }
                </div>
              }
              @if (releaseProblem()) { <p class="note bad" id="rel-problem" role="alert">{{ releaseProblem() }}</p> }
            </fieldset>
            @if (r()?.kind === 'tulong') {
              <!-- QA (1 Dec 2026): the payout's form and the amount released, so the resident's record shows the amount. -->
              <div class="wrap" style="gap: var(--s-2)">
                <label class="field" style="flex: 1 1 160px">Given as<select (change)="payForm.set($any($event.target).value)">
                  <option value="" [selected]="!payForm()">As the program gives it</option>
                  @for (f of payForms; track f) { <option [value]="f" [selected]="payForm() === f">{{ f }}</option> }
                </select></label>
                <!-- [attr.value] only fills the box when it opens. [value] wrote into it at every key: going back over 5000.00 dropped the point, and "50" typed next made 500050 (review, 25 Dec 2026). -->
                <label class="field" style="flex: 1 1 160px">Amount released, ₱ (Optional)<input type="number" min="0.01" step="0.01" inputmode="decimal" [attr.value]="payAmount()" (input)="payAmount.set($any($event.target).value)" placeholder="5000.00" [attr.aria-invalid]="payAmountBad() ? 'true' : null" /></label>
              </div>
              @if (payAmountBad()) { <p class="note bad" role="alert">Enter the amount in pesos, more than zero and up to 1,000,000 (for example 5000 or 5000.50), or leave it blank.</p> }
              @if (payForm() === 'Goods' || payForm() === 'Service') { <label class="field">What was given (Optional)<input type="text" maxlength="500" [value]="payWhat()" (input)="payWhat.set($any($event.target).value)" /></label> }
            }
          }
          @default {
            <label class="field">Remarks (Optional)<textarea class="remarks" rows="4" [value]="text()" (input)="text.set($any($event.target).value)"></textarea></label>
          }
        }
        <!-- Kim, 25 Dec 2026: why Release is off, listing only what is still missing. -->
        @if (releaseHint()) { <p class="fill" id="rel-needs">{{ releaseHint() }}</p> }
      </app-confirm-dialog>
    }
    @if (decision(); as dc) {
      <app-action-dialog [kind]="dc.kind" [ctx]="dc.ctx" [resident]="dc.resident" [requirements]="flaggable()" [preselect]="dc.preselect" [askAmount]="dc.kind === 'approve' && keepsAmount()" [busy]="busy()" [error]="decisionError()" [fieldErrors]="decisionFields()" fallbackFocus="n-h" (confirm)="decide($event)" (cancel)="closeDecision()" />
    }
  `,
  styleUrl: '../request-page.css',
  styles: [
    `
      .lines { white-space: pre-line; }
    .fill { margin: 0; font-size: var(--fs-sm); color: var(--gold-800); }
    .upd-list { list-style: none; margin: var(--s-1) 0 0; padding: 0; display: grid; gap: var(--s-0); }
    input[type='radio'] { width: 18px; height: 18px; accent-color: var(--brand); }
    .refund { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--slate); }
    .note { background: var(--brand-50); color: var(--brand-700); } .note.warn, .note.bad { background: var(--rose-50); color: var(--rose); } .note.ok { background: var(--green-50); color: var(--green); }
    .body.wide > .main, .body.wide > .next { flex: 1 1 100%; }
    .body.wide > .next { flex-direction: row; flex-wrap: wrap; align-items: center; } .body.wide > .next h2 { flex: 0 0 auto; margin-right: var(--s-2); }
    .body.wide > .next .claim, .body.wide > .next > .muted { flex: 1 1 18rem; margin: 0; }
    .btn.step { display: inline-flex; align-items: center; gap: var(--s-1); } .btn.step.off { background: var(--slate-50); color: var(--muted); border-color: var(--line); cursor: not-allowed; opacity: 1; }
    .how { display: flex; flex-direction: column; gap: var(--s-2); border: 0; padding: 0; margin: 0; } .how legend { font-size: var(--fs-sm); font-weight: 500; margin-bottom: var(--s-1); } .opt { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); cursor: pointer; }
  `,
  ],
})
export class LiveRequestPage {
  protected readonly statusText = statusText;
  /** DOKYU-TWO-SERVICES: the note on a request whose service is switched off. */
  protected readonly svc = inject(DokyuServiceState);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly access = inject(AccessService);
  private readonly api = inject(ServicesApi);
  private readonly toasts = inject(Toasts);
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id') ?? '')), { initialValue: '' });
  readonly tabKey = toSignal(this.route.paramMap.pipe(map((p) => p.get('tab') ?? 'dokyu')), { initialValue: 'dokyu' });
  /** `?panel=chat` (a chat inbox row) opens the request on its Chat tab. */
  private readonly askedPanel = toSignal((this.route.queryParamMap ?? of(convertToParamMap({}))).pipe(map((q) => q.get('panel') ?? '')), {
    initialValue: '',
  });
  protected readonly r = signal<RequestDetail | null>(null);
  protected readonly error = signal('');
  protected readonly missing = signal('');
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  protected readonly busy = signal(false);
  protected readonly uncertain = signal(false);
  protected readonly uncertainRead = signal(false);
  private generation = 0;
  private readSequence = 0;
  private destroyed = false;
  /** The request and the person the page was last opened for. */
  private shownKey = '';

  /** A fee or a receipt number typed under Payment that isn't saved yet. */
  private typedPayment() {
    const p = this.r()?.payment;
    return !!p && !p.paid && !this.uncertain() && (this.changingFee() || !!(p.needs_fee ? this.amount() : this.orNumber()).trim());
  }

  private currentContext() {
    const generation = this.generation,
      id = this.id(),
      tab = this.tabKey(),
      actor = this.access.signedIn(),
      person = this.access.current();
    return () =>
      !this.destroyed &&
      generation === this.generation &&
      id === this.id() &&
      tab === this.tabKey() &&
      actor === this.access.signedIn() &&
      person === this.access.current();
  }
  protected reviewUncertain() {
    if (this.uncertainRead() && this.r() && !this.busy()) {
      this.uncertain.set(false);
      this.uncertainRead.set(false);
      this.step.set(null);
      this.problem.set('Current state reviewed. Any later action is a new deliberate action, not a retry of the earlier transition.');
    }
  }
  protected readonly panel = signal<Panel>('details');
  /** True from opening a request until it was read once. */
  private firstRead = true;
  protected readonly step = signal<Step | null>(null);
  protected readonly text = signal('');
  protected readonly releasedTo = signal('');
  protected readonly code = signal('');
  protected readonly idChecked = signal(false);
  protected readonly idType = signal('');
  protected readonly last4 = signal('');
  protected readonly idTypes = RELEASE_ID_TYPES;
  /** QA (1 Dec 2026): a wrong or expired claim code (or a full ID number) is said beside the field, not only at the top. */
  protected readonly releaseProblem = signal('');
  /** QA (1 Dec 2026): a Tulong payout's form (the programme's own when blank), amount in pesos and what was given. */
  protected readonly payForms = ['Cash', 'Goods', 'Service'] as const;
  protected readonly payForm = signal<'' | 'Cash' | 'Goods' | 'Service'>('');
  protected readonly payAmount = signal('');
  protected readonly payWhat = signal('');
  /** The amount in centavos, null when blank, NaN when it is not a positive peso amount. */
  protected readonly payCentavos = computed(() => typedCentavos(this.payAmount()));
  protected readonly payAmountBad = computed(() => Number.isNaN(this.payCentavos()));
  protected readonly amount = signal('');
  /** The fee as typed, in centavos (PAY-03: centavos are kept, never rounded). At least one peso. */
  private readonly feeCentavos = computed(() => typedCentavos(this.amount()));
  protected readonly feeOk = computed(() => (this.feeCentavos() ?? 0) >= 100);
  protected readonly feeBad = computed(() => this.feeCentavos() !== null && !this.feeOk());
  /** The fee box opened again to correct a fee already set (PAY-16). */
  protected readonly changingFee = signal(false);
  protected readonly method = signal<'Onsite' | 'GCash' | 'Maya'>('Onsite');
  protected readonly methods = ['Onsite', 'GCash', 'Maya'] as const;
  /** The Official Receipt no. of a counter payment (Kim, 25 Dec 2026). */
  protected readonly orNumber = signal('');
  /** Said beside the field when the number is already on another payment (409 OR_NUMBER_USED). */
  protected readonly orProblem = signal('');
  protected readonly orOk = computed(() => orNumberOk(this.orNumber()));
  protected readonly OR_NUMBER = OR_NUMBER;
  protected readonly OR_HINT = OR_HINT;
  /** Tulong: the approver may enter an amount, but only when the server keeps it (an older one drops it without a word). */
  protected readonly keepsAmount = computed(() => {
    const d = this.r();
    return d?.kind === 'tulong' && d.request?.amount_approved_centavos !== undefined;
  });
  /** Tulong: the amount approved, as text ('' for none, and on a server that does not send it). */
  protected readonly amountApproved = computed(() => {
    const d = this.r(),
      c = d?.request?.amount_approved_centavos;
    return d?.kind === 'tulong' && typeof c === 'number' ? d.request?.amount_approved || peso(c) : '';
  });
  /** What was really released (server from 25 Dec 2026); '' until then, and on a server that does not send it. */
  protected readonly amountReleased = computed(() => {
    const x = this.released(),
      c = x?.amount_released_centavos;
    return typeof c === 'number' ? x?.amount_released || peso(c) : '';
  });
  /** What the release gave, for its line in History; '' when the server does not say, or the line already does. */
  protected releasedLine(h: HistoryEntry) {
    const amt = this.amountReleased();
    return h.status === 'Released' && amt && !h.remarks?.includes(amt) ? 'Amount released: ' + amt : '';
  }
  protected readonly releasedAs = computed(() => this.released()?.released_as || '');
  private readonly released = computed<Released | null>(() => {
    const d = this.r();
    if (d?.kind !== 'tulong') return null;
    const inner = d.request as Released | undefined;
    return {
      amount_released_centavos: d.amount_released_centavos ?? inner?.amount_released_centavos,
      amount_released: d.amount_released ?? inner?.amount_released,
      released_as: d.released_as ?? inner?.released_as,
    };
  });
  /** The contact details typed for this application, which can differ from the resident's profile. */
  protected readonly contactLine = computed(() => {
    const c = this.r()?.contact;
    return c
      ? [c.name, c.barangay && 'Brgy. ' + c.barangay, c.purok && (/purok/i.test(c.purok) ? c.purok : 'Purok ' + c.purok), c.mobile, c.email]
          .filter(Boolean)
          .join(' · ')
      : '';
  });
  protected readonly CLOSED = CLOSED;
  /** QA (1 Dec): the catalogue's sample mark stays beside the fee, never inside the button label. */
  protected readonly sampleOnce = sampleOnce;
  protected readonly withoutSampleNote = withoutSampleNote;
  protected readonly hasSampleNote = hasSampleNote;

  constructor() {
    void this.svc.load();
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.generation++;
      this.readSequence++;
    });
    effect(() => {
      const key = [this.tabKey(), this.id(), this.access.signedIn()?.id].join('/');
      this.access.current();
      untracked(() => {
        // The person's access was changed while they had this same request open: what was open closes, so it is said why.
        const same = key === this.shownKey,
          closed = !same
            ? ''
            : this.busy()
              ? 'Your access was changed while this was being saved. Check the status and the history here to see if it went through.'
              : this.decision() || this.step()
                ? 'Your access was changed just now, so the step you had open was closed and nothing was sent. What you can do now is shown on this page.'
                : this.typedPayment()
                  ? 'Your access was changed just now, so what you typed under Payment was cleared. It wasn’t saved. What you can do now is shown on this page.'
                  : '';
        this.shownKey = key;
        this.generation++;
        this.busy.set(false);
        this.uncertain.set(false);
        this.uncertainRead.set(false);
        this.text.set('');
        this.code.set('');
        this.releasedTo.set('');
        this.idType.set('');
        this.last4.set('');
        this.last4Trimmed.set(false);
        this.idChecked.set(false);
        this.amount.set('');
        this.changingFee.set(false);
        this.orNumber.set('');
        this.orProblem.set('');
        this.panel.set(this.askedPanel() === 'chat' ? 'chat' : 'details');
        this.firstRead = true;
        this.cashierRefused.set(false);
        this.conflict.set('');
        this.changed.set([]);
        this.changedKeys.set(new Set());
        this.r.set(null);
        this.notice.set('');
        this.problem.set(closed);
        this.step.set(null);
        this.closeDecision();
        void this.load();
      });
    });
  }

  async load() {
    const current = this.currentContext(),
      sequence = ++this.readSequence;
    this.r.set(null);
    this.step.set(null);
    this.uncertainRead.set(false);
    this.error.set('');
    this.missing.set('');
    const person = this.access.current(),
      tab = this.tabKey();
    if (
      !this.access.signedIn() ||
      !['dokyu', 'tulong'].includes(tab) ||
      !canOpenSub(person, tab, tab === 'tulong' ? 'applications' : 'request-queue')
    ) {
      this.missing.set('Your current access does not include this request queue.');
      return null;
    }
    try {
      const d = await this.api.request(this.id());
      if (!current() || sequence !== this.readSequence) return null;
      const me = this.access.current();
      // PAY-01: a cashier takes any fee in their scope, so a request the server opens for them is not hidden by its item.
      const collects = d.payment.required && canRecordPayment(me, { handledBy: d.handled_by, barangay: d.barangay });
      if (!(collects || can(me, d.kind, d.item, 'View'))) {
        this.missing.set('Your current access does not include this request item.');
        return null;
      }
      // A link under the other section (an assistance application opened as a document request) leads on to the right one.
      if (d.kind !== tab) {
        void this.router.navigate(['/requests', d.kind, this.id()], { queryParamsHandling: 'preserve', replaceUrl: true });
        return null;
      }
      this.r.set(d);
      // 27 Dec 2026: Decide leads here, so why the resident asks again is open beside Grant and Deny. Only on opening, never on a re-read.
      if (this.firstRead && d.appeal?.state === 'open' && this.panel() === 'details') this.panel.set('appeal');
      this.firstRead = false;
      if (this.uncertain()) this.uncertainRead.set(true);
      return d;
    } catch (e) {
      if (!current() || sequence !== this.readSequence) return null;
      if (e instanceof ApiError && (e.status === 404 || e.code === 'OUT_OF_SCOPE' || e.code === 'NO_ACCESS'))
        this.missing.set('It may have been deleted, or be outside your barangays or items, or the reference may be wrong.');
      // E2E2-15: another office's request (403 MISSING_ACTION on View) is an access boundary, not a failed action.
      else if (e instanceof ApiError && e.status === 403) this.missing.set(requestAccessText(e));
      else this.error.set(describeError(e));
      return null;
    }
  }

  protected readonly queueUrl = computed(() => (this.tabKey() === 'tulong' ? '/tulong/applications' : '/dokyu/request-queue'));
  protected readonly queueLabel = computed(() => (this.tabKey() === 'tulong' ? 'Applications' : 'Request queue'));
  protected readonly tabIcon = computed(() => tabByKey(this.tabKey())?.icon ?? 'doc');
  protected readonly panels = computed(() => {
    const d = this.r();
    const out: { key: Panel; label: string; count?: string }[] = [
      { key: 'details', label: 'Details' },
      // Imports QA (24 Nov 2026): an imported past record has no requirements to collect, so no "0/2" count.
      {
        key: 'requirements',
        label: 'Requirements',
        count: d?.requirements.length && d.source !== 'Imported' ? receivedCount(d.requirements) : '',
      },
    ];
    if (d?.payment.required) out.push({ key: 'payment', label: 'Payment' });
    if (d?.appeal) out.push({ key: 'appeal', label: 'Appeal' });
    out.push({ key: 'history', label: 'History' });
    // FE-12: the conversation with the resident, for anyone who can open this request.
    if (d && canReadChat(this.access.current(), d.kind, d.item)) out.push({ key: 'chat', label: 'Chat' });
    return out;
  });
  protected readonly mineClaim = computed(() => {
    const d = this.r();
    return !!d?.claimed_by_name && d.claimed_by_name === this.access.current()?.name;
  });
  /** The requirements list's rows. A requirement whose flag was resolved (the resident sent a new file) reads Replaced. */
  protected readonly reqRows = computed<ReqRow[]>(() => {
    const d = this.r();
    if (!d) return [];
    const replaced = resolvedFlags(d);
    return d.requirements.map((q) => ({
      label: q.label,
      optional: !q.mandatory,
      received: q.received,
      state: reqState(q.received, !!q.flag, replaced.has(q.label)),
      reason: q.flag?.reason ?? '',
      fileIds: q.file_ids ?? [],
      answer: q.answer,
    }));
  });
  /** Under the list: how ticking works while it applies, otherwise why it does not. */
  protected readonly tickNote = computed(() => {
    const d = this.r();
    if (!d?.requirements.length) return '';
    if (this.canTick()) return TICK_NOTE;
    return CLOSED.has(d.status) || !TICKABLE.has(d.status)
      ? 'Requirements are ticked while the request is being checked.'
      : 'Your access does not include ticking requirements here.';
  });
  /**
   * Claiming a request, ticking its requirements and sending a new claim code all need Process on its item. An older
   * server's `can_work` leaves that out, so someone who can only view got buttons that were refused (review, 25 Dec 2026).
   */
  protected readonly canWork = computed(() => {
    const d = this.r();
    const me = this.access.current();
    return !!d && !!me && d.can_work && can(me, d.kind, d.item, 'Process');
  });
  /** Ticking needs Process on the item, which the server reports as a working "Flag a requirement" step. */
  protected readonly canTick = computed(() => {
    const d = this.r();
    return !!d && this.canWork() && TICKABLE.has(d.status) && !d.wrong_level && !d.missing_actions.includes('Process');
  });
  /**
   * How an unpaid fee gets paid, for everyone who cannot record it: the resident's GCash or Maya payment goes through in
   * the app; a counter payment is taken by the cashier the fee belongs to (the server's cashier rule, E2E2-02).
   */
  protected readonly cashierText = computed(() => {
    const d = this.r();
    const m = d?.payment.method;
    if (m === 'GCash' || m === 'Maya')
      return 'The resident chose ' + m + '. It shows as paid here once their ' + m + ' payment goes through in the app.';
    return d?.handled_by === 'barangay'
      ? "The Barangay Treasurer, or the Municipal Treasurer's Office, records this payment at the counter."
      : "The Municipal Treasurer's Office records this payment at the counter.";
  });
  /** BE-11: a refund due links to Transactions only for someone who can open it. */
  protected readonly canOpenTransactions = computed(() => {
    const me = this.access.current();
    return !!me && canOpenSub(me, 'payments', 'transactions');
  });
  /** The Payment tab's status line, by how the resident chose to pay; a closed request is not waiting for money. */
  protected readonly payStatus = computed(() => {
    const d = this.r();
    if (!d) return '';
    const p = d.payment;
    if (p.refund_due && UNDELIVERED.has(d.status)) return 'Paid, then the request was ' + d.status.toLowerCase();
    const back = d.request?.refund;
    if (back?.state === 'refunded' && (p.paid || CLOSED.has(d.status)))
      return 'Refunded ' + back.amount + (p.reference ? ' · ' + p.reference : '');
    if (p.paid)
      return (
        (this.paidTwice() ? 'Paid twice · ' : 'Paid · ') +
        (p.method || '') +
        (p.reference ? ' · ' + p.reference : '') +
        (p.or_number ? ' · Official Receipt no. ' + p.or_number : '') +
        (back?.state === 'partial' ? ' · ' + back.amount + ' refunded' : '')
      );
    if (CLOSED.has(d.status)) return 'Not paid · the request is ' + d.status.toLowerCase();
    if (p.method === 'GCash' || p.method === 'Maya') return 'Not yet paid · by ' + p.method + ' in the app';
    if (p.method === 'Onsite') return 'Not yet paid · to be paid at the counter' + (p.reference ? ' (' + p.reference + ')' : '');
    return 'Not yet paid';
  });
  /** Who gives the money back. The server names it only once the request closed. */
  protected readonly refundOffice = computed(() => {
    const d = this.r();
    const own = d?.handled_by === 'barangay' ? 'Barangay ' + d.barangay + " Treasurer's Office" : "Municipal Treasurer's Office";
    return d?.request?.refund?.office || d?.request?.other_refund?.office || own;
  });
  /** The fee as it stands, in centavos; null when it is not a set amount. */
  private readonly feeNow = computed(() => {
    const d = this.r();
    return d?.request?.fee_centavos ?? typedCentavos(withoutSampleNote(d?.payment.fee).replace(/[₱,\s]/g, '')) ?? null;
  });
  /** PAY-04: the current fee is paid, and another payment of the same amount is due back. An old amount is not "twice". */
  protected readonly paidTwice = computed(() => {
    const d = this.r();
    const other = d?.request?.other_refund;
    return !!d?.payment.refund_due && d.payment.paid && other?.state === 'due' && other.amount_centavos === this.feeNow();
  });
  /** Why money is due back. Unpaid and still open: "does not cover" only when the amount owed is known to be below the fee. */
  protected readonly refundWhy = computed(() => {
    const d = this.r();
    if (!d || UNDELIVERED.has(d.status)) return 'The resident paid before the request closed.';
    if (d.payment.paid) return 'Another payment already pays the current fee.';
    const owed = d.request?.refund?.amount_centavos;
    const fee = this.feeNow();
    return owed && fee && owed < fee
      ? 'The earlier payment does not cover the current fee.'
      : 'The resident is owed the money of an earlier payment.';
  });
  /**
   * Setting an assessed fee is office work (Process on the item, at the request's level), not cashiering. It can be
   * corrected until it is paid (PAY-16); a service's fixed fee cannot (409 FEE_FIXED).
   */
  protected readonly canSetFee = computed(() => {
    const d = this.r();
    const me = this.access.current();
    return (
      !!d &&
      !!me &&
      d.payment.required &&
      (d.payment.needs_fee || !!d.request?.fee_assessed) &&
      !d.payment.paid &&
      !CLOSED.has(d.status) &&
      !d.wrong_level &&
      can(me, d.kind, d.item, 'Process')
    );
  });
  protected readonly canPay = computed(() => {
    const d = this.r();
    const me = this.access.current();
    // Onsite requests arrive unpaid; the Treasurer's office records the payment (the server's cashier rule, E2E2-02).
    return (
      !!d &&
      !!me &&
      d.payment.required &&
      !d.payment.paid &&
      !CLOSED.has(d.status) &&
      !this.cashierRefused() &&
      canRecordPayment(me, { handledBy: d.handled_by, barangay: d.barangay })
    );
  });
  /** The server said no (403 CASHIER_ROLE_REQUIRED): hide the counter action for this person. */
  protected readonly cashierRefused = signal(false);

  protected readonly form = computed<Form>(() => {
    const s = this.step();
    const d = this.r();
    if (!s || !d) return 'plain';
    if (d.status === 'Rejected' && s.to === 'Under Review') return 'appeal';
    if (s.to === 'Released') return 'release';
    return 'plain';
  });
  /** The release form's fields still missing, by their labels; empty when it can be sent. */
  private readonly releaseMissing = computed(() => [
    ...(this.releasedTo().trim().length >= 3 ? [] : ['Released to']),
    ...(this.idChecked()
      ? [...(this.idType() ? [] : ['ID shown']), ...(/^\d{4}$/.test(this.last4().trim()) ? [] : ['Last 4 digits'])]
      : this.code().replace(/[^a-z0-9]/gi, '').length >= 8
        ? []
        : ['Claim code']),
    ...(this.payAmountBad() ? ['a valid Amount released'] : []),
  ]);
  /** The line under a grey Release button (Kim, 25 Dec 2026). */
  protected readonly releaseHint = computed(() => (this.form() === 'release' ? releaseNeeds(this.releaseMissing()) : ''));
  /** The server's minimums, so the button only lights up for a move the server will take. */
  protected readonly ready = computed(() => {
    const t = this.text().trim().length;
    switch (this.form()) {
      case 'appeal':
        return t >= 10;
      case 'release':
        return !this.releaseMissing().length;
      default:
        return true;
    }
  });

  /** The question of the step's pop-up: "Start verification?". */
  protected stepTitle(s: Step) {
    return s.label + (this.form() === 'release' ? ' to the resident?' : '?');
  }
  /** What taking the step does, in one line. */
  protected stepSays(s: Step) {
    const d = this.r();
    return (
      (d?.reference_no ?? 'It') +
      (d?.applicant_name ? ' of ' + d.applicant_name : '') +
      ' moves to ' +
      statusText(s.to) +
      '. The resident sees this in the app.'
    );
  }

  protected choose(s: Step) {
    if (this.busy() || this.uncertain() || !s.allowed || s.blocked) return;
    if (this.decisionOf(s)) return this.openDecision(s);
    this.notice.set('');
    this.problem.set('');
    this.text.set('');
    this.code.set('');
    this.idChecked.set(false);
    this.idType.set('');
    this.last4.set('');
    this.last4Trimmed.set(false);
    this.releaseProblem.set('');
    this.payForm.set('');
    // A Tulong release starts from the amount approved, if any; what was actually given can still be typed over it.
    const approved = this.r()?.kind === 'tulong' ? this.r()?.request?.amount_approved_centavos : null;
    this.payAmount.set(typeof approved === 'number' && approved > 0 ? (approved / 100).toFixed(2) : '');
    this.payWhat.set('');
    this.releasedTo.set(this.r()?.applicant_name ?? '');
    this.step.set(s);
  }

  protected async submit() {
    const s = this.step();
    const d = this.r();
    if (!s || !d || this.busy() || this.uncertain() || !s.allowed || s.blocked || !this.ready()) return;
    if (!can(this.access.current(), d.kind, d.item, s.action)) return this.problem.set(STEP_GONE);
    const current = this.currentContext();
    const t = this.text().trim();
    const body: Transition = { to: s.to, version: d.version };
    switch (this.form()) {
      case 'appeal':
        body.grounds = t;
        break;
      case 'release':
        body.released_to = this.releasedTo().trim();
        // v1.1.3: the ID type and only its last 4 digits (the server stores nothing more).
        if (this.idChecked()) {
          body.id_type = this.idType();
          body.last4 = this.last4().trim();
        } else body.claim_code = this.code().trim();
        if (d.kind === 'tulong') {
          const form = this.payForm(),
            amount = this.payCentavos(),
            what = this.payWhat().trim();
          if (form || amount !== null || what)
            body.payout = {
              ...(form ? { form } : {}),
              ...(amount !== null ? { amount_centavos: amount } : {}),
              ...(what && form !== 'Cash' ? { description: what } : {}),
            };
        }
        break;
      default:
        if (t) body.remarks = t;
    }
    this.releaseProblem.set('');
    const out = await this.write(() => this.api.transition(d.id, body, current), stepDone(s.label, s.to), false, true);
    // QA (1 Dec 2026): a refused claim code or ID is said beside the field (the release form stays open), once.
    if (out && !out.ok && this.form() === 'release' && out.error instanceof ApiError && RELEASE_FIELD_CODES.has(out.error.code)) {
      this.releaseProblem.set(this.problem());
      this.problem.set('');
    }
  }

  protected tick(label: string, received: boolean) {
    const d = this.r();
    if (d) void this.write(() => this.api.receive(d.id, label, received), '', true);
  }
  protected claim(on: boolean) {
    const d = this.r();
    if (d)
      void this.write(
        () => (on ? this.api.claim(d.id) : this.api.unclaim(d.id)),
        on ? 'You claimed this request.' : 'You stopped working on this request.',
        true,
      );
  }
  protected changeFee() {
    // The fee as it stands, to correct ("₱121.00" → 121.00).
    this.amount.set(withoutSampleNote(this.r()?.payment.fee).replace(/[₱,\s]/g, ''));
    this.changingFee.set(true);
  }
  protected async setFee() {
    const d = this.r(),
      c = this.feeCentavos();
    if (!d || !c || !this.feeOk()) return;
    const out = await this.write(
      () => this.api.assessFee(d.id, c / 100),
      (d.payment.needs_fee ? 'Fee set.' : 'Fee changed.') + ' The resident sees it in the app.',
      true,
    );
    if (out?.ok) this.changingFee.set(false);
    // A server from before 25 Dec 2026 takes whole pesos only.
    else if (out && out.error instanceof ApiError && out.error.code === 'VALIDATION_FAILED' && c % 100)
      this.problem.set('Centavos cannot be saved yet. Enter the fee in whole pesos.');
  }
  protected async pay() {
    const d = this.r();
    const onsite = this.method() === 'Onsite';
    if (!d || (onsite && !this.orOk())) return;
    this.orProblem.set('');
    const out = await this.write(
      () => (onsite ? this.api.pay(d.id, 'Onsite', this.orNumber().trim()) : this.api.pay(d.id, this.method())),
      onsite ? "Payment recorded at the counter. The resident's receipt was issued." : 'Test payment recorded. A receipt was issued.',
      true,
    );
    const used = out && !out.ok ? orUsedText(out.error) : '';
    if (used) {
      this.orProblem.set(used);
      this.problem.set('');
    }
  }
  /** E2E2-14: a new claim code replaces the resident's current one, so it is asked once before it is sent. */
  protected readonly confirmReissue = signal(false);
  protected reissue() {
    const d = this.r();
    this.confirmReissue.set(false);
    if (d)
      void this.write(
        () => this.api.reissueClaimCode(d.id),
        'A new claim code was sent to the resident. The old one no longer works.',
        true,
      );
  }

  /** Yellow warning after a 409 VERSION_CONFLICT (STALE before v1.1.5) on a request write, and what changed. */
  protected readonly conflict = signal('');
  protected readonly changed = signal<string[]>([]);
  protected readonly changedKeys = signal(new Set<string>());

  /** Runs a write; on success shows its reply, on a conflict reloads and says so, otherwise explains the error. */
  private async write(
    run: () => Promise<RequestDetail>,
    done: string,
    keepStep = false,
    transition = false,
  ): Promise<{ ok: true } | { ok: false; error: unknown } | null> {
    if (this.busy() || this.uncertain() || !this.r()) return null;
    const current = this.currentContext(),
      sequence = ++this.readSequence;
    this.busy.set(true);
    this.notice.set('');
    this.problem.set('');
    this.conflict.set('');
    this.changed.set([]);
    this.changedKeys.set(new Set());
    const before = this.r();
    try {
      const d = await run();
      if (!current() || sequence !== this.readSequence) return null;
      this.r.set(d);
      if (!keepStep) this.step.set(null);
      this.notice.set(done);
      // Owner, 26 Nov 2026: a toast too. A move names the request and the status the server now gives it.
      if (transition)
        this.toasts.success(
          (d.kind === 'tulong' ? 'Application ' : 'Request ') + d.reference_no + ' moved to ' + statusText(d.status) + '.',
        );
      else if (done) this.toasts.success(done);
      return { ok: true };
    } catch (e) {
      if (!current() || sequence !== this.readSequence) return null;
      // E2E2-03: a refused action (not the cashier, wrong level, a missing action) keeps the request on screen and says why.
      // Only a lost session, or the record itself falling out of the person's access, clears the page.
      if (e instanceof ApiError && (e.status === 401 || (e.status === 403 && RECORD_LOST.has(e.code)))) {
        this.r.set(null);
        this.step.set(null);
        this.missing.set(requestError(e));
        return { ok: false, error: e };
      }
      if (e instanceof ApiError && e.status === 403) {
        if (e.code === 'CASHIER_ROLE_REQUIRED') this.cashierRefused.set(true);
        this.step.set(null);
        this.problem.set(requestError(e));
        return { ok: false, error: e };
      }
      if (transition && (!(e instanceof ApiError) || e.status === 0 || e.status >= 500)) {
        this.uncertain.set(true);
        this.uncertainRead.set(false);
        this.step.set(null);
        this.problem.set(
          'The transition outcome is unknown. No automatic retry was sent. Read the current request and review its history.',
        );
        return { ok: false, error: e };
      }
      if (isConflict(e)) {
        // v1.1.5: 409 VERSION_CONFLICT (details.legacy_code STALE until 1.2.0). Reload and show what moved, in yellow.
        this.step.set(null);
        await this.load();
        if (!current()) return null;
        const diff = requestChanges(before, this.r());
        this.changed.set(diff.map((x) => x.text));
        this.changedKeys.set(new Set(diff.map((x) => x.key)));
        this.conflict.set(requestError(e));
      } else {
        if (e instanceof ApiError && e.code === 'CASHIER_ROLE_REQUIRED') this.cashierRefused.set(true);
        this.problem.set(requestError(e));
        if (e instanceof ApiError && MOVED_ON.has(e.code)) {
          this.step.set(null);
          await this.load();
        }
      }
      return { ok: false, error: e };
    } finally {
      if (current()) this.busy.set(false);
    }
  }

  /** FE-13: Approve, Reject, Flag a requirement and the appeal decisions are confirmed in a dialog first. */
  protected readonly decision = signal<Decision | null>(null);
  protected readonly decisionError = signal('');
  protected readonly decisionFields = signal<FieldErrors>({});
  protected readonly flaggable = computed(() =>
    (this.r()?.requirements ?? [])
      .filter((q) => !doneByOffice(q.label, q.file_ids ?? [], q.answer))
      .map((q) => ({ label: q.label, flagged: !!q.flag, typed: q.answer === 'text' })),
  );
  /** The server's "Flag a requirement" step when this person can take it now: the Requirements tab offers it per requirement. */
  protected readonly flagStep = computed(
    () => this.r()?.steps.find((s) => this.decisionOf(s) === 'flag' && s.allowed && !s.blocked) ?? null,
  );

  /** The latest rejection took an approval back (Kim, 28 Dec 2026). */
  protected readonly withdrawn = computed(() => wasWithdrawn(this.r()?.history ?? []));
  protected readonly isWithdrawal = isWithdrawal;

  /** Which decision a server step is, or null for a step without one (verification, release, recording an appeal). */
  protected decisionOf(s: Step): DecisionKind | null {
    const d = this.r();
    if (!d) return null;
    if (d.appeal?.state === 'open') return s.to === 'Under Verification' ? 'grant' : s.to === 'Rejected' ? 'deny' : null;
    if (s.to === 'Approved') return 'approve';
    // By the request's status, so an older server's "Reject" on an approved request still withdraws.
    if (s.to === 'Rejected') return ['Approved', 'Mark to Release'].includes(d.status) ? 'withdraw' : 'reject';
    if (s.to === 'Under Review' && d.status !== 'Rejected') return 'flag';
    return null;
  }
  /** The step as the request now offers it, while this person can still take it. */
  private offered(step: Step): Step | null {
    return this.r()?.steps.find((x) => x.to === step.to && x.label === step.label && x.allowed && !x.blocked) ?? null;
  }
  protected openDecision(s: Step, preselect = '') {
    const d = this.r();
    const kind = this.decisionOf(s);
    if (!d || !kind || this.busy() || this.uncertain() || !this.offered(s)) return;
    this.notice.set('');
    this.problem.set('');
    this.step.set(null);
    this.decisionError.set('');
    this.decisionFields.set({});
    this.decision.set({
      kind,
      step: s,
      preselect,
      ctx: {
        program: d.type_name,
        reference: d.reference_no,
        noun: d.kind === 'tulong' ? 'application' : 'request',
        days: APPEAL_DAYS,
        appealUsed: !!d.appeal,
      },
      resident: d.applicant_name,
    });
  }
  protected closeDecision() {
    if (this.busy() && this.decision()) return;
    this.decision.set(null);
    this.decisionError.set('');
    this.decisionFields.set({});
  }

  /** Sends the confirmed decision with the text as the staff member left it; the dialog stays open on an error it can show. */
  protected async decide(v: DecisionValues) {
    const c = this.decision();
    const d = this.r();
    if (!c || !d || this.busy() || this.uncertain()) return;
    const s = this.offered(c.step);
    if (!s || !can(this.access.current(), d.kind, d.item, s.action)) {
      this.closeDecision();
      return this.problem.set(STEP_GONE);
    }
    const body: Transition = { to: s.to, version: d.version };
    switch (c.kind) {
      case 'approve':
        if (v.text) body.remarks = v.text;
        if (d.kind === 'tulong' && v.amountCentavos) body.amount_approved_centavos = v.amountCentavos;
        break;
      case 'reject':
      case 'withdraw':
        body.reason = v.text;
        if (v.guidance) body.guidance = v.guidance;
        break;
      case 'flag':
        body.requirement = v.requirement;
        body.reason = v.text;
        break;
      default:
        body.reason = v.text;
    }
    this.decisionError.set('');
    this.decisionFields.set({});
    const current = this.currentContext();
    const res = await this.write(
      () => this.api.transition(d.id, body, current),
      stepDone(c.kind === 'withdraw' ? WITHDRAW_LABEL : s.label, s.to),
      true,
      true,
    );
    if (!res || !current() || this.decision() !== c) return;
    if (res.ok) return this.closeDecision();
    // Lost session, an unknown outcome, or a step that is gone: the page says why, as before.
    if (!this.r() || this.uncertain() || !this.offered(c.step)) return this.closeDecision();
    const said = decisionErrors(res.error, c.kind, requestError);
    this.problem.set('');
    this.decisionError.set(said.message);
    this.decisionFields.set(said.fields);
  }

  /** The steps this person can take, now or once what blocks them is done. */
  protected readonly openSteps = computed(() => (this.r()?.steps ?? []).filter((s) => s.allowed));
  /** Who takes the steps this person can't, from the steps the server locked and the request's own office. */
  protected readonly lockedLine = computed(() => {
    const d = this.r();
    return d ? whoDoesIt(d.steps, { tab: d.kind, item: d.item, office: d.request?.office, handledBy: d.handled_by }) : '';
  });

  /**
   * Exactly four digits: the LAST four (E2E2-11). A typed or pasted full ID number keeps its last four digits, never its
   * first four, and the person is told; anything that is not a digit is dropped. There is no maxlength, because the
   * browser would cut a paste to its first four characters before this runs.
   */
  protected readonly last4Trimmed = signal(false);
  protected onLast4(el: HTMLInputElement) {
    const digits = el.value.replace(/\D/g, '');
    const v = digits.slice(-4);
    this.last4Trimmed.set(digits.length > 4);
    if (el.value !== v) el.value = v;
    this.last4.set(v);
  }

  /** The form's own Purpose answer already says the same thing: show it once. */
  protected readonly purposeInAnswers = computed(() => {
    const d = this.r();
    const p = (d?.request?.purpose ?? '').trim().toLowerCase();
    return !!p && (d?.answers ?? []).some((a) => this.answer(a.value).trim().toLowerCase() === p);
  });

  protected date = fmtDate;
  protected when = dateTime;
  protected day = fmtDate;
  protected human = humanDates;
  protected tone = toneOf;
  protected answer(v: unknown): string {
    if (v === null || v === undefined || v === '') return 'Not answered';
    if (Array.isArray(v)) return v.join(', ');
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    const s = String(v);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? fmtDate(s) : s;
  }
}
