import { plainKey } from '../../core/plain-words';
import { Location, NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, computed, effect, inject, signal, untracked, viewChildren } from '@angular/core';
import { FormsModule, NgModel } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError } from '../../core/api-client';
import {
  DamageAggregate,
  DamageApi,
  DamageAssessment,
  DamageBundle,
  DamageContent,
  DamageContext,
  DamageEvent,
  DamageEvidence,
  DamageFamily,
  DamageFile,
  DamageHistory,
  DamageNeed,
  DamageOwner,
  DAMAGE_LABELS,
  DamageFact,
  damageFacts,
  damageFilled,
  damageError,
  damageMoney,
  emptyDamageContent,
} from '../../core/damage-api';
import { reliefLocalTime, reliefTimeFromPHT } from '../../core/relief-time';
import { DamageOriginal } from './damage-original';
import { OfficeAssignmentHint } from './office-access';
interface UploadJob {
  id: string;
  file: File;
  state: 'pending' | 'uploaded' | 'failed';
  message: string;
  fileId?: string;
}
import { PageParts } from '../page-parts';
import { dateTime, ManilaPipe } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { InfoTip } from '../info-tip';
import { DAMAGE_STATUS } from '../../core/status';
type DamageKind = keyof typeof DAMAGE_LABELS;
/** Suggestions only: anything can be typed. */
const COMMON_NEEDS = [
  'Food packs',
  'Drinking water',
  'Hygiene kits',
  'Sleeping mats',
  'Blankets',
  'Clothing',
  'Medicines',
  'Tarpaulins',
  'House repair materials',
  'Infant supplies',
];
@Component({
  selector: 'app-live-damage',
  imports: [NgTemplateOutlet, ManilaPipe, FormsModule, RouterLink, DamageOriginal, OfficeAssignmentHint, PageParts, InfoTip],
  templateUrl: './damage-live.html',
  styleUrls: ['../vulnerability.css', '../centres.css', './damage-live.css'],
})
export class LiveDamagePage {
  readonly api = inject(DamageApi);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private route = inject(ActivatedRoute);
  private readonly location = inject(Location);
  readonly view = this.route.snapshot.data['view'] as string;
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  /** Opened from the board's Add a disaster event. */
  readonly addFirst = this.route.snapshot.queryParamMap?.get('add') === 'event';
  readonly context = signal<DamageContext | null>(null);
  readonly events = signal<DamageEvent[]>([]);
  readonly eventCursor = signal<string | null>(null);
  readonly eventId = signal('');
  readonly officeId = signal('');
  readonly barangayId = signal('');
  readonly rows = signal<DamageAssessment[]>([]);
  readonly cursor = signal<string | null>(null);
  readonly query = signal('');
  readonly status = signal('All');
  readonly bundle = signal<DamageBundle | null>(null);
  readonly draft = signal<DamageContent | null>(null);
  readonly latest = signal<DamageBundle | null>(null);
  readonly aggregate = signal<DamageAggregate | null>(null);
  readonly history = signal<DamageHistory[]>([]);
  readonly historyCursor = signal<string | null>(null);
  readonly historyError = signal('');
  readonly families = signal<DamageFamily[]>([]);
  readonly familyCursor = signal<string | null>(null);
  readonly referenceError = signal('');
  readonly owners = signal<Record<string, DamageOwner>>({});
  /** Who can follow up a need in this office and barangay, for the picker. */
  readonly ownerChoices = signal<DamageOwner[]>([]);
  /** Categories opened with Add damage and still empty. */
  readonly openKinds = signal<DamageKind[]>([]);
  /** The assessment that stopped a new one: this barangay already has one for the disaster. */
  readonly existing = signal<string | null>(null);
  readonly metadataCache = signal<Record<string, DamageEvidence | DamageFile>>({});
  readonly uploads = signal<UploadJob[]>([]);
  readonly inspected = signal<string[]>([]);
  readonly unavailableFiles = signal<string[]>([]);
  readonly digestRefreshRequired = signal(false);
  readonly busy = signal(true);
  readonly writing = signal(false);
  readonly referenceBusy = signal(false);
  readonly uploading = signal(false);
  readonly conflict = signal(false);
  readonly requiresReload = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly eventDraft = signal({ name: '', started_on: '' });
  private eventKey = crypto.randomUUID();
  readonly commandSource = signal('');
  readonly reason = signal('');
  readonly checks = signal([false, false, false]);
  private readonly models = viewChildren(NgModel);
  private needKeys: string[] = [];
  private epoch = 0;
  private refs = 0;
  private controller: AbortController | null = null;
  private createKey = crypto.randomUUID();
  private saveKey = crypto.randomUUID();
  private submitKey = crypto.randomUUID();
  private validateKey = crypto.randomUUID();
  private correctionKey = crypto.randomUUID();
  readonly actor = computed(() =>
    JSON.stringify([this.access.current().id, this.access.current().scope, this.access.current().superAdmin, this.access.current().tabs]),
  );
  readonly canView = computed(
    () => canOpenSub(this.access.current(), 'sakuna', 'damage-and-needs') && can(this.access.current(), 'sakuna', 'Damage & needs', 'View'),
  );
  readonly municipal = computed(() => this.access.current().superAdmin || this.access.current().scope === 'lgu');
  readonly editable = computed(() => !this.bundle() || ['draft', 'correction'].includes(this.bundle()!.assessment.status));
  readonly shownRows = computed(() =>
    this.rows().filter(
      (r) =>
        (this.status() === 'All' || r.status === this.status()) &&
        `${r.id} ${r.barangay} ${r.data.source}`.toLowerCase().includes(this.query().toLowerCase()),
    ),
  );
  readonly allInspected = computed(() => {
    const b = this.bundle();
    return (
      !!b &&
      b.evidence.length > 0 &&
      !this.digestRefreshRequired() &&
      b.evidence.every((e) => e.available && !this.unavailableFiles().includes(e.id) && this.inspected().includes(e.id))
    );
  });
  readonly money = damageMoney;
  readonly localTime = reliefLocalTime;
  readonly commonNeeds = COMMON_NEEDS;
  readonly facts = (d: DamageContent): DamageFact[] =>
    damageFacts(d, {
      family: (id) => this.families().find((f) => f.id === id)?.name ?? '',
      person: (id) =>
        this.families()
          .flatMap((f) => f.people)
          .find((p) => p.id === id)?.name ?? '',
      owner: (id) => this.knownOwner(id)?.name ?? '',
    });
  readonly shownKinds = computed(() =>
    (this.draft()?.categories ?? [])
      .map((c, index) => ({ c, index }))
      .filter(({ c }) => damageFilled(c) || this.openKinds().includes(c.kind)),
  );
  readonly hiddenKinds = computed(() => {
    const shown = this.shownKinds().map(({ c }) => c.kind);
    return (this.draft()?.categories ?? []).map((c) => c.kind).filter((k) => !shown.includes(k));
  });
  /** What the server asks for before an assessment can be sent, in the form's own words. */
  readonly missing = computed(() => {
    const d = this.draft();
    if (!d) return [];
    return [
      !d.observed_at && 'Date and time',
      !d.method.trim() && 'How it was checked',
      !d.source.trim() && 'Source',
      !d.evidence_ids.length && 'At least one photo or file',
    ].filter((v): v is string => !!v);
  });
  readonly formLocked = computed(
    () =>
      this.busy() ||
      this.writing() ||
      this.uploading() ||
      this.conflict() ||
      this.requiresReload() ||
      !this.editable() ||
      !this.permission('Edit assessment'),
  );
  readonly failedUploads = computed(() => this.uploads().some((u) => u.state === 'failed'));
  readonly statuses: DamageAssessment['status'][] = ['draft', 'submitted', 'correction', 'validated'];
  readonly reviewChecks = ['I opened every file', 'I checked the families and the counts', 'I checked the damage amounts and the needs'];
  isChoice(id: string) {
    return this.ownerChoices().some((o) => o.person_id === id);
  }
  /** A selected person whose family is no longer selected: shown so they are not sent by mistake. */
  personLeft(id: string) {
    const d = this.draft();
    return !!d && !this.families().some((f) => d.family_ids.includes(f.id) && f.people.some((p) => p.id === id));
  }
  /** The municipal figures people ask for, each with how many barangays gave none. */
  totals(s: DamageAggregate) {
    const row = (label: string, t: { known_sum: number | null; unknown_record_count: number }) => ({
      label,
      value: t.known_sum === null ? 'Not recorded' : t.known_sum.toLocaleString('en-PH'),
      note:
        t.known_sum !== null && t.unknown_record_count
          ? t.unknown_record_count + (t.unknown_record_count === 1 ? ' barangay' : ' barangays') + ' gave no figure'
          : '',
    });
    return [
      row('Families affected', s.families),
      row('People affected', s.people),
      row('Houses totally damaged', s.houses_total),
      row('Houses partly damaged', s.houses_partial),
    ];
  }
  readonly savedLine = computed(() => {
    const b = this.bundle();
    if (!b) return 'Not saved yet. Next saves a draft.';
    return this.dirty() ? 'Not saved yet. Next saves it.' : 'Draft saved · ' + dateTime(b.assessment.updated_at);
  });
  readonly categoryLabels = DAMAGE_LABELS;
  readonly titles: Record<string, string> = {
    registry: 'Damage & needs assessments',
    capture: 'Damage & needs assessment',
    review: 'Review an assessment',
    summary: 'Municipal summary',
  };
  readonly statusLabels: Record<DamageAssessment['status'], string> = {
    draft: DAMAGE_STATUS.draft.label,
    submitted: DAMAGE_STATUS.submitted.label,
    correction: DAMAGE_STATUS.correction.label,
    validated: DAMAGE_STATUS.validated.label,
  };
  constructor() {
    effect(() => {
      this.actor();
      this.id();
      untracked(() => {
        this.clear();
        if (this.canView()) void this.load();
        else this.busy.set(false);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
  }
  permission(action: string) {
    return this.canView() && can(this.access.current(), 'sakuna', 'Damage & needs', action);
  }
  link(view: string, id?: string) {
    return ['/sakuna/damage-and-needs', view, ...(id ? [id] : [])];
  }
  readonly w = plainKey;
  readonly when = dateTime;
  reasons(list: string[]) {
    return list.map(plainKey).join(', ');
  }
  assessmentLabel(id: string) {
    return this.rows().find((r) => r.id === id)?.barangay ?? '';
  }
  officeName(id: string) {
    return this.context()?.offices.find((o) => o.id === id)?.name ?? 'Office not in your list';
  }
  eventName(id: string) {
    return this.events().find((e) => e.id === id)?.name ?? 'Event not in the loaded list';
  }
  metadata(id: string) {
    return this.bundle()?.evidence.find((e) => e.id === id) ?? this.metadataCache()[id] ?? null;
  }
  needKey(index: number) {
    return this.needKeys[index] ?? String(index);
  }
  private clear() {
    this.epoch++;
    this.refs++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.context.set(null);
    this.events.set([]);
    this.eventCursor.set(null);
    this.historyError.set('');
    this.referenceError.set('');
    this.needKeys = [];
    this.rows.set([]);
    this.cursor.set(null);
    this.eventId.set('');
    this.officeId.set('');
    this.barangayId.set('');
    this.bundle.set(null);
    this.draft.set(null);
    this.latest.set(null);
    this.aggregate.set(null);
    this.history.set([]);
    this.historyCursor.set(null);
    this.families.set([]);
    this.familyCursor.set(null);
    this.owners.set({});
    this.ownerChoices.set([]);
    this.openKinds.set([]);
    this.existing.set(null);
    this.metadataCache.set({});
    this.uploads.set([]);
    this.inspected.set([]);
    this.unavailableFiles.set([]);
    this.digestRefreshRequired.set(false);
    this.conflict.set(false);
    this.requiresReload.set(false);
    this.error.set('');
    this.notice.set('');
    this.commandSource.set('');
    this.reason.set('');
    this.eventDraft.set({ name: '', started_on: '' });
    this.eventKey = crypto.randomUUID();
    this.clearChecks();
    this.busy.set(true);
    this.writing.set(false);
    this.uploading.set(false);
    this.referenceBusy.set(false);
    this.createKey = crypto.randomUUID();
    this.saveKey = crypto.randomUUID();
    this.rotateCommands();
  }
  private denied(error: unknown) {
    if (error instanceof ApiError && [401, 403].includes(error.status)) {
      this.clear();
      this.busy.set(false);
      this.error.set(damageError(error));
      return true;
    }
    if (error instanceof ApiError && error.status === 404 && this.id()) {
      this.clear();
      this.busy.set(false);
      this.error.set('This assessment is not available. Go back to the assessment list.');
      return true;
    }
    return false;
  }
  private clearChecks() {
    for (const m of this.models()) if (String(m.name).startsWith('review-check-')) m.control.setValue(false);
    this.checks.set([false, false, false]);
  }
  private rotateCommands() {
    this.submitKey = crypto.randomUUID();
    this.validateKey = crypto.randomUUID();
    this.correctionKey = crypto.randomUUID();
  }
  private apply(b: DamageBundle) {
    this.bundle.set(structuredClone(b));
    this.draft.set(structuredClone(b.assessment.data));
    this.eventId.set(b.assessment.event_id);
    this.officeId.set(b.assessment.office_id);
    this.barangayId.set(b.assessment.barangay_id);
    this.metadataCache.update((all) => ({ ...all, ...Object.fromEntries(b.evidence.map((e) => [e.id, e])) }));
    this.needKeys = b.assessment.data.needs.map(() => crypto.randomUUID());
    this.latest.set(null);
    this.conflict.set(false);
    this.inspected.set([]);
    this.unavailableFiles.set([]);
    this.digestRefreshRequired.set(false);
    this.clearChecks();
    this.commandSource.set('');
    this.reason.set('');
    this.createKey = crypto.randomUUID();
    this.saveKey = crypto.randomUUID();
    this.rotateCommands();
  }
  async load() {
    const epoch = this.epoch,
      signal = this.controller?.signal;
    this.busy.set(true);
    this.error.set('');
    try {
      const [context, events] = await Promise.all([this.api.context(signal), this.api.events(undefined, signal)]);
      if (epoch !== this.epoch) return;
      this.context.set(context);
      this.events.set(events.items);
      this.eventCursor.set(events.next_cursor);
      if (this.id()) {
        const b = await this.api.get(this.id()!, signal);
        if (epoch !== this.epoch) return;
        this.apply(b);
        await Promise.all([this.loadReferences(), this.loadHistory()]);
      } else {
        this.eventId.set(this.eventId() || events.items[0]?.id || '');
        // Moving on saves a draft for this barangay, so it is picked by the person unless there is only one.
        const only = (list: { id: string }[]) => (list.length === 1 || this.view !== 'capture' ? (list[0]?.id ?? '') : '');
        this.officeId.set(only(context.offices));
        // The board's "Capture one for <barangay>" names it.
        const asked = context.barangays.find((b) => b.id === this.route.snapshot.queryParamMap?.get('barangay'))?.id;
        this.barangayId.set(asked ?? only(context.barangays));
        if (this.view === 'capture') {
          this.draft.set(emptyDamageContent());
          await this.loadReferences();
        } else if (this.eventId()) {
          if (this.view === 'summary') await this.loadAggregate();
          else await this.loadRows();
        }
      }
    } catch (error) {
      if (epoch === this.epoch && (error as Error)?.name !== 'AbortError' && !this.denied(error)) this.error.set(damageError(error));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  setEventDraft(key: 'name' | 'started_on', value: string) {
    this.eventDraft.update((d) => ({ ...d, [key]: value }));
    this.eventKey = crypto.randomUUID();
  }
  async createEvent() {
    if (!this.canView() || !this.municipal() || !this.permission('Consolidate assessments') || this.busy() || this.writing()) return;
    const epoch = this.epoch;
    this.writing.set(true);
    try {
      const event = await this.api.createEvent({ client_uuid: this.eventKey, ...this.eventDraft() });
      if (epoch !== this.epoch) return;
      this.events.update((rows) => (rows.some((e) => e.id === event.id) ? rows : [...rows, event]));
      this.eventDraft.set({ name: '', started_on: '' });
      this.eventKey = crypto.randomUUID();
      if (!this.eventId()) this.eventId.set(event.id);
      this.toasts.success('Disaster event added: ' + event.name + '.');
      this.error.set('');
    } catch (error) {
      if (epoch === this.epoch && !this.denied(error)) this.error.set(damageError(error));
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  async moreEvents() {
    const cursor = this.eventCursor();
    if (!cursor || this.busy()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const page = await this.api.events(cursor, this.controller?.signal);
      if (epoch === this.epoch) {
        this.events.update((rows) => [...rows, ...page.items]);
        this.eventCursor.set(page.next_cursor);
      }
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) this.error.set(damageError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async selectEvent(id: string) {
    this.eventId.set(id);
    if (this.view === 'capture') {
      this.existing.set(null);
      this.createKey = crypto.randomUUID();
      return;
    }
    this.rows.set([]);
    this.cursor.set(null);
    this.aggregate.set(null);
    if (this.view === 'summary') await this.loadAggregate();
    else await this.loadRows();
  }
  async loadRows(more = false) {
    if (!this.eventId()) return;
    const epoch = this.epoch,
      event = this.eventId(),
      cursor = more ? (this.cursor() ?? undefined) : undefined;
    this.busy.set(true);
    try {
      const page = await this.api.list(event, cursor, this.controller?.signal);
      if (epoch === this.epoch && event === this.eventId()) {
        this.rows.set(more ? [...this.rows(), ...page.items] : page.items);
        this.cursor.set(page.next_cursor);
      }
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) this.error.set(damageError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async loadAggregate() {
    if (!this.municipal() || !this.permission('Consolidate assessments') || !this.eventId()) return;
    const epoch = this.epoch,
      event = this.eventId();
    this.aggregate.set(null);
    this.busy.set(true);
    this.error.set('');
    try {
      const summary = await this.api.aggregate(event, this.controller?.signal);
      if (epoch === this.epoch && event === this.eventId()) {
        this.aggregate.set(summary);
        this.error.set('');
        await this.nameSources(summary, epoch, event);
      }
    } catch (e) {
      if (epoch === this.epoch && event === this.eventId() && !this.denied(e)) this.error.set(damageError(e));
    } finally {
      if (epoch === this.epoch && event === this.eventId()) this.busy.set(false);
    }
  }
  /** The barangay of each counted assessment and the name of each person following up, for the summary. Names only: a
   *  failed lookup leaves the totals as they are. */
  private async nameSources(summary: DamageAggregate, epoch: number, event: string) {
    try {
      const page = await this.api.list(event, undefined, this.controller?.signal);
      if (epoch !== this.epoch || event !== this.eventId()) return;
      this.rows.set(page.items);
      for (const n of summary.needs) {
        const row = page.items.find((r) => r.id === n.assessment_id);
        if (!row || this.knownOwner(n.owner_person_id)) continue;
        const owner = await this.api.owner(n.owner_person_id, row.office_id, row.barangay_id, this.controller?.signal);
        if (epoch !== this.epoch || event !== this.eventId()) return;
        this.owners.update((all) => ({ ...all, [row.office_id + '|' + row.barangay_id + '|' + owner.person_id]: owner }));
      }
    } catch {
      /* the totals stand without the names */
    }
  }
  async changeIdentityContext(kind: 'office' | 'barangay', id: string) {
    if (this.bundle()) return;
    if (kind === 'office') this.officeId.set(id);
    else this.barangayId.set(id);
    const cleared = !!this.draft()?.family_ids.length;
    this.set('family_ids', []);
    this.set('person_ids', []);
    this.owners.set({});
    this.ownerChoices.set([]);
    this.existing.set(null);
    this.families.set([]);
    this.familyCursor.set(null);
    this.createKey = crypto.randomUUID();
    // Said once, only when something was cleared; moving to another step clears it.
    this.notice.set(cleared ? 'The selected families were cleared because the ' + kind + ' changed.' : '');
    await this.loadReferences();
  }
  async loadReferences(more = false) {
    if (!this.officeId() || !this.barangayId()) return;
    const sequence = ++this.refs,
      epoch = this.epoch,
      office = this.officeId(),
      barangay = this.barangayId();
    this.referenceBusy.set(true);
    this.referenceError.set('');
    try {
      const page = await this.api.families(
        barangay,
        office,
        more ? (this.familyCursor() ?? undefined) : undefined,
        this.controller?.signal,
      );
      if (epoch !== this.epoch || sequence !== this.refs) return;
      this.families.set(more ? [...this.families(), ...page.items] : page.items);
      this.familyCursor.set(page.next_cursor);
      if (!more) await this.loadOwners(epoch, sequence, office, barangay);
    } catch (e) {
      if (epoch === this.epoch && sequence === this.refs && !this.denied(e)) this.referenceError.set(damageError(e));
    } finally {
      if (epoch === this.epoch && sequence === this.refs) this.referenceBusy.set(false);
    }
  }
  /** The people to pick from. Without the list (an older server) the signed-in person and the saved names still work. */
  private async loadOwners(epoch: number, sequence: number, office: string, barangay: string) {
    const current = () => epoch === this.epoch && sequence === this.refs;
    const key = (id: string) => office + '|' + barangay + '|' + id;
    const put = (list: DamageOwner[]) => {
      this.owners.update((all) => ({ ...all, ...Object.fromEntries(list.map((o) => [key(o.person_id), o])) }));
      this.ownerChoices.update((old) =>
        [...old.filter((o) => !list.some((n) => n.person_id === o.person_id)), ...list].sort((a, b) => a.name.localeCompare(b.name)),
      );
    };
    this.ownerChoices.set([]);
    try {
      const { items } = await this.api.ownerList(office, barangay, this.controller?.signal);
      if (current()) put(items);
    } catch {
      /* looked up one by one below */
    }
    const needed = new Set([this.context()?.person_id ?? '', ...(this.draft()?.needs.map((n) => n.owner_person_id) ?? [])]);
    for (const id of needed) {
      if (!id || !current() || this.owners()[key(id)]) continue;
      try {
        const owner = await this.api.owner(id, office, barangay, this.controller?.signal);
        if (current()) put([owner]);
      } catch {
        /* not someone who can follow up here: left out of the list */
      }
    }
  }
  private knownOwner(id: string): DamageOwner | undefined {
    return this.owners()[this.ownerKey(id)] ?? Object.values(this.owners()).find((o) => o.person_id === id);
  }
  ownerKey(id: string) {
    return this.officeId() + '|' + this.barangayId() + '|' + id;
  }
  ownerName(id: string) {
    return this.knownOwner(id)?.name ?? 'Name not available';
  }
  personName(id: string) {
    return (
      this.families()
        .flatMap((f) => f.people)
        .find((p) => p.id === id)?.name ?? 'Not in the loaded list'
    );
  }
  set<K extends keyof DamageContent>(key: K, value: DamageContent[K]) {
    this.draft.update((d) => (d ? { ...d, [key]: value } : d));
    // What was wrong is being changed: the old message goes.
    if (!this.conflict()) this.error.set('');
    if (['family_ids', 'person_ids', 'families', 'people'].includes(key)) {
      for (const m of this.models()) if (String(m.name) === 'coverage') m.control.setValue(false);
      this.draft.update((d) => (d ? { ...d, complete_coverage: false } : d));
    }
    this.clearChecks();
    this.saveKey = crypto.randomUUID();
    this.createKey = crypto.randomUUID();
    this.rotateCommands();
  }
  setTime(value: string) {
    this.set('observed_at', reliefTimeFromPHT(value) || null);
  }
  selectFamily(id: string, selected: boolean) {
    const d = this.draft();
    if (d) this.set('family_ids', selected ? [...new Set([...d.family_ids, id])] : d.family_ids.filter((old) => old !== id));
  }
  selectPerson(id: string, selected: boolean) {
    const d = this.draft();
    if (d) this.set('person_ids', selected ? [...new Set([...d.person_ids, id])] : d.person_ids.filter((old) => old !== id));
  }
  category(index: number, key: 'estimate_php' | 'description' | 'source', value: string) {
    const d = this.draft();
    if (d)
      this.set(
        'categories',
        d.categories.map((c, i) => (i === index ? { ...c, [key]: key === 'estimate_php' ? (value === '' ? null : value) : value } : c)),
      );
  }
  addDamage(kind: DamageKind) {
    this.openKinds.update((all) => [...all, kind]);
  }
  removeDamage(index: number) {
    const d = this.draft(),
      kind = d?.categories[index]?.kind;
    if (!d || !kind) return;
    this.openKinds.update((all) => all.filter((k) => k !== kind));
    if (damageFilled(d.categories[index]))
      this.set(
        'categories',
        d.categories.map((c, i) => (i === index ? { kind, estimate_php: null, description: '', source: '' } : c)),
      );
  }
  addNeed() {
    const d = this.draft();
    if (!d) return;
    // The person filling in the form follows up, until they choose someone else.
    const me = this.context()?.person_id ?? '',
      owner = this.owners()[this.ownerKey(me)] ? me : '';
    this.needKeys.push(crypto.randomUUID());
    this.set('needs', [
      ...d.needs,
      { description: '', quantity: null, unit: 'units', owner_person_id: owner, proposed_resource_ref: null },
    ]);
  }
  need<K extends keyof DamageNeed>(index: number, key: K, value: DamageNeed[K]) {
    const d = this.draft();
    if (d)
      this.set(
        'needs',
        d.needs.map((n, i) => (i === index ? { ...n, [key]: value } : n)),
      );
  }
  removeNeed(index: number) {
    this.needKeys.splice(index, 1);
    const d = this.draft();
    if (d)
      this.set(
        'needs',
        d.needs.filter((_, i) => i !== index),
      );
  }
  dirty() {
    return !!this.bundle() && JSON.stringify(this.bundle()!.assessment.data) !== JSON.stringify(this.draft());
  }
  private actualWriter() {
    return !!this.access.signedIn() && this.access.signedIn()?.id === this.access.current().id && !this.access.viewingAs();
  }
  private canWrite(action: string) {
    if (!this.permission(action) || this.busy() || this.writing() || this.uploading() || this.conflict() || this.requiresReload()) {
      this.error.set(
        'This cannot be saved right now. Someone may have saved a newer version, or your access changed. Your changes are still here.',
      );
      return false;
    }
    return true;
  }
  /** What stops a save, in the form's own words, before the server is asked. */
  private problem(d: DamageContent): string {
    if (!this.bundle() && (!this.eventId() || !this.officeId() || !this.barangayId()))
      return 'Choose the disaster event, office and barangay first.';
    const c = d.categories.find((row) => row.estimate_php !== null && (!row.description.trim() || !row.source.trim()));
    if (c) return DAMAGE_LABELS[c.kind] + ' damage: say how the amount was estimated and where it came from, or clear the amount.';
    const blank = d.needs.findIndex((n) => !n.description.trim());
    if (blank >= 0) return 'Say what need ' + (blank + 1) + ' is, or remove it.';
    const owner = d.needs.findIndex((n) => !this.owners()[this.ownerKey(n.owner_person_id)]);
    if (owner >= 0) return 'Choose who follows up need ' + (owner + 1) + '.';
    return '';
  }
  /** Moving to another step saves the draft. Going forward waits for it; going back never does. */
  readonly leaveStep = async (forward: boolean): Promise<boolean> => {
    this.notice.set('');
    if (!this.conflict()) this.error.set('');
    if (this.uploading()) {
      if (forward) this.error.set('Wait until the files are uploaded.');
      return false;
    }
    if (this.formLocked() || !this.actualWriter() || (this.bundle() && !this.dirty())) return true;
    if (!this.bundle() && !forward) return true;
    const saved = await this.save(true);
    if (!saved && !forward && !this.conflict()) this.error.set('');
    return saved;
  };
  /** Starts another assessment while one made on this page is still open (the address already says "capture"). */
  startNew() {
    if (this.view !== 'capture' || this.id() || !this.bundle()) return;
    this.location.replaceState(this.link('capture').join('/'));
    this.clear();
    void this.load();
  }
  /** Reads the saved record again, so the next action works on what the server has now. False keeps the Reload button. */
  private async refresh(id: string, epoch: number): Promise<boolean> {
    try {
      const b = await this.api.get(id, this.controller?.signal);
      if (epoch !== this.epoch) return false;
      this.apply(b);
      this.requiresReload.set(false);
      return true;
    } catch (e) {
      if (epoch === this.epoch) this.denied(e);
      return false;
    }
  }
  /** `quiet`: saved by moving to another step, so there is no pop-up; the line under the form says it. */
  async save(quiet = false): Promise<boolean> {
    if (!this.actualWriter() || !this.canWrite('Edit assessment') || !this.draft()) return false;
    if (!this.editable()) {
      this.error.set('This assessment was already sent, so it is locked. A municipal reviewer can return it for correction.');
      return false;
    }
    if (this.id() && !this.bundle()) {
      this.error.set('This assessment is not available. Go back to the assessment list.');
      return false;
    }
    const data = structuredClone(this.draft()!);
    const problem = this.problem(data);
    if (problem) {
      this.error.set(problem);
      return false;
    }
    const epoch = this.epoch,
      b = this.bundle(),
      actor = this.actor(),
      event = this.eventId(),
      office = this.officeId(),
      barangay = this.barangayId();
    const dispatchGuard = () =>
      epoch === this.epoch &&
      actor === this.actor() &&
      event === this.eventId() &&
      office === this.officeId() &&
      barangay === this.barangayId() &&
      this.actualWriter() &&
      this.permission('Edit assessment') &&
      this.bundle() === b;
    this.writing.set(true);
    this.error.set('');
    try {
      const result = b
        ? await this.api.save(b.assessment.id, { client_uuid: this.saveKey, expected_version: b.assessment.version, data }, dispatchGuard)
        : await this.api.create(
            { client_uuid: this.createKey, event_id: event, barangay_id: barangay, office_id: office, data },
            dispatchGuard,
          );
      if (epoch !== this.epoch) return false;
      this.apply(result);
      this.requiresReload.set(true);
      // The address names the new draft, so reloading the page opens it again instead of an empty form.
      if (!b && !this.id()) this.location.replaceState(this.link('capture', result.assessment.id).join('/'));
      if (!quiet) this.toasts.success('Damage assessment saved.');
      const fresh = await this.refresh(result.assessment.id, epoch);
      if (epoch !== this.epoch) return false;
      await this.loadHistory();
      return fresh;
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) {
        this.error.set(damageError(e));
        if (e instanceof ApiError && e.code === 'ASSESSMENT_ALREADY_EXISTS') await this.findExisting(epoch, event, barangay);
        else if (e instanceof ApiError && e.status === 409) this.conflict.set(true);
      }
      return false;
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  private async findExisting(epoch: number, event: string, barangay: string) {
    try {
      const page = await this.api.list(event, undefined, this.controller?.signal);
      if (epoch === this.epoch) this.existing.set(page.items.find((r) => r.barangay_id === barangay)?.id ?? null);
    } catch {
      /* the message already says what to do */
    }
  }
  async command(kind: 'submit' | 'validate' | 'correction') {
    if (kind === 'submit' && this.bundle() && this.dirty() && !(await this.save(true))) return;
    const b = this.bundle();
    if (
      !b ||
      (kind !== 'correction' && !this.actualWriter()) ||
      !this.canWrite(kind === 'submit' ? 'Submit assessment' : 'Validate assessment')
    )
      return;
    if (kind !== 'submit' && !this.municipal()) {
      this.error.set('Only municipal reviewers can do this.');
      return;
    }
    if (this.dirty()) {
      this.error.set('Save your changes first.');
      return;
    }
    // Sending carries the assessment's own source; a decision needs the reviewer's note.
    const source = this.commandSource().trim() || (kind === 'submit' ? b.assessment.data.source.trim() : '');
    if (!source) {
      this.error.set(kind === 'submit' ? 'Fill in the source before you send it.' : 'Write a review note first.');
      return;
    }
    if (
      kind === 'validate' &&
      (!this.allInspected() || this.checks().some((c) => !c) || b.currentness_reasons.includes('identity_source_changed'))
    ) {
      this.error.set(
        'Open every attached file and tick the three boxes first. If a selected family changed, return the assessment for correction.',
      );
      return;
    }
    if (kind === 'correction' && !this.reason().trim()) {
      this.error.set('Say what needs to be corrected.');
      return;
    }
    const epoch = this.epoch,
      actor = this.actor(),
      event = this.eventId(),
      office = this.officeId(),
      barangay = this.barangayId();
    const dispatchGuard = () =>
      epoch === this.epoch &&
      actor === this.actor() &&
      event === this.eventId() &&
      office === this.officeId() &&
      barangay === this.barangayId() &&
      this.actualWriter() &&
      this.permission(kind === 'submit' ? 'Submit assessment' : 'Validate assessment') &&
      this.bundle() === b &&
      (kind !== 'validate' || (this.municipal() && this.allInspected() && !this.checks().some((c) => !c)));
    this.writing.set(true);
    this.error.set('');
    try {
      const result = await this.api.command(
        b.assessment.id,
        kind,
        {
          client_uuid: kind === 'submit' ? this.submitKey : kind === 'validate' ? this.validateKey : this.correctionKey,
          expected_version: b.assessment.version,
          source,
          ...(kind === 'correction' ? { reason: this.reason() } : {}),
          ...(kind === 'validate' ? { evidence_attested: true, evidence_digest: b.evidence_digest } : {}),
        },
        kind !== 'correction' ? dispatchGuard : undefined,
      );
      if (epoch !== this.epoch) return;
      this.apply(result);
      this.requiresReload.set(true);
      this.toasts.success(
        kind === 'submit' ? 'Damage assessment submitted.' : kind === 'validate' ? 'Damage assessment validated.' : 'Correction requested.',
      );
      await this.refresh(result.assessment.id, epoch);
      if (epoch !== this.epoch) return;
      this.notice.set(
        kind === 'submit'
          ? 'Sent for municipal review. It is locked until the reviewer decides.'
          : kind === 'validate'
            ? 'Validated. It now counts in the municipal summary.'
            : 'Returned for correction. The barangay can edit it again.',
      );
      await this.loadHistory();
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) {
        this.error.set(damageError(e));
        if (e instanceof ApiError && e.status === 409) this.conflict.set(true);
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  async reload() {
    if (this.busy() || this.writing() || this.uploading()) return;
    const id = this.bundle()?.assessment.id ?? this.id();
    if (!id) {
      await this.load();
      return;
    }
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const b = await this.api.get(id, this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.apply(b);
      this.requiresReload.set(false);
      this.error.set('');
      this.notice.set('The saved assessment is loaded.');
      await Promise.all([this.loadReferences(), this.loadHistory()]);
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) this.error.set(damageError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async compare() {
    const id = this.bundle()?.assessment.id ?? this.id();
    if (!id || this.busy() || this.writing() || this.uploading()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const b = await this.api.get(id, this.controller?.signal);
      if (epoch === this.epoch) this.latest.set(b);
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) this.error.set(damageError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async discard() {
    const b = this.latest();
    if (!b) return;
    this.apply(b);
    this.requiresReload.set(false);
    this.error.set('');
    this.notice.set('The latest saved version is loaded. Your changes were removed.');
    await Promise.all([this.loadReferences(), this.loadHistory()]);
  }
  async loadHistory(more = false) {
    const id = this.bundle()?.assessment.id ?? this.id();
    if (!id) return;
    const epoch = this.epoch;
    try {
      const page = await this.api.history(id, more ? (this.historyCursor() ?? undefined) : undefined, this.controller?.signal);
      if (epoch === this.epoch) {
        this.history.set(more ? [...this.history(), ...page.items] : page.items);
        this.historyCursor.set(page.next_cursor);
        this.historyError.set('');
      }
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) this.historyError.set(damageError(e));
    }
  }
  check(index: number, value: boolean) {
    this.checks.update((rows) => rows.map((old, i) => (i === index ? value : old)));
    this.validateKey = crypto.randomUUID();
  }
  setCommandSource(value: string) {
    this.commandSource.set(value);
    this.rotateCommands();
  }
  setReason(value: string) {
    this.reason.set(value);
    this.correctionKey = crypto.randomUUID();
  }
  originalInspected(e: { id: string; sha256: string }) {
    this.error.set('');
    const current = this.bundle()?.evidence.find((file) => file.id === e.id);
    if (!current || current.sha256 !== e.sha256) return;
    this.unavailableFiles.update((ids) => ids.filter((id) => id !== e.id));
    this.inspected.update((ids) => [...new Set([...ids, e.id])]);
    if (!current.available) {
      this.digestRefreshRequired.set(true);
      this.notice.set('The file is back. Reload the assessment before you validate it.');
    }
  }
  originalFailed(error: unknown, id: string) {
    if (error instanceof ApiError && [401, 403].includes(error.status)) {
      this.denied(error);
      return;
    }
    if (error instanceof ApiError && [404, 409].includes(error.status)) {
      this.unavailableFiles.update((ids) => [...new Set([...ids, id])]);
      this.inspected.update((ids) => ids.filter((old) => old !== id));
      this.clearChecks();
    }
    this.error.set(damageError(error));
  }
  async chooseFiles(event: Event) {
    const files = Array.from((event.target as HTMLInputElement).files ?? []);
    if (!files.length) return;
    this.uploads.update((rows) => [
      ...rows,
      ...files.map((file) => ({ id: crypto.randomUUID(), file, state: 'pending' as const, message: '' })),
    ]);
    const epoch = this.epoch;
    (event.target as HTMLInputElement).value = '';
    await this.uploadPending();
    // A file belongs to the assessment once the draft is saved, so it is saved right away.
    if (epoch === this.epoch && this.dirty() && !this.formLocked()) await this.save(true);
  }
  async uploadPending() {
    if (!this.actualWriter() || !this.canWrite('Edit assessment') || !this.editable() || !this.draft()) return;
    const epoch = this.epoch,
      actor = this.actor(),
      event = this.eventId(),
      office = this.officeId(),
      barangay = this.barangayId(),
      b = this.bundle();
    const dispatchGuard = () =>
      epoch === this.epoch &&
      actor === this.actor() &&
      event === this.eventId() &&
      office === this.officeId() &&
      barangay === this.barangayId() &&
      this.actualWriter() &&
      this.permission('Edit assessment') &&
      this.bundle() === b;
    this.uploading.set(true);
    try {
      for (const job of this.uploads().filter((row) => row.state !== 'uploaded')) {
        try {
          if (job.file.size > 10 * 1024 * 1024) throw new Error('This file is over 10 MB.');
          if (this.draft()!.evidence_ids.length >= 10) throw new Error('An assessment can have 10 files at most.');
          const localHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await job.file.arrayBuffer())))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
          if (!dispatchGuard()) return;
          const duplicate = this.draft()!.evidence_ids.find((id) => this.metadataCache()[id]?.sha256 === localHash);
          if (duplicate) {
            this.uploads.update((rows) =>
              rows.map((row) =>
                row.id === job.id
                  ? {
                      ...row,
                      state: 'uploaded',
                      fileId: duplicate,
                      message: 'This file is already attached.',
                    }
                  : row,
              ),
            );
            continue;
          }
          const uploaded = await this.api.upload(job.file, dispatchGuard);
          if (uploaded.sha256 !== localHash) throw new Error('The file did not arrive complete, so it was not attached. Try again.');
          if (epoch !== this.epoch) return;
          this.metadataCache.update((all) => ({ ...all, [uploaded.id]: uploaded }));
          this.set('evidence_ids', [...this.draft()!.evidence_ids, uploaded.id]);
          this.uploads.update((rows) =>
            rows.map((row) =>
              row.id === job.id
                ? {
                    ...row,
                    state: 'uploaded',
                    fileId: uploaded.id,
                    message: '',
                  }
                : row,
            ),
          );
        } catch (e) {
          if (epoch !== this.epoch) return;
          if (e instanceof ApiError && [401, 403].includes(e.status)) {
            this.denied(e);
            return;
          }
          this.uploads.update((rows) =>
            rows.map((row) =>
              row.id === job.id ? { ...row, state: 'failed', message: e instanceof Error ? e.message : damageError(e) } : row,
            ),
          );
        }
      }
    } finally {
      if (epoch === this.epoch) this.uploading.set(false);
    }
  }
  removeEvidence(id: string) {
    const d = this.draft();
    if (d)
      this.set(
        'evidence_ids',
        d.evidence_ids.filter((old) => old !== id),
      );
  }
}
