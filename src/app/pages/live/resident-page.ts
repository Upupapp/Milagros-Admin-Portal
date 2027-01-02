import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { typedWork } from '../../core/typed-work';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { optionLabel } from '../../core/display-text';
import { ApiError, FieldLabels, describeError } from '../../core/api-client';
import { BARANGAYS, barangayName } from '../../core/barangays';
import { ResidentRequestsCard } from './resident-requests';
import {
  CIVIL_STATUS,
  CLASSES,
  EDUCATION,
  FOUR_PS_LABEL,
  FOUR_PS_SECTOR,
  QueueRow,
  REGISTRY_NUMBERS,
  Submission,
  ResidentDetail,
  ResidentIdCard,
  ResidentPatch,
  ResidentsApi,
  SEX,
  fourPsSince,
  fourPsText,
  historyLabel,
  mobileSourceLabel,
  phMobile,
  registryNo,
  revokedApart,
  verificationDecidedOn,
  verificationLabel,
} from '../../core/residents-api';
import { Icon, initials } from '../../core/ui';
import { FourPsSince } from '../../shared/four-ps-since';
import { NotHere } from '../not-here';
import { ConfirmDialog } from './live-bits';
import { InfoTip } from '../info-tip';
import { Pager, pageOf } from '../pager';
import { RingGauge } from '../overview/charts';
import { Toasts } from '../../core/toast';
import { fmtDate } from '../../core/dates';
import { toneOf } from '../../core/status';
import { BackLink } from '../back-link';
import { WhoCanNote } from './who-can';

type Mode = 'view' | 'correct' | 'mobile' | 'unmobile' | 'transfer' | 'revoke';
/** The latest verification, with every attempt for History. */
type Latest = { submission: QueueRow; attempts: Submission[] };
/** The server's own "there is none" (404) or "not for this person" (403). Any other failure: nobody knows whether there is one. */
const noneHere = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 403);
/** FE-30: the mobile number form names its one field when the server refuses it. */
const MOBILE_LABELS: FieldLabels = { '/mobile': 'Mobile number' };
/** FE-31: Remove number names its reason field when the server refuses it. */
const REMOVE_LABELS: FieldLabels = { '/reason': 'Reason for removing the number' };
/** Correct details names a refused registry number by its label. */
const CORRECT_LABELS: FieldLabels = { '/rsbsa_no': 'RSBSA number', '/fishr_no': 'FishR number', '/four_ps_since': FOUR_PS_LABEL };
/** How a sent key reads in "Saved. Changed: …"; the record keeps the registry numbers in camelCase. */
const SAVED_WORDS: Record<string, string> = {
  classes: 'sectors',
  rsbsa_no: 'RSBSA number',
  fishr_no: 'FishR number',
  four_ps_since: FOUR_PS_LABEL,
};
const RECORD_KEY: Record<string, string> = { rsbsa_no: 'rsbsaNo', fishr_no: 'fishrNo', four_ps_since: 'fourPsSince' };
/** The parts of the mobile app's Resident profile (its section titles) that the profile's percentage is made of. */
const PROFILE_PARTS: Record<string, string> = {
  personal: 'Personal information',
  family: 'Family information',
  household: 'Household information',
};
/** Filled as the profile's percentage counts it (Milagros-Backend residents/profile.ts): not blank and not "—". */
const recorded = (v: unknown) => v !== null && v !== undefined && String(v).trim() !== '' && String(v).trim() !== '—';
type Form = Omit<ResidentPatch, 'expected_version'>;
type Change = NonNullable<ResidentDetail['history']>[number];
type Tab = 'overview' | 'requests' | 'history';
/** A row of the walk-in details sheet; `add` names the field Add opens, when the person may fill it in. */
type SheetRow = { label: string; value: string; add: string | null; tag: string; tone: string };
/** What a change was about, for the Latest changes bar: household, sectors or the resident's own details. */
const KINDS = {
  household: { label: 'Household', color: 'var(--brand)' },
  personal: { label: 'Personal', color: 'var(--slate)' },
  sectors: { label: 'Sectors', color: 'var(--gold-600)' },
  verification: { label: 'Verification', color: 'var(--processing)' },
} as const;
const SECTOR_FIELDS = ['classes', 'is_farmer', 'is_fisherfolk', 'rsbsa_no', 'fishr_no', 'four_ps_since'];
function kindOf(h: Change): keyof typeof KINDS {
  if (h['kind'] === 'verification') return 'verification';
  const field = typeof h['field'] === 'string' ? (h['field'] as string) : '',
    what = (h.what ?? '').toLowerCase();
  if (field.startsWith('household.') || field.startsWith('family_member.') || what.startsWith('household')) return 'household';
  if (SECTOR_FIELDS.includes(field) || /sector|rsbsa|fishr|4ps/.test(what)) return 'sectors';
  return 'personal';
}

/** "Verification approved", "More information asked", …: what an attempt's decision did, by its label. */
const DECISION_WORDS: Record<string, string> = {
  Approved: 'Verification approved',
  Rejected: 'Verification rejected',
  Revoked: 'Verification revoked',
  'Info requested': 'More information asked',
};
/**
 * E2E 11 Dec 2026: History listed only profile changes (the server's `history`), so a revoke and an approval left
 * "History · 12" as it was. The resident's verification attempts add when each was sent and how it was decided. An older
 * server keeps one decision per attempt (a revoked attempt carries the revocation, not its earlier approval); one with
 * `revoked_at` keeps both (round 9).
 */
function verificationChanges(attempts: Submission[]): Change[] {
  const seen = new Set<string>();
  return attempts
    .filter((s) => !!s?.id && !seen.has(s.id) && !!seen.add(s.id))
    .flatMap((s) => {
      const out: Change[] = [{ what: `Verification sent (attempt ${s.attempt})`, at: s.submitted_at, kind: 'verification' }];
      // Round 9 (11 Dec 2026): a server that keeps the revocation apart gives its approval and its revocation, each by
      // its own person; an older one writes the revoke over the decision (one entry, as before).
      const apart = revokedApart(s);
      if (apart) {
        if (apart.approved.at)
          out.push({
            what: `Verification approved (attempt ${s.attempt})`,
            by: apart.approved.by ?? undefined,
            at: apart.approved.at,
            kind: 'verification',
          });
        out.push({
          what: `Verification revoked (attempt ${s.attempt})`,
          by: apart.revoked.by ?? undefined,
          at: apart.revoked.at,
          kind: 'verification',
        });
        return out;
      }
      const when = verificationDecidedOn(s),
        label = verificationLabel(s);
      if (when)
        out.push({
          what: `${DECISION_WORDS[label] ?? 'Verification ' + label.toLowerCase()} (attempt ${s.attempt})`,
          by: (label === 'Info requested' ? s.info_request?.requested_by : s.decided_by) ?? undefined,
          at: when,
          kind: 'verification',
        });
      return out;
    });
}

/**
 * One resident from the server (API mode): details, and Correct details, Move barangay and Revoke as their access allows.
 * Owner's picks (10 Dec 2026): a resident who signed up in the app gets Resident record B (header card, Overview, Requests
 * and History tabs, overview cards); a record staff added gets Walk-in record B (fact strip, one details sheet with Add
 * on each empty field, and a side rail).
 */
