import { plainKey } from '../../core/plain-words';
import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { CommandBundle } from '../../core/command-api';
import {
  AdmissionCommand,
  AdmissionContext,
  AdmissionReviewState,
  AdmissionSourceItem,
  AdmissionSources,
  CommandAdmissionApi,
  RecentAdmission,
  parseAdmissionReference,
  recentAdmissions,
  reviewReasonWords,
} from '../../core/command-admission-api';
import { dateTime, exactDateTime } from '../../core/dates';
import { plural } from '../../core/overview';

@Component({
  selector: 'app-command-admission',
  imports: [FormsModule, RouterLink],
  templateUrl: './command-admission.html',
  styleUrls: ['../vulnerability.css', '../command.css', './command-admission.css'],
})
export class CommandAdmissionPanel {
  readonly w = plainKey;
  readonly when = dateTime;
  readonly bundle = input.required<CommandBundle>();
  readonly locked = input(false);
  /** On Review closure the saved confirmation is open to read; on Response and Closure it folds once confirmed. */
  readonly reviewing = input(false);
  readonly command = output<AdmissionCommand>();
  readonly denied = output<unknown>();
  readonly reviewState = output<AdmissionReviewState | null>();
  private api = inject(CommandAdmissionApi);
  private access = inject(AccessService);
  readonly context = signal<AdmissionContext | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly reference = signal('');
  readonly anchorId = signal('');
  readonly selected = signal<string[]>([]);
  readonly association = signal('');
  readonly correction = signal('');
  readonly attested = signal(false);
  readonly correcting = signal(false);
  /** Live test E2.26: arrivals and receipts this person recorded on this computer, for a server without the list below. */
  readonly recent = signal<RecentAdmission[]>([]);
  /**
   * Sakuna live test S3.18 (25 Dec 2026): the closure of a transported incident asked for an ARRIVAL reference kept only in
   * the browser that did the check-in. The server now lists the person's own check-ins and transfer arrivals since the
   * trip; this browser's copy is used only when that list can't be read.
   */
  readonly sources = signal<AdmissionSources | null>(null);
  readonly sourcesLoading = signal(false);
  readonly time = exactDateTime;
  readonly people = (n: number) => plural(n, 'person', 'people');
  readonly stateLabel = {
    not_transported: 'No transport recorded',
    pending: 'Admission confirmation pending',
    partial: 'Selection not fully covered',
    confirmed: 'Recorder confirmed · MDRRMO closure review still required',
    review_needed: 'Correction or reconfirmation required',
    unavailable: 'Admission evidence unavailable',
  };
  readonly reviewRecorded = computed(() => {
    const c = this.context(),
      link = c?.link;
    return (
      !!c &&
      c.mode === 'current_link' &&
      c.case_version === this.bundle().incident.version &&
      c.state === 'confirmed' &&
      this.bundle().incident.phase === 'closed' &&
      c.link_revision > 0 &&
      link?.revision === c.link_revision &&
      link.mdrrmo_review?.link_revision === c.link_revision
    );
  });
  readonly statusLabel = computed(() =>
    this.reviewRecorded() ? 'Recorder confirmed · MDRRMO closure review recorded' : this.stateLabel[this.context()?.state ?? 'unavailable'],
  );
  readonly movementLabel = {
    present: 'Recorded present',
    in_transit: 'Recorded in transit',
    departed: 'Recorded departed',
    unknown: 'Current state unavailable',
  };
  private epoch = 0;
  private controller: AbortController | null = null;
  readonly anchor = computed(() => this.context()?.anchors.find((a) => a.history_id === this.anchorId()) ?? null);
  readonly preview = computed(() => this.context()?.preview ?? null);
  readonly countMatches = computed(() => !!this.anchor() && this.selected().length === this.anchor()!.people);
  readonly timeMatches = computed(
    () => !!this.anchor() && !!this.preview() && Date.parse(this.preview()!.source.recorded_at) >= Date.parse(this.anchor()!.occurred_at),
  );
  readonly stale = computed(() => !!this.context() && this.context()!.case_version !== this.bundle().incident.version);
  /** Only those recorded at or after the trip: an earlier one could never match it. None once the server's list is in. */
  readonly choices = computed(() => {
    const a = this.anchor();
    if (this.sources()) return [];
    return this.recent().filter((r) => !a || Date.parse(r.recorded_at) >= Date.parse(a.occurred_at));
  });
  /** Why a listed admission can't be linked here, in words. */
  sourceWhy(r: AdmissionSourceItem): string {
    if (r.reason === 'LINKED_TO_ANOTHER_TRIP') return 'linked to another trip';
    const moved = this.sources()?.transport?.people ?? this.anchor()?.people;
    return r.reason === 'FEWER_THAN_TRANSPORTED'
      ? 'has ' + this.people(r.selected_count) + (moved ? '; ' + this.people(moved) + ' were transported' : '')
      : 'can’t be used for this trip';
  }
  /** S3.19: why this person can't approve the closure, in words (the server's own sentence was jargon). */
  readonly reviewWhy = computed(() => {
    const a = this.context()?.authority;
    if (!a || a.can_mdrrmo_review) return '';
    return a.review?.reasons.length
      ? a.review.reasons.map(reviewReasonWords).join(' ')
      : 'You don’t have a current MDRRMO review assignment for this incident.';
  });
  readonly canOpenEvacuees = computed(() => canOpenSub(this.access.current(), 'sakuna', 'evacuee-monitoring'));
  readonly canConfirm = computed(
    () =>
      !this.locked() &&
      !this.busy() &&
      !this.stale() &&
      !!this.context()?.authority.can_confirm &&
      !!this.preview() &&
      this.countMatches() &&
      this.timeMatches() &&
      this.attested() &&
      !!this.association().trim() &&
      (!this.context()?.link_revision || !!this.correction().trim()),
  );
  constructor() {
    effect(() => {
      const b = this.bundle(),
        p = this.access.current();
      const actor = JSON.stringify([this.access.signedIn?.()?.id, p.id, p.scope, p.tabs]);
      void actor;
      untracked(() => {
        this.clear();
        this.readRecent();
        if (can(p, 'sakuna', 'Command & response', 'View')) void this.load(false, b.incident.id);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
  }
  private clear() {
    this.reviewState.emit(null);
    this.epoch++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.context.set(null);
    this.sources.set(null);
    this.sourcesLoading.set(false);
    this.reference.set('');
    this.anchorId.set('');
    this.selected.set([]);
    this.association.set('');
    this.correction.set('');
    this.attested.set(false);
    this.correcting.set(false);
    this.busy.set(false);
    this.error.set('');
  }
  private parseReference() {
    return parseAdmissionReference(this.reference());
  }
  /** Only the person's own, and never while viewing as someone else: the server checks the recorder too. */
  private own() {
    const p = this.access.current();
    return this.access.signedIn?.()?.id === p.id && !this.access.viewingAs?.();
  }
  private readRecent() {
    this.recent.set(this.own() ? recentAdmissions(this.access.current().id) : []);
  }
  /**
   * S3.18: the server's list of this person's own admissions since the trip. A server without it (404), or any failed
   * read, leaves this browser's copy as the choice and the reference box; it never blocks the step.
   */
  private async loadSources(id: string, epoch: number) {
    if (!this.own()) return;
    this.sourcesLoading.set(true);
    try {
      const s = await Promise.resolve().then(() => this.api.sources(id, this.controller?.signal));
      if (epoch !== this.epoch) return;
      this.sources.set(s?.contract === 'S03-TRANSPORT-ADMISSION-1' && Array.isArray(s.items) ? s : null);
    } catch {
      if (epoch === this.epoch) this.sources.set(null);
    } finally {
      if (epoch === this.epoch) this.sourcesLoading.set(false);
    }
  }
  async load(withPreview = false, id = this.bundle().incident.id) {
    if (this.busy() || (withPreview && this.locked())) return;
    const ref = withPreview ? this.parseReference() : undefined;
    if (withPreview && !ref) {
      this.error.set('Paste the complete admission reference, starting with ARRIVAL: or TRANSFER:.');
      return;
    }
    const epoch = this.epoch;
    if (!withPreview) this.readRecent();
    this.reviewState.emit(null);
    this.busy.set(true);
    this.error.set('');
    this.attested.set(false);
    this.selected.set([]);
    if (withPreview) this.context.update((c) => (c ? { ...c, preview: null } : null));
    try {
      const c = await this.api.get(id, ref ?? undefined, this.controller?.signal);
      if (epoch !== this.epoch) return;
      if (c.contract !== 'S03-TRANSPORT-ADMISSION-1' || !Number.isInteger(c.case_version) || !Array.isArray(c.anchors) || !c.authority)
        throw new Error('The admission details could not be read. Reload and try again.');
      this.context.set(c);
      const link = c.link,
        anchor = link ? c.anchors.find((a) => a.history_id === link.transport_history_id) : null;
      this.reviewState.emit({
        revision: c.link_revision,
        ready:
          c.mode === 'current_link' &&
          c.anchors.length === 1 &&
          Number.isSafeInteger(c.link_revision) &&
          c.link_revision > 0 &&
          c.state === 'confirmed' &&
          !!link &&
          link.revision === c.link_revision &&
          ((link.event === null && c.incident_event === null) ||
            (!!link.event &&
              !!c.incident_event &&
              link.event.id === c.incident_event.id &&
              link.event.version === c.incident_event.version)) &&
          !!anchor &&
          link.selected_count === anchor.people &&
          link.members.length === link.selected_count &&
          c.case_version === this.bundle().incident.version,
        can_review: c.authority.can_mdrrmo_review,
        review: c.authority.review ?? null,
      });
      if (!c.anchors.some((a) => a.history_id === this.anchorId()))
        this.anchorId.set(c.anchors.length === 1 ? c.anchors[0].history_id : '');
      // S3.18: when the admission lists exactly as many people as were transported, they are all on it; the recorder
      // still checks them and ticks the confirmation.
      const a = this.anchor();
      if (withPreview && c.preview && a && c.preview.members.length === a.people)
        this.selected.set(c.preview.members.map((m) => m.member_id));
      if (!withPreview && c.anchors.length && c.authority.can_confirm && (!c.link || this.correcting())) void this.loadSources(id, epoch);
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.context.set(null);
      this.reviewState.emit(null);
      this.selected.set([]);
      this.error.set(
        e instanceof ApiError && e.status === 404
          ? 'Admission linking is not available yet. Transport closure stays blocked.'
          : describeError(e),
      );
      if (e instanceof ApiError && [401, 403].includes(e.status)) {
        this.reference.set('');
        this.association.set('');
        this.correction.set('');
        this.denied.emit(e);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  setReference(value: string) {
    this.reference.set(value);
    this.context.update((c) => (c ? { ...c, preview: null } : null));
    this.selected.set([]);
    this.attested.set(false);
  }
  /** One of this person's recent admissions: fills the reference and previews it at once. */
  pick(reference: string) {
    if (this.locked() || this.busy()) return;
    this.setReference(reference);
    void this.load(true);
  }
  chooseAnchor(id: string) {
    this.anchorId.set(id);
    this.selected.set([]);
    this.attested.set(false);
  }
  chooseMember(id: string, checked: boolean) {
    if (!this.preview()?.members.some((m) => m.member_id === id)) return;
    this.selected.update((ids) => (checked ? [...new Set([...ids, id])] : ids.filter((x) => x !== id)));
    this.attested.set(false);
  }
  setAssociation(value: string) {
    this.association.set(value);
    this.attested.set(false);
  }
  setCorrection(value: string) {
    this.correction.set(value);
    this.attested.set(false);
  }
  beginCorrection() {
    if (this.locked() || this.busy()) return;
    this.correcting.set(true);
    this.reference.set('');
    this.selected.set([]);
    this.association.set('');
    this.correction.set('');
    this.attested.set(false);
    this.context.update((c) => (c ? { ...c, preview: null } : null));
    if (!this.sources()) void this.loadSources(this.bundle().incident.id, this.epoch);
  }
  confirm() {
    if (!this.canConfirm()) return;
    const c = this.context()!,
      p = this.preview()!,
      id = this.bundle().incident.id;
    const payload = {
      expected_link_revision: c.link_revision,
      transport_history_id: this.anchor()!.history_id,
      family_id: p.family_id,
      aggregate_id: p.aggregate_id,
      member_ids: [...this.selected()].sort(),
      source_contract: p.source.contract,
      original_command_uuid: p.source.original_command_uuid,
      event_association_source: this.association().trim(),
      correction_reason: this.correction().trim(),
      selection_attested: true as const,
    };
    this.command.emit({ kind: 'admission', action: 'Respond', payload, submit: (key) => this.api.confirm(id, { ...key, ...payload }) });
  }
  /** Where one of the people on the saved list is now, when that could be read. */
  movementOf(id: string) {
    return this.context()?.link?.current.members.find((m) => m.member_id === id) ?? null;
  }
}
