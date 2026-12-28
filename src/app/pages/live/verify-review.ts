import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { ContentImages } from '../../core/content-image';
import { RecordTab } from '../../core/resident-groups';
import {
  ResidentsApi,
  Submission,
  VerificationDetail,
  revokedApart,
  verificationDecidedOn,
  verificationLabel,
} from '../../core/residents-api';
import { Icon, initials } from '../../core/ui';
import { NotHere } from '../not-here';
import { Toasts } from '../../core/toast';
import { fmtDate } from '../../core/dates';
import { sectorsOfClasses } from '../../core/sectors';
import { SectorChips } from '../sector-chips';
import { toneOf } from '../../core/status';
import { BackLink } from '../back-link';
import { typedWork } from '../../core/typed-work';
import { WAITING_PATH } from '../../core/waiting-residents';
import { WhoCanNote } from './who-can';

const QUEUE = '/residents/verification-queue';
const APPEALS = '/residents/rejected-and-appeals';
/** This page's address, before the verification's id. */
const RECORD = '/residents/verification/';

/**
 * One verification from the server (API mode): the resident's details and ID, the server's six checks, and
 * Approve (all six ticked) or Reject (a reason the resident reads and what to fix). Needs Verify on Verification queue.
 */
@Component({
  selector: 'app-live-verify-review',
  imports: [BackLink, RouterLink, NotHere, Icon, SectorChips, WhoCanNote],
  template: `
    @if (missing()) {
      <app-not-here what="verification" [why]="missing()" to="/residents/verification-queue" label="Back to the queue" />
    } @else if (!v()) {
      <div class="detail">
        @if (error()) { <div class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></div> }
        @else { <p class="note" role="status" aria-live="polite">Loading the verification…</p> }
      </div>
    } @else {
      @let d = v()!;
      <div class="detail rise">
        <a class="back" [appBackLink]="place().path" [backQuery]="place().query" #bk="back"><app-icon name="back" [size]="16" />{{ bk.label(place().label) }}</a>
        <section class="card stack" style="gap: var(--s-3)">
          <div class="wrap" style="align-items: center; gap: var(--s-3)">
            <span class="avatar tone-blue" style="width: var(--ctl-xl); height: var(--ctl-xl); font-size: var(--fs-lg)">{{ initialsOf(d.resident.name) }}</span>
            <div class="stack" style="gap: var(--s-0); flex: 1 1 240px">
              <h1 style="font-size: var(--fs-2xl); font-weight: 600">{{ open() ? 'Verify' : 'Verification of' }} {{ d.resident.name }}</h1>
              <span class="muted">{{ d.resident.residentNo }} · Brgy. {{ d.resident.barangay }} · attempt {{ d.submission.attempt }} · submitted {{ date(d.submission.submitted_at) }}</span>
            </div>
            <span class="pill" [class]="'pill tone-' + tone(label(d.submission))">{{ label(d.submission) }}</span>
            @if (canRegistry()) { <a class="btn small" [routerLink]="['/residents/resident', d.resident.id]">Open the resident</a> }
          </div>
          @if (saved()) { <p class="did-note" role="status">{{ saved() }}</p> }
        </section>

        <section class="card stack" style="gap: var(--s-3)" aria-labelledby="id-h">
          <h2 id="id-h">Details and ID</h2>
          <dl class="facts">
            <div><dt>Name</dt><dd>{{ d.resident.name }}</dd></div>
            <div><dt>Date of birth</dt><dd>{{ date(d.resident.birthdate) || 'Not recorded' }}</dd></div>
            <div><dt>Sitio / Purok</dt><dd>{{ d.resident.purok || 'Not recorded' }}</dd></div>
            <div><dt>Address</dt><dd>{{ d.resident.address || 'Not recorded' }}</dd></div>
            <div><dt>Mobile</dt><dd>{{ d.resident.mobile || 'Not recorded' }}</dd></div>
            <div><dt>ID shown</dt><dd>{{ d.submission.id_type }}</dd></div>
            <!-- E2E 11 Dec 2026: an approved verification still said "Check the sectors…"; the hint is for the review only. -->
            <div class="wide"><dt>Sectors</dt><dd><app-sector-chips [sectors]="sectors()" />@if (reviewing()) { <span class="muted hint">Check them against the ID and papers.</span> }</dd></div>
          </dl>
          <div class="photos">
            @for (ph of photos(); track ph.label) {
              <figure class="photo" [class.none]="!ph.id" [style.--shape]="ph.id ? shapes()[ph.id] : null"><figcaption class="muted">{{ ph.label }}</figcaption>
                @if (ph.url) { <img [src]="ph.url" [alt]="ph.label + ' of ' + d.resident.name" (load)="photoLoaded(ph.id, $event)" (error)="photoFailed(ph.id)" /> } @else { <span class="muted">{{ ph.id ? 'Loading…' : 'Not uploaded' }}</span> }
              </figure>
            }
          </div>
        </section>

        @if (reviewing()) {
          <section class="card stack" style="gap: var(--s-3)" aria-labelledby="chk-h">
            <h2 id="chk-h">Checks</h2>
            @if (imagesMissing()) { <p class="note warn" role="note">Waiting for the ID photo and selfie. You can ask the resident to upload them, or reject.</p> }
            @if (d.submission.response) { <p class="note" role="note"><b>The resident answered your question</b> on {{ date(d.submission.response.at) }}: {{ d.submission.response.message }}</p> }
            @if (rejecting() || asking()) {
              <p class="muted">No checks are needed to {{ asking() ? 'ask for more information' : 'reject' }}.</p>
            } @else {
              <!-- 29 Dec 2026: in pairs. One under the other they left the right half of the card empty. -->
              <div class="checks">
                @for (step of steps(); track step) {
                  <fieldset class="check" [disabled]="needsImages(step)" [class.off]="needsImages(step)"><legend>{{ step }}</legend>
                    @for (c of checksOf(step); track c.key) { <label class="tick"><input type="checkbox" [checked]="ticked()[c.key] && !needsImages(step)" (change)="tick(c.key, $any($event.target).checked)" /> {{ c.label }}</label> }
                  </fieldset>
                }
              </div>
            }
            @if (asking()) {
              <div class="note stack" style="gap: var(--s-2)" role="group" aria-label="Ask the resident for more information">
                <label class="field">What is missing (short reason)<span class="req-mark" aria-hidden="true">*</span><input aria-required="true" [value]="infoReason()" (input)="infoReason.set($any($event.target).value)" placeholder="ID photo is blurry" /></label>
                <label class="field">Message to the resident<span class="req-mark" aria-hidden="true">*</span><textarea rows="2" aria-required="true" [value]="infoMessage()" (input)="infoMessage.set($any($event.target).value)" placeholder="Please upload a clearer photo of your ID."></textarea></label>
                <p class="muted">The resident gets a notice in the app and can answer or upload again. The verification shows as Info requested until then.</p>
                <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn primary" [disabled]="busy() || infoReason().trim().length < 3 || infoMessage().trim().length < 3" (click)="requestInfo()">{{ busy() ? 'Saving…' : 'Ask the resident' }}</button><button type="button" class="btn" (click)="asking.set(false)">Cancel</button></div>
                @if (!busy() && (infoReason().trim().length < 3 || infoMessage().trim().length < 3)) { <p class="muted" role="status">Still needed: the short reason and the message to the resident (at least 3 characters each).</p> }
              </div>
            } @else if (!rejecting()) {
              <div class="wrap" style="gap: var(--s-2)">
                <button type="button" class="btn primary" [disabled]="!canApprove() || busy()" (click)="approve()">{{ busy() ? 'Saving…' : 'Approve' }}</button>
                <button type="button" class="btn" [disabled]="busy()" (click)="asking.set(true)">Ask for more info</button>
                <button type="button" class="btn danger" [disabled]="busy()" (click)="rejecting.set(true)">Reject</button>
              </div>
              @if (!imagesMissing() && !allTicked()) { <p class="muted">Approve needs all {{ d.checks.length }} checks ticked.</p> }
            } @else {
              <div class="note warn stack" style="gap: var(--s-2)" role="group" aria-label="Reject this verification">
                <label class="field">Reason the resident reads<span class="req-mark" aria-hidden="true">*</span>
                  <select aria-required="true" (change)="pickReason($any($event.target).value)"><option value="">Choose a reason</option>@for (x of d.rejections; track x.reason) { <option [value]="x.reason" [selected]="reason() === x.reason">{{ x.reason }}</option> }<option value="__other">Another reason</option></select>
                </label>
                @if (other()) { <label class="field">Reason<span class="req-mark" aria-hidden="true">*</span><input aria-required="true" [value]="reason()" (input)="reason.set($any($event.target).value)" /></label> }
                <label class="field">What to fix (the resident sees this)<span class="req-mark" aria-hidden="true">*</span><textarea rows="2" aria-required="true" [value]="fixes()" (input)="fixes.set($any($event.target).value)"></textarea></label>
                <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn danger solid" [disabled]="busy() || reason().trim().length < 3 || fixes().trim().length < 3" (click)="reject()">{{ busy() ? 'Saving…' : 'Reject and tell the resident' }}</button><button type="button" class="btn" (click)="rejecting.set(false)">Cancel</button></div>
                @if (!busy() && (reason().trim().length < 3 || fixes().trim().length < 3)) { <p class="muted" role="status">Still needed: a reason and what to fix.</p> }
              </div>
            }
            @if (failed()) { <p class="note bad" role="alert">{{ failed() }}</p> }
          </section>
        } @else if (open() && !canVerify()) {
          <app-who-can tab="residents" item="Verification queue" action="Verify" [barangay]="d.resident.barangay" lead="You can read this verification, but not decide it." verb="approve or reject it" orElse="the Punong Barangay, the Barangay Secretary or a Super Admin" />
        } @else if (d.submission.info_request; as ir) {
          <section class="card stack" style="gap: var(--s-1)"><h2>Info requested</h2><p>{{ ir.reason }}</p><p class="muted">Message to the resident: {{ ir.message }}</p><p class="muted">Asked by {{ ir.requested_by }} on {{ date(ir.requested_at) }}.@if (latest()) { The resident answers in the app, which opens a new attempt.}</p></section>
        } @else if (d.submission.rejection) {
          <section class="card stack" style="gap: var(--s-1)"><h2>{{ label(d.submission) }}</h2><p>{{ d.submission.rejection.reason }}</p><p class="muted">What to fix: {{ d.submission.rejection.fixes }}</p>@for (line of decisions(d.submission); track $index) { <p class="muted">{{ line }}.</p> }</section>
        } @else if (decision(d.submission)) {
          <!-- E2E 11 Dec 2026: an approved attempt had no decision line, unlike a revoked or rejected one. -->
          <section class="card stack" style="gap: var(--s-1)"><h2>{{ label(d.submission) }}</h2>@for (line of decisions(d.submission); track $index) { <p class="muted">{{ line }}.</p> }</section>
        }

        <!-- E2E 11 Dec 2026: an earlier attempt read "Revoked 11 Dec 2026" with no by-line; each reads its own decision line. -->
        @for (g of attempts(); track g.id) {
          <section class="card stack" style="gap: var(--s-2)" [attr.aria-labelledby]="g.id">
            <h2 [id]="g.id">{{ g.title }}</h2>
            @for (h of g.items; track h.id) { <div class="line"><span><b>Attempt {{ h.attempt }} · {{ label(h) }}</b><small>Submitted {{ date(h.submitted_at) }}@if (decision(h); as line) { · {{ line }} }@if (h.rejection) { · {{ h.rejection.reason }} }</small></span></div> }
          </section>
        }
      </div>
    }
  `,
  styles: `fieldset.off { opacity: 0.5; } dl.facts { display: flex; flex-wrap: wrap; } dl.facts > div { flex: 1 1 13rem; min-width: 0; } dl.facts > .wide { flex: 2 1 24rem; } .wide dd { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-3); } .hint { font-size: var(--fs-sm); } .checks { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3); } .check { min-width: 0; margin: 0; padding: 0 var(--s-3) var(--s-2); border: 0; border-radius: var(--r-md); background: var(--paper); } .check legend { padding: var(--s-2) 0 var(--s-1); font-weight: 500; } @media (max-width: 720px) { .checks { grid-template-columns: minmax(0, 1fr); } } .btn.danger.solid { background: var(--rose); border-color: var(--rose); color: var(--white); } .btn.danger.solid:disabled { opacity: 0.5; } .photos { display: flex; flex-wrap: wrap; gap: var(--s-3); } .photo { flex: var(--shape, 1) 1 calc(var(--shape, 1) * 12rem); box-sizing: content-box; min-width: 0; align-items: center; text-align: center; margin: 0; display: flex; flex-direction: column; gap: var(--s-1); min-height: 140px; padding: var(--s-3); border-radius: var(--r-md); background: var(--paper); } .photo.none { flex: 1 1 14rem; flex-direction: row; justify-content: space-between; min-height: 0; } .photo img { width: 100%; max-height: 420px; object-fit: contain; border-radius: var(--r-sm); }`,
})
export class LiveVerifyReview {
  private readonly route = inject(ActivatedRoute);
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  private readonly api = inject(ResidentsApi);
  private readonly images = inject(ContentImages);
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id') ?? '')), { initialValue: '' });
  protected readonly v = signal<VerificationDetail | null>(null);
  protected readonly error = signal('');
  protected readonly missing = signal('');
  protected readonly ticked = signal<Record<string, boolean>>({});
  protected readonly rejecting = signal(false);
  /** v1.1.1 request-more-info. */
  protected readonly asking = signal(false);
  protected readonly infoReason = signal('');
  protected readonly infoMessage = signal('');
  protected readonly reason = signal('');
  protected readonly fixes = signal('');
  protected readonly other = signal(false);
  protected readonly busy = signal(false);
  protected readonly failed = signal('');
  protected readonly saved = signal('');
  protected readonly urls = signal<Record<string, string>>({});
  /** Links to a resident's page only for someone who may open the registry (the server's rule for that page). */
  protected readonly canRegistry = computed(() => canOpenSub(this.access.current(), 'residents', 'resident-registry'));
  protected readonly canVerify = computed(() => can(this.access.current(), 'residents', 'Verification queue', 'Verify'));
  protected readonly open = computed(() => ['Pending Review', 'Resubmitted'].includes(this.v()?.submission.status ?? ''));
  /** This person can decide this attempt now: the checks and the review's hints show only then. */
  protected readonly reviewing = computed(() => this.open() && this.canVerify() && !!this.v()?.submission.can_review);
  /**
   * The resident's other attempts, newest first, as later and earlier ones (E2E 10 Dec 2026: attempt 1 listed attempts 2
   * and 3 as "Earlier attempts").
   */
  protected readonly attempts = computed(() => {
    const d = this.v();
    if (!d) return [];
    const others = d.history.filter((h) => h.id !== d.submission.id).sort((a, b) => b.attempt - a.attempt);
    const groups: { id: string; title: string; items: Submission[] }[] = [
      { id: 'later-h', title: 'Later attempts', items: others.filter((h) => h.attempt > d.submission.attempt) },
      { id: 'hist-h', title: 'Earlier attempts', items: others.filter((h) => h.attempt <= d.submission.attempt) },
    ];
    return groups.filter((g) => g.items.length);
  });
  /** No later attempt: this is the resident's latest verification. */
  protected readonly latest = computed(() => {
    const d = this.v();
    return !!d && !d.history.some((h) => h.attempt > d.submission.attempt);
  });
  /**
   * Where this verification belongs (E2E 10 Dec 2026): one waiting is To review; the resident's latest attempt is in
   * Waiting for the resident when information was asked, in Rejected & appeals when it was rejected; any other decided one is in the queue's list of its status, under
   * To review. The back link and the highlighted tab follow it.
   */
  protected readonly place = computed(() => {
    const d = this.v();
    const queue = { tab: QUEUE, path: QUEUE, query: null as Record<string, string> | null, label: 'Verification queue' };
    if (!d || this.open()) return queue;
    const s = d.submission;
    if (s.status === 'Rejected' && s.info_request && this.latest() && canOpenSub(this.access.current(), 'residents', 'verification-queue'))
      return { tab: WAITING_PATH, path: WAITING_PATH, query: null, label: 'Waiting for the resident' };
    if (s.status === 'Rejected' && this.latest() && canOpenSub(this.access.current(), 'residents', 'rejected-and-appeals'))
      return { tab: APPEALS, path: APPEALS, query: null, label: 'Rejected & appeals' };
    // A decided record (approved, revoked, replaced) lives in the queue's status filter on To review (E2E 10 Dec 2026).
    return { ...queue, query: { status: s.status } };
  });
  protected readonly steps = computed(() => Array.from(new Set((this.v()?.checks ?? []).map((c) => c.step))));
  protected readonly allTicked = computed(() => (this.v()?.checks ?? []).every((c) => this.ticked()[c.key]));
  /** No ID photo or no selfie yet: the ID and face checks cannot be made, so Approve waits (Reject stays). */
  protected readonly imagesMissing = computed(() => {
    const s = this.v()?.submission;
    return !!s && (!s.id_scan_file_id || !s.selfie_file_id);
  });
  /** The resident's sectors from the server (`sectors`), or worked out from the record's classes on an older reply. */
  protected readonly sectors = computed(() => {
    const d = this.v();
    return d ? (d.submission.sectors ?? sectorsOfClasses(d.resident.classes, d.resident.age)) : [];
  });
  protected readonly canApprove = computed(() => this.allTicked() && !this.imagesMissing());
  /** The steps that need the images: Valid ID and Face check. */
  protected needsImages(step: string) {
    return this.imagesMissing() && (step === 'Valid ID' || step === 'Face check');
  }
  protected readonly photos = computed(() => {
    const s = this.v()?.submission;
    return [
      { label: 'ID photo', id: s?.id_scan_file_id ?? null, url: s?.id_scan_file_id ? this.urls()[s.id_scan_file_id] : '' },
      { label: 'Selfie', id: s?.selfie_file_id ?? null, url: s?.selfie_file_id ? this.urls()[s.selfie_file_id] : '' },
    ];
  });