@Component({
  selector: 'app-live-resident-page',
  imports: [
    BackLink,
    NgTemplateOutlet,
    RouterLink,
    NotHere,
    Icon,
    ConfirmDialog,
    ResidentRequestsCard,
    InfoTip,
    RingGauge,
    Pager,
    WhoCanNote,
    FourPsSince,
  ],
  template: `
    @if (missing()) {
      <app-not-here what="resident" [why]="missing()" to="/residents/resident-registry" label="Back to the registry" />
    } @else if (!r()) {
      <div class="detail">
        @if (error()) { <div class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></div> }
        @else { <p class="note" role="status" aria-live="polite">Loading the resident…</p> }
      </div>
    } @else {
      @let p = r()!;
      <div class="detail rise">
        <!-- Owner's picks (10 Dec 2026): Resident record B (tabs and overview cards) for a resident who signed up in the app;
             Walk-in record B (fact strip and one details sheet) for a record staff added. -->
        @if (staffAdded()) {
          <div class="whead">
            <span class="avatar tone-blue wav" aria-hidden="true">{{ initialsOf(p.name) }}</span>
            <div class="who">
              <a class="back" appBackLink="/residents/resident-registry" #bk="back"><app-icon name="back" [size]="16" />{{ bk.label('Resident registry') }}</a>
              <ng-container *ngTemplateOutlet="nameRow" />
            </div>
            <ng-container *ngTemplateOutlet="acts" />
          </div>
        } @else {
          <a class="back" appBackLink="/residents/resident-registry" #bk="back"><app-icon name="back" [size]="16" />{{ bk.label('Resident registry') }}</a>
          <section class="card rhead">
            <span class="avatar tone-blue rav" aria-hidden="true">{{ initialsOf(p.name) }}</span>
            <div class="who"><ng-container *ngTemplateOutlet="nameRow" /></div>
            <ng-container *ngTemplateOutlet="acts" />
          </section>
        }

        <ng-template #nameRow>
          <div class="nm">
            <h1>{{ p.name }}</h1>
            <span [class]="'pill tone-' + tone()">{{ statusLabel() }}</span>
            <!-- QA (10 Dec 2026): a record staff added has no sign-in, so it can't be verified here; say how it gets there. -->
            @if (statusLabel() === 'Unverified' && staffAdded()) {
              <app-info about="Unverified"><p>Staff added this record, so it has no sign-in and can't be verified from here. If this resident signs up in the Milagros app, the two records appear under Verification › Duplicates to be matched; their ID is then checked in Verification.</p></app-info>
            }
          </div>
          <span class="meta">{{ p.residentNo }} · Brgy. {{ p.barangay }} · joined {{ date(p.joined) }} · {{ sourceWords(p.source) }}</span>
          <!-- Testers, 2 Jan 2027: the ID of this resident, for whoever may open Resident IDs in Digital ID. -->
          @if (residentId(); as x) {
            <div class="meta rid">
              <span>Resident ID {{ x.number }}</span>
              <span [class]="'pill tone-' + idTone()">{{ x.status }}</span>
              <span>{{ idUntil(x) }}</span>
              <a class="link" routerLink="/digital-id/resident-ids" [queryParams]="{ open: x.id }">Open the Resident ID</a>
            </div>
          }
          @if (unread(); as what) {
            <div class="meta rid" role="status"><span>The {{ what }} couldn’t be read.</span><button type="button" class="btn small" [disabled]="rereading()" (click)="readAgain()">{{ rereading() ? 'Reading…' : 'Try again' }}</button></div>
          }
        </ng-template>

        <ng-template #acts>
          @if (mode() === 'view') {
            <div class="acts">
              @if (verification(); as v) { <a class="btn small primary" [routerLink]="['/residents/verification', v.id]">{{ v.can_review && canVerify() ? 'Review the verification' : 'Open the verification' }}</a> }
              @if (canEdit()) { <button type="button" class="btn small" [class.primary]="!verification()" (click)="start('correct')">Correct details</button> }
              @if (menuActions()) {
                <details class="more" #more>
                  <summary class="btn small">More actions<app-icon name="down" [size]="14" /></summary>
                  <div class="menu">
                    @if (staffAdded() && canEdit()) {
                      @if (verifiedMobile()) { <button type="button" (click)="more.open = false; start('unmobile')">Remove number</button> }
                      @else { <button type="button" (click)="more.open = false; start('mobile')">{{ p.mobile ? 'Change mobile number' : 'Add mobile number' }}</button> }
                    }
                    @if (canTransfer()) { <button type="button" (click)="more.open = false; start('transfer')">Move to another barangay</button> }
                    @if (canRevoke()) { <button type="button" class="danger" (click)="more.open = false; start('revoke')">Revoke verification</button> }
                  </div>
                </details>
              }
            </div>
          }
        </ng-template>

        @if (p.deceasedOn) { <p class="wrap"><span class="pill tone-slate">Deceased · {{ date(p.deceasedOn) }}</span></p> }
        @else if (p.movedOutOn) { <p class="wrap"><span class="pill tone-slate">Moved out · {{ date(p.movedOutOn) }}{{ p.movedTo ? ' · to ' + p.movedTo : '' }}</span></p> }
        @if (p.closed_at_request) { <p class="wrap"><span class="pill tone-slate">Closed at the resident's request · {{ date(p.closed_at_request) }}</span></p> }
        @if (p.duplicate_status === 'open') { <p class="note warn">This account is in an open pair in Duplicate accounts. @if (canDuplicates()) { <a class="link" routerLink="/residents/duplicate-accounts">Open Duplicate accounts</a> to settle it, or to see who can. } @else { Ask the Super Admin to settle it. }</p> }
        @if (statusLabel() === 'Info requested' && (p.info_request ?? verification()?.info_request); as ir) { <p class="note">Asked for more information on {{ date(ir.requested_at) }} by {{ ir.requested_by }}: {{ ir.message }}</p> }
        @if (mode() === 'view' && !p.closed_at_request) {
          @if (statusLabel() === 'Pending Review' && !canVerify()) {
            <app-who-can tab="residents" item="Verification queue" action="Verify" [barangay]="p.barangay" lead="This resident’s ID waits to be checked." verb="approve or reject it" orElse="the Punong Barangay, the Barangay Secretary or a Super Admin" />
          }
          @if (!canEdit()) {
            <app-who-can tab="residents" item="Resident registry" action="Edit" [barangay]="p.barangay" [lead]="canVerify() ? 'You can check this resident’s ID, but not correct the record.' : 'You can read this record, but not change it.'" verb="correct it" orElse="the Super Admin" />
          }
        }
        @if (saved()) { <p id="rp-saved" class="did-note" role="status">{{ saved() }}</p> }
        @if (mode() === 'view' && failed()) { <p class="note bad" role="alert">{{ failed() }}</p> }

        @switch (mode()) {
          @case ('correct') {
            <form class="card stack" style="gap: var(--s-3)" (submit)="saveCorrect($event)" aria-labelledby="c-h">
              <h2 id="c-h">Correct details</h2>
              <p class="muted">The name is locked: a resident changes it with a new verification. To move barangay, use Move to another barangay.</p>
              <div class="grid fill">
                <label class="field">Date of birth<input type="date" name="birthdate" [value]="f().birthdate ?? ''" (input)="set('birthdate', $any($event.target).value || null)" /></label>
                <label class="field">Sex<select name="sex" (change)="set('sex', $any($event.target).value || null)">@if (!sexes.includes(p.sex ?? '')) { <option value="">Choose</option> } @for (o of sexes; track o) { <option [value]="o" [selected]="f().sex === o">{{ opt(o) }}</option> }</select></label>
                <label class="field">Civil status<select name="civilStatus" (change)="set('civilStatus', $any($event.target).value || null)">@if (!p.civilStatus) { <option value="">Choose</option> } @else if (!civil.includes(p.civilStatus)) { <option [value]="p.civilStatus">{{ opt(p.civilStatus) }}</option> } @for (o of civil; track o) { <option [value]="o" [selected]="f().civilStatus === o">{{ o }}</option> }</select></label>
                <label class="field">Email (contact)<input type="email" name="email" [value]="f().email ?? ''" (input)="set('email', $any($event.target).value || null)" /></label>
                <label class="field">Occupation<input name="occupation" [value]="f().occupation ?? ''" (input)="set('occupation', $any($event.target).value || null)" /></label>
                <label class="field">Education<select name="education" (change)="set('education', $any($event.target).value || null)">@if (!p.education) { <option value="">Choose</option> } @else if (!education.includes(p.education)) { <option [value]="p.education">{{ opt(p.education) }}</option> } @for (o of education; track o) { <option [value]="o" [selected]="f().education === o">{{ opt(o) }}</option> }</select></label>
                <label class="field">Sitio / Purok<input name="purok" [value]="f().purok ?? ''" (input)="set('purok', $any($event.target).value || null)" /></label>
                <label class="field">Address<input name="address" [value]="f().address ?? ''" (input)="set('address', $any($event.target).value || null)" /></label>
              </div>
              <fieldset name="classes" class="stack" style="gap: var(--s-1); border: 0; padding: 0; margin: 0"><legend class="muted">Sectors</legend>
                <div class="wrap" style="gap: var(--s-1) var(--s-3)">@for (c of classes; track c) { <label class="tick"><input type="checkbox" [checked]="(f().classes ?? []).includes(c)" (change)="toggleClass(c)" /> {{ opt(c) }}</label> }</div>
                <!-- Sakuna step 5 (Kim, 19 Nov 2026): a Farmer's RSBSA number and a Fisherfolk's FishR number, while that sector is ticked. -->
                <!-- 2 Jan 2027: and since when a 4Ps beneficiary is a member, a year or a month of it. -->
                @if (shownNumbers().length || fourPsOn()) {
                  <div class="grid">@if (fourPsOn()) { <app-four-ps-since [value]="f().four_ps_since" (change)="set('four_ps_since', $event)" /> } @for (n of shownNumbers(); track n.key) { <label class="field">{{ n.label }} (Optional)<input [name]="n.key" maxlength="40" autocomplete="off" [value]="f()[n.key] ?? ''" (input)="set(n.key, $any($event.target).value)" /></label> }</div>
                }
              </fieldset>
              @if (failed()) { <p class="note bad" role="alert">{{ failed() }}</p> }
              <div class="wrap" style="gap: var(--s-2)"><button type="submit" class="btn primary" [disabled]="busy() || !changed()">{{ busy() ? 'Saving…' : 'Save corrections' }}</button><button type="button" class="btn" (click)="cancel()">Cancel</button></div>
            </form>
          }
          @case ('mobile') {
            <form class="card stack" style="gap: var(--s-3)" (submit)="askMobile($event)" aria-labelledby="m-h">
              <h2 id="m-h">{{ p.mobile ? 'Change mobile number' : 'Add mobile number' }}</h2>
              <p class="muted">For a resident who gives their number at the hall. A number you enter shows as Entered by staff, not verified. Advisory SMS goes to it. Residents verify their own number in the app.</p>
              <label class="field">Mobile number<span class="req-mark" aria-hidden="true">*</span><input type="tel" name="mobile" aria-required="true" inputmode="tel" autocomplete="off" placeholder="09XX XXX XXXX" [value]="mobile()" (input)="mobile.set($any($event.target).value)" /></label>
              @if (mobile().trim() && !newMobile()) { <p class="muted" role="status">Use a PH mobile number: 09XX XXX XXXX or +63 9XX XXX XXXX.</p> }
              @if (failed()) { <p class="note bad" role="alert">{{ failed() }}</p> }
              <div class="wrap" style="gap: var(--s-2)"><button type="submit" class="btn primary" [disabled]="busy() || !newMobile() || newMobile() === p.mobile">Save number</button><button type="button" class="btn" (click)="cancel()">Cancel</button></div>
            </form>
            @if (confirming()) {
              <app-confirm-dialog title="Save this mobile number?" confirmLabel="Save number" [busy]="busy()" (confirm)="saveMobile()" (cancel)="confirming.set(false)">
                <p>{{ newMobile() }} becomes {{ p.name }}'s mobile number, marked Entered by staff. Advisory SMS goes to it.</p>
              </app-confirm-dialog>
            }
          }
          @case ('unmobile') {
            <form class="card stack" style="gap: var(--s-3)" (submit)="askRemove($event)" aria-labelledby="u-h">
              <h2 id="u-h">Remove mobile number</h2>
              <p class="muted">{{ p.name }} verified {{ p.mobile }} in the app, so it cannot be changed here. Remove it only for a reason such as a lost or given-away SIM, or because the resident asked. They then verify a new number in the app; until then advisory SMS does not reach them.</p>
              <label class="field">Reason for removing the number<span class="req-mark" aria-hidden="true">*</span><input name="reason" aria-required="true" autocomplete="off" placeholder="For example: SIM lost, resident asked at the hall" [value]="why()" (input)="why.set($any($event.target).value)" /></label>
              @if (failed()) { <p class="note bad" role="alert">{{ failed() }}</p> }
              <div class="wrap" style="gap: var(--s-2)"><button type="submit" class="btn danger" [disabled]="busy() || why().trim().length < 3">Remove number</button><button type="button" class="btn" (click)="cancel()">Cancel</button></div>
            </form>
            @if (confirming()) {
              <app-confirm-dialog title="Remove this mobile number?" confirmLabel="Remove number" [danger]="true" [busy]="busy()" (confirm)="removeMobile()" (cancel)="confirming.set(false)">
                <p>{{ p.mobile }} is removed from {{ p.name }}'s record. The reason is kept in the audit log. The resident verifies a new number in the app.</p>
              </app-confirm-dialog>
            }
          }
          @case ('transfer') {
            <form class="card stack" style="gap: var(--s-3)" (submit)="saveTransfer($event)" aria-labelledby="t-h">
              <h2 id="t-h">Move to another barangay</h2>
              <label class="field">New barangay<span class="req-mark" aria-hidden="true">*</span><select aria-required="true" (change)="to.set($any($event.target).value)"><option value="">Choose a barangay</option>@for (b of barangays; track b) { @if (b !== p.barangay) { <option [value]="b">{{ b }}</option> } }</select></label>
              <label class="field">Reason (kept in the record)<span class="req-mark" aria-hidden="true">*</span><textarea rows="2" aria-required="true" [value]="why()" (input)="why.set($any($event.target).value)"></textarea></label>
              @if (failed()) { <p class="note bad" role="alert">{{ failed() }}</p> }
              <div class="wrap" style="gap: var(--s-2)"><button type="submit" class="btn primary" [disabled]="busy() || !to() || why().trim().length < 3">{{ busy() ? 'Moving…' : 'Move the resident' }}</button><button type="button" class="btn" (click)="cancel()">Cancel</button></div>
              @if (!busy() && (!to() || why().trim().length < 3)) { <p class="muted" role="status">Still needed: the new barangay and a reason.</p> }
            </form>
          }
          @case ('revoke') {
            <form class="card stack" style="gap: var(--s-3)" (submit)="saveRevoke($event)" aria-labelledby="v-h">
              <h2 id="v-h">Revoke verification</h2>
              <p class="note warn">{{ p.name }} becomes unverified, with your reason on record, and can submit again. Requests already filed are not changed.</p>
              <label class="field">Reason the resident reads (at least 10 characters)<span class="req-mark" aria-hidden="true">*</span><textarea rows="2" aria-required="true" [value]="why()" (input)="why.set($any($event.target).value)"></textarea></label>
              @if (failed()) { <p class="note bad" role="alert">{{ failed() }}</p> }
              <div class="wrap" style="gap: var(--s-2)"><button type="submit" class="btn primary" [disabled]="busy() || why().trim().length < 10">{{ busy() ? 'Revoking…' : 'Revoke verification' }}</button><button type="button" class="btn" (click)="cancel()">Cancel</button></div>
              @if (!busy() && why().trim().length < 10) { <p class="muted" role="status">Still needed: a reason of at least 10 characters.</p> }
            </form>
          }
        }

        @if (mode() !== 'correct') {
          @if (staffAdded()) {
            <dl class="card strip" aria-label="At a glance">
              <div><dt>Age</dt><dd [class.none]="p.age === null">{{ p.age ?? 'Not recorded' }}</dd></div>
              <div><dt>Sex</dt><dd [class.none]="!p.sex">{{ opt(p.sex) || 'Not recorded' }}</dd></div>
              <div><dt>Civil status</dt><dd [class.none]="!p.civilStatus">{{ p.civilStatus || 'Not recorded' }}</dd></div>
              <div><dt>Work</dt><dd [class.none]="!p.occupation">{{ p.occupation || 'Not recorded' }}</dd></div>
              <div><dt>Profile complete</dt><dd class="pc">{{ p.completeness }}%<span class="track" aria-hidden="true"><span [style.width.%]="p.completeness"></span></span></dd></div>
            </dl>
            <div class="wk">
              <section class="card sheet" aria-label="Details">
                @for (g of sheet(); track g.title) {
                  <h2 class="gh">{{ g.title }}</h2>
                  <dl>
                    @for (row of g.rows; track row.label) {
                      <div class="srow">
                        <dt>{{ row.label }}</dt>
                        <dd>
                          @if (row.value) { <span>{{ row.value }}</span> } @else { <span class="none">Not recorded</span> }
                          @if (row.tag) {{{ ' ' }}<span [class]="'pill plain tone-' + row.tone">{{ row.tag }}</span> }
                          @if (row.add) { <button type="button" class="add" [attr.aria-label]="'Add ' + row.label.toLowerCase()" (click)="addField(row.add)">Add</button> }
                        </dd>
                      </div>
                    }
                  </dl>
                }
              </section>
              <div class="rail">
                <section class="card stack" style="gap: var(--s-2)" aria-labelledby="a-h">
                  <h2 id="a-h">Activity</h2>
                  <ol class="tl">
                    @for (h of activity(); track $index) { <li [style.--dot]="h.color"><span>{{ h.text }}<small>{{ h.sub }}</small></span></li> }
                  </ol>
                  @if (changes().length > 5) { <button type="button" class="go" (click)="allActivity.set(!allActivity())">{{ allActivity() ? 'Show the latest 5' : 'Show all ' + changes().length }}</button> }
                </section>
                <app-resident-requests [accountId]="p.id" [compact]="true" />
                @if (p.householdId && canHouseholds()) {
                  <section class="card stack" style="gap: var(--s-1)" aria-labelledby="hh-h">
                    <h2 id="hh-h">Household</h2>
                    <a class="go" [routerLink]="['/residents/household', p.householdId]">Open the household</a>
                  </section>
                }
              </div>
            </div>
          } @else {
            <div class="tabrow">
              <div class="tabs" role="tablist" aria-label="Resident">
                <button type="button" role="tab" id="t-ov" aria-controls="p-ov" [class.on]="tab() === 'overview'" [attr.aria-selected]="tab() === 'overview'" (click)="tab.set('overview')">Overview</button>
                <button type="button" role="tab" id="t-rq" aria-controls="p-rq" [class.on]="tab() === 'requests'" [attr.aria-selected]="tab() === 'requests'" (click)="tab.set('requests')">Requests{{ requestCount() === null ? '' : ' · ' + requestCount() }}</button>
                <button type="button" role="tab" id="t-hi" aria-controls="p-hi" [class.on]="tab() === 'history'" [attr.aria-selected]="tab() === 'history'" (click)="tab.set('history')">History · {{ changes().length }}</button>
              </div>
              @if (tab() === 'history') { <app-pager [total]="changes().length" [(page)]="page" label="Pages of changes" /> }
            </div>
            @if (tab() === 'overview') {
              <div class="ov" role="tabpanel" id="p-ov" aria-labelledby="t-ov">
                <!-- Owner, 11 Dec 2026 (no dead space): the three cards share one height; each link sits at its card's bottom. -->
                <section class="card stack prof" style="gap: var(--s-2)" aria-labelledby="pc-h">
                  <h2 id="pc-h">{{ p.completeness >= 100 ? 'Profile complete' : 'Profile not complete' }}</h2>
                  <div class="prof-top">
                    <span class="ring"><app-ring-gauge [share]="p.completeness / 100" [size]="104" [showText]="false" [label]="'Profile ' + p.completeness + ' percent complete'" /><b aria-hidden="true">{{ p.completeness }}%</b></span>
                    <small class="muted">{{ completeNote() }}</small>
                  </div>
                  @if (mode() === 'view' && canEdit() && p.completeness < 100) {
                    <button type="button" class="go" (click)="start('correct')">Fill in the missing details</button>
                  }
                </section>
                <section class="card stack" style="gap: var(--s-2)" aria-labelledby="ct-h">
                  <h2 id="ct-h">Contact</h2>
                  <dl class="facts one">
                    <div><dt>Mobile</dt><dd>{{ p.mobile || 'Not recorded' }}@if (mobileLabel(); as ml) {{{ ' ' }}<span class="pill" [class]="'pill tone-' + mobileTone()" style="margin-left: var(--s-1)">{{ ml }}</span> }</dd></div>
                    @let mail = emailParts(p.email);
                    <div><dt>Email</dt><dd>{{ mail[0] }}<wbr>{{ mail[1] }}</dd></div>
                  </dl>
                  <!-- FE-31 (owner, 19 Nov 2026): a number the resident verified is theirs; staff may only remove it, with a reason. -->
                  @if (mode() === 'view' && canEdit()) {
                    @if (verifiedMobile()) { <button type="button" class="go" (click)="start('unmobile')">Remove number</button> }
                    @else { <button type="button" class="go" (click)="start('mobile')">{{ p.mobile ? 'Change mobile number' : 'Add mobile number' }}</button> }
                  }
                </section>
                <section class="card stack" style="gap: var(--s-2)" aria-labelledby="hm-h">
                  <h2 id="hm-h">Home</h2>
                  <dl class="facts home">
                    <!-- E2E 11 Dec 2026: "Purok 1, Purok 2" joined the address and the purok; each is shown under its own name. -->
                    <div class="addr"><dt>Address</dt><dd>{{ p.address || 'Not recorded' }}</dd></div>
                    <div><dt>Sitio / Purok</dt><dd>{{ p.purok || 'Not recorded' }}</dd></div>
                    <div><dt>Housing ownership</dt><dd>{{ p.household?.housingOwnership?.trim() || 'Not recorded' }}</dd></div>
                  </dl>
                  @if (p.householdId && canHouseholds()) { <a class="go" [routerLink]="['/residents/household', p.householdId]">Open the household</a> }
                </section>
                <section class="card stack" [class.span2]="changes().length" [class.whole]="!changes().length" style="gap: var(--s-3)" aria-labelledby="ab-h">
                  <h2 id="ab-h">About</h2>
                  <dl class="facts three">
                    <div><dt>Date of birth</dt><dd>{{ date(p.birthdate) || 'Not recorded' }}@if (p.age !== null) { ({{ p.age }}) }</dd></div>
                    <div><dt>Sex</dt><dd>{{ opt(p.sex) || 'Not recorded' }}</dd></div>
                    <div><dt>Civil status</dt><dd>{{ p.civilStatus || 'Not recorded' }}</dd></div>
                    <div><dt>Occupation</dt><dd>{{ p.occupation || 'Not recorded' }}</dd></div>
                    <div><dt>Education</dt><dd>{{ opt(p.education) || 'Not recorded' }}</dd></div>
                    @if (since(p.fourPsSince); as m) { <div><dt>{{ sinceLabel }}</dt><dd>{{ m }}</dd></div> }
                    @if (p.rsbsaNo) { <div><dt>RSBSA number</dt><dd>{{ p.rsbsaNo }}</dd></div> }
                    @if (p.fishrNo) { <div><dt>FishR number</dt><dd>{{ p.fishrNo }}</dd></div> }
                    @if (p.emergency?.name) { <div><dt>Emergency contact</dt><dd>{{ p.emergency!.name }} ({{ opt(p.emergency!.relationship) }}) {{ p.emergency!.phone }}</dd></div> }
                    @if (!p.classes.length) { <div><dt>Sectors</dt><dd>None</dd></div> }
                  </dl>
                  @if (p.classes.length) {
                    <ul class="secs" aria-label="Sectors">
                      @for (c of p.classes; track c) { <li>{{ opt(c) }}</li> }
                    </ul>
                  }
                </section>
                @if (changes().length) {
                <section class="card stack" style="gap: var(--s-2)" aria-labelledby="lc-h">
                  <h2 id="lc-h">Latest changes</h2>
                    <div class="mix" aria-hidden="true">@for (m of mix(); track m.label) { <span [style.width.%]="m.share" [style.background]="m.color"></span> }</div>
                    <small class="muted">{{ mixText() }}</small>
                    <ol class="tl">
                      @for (h of changes().slice(0, 3); track $index) { <li [style.--dot]="kindColor(h)"><span>{{ label(h) }}</span></li> }
                    </ol>
                    <button type="button" class="go" (click)="tab.set('history')">All {{ changes().length }} in History</button>
                </section>
                }
              </div>
            }
            <div role="tabpanel" id="p-rq" aria-labelledby="t-rq" [hidden]="tab() !== 'requests'"><app-resident-requests [accountId]="p.id" (count)="requestCount.set($event)" /></div>
            @if (tab() === 'history') {
              <section class="card stack" style="gap: var(--s-2)" role="tabpanel" id="p-hi" aria-labelledby="t-hi">
                <h2 class="sr-only">History</h2>
                <!-- No dead space (Ella, 27 Dec 2026): the changes stand side by side on a wide window. -->
                <div class="hist">
                @for (h of historyPage().rows; track $index) { <div class="line"><span><b>{{ label(h) }}</b><small>{{ h.by ?? '' }} {{ date($any(h.at)) }}</small></span></div> }
                @empty { <p class="muted">No changes yet.</p> }
                </div>
              </section>
            }
          }
        }
      </div>
    }
  `,
  styles: `
    h1 { font-size: var(--fs-2xl); font-weight: 600; }
    .tabrow { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); } .detail .tabrow .tabs { align-self: center; }
    .who { flex: 1 1 280px; min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    .nm { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .meta { font-size: var(--fs-sm); color: var(--muted); text-wrap: pretty; }
    /* Correct details: every line of boxes is full, whatever the width. */
    .detail .grid.fill { display: flex; flex-wrap: wrap; } .detail .grid.fill > .field { flex: 1 1 13rem; min-width: 0; }
    .rid { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-2); margin-top: var(--s-1); }
    .rhead { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-4); }
    .rav { width: calc(var(--ctl-xl) + var(--s-6)); height: calc(var(--ctl-xl) + var(--s-6)); font-size: var(--fs-xl); font-weight: 600; }
    .whead { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3); }
    .wav { width: var(--ctl-xl); height: var(--ctl-xl); font-size: var(--fs-lg); font-weight: 600; }
    .acts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .more { position: relative; }
    .more > summary { list-style: none; }
    .more > summary::-webkit-details-marker { display: none; }
    .menu { position: absolute; right: 0; top: calc(100% + var(--s-1)); z-index: 20; min-width: 220px; display: flex; flex-direction: column; padding: var(--s-1);
      border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); box-shadow: var(--shadow); }
    .menu button { min-height: var(--ctl); padding: 0 var(--s-3); border: 0; border-radius: var(--r-sm); background: none; color: var(--ink); font: inherit;
      font-size: var(--fs-md); text-align: left; cursor: pointer; }
    .menu button:hover { background: var(--brand-wash); }
    .menu button.danger { color: var(--rose); }
    .go { align-self: flex-start; padding: 0; border: 0; background: none; font: inherit; font-size: var(--fs-sm); font-weight: 500; color: var(--brand-700);
      text-decoration: none; cursor: pointer; min-height: var(--ctl-sm); display: inline-flex; align-items: center; }
    .go::after { content: '\\203A'; margin-left: var(--s-1); }
    .go:hover { text-decoration: underline; }
    .none { color: var(--muted); }
    .hist { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); gap: var(--s-2) var(--s-5); align-items: start; }

    /* Resident record B: overview cards. */
    .ov { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-3); align-items: stretch; }
    .ov .span2 { grid-column: span 2; } .ov .whole { grid-column: 1 / -1; }
    .ov .card > .go { margin-top: auto; }
    @media (max-width: 960px) { .ov { grid-template-columns: minmax(0, 1fr); } .ov .span2, .ov .whole { grid-column: auto; } }
    .prof-top { flex: 1; display: flex; align-items: center; justify-content: center; gap: var(--s-4); }
    .ring { position: relative; display: inline-flex; flex: none; }
    .ring b { position: absolute; inset: 0; display: grid; place-items: center; font-size: var(--fs-xl); font-weight: 600; color: var(--ink); }
    .prof small { font-size: var(--fs-sm); }
    .facts.one { grid-template-columns: minmax(0, 1fr); gap: var(--s-2); }
    /* 28 Dec 2026: the facts are tiles that share what is left of their card, and the last line's tiles take its whole width. */
    .ov .facts { flex: 1; gap: var(--s-2); }
    .ov .facts > div { display: flex; flex-direction: column; justify-content: center; min-width: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); }
    .ov .facts.one { grid-auto-rows: 1fr; }
    /* 29 Dec 2026: the address over the two short facts. Three equal rows, each as tall as a long address, left all three cards half empty. */
    .ov .facts.home { display: flex; flex-wrap: wrap; } .ov .facts.home > div { flex: 1 1 8rem; } .ov .facts.home > .addr { flex-basis: 100%; }
    .ov .facts.three { display: flex; flex-wrap: wrap; } .ov .facts.three > div { flex: 1 1 calc(33% - var(--s-3)); }
    @media (max-width: 720px) { .ov .facts.three > div { flex-basis: calc(50% - var(--s-3)); } .rhead .who { flex-basis: 12rem; } }
    .secs { list-style: none; margin: 0; padding: var(--s-3) 0 0; border-top: 1px solid var(--slate-50); display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .secs li { padding: var(--s-1) var(--s-3); border-radius: var(--r-pill); background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-sm); font-weight: 500; }
    .mix { display: flex; height: var(--s-2); border-radius: var(--r-pill); overflow: hidden; background: var(--slate-50); }
    .tl { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .tl li { display: grid; grid-template-columns: var(--s-3) minmax(0, 1fr); gap: var(--s-2); font-size: var(--fs-sm); color: var(--ink); }
    .tl li::before { content: ''; width: var(--s-2); height: var(--s-2); margin-top: var(--s-1); border-radius: 50%; background: var(--dot, var(--brand)); }
    .tl small { display: block; font-size: var(--fs-xs); color: var(--muted); }
    /* 31 Dec 2026: across a tablet, who did it and when stand at the right end of the same line. */
    @media (min-width: 561px) and (max-width: 960px) { .tl li > span { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; column-gap: var(--s-3); } }

    /* Walk-in record B: fact strip, one details sheet and a side rail. */
    .strip { margin: 0; padding: 0; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); overflow: hidden; }
    .strip > div { padding: var(--s-3) var(--s-4); border-right: 1px solid var(--slate-50); display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; }
    .strip > div:last-child { border-right: 0; }
    .strip dt { font-size: var(--fs-xs); color: var(--muted); }
    .strip dd { margin: 0; font-size: var(--fs-xl); font-weight: 600; color: var(--ink); overflow-wrap: anywhere; }
    .strip dd.none { font-size: var(--fs-md); font-weight: 400; color: var(--muted); }
    .strip .pc { display: flex; align-items: center; gap: var(--s-2); }
    .strip .pc .track { flex: 1; min-width: var(--s-7); }
    /* 31 Dec 2026: on a tablet three facts over two, sharing each line. Two columns left the fifth beside an empty box and half of every other one blank. */
    @media (max-width: 960px) { .strip { display: flex; flex-wrap: wrap; } .strip > div { flex: 1 1 30%; border-bottom: 1px solid var(--slate-50); } }
    @media (max-width: 560px) { .strip > div { flex-basis: 45%; } }
    .wk { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: var(--s-3); align-items: start; }
    @media (max-width: 960px) { .wk { grid-template-columns: minmax(0, 1fr); } }
    .sheet { padding: 0; overflow: hidden; }
    .sheet .gh { margin: 0; padding: var(--s-2) var(--s-4); background: var(--paper); border-bottom: 1px solid var(--slate-50); font-size: var(--fs-xs); font-weight: 500;
      color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .sheet .gh:not(:first-child) { border-top: 1px solid var(--line); }
    .sheet dl { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr)); }
    .srow { display: grid; grid-template-columns: minmax(0, 170px) minmax(0, 1fr); gap: var(--s-4); align-items: center; padding: var(--s-2) var(--s-4); min-height: var(--ctl);
      border-top: 1px solid var(--slate-50); font-size: var(--fs-md); }
    .srow:first-child { border-top: 0; }
    .srow dt { color: var(--muted); }
    .srow dd { margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); overflow-wrap: anywhere; color: var(--ink); }
    .srow .add { margin-left: auto; min-height: var(--ctl-sm); padding: 0 var(--s-2); border: 0; border-radius: var(--r-pill); background: none; font: inherit; font-size: var(--fs-sm);
      font-weight: 500; color: var(--brand-700); cursor: pointer; }
    .srow .add:hover { background: var(--brand-wash); }
    .srow .pill { margin-left: auto; }
    .rail { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
  `,
})
export class LiveResidentPage {
  /** QA (10 Dec 2026): how the record started, in words; the stored value "Barangay Encoder" read as the person's job. */
  protected sourceWords(source: string | null | undefined) {
    return source === 'Barangay Encoder'
      ? 'added by staff'
      : source === 'Mobile App'
        ? 'signed up in the app'
        : source === 'Imported'
          ? 'imported from a file'
          : (source ?? '');
  }

