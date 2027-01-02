import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub, visibleBarangays } from '../core/access';
import { optionLabel } from '../core/display-text';
import { BARANGAYS } from '../core/barangays';
import { tabByKey } from '../core/nav';
import { PageData } from '../core/page-data';
import { pageFor } from '../core/pages';
import { DUPLICATE_PAIRS, OPTIONS, ResidentStore, ageOf, parseBirthdate, secondOf } from '../core/resident-store';
import { FOUR_PS_LABEL, FOUR_PS_SECTOR, SEX, fourPsSince, fourPsText } from '../core/residents-api';
import { Icon, initials } from '../core/ui';
import { statusText, toneOf } from '../core/status';
import { NotHere } from './not-here';
import { FourPsSince } from '../shared/four-ps-since';
import { Toasts } from '../core/toast';

type View = 'profile' | 'verification' | 'household' | 'requests' | 'id' | 'history';
const VIEWS: View[] = ['profile', 'verification', 'household', 'requests', 'id', 'history'];

/** One resident: profile, verification, household, requests, Digital ID and history. */
@Component({
  selector: 'app-resident-page',
  host: { class: 'detail' },
  imports: [RouterLink, Icon, NotHere, FourPsSince],
  template: `
    @if (rec(); as r) {
      <section class="banner rise">
        <span class="avatar" style="width: var(--ctl-xl); height: var(--ctl-xl); font-size: var(--fs-lg); background: var(--brand); color: var(--white)">{{ initialsOf(r.name) }}</span>
        <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
          <h1>{{ r.name }}</h1>
          <p>{{ r.status === 'Verified' ? r.id : 'No Resident ID yet' }} · Brgy. {{ r.barangay }} · joined {{ r.joined }} · profile {{ r.completeness }}% complete</p>
        </div>
        <span class="pill" [class]="'pill tone-' + tone(r.status)">{{ r.status }}</span>
        @if (opens('resident-registry')) { <a class="btn" routerLink="/residents/resident-registry">Back to the registry</a> }
      </section>
      @if (openPair(); as ref) { <p class="note warn" role="status">A second sign-up looks like this resident ({{ ref }}) and is on hold. @if (opens('duplicate-accounts')) { <a routerLink="/residents/duplicate-accounts">Open Duplicate accounts</a> to settle it. } @else { Someone with Duplicate accounts in their access settles it. }</p> }

      <div class="tabs" role="tablist">
        @for (v of views(); track v.key) { <button type="button" role="tab" [attr.aria-selected]="view() === v.key" [class.on]="view() === v.key" (click)="view.set(v.key); editing.set(false)">{{ v.label }}</button> }
      </div>

      @switch (view()) {
        @case ('profile') {
          <section class="card stack" style="gap: var(--s-3)">
            <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
              <h2>Personal information</h2>
              @if (!editing()) { <button type="button" class="btn small" [disabled]="!canEdit()" (click)="startEdit()"><app-icon name="doc" [size]="16" />Correct details</button> }
            </div>
            @if (editing()) {
              <p class="note">The name is locked, as in the app. A change of name needs the resident to register again with their ID.</p>
              <div class="grid">
                <label class="field">Date of birth<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" [value]="draft().birthdate" (input)="set('birthdate', $any($event.target).value)" placeholder="8 Jun 1990" /></label>
                <label class="field">Sex<select (change)="set('sex', $any($event.target).value)">@for (o of sexes; track o) { <option [value]="o" [selected]="o === draft().sex">{{ opt(o) }}</option> }</select></label>
                <label class="field">Civil status<select (change)="set('civilStatus', $any($event.target).value)">@for (o of options.civilStatus; track o) { <option [selected]="o === draft().civilStatus">{{ o }}</option> }</select></label>
                <label class="field">Mobile number<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" [value]="draft().mobile" (input)="set('mobile', $any($event.target).value)" placeholder="09XX XXX XXXX" /></label>
                <label class="field">Email address<input type="text" [value]="draft().email" (input)="set('email', $any($event.target).value)" /></label>
                <label class="field">Barangay
                  <select [disabled]="!canMove()" (change)="set('barangay', $any($event.target).value)">@for (b of barangays; track b) { <option [selected]="b === draft().barangay">{{ b }}</option> }</select>
                  @if (!canMove()) { <span class="muted">Only someone who sees the whole LGU can move a resident to another barangay.</span> }
                </label>
                <label class="field">Sitio / Purok<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" [value]="draft().purok" (input)="set('purok', $any($event.target).value)" /></label>
                <label class="field">Occupation<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" [value]="draft().occupation" (input)="set('occupation', $any($event.target).value)" /></label>
                <label class="field">Educational attainment<select (change)="set('education', $any($event.target).value)">@for (o of options.education; track o) { <option [value]="o" [selected]="o === draft().education">{{ opt(o) }}</option> }</select></label>
              </div>
              <fieldset style="border: 0; margin: 0; padding: 0" class="wrap" [style.gap]="'var(--s-1) var(--s-4)'">
                <legend class="muted" style="padding-bottom: var(--s-1)">Classifications</legend>
                @for (c of options.classes; track c) { <label class="tick"><input type="checkbox" [checked]="draft().classes.includes(c)" (change)="toggleClass(c)" /> {{ opt(c) }}</label> }
              </fieldset>
              <!-- Sakuna step 5 (Kim, 19 Nov 2026): a Farmer's RSBSA number and a Fisherfolk's FishR number, while that sector is ticked. -->
              @if (draft().classes.includes('Farmer') || draft().classes.includes('Fisherfolk') || draft().classes.includes(fourPs)) {
                <div class="grid">
                  @if (draft().classes.includes('Farmer')) { <label class="field">RSBSA number (Optional)<input type="text" name="rsbsaNo" maxlength="40" autocomplete="off" [value]="draft().rsbsaNo" (input)="set('rsbsaNo', $any($event.target).value)" /></label> }
                  @if (draft().classes.includes('Fisherfolk')) { <label class="field">FishR number (Optional)<input type="text" name="fishrNo" maxlength="40" autocomplete="off" [value]="draft().fishrNo" (input)="set('fishrNo', $any($event.target).value)" /></label> }
                  @if (draft().classes.includes(fourPs)) { <app-four-ps-since [value]="draft().fourPsSince" (change)="set('fourPsSince', $event ?? '')" /> }
                </div>
              }
              @if (error()) { <p class="note bad" role="alert">{{ error() }}</p> }
              <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn primary" (click)="save()">Save the correction</button><button type="button" class="btn" (click)="editing.set(false)">Cancel</button></div>
            } @else {
              <dl class="facts">
                <div><dt>Date of birth</dt><dd>{{ r.birthdate }} · {{ r.age }} years old</dd></div>
                <div><dt>Sex · Civil status</dt><dd>{{ opt(r.sex) }} · {{ r.civilStatus }}</dd></div>
                <div><dt>Mobile number</dt><dd>{{ r.mobile }}</dd></div>
                <div><dt>Email address</dt><dd>{{ r.email }}</dd></div>
                <div><dt>Address</dt><dd>{{ r.address }}</dd></div>
                <div><dt>Occupation</dt><dd>{{ r.occupation }}</dd></div>
                <div><dt>Educational attainment</dt><dd>{{ opt(r.education) }}</dd></div>
                <div><dt>Classifications</dt><dd>{{ r.classes.length ? opts(r.classes) : 'None selected' }}</dd></div>
                @if (r.rsbsaNo) { <div><dt>RSBSA number</dt><dd>{{ r.rsbsaNo }}</dd></div> }
                @if (r.fishrNo) { <div><dt>FishR number</dt><dd>{{ r.fishrNo }}</dd></div> }
                @if (since(r.fourPsSince); as s) { <div><dt>{{ sinceLabel }}</dt><dd>{{ s }}</dd></div> }
                <div><dt>Emergency contact</dt><dd>{{ r.emergency.name }} · {{ r.emergency.relationship }} · {{ r.emergency.phone }}</dd></div>
              </dl>
              @if (saved()) { <p class="did-note" role="status">{{ saved() }}</p> }
              @if (!canEdit()) { <p class="muted">You can view this, but your access does not include: Edit.</p> }
              <p class="muted">Sample details. Mobile numbers are masked and are not real.</p>
            }
          </section>
        }
        @case ('verification') {
          <div class="wrap" style="gap: var(--s-3); align-items: flex-start">
            <section class="card stack" style="flex: 999 1 420px; min-width: 0; gap: var(--s-3)">
              <h2>What the resident submitted</h2>
              <dl class="facts">
                <div><dt>Valid ID</dt><dd>{{ r.idShown.type }} · front photo · uploaded {{ r.idShown.uploaded }}</dd></div>
                <div><dt>Face check</dt><dd>Complete</dd></div>
                <div><dt>Terms and privacy</dt><dd>Acknowledged</dd></div>
                <div><dt>Registered through</dt><dd>Mobile App</dd></div>
              </dl>
              @for (c of checks(); track c.label) {
                <div class="line"><span>{{ c.label }}</span><span class="pill" [class]="'pill tone-' + (c.ok ? 'green' : 'gold')">{{ c.note }}</span></div>
              }
              @if (r.rejection; as x) {
                <div class="note bad"><b>Reason given to the resident ({{ x.when }}):</b> {{ x.reason }}<br /><b>What to fix:</b> {{ x.fixes }}</div>
              }
              <p class="muted">ID photos are not kept in this demo, so none is shown. The findings above are samples.</p>
            </section>
            <section class="card stack" style="flex: 1 1 300px; gap: var(--s-2)" aria-labelledby="rv-h">
              <h2 id="rv-h">Verification</h2>
              <span class="pill" style="align-self: flex-start" [class]="'pill tone-' + tone(r.queue)">{{ r.queue }}</span>
              @switch (r.queue) {
                @case ('Verified') {
                  <p class="muted" style="line-height: 1.5">Dokyu, Tulong and the Resident ID are unlocked for this resident.</p>
                  @if (revoking()) {
                    <label class="field">Why is the verification being taken back?<span class="req-mark" aria-hidden="true">*</span><textarea rows="2" aria-required="true" [value]="why()" (input)="why.set($any($event.target).value)" placeholder="Moved out of Milagros."></textarea></label>
                    <span class="muted" style="line-height: 1.5">They become unverified, lose the Resident ID, and read this reason in the app. They may submit again. Requests already filed are not changed.</span>
                    <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn danger" [disabled]="why().trim().length < 10" (click)="revoke()">Revoke the verification</button><button type="button" class="btn" (click)="revoking.set(false)">Cancel</button></div>
                  } @else {
                    <button type="button" class="btn danger" [disabled]="!canVerify()" (click)="why.set(''); revoking.set(true)">Revoke verification</button>
                    @if (!canVerify()) { <p class="muted">You can view this, but your access does not include: Verify.</p> }
                  }
                }
                @case ('Under Review') {
                  <p class="muted" style="line-height: 1.5">On hold: this sign-up looks like an existing resident ({{ r.duplicateOf }}). Settle the pair first.</p>
                  @if (opens('duplicate-accounts')) { <a class="btn primary" routerLink="/residents/duplicate-accounts">Open Duplicate accounts</a> } @else { <p class="muted">Duplicate accounts is not in your access. Someone who has it settles the pair.</p> }
                }
                @case ('Rejected') {
                  @if (r.blocked) {
                    <p class="muted" style="line-height: 1.5">Confirmed as a second account of a verified resident ({{ r.duplicateOf }}). Milagros allows one verified account per resident, so this one cannot be verified. It is not deleted.</p>
                  } @else {
                  <p class="muted" style="line-height: 1.5">The resident sees the reason in the app and can resubmit. There is no separate appeal: a resubmission is reviewed again.</p>
                  <button type="button" class="btn primary" [disabled]="!canVerify()" (click)="resubmitted()">Resident resubmitted</button>
                  }
                }
                @default {
                  <p class="muted" style="line-height: 1.5">{{ r.waiting ? 'Waiting ' + r.waiting + '. ' : '' }}Go through the review, then approve or reject with a reason.</p>
                  <a class="btn primary" [class.off]="!canVerify()" [routerLink]="canVerify() ? ['/residents/resident', r.id, 'review'] : null" [attr.aria-disabled]="!canVerify()">Start the review</a>
                }
              }
              @if (!canVerify() && r.queue !== 'Verified') { <p class="muted">You can view this, but your access does not include: Verify.</p> }
            </section>
          </div>
        }
        @case ('household') {
          <section class="card stack" style="gap: var(--s-3)">
            <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
              <h2>{{ r.household.familyName }}</h2>
              <a class="btn small" [routerLink]="['/residents/household', r.household.id]">Open the household</a>
            </div>
            <dl class="facts">
              <div><dt>Household ID · Family ID</dt><dd>{{ r.household.id }} · {{ r.household.familyId }}</dd></div>
              <div><dt>Head of family</dt><dd>{{ r.name }}</dd></div>
              <div><dt>People living in household</dt><dd>{{ r.household.members.length + 1 }}</dd></div>
              <div><dt>Residence</dt><dd>{{ opt(r.household.ownership) }} · {{ opt(r.household.type) }}</dd></div>
            </dl>
            @for (m of r.household.members; track m.name) {
              <div class="line"><span><b>{{ m.name }}</b><small>{{ opt(m.relationship) }} · {{ m.age }} yrs · {{ m.sex }}</small></span><span class="muted">{{ m.hasAccount ? 'Has an app account' : 'No app account' }}</span></div>
            }
            @if (!r.household.members.length) { <p class="muted">No family members added yet.</p> }
          </section>
        }
        @case ('requests') {
          <section class="card stack" style="gap: var(--s-2)">
            <h2>Dokyu requests and Tulong applications</h2>
            @for (q of requests(); track q.id) {
              <a class="line" [routerLink]="['/requests', q.tab, q.id]"><span><b>{{ q.item }}</b><small>{{ q.id }} · {{ q.tab === 'dokyu' ? 'Dokyu' : 'Tulong' }}</small></span><span class="pill" [class]="'pill tone-' + tone(q.status)">{{ statusText(q.status) }}</span></a>
            }
            @if (!requests().length) { <p class="muted">{{ r.status === 'Verified' ? 'None that you can open. You see only the services and programs in your access.' : 'None. Requests open once the resident is verified.' }}</p> }
          </section>
        }
        @case ('id') {
          <section class="card stack" style="gap: var(--s-3)">
            <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
              <h2>Resident ID</h2>
              <span class="pill" [class]="'pill tone-' + tone(r.card.status)">{{ r.card.status }}</span>
            </div>
            @if (r.card.status === 'Not issued') {
              <p class="muted" style="line-height: 1.5">The Resident ID is locked in the app until the resident is verified. It is issued automatically on approval.</p>
            } @else {
              <dl class="facts">
                <div><dt>Resident number</dt><dd>{{ r.card.number }}</dd></div>
                <div><dt>Issued · Valid until</dt><dd>{{ r.card.issued }} · {{ r.card.until }}</dd></div>
                @if (canSeeId()) { <div><dt>Government IDs in the wallet</dt><dd>{{ walletText() }}</dd></div> }
              </dl>
              @if (canSeeId()) { <a class="btn primary" style="align-self: flex-start" [routerLink]="['/digital-id/card', r.id]">Open the ID</a> }
              @else { <p class="muted">Opening the ID needs access to the Resident ID tab.</p> }
            }
          </section>
        }
        @case ('history') {
          <section class="card stack" style="gap: var(--s-2)">
            <h2>History</h2>
            @for (h of r.history.slice().reverse(); track $index) { <div class="line"><span>{{ h.what }}</span><span class="muted">{{ h.by }} · {{ h.at }}</span></div> }
          </section>
        }
      }
    } @else {
      <app-not-here what="resident" why="They may be outside your barangays, or the link may be wrong." />
    }
  `,
  styles: [`.off { opacity: .5; pointer-events: none; }`],
})
export class ResidentPage {
  protected readonly statusText = statusText;
  /** An option value as shown, in sentence case (the value kept stays as it is). */
  protected readonly opt = optionLabel;
  protected readonly sexes = SEX;
  protected readonly fourPs = FOUR_PS_SECTOR;
  protected readonly since = fourPsText;
  protected readonly sinceLabel = FOUR_PS_LABEL;
  protected readonly opts = (list: string[]) => list.map(optionLabel).join(', ');
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly store = inject(ResidentStore);
  private readonly data = inject(PageData);
  private readonly route = inject(ActivatedRoute);
  private readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id') ?? '')), { initialValue: '' });
  protected readonly options = OPTIONS;
  protected readonly view = signal<View>(
    VIEWS.includes(this.route.snapshot.queryParamMap.get('view') as View)
      ? (this.route.snapshot.queryParamMap.get('view') as View)
      : 'profile',
  );
  protected readonly editing = signal(false);
  protected readonly saved = signal('');
  protected readonly error = signal('');
  protected readonly barangays = BARANGAYS.map((b) => b.name);
  protected readonly revoking = signal(false);
  protected readonly why = signal('');
  /** Moving a resident out of a barangay takes them out of its staff's view, so it is for whole-LGU people. */
  protected readonly canMove = computed(() => this.canEdit() && visibleBarangays(this.access.current(), tabByKey('residents')) === null);
  protected readonly draft = signal({
    barangay: '',
    birthdate: '',
    sex: '',
    civilStatus: '',
    mobile: '',
    email: '',
    purok: '',
    occupation: '',
    education: '',
    classes: [] as string[],
    rsbsaNo: '',
    fishrNo: '',
    fourPsSince: '',
  });

