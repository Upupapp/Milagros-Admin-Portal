import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccessService, can } from '../../core/access';
import { canReceive, checkInStart } from '../../core/check-in-access';
import { ApiError, describeError } from '../../core/api-client';
import { CommandBundle } from '../../core/command-api';
import {
  AdmissionCommand,
  AdmissionContext,
  AdmissionReviewState,
  AdmissionSourceItem,
  AdmissionSources,
  CLOSURE_STAGE_REASONS,
  CommandAdmissionApi,
  RecentAdmission,
  parseAdmissionReference,
  recentAdmissions,
  reviewReasonWords,
} from '../../core/command-admission-api';
import { dateTime, exactDateTime } from '../../core/dates';
import { revealRefusals } from '../reveal-alert';
import { plural } from '../../core/overview';

/**
 * What is typed, ticked and chosen on the admission form. The incident's page holds it with the rest of what is typed
 * there (`typed` in command-live.ts), so reading the incident again never empties it (25 Dec 2026).
 */
export interface AdmissionDraft {
  reference: string;
  /** The recorded transport it is for. */
  transport: string;
  members: string[];
  association: string;
  correction: string;
  /** "Correct it and confirm again" was pressed: the form is open though the admission is confirmed already. */
  correcting: boolean;
}
export const emptyAdmissionDraft = (): AdmissionDraft => ({
  reference: '',
  transport: '',
  members: [],
  association: '',
  correction: '',
  correcting: false,
});
/** Something of the person's own is on it. The transport and the people can be filled in by the form itself. */
export const admissionTyped = (d: AdmissionDraft): boolean => !!(d.reference.trim() || d.association.trim() || d.correction.trim());