  /** An option value as shown, in sentence case (the value kept stays as it is). */
  protected readonly opt = optionLabel;
  protected readonly opts = (list: string[]) => list.map(optionLabel).join(', ');
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly toasts = inject(Toasts);
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id') ?? '')), { initialValue: '' });
  private readonly access = inject(AccessService);
  private readonly api = inject(ResidentsApi);
  protected readonly r = signal<ResidentDetail | null>(null);
  protected readonly verification = signal<QueueRow | null>(null);
  /** Every verification attempt of this resident, for History; empty for someone who cannot open the queue. */
  protected readonly attempts = signal<Submission[]>([]);
  /** This resident's ID in Digital ID; null while it isn't known, when none was issued, or when this person may not open Resident IDs. */
  protected readonly residentId = signal<ResidentIdCard | null>(null);
  protected readonly idTone = computed(() => toneOf(this.residentId()?.status ?? ''));
  /** A suspended card names no date: a scan refuses it, and "valid until 2029" beside it was taken for valid. */
  protected idUntil(x: ResidentIdCard) {
    if (x.status === 'Suspended') return 'not valid until it is reinstated';
    return (x.status === 'Expired' ? 'expired on ' : 'valid until ') + fmtDate(x.valid_until);
  }
  /** Read beside the record and lost on the way: the page says so, or it reads as if there was none. */
  private readonly unreadId = signal(false);
  private readonly unreadVerification = signal(false);
  protected readonly unread = computed(() =>
    [this.unreadVerification() ? 'verification' : '', this.unreadId() ? 'Resident ID' : ''].filter(Boolean).join(' and the '),
  );
  protected readonly rereading = signal(false);
  protected readonly error = signal('');
  protected readonly missing = signal('');
  protected readonly mode = signal<Mode>('view');
  protected readonly f = signal<Form>({});
  protected readonly to = signal('');
  protected readonly why = signal('');
  protected readonly busy = signal(false);
  /** FE-30: the number typed in Add/Change mobile number, and whether its confirmation is open. */
  protected readonly mobile = signal('');
  protected readonly confirming = signal(false);
  protected readonly newMobile = computed(() => phMobile(this.mobile()));
  protected readonly mobileLabel = computed(() => {
    const p = this.r();
    return p ? mobileSourceLabel(p) : '';
  });
  protected readonly mobileTone = computed(() => toneOf(this.mobileLabel()));
  /** FE-31: the number is the resident's own (verified in the app): staff get Remove number only. */
  protected readonly verifiedMobile = computed(() => {
    const p = this.r();
    return !!p?.mobile && p.mobileSource === 'verified';
  });
  protected readonly failed = signal('');
  protected readonly saved = signal('');
  protected readonly sexes = SEX;
  protected readonly civil = CIVIL_STATUS;
  protected readonly education = EDUCATION;
  protected readonly classes = CLASSES;
  /** The registry number fields whose sector is ticked in Correct details. */
  protected readonly shownNumbers = computed(() => REGISTRY_NUMBERS.filter((n) => (this.f().classes ?? []).includes(n.sector)));
  /** 4Ps is ticked in Correct details: since when the family is a member may be filled in. */
  protected readonly fourPsOn = computed(() => (this.f().classes ?? []).includes(FOUR_PS_SECTOR));
  protected readonly since = fourPsText;
  protected readonly sinceLabel = FOUR_PS_LABEL;
  protected readonly barangays = BARANGAYS.map((b) => b.name);

