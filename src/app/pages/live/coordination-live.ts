import { PlainRecord } from '../plain-record';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { plainKey } from '../../core/plain-words';
import {
  CoordinationApi,
  CoordinationContact,
  CoordinationContext,
  CoordinationCatalogue,
  CoordinationAssignment,
  CoordinationScope,
  CoordinationData,
  CoordinationReceipt,
  CoordinationAudit,
  CoordinationHistory,
  CoordinationAvailability,
  PublicCoordinationContact,
  coordinationLeaseRemaining,
  emptyCoordinationScope,
  emptyCoordinationData,
  noDirectoryScope,
  directoryScopeLine,
  NO_DIRECTORY_SCOPE,
} from '../../core/coordination-api';

import { PageParts } from '../page-parts';
import { NotHere } from '../not-here';
import { ContactTimeline } from './contact-timeline';
import { printSheet } from '../../core/print';
import { localPhone } from '../../core/phone';
import { dateTime, fromManilaInput, manilaInput } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { Icon, ROW_FILTER_CSS } from '../../core/ui';
import {
  AVAILABILITY_LABELS,
  CONTACT_FIELD_LABELS,
  CONTACT_KIND,
  CONTACT_LABELS,
  CONTACT_SECTIONS,
  ContactKey,
  VISIBILITY_LABELS,
  auditActor,
  auditVerb,
  contactValue,
} from '../../core/coordination-words';
import { BackLink } from '../back-link';
type TextKey =
  | 'name'
  | 'organization'
  | 'office_id'
  | 'private_location'
  | 'public_location'
  | 'phone'
  | 'website'
  | 'public_source_label'
  | 'source_evidence'
  | 'source_checked_at'
  | 'source_expires_at'
  | 'fallback'
  | 'private_note';