@Component({
  selector: 'app-command-admission',
  imports: [FormsModule, RouterLink],
  templateUrl: './command-admission.html',
  styleUrls: ['../vulnerability.css', '../command.css', './command-admission.css'],
})
export class CommandAdmissionPanel {
  readonly when = dateTime;
  readonly bundle = input.required<CommandBundle>();
  readonly locked = input(false);
  /** On Review closure the saved confirmation is open to read; on Response and Closure it folds once confirmed. */
  readonly reviewing = input(false);
  /** The closure names the places instead (S8): nothing is shown, and who may approve is still read. */
  readonly quiet = input(false);
  readonly command = output<AdmissionCommand>();
  readonly denied = output<unknown>();
  readonly reviewState = output<AdmissionReviewState | null>();
  private api = inject(CommandAdmissionApi);
  private access = inject(AccessService);
  private host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private injector = inject(Injector);
  readonly context = signal<AdmissionContext | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly draft = model<AdmissionDraft>(emptyAdmissionDraft());
  readonly reference = computed(() => this.draft().reference);
  readonly anchorId = computed(() => this.draft().transport);
  readonly selected = computed(() => this.draft().members);
  readonly association = computed(() => this.draft().association);
  readonly correction = computed(() => this.draft().correction);
  readonly correcting = computed(() => this.draft().correcting);
  /** Never kept: it says the person checked what is shown now, so each new reading asks for it again. */
  readonly attested = signal(false);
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
    partial: 'Not everyone is covered yet',
    confirmed: 'Admission confirmed · closure review still needed',
    review_needed: 'Correct it or confirm it again',
    unavailable: 'The admission can’t be read now',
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
    this.reviewRecorded() ? 'Admission confirmed · closure review done' : this.stateLabel[this.context()?.state ?? 'unavailable'],
  );
  readonly movementLabel = {
    present: 'Recorded present',
    in_transit: 'Recorded in transit',
    departed: 'Recorded departed',
    unknown: 'Current state unavailable',
  };
  private epoch = 0;
  private actor = '';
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
    if (!a.review) return 'You don’t have a current MDRRMO review assignment for this incident.';
    // Each once, and only what is about this person: '' when just the closure's own stage stands in the way.
    return [...new Set(a.review.reasons.filter((r) => !CLOSURE_STAGE_REASONS.includes(r)).map(reviewReasonWords))].join(' ');
  });
  /**
   * What is wrong with the admission and what to do, from what the card holds (25 Dec 2026: it showed the server's own
   * technical sentence). A saved confirmation that no longer matches says so in its own box, so it isn't said twice.
   */
  readonly stateWhy = computed(() => {
    const c = this.context();
    if (!c?.reason) return '';
    if (c.anchors.length !== 1)
      return (
        (c.anchors.length
          ? 'The team posted more than one trip to a center on this report. Only one trip can be matched with a check-in, so the closure can’t be sent for now.'
          : 'The trip to the center isn’t on this report’s record, so no check-in can be matched with it.') +
        ' Tell the MDRRMO officer who approves closures.'
      );
    if (c.state === 'partial')
      return 'The check-in you chose has fewer people than the team took. Choose one that lists everyone on the trip.';
    if (c.mode === 'source_preview' && (c.canonical_trip || !c.link))
      return 'The people on the check-in you chose are already counted on another report’s trip, so they can’t be confirmed here too.';
    return c.link ? '' : 'This admission can’t be confirmed now. Press Check admission to read it again.';
  });
  /** Why this person can't confirm it, while it still needs confirming (the server's own sentence was technical too). */
  readonly confirmWhy = computed(() => {
    const c = this.context();
    if (!c || c.authority.can_confirm || c.state === 'confirmed') return '';
    return this.access.viewingAs?.()
      ? 'You are viewing as someone else. Confirming needs your own account.'
      : 'Your role can’t confirm this. It takes someone who responds to incidents and checked these people in at the center.';
  });
  /** The form is open: nothing is confirmed yet, or a correction is being prepared. */
  readonly formOpen = computed(() => {
    const c = this.context();
    return !!c && !!c.anchors.length && (!c.link || this.correcting());
  });
  /** It was confirmed while this person was still writing: what they wrote waits behind "Prepare a correction". */
  readonly waiting = computed(() => {
    const c = this.context();
    return !!c?.link && c.authority.can_confirm && !this.correcting() && admissionTyped(this.draft());
  });
  /** Where checking in a family starts for this person ('' when they can't), and whether the Receiving inbox opens for them. */
  readonly checkIn = computed(() => checkInStart(this.access));
  readonly receives = computed(() => canReceive(this.access));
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
  /** What the grey button still waits for (26 Dec 2026). The number ticked and the times have their own lines above it. */
  readonly missing = computed(() => {
    const c = this.context();
    if (!c?.authority.can_confirm || !this.preview() || !this.countMatches() || !this.timeMatches()) return [];
    const need: string[] = [];
    if (!this.association().trim()) need.push('how you know they belong to this incident');
    if (c.link_revision && !this.correction().trim()) need.push('the reason for correcting the previous confirmation');
    if (!this.attested()) need.push('the tick above (a change to the form takes it away)');
    return need;
  });
  constructor() {
    revealRefusals(() => this.error());
    effect(() => {
      const b = this.bundle(),
        p = this.access.current();
      const actor = JSON.stringify([this.access.signedIn?.()?.id, p.id, p.scope, p.tabs]);
      untracked(() => {
        // Another person, or other access, starts with an empty form. The same incident read again keeps what is on it;
        // the page empties it when it saves, or opens another incident.
        if (this.actor && this.actor !== actor) this.draft.set(emptyAdmissionDraft());
        this.actor = actor;
        this.clearRead();
        this.readRecent();
        if (can(p, 'sakuna', 'Command & response', 'View')) void this.check(b.incident.id);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
  }
  private put(part: Partial<AdmissionDraft>) {
    this.draft.update((d) => ({ ...d, ...part }));
  }
  /** What was read. What was typed stays. */
  private clearRead() {
    this.reviewState.emit(null);
    this.epoch++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.context.set(null);
    this.sources.set(null);
    this.sourcesLoading.set(false);
    this.attested.set(false);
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
    const ref = withPreview ? this.parseReference() : null;
    if (withPreview && !ref) {
      this.error.set('Paste the complete admission reference, starting with ARRIVAL: or TRANSFER:.');
      return;
    }
    await this.read(ref, id);
  }
  /**
   * Reads the admission again, then the check-in or arrival already chosen on the form, so what was written under it is
   * on screen again (25 Dec 2026). Only reading: it runs while the page is still loading the rest of the incident.
   */
  async check(id = this.bundle().incident.id) {
    if (this.busy()) return;
    const epoch = this.epoch;
    await this.read(null, id);
    if (epoch === this.epoch) await this.readChosen(id);
  }
  private async readChosen(id: string) {
    const ref = this.parseReference();
    if (ref && this.formOpen() && this.context()?.authority.can_confirm) await this.read(ref, id);
  }
  private async read(ref: ReturnType<typeof parseAdmissionReference>, id: string) {
    const epoch = this.epoch,
      withPreview = !!ref;
    if (!withPreview) this.readRecent();
    this.reviewState.emit(null);
    this.busy.set(true);
    this.error.set('');
    this.attested.set(false);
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
        by_places: c.by_places === true,
        review: c.authority.review ?? null,
      });
      if (!c.anchors.some((a) => a.history_id === this.anchorId()))
        this.put({ transport: c.anchors.length === 1 ? c.anchors[0].history_id : '' });
      // S3.18: when the admission lists exactly as many people as were transported, they are all on it; the recorder
      // still checks them and ticks the confirmation. Whoever was ticked before stays ticked, if still on the list.
      if (withPreview && c.preview) {
        const on = c.preview.members.map((m) => m.member_id),
          kept = this.selected().filter((m) => on.includes(m));
        this.put({ members: kept.length ? kept : on.length === this.anchor()?.people ? on : [] });
      }
      if (!withPreview && this.formOpen() && c.authority.can_confirm) void this.loadSources(id, epoch);
    } catch (e) {
      if (epoch !== this.epoch) return;
      // While viewing as someone else only this one step is refused; the page and what was typed stay.
      const refused = e instanceof ApiError && [401, 403].includes(e.status) && e.code !== 'ADMISSION_ACTUAL_RECORDER_REQUIRED';
      const signedOut = e instanceof ApiError && e.status === 401;
      // A chosen admission that can't be read, or that the server refuses, leaves the form open for another one.
      if (!withPreview || signedOut) this.context.set(null);
      this.reviewState.emit(null);
      this.error.set(
        e instanceof ApiError && e.status === 404 && !withPreview
          ? 'The admission can’t be linked yet, so this incident can’t be closed.'
          : describeError(e),
      );
      // What was typed stays (25 Dec 2026): the page reads the report again, and empties this form too when it no longer
      // opens for this person. One refused check-in had emptied the whole closure.
      if (refused) this.denied.emit(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  setReference(value: string) {
    this.put({ reference: value, members: [] });
    this.context.update((c) => (c ? { ...c, preview: null } : null));
    this.attested.set(false);
  }
  /** One of this person's recent admissions: fills the reference and previews it at once. */
  pick(reference: string) {
    if (this.locked() || this.busy()) return;
    this.setReference(reference);
    void this.load(true);
  }
  chooseAnchor(id: string) {
    this.put({ transport: id, members: [] });
    this.attested.set(false);
  }
  chooseMember(id: string, checked: boolean) {
    if (!this.preview()?.members.some((m) => m.member_id === id)) return;
    const ids = this.selected();
    this.put({ members: checked ? [...new Set([...ids, id])] : ids.filter((x) => x !== id) });
    this.attested.set(false);
  }
  setAssociation(value: string) {
    this.put({ association: value });
    this.attested.set(false);
  }
  setCorrection(value: string) {
    this.put({ correction: value });
    this.attested.set(false);
  }
  /** Opens the form on a confirmed admission. What this person already wrote on it is still there. */
  beginCorrection() {
    if (this.locked() || this.busy() || this.correcting()) return;
    const id = this.bundle().incident.id;
    this.put({ correcting: true });
    this.attested.set(false);
    if (!this.sources()) void this.loadSources(id, this.epoch);
    void this.readChosen(id);
    // The button gives way to the line that says where the form is.
    afterNextRender(() => this.host.querySelector<HTMLElement>('[data-correcting]')?.focus(), { injector: this.injector });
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