  protected readonly rec = computed(() => this.store.forResidents().find((r) => r.id === this.id()) ?? null);
  protected readonly canEdit = computed(() => can(this.access.current(), 'residents', 'Resident registry', 'Edit'));
  protected readonly canVerify = computed(() => can(this.access.current(), 'residents', 'Verification queue', 'Verify'));
  protected readonly canSeeId = computed(() => can(this.access.current(), 'digital-id', 'Milagros Resident ID', 'View'));
  protected readonly views = computed<{ key: View; label: string }[]>(() => [
    { key: 'profile', label: 'Profile' },
    { key: 'verification', label: 'Verification' },
    { key: 'household', label: 'Household (' + ((this.rec()?.household.members.length ?? 0) + 1) + ')' },
    { key: 'requests', label: 'Requests (' + this.requests().length + ')' },
    { key: 'id', label: 'Resident ID' },
    { key: 'history', label: 'History' },
  ]);
  protected readonly checks = computed(() => {
    const c = this.rec()?.checks ?? [true, true, true];
    return [
      { label: 'ID photo matches the selfie', ok: c[0], note: c[0] ? 'Matches' : 'Blurry photo' },
      { label: 'Address is in the barangay', ok: c[1], note: c[1] ? 'Confirmed' : 'Purok unclear' },
      { label: 'No duplicate account', ok: c[2], note: c[2] ? 'None found' : 'Possible duplicate' },
    ];
  });