type IdsKey = 'barangay_ids' | 'event_ids' | 'centre_ids';
type DateKey = 'source_checked_at' | 'source_expires_at';
/** Codes that mean the contact is outside what this person may open (403s from the directory's scope checks). */
const OUTSIDE = ['DIRECTORY_OBJECT_SCOPE', 'DIRECTORY_OFFICE_SCOPE'];
@Component({
  selector: 'app-coordination-live',
  imports: [BackLink, PlainRecord, PageParts, FormsModule, RouterLink, NotHere, ContactTimeline, Icon],
  templateUrl: './coordination-live.html',
  styleUrls: ['../vulnerability.css', '../centres.css', './coordination-live.css'],
  styles: [ROW_FILTER_CSS, 'pre{white-space:pre-wrap;overflow-wrap:anywhere} input,textarea,select{max-width:100%} .stack{min-width:0}'],
})
export class LiveCoordinationPage {
  /** QA9-02: tab names, sub-function names and keys in plain words. */
  readonly w = plainKey;
  readonly when = dateTime;
  /** Owner's redesign (8 Dec 2026): the contact's fields in three groups with plain labels. */
  readonly sections = CONTACT_SECTIONS;
  readonly labels = CONTACT_LABELS;
  readonly kinds = CONTACT_KIND;
  readonly visibilityLabels = VISIBILITY_LABELS;
  visibility(v: string) {
    return VISIBILITY_LABELS[v as keyof typeof VISIBILITY_LABELS] ?? v;
  }
  availability(v: string) {
    return AVAILABILITY_LABELS[v] ?? plainKey(v);
  }
  verbOf(action: string) {
    return auditVerb(action).verb;
  }
  /** "MDRRMO Staff 1 · MDRRMO staff", "Unknown staff" without a name. */
  actorOf(a: CoordinationAudit) {
    const who = auditActor(a);
    return who.name + (who.role ? ' · ' + who.role : '');
  }
  /** A date for a datetime-local input, to the minute (Manila time); the saved value is kept until the person changes it. */
  local(iso: string | null | undefined) {
    return manilaInput(iso).slice(0, 16);
  }
  /** What is typed is read as Manila time. */
  fromLocal(v: string) {
    return v ? (fromManilaInput(v) ?? '') : '';
  }
  textKey(k: ContactKey) {
    return k as TextKey;
  }
  idsKey(k: ContactKey) {
    return k as IdsKey;
  }
  dateKey(k: ContactKey) {
    return k as DateKey;
  }
  value(k: ContactKey) {
    return contactValue(k, this.draft()[k], this.names());
  }
  isUnset(k: ContactKey) {
    const v = this.draft()[k];
    return Array.isArray(v) ? !v.length : !String(v ?? '').trim();
  }
  tabLabel(k: string) {
    return tabByKey(k)?.label ?? plainKey(k);
  }
  subLabel(l: string) {
    return l.replace(/^Synthetic /, 'Sample ');
  }
  readonly api = inject(CoordinationApi);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private route = inject(ActivatedRoute);
  private destroy = inject(DestroyRef);
  readonly view = this.route.snapshot.data['view'] as 'directory' | 'verify' | 'roles' | 'matrix' | 'audit';
  private routeId = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))), { initialValue: this.route.snapshot.paramMap.get('id') });
  get id() {
    return this.routeId();
  }
  readonly context = signal<CoordinationContext | null>(null);
  readonly rows = signal<CoordinationContact[]>([]);
  readonly next = signal<string | null>(null);
  readonly contact = signal<CoordinationContact | null>(null);
  readonly latest = signal<CoordinationContact | null>(null);
  readonly draft = signal<CoordinationData>(emptyCoordinationData());
  readonly catalogue = signal<CoordinationCatalogue | null>(null);
  readonly assignment = signal<CoordinationAssignment | null>(null);
  readonly latestAssignment = signal<CoordinationAssignment | null>(null);
  readonly scope = signal<CoordinationScope>(emptyCoordinationScope());
  readonly audit = signal<CoordinationAudit[]>([]);
  readonly auditNext = signal<string | null>(null);
  readonly receipt = signal<CoordinationReceipt | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly conflict = signal(false);
  readonly search = signal('');
  readonly person = signal('');
  readonly auditId = signal('');
  readonly evidence = signal('');
  readonly checked = signal('');
  readonly expires = signal('');
  readonly attested = signal(false);
  readonly reason = signal('');
  readonly scopeKeys = ['office_ids', 'barangay_ids', 'event_ids', 'centre_ids'] as const;
  /** FE-40: a person with directory actions but no directory scope sees no contact and cannot add one (the server's DIRECTORY_OBJECT_SCOPE), so the page says why instead of "No contacts match". */
  readonly noScope = computed(() => noDirectoryScope(this.context()));
  readonly noScopeNote = NO_DIRECTORY_SCOPE;
  readonly history = signal<CoordinationHistory[]>([]);
  readonly historyNext = signal<string | null>(null);
  readonly publicContact = signal<PublicCoordinationContact | null>(null);
  readonly publicNotice = signal('Not read yet.');
  readonly availabilityValue = signal<CoordinationAvailability['value']>('unknown');
  readonly availabilityEvidence = signal('');
  readonly availabilityChecked = signal('');
  readonly availabilityExpires = signal('');
  private leaseTimer?: ReturnType<typeof setTimeout>;
  /** Barangay names by id, from the public barangay list (a contact's office is shown by its ID: no list of those offices is open to this page). */
  readonly names = signal<ReadonlyMap<string, string>>(new Map());
  /** The saved versions are listed once the person asks for them (the timeline reads them too, for its before → after). */
  readonly versionsShown = signal(false);
  /** History step (board 31 A): views fold into one line while this is on. */
  readonly hideViews = signal(true);
  /** The contact whose history the timeline has read (it reads when the History step first opens). */
  private timelineFor: string | null = null;
  /** The last read of the contact finished, and why it failed (the error code). */
  readonly readDone = signal(false);
  readonly failCode = signal('');
  readonly failText = signal('');
  /** Board 30 A: a contact that could not be read shows the not-here card instead of the page. */
  readonly notHere = computed(() => this.view === 'verify' && this.id !== 'new' && !this.contact() && this.readDone() && !this.receipt());
  /**
   * The person's own directory scope from the last context read, for the not-here card's "You can see contacts for" line. A 403 on
   * the contact clears `context` (its actions drive the buttons) but not this: it describes the reader, not the contact.
   */
  private readonly ownScope = signal<CoordinationContext | null>(null);
  readonly notHereWhy = computed(() => {
    const code = this.failCode();
    if (code === 'OUT_OF_SCOPE') return 'It belongs to a barangay outside your access. Nothing was changed.';
    if (OUTSIDE.includes(code)) return 'It is outside your directory access. Nothing was changed.';
    if (code === 'NOT_FOUND') return 'It may have been removed, or the link may be wrong. Nothing was changed.';
    if (code === 'NO_ACCESS' || code === 'MISSING_ACTION') return 'Your access does not include it. Nothing was changed.';
    return (this.failText() || 'It could not be read just now.') + ' Nothing was changed.';
  });
  /**
   * Live Flow 4 (14 Dec 2026): when access is the reason, say what the person can see, so the card is not a dead end.
   * Its own line under the reason (15 Dec 2026), not run on after it.
   */
  readonly notHereCan = computed(() => {
    const code = this.failCode();
    const denied = code === 'OUT_OF_SCOPE' || OUTSIDE.includes(code) || code === 'NO_ACCESS' || code === 'MISSING_ACTION';
    return denied ? directoryScopeLine(this.ownScope(), this.names()) : '';
  });
  /** The views a person can switch between here; the row shows only when there is more than one. */
  readonly views = computed(() => {
    const me = this.access.current();
    return [
      {
        key: 'directory',
        label: 'Directory',
        link: '/sakuna/hotlines/coordination',
        ok: canOpenSub(me, 'sakuna', 'coordination-directory'),
      },
      { key: 'roles', label: 'Roles', link: '/access/roles/disaster', ok: canOpenSub(me, 'access', 'roles') },
      { key: 'matrix', label: 'Directory access', link: '/access/permissions/operational', ok: canOpenSub(me, 'access', 'permissions') },
      { key: 'audit', label: 'Audit', link: '/access/audit-log/operational', ok: canOpenSub(me, 'access', 'audit-log') },
    ].filter((v) => v.ok);
  });
  currentView() {
    return this.view;
  }
  readonly textFields = [
    'name',
    'organization',
    'office_id',
    'private_location',
    'public_location',
    'phone',
    'website',
    'public_source_label',
    'source_evidence',
    'source_checked_at',
    'source_expires_at',
    'fallback',
    'private_note',
  ] as const;
  readonly arrayFields = ['barangay_ids', 'event_ids', 'centre_ids'] as const;
  readonly groups = ['MDRRMO', 'Responder', 'PNP', 'BFP', 'Hospital', 'Agency'] as const;
  private generation = 0;
  private controller?: AbortController;
  private pending: { fingerprint: string; uuid: string } | null = null;
  constructor() {
    effect(() => {
      const actor = JSON.stringify([this.access.current(), this.access.signedIn(), this.access.viewingAs(), this.id]);
      untracked(() => {
        void actor;
        this.reset();
        void this.initial();
      });
    });
    this.destroy.onDestroy(() => {
      this.generation++;
      this.controller?.abort();
      clearTimeout(this.leaseTimer);
    });
  }
  private reset() {
    this.generation++;
    this.controller?.abort();
    this.controller = new AbortController();
    clearTimeout(this.leaseTimer);
    this.publicContact.set(null);
    this.history.set([]);
    this.historyNext.set(null);
    this.busy.set(false);
    this.context.set(null);
    this.ownScope.set(null);
    this.rows.set([]);
    this.contact.set(null);
    this.latest.set(null);
    this.catalogue.set(null);
    this.assignment.set(null);
    this.latestAssignment.set(null);
    this.scope.set(emptyCoordinationScope());
    this.audit.set([]);
    this.receipt.set(null);
    this.draft.set(emptyCoordinationData());
    this.pending = null;
    this.timelineFor = null;
    this.versionsShown.set(false);
    this.readDone.set(false);
    this.failCode.set('');
    this.failText.set('');
    this.publicNotice.set('Not read yet.');
    this.next.set(null);
    this.auditNext.set(null);
    this.search.set('');
    this.person.set('');
    this.auditId.set('');
    this.error.set('');
    this.notice.set('');
    this.conflict.set(false);
    this.clearActionInputs();
  }
  private async run(task: (generation: number) => Promise<void>) {
    if (this.busy()) return;
    const generation = this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      await task(generation);
    } catch (e) {
      if (generation === this.generation) {
        this.error.set(describeError(e, CONTACT_FIELD_LABELS));
        this.failCode.set(e instanceof ApiError ? e.code : '');
        this.failText.set(describeError(e));
        if (e instanceof ApiError && e.status === 409) this.conflict.set(true);
        if (e instanceof ApiError && e.status === 401) this.ownScope.set(null);
        if (e instanceof ApiError && [401, 403].includes(e.status)) {
          this.contact.set(null);
          this.rows.set([]);
          this.audit.set([]);
          this.context.set(null);
          this.assignment.set(null);
          this.latest.set(null);
          this.latestAssignment.set(null);
          this.draft.set(emptyCoordinationData());
          this.history.set([]);
          clearTimeout(this.leaseTimer);
          this.publicContact.set(null);
          this.clearActionInputs();
        }
      }
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }
  private async initial() {
    await this.run(async (g) => {
      if (this.view === 'roles') {
        const c = await this.api.catalogue(this.controller?.signal);
        if (g === this.generation) this.catalogue.set(c);
        return;
      }
      if (this.view === 'matrix' || this.view === 'audit') return;
      const context = await this.api.context(this.controller?.signal);
      if (g !== this.generation) return;
      this.context.set(context);
      this.ownScope.set(context);
      if (this.view === 'directory') {
        const page = await this.api.list({ search: this.search() }, this.controller?.signal);
        if (g === this.generation) {
          this.rows.set(page.items);
          this.next.set(page.next_cursor);
        }
      } else if (this.id && this.id !== 'new') {
        const c = await this.api.get(this.id, this.controller?.signal);
        if (g === this.generation) this.apply(c);
      }
    });
    if (this.view === 'verify') {
      this.readDone.set(true);
      void this.readNames();
    }
  }
  /** Board 30 A, Try again: reads the contact again (nothing is written). */
  retry() {
    if (!this.id || this.id === 'new') return;
    this.error.set('');
    void this.initial();
  }
  /** Barangay names for the ids, read once per page; a failure leaves the ids showing. Not through run(), so a failure never clears the contact. */
  private async readNames() {
    if (this.names().size) return;
    const g = this.generation;
    const barangays = await Promise.resolve()
      .then(() => this.api.barangays(this.controller?.signal))
      .catch(() => null);
    if (g !== this.generation) return;
    this.names.set(new Map((barangays?.items ?? []).map((b) => [String(b.id), String(b.name)] as const)));
  }
  /** The History step reads the contact's audit and saved versions the first time it opens. */
  stepShown(label: string) {
    const id = this.contact()?.id;
    if (label !== 'History' || !id || this.timelineFor === id || !this.allowed('Audit')) return;
    this.loadTimeline();
  }
  /** The contact's audit (the timeline) with its saved versions (for an edit's before → after), or their next pages. */
  loadTimeline(more = false) {
    const id = this.contact()?.id;
    if (!id) return;
    if (!more) this.timelineFor = id;
    void this.run(async (g) => {
      const [a, h] = await Promise.all([
        more && !this.auditNext()
          ? null
          : this.api.audit(id, more ? (this.auditNext() ?? undefined) : undefined, this.controller?.signal, 50),
        more && !this.historyNext()
          ? null
          : this.api.history(id, more ? (this.historyNext() ?? undefined) : undefined, this.controller?.signal, 50),
      ]);
      if (g !== this.generation || id !== this.contact()?.id) return;
      if (a) {
        this.audit.set(more ? [...this.audit(), ...a.items] : a.items);
        this.auditNext.set(a.next_cursor);
      }
      if (h) {
        this.history.set(more ? [...this.history(), ...h.items] : h.items);
        this.historyNext.set(h.next_cursor);
      }
    });
  }
  /** E2E1-19: a link to an Access control page is shown only to someone who can open it. */
  openAccess(sub: string) {
    return canOpenSub(this.access.current(), 'access', sub);
  }
  allowed(action: string) {
    const names: Record<string, string> = {
      Edit: 'Edit coordination contacts',
      Verify: 'Verify coordination contacts',
      Publish: 'Publish coordination contacts',
      Availability: 'Report contact availability',
      Revoke: 'Revoke coordination contacts',
      Audit: 'View coordination audit',
    };
    const actions = this.context()?.actions ?? [];
    return (
      (!['Verify', 'Publish', 'Revoke', 'Availability'].includes(action) || !this.access.viewingAs()) &&
      actions.includes(names[action] ?? action) &&
      (!['Verify', 'Revoke', 'Availability'].includes(action) || actions.includes('View coordination private'))
    );
  }
  private clearActionInputs() {
    this.reason.set('');
    this.availabilityValue.set('unknown');
    this.availabilityEvidence.set('');
    this.availabilityChecked.set('');
    this.availabilityExpires.set('');
    this.evidence.set('');
    this.checked.set('');
    this.expires.set('');
    this.attested.set(false);
  }
  private apply(c: CoordinationContact) {
    clearTimeout(this.leaseTimer);
    this.publicContact.set(null);
    this.history.set([]);
    this.historyNext.set(null);
    this.audit.set([]);
    this.auditNext.set(null);
    this.timelineFor = null;
    this.contact.set(c);
    this.draft.set(structuredClone(c.state.data));
    this.latest.set(null);
    this.conflict.set(false);
    this.clearActionInputs();
    this.pending = null;
  }
  setChoice<K extends 'group' | 'visibility'>(key: K, value: CoordinationData[K]) {
    this.draft.update((d) => ({ ...d, [key]: value }));
    this.attested.set(false);
  }
  setDate(key: DateKey, value: string) {
    this.setField(key, this.fromLocal(value));
  }
  setField(key: (typeof this.textFields)[number], value: string) {
    this.draft.update((d) => ({ ...d, [key]: ['phone', 'website', 'public_location'].includes(key) ? value || null : value }));
    this.attested.set(false);
  }
  setArray(key: (typeof this.arrayFields)[number], value: string) {
    this.draft.update((d) => ({ ...d, [key]: this.ids(value) }));
    this.attested.set(false);
  }
  setScope(key: (typeof this.scopeKeys)[number], value: string) {
    this.scope.update((s) => ({ ...s, [key]: this.ids(value) }));
  }
  setLgu(value: boolean) {
    this.scope.update((s) => ({ ...s, lgu: value }));
  }
  private ids(value: string) {
    return value
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
  }
  reportAvailability() {
    const c = this.contact();
    if (!c || this.dirty()) return;
    const availability: CoordinationAvailability = {
      value: this.availabilityValue(),
      source_evidence: this.availabilityEvidence(),
      checked_at: this.availabilityChecked() || null,
      expires_at: this.availabilityExpires() || null,
    };
    this.write('availability', availability, (key) => this.api.availability(c.id, { ...key, availability }));
  }
  loadHistory(more = false) {
    const id = this.contact()?.id;
    if (!id) return;
    this.versionsShown.set(true);
    void this.run(async (g) => {
      const p = await this.api.history(id, more ? (this.historyNext() ?? undefined) : undefined, this.controller?.signal);
      if (g === this.generation && id === this.contact()?.id) {
        this.history.set(more ? [...this.history(), ...p.items] : p.items);
        this.historyNext.set(p.next_cursor);
      }
    });
  }
  previewPublic() {
    const id = this.contact()?.id;
    if (!id) return;
    clearTimeout(this.leaseTimer);
    this.publicContact.set(null);
    this.publicNotice.set('Reading what residents see…');
    void this.run(async (g) => {
      try {
        const started = performance.now(),
          c = await this.api.publicDetail(id, this.controller?.signal);
        if (g !== this.generation) return;
        const remaining = coordinationLeaseRemaining(c, started, performance.now());
        if (!remaining) {
          this.publicNotice.set('This view has expired or can’t be shown. Show it again to check.');
          return;
        }
        this.publicContact.set(c);
        this.publicNotice.set('Read just now, as a resident would. Nothing is dialled or opened.');
        this.leaseTimer = setTimeout(() => {
          this.publicContact.set(null);
          this.publicNotice.set('This view has expired. Show it again to check.');
        }, remaining);
      } catch (e) {
        if (g === this.generation) {
          this.publicContact.set(null);
          this.publicNotice.set('Residents can’t see this contact now. No other contact is shown in its place.');
        }
        throw e;
      }
    });
  }
  dirty() {
    return !!this.contact() && JSON.stringify(this.contact()!.state.data) !== JSON.stringify(this.draft());
  }
  refresh(more = false) {
    void this.run(async (g) => {
      const page = await this.api.list(
        { search: this.search(), cursor: more ? (this.next() ?? undefined) : undefined },
        this.controller?.signal,
      );
      if (g === this.generation) {
        this.rows.set(more ? [...this.rows(), ...page.items] : page.items);
        this.next.set(page.next_cursor);
      }
    });
  }
  private key(action: string, body: unknown) {
    const fingerprint = JSON.stringify([this.contact()?.id, action, this.contact()?.version, body]);
    if (this.pending?.fingerprint !== fingerprint) this.pending = { fingerprint, uuid: crypto.randomUUID() };
    return { client_uuid: this.pending.uuid, expected_version: this.contact()?.version ?? 0 };
  }
  private write(
    action: string,
    body: unknown,
    request: (key: { client_uuid: string; expected_version: number }) => Promise<CoordinationReceipt>,
  ) {
    if (this.conflict()) return;
    clearTimeout(this.leaseTimer);
    this.publicContact.set(null);
    const key = this.key(action, body);
    void this.run(async (g) => {
      const receipt = await request(key);
      if (g !== this.generation) return;
      this.receipt.set(receipt);
      this.notice.set('Saved. Reading the contact again…');
      this.toasts.success('Contact saved.');
      try {
        const current = await this.api.get(receipt.entity_id, this.controller?.signal);
        if (g === this.generation) {
          this.apply(current);
          this.notice.set('Saved. This is the contact as it is now.');
        }
      } catch (e) {
        if (g === this.generation) {
          this.contact.set(null);
          this.notice.set('Saved, but the contact could not be read again. Reload before doing anything else.');
        }
        throw e;
      }
    });
  }
  save() {
    const data = structuredClone(this.draft()),
      c = this.contact();
    if (!c && this.id !== 'new') return;
    this.write('save', data, (key) =>
      c ? this.api.edit(c.id, { ...key, data }) : this.api.create({ client_uuid: key.client_uuid, data }),
    );
  }
  verify() {
    const c = this.contact();
    if (!c || this.dirty() || !this.attested()) return;
    const body = { attested: true as const, evidence: this.evidence(), checked_at: this.checked(), expires_at: this.expires() };
    this.write('verify', body, (key) => this.api.verify(c.id, { ...key, ...body }));
  }
  publish() {
    const c = this.contact();
    if (!c || this.dirty()) return;
    this.write('publish', {}, (key) => this.api.publish(c.id, key));
  }
  suppress(action: 'withdraw' | 'revoke') {
    const c = this.contact();
    if (!c || this.dirty()) return;
    const reason = this.reason();
    this.write(action, { reason }, (key) => this.api.suppress(c.id, action, { ...key, reason }));
  }
  compare() {
    const id = this.contact()?.id ?? this.id;
    if (!id || id === 'new') return;
    void this.run(async (g) => {
      const c = await this.api.get(id, this.controller?.signal);
      if (g === this.generation) this.latest.set(c);
    });
  }
  adoptLatest() {
    const c = this.latest();
    if (c) {
      this.apply(c);
      this.notice.set('Latest contact loaded. Your input was discarded; nothing was saved.');
    }
  }
  loadAssignment(compare = false) {
    const person = this.person().trim();
    if (!person) return;
    void this.run(async (g) => {
      const a = await this.api.assignment(person, this.controller?.signal);
      if (g === this.generation && person === this.person().trim()) {
        if (compare) this.latestAssignment.set(a);
        else {
          this.assignment.set(a);
          this.scope.set(structuredClone(a.scope ?? emptyCoordinationScope()));
          this.latestAssignment.set(null);
          this.conflict.set(false);
        }
      }
    });
  }
  adoptAssignment() {
    const a = this.latestAssignment();
    if (a) {
      this.assignment.set(a);
      this.scope.set(structuredClone(a.scope ?? emptyCoordinationScope()));
      this.latestAssignment.set(null);
      this.conflict.set(false);
    }
  }
  saveAssignment() {
    const a = this.assignment();
    if (!a || this.conflict() || a.person_id !== this.person().trim()) return;
    const body = { ...structuredClone(this.scope()), expected_version: a.version };
    void this.run(async (g) => {
      const saved = await this.api.assign(a.person_id, body);
      if (g === this.generation && a.person_id === this.person().trim()) {
        this.assignment.set(saved);
        this.scope.set(structuredClone(saved.scope ?? emptyCoordinationScope()));
        this.notice.set('Directory scope saved. Existing action grants remain separately managed.');
        this.toasts.success('Directory scope saved.');
      }
    });
  }
  loadAudit(more = false) {
    const id = this.auditId().trim();
    if (!id) return;
    void this.run(async (g) => {
      const p = await this.api.audit(id, more ? (this.auditNext() ?? undefined) : undefined, this.controller?.signal);
      if (g === this.generation && id === this.auditId().trim()) {
        this.audit.set(more ? [...this.audit(), ...p.items] : p.items);
        this.auditNext.set(p.next_cursor);
      }
    });
  }
  json(value: unknown) {
    return JSON.stringify(value, null, 2);
  }
  /** FE-27: the contacts loaded here (this search) as an A4 list. Internal contacts are not public, so the sheet is confidential. */
  print() {
    const rows = this.rows().map((c) => {
      const d = c.state.data;
      return [
        d.name,
        d.organization,
        d.group,
        d.phone ? localPhone(d.phone) : (d.website ?? ''),
        d.visibility === 'public' ? 'Public' : 'Internal',
        c.verification_current ? 'Verified' : 'Needs verification',
      ];
    });
    printSheet({
      title: 'Emergency coordination directory',
      by: this.access.current().role,
      confidential: true,
      empty: 'No contacts loaded for this search and access scope.',
      lines: [
        (this.search().trim() ? 'Search: ' + this.search().trim() + ' · ' : '') +
          rows.length +
          (rows.length === 1 ? ' contact' : ' contacts') +
          (this.next() ? '. More contacts are not loaded: use Load more contacts first to print them too.' : ''),
      ],
      heads: ['Contact', 'Office', 'Service', 'Number or website', 'Shown to', 'Verification'],
      rows,
    });
  }
}