  private readonly recordTab = inject(RecordTab);
  /** Leaving the page asks before a reason or a message to the resident is lost. */
  readonly typed = typedWork({
    read: () => ({
      reject: this.rejecting() ? [this.reason(), this.fixes()].join('\n').trim() : '',
      ask: this.asking() ? [this.infoReason(), this.infoMessage()].join('\n').trim() : '',
    }),
    ask: 'This isn’t saved yet. Leave it and discard what you entered?',
    saved: () => this.busy(),
  });

  constructor() {
    effect(() => {
      this.id();
      this.access.current();
      untracked(() => void this.load());
    });
    // The shell's tab row highlights the tab this record belongs to, once the record on screen is the one in the address.
    effect(() => {
      const d = this.v(),
        id = this.id(),
        tab = this.place().tab;
      untracked(() => {
        if (d && d.submission.id === id) this.recordTab.set(RECORD + id, tab);
      });
    });
    inject(DestroyRef).onDestroy(() => this.recordTab.clear(RECORD + this.id()));
  }

  async load() {
    this.error.set('');
    this.missing.set('');
    try {
      const d = await this.api.verification(this.id());
      this.v.set(d);
      this.ticked.set({ ...(d.submission.checks ?? {}) });
      for (const fid of [d.submission.id_scan_file_id, d.submission.selfie_file_id]) {
        if (fid && !this.urls()[fid]) void this.sign(fid);
      }
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 403))
        this.missing.set(e.status === 404 ? 'There is no verification with this link.' : describeError(e));
      else this.error.set(describeError(e));
    }
  }

  /** Signed links come from ContentImages: used as built, refreshed after `expires_at` or when one fails to load. */
  private async sign(fid: string) {
    try {
      const url = await this.images.url(fid);
      this.urls.update((u) => ({ ...u, [fid]: url }));
    } catch {
      // The placeholder stays.
    }
  }
  /** Width by height of each loaded picture: they share the row by it, so a wide ID and a tall selfie end at one line (28 Dec 2026). */
  protected readonly shapes = signal<Record<string, number>>({});
  protected photoLoaded(fid: string | null, e: Event) {
    const { naturalWidth: w, naturalHeight: h } = e.target as HTMLImageElement;
    if (fid && w && h) this.shapes.update((all) => ({ ...all, [fid]: Math.min(2, Math.max(0.6, w / h)) }));
  }
  protected photoFailed(fid: string | null) {
    if (!fid || this.retried.has(fid)) return;
    this.retried.add(fid);
    this.images.forget(fid);
    this.urls.update((u) => ({ ...u, [fid]: '' }));
    void this.sign(fid);
  }
  private readonly retried = new Set<string>();

  protected checksOf(step: string) {
    return (this.v()?.checks ?? []).filter((c) => c.step === step);
  }
  protected tick(key: string, on: boolean) {
    this.ticked.update((t) => ({ ...t, [key]: on }));
  }
  protected pickReason(value: string) {
    if (value === '__other') {
      this.other.set(true);
      this.reason.set('');
      return;
    }
    this.other.set(false);
    this.reason.set(value);
    this.fixes.set(this.v()?.rejections.find((r) => r.reason === value)?.fixes ?? '');
  }
  private checks() {
    return Object.fromEntries((this.v()?.checks ?? []).map((c) => [c.key, !!this.ticked()[c.key]]));
  }

  protected approve() {
    return this.decide({ decision: 'approve', checks: this.checks() }, 'Approved. ' + this.v()!.resident.name + ' is now verified.');
  }
  protected reject() {
    return this.decide(
      { decision: 'reject', reason: this.reason().trim(), fixes: this.fixes().trim(), checks: this.checks() },
      'Rejected. The resident reads your reason and can submit again.',
    );
  }

  protected requestInfo() {
    return this.decide(
      { decision: 'request_info', reason: this.infoReason().trim(), message: this.infoMessage().trim(), checks: this.checks() },
      'Asked the resident for more information. They get a notice in the app.',
    );
  }

  private async decide(body: Parameters<ResidentsApi['decide']>[1], msg: string) {
    if (this.busy()) return;
    this.busy.set(true);
    this.failed.set('');
    try {
      await this.api.decide(this.id(), body);
      this.rejecting.set(false);
      this.asking.set(false);
      await this.load();
      this.saved.set(msg);
      this.toasts.success(msg);
    } catch (e) {
      this.failed.set(describeError(e));
      if (e instanceof ApiError && e.status === 409) {
        await this.load();
        // E2E 10 Dec 2026: the page sends one request, but on a dropped connection the browser can send the POST again
        // after the server saved the first; the repeat is refused as NOT_OPEN. When the saved decision is this one, say it was saved.
        const s = this.v()?.submission;
        const same =
          body.decision === 'approve'
            ? s?.status === 'Approved'
            : s?.status === 'Rejected' && !!s.info_request === (body.decision === 'request_info');
        if (e.code === 'NOT_OPEN' && same) {
          this.failed.set('');
          this.rejecting.set(false);
          this.asking.set(false);
          this.saved.set(msg);
          this.toasts.success(msg);
        }
      }
    } finally {
      this.busy.set(false);
    }
  }
  /**
   * "Approved on 11 Dec 2026 by MSWDO Staff 2": an attempt's decisions from its own `decided_at` / `decided_by`
   * (`verificationDecidedOn`); none while it waits. Round 9 (11 Dec 2026): a server that keeps the revocation apart
   * (`revoked_at` / `revoked_by`) gives a revoked attempt two lines, its approval and its revocation, so the approver is
   * never named as the one who revoked it. On an older server the revoke is written over `decided_*`, one line, as before.
   */
  protected decisions(s: Submission): string[] {
    const line = (label: string, when: string, by: string | null | undefined) => `${label} on ${fmtDate(when)}${by ? ' by ' + by : ''}`;
    const apart = revokedApart(s);
    if (apart)
      return [
        ...(apart.approved.at ? [line('Approved', apart.approved.at, apart.approved.by)] : []),
        line('Revoked', apart.revoked.at, apart.revoked.by),
      ];
    const when = verificationDecidedOn(s);
    return when ? [line(verificationLabel(s), when, s.decided_by ?? s.info_request?.requested_by)] : [];
  }
  /** The decisions on one line, for an attempt in the list of other attempts; '' while it waits. */
  protected decision(s: Submission): string {
    return this.decisions(s).join(' · ');
  }
  protected initialsOf = initials;
  protected date = fmtDate;
  protected tone = toneOf;
  protected label = verificationLabel;
}
