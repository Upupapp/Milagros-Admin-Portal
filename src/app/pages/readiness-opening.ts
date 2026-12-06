import { Component, computed, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { environment } from '../../environments/environment';
import {
  Fact,
  ReadinessForm,
  emptyReadinessForm,
  openingTally,
  peopleValue,
  previewReadinessBasis,
  readinessBlockers,
  readinessErrors,
} from '../core/centre-readiness-preview';
import { ManilaPipe } from '../core/dates';

@Component({
  selector: 'app-readiness-opening',
  imports: [ManilaPipe, FormsModule],
  templateUrl: './readiness-opening.html',
  styleUrl: './readiness-opening.css',
})
export class ReadinessOpeningPage {
  readonly enabled = !environment.apiBaseUrl;
  readonly basis = signal(previewReadinessBasis());
  readonly form = signal(emptyReadinessForm(this.basis()));
  readonly view = signal<'declaration' | 'opening' | 'review' | 'approval'>('declaration');
  readonly scenario = signal('current');
  readonly errors = signal<string[]>([]);
  readonly notice = signal('');
  readonly reviewed = signal<{ form: ReadinessForm; versions: string } | null>(null);
  readonly latest = signal<ReturnType<typeof previewReadinessBasis> | null>(null);
  readonly recovery = signal<'unknown' | 'denied'>('unknown');
  readonly timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  readonly facts: { value: Fact; label: string }[] = [
    { value: 'unknown', label: 'Unknown' },
    { value: 'yes', label: 'Yes' },
    { value: 'no', label: 'No' },
  ];
  readonly tally = computed(() => openingTally(this.basis()));
  readonly blockers = computed(() => readinessBlockers(this.form(), this.basis()));
  readonly stale = computed(() => !!this.reviewed() && this.reviewed()!.versions !== JSON.stringify(this.basis().versions));
  readonly privateAvailable = computed(() => this.scenario() !== 'denied' && this.scenario() !== 'recovery');
  readonly assignment = signal<'manager' | 'mdrrmo' | 'unassigned'>('manager');
  readonly canPrepare = computed(() => this.privateAvailable() && this.assignment() !== 'unassigned');
  readonly canApprove = computed(() => this.privateAvailable() && this.assignment() === 'mdrrmo');
  readonly proposal = signal<{
    id: string;
    version: number;
    material_revision: number;
    status: 'submitted' | 'approved' | 'changes_requested';
    form: ReadinessForm;
    binding: string;
    prepared_by: string;
    approved_by: string | null;
    reason: string;
  } | null>(null);
  readonly decisionReason = signal('');
  readonly proposalCurrent = computed(
    () =>
      !!this.proposal() &&
      this.proposal()!.binding === this.binding() &&
      JSON.stringify(this.proposal()!.form) === JSON.stringify(this.form()),
  );
  readonly approvalAllowed = computed(
    () =>
      this.canApprove() &&
      this.proposal()?.status === 'submitted' &&
      this.proposalCurrent() &&
      !this.blockers().length &&
      !readinessErrors(this.form()).length &&
      !this.latest() &&
      this.decisionReason().length <= 2000,
  );
  readonly operationalExecutionAvailable = false; // Preview actions never activate a normal authority or counter.
  readonly people = peopleValue;
  count(room: string) {
    return openingTally(this.basis(), room);
  }
  roomName(id: string) {
    return this.basis().rooms.find((r) => r.id === id)?.name ?? 'Room reference ' + id;
  }
  private binding() {
    const b = this.basis();
    return JSON.stringify({
      centre: b.centre_id,
      configuration: b.configuration_id,
      versions: b.versions,
      rooms: b.rooms,
      present: b.present,
      reservations: b.reservations,
    });
  }
  set<K extends keyof ReadinessForm>(key: K, value: ReadinessForm[K]) {
    this.form.update((d) => ({ ...d, [key]: value }));
    this.reviewed.set(null);
    this.errors.set([]);
  }
  room(id: string, key: 'limit' | 'ready' | 'accessible' | 'medical' | 'assisted', value: string) {
    this.form.update((d) => ({ ...d, rooms: d.rooms.map((r) => (r.room_id === id ? { ...r, [key]: value } : r)) }));
    this.reviewed.set(null);
    this.errors.set([]);
  }
  review() {
    if (!this.enabled || !this.canPrepare() || this.latest()) return;
    const errors = readinessErrors(this.form());
    this.errors.set(errors);
    if (errors.length) return;
    this.reviewed.set({ form: structuredClone(this.form()), versions: JSON.stringify(this.basis().versions) });
    this.view.set('review');
    this.notice.set('Review prepared locally. Nothing has been recorded.');
  }
  submit() {
    const r = this.reviewed();
    if (!this.enabled || !this.canPrepare() || !r || this.latest() || this.stale() || readinessErrors(this.form()).length) return;
    const old = this.proposal();
    this.proposal.set({
      id: old?.id ?? crypto.randomUUID(),
      version: (old?.version ?? 0) + 1,
      material_revision: (old?.material_revision ?? 0) + 1,
      status: 'submitted',
      form: structuredClone(this.form()),
      binding: this.binding(),
      prepared_by: this.assignment() === 'manager' ? 'Generated assigned manager' : 'Generated assigned MDRRMO preparer',
      approved_by: null,
      reason: '',
    });
    this.view.set('approval');
    this.notice.set(
      'Submission simulated locally. Designated MDRRMO approval is still required; no authority or opening counter was activated.',
    );
  }
  approve() {
    if (!this.enabled || !this.approvalAllowed()) return;
    this.proposal.update((p) =>
      p
        ? {
            ...p,
            version: p.version + 1,
            status: 'approved',
            approved_by: 'Generated designated MDRRMO approver',
            reason: this.decisionReason().trim(),
          }
        : p,
    );
    this.notice.set(
      'Approval simulated for the bound material and source revisions. No admission, movement or normal authority was activated by this prototype.',
    );
  }
  returnForChanges() {
    if (
      !this.enabled ||
      !this.canApprove() ||
      this.proposal()?.status !== 'submitted' ||
      !this.decisionReason().trim() ||
      this.decisionReason().length > 2000
    )
      return;
    this.proposal.update((p) =>
      p ? { ...p, version: p.version + 1, status: 'changes_requested', approved_by: null, reason: this.decisionReason().trim() } : p,
    );
    this.notice.set('Changes requested in the preview. Edit, review and explicitly resubmit; no approval is carried forward.');
  }
  chooseAssignment(value: 'manager' | 'mdrrmo' | 'unassigned') {
    this.assignment.set(value);
    this.decisionReason.set('');
    if (value === 'unassigned') {
      this.form.set(emptyReadinessForm(this.basis()));
      this.reviewed.set(null);
      this.proposal.set(null);
      this.view.set('declaration');
      this.notice.set('Assignment removed. Private proposal and unsaved input cleared.');
    }
  }
  compare() {
    this.latest.set({
      ...structuredClone(this.basis()),
      versions: {
        ...this.basis().versions,
        inventory: this.basis().versions.inventory + 1,
        dependency: this.basis().versions.dependency + 1,
      },
    });
    this.notice.set('Newer source details are available. Your input is kept; review again after using them.');
  }
  adopt() {
    const next = this.latest();
    if (!next) return;
    this.basis.set(next);
    this.latest.set(null);
    this.form.update((f) => ({ ...f, basis_reviewed: false, non_overlap: false }));
    this.reviewed.set(null);
    this.view.set('opening');
    this.notice.set('Current details loaded. Recheck the lists and the record matching before you review again.');
  }
  chooseScenario(value: string) {
    this.scenario.set(value);
    const b = previewReadinessBasis();
    if (value === 'overlap') b.reservations[0]!.member_id = b.present[0]!.member_id;
    this.basis.set(b);
    this.form.set(emptyReadinessForm(b));
    this.reviewed.set(null);
    this.proposal.set(null);
    this.latest.set(null);
    this.errors.set([]);
    this.notice.set('');
    this.recovery.set('unknown');
    this.view.set('declaration');
    this.decisionReason.set('');
  }
  checkRecovery() {
    this.notice.set(
      this.recovery() === 'denied'
        ? 'Status lookup denied. Private data stays cleared; the command remains unresolved.'
        : 'No recorded result was returned. The command remains unresolved; nothing is repeated.',
    );
  }
}
