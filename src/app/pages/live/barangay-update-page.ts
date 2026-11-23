import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { ApiError } from '../../core/api-client';
import {
  BarangayUpdateDetail,
  BarangayUpdatesApi,
  PROOF_LABELS,
  SUPPORTING_LABELS,
  kindLabel,
  subjectOf,
  updateProblem,
} from '../../core/barangay-updates-api';
import { fileSize } from '../../core/files-api';
import { manilaDate, statusTone } from '../../core/residents-api';
import { Icon } from '../../core/ui';
import { NotHere } from '../not-here';
import { saveBlob } from './export-buttons';
import { ConfirmDialog } from './live-bits';

/** One barangay update: what was sent, the record it names, its proof, and Approve or Reject for those who decide it. */
@Component({
  selector: 'app-live-barangay-update',
  imports: [RouterLink, Icon, NotHere, ConfirmDialog],
  template: `
    @if (missing()) {
      <app-not-here what="update" [why]="missing()" to="/residents/barangay-updates" label="Back to Barangay updates" />
    } @else if (!u()) {
      <div class="detail">
        @if (error()) { <div class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></div> }
        @else { <p class="note" role="status" aria-live="polite">Loading the update…</p> }
      </div>
    } @else {
      @let x = u()!;
      <div class="detail rise">
        <a class="back" routerLink="/residents/barangay-updates"><app-icon name="back" [size]="16" />Barangay updates</a>
        <section class="card stack" style="gap: var(--s-3)" aria-labelledby="bu-title">
          <div class="wrap" style="align-items: center; gap: var(--s-2)">
            <h1 id="bu-title" style="font-size: var(--fs-2xl); font-weight: 600; flex: 1 1 240px">{{ label(x.kind) }} · {{ subject(x) }}</h1>
            <span class="pill" [class]="'pill tone-' + tone(x.status)">{{ x.status }}</span>
          </div>
          @if (notice()) { <p class="note ok" role="status">{{ notice() }}</p> }
          <dl class="facts">
            <div><dt>Barangay</dt><dd>{{ x.barangay }}</dd></div>
            <div><dt>Date</dt><dd>{{ date(x.event_on) }}</dd></div>
            <div><dt>Sent by</dt><dd>{{ x.submitted_by_name }} · {{ date(x.submitted_at) }}</dd></div>
            @if (x.child) { <div><dt>Child</dt><dd>{{ x.child.full_name }} · {{ x.child.sex }} · {{ x.child.relationship_to_head }}</dd></div> }
            @if (x.moved_to) { <div><dt>Moved to</dt><dd>{{ x.moved_to }}</dd></div> }
            @if (x.arrival; as a) {
              <div><dt>Arrival</dt><dd>{{ a.head_name }} · {{ a.people }} {{ a.people === 1 ? 'person' : 'people' }} · from {{ a.came_from }}@if (a.purok) { · Purok {{ a.purok }} }</dd></div>
            }
            @if (x.proof_kind) { <div><dt>Proof</dt><dd>{{ proofLabel(x) }}</dd></div> }
            @if (x.note) { <div><dt>Note</dt><dd>{{ x.note }}</dd></div> }
            @if (x.reviewed_by_name) { <div><dt>{{ x.status === 'Rejected' ? 'Rejected by' : 'Approved by' }}</dt><dd>{{ x.reviewed_by_name }}@if (x.reviewed_at) { · {{ date(x.reviewed_at) }} }</dd></div> }
            @if (x.decision_reason) { <div><dt>Reason</dt><dd>{{ x.decision_reason }}</dd></div> }
            @if (x.status === 'Approved' && x.effect) { <div><dt>What changed</dt><dd>{{ x.effect }}</dd></div> }
          </dl>
        </section>

        <section class="card stack" style="gap: var(--s-2)" aria-labelledby="bu-rec">
          <h2 id="bu-rec">In the registry</h2>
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

        <section class="card stack" style="gap: var(--s-2)" aria-labelledby="bu-proof">
          <h2 id="bu-proof">Proof files</h2>
          @if (!x.proof.length) { <p class="muted">No files were attached.</p> }
          @for (f of x.proof; track f.id) {
            <p class="file">{{ f.name }} · {{ size(f.size) }} <button type="button" class="btn small" [disabled]="opening() === f.id" (click)="open(f.id, f.name)">{{ opening() === f.id ? 'Opening…' : 'Download' }}</button></p>
          }
          @if (fileError()) { <p class="note bad" role="alert">{{ fileError() }}</p> }
        </section>

        @if (x.can_decide) {
          <section class="card stack" style="gap: var(--s-2)" aria-labelledby="bu-dec">
            <h2 id="bu-dec">Decision</h2>
            <label class="field">Reason (needed to reject; the barangay sees it)<textarea name="reason" rows="2" maxlength="500" [value]="reason()" (input)="reason.set($any($event.target).value)"></textarea></label>
            @if (failed()) { <p class="note bad" role="alert">{{ failed() }}</p> }
            <div class="wrap" style="gap: var(--s-2)">
              <button type="button" class="btn primary" [disabled]="busy()" (click)="asking.set('approve')">Approve</button>
              <button type="button" class="btn danger" [disabled]="busy() || !reason().trim()" (click)="asking.set('reject')">Reject</button>
            </div>
          </section>
        } @else if (x.status === 'Pending Review') {
          <p class="muted">This update is waiting for review by the office that approves it.</p>
        }
        @if (asking(); as a) {
          <app-confirm-dialog [title]="a === 'approve' ? 'Approve this update?' : 'Reject this update?'" [confirmLabel]="a === 'approve' ? 'Approve' : 'Reject'" [danger]="a === 'reject'" [busy]="busy()" (confirm)="decide(a)" (cancel)="asking.set(null)">
            <p>{{ a === 'approve' ? approveText() : 'Nothing in the registry changes. The barangay sees your reason.' }}</p>
          </app-confirm-dialog>
        }
      </div>
    }
  `,
  styles: `
    .facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--s-2); margin: 0; }
    .facts dt { font-size: var(--fs-xs); color: var(--muted); } .facts dd { margin: 0; font-size: var(--fs-sm); color: var(--ink); }
    .file { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin: 0; font-size: var(--fs-sm); }
    p { margin: 0; }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field textarea { width: 100%; box-sizing: border-box; padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font: inherit; resize: vertical; }
  `,
})
export class LiveBarangayUpdatePage {
  private readonly api = inject(BarangayUpdatesApi);
  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')), { initialValue: '' });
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

  constructor() {
    effect(() => {
      this.id();
      untracked(() => void this.load());
    });
  }

  async load() {
    const id = this.id();
    if (!id) return;
    this.error.set('');
    try {
      this.u.set(await this.api.get(id));
    } catch (e) {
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
    this.busy.set(true);
    this.failed.set('');
    try {
      const r = await this.api.decide(x.id, {
        expected_version: x.version,
        decision,
        ...(decision === 'reject' ? { reason: this.reason().trim() } : {}),
      });
      this.asking.set(null);
      this.reason.set('');
      this.notice.set(decision === 'approve' ? 'Approved. ' + (r.effect ?? '') : 'Rejected. Nothing in the registry changed.');
      this.u.set({ ...x, ...r });
      void this.refresh();
    } catch (e) {
      this.asking.set(null);
      this.failed.set(updateProblem(e));
      if (e instanceof ApiError && e.status === 409) void this.refresh();
    } finally {
      this.busy.set(false);
    }
  }

  /** The record as it is now (after a decision, or when someone else decided first). */
  private async refresh() {
    try {
      this.u.set(await this.api.get(this.id()));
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
  protected tone = statusTone;
  protected date = manilaDate;
  protected size = fileSize;
}
