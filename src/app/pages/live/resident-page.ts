import { Component, DestroyRef, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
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
  QueueRow,
  REGISTRY_NUMBERS,
  ResidentDetail,
  ResidentPatch,
  ResidentsApi,
  SEX,
  historyLabel,
  mobileSourceLabel,
  phMobile,
  registryNo,
  verificationLabel,
} from '../../core/residents-api';
import { Icon, initials } from '../../core/ui';
import { NotHere } from '../not-here';
import { ConfirmDialog } from './live-bits';
import { Toasts } from '../../core/toast';
import { fmtDate } from '../../core/dates';
import { toneOf } from '../../core/status';

type Mode = 'view' | 'correct' | 'mobile' | 'unmobile' | 'transfer' | 'revoke';
/** FE-30: the mobile number form names its one field when the server refuses it. */
const MOBILE_LABELS: FieldLabels = { '/mobile': 'Mobile number' };
/** FE-31: Remove number names its reason field when the server refuses it. */
const REMOVE_LABELS: FieldLabels = { '/reason': 'Reason for removing the number' };
/** Correct details names a refused registry number by its label. */
const CORRECT_LABELS: FieldLabels = { '/rsbsa_no': 'RSBSA number', '/fishr_no': 'FishR number' };
/** How a sent key reads in "Saved. Changed: …"; the record keeps the registry numbers in camelCase. */
const SAVED_WORDS: Record<string, string> = { classes: 'sectors', rsbsa_no: 'RSBSA number', fishr_no: 'FishR number' };
const RECORD_KEY: Record<string, string> = { rsbsa_no: 'rsbsaNo', fishr_no: 'fishrNo' };
type Form = Omit<ResidentPatch, 'expected_version'>;

