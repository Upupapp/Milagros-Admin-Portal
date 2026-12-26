import { Component, DestroyRef, computed, effect, inject, signal, untracked, afterNextRender, ElementRef, Injector } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { describeError } from '../../core/api-client';
import { CentreReadinessApi } from '../../core/centre-readiness-api';
import { NormalCheckoutApi } from '../../core/normal-checkout-api';
import { NormalCheckoutModel } from '../../core/normal-checkout-model';
import { dateTime, timeLeft, timeOfDay } from '../../core/dates';
import { plural } from '../../core/overview';
import { typedWork } from '../../core/typed-work';
import { NavHistory } from '../../core/nav-history';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { ServerClock } from '../../core/server-clock';
import { revealRefusals } from '../reveal-alert';
import { BackLink } from '../back-link';
import { NotHere } from '../not-here';
import { givenName, nameList } from './centre-inside';
const LEFT_WAYS = ['Saw them leave', 'Checked their names on the list', 'Saw who picked them up', 'Checked that their space is empty'];
const OTHER_WAY = 'Others';

@Component({
  selector: 'app-normal-checkout',
  imports: [BackLink, FormsModule, RouterLink, Icon, NotHere],
  templateUrl: './normal-checkout.html',
  styleUrl: './normal-checkout.css',
})
export class NormalCheckoutPage {
  readonly when = dateTime;
  readonly time = timeOfDay;
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  readonly api = inject(NormalCheckoutApi);
  private config = inject(API_CONFIG);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  private router = inject(Router);
  private history = inject(NavHistory);
  private toasts = inject(Toasts);
  private params = toSignal(inject(ActivatedRoute).paramMap);
  private epoch = 0;
  readonly model = new NormalCheckoutModel(
    this.api,
    {
      getItem: (k) => sessionStorage.getItem(k),
      setItem: (k, v) => sessionStorage.setItem(k, v),
      removeItem: (k) => sessionStorage.removeItem(k),
    },
    this.config.baseUrl ?? 'none',
    () => this.serverClock.now(),
  );
  readonly enabled = this.config.mode === 'api' && !!this.config.baseUrl;
  readonly starting = signal(false);
  readonly startError = signal('');
  /** "How did you check that they left?" is a checklist (Kim, 17 Dec 2026); Others opens a text field beside it. */
  readonly wayChoices = LEFT_WAYS;
  readonly otherWay = OTHER_WAY;
  readonly ways = signal<string[]>([]);
  readonly wayText = signal('');
  /** What is saved: every ticked answer, then what was typed for Others. Empty while Others has no text. */
  readonly manualSource = computed(() => {
    const ticked = this.ways(),
      typed = this.wayText().trim(),
      other = ticked.includes(OTHER_WAY);
    return other && !typed ? '' : [...LEFT_WAYS.filter((w) => ticked.includes(w)), ...(other ? [typed] : [])].join('; ');
  });
  readonly physicalDeparture = signal(false);
  readonly finalReviewed = signal(false);
  /** The one button is running its steps: what staff wrote and ticked stays until they are done. */
  readonly recording = signal(false);
  /**
   * Two staff on one family (Kim, 17 Dec 2026): what changed, said at the top of the page with the newest records already
   * loaded. `retry` only when they could not be loaded.
   */
  readonly changed = signal<{ title: string; text: string; retry: boolean } | null>(null);
  private refused: { version: number; members: string[] } | null = null;
  /** By the server's clock, as the check's end is. */
  readonly now = signal(this.serverClock.now());
  readonly aggregateId = computed(() => this.params()?.get('id') ?? '');
  readonly actual = computed(
    () => !!this.access.signedIn() && this.access.signedIn()?.id === this.access.current().id && !this.access.viewingAs(),
  );
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'evacuee-monitoring') &&
      can(this.access.current(), 'sakuna', 'Evacuee monitoring', 'View'),
  );
  readonly canManage = computed(() => this.actual() && can(this.access.current(), 'sakuna', 'Evacuee monitoring', 'Manage evacuation'));
  /** N14: the address leads to no family (and no unfinished save waits to be checked): `app-not-here` in place of the page. */
  readonly gone = computed(() => this.model.missing() && !this.model.pending());
  readonly pendingElsewhere = computed(() => !!this.model.pending() && this.model.pending()!.aggregate_id !== this.aggregateId());
  /** A save whose answer never came. While the button is still running its steps there is nothing to check yet. */
  readonly unsure = computed(() => !this.recording() && !!this.model.pending());
  readonly pendingFamilyRoute = computed(() => ['/sakuna/evacuee-monitoring/checkout', this.model.pending()?.aggregate_id ?? '']);
  readonly selectedSource = computed(() => this.model.options()?.source ?? this.model.draft()?.selection.source ?? null);
  /** Names in the checkout summary: who leaves and who stays, in family order. */
  readonly leaving = computed(() => {
    const chosen = this.model.selected();
    return (this.model.current()?.display.members ?? []).filter((m) => chosen.includes(m.member_id)).map((m) => m.name);
  });
  /** What staff confirm (Kim, 17 Dec 2026): short, as the names and the room are in the Summary beside it. */
  readonly leftStatement = computed(() => {
    const names = this.leaving(),
      who = !names.length ? 'they have' : names.length === 1 ? names[0] + ' has' : `these ${names.length} people have`;
    return `I checked in person that ${who} left.`;
  });
  /** Who is still inside and not leaving, and who had already left (Kim, 17 Dec 2026): two different answers in the Summary. */
  readonly staying = computed(() => this.others((state) => state === 'present' || state === 'in_transit'));
  readonly leftEarlier = computed(() => this.others((state) => state === 'departed'));
  private others(is: (state: string | undefined) => boolean) {
    const chosen = this.model.selected();
    return (this.model.current()?.display.members ?? [])
      .filter((m) => !chosen.includes(m.member_id) && is(this.stay(m.member_id)?.state))
      .map((m) => m.name);
  }
  /** The one recorded room every present member is in, or null when they are in different rooms (or none is present). */
  readonly commonPlace = computed(() => {
    const places = (this.model.current()?.aggregate.state.stays ?? [])
      .filter((s) => s.state === 'present' && s.placement)
      .map((s) => s.placement!);
    const first = places[0];
    return first && places.every((p) => p.centre_id === first.centre_id && p.room_id === first.room_id) ? first : null;
  });
  /** The counts block shows only what the summary's Room now can't: several rooms, unknown counts or missing checks. */
  readonly countsShown = computed(() => {
    const c = this.model.current();
    return !!c && (!this.commonPlace() || !c.counters_complete || c.counter_reads.some((r) => r.status !== 'current'));
  });
  /** The source room's checked counts, from the latest source review (or the family read). Never inferred. */
  readonly roomNow = computed(() => {
    const s = this.selectedSource() ?? this.commonPlace();
    if (!s) return 'Not reviewed';
    const reads = this.model.options()?.counter_reads ?? this.model.current()?.counter_reads ?? [];
    const read = reads.find((r) => r.centre_id === s.centre_id);
    const room = read?.status === 'current' ? read.result?.counts.rooms.find((r) => r.room_id === s.room_id) : undefined;
    return room ? `${this.count(room.present)} present / ${this.counted(room.present_families, 'family', 'families')}` : 'Unknown';
  });
  /**
   * E2E 11 Dec 2026: after a recorded checkout the summary read "Room now: Unknown" and "Physical confirmation: Not
   * attested" beside a receipt that said the room was empty. The departure on screen is recorded: its draft is used up
   * and its checkout receipt is on the page.
   */
  readonly departed = computed(() => {
    const r = this.model.receipt(),
      d = this.model.draft();
    return r?.kind === 'checkout' && !!d?.consumed_at && r.draft_id === d.id;
  });
  /**
   * Notes and Confirm show their fields from the start, greyed until someone is ticked (Kim, 16 Dec 2026), so the page
   * keeps one layout. Not once the departure is recorded.
   */
  readonly formShown = computed(() => !this.departed());
  /** When the recorded departure's physical confirmation was attested, from its attestation receipt; null if not read here. */
  readonly attestedAt = computed(() => {
    const r = this.model.receipt();
    if (!r || !r.confirmation_id) return null;
    return (
      this.model
        .outcomes()
        .find(
          (o) => o.original.kind === 'confirm' && o.original.draft_id === r.draft_id && o.original.confirmation_id === r.confirmation_id,
        )?.original.recorded_at ?? null
    );
  });
  /**
   * The drafts listed under Saved drafts: each once, newest first, without the one the receipt on this page already
   * shows (E2E 11 Dec 2026: "1 person · Consumed: read only" twice, with no dates).
   */
  readonly savedDrafts = computed(() => {
    const shown = this.departed() ? this.model.receipt()?.draft_id : null,
      seen = new Set<string>();
    return (this.model.current()?.drafts ?? [])
      .filter((d) => d.id !== shown && !seen.has(d.id) && !!seen.add(d.id))
      .sort((a, b) => (b.consumed_at ?? '9999').localeCompare(a.consumed_at ?? '9999'));
  });
  readonly unusedDrafts = computed(() => this.savedDrafts().filter((d) => !d.consumed_at));
  readonly earlierDepartures = computed(() => this.savedDrafts().filter((d) => !!d.consumed_at));
  /** "Expires 10:16 AM · 1 min 40 s left", then "Expired at 10:16 AM": the server holds a confirmation for 2 minutes. */
  expiryText(at: string) {
    const left = timeLeft(at, this.now());
    return left ? 'Expires ' + timeOfDay(at) + ' · ' + left : 'Expired at ' + timeOfDay(at);
  }
  readonly confirmationLive = computed(() => {
    this.now();
    const f = this.model.confirmation();
    return !!f && Number.isFinite(Date.parse(f.expires_at)) && Date.parse(f.expires_at) > this.now();
  });
  readonly canAttest = computed(
    () =>
      this.canManage() &&
      this.model.canAttest() &&
      this.physicalDeparture() &&
      !!this.manualSource().trim() &&
      Array.from(this.manualSource()).length <= 2000,
  );
  readonly canCommit = computed(() => this.canManage() && this.model.canCheckout() && this.confirmationLive() && this.finalReviewed());
  /** Family members who can still be checked out: present, in a recorded room, and not in a transfer. */
  readonly stillHere = computed(() =>
    (this.model.current()?.display.members ?? []).filter((m) => {
      const s = this.stay(m.member_id);
      return s?.state === 'present' && !!s.placement && !this.lockedMember(m.member_id);
    }),
  );
  /**
   * The center the people chosen are in (test matrix D6.7: a family can be at two centers), else the one the family is in,
   * else the last one this person checked them out of; null when it can't be known.
   */
  readonly centreId = computed(() => {
    const c = this.model.current(),
      chosen = this.model
        .selected()
        .map((id) => this.stay(id))
        .find((s) => s?.state === 'present' && s.placement)?.placement?.centre_id;
    return (
      this.selectedSource()?.centre_id ??
      chosen ??
      c?.aggregate.state.stays.find((s) => s.state === 'present' && s.placement)?.placement?.centre_id ??
      this.departures()[0]?.selection.source.centre_id ??
      null
    );
  });
  /**
   * Where this page leads back to (Kim, 17 Dec 2026): the family's center, whatever page it was opened from. The list of
   * centers when the center isn't known, and Evacuees for staff who can't open center pages.
   */
  readonly exit = computed(() => this.exitTo(this.centreId()));
  private exitTo(id: string | null) {
    if (!canOpenSub(this.access.current(), 'sakuna', 'centre-profiles'))
      return { label: 'Evacuees', button: 'Back to evacuees', url: '/sakuna/evacuee-monitoring' };
    return {
      label: 'Centers',
      button: id ? 'Back to the center' : 'Back to centers',
      url: '/sakuna/centre-profiles' + (id ? '/profile/' + id : ''),
    };
  }
  /** This person's recorded departures of the family, newest first. */
  private readonly departures = computed(() =>
    (this.model.current()?.drafts ?? []).filter((d) => !!d.consumed_at).sort((a, b) => b.consumed_at!.localeCompare(a.consumed_at!)),
  );
  /** Who left and when, once no one is inside: each person once, by their last departure. No time when others recorded it. */
  readonly goneLines = computed(() => {
    const left = (this.model.current()?.display.members ?? []).map((m) => m.member_id).filter((id) => this.stay(id)?.state === 'departed'),
      told = new Set<string>(),
      names = (ids: string[]) => ids.map((id) => this.memberName(id)).join(', '),
      lines = this.departures().flatMap((d) => {
        const ids = left.filter((id) => d.selection.member_ids.includes(id) && !told.has(id));
        ids.forEach((id) => told.add(id));
        return ids.length ? [names(ids) + ' · ' + dateTime(d.consumed_at!)] : [];
      }),
      rest = left.filter((id) => !told.has(id));
    return rest.length ? [...lines, names(rest)] : lines;
  });
  readonly knownEmptyPresentSet = computed(() => {
    const c = this.model.current();
    return (
      !!c &&
      c.authority.status === 'unavailable' &&
      c.authority.reasons.length > 0 &&
      c.authority.reasons.every((r) => r.code === 'MEMBER_NOT_PRESENT') &&
      c.capabilities.checkout === false &&
      c.counters_complete === true &&
      c.counter_reads.length === 0 &&
      c.counters.length === 0 &&
      !c.aggregate.state.stays.some((s) => s.state === 'present') &&
      !c.aggregate.state.transfers.some((t) => t.state === 'reserved' || t.state === 'in_transit')
    );
  });
  /** Record departures B (owner, 10 Dec 2026): when departures can't be recorded, the reason comes first and the steps
   * are greyed. "Review source and counts" opens the steps; work already started (options, a draft) always shows them. */
  readonly stepsOpen = signal(false);
  readonly blocked = computed(() => {
    const c = this.model.current();
    return (
      !!c &&
      c.authority.status !== 'available' &&
      !this.knownEmptyPresentSet() &&
      !this.stepsOpen() &&
      !this.model.options() &&
      !this.model.draft() &&
      !this.model.pending() &&
      !c.drafts.length &&
      !c.draft_conflicts.length
    );
  });
  readonly countsUnchecked = computed(() => {
    const c = this.model.current();
    return !!c && (c.authority.status === 'needs_reconciliation' || !c.counters_complete);
  });
  /**
   * Flow 06 final run (11 Dec 2026): POPULATION_RECONCILIATION_REQUIRED (readiness kept a count that no longer matches who
   * is present) said only "Counts at this center aren't checked". The fix is a new, checked opening count approved in
   * Center readiness: its page for the center the family is at, for someone who may open it; null otherwise.
   */
  readonly readinessLink = computed(() => {
    if (!canOpenSub(this.access.current(), 'sakuna', 'centre-readiness')) return null;
    const centre = this.model.current()?.aggregate.state.stays.find((s) => s.state === 'present' && s.placement)?.placement?.centre_id;
    return centre ? ['/sakuna/centre-readiness', centre] : ['/sakuna/centre-readiness'];
  });
  readonly blockedReason = computed(() =>
    (this.model.current()?.authority.reasons ?? [])
      .map((r) => r.detail.trim())
      .filter(Boolean)
      .map((d) => (/[.!?]$/.test(d) ? d : d + '.'))
      .join(' '),
  );
  /** The greyed first step: "0 of 1 · Sample head, present"; a large family gives its count present instead. */
  readonly peopleLine = computed(() => {
    const c = this.model.current();
    if (!c) return '';
    const members = c.display.members,
      start = this.model.selected().length + ' of ' + members.length;
    if (members.length > 3) return start + ' · ' + members.filter((m) => this.stay(m.member_id)?.state === 'present').length + ' present';
    return [
      start,
      ...members.map(
        (m) =>
          m.name +
          ', ' +
          this.state(m.member_id)
            .replace(/^Recorded /, '')
            .toLowerCase(),
      ),
    ].join(' · ');
  });
  constructor() {
    revealRefusals(() => this.model.error());
    effect(() => {
      const state = JSON.stringify([
        this.access.signedIn(),
        this.access.current(),
        this.access.viewingAs(),
        this.access.scopeFilter(),
        this.aggregateId(),
      ]);
      const allowed = this.canView() && this.actual();
      untracked(() => {
        void state;
        void this.start(allowed);
      });
    });
    effect(() => {
      this.model.draft();
      this.model.pending();
      this.model.options();
      untracked(() => {
        if (!this.recording()) this.clearPhysical();
      });
    });
    effect(() => {
      const c = this.model.current();
      untracked(() => {
        if (c) void this.loadPlaceNames(c);
      });
    });
    effect(() => {
      const s = this.model.options()?.source;
      if (s) untracked(() => this.learn(s));
    });
    const timer = setInterval(() => this.now.set(this.serverClock.now()), 1000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      clearTimeout(this.readTimer);
      this.epoch++;
      this.model.destroy();
    });
  }
  /**
   * N24, N25 (25 Dec 2026): who was ticked, the notes and how it was checked. Leaving asks first (`core/typed-work.ts`).
   * Put back, the people and the notes are; how it was checked is asked again, as it is whenever the room is read again.
   */
  readonly typed = typedWork({
    read: () => ({
      people: this.model.selected(),
      departure: this.model.departure(),
      ways: this.ways(),
      how: this.wayText(),
      in_person: this.physicalDeparture(),
    }),
    write: (v) => {
      for (const id of v.people) this.model.toggleMember(id, true);
      this.model.departure.set(v.departure);
      this.readRoomSoon();
    },
    key: () => 'checkout:' + this.aggregateId(),
    ask: 'This departure isn’t recorded yet. Leave this page and discard what you entered?',
  });
  private async start(allowed: boolean) {
    const epoch = ++this.epoch;
    this.typed.keep();
    this.placeNames.set({});
    this.roomsRead.clear();
    this.model.destroy();
    this.starting.set(false);
    this.startError.set('');
    this.changed.set(null);
    this.stepsOpen.set(false);
    this.clearPhysical();
    if (!allowed || !this.enabled || !this.aggregateId()) return;
    this.starting.set(true);
    try {
      const c = await this.api.context();
      if (epoch !== this.epoch) return;
      if (c.contract !== 'S06-CHECKOUT-1' || c.actor.person_id !== this.access.current().id || !this.actual())
        throw Error('Checkout access does not match the actual signed-in staff identity.');
      this.model.beforeClear = () => this.typed.keep();
      await this.model.initialize(c.actor, this.aggregateId());
      if (epoch !== this.epoch) return;
      this.typed.settled();
      // While an earlier save waits to be checked every box is locked: what was chosen comes back after that (recover).
      if (this.model.current() && !this.model.pending() && this.typed.bringBack())
        this.say('What you chose before is back', 'Check who is leaving and the notes, then confirm again.');
    } catch (e) {
      if (epoch === this.epoch) this.startError.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.starting.set(false);
    }
  }
  /** Centre and room names by `centre_id|room_id`, so a recorded stay shows names, not IDs (Final-QA L-4). */
  readonly placeNames = signal<Record<string, string>>({});
  private placeKey(p: { centre_id: string; room_id: string }) {
    return p.centre_id + '|' + p.room_id;
  }
  /** Reads each recorded room's names once, through the same source review the checkout uses. A failed read leaves the fallback text. */
  private async loadPlaceNames(c: NonNullable<ReturnType<NormalCheckoutModel['current']>>) {
    const epoch = this.epoch,
      seen = new Set(Object.keys(this.placeNames()));
    for (const stay of c.aggregate.state.stays) {
      if (stay.state !== 'present' || !stay.placement) continue;
      const key = this.placeKey(stay.placement);
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        const o = await this.api.options(c.aggregate.id, [stay.member_id]);
        if (epoch !== this.epoch || !o.source || this.placeKey(o.source) !== key) continue;
        this.learn(o.source);
      } catch {
        /* the fallback text stays */
      }
    }
    // Test matrix D6.8: the counts list every room of the center, but the checkout read names only the rooms this family
    // is in ("Room 2: 0 present" was Classroom B). The center's readiness read names every room, for someone who may open it.
    if (!canOpenSub(this.access.current(), 'sakuna', 'centre-readiness')) return;
    const going = c.aggregate.state.transfers.filter((t) => t.state === 'reserved').map((t) => t.destination?.centre_id ?? '');
    for (const id of new Set([...c.counter_reads.map((r) => r.centre_id), ...going].filter(Boolean))) {
      if (this.roomsRead.has(id)) continue;
      this.roomsRead.add(id);
      try {
        const v = await this.injector.get(CentreReadinessApi).get(id);
        if (epoch !== this.epoch) return;
        const rooms = v.basis?.rooms ?? [];
        this.placeNames.update((all) => ({
          ...Object.fromEntries(rooms.map((r) => [this.placeKey({ centre_id: id, room_id: r.room_id }), r.name])),
          ...all,
          [id]: all[id] ?? v.centre.name,
        }));
      } catch {
        /* the fallback text stays */
      }
    }
  }
  /** The centers whose room names were read from their readiness, once each. */
  private readonly roomsRead = new Set<string>();
  private learn(s: { centre_id: string; room_id: string; centre_label: string; room_label: string }) {
    this.placeNames.update((all) => ({ ...all, [this.placeKey(s)]: s.room_label, [s.centre_id]: s.centre_label }));
  }
  placeLabel(p: { centre_id: string; room_id: string }) {
    const centre = this.placeNames()[p.centre_id],
      room = this.placeNames()[this.placeKey(p)];
    return centre && room ? 'Recorded in ' + centre + ' / ' + room : 'Recorded center and room';
  }
  centreName(id: string) {
    return this.placeNames()[id] ?? 'Recorded center';
  }
  roomName(centre: string, room: string, index: number) {
    return this.placeNames()[centre + '|' + room] ?? `Room ${index + 1}`;
  }
  clearPhysical() {
    this.ways.set([]);
    this.wayText.set('');
    this.physicalDeparture.set(false);
    this.finalReviewed.set(false);
  }
  chooseMember(id: string, on: boolean) {
    this.clearPhysical();
    this.changed.set(null);
    this.model.toggleMember(id, on);
    this.readRoomSoon();
  }
  /**
   * The room and its counts are read once the choosing stops (owner, 16 Dec 2026), not on a button. The list is locked
   * while they are read, so a read on every tick would refuse the next one.
   */
  readonly reading = signal(false);
  private readTimer: ReturnType<typeof setTimeout> | undefined;
  private readRoomSoon() {
    clearTimeout(this.readTimer);
    const wanted = () => this.canManage() && !!this.model.selected().length && !this.model.options();
    this.reading.set(wanted());
    if (!wanted()) return;
    this.readTimer = setTimeout(() => {
      this.reading.set(false);
      if (wanted()) void this.readRoom();
    }, 500);
  }
  /** Someone else may have checked them out since the page was opened: they are unticked, and the page says so. */
  async readRoom() {
    const epoch = this.epoch,
      chosen = this.model.selected();
    await this.model.reviewOptions();
    if (epoch !== this.epoch) return;
    const gone = this.goneText(chosen);
    if (gone) this.say('Someone else just updated this family', gone + ' ' + this.nextText());
  }
  /** "Sample Child Cruz already left.": only the people who were ticked and no longer are. */
  private goneText(chosen: string[]) {
    const off = chosen.filter((id) => !this.model.selected().includes(id)),
      names = (ids: string[]) => ids.map((id, i) => (!i ? '' : i === ids.length - 1 ? ' and ' : ', ') + this.memberName(id)).join(''),
      left = off.filter((id) => this.stay(id)?.state === 'departed'),
      moved = off.filter((id) => !left.includes(id));
    return [
      left.length ? names(left) + ' already left.' : '',
      moved.length ? names(moved) + ' can’t be checked out from this room now.' : '',
    ]
      .filter(Boolean)
      .join(' ');
  }
  private nextText() {
    return this.stillHere().length ? 'Check who is leaving, then confirm again.' : 'No one is left to check out.';
  }
  private say(title: string, text: string, retry = false) {
    this.changed.set({ title, text, retry });
    afterNextRender(
      () => {
        const note = this.host.nativeElement.querySelector<HTMLElement>('#nc-changed');
        note?.focus({ preventScroll: true });
        note?.scrollIntoView?.({ block: 'center' });
      },
      { injector: this.injector },
    );
  }
  /** The refused departure stays refused: only the newest records are read, and staff confirm again. */
  async loadNewest() {
    const was = this.refused,
      epoch = this.epoch;
    if (!was) return;
    this.clearPhysical();
    await this.model.renew();
    if (epoch !== this.epoch) return;
    const c = this.model.current();
    if (!c) return this.changed.set(null);
    if (this.model.conflict())
      return this.say(
        'The departure was not recorded',
        'The newest records could not be loaded. Check your connection, then try again.',
        true,
      );
    this.refused = null;
    if (c.aggregate.version === was.version)
      return this.say('The departure was not recorded', 'The newest records are loaded. ' + this.nextText());
    this.say(
      'Someone else just updated this family',
      ['The departure was not recorded.', this.goneText(was.members), this.nextText()].filter(Boolean).join(' '),
    );
  }
  note(field: 'reported_destination' | 'follow_up_note', status: '' | 'recorded' | 'not_known_or_not_provided', detail = '') {
    this.clearPhysical();
    this.model.setNote(field, status || null, detail);
  }
  /**
   * How they checked. Test matrix D6.5: changing it, or typing under Others, keeps the in-person tick: the tick says
   * they left, not how it was checked. Only a change of who is leaving clears it (chooseMember).
   */
  chooseWay(way: string, on: boolean) {
    this.ways.update((all) => [...all.filter((w) => w !== way), ...(on ? [way] : [])]);
    if (way !== OTHER_WAY) return;
    if (on)
      afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('[name=checked-how-other]')?.focus(), {
        injector: this.injector,
      });
    else this.wayText.set('');
  }
  /** A note box: typing records it, clearing it puts it back to not given. The in-person tick stays (test matrix D6.5). */
  noteText(field: 'reported_destination' | 'follow_up_note', text: string) {
    this.model.setNote(field, text.trim() ? 'recorded' : null, text);
  }
  noteDetail(field: 'reported_destination' | 'follow_up_note', detail: string) {
    this.clearPhysical();
    this.model.setNote(field, 'recorded', detail);
  }
  memberName(id: string) {
    return this.model.current()?.display.members.find((m) => m.member_id === id)?.name ?? 'Someone no longer in this family';
  }
  stay(id: string) {
    return this.model.current()?.aggregate.state.stays.find((s) => s.member_id === id);
  }
  /**
   * L18 (25 Dec 2026): people with a place reserved at another center can't be checked out until that transfer is
   * cancelled or recorded. The row only said "checkout unavailable"; now it says where, and the transfer is one press away.
   */
  readonly reservedElsewhere = computed(() => {
    const c = this.model.current(),
      names = this.placeNames();
    return (c?.aggregate.state.transfers ?? [])
      .filter((t) => t.state === 'reserved')
      .map((t) => ({
        id: t.id,
        people: t.member_ids.map((id) => this.memberName(id)).join(', '),
        to: names[t.destination.centre_id] ?? 'another center',
      }));
  });
  /** What a person's open transfer means here: "place reserved at Sample Center B", or on the way there. */
  heldNote(id: string) {
    const t = this.model
      .current()
      ?.aggregate.state.transfers.find((x) => ['reserved', 'in_transit'].includes(x.state) && x.member_ids.includes(id));
    if (!t) return '';
    const to = this.placeNames()[t.destination?.centre_id] ?? 'another center';
    return t.state === 'reserved' ? 'place reserved at ' + to : 'on the way to ' + to;
  }
  lockedMember(id: string) {
    return (
      this.model
        .current()
        ?.aggregate.state.transfers.some((t) => ['reserved', 'in_transit'].includes(t.state) && t.member_ids.includes(id)) ?? false
    );
  }
  eligible(id: string) {
    const stay = this.stay(id),
      first = this.model
        .selected()
        .map((member) => this.stay(member))
        .find((s) => s?.placement)?.placement;
    return (
      stay?.state === 'present' &&
      !!stay.placement &&
      !this.lockedMember(id) &&
      (!first || (first.centre_id === stay.placement.centre_id && first.room_id === stay.placement.room_id))
    );
  }
  state(id: string) {
    const s = this.stay(id);
    return !s
      ? 'No recorded stay'
      : s.state === 'present'
        ? 'Recorded present'
        : s.state === 'in_transit'
          ? 'Recorded in transit'
          : 'Recorded departed';
  }
  count(n: number | null | undefined) {
    return n === null || n === undefined ? 'Unknown' : String(n);
  }
  /** "1 family", "3 families", "Unknown families" (E2E 10 Dec 2026: "1 families"). */
  counted(n: number | null | undefined, one: string, many: string) {
    return n === null || n === undefined ? 'Unknown ' + many : plural(n, one, many);
  }
  /** Ready for the one button: people chosen and their room read, how it was checked, and the tick. */
  readonly canRecord = computed(
    () =>
      this.canManage() &&
      !this.recording() &&
      !this.model.locked() &&
      !!this.model.selected().length &&
      !!this.model.options()?.source &&
      this.model.options()?.authority.status === 'available' &&
      !this.model.draft()?.consumed_at &&
      this.notesReady() &&
      this.physicalDeparture() &&
      !!this.manualSource().trim() &&
      Array.from(this.manualSource()).length <= 2000,
  );
  /**
   * Test matrix D6.4: the line beside Confirm says what is still missing while it is greyed, in the order of the form,
   * instead of "Only the selected people leave." under a button that can't be pressed.
   */
  readonly confirmWhy = computed(() => {
    if (!this.model.selected().length) return 'Choose who is leaving first.';
    if (this.recording() || this.canRecord()) return 'Only the selected people leave.';
    if (!this.canManage()) return 'Your access doesn’t include recording departures.';
    if (this.model.busy()) return 'Wait a moment: the page is still checking with the server.';
    if (this.model.locked()) return 'See the note above first.';
    const o = this.model.options();
    if (this.reading()) return 'Their room is still being read.';
    if (!o) return 'Their room isn’t read yet: press Check the room again, above.';
    if (!o.source || o.authority.status !== 'available') {
      const why = o.authority.reasons
        .map((r) => r.detail.trim())
        .filter(Boolean)
        .map((d) => (/[.!?]$/.test(d) ? d : d + '.'))
        .join(' ');
      return 'Their departure can’t be recorded from this room now.' + (why ? ' ' + why : '');
    }
    const ways = this.ways(),
      gaps = [
        ...(ways.length ? [] : ['tick how you checked that they left']),
        ...(ways.includes(OTHER_WAY) && !this.wayText().trim() ? ['write how you checked under Others'] : []),
        ...(Array.from(this.manualSource()).length > 2000 ? ['shorten how you checked to 2,000 characters'] : []),
        ...(this.notesReady() ? [] : ['finish the note you started, or clear it']),
        ...(this.physicalDeparture() ? [] : ['tick that you checked in person that they left']),
      ];
    return gaps.length ? 'Before you confirm: ' + gaps.join(', ') + '.' : 'Only the selected people leave.';
  });
  /** A note started must have its text; one left alone is recorded as "Not known or not provided". */
  readonly notesReady = computed(() =>
    Object.values(this.model.departure()).every((n) => n.status !== 'recorded' || !!String(n.detail ?? '').trim()),
  );
  /**
   * "Confirm and record departure" (owner, 16 Dec 2026): one tick and one button in place of Save draft, Confirm in person,
   * a second tick and Record departures. The server still gets its three steps in order (the notes, the in-person check, the
   * departure), each checked before the next; it stops at the first that is refused, and nothing after it is sent.
   */
  async record() {
    if (!this.canRecord()) return;
    const source = this.manualSource().trim(),
      epoch = this.epoch,
      on = () => epoch === this.epoch && this.canManage() && !this.model.error() && !this.model.locked();
    this.refused = { version: this.model.current()!.aggregate.version, members: this.model.selected() };
    this.changed.set(null);
    this.recording.set(true);
    this.model.error.set('');
    try {
      for (const field of ['reported_destination', 'follow_up_note'] as const)
        if (!this.model.departure()[field].status) this.model.setNote(field, 'not_known_or_not_provided');
      if (!this.model.canAttest()) await this.model.save();
      if (!on() || !this.model.canAttest()) return;
      await this.model.attest(source);
      if (!on() || !this.model.canCheckout()) return;
      await this.model.checkout();
    } finally {
      this.recording.set(false);
      if (epoch === this.epoch) {
        this.physicalDeparture.set(false);
        if (this.departed()) this.leave();
        else if (this.model.conflict() && this.model.current()) await this.loadNewest();
      }
    }
  }
  async save() {
    if (this.canManage()) await this.model.save();
  }
  async attest() {
    if (this.canAttest()) await this.model.attest(this.manualSource());
  }
  async checkout() {
    if (this.canCommit()) await this.model.checkout();
  }
  /**
   * An earlier press whose answer never came: asks the server what it saved. Nothing is sent again (C1, 25 Dec 2026). CI-1:
   * one the server never got stopped every other check-out for good; now the page says it was not saved, and goes on.
   */
  async recover() {
    if (this.pendingElsewhere()) return;
    const before = this.model.receipt(),
      chosen = this.model.selected(),
      epoch = this.epoch;
    // A note from before would stand in front of the answer.
    this.changed.set(null);
    this.model.error.set('');
    await this.model.recover();
    if (epoch !== this.epoch || this.model.pending()) return;
    // Taken in every case, so what was chosen never comes back after a departure that was recorded.
    this.typed.bringBack();
    const r = this.model.receipt(),
      saved = !!r && r !== before;
    if (saved && r?.kind === 'checkout') return this.leave();
    // Only the notes or the in-person check were saved, or nothing at all: the departure itself was never recorded.
    const gone = saved ? '' : this.goneText(chosen);
    if (gone || !this.stillHere().length) this.say('Someone else just updated this family', (gone ? gone + ' ' : '') + this.nextText());
    else this.say('They are not checked out yet', (saved ? 'The last step didn’t finish. ' : 'It was not saved. ') + this.nextText());
    this.readRoomSoon();
  }
  /** The departure is recorded (Kim, 17 Dec 2026): back to the center, with a message that says so and who is still here. */
  private leave() {
    const c = this.model.current(),
      r = this.model.receipt();
    if (!c || !r) return;
    this.typed.settled();
    // Test matrix D6.7: back to the center they left, even when someone of the family is at another center, and "still
    // here" names only the people still at that center.
    const from = r.selection.source?.centre_id ?? this.centreId(),
      family = c.display.family_name.replace(/\s+family$/i, '').trim(),
      here = c.display.members
        .filter((m) => {
          const s = this.stay(m.member_id);
          return s?.state === 'present' && (!from || s.placement?.centre_id === from);
        })
        .map((m) => givenName(m.name, family)),
      url = this.exitTo(from).url;
    this.clearPhysical();
    this.toasts.success(
      `${plural(r.selection.member_ids.length, 'person', 'people')} from the ${family} family checked out.` +
        (!here.length
          ? ''
          : here.length > 2
            ? ` ${here.length} people are still here.`
            : ` ${nameList(here)} ${here.length > 1 ? 'are' : 'is'} still here.`),
    );
    if (!this.history.backTo(url)) void this.router.navigateByUrl(url, { replaceUrl: true });
  }
}
