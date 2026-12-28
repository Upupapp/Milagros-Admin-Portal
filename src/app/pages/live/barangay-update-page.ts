import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { ApiError } from '../../core/api-client';
import {
  BarangayUpdate,
  BarangayUpdateDetail,
  BarangayUpdatesApi,
  PROOF_LABELS,
  SUPPORTING_LABELS,
  kindLabel,
  subjectOf,
  updateProblem,
} from '../../core/barangay-updates-api';
import { fileSize } from '../../core/files-api';
import { Icon } from '../../core/ui';
import { NotHere } from '../not-here';
import { saveBlob } from './export-buttons';
import { ConfirmDialog } from './live-bits';
import { Toasts } from '../../core/toast';
import { fmtDate } from '../../core/dates';
import { barangayName } from '../../core/barangays';
import { toneOf } from '../../core/status';
import { BackLink } from '../back-link';
import { WhoCanNote } from './who-can';

/**
 * One barangay update: what was sent, the record it names, its proof, and Approve or Reject for those who decide it.
 * The same component is the side panel of the Barangay updates list (`panel`, with the list's chosen `updateId`): there
 * the decision comes first, under the title, and a link opens this full page.
 */
@Component({
  selector: 'app-live-barangay-update',
  imports: [BackLink, RouterLink, Icon, NotHere, ConfirmDialog, NgTemplateOutlet, WhoCanNote],
  template: `
    @if (missing()) {
      @if (panel()) {
        <p class="note warn" role="status">{{ missing() }}</p>
      } @else {
        <app-not-here what="update" [why]="missing()" to="/residents/barangay-updates" label="Back to Barangay updates" />
      }
    } @else if (!u()) {
      <div class="detail" [class.in-panel]="panel()">
        @if (error()) { <div class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></div> }
        @else { <p class="note" role="status" aria-live="polite">Loading the update…</p> }
      </div>
    } @else {
      @let x = u()!;
      <div class="detail" [class.rise]="!panel()" [class.in-panel]="panel()">
        @if (!panel()) { <a class="back" appBackLink="/residents/barangay-updates" #bk="back"><app-icon name="back" [size]="16" />{{ bk.label('Barangay updates') }}</a> }
        <section class="stack top" [class.card]="!panel()" style="gap: var(--s-3)" aria-labelledby="bu-title">
          <div class="wrap" style="align-items: center; gap: var(--s-2)">
            @if (panel()) {
              <h2 id="bu-title" class="ptitle">{{ label(x.kind) }} · {{ subject(x) }}</h2>
            } @else {
              <h1 id="bu-title" style="font-size: var(--fs-2xl); font-weight: 600; flex: 1 1 240px">{{ label(x.kind) }} · {{ subject(x) }}</h1>
            }
            <span class="pill" [class]="'pill tone-' + tone(x.status)">{{ x.status }}</span>
          </div>
          @if (notice()) { <p class="did-note" role="status">{{ notice() }}</p> }
          @if (panel()) {
            <ng-container [ngTemplateOutlet]="decision" />
            <a class="full" [routerLink]="['/residents/barangay-updates', x.id]">Open the full page</a>
          }
          <dl [class.facts]="!panel()" [class.kv]="panel()">
            <div><dt>Barangay</dt><dd>{{ x.barangay }}</dd></div>
            <div><dt>Date</dt><dd>{{ date(x.event_on) }}</dd></div>
            <div><dt>Sent by</dt><dd>{{ x.submitted_by_name }} · {{ date(x.submitted_at) }}</dd></div>
            @if (x.child) { <div class="w"><dt>Child</dt><dd>{{ x.child.full_name }} · {{ x.child.sex }} · {{ x.child.relationship_to_head }}</dd></div> }
            @if (x.moved_to) { <div><dt>Moved to</dt><dd>{{ x.moved_to }}</dd></div> }
            @if (x.arrival; as a) {
              <div class="w"><dt>Arrival</dt><dd>{{ a.head_name }} · {{ a.people }} {{ a.people === 1 ? 'person' : 'people' }} · from {{ a.came_from }}@if (a.purok) { · Purok {{ a.purok }} }</dd></div>
            }
            @if (x.proof_kind) { <div><dt>Proof</dt><dd>{{ proofLabel(x) }}</dd></div> }
            @if (x.note) { <div class="w"><dt>Note</dt><dd>{{ x.note }}</dd></div> }
            @if (x.reviewed_by_name) { <div><dt>{{ x.status === 'Rejected' ? 'Rejected by' : 'Approved by' }}</dt><dd>{{ x.reviewed_by_name }}@if (x.reviewed_at) { · {{ date(x.reviewed_at) }} }</dd></div> }
            @if (x.decision_reason) { <div class="w"><dt>Reason</dt><dd>{{ x.decision_reason }}</dd></div> }
            @if (x.status === 'Approved' && x.effect) { <div class="w"><dt>What changed</dt><dd>{{ x.effect }}</dd></div> }
          </dl>
        </section>

        <!-- 28 Dec 2026: two short cards side by side; one under the other each left most of its row empty. -->
        <div [class.pair]="!panel()" [class.inpair]="panel()">
        <section class="stack" [class.card]="!panel()" style="gap: var(--s-2)" aria-labelledby="bu-rec">
          <h2 id="bu-rec" [attr.aria-level]="panel() ? 3 : null">In the registry</h2>
          @if (x.subject.person; as p) {
            <p>{{ p.name }}@if (p.family_name) { · {{ p.family_name }} family }@if (p.birthdate) { · born {{ date(p.birthdate) }} }@if (p.sex) { · {{ p.sex }} } · Brgy. {{ p.barangay }}</p>
            @if (p.deceased_on) { <p class="note warn">Recorded as deceased on {{ date(p.deceased_on) }}.</p> }
            @else if (p.moved_out_on) { <p class="note warn">Recorded as moved out on {{ date(p.moved_out_on) + (p.moved_to ? ', to ' + p.moved_to : '') }}.</p> }
          } @else if (x.subject.family; as f) {
            <p>{{ f.family_name }} family · head {{ f.head_name }} · {{ f.members }} {{ f.members === 1 ? 'member' : 'members' }} · Brgy. {{ f.barangay }}</p>
          } @else if (x.kind === 'moved_in') {
            <p class="muted">A move in names nobody in the registry yet. The family registers through the usual resident registration.</p>
          } @else {
            <p class="note warn">This record is no longer in the registry.</p>
          }
        </section>

        <section class="stack" [class.card]="!panel()" style="gap: var(--s-2)" aria-labelledby="bu-proof">
          <h2 id="bu-proof" [attr.aria-level]="panel() ? 3 : null">Proof files</h2>
          @if (!x.proof.length) { <p class="muted">No files were attached.</p> }
          @for (f of x.proof; track f.id) {
            <p class="file">{{ f.name }} · {{ size(f.size) }} <button type="button" class="btn small" [disabled]="opening() === f.id" (click)="open(f.id, f.name)">{{ opening() === f.id ? 'Opening…' : 'Download' }}</button></p>
          }
          @if (fileError()) { <p class="note bad" role="alert">{{ fileError() }}</p> }
        </section>
        </div>

        @if (!panel()) { <ng-container [ngTemplateOutlet]="decision" /> }
        @if (asking(); as a) {
          <app-confirm-dialog [title]="a === 'approve' ? 'Approve this update?' : 'Reject this update?'" [confirmLabel]="a === 'approve' ? 'Approve' : 'Reject'" [danger]="a === 'reject'" [busy]="busy()" (confirm)="decide(a)" (cancel)="asking.set(null)">
            <p>{{ a === 'approve' ? approveText() : 'Nothing in the registry changes. The barangay sees your reason.' }}</p>
          </app-confirm-dialog>
        }
      </div>
    }

    <!-- Approve or Reject, only when the server lets this person decide it (never the sender); for everybody else, who can.
         In the panel it sits under the title. -->
    <ng-template #decision>
      @if (u(); as x) {
        @if (x.can_decide) {
          <section class="stack" [class.card]="!panel()" style="gap: var(--s-2)" aria-labelledby="bu-dec">
            <h2 id="bu-dec" [class.sr-only]="panel()" [attr.aria-level]="panel() ? 3 : null">Decision</h2>
            <div class="dec">
            <label class="field">Reason (needed to reject; the barangay sees it)<textarea name="reason" rows="2" maxlength="500" [value]="reason()" (input)="reason.set($any($event.target).value)"></textarea></label>
            @if (failed()) { <p class="note bad" role="alert">{{ failed() }}</p> }
            <div class="wrap acts" style="gap: var(--s-2)">
              <button type="button" class="btn primary" [disabled]="busy()" (click)="asking.set('approve')">Approve</button>
              <button type="button" class="btn danger" [disabled]="busy() || !reason().trim()" (click)="asking.set('reject')">Reject</button>
            </div>
            </div>
          </section>
        } @else if (x.status === 'Pending Review') {
          <app-who-can step="barangay-update" [record]="x.id" [version]="x.version" lead="This update is waiting for approval."
            mine="You sent this update, so somebody else has to approve it." verb="approve or reject it" orElse="the Civil Registrar’s office, or a Super Admin who didn’t send it" />
        }
      }
    </ng-template>
  `,
  styles: `
    .facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--s-2); margin: 0; }
    @media (max-width: 600px) { .facts { grid-template-columns: repeat(2, minmax(0, 1fr)); } .facts > .w { grid-column: 1 / -1; } }
    .pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: var(--s-4); }
    .pair > .card { margin: 0; }
    .dec { display: flex; flex-direction: column; gap: var(--s-2); }
    @media (min-width: 761px) {
      .card > .dec { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: var(--s-2) var(--s-4); }
      .card > .dec > .note { grid-column: 1 / -1; order: -1; }
      /* Two columns at most: a third one stood empty beside short facts on a tablet (29 Dec 2026). */
      .in-panel dl.kv { grid-template-columns: repeat(auto-fit, minmax(min(100%, max(16rem, 40%)), 1fr)); column-gap: var(--s-5); }
      .in-panel dl.kv > div { display: grid; grid-template-columns: 96px minmax(0, 1fr); column-gap: var(--s-3); }
      /* The long last text (what changed, the reason) takes the whole width, or the short fact beside it leaves a hole. */
      .in-panel dl.kv > .w:last-child { grid-column: 1 / -1; }
    }
    .facts dt { font-size: var(--fs-xs); color: var(--muted); } .facts dd { margin: 0; font-size: var(--fs-sm); color: var(--ink); }
    .file { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin: 0; font-size: var(--fs-sm); }
    p { margin: 0; }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field textarea { width: 100%; box-sizing: border-box; padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font: inherit; resize: vertical; }
    .in-panel { gap: 0; }
    .in-panel > p.note { margin: var(--s-4); }
    .in-panel > section, .in-panel > div > section { padding: var(--s-3) var(--s-4); border-top: 1px solid var(--line); }
    .in-panel > section:first-child { border-top: 0; }
    /* Side by side where the panel stands above the list (tablet). Beside the list it takes the list's height, its facts sharing
       what is left over, so neither column ends above the other (29 Dec 2026). */
    @media (max-width: 1000px) { .in-panel > .inpair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); } }
    @media (min-width: 1001px) {
      .in-panel, .in-panel > .top, .in-panel > .top > dl.kv { flex: 1 0 auto; }
      .in-panel > .top > dl.kv { align-content: space-between; }
    }
    .in-panel > .top { background: var(--brand-wash); }
    .in-panel h2 { font-size: var(--fs-md); font-weight: 600; }
    .in-panel .ptitle { flex: 1 1 200px; font-size: var(--fs-lg); }
    .in-panel .acts .btn { flex: 1 1 0; justify-content: center; }
    .full { align-self: flex-start; font-size: var(--fs-sm); font-weight: 500; color: var(--brand-700); }
  `,
})
export class LiveBarangayUpdatePage {
  private readonly api = inject(BarangayUpdatesApi);
  private readonly toasts = inject(Toasts);
  /** The update the list's panel shows; the page's own route id otherwise. */
  readonly updateId = input<string | null>(null);
  /** Shown as the list's side panel: the decision under the title, and a link to this full page. */
  readonly panel = input(false);
  /** After Approve or Reject, so the list around the panel reads its updates again. */
  readonly decided = output<BarangayUpdate>();
  private readonly routeId = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')), { initialValue: '' });
  readonly id = computed(() => this.updateId() ?? this.routeId());
  readonly u = signal<BarangayUpdateDetail | null>(null);
  readonly error = signal('');
  readonly missing = signal('');
  readonly notice = signal('');
  readonly failed = signal('');
  readonly fileError = signal('');
  readonly opening = signal('');
  readonly reason = signal('');
  readonly busy = signal(false);
  readonly asking = signal<'approve' | 'reject' | null>(null);
  private seq = 0;