  private readonly me = computed(() => this.access.current());
  protected readonly canEdit = computed(() => can(this.me(), 'residents', 'Resident registry', 'Edit'));
  /** The server also requires a whole-LGU scope to move a resident. */
  protected readonly canTransfer = computed(() => this.canEdit() && (this.me().superAdmin || this.me().scope === 'lgu'));
  protected readonly canVerify = computed(() => can(this.me(), 'residents', 'Verification queue', 'Verify'));
  protected readonly canRevoke = computed(() => this.canVerify() && this.r()?.status === 'Verified');
  protected readonly canDuplicates = computed(() => canOpenSub(this.me(), 'residents', 'duplicate-accounts'));
  protected readonly canHouseholds = computed(() => canOpenSub(this.me(), 'residents', 'households'));
  protected readonly statusLabel = computed(() => {
    const p = this.r();
    if (!p) return '';
    if (p.blocked) return 'Blocked';
    if (p.status === 'Verified') return 'Verified';
    const v = this.verification();
    if (p.info_requested) return 'Info requested';
    // A revoked verification leaves the account Rejected; its latest verification says Revoked, as the queue's filter does.
    if (p.latest_verification_status === 'Revoked') return 'Revoked';
    const latest = v && v.id === p.latest_verification_id ? v : null;
    return latest && (latest.status === 'Revoked' || (latest.info_request && latest.status === 'Rejected'))
      ? verificationLabel(latest)
      : p.queue || p.status;
  });
  protected readonly tone = computed(() => toneOf(this.statusLabel()));

