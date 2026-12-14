import { plainKey } from '../../core/plain-words';
import { Component, DestroyRef, ElementRef, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { describeError } from '../../core/api-client';
import { NormalArrivalApi } from '../../core/normal-arrival-api';
import { NormalArrivalModel } from '../../core/normal-arrival-model';
import { dateTime, timeLeft, timeOfDay } from '../../core/dates';
import { plural } from '../../core/overview';
import { revealPart } from '../reveal-alert';
import { BackLink } from '../back-link';

/** The support needs an arrival needs known, in the order staff read them. */
const NEED_KINDS = ['medical', 'mobility', 'assisted'] as const;

@Component({
  selector: 'app-normal-arrival',
  imports: [BackLink, FormsModule, RouterLink],
  templateUrl: './normal-arrival.html',
  styleUrl: './normal-arrival.css',
})
export class NormalArrivalPage {
  readonly access = inject(AccessService);
  private api = inject(NormalArrivalApi);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  private config = inject(API_CONFIG);
  private params = toSignal(inject(ActivatedRoute).paramMap);
  private epoch = 0;
  readonly model = new NormalArrivalModel(
    this.api,
    {
      getItem: (k) => sessionStorage.getItem(k),
      setItem: (k, v) => sessionStorage.setItem(k, v),
      removeItem: (k) => sessionStorage.removeItem(k),
    },
    this.config.baseUrl ?? 'none',
  );
  readonly starting = signal(false);
  readonly startError = signal('');
  readonly manualSource = signal('');
  readonly physicallyPresent = signal(false);
  readonly arrivalReviewed = signal(false);
  readonly now = signal(Date.now());
  readonly enabled = this.config.mode === 'api' && !!this.config.baseUrl;
  readonly aggregateId = computed(() => this.params()?.get('id') ?? '');
  readonly pendingElsewhere = computed(() => !!this.model.pending() && this.model.pending()!.aggregate_id !== this.aggregateId());
  readonly pendingFamilyRoute = computed(() => ['/sakuna/evacuee-monitoring', this.model.pending()?.aggregate_id ?? '', 'arrival']);
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'evacuee-monitoring') &&
      can(this.access.current(), 'sakuna', 'Evacuee monitoring', 'View') &&
      can(this.access.current(), 'sakuna', 'Evacuee monitoring', 'View evacuee needs'),
  );
  readonly actual = computed(
    () => !!this.access.signedIn() && this.access.signedIn()?.id === this.access.current().id && !this.access.viewingAs(),
  );
  readonly canManage = computed(() => this.actual() && can(this.access.current(), 'sakuna', 'Evacuee monitoring', 'Manage evacuation'));
  readonly centre = computed(() => this.model.context()?.centres.find((c) => c.id === this.model.placement()?.centre_id) ?? null);
  readonly draftSelectionCurrent = computed(() => {
    const d = this.model.draft(),
      p = this.model.placement();
    return (
      !!d &&
      !!p &&
      d.placement.centre_id === p.centre_id &&
      d.placement.room_id === p.room_id &&
      JSON.stringify([...d.member_ids].sort()) === JSON.stringify([...this.model.selected()].sort())
    );
  });
  readonly confirmed = computed(() => {
    this.now();
    const f = this.model.confirmation(),
      d = this.model.draft();
    return (
      !!f &&
      !!d &&
      !d.consumed_at &&
      this.draftSelectionCurrent() &&
      f.id === d.confirmation?.token_id &&
      Number.isFinite(Date.parse(f.expires_at)) &&
      Date.parse(f.expires_at) > this.now() &&
      f.draft_id === d.id &&
      f.draft_version === d.version &&
      f.selection_revision === d.selection_revision
    );
  });
  /** Record physical arrival A (owner, 8 Dec 2026): People → Room → Confirm → Record, one part at a time. */
  readonly stepNames = ['People', 'Room', 'Confirm', 'Record'] as const;
  private readonly wantStep = signal(1);
  /** The furthest step the current records allow: people chosen, then a room with its draft saved, then an attestation. */
  readonly reachable = computed(() => {
    if (!this.model.selected().length) return 1;
    if (!this.model.placement() || !this.draftSelectionCurrent()) return 2;
    if (!this.model.confirmation()) return 3;
    return 4;
  });
  /** The step shown: the one asked for, never past what the records allow (Back keeps every choice). */
  readonly step = computed(() => Math.min(this.wantStep(), this.reachable()));
  /**
   * E2E 11 Dec 2026: after an arrival was recorded the stepper fell back to Confirm, with an empty attestation form for
   * a draft already used. A recorded arrival is the stepper's result: every step done, the receipt, and what comes next.
   */
  readonly arrived = computed(() => this.model.receipt()?.kind === 'arrive');
  /**
   * The family's reasons under Current availability (E2E 11 Dec 2026: "Choose the arriving people, then check rooms." stayed
   * on the Record step and on the result): none on Record and once the arrival is recorded.
   */
  readonly availability = computed(() => (this.arrived() || this.step() === 4 ? [] : (this.model.context()?.reasons ?? [])));
  /**
   * Saved arrival drafts, each once: those not used yet first, then by when they were used, newest first (E2E 11 Dec 2026:
   * the same "… · 1 person · Consumed by a recorded arrival" line twice, with no date). As on the checkout page.
   */
  readonly savedDrafts = computed(() => {
    const seen = new Set<string>(),
      order = (d: { consumed_at: string | null; updated_at: string }) => d.consumed_at ?? '9999' + d.updated_at;
    return (this.model.current()?.drafts ?? [])
      .filter((d) => !seen.has(d.id) && !!seen.add(d.id))
      .sort((a, b) => order(b).localeCompare(order(a)));
  });
  /** E2E round 9 (11 Dec 2026): "Saved arrival drafts" while one is not used yet; "Earlier arrival drafts" once every one is. */
  readonly draftsHeading = computed(() =>
    this.savedDrafts().some((d) => !d.consumed_at) ? 'Saved arrival drafts' : 'Earlier arrival drafts',
  );
  /** Someone in the family can still arrive, and this person may record it. */
  readonly anotherPossible = computed(() => this.canManage() && (this.model.context()?.members ?? []).some((m) => m.eligible));
  /** The physical confirmation's two minutes (the server's hold) have run out. */
  readonly confirmationExpired = computed(() => {
    const f = this.model.confirmation();
    return !!f && !(Date.parse(f.expires_at) > this.now());
  });
  /** Moves to a step the records already allow, so a later change never jumps the page forward by itself. */
  goStep(n: number) {
    this.wantStep.set(Math.max(1, Math.min(this.reachable(), n)));
  }
  resume(id: string) {
    this.clearAttestation();
    this.model.resumeDraft(id);
    this.goStep(3);
  }
  readonly canAttest = computed(
    () =>
      this.canManage() &&
      !this.model.locked() &&
      !!this.model.context()?.capabilities.attest &&
      !!this.model.draft() &&
      !this.model.draft()!.consumed_at &&
      this.draftSelectionCurrent() &&
      this.physicallyPresent() &&
      !!this.manualSource().trim() &&
      this.manualSource().length <= 2000,
  );
  readonly canArrive = computed(
    () =>
      this.canManage() && !this.model.locked() && !!this.model.context()?.capabilities.arrive && this.confirmed() && this.arrivalReviewed(),
  );
  constructor() {
    effect(() => {
      const identity = JSON.stringify([
        this.access.signedIn(),
        this.access.current(),
        this.access.viewingAs(),
        this.access.scopeFilter(),
        this.params()?.get('id'),
      ]);
      const allowed = this.canView() && this.actual();
      untracked(() => {
        void identity;
        void this.start(allowed);
      });
    });
    effect(() => {
      this.model.context();
      this.model.draft();
      this.model.confirmation();
      this.model.pending();
      untracked(() => {
        this.manualSource.set('');
        this.physicallyPresent.set(false);
        this.arrivalReviewed.set(false);
      });
    });
    const timer = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      this.epoch++;
      this.model.destroy();
    });
  }
  private async start(allowed: boolean) {
    const epoch = ++this.epoch;
    this.model.destroy();
    this.startError.set('');
    this.starting.set(false);
    this.clearAttestation();
    if (!this.enabled || !allowed) return;
    const id = this.params()?.get('id');
    if (!id) return;
    this.starting.set(true);
    try {
      const context = await this.api.context();
      if (epoch !== this.epoch) return;
      if (context.contract !== 'S06-ARRIVAL-1' || context.actor.person_id !== this.access.current().id || !this.actual())
        throw Error('Arrival access does not match the current signed-in staff identity.');
      await this.model.connect(context.actor, id);
    } catch (e) {
      if (epoch === this.epoch) this.startError.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.starting.set(false);
    }
  }
  readonly w = plainKey;
  readonly when = dateTime;
  readonly time = timeOfDay;
  /**
   * "Expires 10:16 AM · 1 min 40 s left", then "Expired at 10:16 AM". E2E 11 Dec 2026: the server holds a physical
   * confirmation for 2 minutes, and "Expires 11 Dec 2026, 10:16 AM" did not say how little time that leaves.
   */
  expiryText(at: string) {
    const left = timeLeft(at, this.now());
    return left ? 'Expires ' + timeOfDay(at) + ' · ' + left : 'Expired at ' + timeOfDay(at);
  }
  clearAttestation() {
    this.manualSource.set('');
    this.physicallyPresent.set(false);
    this.arrivalReviewed.set(false);
  }
  chooseMember(id: string, checked: boolean) {
    this.clearAttestation();
    this.model.chooseMember(id, checked);
  }
  chooseRoom(centre: string, room: string) {
    this.clearAttestation();
    this.model.chooseRoom(centre, room);
  }
  memberName(id: string) {
    return this.model.context()?.members.find((m) => m.id === id)?.name ?? 'Member details unavailable';
  }
  recordedState(id: string) {
    const stay = this.model.current()?.aggregate.state.stays.find((s) => s.member_id === id);
    return !stay
      ? 'No recorded stay'
      : stay.state === 'present'
        ? 'Recorded present'
        : stay.state === 'in_transit'
          ? 'Recorded in transit'
          : 'Recorded departed';
  }
  /**
   * A center's label: from the current options, else from the selection the page sent (Flow 06 final run, 11 Dec 2026:
   * after an arrival the options are gone, and the receipt read "Recorded center (current label unavailable)").
   */
  currentCentreName(id: string) {
    const known = this.model.context()?.centres.find((c) => c.id === id)?.name;
    if (known) return known;
    const sent = [this.model.receipt()?.selection, this.model.draft()?.selection, this.model.confirmation()?.binding].find(
      (s) => s?.placement?.centre_id === id && !!s.centre_label,
    );
    return sent?.centre_label ?? 'Recorded center (current label unavailable)';
  }
  /**
   * Why a center or room can't take these people now, and what to do, by the server's reason (E2E 11 Dec 2026: every
   * center that could not take arrivals read the same "Arrival could not be confirmed"). The center codes come from the
   * server's readiness check of each center (normal-arrival/authority.ts and centre-readiness/basis.ts).
   */
  private readonly normalReasons: Record<string, string> = {
    ARRIVAL_OPTIONS_REQUIRED: 'Choose the arriving people, then check rooms.',
    ARRIVAL_APPROVAL_REQUIRED: 'Not open for arrivals: the MDRRMO has not approved its readiness. Choose another center.',
    ARRIVAL_SOURCE_CHANGED:
      'Its readiness approval has lapsed: the center or its head count changed after it was approved. Choose another center until the MDRRMO approves it again.',
    ARRIVAL_UNAVAILABLE:
      'Not ready for arrivals: its readiness checks fail now (a room or limit not ready, or more people than a limit). Choose another center.',
    ARRIVAL_COUNTER_RECONCILIATION:
      "Its head count doesn't match the people recorded there. Choose another center until an authorized person matches the counts.",
    ARRIVAL_CAPACITY: "Full: these people would pass the center's or the room's person limit. Choose another room.",
    ARRIVAL_NEEDS_UNKNOWN:
      'A selected person’s medical, mobility or assisted needs are not recorded. Their needs must be recorded before arrival.',
    ARRIVAL_ROOM_UNAVAILABLE: 'This room is not open: it is not marked ready or has no person limit. Choose another room.',
    ARRIVAL_SUPPORT: 'This room can’t meet the selected people’s recorded support needs. Choose another room.',
    EVAC_ALREADY_ACTIVE: 'A selected person is already recorded at a center or in transit.',
    EVAC_MEMBER_IDENTITY_CHANGED: 'A member’s record changed. Recheck the family records.',
    EVAC_CENTRE_AUTHORITY_UNAVAILABLE: "Arrivals can't be recorded at this center from here. Choose another center.",
    READINESS_CONFIGURATION_REQUIRED: 'Not set up for arrivals: the center has no rooms set up yet. Choose another center.',
    READINESS_SYNTHETIC_SOURCE: "A test center: real arrivals can't be recorded here. Choose another center.",
    READINESS_INDEX_INCOMPLETE: "Its counts aren't checked yet, so its free places are unknown. Choose another center.",
    READINESS_INDEX_INCONSISTENT: "Its room placements don't match its records. Choose another center until they are matched.",
    READINESS_PROJECTION_MISMATCH: "Its room placements don't match its records. Choose another center until they are matched.",
    READINESS_OVERLAP: 'Some people there are both present and reserved, so its free places are unknown. Choose another center.',
    READINESS_IDENTITY_CHANGED: 'A family recorded there changed, so its counts need checking. Choose another center.',
    READINESS_ROOM_UNAVAILABLE: 'Its count names a room that is closed or missing. Choose another center.',
    READINESS_SOURCE_CHANGED: 'Its set-up changed and must be saved again in Center readiness. Choose another center.',
  };
  reasonLabel(value: string) {
    const labels: Record<string, string> = {
      NORMAL_AUTHORITY_UNAVAILABLE: 'Normal arrival is not available for this destination.',
      MEMBER_ALREADY_PRESENT: 'This person already has a current placement.',
      MEMBER_IN_TRANSIT: 'This person is currently in transit.',
      MEMBER_LOCKED: 'An active transfer locks this person.',
      NEEDS_UNSUPPORTED: 'The selected room cannot meet the selected people’s recorded support needs.',
      CAPACITY_UNKNOWN: 'Capacity is unknown. This room cannot accept an arrival.',
      CAPACITY_EXCEEDED: 'There is insufficient available person capacity.',
      SOURCE_EXPIRED: 'The reviewed source has expired. Recheck the current records.',
      SOURCE_CHANGED: 'The reviewed source changed. Compare current records before continuing.',
      READINESS_NOT_APPROVED: 'A current approved readiness declaration is required.',
      CONFIRMATION_EXPIRED: 'The in-person check expired. Check again.',
    };
    return (
      this.normalReasons[value] ??
      labels[value] ??
      (/^[A-Z][A-Z0-9_]+$/.test(value)
        ? "This center can't take these people right now. Choose another center, or ask the MDRRMO to check its readiness."
        : value)
    );
  }
  /** A room's own reasons: the center's reason, which every room of it repeats, is said once on the center. */
  roomReasons(centre: { reasons: string[] }, room: { reasons: string[] }) {
    return room.reasons.filter((r) => !centre.reasons.includes(r));
  }
  /**
   * A center's reasons. E2E round 9 (11 Dec 2026): a center with no rooms read "Unknown / Unknown" in every figure, "Not set
   * up for arrivals…" and "No current active rooms are available." It now reads one line, "Not set up for arrivals: no rooms
   * yet.", with no figures; its other reasons stay, and the one that says it has no rooms is not said twice.
   */
  centreReasons(centre: { reasons: string[]; rooms: unknown[] }) {
    return centre.rooms.length ? centre.reasons : centre.reasons.filter((r) => r !== 'READINESS_CONFIGURATION_REQUIRED');
  }
  /** What every row would repeat, said once for the list: a shared support-needs line, and each reason with its people. */
  readonly memberNotes = computed(() => {
    const members = this.model.context()?.members ?? [],
      needs = new Set(members.map((m) => m.needs_summary)),
      reasons = new Map<string, string[]>();
    for (const m of members) for (const r of m.reasons) reasons.set(r, [...(reasons.get(r) ?? []), m.name]);
    return {
      sharedNeeds: members.length > 1 && needs.size === 1 ? members[0].needs_summary : '',
      reasons: [...reasons].map(([r, names]) => ({ text: this.reasonLabel(r), names: names.join(', ') })),
    };
  });
  /**
   * Flow 06 final run (11 Dec 2026): the server refuses an arrival while a selected person's medical, mobility or assisted
   * needs are unknown (ARRIVAL_NEEDS_UNKNOWN). Who is missing what, from the current options read.
   */
  readonly needsGaps = computed(() =>
    (this.model.context()?.members ?? [])
      .filter((m) => this.model.selected().includes(m.id) && m.needs)
      .map((m) => ({ name: m.name, missing: NEED_KINDS.filter((k) => m.needs![k] === 'unknown').join(', ') }))
      .filter((g) => g.missing),
  );
  /** The family's needs record, for someone who may record needs there (Household vulnerability, Edit); null otherwise. */
  readonly needsLink = computed(() => {
    const familyId = this.model.current()?.aggregate.family_id,
      me = this.access.current();
    return familyId && canOpenSub(me, 'residents', 'household-vulnerability') && can(me, 'residents', 'Household vulnerability', 'Edit')
      ? ['/residents/household-vulnerability/edit', familyId]
      : null;
  });
  count(value: number | null | undefined) {
    return value === null || value === undefined ? 'Unknown' : String(value);
  }
  /** "1 family", "3 families", "Unknown families" (E2E 10 Dec 2026: "1 families"). */
  counted(value: number | null | undefined, one: string, many: string) {
    return value === null || value === undefined ? 'Unknown ' + many : plural(value, one, many);
  }
  async save() {
    if (this.canManage()) await this.model.save();
  }
  /** After attesting, Record is next: the confirmation lasts only 2 minutes. */
  async attest() {
    if (!this.canAttest()) return;
    await this.model.attest(this.manualSource());
    if (this.confirmed()) this.goStep(4);
  }
  async arrive() {
    if (!this.canArrive()) return;
    await this.model.arrive();
    if (this.arrived()) revealPart(this.host, this.injector, '#step-done');
  }
  /** "Record another arrival": the receipt is put away and the family read again, from step 1. */
  async recordAnother() {
    if (this.model.locked()) return;
    this.clearAttestation();
    this.model.clearReceipt();
    this.wantStep.set(1);
    await this.model.refresh();
  }
  async recover() {
    if (!this.pendingElsewhere()) await this.model.recover();
  }
}
