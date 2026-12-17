import { PlainRecord } from '../plain-record';
import { Component, DestroyRef, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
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
  CoordinationPage,
  CoordinationAvailability,
  CoordinationChoice,
  PublicCoordinationContact,
  coordinationLeaseRemaining,
  emptyCoordinationScope,
  emptyCoordinationData,
  noDirectoryScope,
  directoryScopeLine,
  scopeWords,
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
  FieldChange,
} from '../../core/coordination-words';
import { BackLink } from '../back-link';
import { OfficeAccessApi } from '../../core/office-access-api';
import { ApiClient } from '../../core/api-client';
import { CONTACT_ACTIONS, contactActionWords, contactActions } from '../../core/contacts-access';
import type { TabGrant } from '../../core/access';
import { PageFrame } from '../page-frame';
import { BoardTabs } from '../board/board-kit';
import { groupChips } from '../board/sakuna-chips';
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
  imports: [BackLink, PlainRecord, PageParts, FormsModule, RouterLink, NotHere, ContactTimeline, Icon, PageFrame, BoardTabs],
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
  /** Flow 4 (16 Dec 2026): without "See private details" the server blanks these; they read as hidden, not "Not set". */
  hiddenPrivate(k: ContactKey) {
    const c = this.context();
    return (
      ['private_location', 'source_evidence', 'private_note'].includes(k) &&
      !!c &&
      !c.super_admin &&
      !c.actions.includes('View coordination private') &&
      this.isUnset(k)
    );
  }
  value(k: ContactKey) {
    if (this.hiddenPrivate(k)) return 'Hidden: this role can’t see staff-only details';
    return contactValue(k, this.draft()[k], this.allNames());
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
  /**
   * Offices and disaster events by name (designer, 15 Dec 2026: nobody types an ID). From the context's `choices`;
   * a server without them leaves these empty, and Directory access then reads them from the office-access lists.
   */
  readonly offices = signal<CoordinationChoice[]>([]);
  readonly events = signal<CoordinationChoice[]>([]);
  /** Barangay, office and event names by ID, for words, chips and the history timeline. */
  /** The barangay list was asked for (it may have failed: then the barangay boxes stay typed). */
  readonly namesTried = signal(false);
  /** Who can do what: the directory's actions that the server's catalogue lists, in words. */
  get contactActions() {
    const c = this.catalogue(),
      listed = new Set(c?.tabs.find((t) => t.key === 'sakuna')?.actions ?? []);
    return CONTACT_ACTIONS.filter((a) => !c || listed.has(a.action));
  }
  /** Flow 4 (17 Dec 2026): Who can do what as a table: every role that can open emergency contacts, and what it allows. */
  readonly roleRows = signal<{ key: string; title: string; office: string; actions: string[] }[]>([]);
  readonly sakunaTab = tabByKey('sakuna')!;
  readonly accessTab = tabByKey('access')!;
  readonly directoryDesc = 'Every emergency contact staff work with, including staff-only ones. Residents see only the published ones.';
  /** The Hotlines group's chips under the banner (Hotlines | Coordination directory), as on the Hotlines board. */
  readonly chips = computed(() =>
    groupChips('hotlines', this.access.current(), { '/sakuna/coordination-directory': this.rows().length || null }),
  );
  readonly allNames = computed(
    () => new Map<string, string>([...this.names(), ...[...this.offices(), ...this.events()].map((o) => [o.id, o.name] as const)]),
  );
  private readonly injector = inject(Injector);
  /** Directory access: the staff to choose from (Admin users), or null when that list can't be read (type the ID). */
  readonly staffList = signal<{ id: string; userId?: string; name: string; role: string; opens?: boolean; actions?: string[] }[] | null>(
    null,
  );
  /** Contact history: the contacts found to choose from, the one chosen, and whether only a typed ID works here. */
  readonly contactSearch = signal('');
  readonly contactResults = signal<CoordinationContact[]>([]);
  readonly auditContact = signal<{ id: string; name: string } | null>(null);
  readonly typedAudit = signal(false);
  readonly auditListed = signal(false);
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
    if (OUTSIDE.includes(code)) return 'It is outside your contacts area. Nothing was changed.';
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
    return denied ? directoryScopeLine(this.ownScope(), this.names(), this.allNames()) : '';
  });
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
    this.roleRows.set([]);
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
    this.offices.set([]);
    this.events.set([]);
    this.namesTried.set(false);
    this.staffList.set(null);
    this.contactResults.set([]);
    this.auditContact.set(null);
    this.typedAudit.set(false);
    this.auditListed.set(false);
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
        const [c, roles] = await Promise.all([
          this.api.catalogue(this.controller?.signal).catch(() => null),
          this.injector
            .get(ApiClient)
            .get<{ items: { key: string; title: string; office?: string; grant?: Record<string, TabGrant> }[] }>('/staff/roles', {
              signal: this.controller?.signal,
            })
            // Without Roles the table is left out; the meanings below still show.
            .catch(() => ({ items: [] })),
        ]);
        if (g !== this.generation) return;
        this.catalogue.set(c);
        this.roleRows.set(
          roles.items
            .map((r) => ({ key: r.key, title: r.title, office: r.office ?? '', actions: contactActions(r.grant) }))
            .filter((r) => r.actions.includes('View'))
            .sort((a, b) => b.actions.length - a.actions.length || a.title.localeCompare(b.title)),
        );
        return;
      }
      if (this.view === 'matrix' || this.view === 'audit') return;
      const context = await this.api.context(this.controller?.signal);
      if (g !== this.generation) return;
      this.context.set(context);
      this.ownScope.set(context);
      this.offices.set(context.choices?.offices ?? []);
      this.events.set(context.choices?.events ?? []);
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
      if (this.id === 'new') this.defaultOffice();
    }
    if (this.view === 'matrix') {
      void this.readNames();
      void this.readChoices();
      void this.readStaff();
    }
    if (this.view === 'audit') {
      void this.readNames();
      void this.listForAudit();
      // Put back needs to know what this person may change; a refusal only hides the button.
      const g = this.generation;
      void this.api
        .context(this.controller?.signal)
        .then((c) => {
          if (g === this.generation) {
            this.context.set(c);
            this.offices.set(c.choices?.offices ?? []);
            this.events.set(c.choices?.events ?? []);
          }
        })
        .catch(() => {});
    }
  }
  /**
   * A new contact takes the person's only office (and its name as the Organization), and its source reads as checked
   * now and good for six months; every one of them can be changed before saving (Flow 4, 17 Dec 2026: fill what can be).
   */
  private defaultOffice() {
    const only = this.officeOptions();
    if (only.length === 1 && !this.draft().office_id)
      this.draft.update((d) => ({ ...d, office_id: only[0].id, organization: d.organization || only[0].name }));
    const now = new Date();
    const until = new Date(now);
    until.setMonth(until.getMonth() + 6);
    this.draft.update((d) => ({
      ...d,
      source_checked_at: d.source_checked_at || now.toISOString(),
      source_expires_at: d.source_expires_at || until.toISOString(),
    }));
  }
  /**
   * Directory access: office and event names from the context's choices (every one, for the Super Admin), else from
   * the office-access lists that anyone with View on Permissions can read. A list that can't be read stays typed.
   */
  private async readChoices() {
    const g = this.generation;
    const context = await Promise.resolve()
      .then(() => this.api.context(this.controller?.signal))
      .catch(() => null);
    if (g !== this.generation) return;
    if (context?.choices) {
      this.offices.set(context.choices.offices);
      this.events.set(context.choices.events);
      return;
    }
    const refs = await Promise.resolve()
      .then(() => this.injector.get(OfficeAccessApi).references(this.controller?.signal))
      .catch(() => null);
    if (g !== this.generation || !refs) return;
    this.offices.set(refs.offices.map((o) => ({ id: o.id, name: o.name })));
    this.events.set(refs.events.map((o) => ({ id: o.id, name: o.name })));
  }
  /** Directory access: the staff to choose from. A Super Admin's own access is not set here, so they are left out. */
  private async readStaff() {
    const g = this.generation;
    const rows = await Promise.resolve()
      .then(() => this.injector.get(OfficeAccessApi).staff(this.controller?.signal))
      .catch(() => null);
    if (g !== this.generation) return;
    this.staffList.set(
      rows
        ? rows
            .filter((r) => !r.super_admin && !r.disabled_at)
            .map((r) => ({
              id: r.person_id,
              userId: r.id,
              name: r.name,
              role: r.role,
              opens: r.person ? !!r.person.tabs['sakuna']?.subs.includes('coordination-directory') : undefined,
              actions: r.person ? (r.person.tabs['sakuna']?.items['Coordination directory'] ?? []) : undefined,
            }))
            .sort((a, b) => a.name.localeCompare(b.name))
        : null,
    );
    // New-user walk (16 Dec 2026): opened from a person in Admin users (?person=), that person is chosen already.
    const wanted = this.route.snapshot.queryParamMap?.get('person');
    if (wanted && !this.person() && this.staffList()?.some((p) => p.id === wanted)) this.choosePerson(wanted);
  }
  /**
   * Flow 4 (16 Dec 2026): Directory access shows, beside where the chosen person can work, their role and what that role
   * lets them do in the directory, so "View only" is never a mystery: the role decides what, this page decides which.
   */
  readonly chosenStaff = computed(() => this.staffList()?.find((p) => p.id === this.person()) ?? null);
  /** Redesign A (16 Dec 2026): opened from a person's page in Admin users, a link leads back to them. */
  readonly fromUser = this.route.snapshot.queryParamMap?.get('back') === 'user';
  /** Whether the chosen person can open the emergency contacts at all (unknown counts as yes). */
  seesContacts(p: { opens?: boolean; actions?: string[] }) {
    return p.opens !== false && (!p.actions || p.actions.includes('View'));
  }
  /** The signed-in person may give access on Staff permissions (and is not looking as someone else). */
  readonly mayGiveView = computed(() => {
    const me = this.access.signedIn();
    if (!me || this.access.viewingAs()) return false;
    return me.superAdmin || (canOpenSub(me, 'access', 'permissions') && can(me, 'access', 'Permissions', 'Grant'));
  });
  /**
   * Live test (17 Dec 2026): a person whose role can't open the contacts needed the long Staff permissions page, which
   * also ticked other sections. One button adds only "See contacts" (view only) to what they already have.
   */
  async letThemSee(p: { userId?: string; name: string }) {
    if (!p.userId || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const client = this.injector.get(ApiClient);
      const base = '/staff/users/' + encodeURIComponent(p.userId);
      const u = await client.get<{ version: number; person?: { tabs: Record<string, TabGrant> } }>(base);
      const tabs: Record<string, TabGrant> = structuredClone(u.person?.tabs ?? {});
      const sak: TabGrant = tabs['sakuna'] ?? { subs: [], items: {} };
      const items = sak.items['Coordination directory'] ?? [];
      tabs['sakuna'] = {
        subs: sak.subs.includes('coordination-directory') ? sak.subs : [...sak.subs, 'coordination-directory'],
        items: { ...sak.items, 'Coordination directory': items.includes('View') ? items : [...items, 'View'] },
      };
      await client.put(base + '/grants', { tabs, expected_version: u.version });
      const done = p.name + ' can now see emergency contacts (view only).';
      this.notice.set(done);
      this.toasts.success(done);
      await this.readStaff();
    } catch (e) {
      this.error.set(describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
  canDoText(p: { opens?: boolean; actions?: string[] }) {
    if (!p.actions) return '';
    if (!p.opens || !p.actions.includes('View')) return "Can't open emergency contacts: their role doesn't include it.";
    return contactActionWords(p.actions) + '.';
  }
  /** "CE" for Content Editor 1. */
  initials(name: string) {
    return (
      name
        .split(/\s+/)
        .filter((w) => /^[A-Za-z]/.test(w))
        .slice(0, 2)
        .map((w) => w[0].toUpperCase())
        .join('') || '·'
    );
  }
  /** The saved contacts area in words: "All contacts (whole LGU)", "Barangay Tawad and …", or none yet. */
  savedAreaText(a: CoordinationAssignment) {
    const s = a.scope;
    if (!s) return 'None yet, so they see no contacts';
    const ticks = s.office_ids.length + s.barangay_ids.length + s.event_ids.length + s.centre_ids.length;
    if (s.lgu && !ticks) return 'All contacts (whole LGU)';
    const w = scopeWords({ ...s, lgu: false }, this.names(), this.allNames());
    return w ? w.charAt(0).toUpperCase() + w.slice(1) : 'None yet, so they see no contacts';
  }
  /** "Only the offices and barangays I tick" is chosen: not the whole LGU with nothing ticked. */
  readonly someMode = computed(() => {
    const s = this.scope();
    return !s.lgu || !!(s.office_ids.length + s.barangay_ids.length + s.event_ids.length + s.centre_ids.length);
  });
  setMode(mode: 'all' | 'some') {
    if (mode === 'all') this.scope.set({ ...emptyCoordinationScope(), lgu: true });
    else this.scope.update((s) => ({ ...s, lgu: false }));
  }
  /** Only some contacts needs at least one office (the server refuses a limited area without one). */
  readonly scopeReady = computed(() => !this.someMode() || this.scope().lgu || this.scope().office_ids.length > 0);
  /** The Super Admin, in their own view, can check the result as the chosen person. */
  readonly canSeeAs = computed(() => !!this.access.signedIn()?.superAdmin && !this.access.viewingAs());
  async seeAs(id: string) {
    this.access.rememberViewAsReturn(this.injector.get(Router).url);
    try {
      await this.access.viewAs(id);
    } catch (e) {
      this.notice.set("Couldn't switch the view. " + describeError(e));
      return;
    }
    void this.injector.get(Router).navigateByUrl('/sakuna/hotlines/coordination');
  }
  choosePerson(id: string) {
    this.person.set(id);
    this.assignment.set(null);
    this.latestAssignment.set(null);
    this.conflict.set(false);
    this.notice.set('');
    if (id) this.loadAssignment();
  }
  /** The offices a contact may have: the person's assigned ones, else every office named; the saved one stays listed. */
  readonly officeOptions = computed(() => {
    const c = this.context(),
      ids = !c?.super_admin ? (c?.scope?.office_ids ?? []) : [],
      names = this.allNames();
    const list = ids.length ? ids.map((id) => ({ id, name: names.get(id) ?? '' })) : this.offices();
    const cur = this.draft().office_id;
    return cur && !list.some((o) => o.id === cur) ? [...list, { id: cur, name: names.get(cur) ?? '' }] : list;
  });
  /** The barangays a contact may have: the person's assigned ones, else all of them; chosen ones stay listed. */
  readonly barangayOptions = computed(() =>
    this.options(
      this.context()?.scope?.barangay_ids ?? [],
      [...this.names()].map(([id, name]) => ({ id, name })),
      this.draft().barangay_ids,
    ),
  );
  readonly eventOptions = computed(() => this.options(this.context()?.scope?.event_ids ?? [], this.events(), this.draft().event_ids));
  private options(assigned: string[], all: CoordinationChoice[], chosen: string[]) {
    const names = this.allNames();
    const list = assigned.length && !this.context()?.super_admin ? assigned.map((id) => ({ id, name: names.get(id) ?? '' })) : all;
    const extra = chosen.filter((id) => !list.some((o) => o.id === id)).map((id) => ({ id, name: names.get(id) ?? '' }));
    return [...list, ...extra].sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));
  }
  /** An office or event without a known name reads as a short ID, never a blank option. */
  label(o: CoordinationChoice) {
    return o.name || 'ID ' + o.id.slice(0, 8);
  }
  toggleId(key: (typeof this.arrayFields)[number], id: string, on: boolean) {
    this.draft.update((d) => ({ ...d, [key]: on ? [...new Set([...d[key], id])] : d[key].filter((v) => v !== id) }));
    this.attested.set(false);
  }
  toggleScope(key: 'office_ids' | 'barangay_ids' | 'event_ids', id: string, on: boolean) {
    this.scope.update((s) => ({ ...s, [key]: on ? [...new Set([...s[key], id])] : s[key].filter((v) => v !== id) }));
  }
  /** Directory access in words: "the whole LGU", "Barangay Tawad and MDRRMO". */
  scopeText(s: { lgu: boolean; office_ids: string[]; barangay_ids: string[]; event_ids: string[]; centre_ids: string[] } | null) {
    return (s && scopeWords(s, this.names(), this.allNames())) || 'nothing yet, so they see no contacts';
  }
  /** Every barangay, by name, for Directory access. */
  readonly allBarangays = computed(() =>
    [...this.names()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
  );
  /** Contact history: the first contacts, newest first, so one can be chosen without typing; a person who can't list them types the ID. */
  private async listForAudit() {
    const g = this.generation;
    const first = this.route.snapshot.queryParamMap?.get('contact');
    try {
      const page = await this.api.list({ search: this.contactSearch() }, this.controller?.signal);
      if (g !== this.generation) return;
      this.contactResults.set(page.items);
      const chosen = first && page.items.find((c) => c.id === first);
      if (chosen) this.openAudit(chosen);
      else if (first) this.openAudit({ id: first, state: { data: { name: 'This contact' } } } as CoordinationContact);
    } catch (e) {
      if (g !== this.generation) return;
      if (e instanceof ApiError && e.status === 401) this.error.set(describeError(e));
      this.typedAudit.set(true);
    } finally {
      if (g === this.generation) this.auditListed.set(true);
    }
  }
  findContacts() {
    this.auditContact.set(null);
    this.auditListed.set(false);
    void this.listForAudit();
  }
  /** Shows one contact's history: who did what, their role then, when, and what changed. */
  openAudit(c: Pick<CoordinationContact, 'id'> & { state: { data: { name: string } } }) {
    this.auditContact.set({ id: c.id, name: c.state.data.name });
    this.auditId.set(c.id);
    this.audit.set([]);
    this.history.set([]);
    this.auditNext.set(null);
    this.historyNext.set(null);
    void this.run(async (g) => {
      const [a, h] = await Promise.all([
        this.everyPage((cursor) => this.api.audit(c.id, cursor, this.controller?.signal, 50)),
        this.everyPage((cursor) => this.api.history(c.id, cursor, this.controller?.signal, 50)).catch(() => null),
      ]);
      if (g !== this.generation || this.auditContact()?.id !== c.id) return;
      this.audit.set(a.items);
      this.auditNext.set(a.next_cursor);
      if (h) {
        this.history.set(h.items);
        this.historyNext.set(h.next_cursor);
      }
    });
  }
  /**
   * Flow 4 (16 Dec 2026): the server lists a contact's audit and saved versions oldest first, 50 at a time, and every
   * read of the history adds an entry, so the newest edit soon sits on a later page. The history reads every page
   * (up to 20, 1,000 entries) before it shows, so the newest edit is on top without pressing Load more history.
   */
  private async everyPage<T>(read: (cursor?: string) => Promise<CoordinationPage<T>>): Promise<CoordinationPage<T>> {
    let page = await read();
    const items = [...page.items];
    for (let n = 1; page.next_cursor && n < 20; n++) {
      page = await read(page.next_cursor);
      items.push(...page.items);
    }
    return { ...page, items };
  }
  /** Flow 4: Put back is offered to someone who can change contacts and their staff-only details. */
  readonly canPutBack = computed(() => {
    const c = this.context();
    return !!c && (c.super_admin || (c.actions.includes('Edit coordination contacts') && c.actions.includes('View coordination private')));
  });
  /**
   * Flow 4 (17 Dec 2026): puts an edit's changed fields back to what they were, as a new edit (the history keeps both).
   * A field changed again since is left as it is now.
   */
  async putBack(e: { changes: FieldChange[] }) {
    const ac = this.auditContact();
    if (!ac) return;
    let done = '';
    await this.run(async (g) => {
      const c = await this.api.get(ac.id, this.controller?.signal);
      const data = structuredClone(c.state.data) as unknown as Record<string, unknown>;
      const back = e.changes.filter((ch) => JSON.stringify(data[ch.key] ?? null) === JSON.stringify(ch.to ?? null));
      if (g !== this.generation) return;
      if (!back.length) {
        this.notice.set('Nothing was put back: these details were changed again since.');
        return;
      }
      for (const ch of back) data[ch.key] = structuredClone(ch.from ?? null);
      await this.api.edit(c.id, {
        client_uuid: crypto.randomUUID(),
        expected_version: c.version,
        data: data as unknown as CoordinationData,
      });
      done = back.map((ch) => ch.label.replace(/ · staff only$/, '') + ' is “' + ch.before + '” again').join('. ') + '.';
    });
    if (done && this.auditContact()?.id === ac.id) {
      this.openAudit({ id: ac.id, state: { data: { name: ac.name } } });
      this.notice.set(done);
      this.toasts.success('Old value put back.');
    }
  }
  closeAudit() {
    this.auditContact.set(null);
    this.audit.set([]);
    this.history.set([]);
  }
  /** The typed fallback: a pasted contact link works as well as its ID. */
  openTyped() {
    const raw = this.auditId().trim(),
      id = raw.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0] ?? raw;
    if (id) this.openAudit({ id, state: { data: { name: 'This contact' } } });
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
    this.namesTried.set(true);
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
          : more
            ? this.api.audit(id, this.auditNext() ?? undefined, this.controller?.signal, 50)
            : this.everyPage((cursor) => this.api.audit(id, cursor, this.controller?.signal, 50)),
        more && !this.historyNext()
          ? null
          : more
            ? this.api.history(id, this.historyNext() ?? undefined, this.controller?.signal, 50)
            : this.everyPage((cursor) => this.api.history(id, cursor, this.controller?.signal, 50)),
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
    const names = this.allNames();
    this.draft.update((d) => {
      const next = { ...d, [key]: ['phone', 'website', 'public_location'].includes(key) ? value || null : value };
      // Flow 4 (17 Dec 2026): the Organization follows the Office unless someone typed their own.
      if (key === 'office_id' && (!d.organization.trim() || d.organization === names.get(d.office_id)) && names.get(value))
        next.organization = names.get(value)!;
      return next;
    });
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
        this.notice.set('Contacts area saved. What they can do with those contacts still comes from their role.');
        this.toasts.success('Contacts area saved.');
      }
    });
  }
  loadAudit(more = false) {
    const id = this.auditContact()?.id ?? this.auditId().trim();
    if (!id) return;
    void this.run(async (g) => {
      const p = await this.api.audit(id, more ? (this.auditNext() ?? undefined) : undefined, this.controller?.signal);
      if (g === this.generation && id === (this.auditContact()?.id ?? this.auditId().trim())) {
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