  /** A record staff added (a walk-in, or imported): no sign-in, so the walk-in layout. */
  protected readonly staffAdded = computed(() => {
    const p = this.r();
    return !!p && p.source !== 'Mobile App';
  });
  /** Whether More actions has anything in it for this person. */
  protected readonly menuActions = computed(() => this.canTransfer() || this.canRevoke() || (this.staffAdded() && this.canEdit()));
  protected readonly tab = signal<Tab>('overview');
  /** How many requests the Requests tab lists, once read. */
  protected readonly requestCount = signal<number | null>(null);
  protected readonly page = signal(0);
  protected readonly allActivity = signal(false);
  /** The record's changes and its verification steps, newest first. */
  protected readonly changes = computed(() =>
    [...(this.r()?.history ?? []), ...verificationChanges(this.attempts())]
      .map((h, i) => ({ h, i }))
      .sort((a, b) => String(b.h.at ?? '').localeCompare(String(a.h.at ?? '')) || a.i - b.i)
      .map((x) => x.h),
  );
  protected readonly historyPage = computed(() => pageOf(this.changes(), this.page()));
  /** The Latest changes bar: each kind's share of the changes. */
  protected readonly mix = computed(() => {
    const all = this.changes();
    return (Object.keys(KINDS) as (keyof typeof KINDS)[])
      .map((k) => ({ ...KINDS[k], n: all.filter((h) => kindOf(h) === k).length }))
      .filter((m) => m.n > 0)
      .map((m) => ({ ...m, share: (m.n / all.length) * 100 }));
  });
  protected readonly mixText = computed(() =>
    this.mix()
      .map((m) => m.label + ' ' + m.n)
      .join(' · '),
  );
  protected kindColor(h: Change) {
    return KINDS[kindOf(h)].color;
  }
  /** The walk-in's Activity: its latest changes, and how the record started. */
  protected readonly activity = computed(() => {
    const p = this.r();
    if (!p) return [];
    const all = this.changes(),
      shown = this.allActivity() ? all : all.slice(0, 5);
    const rows = shown.map((h) => ({
      text: historyLabel(h),
      sub: [h.by, fmtDate(h.at ?? null)].filter(Boolean).join(' · '),
      color: this.kindColor(h),
    }));
    if (shown.length === all.length) {
      const how = this.sourceWords(p.source);
      rows.push({ text: how.charAt(0).toUpperCase() + how.slice(1), sub: fmtDate(p.joined), color: 'var(--brand)' });
    }
    return rows;
  });
  /**
   * The details this page shows that the profile's percentage counts and that have nothing in them. The percentage is the
   * mobile app's (ResidentProfile.overallCompletionPercent, which the server computes the same way): Email and Education
   * are optional there and do not count, so they are not listed (E2E round 9, 11 Dec 2026: "100%" beside "Not recorded:
   * Education"). The details below still show them as Not recorded.
   */
  protected readonly notRecorded = computed(() => {
    const p = this.r();
    if (!p) return [];
    const fields: [string, unknown][] = [
      ['Date of birth', p.birthdate],
      ['Sex', p.sex],
      ['Civil status', p.civilStatus],
      ['Mobile', p.mobile],
      ['Occupation', p.occupation],
      ['Sitio / Purok', p.purok],
      ['Address', p.address],
      ['Housing ownership', p.household?.housingOwnership],
    ];
    return fields.filter(([, v]) => !recorded(v)).map(([k]) => k);
  });
  /**
   * The line under the profile's percentage. It never says something is missing beside 100%, nor that everything is
   * recorded below it: when the missing details are ones this page does not show, it names the app's parts not complete.
   */
  /** In a narrow card an email address breaks behind its @, not inside a word (30 Dec 2026). */
  protected emailParts(email: string | null | undefined): [string, string] {
    const e = email || 'Not recorded',
      cut = e.indexOf('@') + 1;
    return [e.slice(0, cut), e.slice(cut)];
  }
  protected readonly completeNote = computed(() => {
    const p = this.r();
    if (!p) return '';
    const missing = this.notRecorded();
    if (missing.length) return 'Not recorded: ' + missing.join(', ');
    if (p.completeness >= 100) return 'Every required detail is recorded';
    const parts = Object.entries(p.completenessSections?.sections ?? {})
      .filter(([, state]) => state !== 'Complete')
      .map(([key]) => PROFILE_PARTS[key] ?? key);
    return parts.length ? 'Not complete: ' + parts.join(', ') : 'Some required details are not recorded';
  });
  /** The walk-in's details sheet, in three groups; an empty field has Add when the person may fill it in. */
  protected readonly sheet = computed(() => {
    const p = this.r();
    if (!p) return [];
    const edit = this.canEdit();
    const row = (label: string, value: string | null | undefined, add: string | null, tag = '', tone = ''): SheetRow => ({
      label,
      value: value ?? '',
      add: !value && edit ? add : null,
      tag: value ? tag : '',
      tone,
    });
    const home = [row('Sectors', this.opts(p.classes), 'classes'), row('Housing ownership', p.household?.housingOwnership?.trim(), null)];
    if (fourPsText(p.fourPsSince)) home.push(row(FOUR_PS_LABEL, fourPsText(p.fourPsSince), null));
    if (p.rsbsaNo) home.push(row('RSBSA number', p.rsbsaNo, null));
    if (p.fishrNo) home.push(row('FishR number', p.fishrNo, null));
    if (p.emergency?.name)
      home.push(row('Emergency contact', `${p.emergency.name} (${optionLabel(p.emergency.relationship)}) ${p.emergency.phone}`, null));
    return [
      {
        title: 'Personal',
        rows: [row('Date of birth', fmtDate(p.birthdate), 'birthdate'), row('Education', optionLabel(p.education), 'education')],
      },
      {
        title: 'Contact',
        rows: [
          row('Mobile', p.mobile, 'mobile', this.mobileLabel(), this.mobileTone()),
          row('Email', p.email, 'email'),
          // E2E 11 Dec 2026: the two fields are shown apart, as the app and the review show them, not joined into one line.
          row('Sitio / Purok', p.purok, 'purok'),
          row('Address', p.address, 'address'),
        ],
      },
      { title: 'Home and sectors', rows: home },
    ];
  });
  /** Add on an empty field: Correct details (or the mobile number form), with that field focused. */
  protected addField(name: string) {
    this.start(name === 'mobile' ? 'mobile' : 'correct');
    afterNextRender(
      () => {
        const el = this.host.nativeElement.querySelector<HTMLElement>(`[name="${name}"]`);
        const target = el instanceof HTMLFieldSetElement ? el.querySelector<HTMLElement>('input') : el;
        target?.focus();
        target?.scrollIntoView?.({ block: 'center' });
      },
      { injector: this.injector },
    );
  }
  /** More actions closes on a click anywhere else. */
  @HostListener('document:click', ['$event'])
  protected closeMenus(e: Event) {
    for (const d of Array.from(this.host.nativeElement.querySelectorAll<HTMLDetailsElement>('details.more[open]')))
      if (!d.contains(e.target as Node)) d.open = false;
  }