/** One resident from the server (API mode): details, and Correct details, Move barangay and Revoke as their access allows. */
@Component({
  selector: 'app-live-resident-page',
  imports: [RouterLink, NotHere, Icon, ConfirmDialog, ResidentRequestsCard],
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
        <a class="back" routerLink="/residents/resident-registry"><app-icon name="back" [size]="16" />Resident registry</a>
        <section class="card stack" style="gap: var(--s-3)">
          <div class="wrap" style="align-items: center; gap: var(--s-3)">
            <span class="avatar tone-blue" style="width: var(--ctl-xl); height: var(--ctl-xl); font-size: var(--fs-lg)">{{ initialsOf(p.name) }}</span>
            <div class="stack" style="gap: var(--s-0); flex: 1 1 240px">
              <h1 style="font-size: var(--fs-2xl); font-weight: 600">{{ p.name }}</h1>
              <span class="muted">{{ p.residentNo }} · Brgy. {{ p.barangay }} · joined {{ date(p.joined) }} · {{ sourceWords(p.source) }}</span>
            </div>
            <span class="pill" [class]="'pill tone-' + tone()">{{ statusLabel() }}</span>
          </div>
          @if (p.deceasedOn) { <p class="wrap"><span class="pill tone-slate">Deceased · {{ date(p.deceasedOn) }}</span></p> }
          @else if (p.movedOutOn) { <p class="wrap"><span class="pill tone-slate">Moved out · {{ date(p.movedOutOn) }}{{ p.movedTo ? ' · to ' + p.movedTo : '' }}</span></p> }
          @if (p.duplicate_status === 'open') { <p class="note warn">This account is in an open pair in Duplicate accounts.@if (canDuplicates()) { <a class="link" routerLink="/residents/duplicate-accounts">Open Duplicate accounts</a> }</p> }
          <!-- QA (10 Dec 2026): a record staff added has no sign-in, so it can't be verified here; say how it gets there. -->
          @if (statusLabel() === 'Unverified' && p.source !== 'Mobile App') { <p class="note">Unverified: staff added this record, so it has no sign-in and can't be verified from here. If this resident signs up in the Milagros app, the two records appear under Verification › Duplicates to be matched; their ID is then checked in Verification.</p> }
          @if (statusLabel() === 'Info requested' && (p.info_request ?? verification()?.info_request); as ir) { <p class="note">Asked for more information on {{ date(ir.requested_at) }} by {{ ir.requested_by }}: {{ ir.message }}</p> }
          @if (saved()) { <p id="rp-saved" class="note ok" role="status">{{ saved() }}</p> }
          @if (mode() === 'view') {
            @if (failed()) { <p class="note bad" role="alert">{{ failed() }}</p> }
            <div class="wrap" style="gap: var(--s-2)">
              @if (canEdit()) { <button type="button" class="btn" (click)="start('correct')">Correct details</button> }
              <!-- FE-31 (owner, 19 Nov 2026): a number the resident verified is theirs; staff may only remove it, with a reason. -->
              @if (canEdit() && verifiedMobile()) { <button type="button" class="btn" (click)="start('unmobile')">Remove number</button> }
              @else if (canEdit()) { <button type="button" class="btn" (click)="start('mobile')">{{ p.mobile ? 'Change mobile number' : 'Add mobile number' }}</button> }
              @if (canTransfer()) { <button type="button" class="btn" (click)="start('transfer')">Move to another barangay</button> }
              @if (canRevoke()) { <button type="button" class="btn danger" (click)="start('revoke')">Revoke verification</button> }
              @if (verification(); as v) { <a class="btn" [routerLink]="['/residents/verification', v.id]">{{ v.can_review && canVerify() ? 'Review the verification' : 'Open the verification' }}</a> }
              @if (p.householdId && canHouseholds()) { <a class="btn" [routerLink]="['/residents/household', p.householdId]">Open the household</a> }
            </div>
            @if (!canEdit() && !canRevoke()) { <p class="muted">You can view this resident. Your access does not include changing their record.</p> }
          }
        </section>

        @switch (mode()) {
          @case ('correct') {
            <form class="card stack" style="gap: var(--s-3)" (submit)="saveCorrect($event)" aria-labelledby="c-h">
              <h2 id="c-h">Correct details</h2>
              <p class="muted">The name is locked: a resident changes it with a new verification. To move barangay, use Move to another barangay.</p>
              <div class="grid">
                <label class="field">Date of birth<input type="date" [value]="f().birthdate ?? ''" (input)="set('birthdate', $any($event.target).value || null)" /></label>
                <label class="field">Sex<select (change)="set('sex', $any($event.target).value || null)"><option value="">Not recorded</option>@for (o of sexes; track o) { <option [value]="o" [selected]="f().sex === o">{{ o }}</option> }</select></label>
                <label class="field">Civil status<select (change)="set('civilStatus', $any($event.target).value || null)"><option value="">Not recorded</option>@for (o of civil; track o) { <option [value]="o" [selected]="f().civilStatus === o">{{ o }}</option> }</select></label>
                <label class="field">Email (contact)<input type="email" [value]="f().email ?? ''" (input)="set('email', $any($event.target).value || null)" /></label>
                <label class="field">Occupation<input name="occupation" [value]="f().occupation ?? ''" (input)="set('occupation', $any($event.target).value || null)" /></label>
                <label class="field">Education<select (change)="set('education', $any($event.target).value || null)"><option value="">Not recorded</option>@for (o of education; track o) { <option [value]="o" [selected]="f().education === o">{{ opt(o) }}</option> }</select></label>
                <label class="field">Sitio / Purok<input [value]="f().purok ?? ''" (input)="set('purok', $any($event.target).value || null)" /></label>
              </div>
              <label class="field">Address<input [value]="f().address ?? ''" (input)="set('address', $any($event.target).value || null)" /></label>
              <fieldset class="stack" style="gap: var(--s-1); border: 0; padding: 0; margin: 0"><legend class="muted">Sectors</legend>
                <div class="wrap" style="gap: var(--s-1) var(--s-3)">@for (c of classes; track c) { <label class="tick"><input type="checkbox" [checked]="(f().classes ?? []).includes(c)" (change)="toggleClass(c)" /> {{ opt(c) }}</label> }</div>
                <!-- Sakuna step 5 (Kim, 19 Nov 2026): a Farmer's RSBSA number and a Fisherfolk's FishR number, while that sector is ticked. -->
                @if (shownNumbers().length) {
                  <div class="grid">@for (n of shownNumbers(); track n.key) { <label class="field">{{ n.label }} (optional)<input [name]="n.key" maxlength="40" autocomplete="off" [value]="f()[n.key] ?? ''" (input)="set(n.key, $any($event.target).value)" /></label> }</div>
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
              <label class="field">Mobile number<input type="tel" name="mobile" inputmode="tel" autocomplete="off" placeholder="09XX XXX XXXX" [value]="mobile()" (input)="mobile.set($any($event.target).value)" /></label>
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
              <label class="field">Reason for removing the number<input name="reason" autocomplete="off" placeholder="For example: SIM lost, resident asked at the hall" [value]="why()" (input)="why.set($any($event.target).value)" /></label>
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
              <label class="field">New barangay<select (change)="to.set($any($event.target).value)"><option value="">Choose a barangay</option>@for (b of barangays; track b) { @if (b !== p.barangay) { <option [value]="b">{{ b }}</option> } }</select></label>
              <label class="field">Reason (kept in the record)<textarea rows="2" [value]="why()" (input)="why.set($any($event.target).value)"></textarea></label>
              @if (failed()) { <p class="note bad" role="alert">{{ failed() }}</p> }
              <div class="wrap" style="gap: var(--s-2)"><button type="submit" class="btn primary" [disabled]="busy() || !to() || why().trim().length < 3">{{ busy() ? 'Moving…' : 'Move the resident' }}</button><button type="button" class="btn" (click)="cancel()">Cancel</button></div>
            </form>
          }
          @case ('revoke') {
            <form class="card stack" style="gap: var(--s-3)" (submit)="saveRevoke($event)" aria-labelledby="v-h">
              <h2 id="v-h">Revoke verification</h2>
              <p class="note warn">{{ p.name }} becomes unverified, with your reason on record, and can submit again. Requests already filed are not changed.</p>
              <label class="field">Reason the resident reads (at least 10 characters)<textarea rows="2" [value]="why()" (input)="why.set($any($event.target).value)"></textarea></label>
              @if (failed()) { <p class="note bad" role="alert">{{ failed() }}</p> }
              <div class="wrap" style="gap: var(--s-2)"><button type="submit" class="btn primary" [disabled]="busy() || why().trim().length < 10">{{ busy() ? 'Revoking…' : 'Revoke verification' }}</button><button type="button" class="btn" (click)="cancel()">Cancel</button></div>
            </form>
          }
        }

        @if (mode() === 'correct') {
          <p class="muted">The current details are in the form above.</p>
        } @else {
        <section class="card stack" style="gap: var(--s-3)" aria-labelledby="d-h">
          <h2 id="d-h">Details</h2>
          <dl class="facts">
            <div><dt>Date of birth</dt><dd>{{ date(p.birthdate) || 'Not recorded' }}@if (p.age !== null) { ({{ p.age }}) }</dd></div>
            <div><dt>Sex</dt><dd>{{ p.sex || 'Not recorded' }}</dd></div>
            <div><dt>Civil status</dt><dd>{{ p.civilStatus || 'Not recorded' }}</dd></div>
            <div><dt>Mobile</dt><dd>{{ p.mobile || 'Not recorded' }}@if (mobileLabel(); as ml) {{{ ' ' }}<span class="pill" [class]="'pill tone-' + mobileTone()" style="margin-left: var(--s-1)">{{ ml }}</span> }</dd></div>
            <div><dt>Email</dt><dd>{{ p.email || 'Not recorded' }}</dd></div>
            <div><dt>Occupation</dt><dd>{{ p.occupation || 'Not recorded' }}</dd></div>
            <div><dt>Education</dt><dd>{{ opt(p.education) || 'Not recorded' }}</dd></div>
            <div><dt>Address</dt><dd>{{ fullAddress(p) || 'Not recorded' }}</dd></div>
            <div><dt>Housing ownership</dt><dd>{{ p.household?.housingOwnership?.trim() || 'Not recorded' }}</dd></div>
            <div><dt>Sectors</dt><dd>{{ p.classes.length ? opts(p.classes) : 'None' }}</dd></div>
            @if (p.rsbsaNo) { <div><dt>RSBSA number</dt><dd>{{ p.rsbsaNo }}</dd></div> }
            @if (p.fishrNo) { <div><dt>FishR number</dt><dd>{{ p.fishrNo }}</dd></div> }
            <div><dt>Profile complete</dt><dd>{{ p.completeness }}%</dd></div>
            @if (p.emergency?.name) { <div><dt>Emergency contact</dt><dd>{{ p.emergency!.name }} ({{ opt(p.emergency!.relationship) }}) {{ p.emergency!.phone }}</dd></div> }
          </dl>
        </section>
        }
        <app-resident-requests [accountId]="p.id" />
        @if (p.history?.length) {
          <section class="card stack" style="gap: var(--s-2)" aria-labelledby="h-h">
            <h2 id="h-h">History</h2>
            @for (h of p.history; track $index) { <div class="line"><span><b>{{ label(h) }}</b><small>{{ h.by ?? '' }} {{ date($any(h.at)) }}</small></span></div> }
          </section>
        }
      </div>
    }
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
  /** The address with its purok or sitio, as it was entered. */
  protected fullAddress(p: { address?: string | null; purok?: string | null }) {
    return [p.address, p.purok].filter((x) => !!x && x.trim()).join(', ');
  }

  /** An option value as shown, in sentence case (the value kept stays as it is). */
  protected readonly opt = optionLabel;
  protected readonly opts = (list: string[]) => list.map(optionLabel).join(', ');
  private readonly route = inject(ActivatedRoute);
  private readonly toasts = inject(Toasts);
  private readonly injector = inject(Injector);
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id') ?? '')), { initialValue: '' });
  private readonly access = inject(AccessService);
  private readonly api = inject(ResidentsApi);
  protected readonly r = signal<ResidentDetail | null>(null);
  protected readonly verification = signal<QueueRow | null>(null);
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
   * the page does not drop to "Loading the resident…" and lose its place (E2E 10 Dec 2026).
   */
  async load(refresh = false) {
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
      const r = await this.api.resident(id);
      if (!current()) return;
      if (keep) {
        // The record and its badge change together, so the badge does not flash an older word.
        const v = await this.latestVerification(r);
        if (!current()) return;
        this.r.set(r);
        this.verification.set(v);
      } else {
        this.r.set(r);
        void this.findVerification(r, current);
      }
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
    const v = await this.latestVerification(r);
    if (v && current() && this.r()?.id === r.id) this.verification.set(v);
  }
  private async latestVerification(r: ResidentDetail): Promise<QueueRow | null> {
    if (!r.latest_verification_id || !canOpenSub(this.me(), 'residents', 'verification-queue')) return null;
    try {
      return (await this.api.verification(r.latest_verification_id)).submission;
    } catch {
      // The link is a convenience; the queue page still lists it.
      return null;
    }
  }

  protected start(mode: Mode) {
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
    });
    this.mode.set(mode);
  }
  protected cancel() {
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
  protected async saveRevoke(e: Event) {
    e.preventDefault();
    await this.run(async () => {
      await this.api.revoke(this.id(), this.why().trim());
      await this.load(true);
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
          this.start('correct');
          this.f.update((f) => ({ ...f, ...mine }));
          this.failed.set(describeError(e) + ' The form now has their changes, with yours kept. Check it and save again.');
        } else if (was === 'mobile' && this.r() && !this.verifiedMobile()) {
          this.start('mobile');
          this.mobile.set(typed);
          this.failed.set(describeError(e) + ' The latest details are loaded. Check the number and save again.');
        } else if (was === 'unmobile' && this.r() && this.verifiedMobile()) {
          this.start('unmobile');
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
