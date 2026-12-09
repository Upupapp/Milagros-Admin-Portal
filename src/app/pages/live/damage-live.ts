import { plainKey } from '../../core/plain-words';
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
  damageContentEntries,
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
import { dateTime, exactDateTime, ManilaPipe } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { InfoTip } from '../info-tip';
/** QA-04 M8: the step each view opens on (its main task). */
const OPEN_PART: Record<string, string> = {
  capture: 'Assessment details',
  review: 'Submitted and current evidence',
  summary: 'Current validated summary',
  registry: 'Assessment list',
};
@Component({
  selector: 'app-live-damage',
  imports: [ManilaPipe, FormsModule, RouterLink, DamageOriginal, OfficeAssignmentHint, PageParts, InfoTip],
  templateUrl: './damage-live.html',
  styleUrls: ['../vulnerability.css', '../centres.css', './damage-live.css'],
})
export class LiveDamagePage {
  openPart() {
    return OPEN_PART[this.view] ?? '';
  }
  readonly api = inject(DamageApi);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private route = inject(ActivatedRoute);
  readonly view = this.route.snapshot.data['view'] as string;
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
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
  readonly time = exactDateTime;
  readonly localTime = reliefLocalTime;
  readonly entries = damageContentEntries;
  readonly categoryLabels = DAMAGE_LABELS;
  readonly titles: Record<string, string> = {
    registry: 'Damage & needs assessments',
    capture: 'Capture barangay damage & needs',
    review: 'Validate barangay assessment',
    summary: 'Municipal damage consolidation',
  };
  readonly statusLabels: Record<DamageAssessment['status'], string> = {
    draft: 'Draft',
    submitted: 'Submitted',
    correction: 'Needs correction',
    validated: 'Historically validated',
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
  familyNames(ids: string[]) {
    return ids.map((id) => this.families().find((f) => f.id === id)?.name ?? 'Family not in the loaded list').join(', ');
  }
  assessmentLabel(id: string) {
    return this.rows().find((r) => r.id === id)?.barangay ?? '';
  }
  officeName(id: string) {
    return this.context()?.offices.find((o) => o.id === id)?.name ?? 'Office not in your list';
  }
  barangayName(id: string) {
    return this.context()?.barangays.find((b) => b.id === id)?.name ?? 'Barangay not in your list';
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
      this.error.set('Assessment unavailable. Protected data cleared; return to the scoped list.');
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
        this.officeId.set(context.offices[0]?.id || '');
        this.barangayId.set(context.barangays[0]?.id || '');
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
      this.notice.set('Disaster event added. Select it from the list; the current assessment is unchanged.');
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
      }
    } catch (e) {
      if (epoch === this.epoch && event === this.eventId() && !this.denied(e)) this.error.set(damageError(e));
    } finally {
      if (epoch === this.epoch && event === this.eventId()) this.busy.set(false);
    }
  }
  async changeIdentityContext(kind: 'office' | 'barangay', id: string) {
    if (this.bundle()) return;
    if (kind === 'office') this.officeId.set(id);
    else this.barangayId.set(id);
    this.set('family_ids', []);
    this.set('person_ids', []);
    this.owners.set({});
    this.families.set([]);
    this.familyCursor.set(null);
    this.createKey = crypto.randomUUID();
    this.notice.set(
      'Office or barangay changed. Selected families and people were cleared; counts, needs and other input were kept. Choose need owners for the new office or barangay.',
    );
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
      for (const id of new Set(
        this.draft()
          ?.needs.map((n) => n.owner_person_id)
          .filter(Boolean) ?? [],
      ))
        await this.resolveOwner(id);
    } catch (e) {
      if (epoch === this.epoch && sequence === this.refs && !this.denied(e)) this.referenceError.set(damageError(e));
    } finally {
      if (epoch === this.epoch && sequence === this.refs) this.referenceBusy.set(false);
    }
  }
  ownerKey(id: string) {
    return this.officeId() + '|' + this.barangayId() + '|' + id;
  }
  async resolveOwner(id: string) {
    const key = this.ownerKey(id),
      epoch = this.epoch;
    if (!id || !this.officeId() || !this.barangayId()) return;
    try {
      const owner = await this.api.owner(id, this.officeId(), this.barangayId(), this.controller?.signal);
      if (epoch === this.epoch && key === this.ownerKey(id)) {
        this.owners.update((all) => ({ ...all, [key]: owner }));
        this.referenceError.set('');
      }
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && [401, 403].includes(e.status)) this.denied(e);
        else this.referenceError.set('Owner reference unavailable or ineligible: ' + damageError(e));
      }
    }
  }
  ownerName(id: string) {
    return this.owners()[this.ownerKey(id)]?.name ?? 'Not resolved in this office/barangay';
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
  addNeed() {
    const d = this.draft();
    if (!d) return;
    this.needKeys.push(crypto.randomUUID());
    this.set('needs', [...d.needs, { description: '', quantity: null, unit: 'units', owner_person_id: '', proposed_resource_ref: null }]);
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
  async useActingOwner(index: number) {
    const id = this.context()?.person_id;
    if (id) {
      this.need(index, 'owner_person_id', id);
      await this.resolveOwner(id);
    }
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
        'Required action is unavailable, a request is pending, or the returned/conflicting version needs explicit reload. Input retained.',
      );
      return false;
    }
    return true;
  }
  async save() {
    if (!this.actualWriter() || !this.canWrite('Edit assessment') || !this.draft()) return;
    if (!this.editable()) {
      this.error.set('Submitted/validated content is locked. Municipal correction must precede edits.');
      return;
    }
    if (this.id() && !this.bundle()) {
      this.error.set('Assessment unavailable; return to the scoped list.');
      return;
    }
    const data = structuredClone(this.draft()!);
    if (data.needs.some((n) => !this.owners()[this.ownerKey(n.owner_person_id)])) {
      this.error.set('Resolve every accountable owner in this office/barangay before saving.');
      return;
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
      if (epoch !== this.epoch) return;
      this.apply(result);
      this.requiresReload.set(true);
      this.toasts.success('Damage assessment saved (version ' + result.assessment.version + ').');
      this.notice.set(
        'Saved. Version ' +
          result.assessment.version +
          ' shown. Reload before the next action; repeating the same action can show the earlier result.',
      );
      await this.loadHistory();
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) {
        this.error.set(damageError(e));
        if (e instanceof ApiError && [409].includes(e.status)) this.conflict.set(true);
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  async command(kind: 'submit' | 'validate' | 'correction') {
    const b = this.bundle();
    if (
      !b ||
      (kind !== 'correction' && !this.actualWriter()) ||
      !this.canWrite(kind === 'submit' ? 'Submit assessment' : 'Validate assessment')
    )
      return;
    if (kind !== 'submit' && !this.municipal()) {
      this.error.set('Municipal review scope is required.');
      return;
    }
    if (this.dirty()) {
      this.error.set('Save changed content first, then reload and review the exact saved revision separately.');
      return;
    }
    if (!this.commandSource().trim()) {
      this.error.set('Record the command evidence/source.');
      return;
    }
    if (
      kind === 'validate' &&
      (!this.allInspected() || this.checks().some((c) => !c) || b.currentness_reasons.includes('identity_source_changed'))
    ) {
      this.error.set(
        'Open every current original file, review the family and category limits, and confirm you checked them. Changed family records need a correction.',
      );
      return;
    }
    if (kind === 'correction' && !this.reason().trim()) {
      this.error.set('Record an actionable correction reason.');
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
          source: this.commandSource(),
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
      this.notice.set(
        'Action saved: ' +
          kind +
          ' · returned v' +
          result.assessment.version +
          '. Reload current state before another action. Resource references remain unverified/pending.',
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
      this.notice.set('Current saved record loaded. Your earlier draft was replaced.');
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
    this.notice.set('Latest saved version loaded. Your earlier input was replaced.');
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
      this.notice.set('Original file is back. Reload the assessment before you confirm validation; your draft stays until you reload.');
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
    await this.uploadPending();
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
          if (job.file.size > 10 * 1024 * 1024) throw new Error('Original exceeds10MB.');
          if (this.draft()!.evidence_ids.length >= 10) throw new Error('At most ten originals per assessment.');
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
                      message: 'These exact original bytes are already selected; no duplicate upload.',
                    }
                  : row,
              ),
            );
            continue;
          }
          const uploaded = await this.api.upload(job.file, dispatchGuard);
          if (uploaded.sha256 !== localHash)
            throw new Error('Uploaded original SHA does not match the selected bytes; it was not attached.');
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
                    message: 'Uploaded original; save draft to attach it to this assessment. Scan status: ' + uploaded.scan_status,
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