  /** Their requests in the queues this person can open, limited to the items in their access. */
  protected readonly requests = computed(() => {
    const r = this.rec();
    if (!r) return [];
    const me = this.access.current();
    return (
      [
        ['dokyu', 'request-queue'],
        ['tulong', 'applications'],
      ] as const
    ).flatMap(([tab, slug]) => {
      if (!canOpenSub(me, tab, slug)) return [];
      const p = pageFor(tab, slug)!;
      const col = (k: string) => p.cols!.findIndex((c) => c.key === k);
      return this.data
        .rows(tab, slug)
        .filter((x) => String(x.cells[col('resident')]) === r.name)
        .map((x) => ({ tab, id: String(x.cells[col('ref')]), item: String(x.cells[col('item')]), status: String(x.cells[col('status')]) }));
    });
  });
  /** Only the ID types in the person's access are named. */
  protected readonly walletText = computed(() => {
    const mine = this.rec()!
      .wallet.filter((w) => can(this.access.current(), 'digital-id', w.short, 'View'))
      .map((w) => w.short);
    return mine.length ? mine.join(', ') + ' · added by the resident, not verified' : 'None added that you can see';
  });
  protected opens(slug: string) {
    return canOpenSub(this.access.current(), 'residents', slug);
  }
  /** The reference of an open duplicate pair this verified resident is part of. */
  protected readonly openPair = computed(() => {
    const r = this.rec();
    const pair = DUPLICATE_PAIRS.find((p) => p.name === r?.name);
    return pair && !this.store.outcomeOf(pair) && this.store.byName(secondOf(pair))?.queue === 'Under Review' ? pair.ref : '';
  });