  private readSequence = 0;
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.readSequence++;
    });
    effect(() => {
      this.id();
      this.access.current();
      this.access.signedIn();
      untracked(() => void this.load());
    });
  }

  /**
   * Reads the resident. `refresh` (after Move or Revoke): the record on screen stays until the new one arrives, so
   * the page does not drop to "Loading the resident…" and lose its place (E2E 10 Dec 2026). `revoked`: the state a revoke
   * just saved; a read that still has the resident Verified started before it and does not bring the old word back.
   */
  async load(refresh = false, revoked?: Partial<ResidentDetail>) {
    const read = ++this.readSequence,
      id = this.id(),
      actor = this.access.signedIn(),
      person = this.access.current();
    const current = () =>
      !this.destroyed &&
      read === this.readSequence &&
      id === this.id() &&
      actor === this.access.signedIn() &&
      person === this.access.current() &&
      canOpenSub(person, 'residents', 'resident-registry');
    const keep = refresh && this.r()?.id !== undefined;
    if (!keep) {
      this.r.set(null);
      this.verification.set(null);
      this.attempts.set([]);
      this.residentId.set(null);
      this.unreadId.set(false);
      this.unreadVerification.set(false);
      // A refresh keeps the tab and the Requests count: the record stays on screen and its requests card is not read again.
      this.tab.set('overview');
      this.requestCount.set(null);
      this.page.set(0);
      this.allActivity.set(false);
    }
    this.mode.set('view');
    this.f.set({});
    this.why.set('');
    this.to.set('');
    this.failed.set('');
    this.saved.set('');
    this.mobile.set('');
    this.confirming.set(false);
    this.error.set('');
    this.missing.set('');
    if (!actor || !canOpenSub(person, 'residents', 'resident-registry')) {
      this.missing.set('Your current access does not include the resident registry.');
      return;
    }
    try {
      const got = await this.api.resident(id);
      if (!current()) return;
      const r = revoked && got.status === 'Verified' ? { ...got, ...revoked } : got;
      if (keep) {
        // The record and its badge change together, so the badge does not flash an older word.
        const v = await this.latestVerification(r);
        if (!current()) return;
        this.r.set(r);
        this.showVerification(v);
      } else {
        this.r.set(r);
        void this.findVerification(r, current);
      }
      // After Move or Revoke too: revoking suspends the ID.
      void this.findResidentId(r, current);
    } catch (e) {
      if (!current()) return;
      if (e instanceof ApiError && (e.status === 404 || e.status === 403))
        this.missing.set(e.status === 404 ? 'There is no resident with this link.' : describeError(e));
      else if (keep) this.failed.set(describeError(e) + ' The details shown may be out of date.');
      else this.error.set(describeError(e));
    }
  }

  /**
   * The latest verification (v1.1.1 `latest_verification_id`), for the link to its page and to show an open
   * info request as "Info requested" rather than Rejected.
   */
  private async findVerification(r: ResidentDetail, current: () => boolean = () => true) {
    this.verification.set(null);
    this.attempts.set([]);
    const v = await this.latestVerification(r);
    if (current() && this.r()?.id === r.id) this.showVerification(v);
  }
  private showVerification(v: Latest | 'unread' | null) {
    const got = v === 'unread' ? null : v;
    this.verification.set(got?.submission ?? null);
    this.attempts.set(got?.attempts ?? []);
    this.unreadVerification.set(v === 'unread');
  }
  /** Try again: only what couldn't be read, and only while the same record is on screen. */
  protected async readAgain() {
    const r = this.r(),
      read = this.readSequence,
      current = () => !this.destroyed && read === this.readSequence;
    if (!r || this.rereading()) return;
    this.rereading.set(true);
    try {
      await Promise.all([
        this.unreadVerification() ? this.findVerification(r, current) : null,
        this.unreadId() ? this.findResidentId(r, current) : null,
      ]);
    } finally {
      this.rereading.set(false);
    }
  }
  /**
   * The resident's ID card, read only by somebody who may open it under Resident IDs, and only for a resident who can have
   * one: it is issued with the verification, and a revoke suspends it. Only "there is none" leaves the line out. After a
   * read that failed the card shown before isn't kept: a revoke may just have suspended it.
   */
  private async findResidentId(r: ResidentDetail, current: () => boolean) {
    const has = r.status === 'Verified' || r.latest_verification_status === 'Revoked',
      may = canOpenSub(this.me(), 'digital-id', 'resident-ids') && can(this.me(), 'digital-id', 'Milagros Resident ID', 'View');
    let card: ResidentIdCard | null = null,
      unread = false;
    if (has && may)
      try {
        card = await this.api.residentId(r.residentNo);
      } catch (e) {
        unread = !noneHere(e);
      }
    if (!current() || this.r()?.id !== r.id) return;
    this.residentId.set(card?.account_id === r.id ? card : null);
    this.unreadId.set(unread);
  }
  /** The latest verification and every attempt of the resident (its `history`); null when there is none this person may open. */
  private async latestVerification(r: ResidentDetail): Promise<Latest | 'unread' | null> {
    if (!r.latest_verification_id || !canOpenSub(this.me(), 'residents', 'verification-queue')) return null;
    try {
      const d = await this.api.verification(r.latest_verification_id);
      return { submission: d.submission, attempts: Array.isArray(d.history) ? d.history : [] };
    } catch (e) {
      // Without it the link to it and its steps in History are missing: the page says so and offers to read it again.
      return noneHere(e) ? null : 'unread';
    }
  }

  protected start(mode: Mode) {
    if (this.typed.leave()) this.openForm(mode);
  }
  /** Opens a form afresh, without the question: after a conflict what was typed is put back on the latest details. */
  private openForm(mode: Mode) {
    const p = this.r()!;
    this.saved.set('');
    this.failed.set('');
    this.why.set('');
    this.to.set('');
    this.mobile.set(p.mobile ?? '');
    this.confirming.set(false);
    // FE-30: the mobile number has its own form (Add/Change mobile number), so Correct details never sends it.
    this.f.set({
      birthdate: p.birthdate,
      sex: p.sex as Form['sex'],
      civilStatus: p.civilStatus,
      email: p.email,
      occupation: p.occupation,
      education: p.education,
      purok: p.purok,
      address: p.address,
      classes: [...p.classes],
      rsbsa_no: p.rsbsaNo ?? null,
      fishr_no: p.fishrNo ?? null,
      four_ps_since: p.fourPsSince ?? null,
    });
    this.mode.set(mode);
    this.openedAs = this.formNow();
  }
  /** The open form as it was opened: only what the person changed since then counts as typed. */
  private openedAs = '';
  private formNow() {
    const mode = this.mode();
    return mode === 'view' ? '' : JSON.stringify([mode, this.f(), this.to(), this.why(), this.mobile()]);
  }
  /** Back or a link asks before a changed form (correct, move, revoke, mobile number) goes. */
  readonly typed = typedWork({
    read: () => ({ form: this.formNow() === this.openedAs ? '' : this.formNow() }),
    ask: 'This isn’t saved yet. Leave it and discard what you entered?',
    saved: () => this.mode() === 'view' || this.busy(),
  });
  protected cancel() {
    if (!this.typed.leave()) return;
    this.mode.set('view');
    this.failed.set('');
  }
  protected set<K extends keyof Form>(k: K, v: Form[K]) {
    this.f.update((f) => ({ ...f, [k]: v }));
  }
  protected toggleClass(c: string) {
    this.f.update((f) => {
      const has = (f.classes ?? []).includes(c);
      return { ...f, classes: has ? f.classes!.filter((x) => x !== c) : [...(f.classes ?? []), c] };
    });
  }
  /**
   * Only the fields that changed are sent. A registry number goes out trimmed, empty as null, and as null once its
   * sector is unticked (a person who is no longer a Farmer keeps no RSBSA number).
   */
  private diff(): Form {
    const p = this.r()!;
    const out: Form = {};
    const form = { ...this.f() };
    for (const n of REGISTRY_NUMBERS) form[n.key] = registryNo(form[n.key], (form.classes ?? []).includes(n.sector));
    form.four_ps_since = fourPsSince(form.four_ps_since, (form.classes ?? []).includes(FOUR_PS_SECTOR));
    for (const [k, v] of Object.entries(form) as [keyof Form, unknown][]) {
      const before = (p as unknown as Record<string, unknown>)[RECORD_KEY[k] ?? k];
      if (JSON.stringify(before ?? null) !== JSON.stringify(v ?? null)) (out as Record<string, unknown>)[k] = v;
    }
    return out;
  }
  protected readonly changed = () => Object.keys(this.diff()).length > 0;

  protected async saveCorrect(e: Event) {
    e.preventDefault();
    await this.run(async () => {
      const changes = this.diff();
      // v1.1.1: the reply is the record with its history, so nothing is read again.
      const saved = await this.api.correct(this.id(), { ...changes, expected_version: this.r()!.version });
      this.r.update((r) => ({ ...r!, ...saved, history: saved.history ?? r!.history }));
      return (
        'Saved. Changed: ' +
        Object.keys(changes)
          .map((k) => SAVED_WORDS[k] ?? k)
          .join(', ') +
        '.'
      );
    }, CORRECT_LABELS);
  }
  /** FE-30: Save number asks first; the confirmation says the number is marked Entered by staff. */
  protected askMobile(e: Event) {
    e.preventDefault();
    const n = this.newMobile();
    if (!n || n === this.r()?.mobile || this.busy()) return;
    this.failed.set('');
    this.confirming.set(true);
  }
  protected async saveMobile() {
    const n = this.newMobile();
    if (!n) return;
    await this.run(async () => {
      const saved = await this.api.correct(this.id(), { mobile: n, expected_version: this.r()!.version });
      this.r.update((r) => ({ ...r!, ...saved, history: saved.history ?? r!.history }));
      return 'Saved. Mobile number ' + n + ', entered by staff.';
    }, MOBILE_LABELS);
  }
  /** FE-31: Remove number asks first; the reason goes to the audit log. */
  protected askRemove(e: Event) {
    e.preventDefault();
    if (this.why().trim().length < 3 || this.busy()) return;
    this.failed.set('');
    this.confirming.set(true);
  }
  protected async removeMobile() {
    const reason = this.why().trim();
    await this.run(async () => {
      const saved = await this.api.removeMobile(this.id(), reason, this.r()!.version);
      this.r.update((r) => ({ ...r!, ...saved, history: saved.history ?? r!.history }));
      return 'Mobile number removed. The resident can verify a new one in the app.';
    }, REMOVE_LABELS);
  }
  protected async saveTransfer(e: Event) {
    e.preventDefault();
    await this.run(async () => {
      const to = this.to();
      await this.api.transfer(this.id(), to, this.why().trim());
      await this.load(true);
      return 'Moved to ' + barangayName(to) + '.';
    });
  }
  /**
   * E2E 11 Dec 2026: the header kept "Verified" after a revoke until a reload. It changed only when the re-read below
   * landed (a second read after the first, and the detail read re-syncs the registry first), and that read could still
   * carry the record as it was. The header now follows the revoke's own reply at once, and the re-read cannot undo it.
   */
  protected async saveRevoke(e: Event) {
    e.preventDefault();
    await this.run(async () => {
      const reply = await this.api.revoke(this.id(), this.why().trim());
      const revoked: Partial<ResidentDetail> = {
        status: reply?.resident?.status ?? 'Rejected',
        queue: reply?.resident?.queue ?? 'Rejected',
        latest_verification_status: 'Revoked',
        ...(reply?.submission?.id ? { latest_verification_id: reply.submission.id } : {}),
      };
      this.r.update((r) => (r ? { ...r, ...revoked } : r));
      const s = reply?.submission;
      if (s) this.verification.update((v) => (v && v.id === s.id ? { ...v, ...s } : v));
      await this.load(true, revoked);
      return 'Verification revoked. The resident can submit again.';
    });
  }

  private async run(work: () => Promise<string>, labels?: FieldLabels) {
    if (this.busy()) return;
    this.busy.set(true);
    this.failed.set('');
    try {
      const msg = await work();
      this.mode.set('view');
      this.saved.set(msg);
      this.toasts.success(msg);
      // The form below closes; bring the saved note (top card) into view if the page was scrolled past it.
      afterNextRender(() => document.getElementById('rp-saved')?.scrollIntoView?.({ block: 'nearest' }), { injector: this.injector });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
        // Someone saved first: load their version, and keep this person's own changes on top of it in the form.
        const was = this.mode(),
          mine = was === 'correct' ? this.diff() : null,
          typed = this.mobile(),
          reason = this.why();
        await this.load();
        if (mine && this.r()) {
          this.openForm('correct');
          this.f.update((f) => ({ ...f, ...mine }));
          this.failed.set(describeError(e) + ' The form now has their changes, with yours kept. Check it and save again.');
        } else if (was === 'mobile' && this.r() && !this.verifiedMobile()) {
          this.openForm('mobile');
          this.mobile.set(typed);
          this.failed.set(describeError(e) + ' The latest details are loaded. Check the number and save again.');
        } else if (was === 'unmobile' && this.r() && this.verifiedMobile()) {
          this.openForm('unmobile');
          this.why.set(reason);
          this.failed.set(describeError(e) + ' The latest details are loaded. Check the number and remove it again.');
        } else this.failed.set(describeError(e) + ' The latest details are loaded.');
      } else if (e instanceof ApiError && e.code === 'MOBILE_VERIFIED_BY_RESIDENT') {
        // FE-31: the resident verified a number in the meantime; the record now offers Remove number only.
        await this.load();
        this.failed.set(describeError(e));
      } else this.failed.set(describeError(e, labels));
    } finally {
      this.busy.set(false);
      this.confirming.set(false);
    }
  }
  protected initialsOf = initials;
  protected date = fmtDate;
  protected label = historyLabel;
}