  constructor() {
    effect(() => {
      this.id();
      untracked(() => {
        // Another update chosen in the panel: nothing of the last one stays on screen.
        this.u.set(null);
        this.missing.set('');
        this.notice.set('');
        this.failed.set('');
        this.fileError.set('');
        this.reason.set('');
        this.asking.set(null);
        void this.load();
      });
    });
  }

  async load() {
    const id = this.id();
    if (!id) return;
    const mine = ++this.seq;
    this.error.set('');
    try {
      const x = await this.api.get(id);
      if (mine === this.seq) this.u.set(x);
    } catch (e) {
      if (mine !== this.seq) return;
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) this.missing.set(updateProblem(e));
      else this.error.set(updateProblem(e));
    }
  }

  /** What approving changes, said before it is done. */
  readonly approveText = computed(() => {
    const x = this.u();
    if (!x) return '';
    switch (x.kind) {
      case 'died':
        return subjectOf(x) + ' will be marked as deceased. Nothing is deleted.';
      case 'moved_out':
        return subjectOf(x) + ' will be marked as moved out' + (x.moved_to ? ' to ' + x.moved_to : '') + '. Nothing is deleted.';
      case 'born':
        return subjectOf(x) + ' will be added to the ' + (x.subject.family?.family_name ?? 'chosen') + ' family.';
      default:
        return 'The arrival will be recorded. The family then registers through the usual resident registration.';
    }
  });

  async decide(decision: 'approve' | 'reject') {
    const x = this.u();
    if (!x || this.busy()) return;
    const mine = this.seq;
    this.busy.set(true);
    this.failed.set('');
    try {
      const r = await this.api.decide(x.id, {
        expected_version: x.version,
        decision,
        ...(decision === 'reject' ? { reason: this.reason().trim() } : {}),
      });
      this.decided.emit(r);
      if (mine !== this.seq) return;
      this.asking.set(null);
      this.reason.set('');
      this.notice.set(decision === 'approve' ? 'Approved. ' + (r.effect ?? '') : 'Rejected. Nothing in the registry changed.');
      this.toasts.success(kindLabel(x.kind) + ' for ' + barangayName(x.barangay) + (decision === 'approve' ? ' approved.' : ' rejected.'));
      this.u.set({ ...x, ...r });
      void this.refresh();
    } catch (e) {
      if (mine !== this.seq) return;
      this.asking.set(null);
      this.failed.set(updateProblem(e));
      if (e instanceof ApiError && e.status === 409) void this.refresh();
    } finally {
      this.busy.set(false);
    }
  }

  /** The record as it is now (after a decision, or when someone else decided first). */
  private async refresh() {
    const mine = this.seq;
    try {
      const x = await this.api.get(this.id());
      if (mine === this.seq) this.u.set(x);
    } catch {
      /* the page keeps what it shows */
    }
  }

  async open(fileId: string, name: string) {
    const x = this.u();
    if (!x) return;
    this.opening.set(fileId);
    this.fileError.set('');
    try {
      saveBlob(await this.api.proof(x.id, fileId), name);
    } catch (e) {
      this.fileError.set('The file could not be opened. ' + updateProblem(e));
    } finally {
      this.opening.set('');
    }
  }

  protected proofLabel(x: BarangayUpdateDetail): string {
    const p = x.proof_kind ? PROOF_LABELS[x.proof_kind] : '';
    const of = x.kind === 'died' && x.proof_kind === 'barangay_certification' ? 'Barangay certification of death' : p;
    return x.supporting_kind ? of + ' with ' + SUPPORTING_LABELS[x.supporting_kind].toLowerCase() : of;
  }
  protected label = kindLabel;
  protected subject = subjectOf;
  protected tone = toneOf;
  protected date = fmtDate;
  protected size = fileSize;
}