  protected startEdit() {
    if (!this.canEdit()) return;
    const r = this.rec()!;
    this.draft.set({
      barangay: r.barangay,
      birthdate: r.birthdate,
      sex: r.sex,
      civilStatus: r.civilStatus,
      mobile: r.mobile,
      email: r.email,
      purok: r.purok,
      occupation: r.occupation,
      education: r.education,
      classes: [...r.classes],
      rsbsaNo: r.rsbsaNo,
      fishrNo: r.fishrNo,
      fourPsSince: r.fourPsSince,
    });
    this.error.set('');
    this.saved.set('');
    this.editing.set(true);
  }
  protected set(
    key:
      | 'barangay'
      | 'birthdate'
      | 'sex'
      | 'civilStatus'
      | 'mobile'
      | 'email'
      | 'purok'
      | 'occupation'
      | 'education'
      | 'rsbsaNo'
      | 'fishrNo'
      | 'fourPsSince',
    value: string,
  ) {
    this.draft.update((d) => ({ ...d, [key]: value }));
  }
  protected toggleClass(c: string) {
    this.draft.update((d) => ({ ...d, classes: d.classes.includes(c) ? d.classes.filter((x) => x !== c) : [...d.classes, c] }));
  }
  protected save() {
    const d = this.draft();
    if (!this.canEdit()) return;
    const born = parseBirthdate(d.birthdate);
    const age = ageOf(d.birthdate);
    if (!born || age === null || age < 0 || age > 120)
      return this.error.set('Please enter a real date of birth as day, month and year, for example 8 Jun 1990.');
    // The app's own messages and its mobile number rule. Sample numbers are masked with X.
    if (!d.mobile.trim()) return this.error.set('Please enter your mobile number.');
    if (!/^(09[\dX]{9}|\+639[\dX]{9})$/.test(d.mobile.replace(/[\s-]/g, '')))
      return this.error.set('Please enter a valid mobile number (e.g. 09XX XXX XXXX).');
    if (d.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim()))
      return this.error.set('Please enter a valid email address, or leave it blank.');
    if (!d.purok.trim()) return this.error.set('Please enter your Sitio / Purok.');
    if (!d.occupation.trim()) return this.error.set('Please enter your occupation.');
    if (d.barangay !== this.rec()!.barangay && (!this.canMove() || !this.barangays.includes(d.barangay)))
      return this.error.set('Only someone who sees the whole LGU can move a resident to another barangay.');
    // A registry number is kept only while its sector is ticked.
    const rsbsaNo = d.classes.includes('Farmer') ? d.rsbsaNo.trim() : '';
    const fishrNo = d.classes.includes('Fisherfolk') ? d.fishrNo.trim() : '';
    const since = fourPsSince(d.fourPsSince, d.classes.includes(FOUR_PS_SECTOR)) ?? '';
    this.store.edit(
      this.rec()!,
      {
        ...d,
        birthdate: d.birthdate.trim(),
        mobile: d.mobile.trim(),
        purok: d.purok.trim(),
        occupation: d.occupation.trim(),
        email: d.email.trim(),
        rsbsaNo,
        fishrNo,
        fourPsSince: since,
      },
      this.access.actor(),
    );
    this.editing.set(false);
    this.saved.set('Saved. The correction is in the History tab.');
    this.toasts.success(this.saved());
  }
  protected revoke() {
    if (!this.canVerify() || this.why().trim().length < 10) return;
    this.store.revoke(this.rec()!, this.why().trim(), this.access.actor());
    this.revoking.set(false);
  }

  protected resubmitted() {
    if (this.canVerify() && !this.rec()!.blocked) this.store.decide(this.rec()!, 'Resubmitted', this.access.actor());
  }
  protected tone = toneOf;
  protected initialsOf = initials;
}
