import { PlainRecord } from '../plain-record';
import { DidNote } from '../../core/did-note';
import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { opensFromPerson } from '../../core/guards';
import { ApiError, badRecordId, describeError, isStaleWrite } from '../../core/api-client';
import { keepTyped } from '../../core/keep-typed';
import { tabByKey } from '../../core/nav';
import { plainKey } from '../../core/plain-words';
import { searchWhenIdle } from '../../core/search-as-you-type';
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
  emptyCoordinationScope,
  emptyCoordinationData,
  noDirectoryScope,
  directoryScopeLine,
  scopeWords,
  NO_DIRECTORY_SCOPE,
  disasterChoices,
  disasterCounts,
  notMarkedForDisaster,
  waitsForApp,
} from '../../core/coordination-api';

import { DialogKeys } from '../dialog';
import { revealRefusals } from '../reveal-alert';
import { NotHere } from '../not-here';
import { ContactTimeline } from './contact-timeline';
import { printSheet } from '../../core/print';
import { localPhone } from '../../core/phone';
import { Clock } from '../../core/clock';
import { dateTime, dayTime, fmtDate, fromManilaInput, manilaDay, shownFrom } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { Icon, ROW_FILTER_CSS } from '../../core/ui';
import {
  CONTACT_FIELD_LABELS,
  CONTACT_MAX,
  FALLBACK_CHOICES,
  GOOD_FOR,
  GROUP_ICONS,
  LINE_DAYS,
  LINE_LABELS,
  SOURCE_CHOICES,
  SourcePick,
  TAKE_OUT_REASONS,
  FieldChange,
  sourceLabel,
  sourcePick,
  sourceRoom,
} from '../../core/coordination-words';
import { BackLink } from '../back-link';
import { OfficeAccessApi, readsDirectory, readsSakuna } from '../../core/office-access-api';
import { contactActionWords } from '../../core/contacts-access';
import { textHas } from '../../core/text-match';
import { ServerClock } from '../../core/server-clock';
import { PageFrame } from '../page-frame';
import { Pager, pageOf } from '../pager';
import { BoardTabs } from '../board/board-kit';
import { groupChips } from '../board/sakuna-chips';
import { PhoneFrame } from '../board/phone-frame';
type Extra = 'website' | 'public_location' | 'private_note' | 'private_location';
type DirFilter = 'all' | 'app' | 'staff' | 'due';
const DAY = 86_400_000;
/** The directory is read 50 contacts at a time, up to 1,000; Load more contacts reads on. */
const DIRECTORY_READS = 20;
/** Codes that mean the contact is outside what this person may open (403s from the directory's scope checks). */
const OUTSIDE = ['DIRECTORY_OBJECT_SCOPE', 'DIRECTORY_OFFICE_SCOPE'];
const CHECKED_LATER = 'Checked on can’t be later than today. Choose the day the number was checked.';
/** WA1 (25 Dec 2026): who puts a contact in the app when this person may not. */
const PUTS_IN = 'the MDRRMO head, or someone else who can put contacts in the app,';
/** The box a refusal is about (X1, I18, 25 Dec 2026): it turns red and stays open, so the value can be corrected and saved. */
const REFUSED_BOX: Partial<Record<string, keyof CoordinationData>> = {
  DIRECTORY_CHANNEL_CONFLICT: 'phone',
  DIRECTORY_LEGACY_ADOPTION_REQUIRED: 'phone',
  DIRECTORY_PHONE_UNSAFE: 'phone',
  DIRECTORY_WEBSITE_UNSAFE: 'website',
  DIRECTORY_SOURCE_NOT_CURRENT: 'source_checked_at',
  DIRECTORY_SOURCE_WINDOW: 'source_checked_at',
};
@Component({
  selector: 'app-coordination-live',
  imports: [
    DialogKeys,
    DidNote,
    BackLink,
    PlainRecord,
    FormsModule,
    RouterLink,
    NotHere,
    ContactTimeline,
    Icon,
    PageFrame,
    BoardTabs,
    PhoneFrame,
    Pager,
  ],
  templateUrl: './coordination-live.html',
  styleUrls: ['../vulnerability.css', '../centres.css', './coordination-live.css', './coordination-record.css'],
  styles: [ROW_FILTER_CSS, 'pre{white-space:pre-wrap;overflow-wrap:anywhere} input,textarea,select{max-width:100%} .stack{min-width:0}'],
})
export class LiveCoordinationPage {
  /** QA9-02: tab names, sub-function names and keys in plain words. */
  readonly w = plainKey;
  readonly when = dateTime;
  readonly fmtDate = fmtDate;
  /** Section 33 (owner, 18 Dec 2026): the contact as one page of chips, ticks and dropdowns, and the directory as tiles that filter. */
  readonly sourceChoices = SOURCE_CHOICES;
  readonly fallbackChoices = FALLBACK_CHOICES;
  readonly goodForChoices = GOOD_FOR;
  readonly lineLabels = LINE_LABELS;
  readonly lineDays = LINE_DAYS;
  readonly lineValues: readonly CoordinationAvailability['value'][] = ['unknown', 'reported_available', 'reported_unavailable'];
  readonly reasons = TAKE_OUT_REASONS;
  readonly groupIcons = GROUP_ICONS;
  /** Flow 4 (16 Dec 2026): without "See private details" the server blanks these; they read as hidden, not empty. */
  hiddenPrivate(k: 'private_location' | 'source_evidence' | 'private_note') {
    const c = this.context();
    return !!c && !c.super_admin && !c.actions.includes('View coordination private') && !String(this.draft()[k] ?? '').trim();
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
  private readonly serverClock = inject(ServerClock);
  private route = inject(ActivatedRoute);
  private destroy = inject(DestroyRef);
  readonly view = this.route.snapshot.data['view'] as 'directory' | 'verify' | 'matrix' | 'audit';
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
  /** The search the list was read with: words typed since and not searched yet are not in it. */
  private readonly searched = signal('');
  /** P3-7 (26 Dec 2026): when the list was read; '' until it was: no count and no "no contacts" is claimed before that. */
  readonly listAt = signal('');
  /** The last list read whole and without words, and when: words the server can't be asked for are looked up in it. */
  private whole: { rows: CoordinationContact[]; at: string } | null = null;
  /** Live run X6 (25 Dec 2026): the list follows what is typed, after a short pause; Enter is not needed. */
  protected readonly searchBox = searchWhenIdle(
    () => this.busy(),
    () => {
      if (!this.listAt() || this.search().trim() !== this.searched()) void this.refresh();
    },
  );
  readonly person = signal('');
  readonly auditId = signal('');
  /** "I checked this number against its source today": Verify again needs it, and any change to the contact clears it. */
  readonly attested = signal(false);
  /** The reason sent when the contact is taken out of the app or loses Verified. */
  readonly reason = signal('');
  readonly scopeKeys = ['office_ids', 'barangay_ids', 'event_ids', 'centre_ids'] as const;
  /** FE-40: a person with directory actions but no directory scope sees no contact and cannot add one (the server's DIRECTORY_OBJECT_SCOPE), so the page says why instead of "No contacts match". */
  readonly noScope = computed(() => noDirectoryScope(this.context()));
  readonly noScopeNote = NO_DIRECTORY_SCOPE;
  readonly history = signal<CoordinationHistory[]>([]);
  readonly historyNext = signal<string | null>(null);
  /** Where the number came from: the Source choice, the typed source for Other, and the link. */
  readonly source = signal<SourcePick>({ key: 'lgu', other: '', link: '' });
  /** Organization: "Same as the office" ticked off (true) or on (false) this visit; null reads it from the saved contact. */
  readonly ownOrganization = signal<boolean | null>(null);
  /** Covers: Some barangays is picked (the barangays stay empty until one is ticked). */
  readonly someBarangays = signal(false);
  readonly barangayOpen = signal(false);
  readonly barangayFind = signal('');
  /** The closed "+" extras opened this visit; one with a value is always open. */
  readonly extras = signal<ReadonlySet<Extra>>(new Set());
  /** History: one row until Show. */
  readonly historyOpen = signal(false);
  /** Take this contact out: the pop-up, what it does, why. */
  readonly takeOut = signal<{ kind: 'withdraw' | 'revoke'; why: string; other: string } | null>(null);
  /** Directory: the tile and the service chip that filter the loaded contacts. */
  readonly filter = signal<DirFilter>('all');
  readonly service = signal<CoordinationData['group'] | ''>('');
  /**
   * Directory: the disaster a contact is marked for ("Also for a disaster"), or '' for every contact (test matrix E6.1,
   * FI-55). A link with `?event=` opens the list narrowed to that disaster.
   */
  readonly disaster = signal('');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly router = inject(Router);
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
  protected readonly contactBox = searchWhenIdle(
    () => false,
    () => this.findContacts(),
  );
  readonly contactResults = signal<CoordinationContact[]>([]);
  readonly auditContact = signal<{ id: string; name: string } | null>(null);
  readonly typedAudit = signal(false);
  readonly auditListed = signal(false);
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
  readonly arrayFields = ['barangay_ids', 'event_ids', 'centre_ids'] as const;
  readonly groups = ['MDRRMO', 'Responder', 'PNP', 'BFP', 'Hospital', 'Agency'] as const;
  private generation = 0;
  private controller?: AbortController;
  private pending: { fingerprint: string; uuid: string } | null = null;
  constructor() {
    // A3 (25 Dec 2026): a clash is said by its card, high above the button that was pressed, so it is brought into view too.
    revealRefusals(() => (this.refused() ? '' : this.error() || (this.conflict() ? 'clash' : '')));
    effect(() => {
      const actor = JSON.stringify([this.access.current(), this.access.signedIn(), this.access.viewingAs(), this.id]);
      untracked(() => {
        void actor;
        this.reset();
        void this.initial();
      });
    });
    // Another choice starts the table on its first page.
    effect(() => {
      this.filter();
      this.service();
      this.disaster();
      untracked(() => this.dirPage.set(0));
    });
    this.destroy.onDestroy(() => {
      this.generation++;
      this.controller?.abort();
    });
  }
  private reset() {
    this.generation++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.filter.set('all');
    this.service.set('');
    this.disaster.set(this.route.snapshot.queryParamMap?.get('event') ?? '');
    this.newBaseline = '';
    this.history.set([]);
    this.historyNext.set(null);
    this.busy.set(false);
    this.context.set(null);
    this.ownScope.set(null);
    this.rows.set([]);
    this.listAt.set('');
    this.whole = null;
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
    this.readDone.set(false);
    this.failCode.set('');
    this.failText.set('');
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
    this.refused.set(null);
    this.clearActionInputs();
  }
  private async run(task: (generation: number) => Promise<void>) {
    if (this.busy()) return;
    const generation = this.generation;
    this.busy.set(true);
    this.error.set('');
    this.refused.set(null);
    try {
      await task(generation);
    } catch (e) {
      if (generation === this.generation) {
        this.error.set(describeError(e, CONTACT_FIELD_LABELS));
        // N13: an id the server can't read is a link that leads to no contact, like a 404.
        this.failCode.set(badRecordId(e) ? 'NOT_FOUND' : e instanceof ApiError ? e.code : '');
        this.failText.set(describeError(e));
        // X1 (25 Dec 2026): only a newer saved version is a clash. A number another contact has, or a check that has run
        // out, is about one box: that box turns red and everything typed stays open to correct and save.
        if (isStaleWrite(e)) {
          this.conflict.set(true);
          // The card says it; "Reload it and try again" above it would tell people to throw their typing away.
          if (this.view === 'verify') this.error.set('');
        }
        const box = e instanceof ApiError && this.view === 'verify' ? REFUSED_BOX[e.code] : undefined;
        if (box) this.goToRefused(box);
        if (e instanceof ApiError && e.status === 401) this.ownScope.set(null);
        if (e instanceof ApiError && [401, 403].includes(e.status)) {
          this.contact.set(null);
          this.rows.set([]);
          this.listAt.set('');
          this.whole = null;
          this.audit.set([]);
          this.context.set(null);
          this.assignment.set(null);
          this.latest.set(null);
          this.latestAssignment.set(null);
          this.draft.set(emptyCoordinationData());
          this.history.set([]);
          this.clearActionInputs();
        }
      }
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }
  private async initial() {
    await this.run(async (g) => {
      if (this.view === 'matrix' || this.view === 'audit') return;
      const context = await this.api.context(this.controller?.signal);
      if (g !== this.generation) return;
      this.context.set(context);
      this.ownScope.set(context);
      this.offices.set(context.choices?.offices ?? []);
      this.events.set(context.choices?.events ?? []);
      if (this.view === 'directory') {
        await this.readDirectory(g);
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
      // Put back needs to know what this person may change; a refusal only hides the button. Only someone who may open
      // the Coordination directory is asked (the server refuses anyone else, live test 19 Dec 2026), and can't put back
      // without it; anyone else gets the office names from a list they can read.
      const g = this.generation;
      const me = this.access.current();
      if (readsDirectory(me))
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
      else
        void Promise.resolve()
          .then(() => this.injector.get(OfficeAccessApi).officeChoices(me, this.controller?.signal))
          .then((list) => {
            if (g === this.generation) this.offices.set(list);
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
    const now = new Date(this.serverClock.now());
    const until = new Date(now);
    until.setMonth(until.getMonth() + 6);
    // Section 33: the Source starts at LGU website and the line that does not answer at Call 911; both can be changed.
    const label = sourceLabel({ key: 'lgu', other: '', link: '' });
    this.draft.update((d) => ({
      ...d,
      source_checked_at: d.source_checked_at || now.toISOString(),
      source_expires_at: d.source_expires_at || until.toISOString(),
      public_source_label: d.public_source_label || label,
      source_evidence: d.source_evidence || label,
      fallback: d.fallback || FALLBACK_CHOICES[0].says,
    }));
    this.formFromDraft();
    this.newBaseline = JSON.stringify(this.draft());
  }
  /**
   * Directory access: office and event names from the context's choices (every one, for the Super Admin), else from
   * the office-access lists that anyone with View on Permissions can read. A list that can't be read stays typed.
   */
  private async readChoices() {
    const g = this.generation;
    const me = this.access.current();
    // Live test (19 Dec 2026): a read the server would refuse this person is not sent. The context needs Sakuna ›
    // Coordination directory with View; without it the names come from the office-access lists, as on a refusal.
    const context = readsSakuna(me, 'Coordination directory', 'coordination-directory')
      ? await Promise.resolve()
          .then(() => this.api.context(this.controller?.signal))
          .catch(() => null)
      : null;
    if (g !== this.generation) return;
    if (context?.choices) {
      this.offices.set(context.choices.offices);
      this.events.set(context.choices.events);
      return;
    }
    const refs = await Promise.resolve()
      .then(() => this.injector.get(OfficeAccessApi).references(this.controller?.signal, me))
      .catch(() => null);
    if (g !== this.generation || !refs) return;
    this.offices.set(refs.offices.map((o) => ({ id: o.id, name: o.name })));
    this.events.set(refs.events.map((o) => ({ id: o.id, name: o.name })));
  }
  /** Directory access: the staff to choose from. A Super Admin's own access is not set here, so they are left out. */
  private async readStaff() {
    const g = this.generation;
    // The staff list is Access control › Admin users (the server checks that sub function): without it, the person's ID
    // is typed, as when the list is refused, and the list is not asked for (live test, 19 Dec 2026).
    const rows = canOpenSub(this.access.current(), 'access', 'admin-users')
      ? await Promise.resolve()
          .then(() => this.injector.get(OfficeAccessApi).staff(this.controller?.signal))
          .catch(() => null)
      : null;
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
  /** One person page (owner, 18 Dec 2026): opened from a person in Admin users, that person is never chosen again here. */
  readonly fromPerson = opensFromPerson(this.access, this.route.snapshot.queryParamMap?.get('person'));
  /**
   * Who sets a contacts area: the server takes it only from the Super Admin signed in as themselves (PUT
   * /staff/coordination-access, 403 SUPER_ADMIN_ONLY). Anyone else with View on Permissions sees the area, read only.
   */
  readonly mayAssign = computed(() => !!this.access.signedIn()?.superAdmin && !this.access.viewingAs());
  /** The contact's own page, where this person can open it (Sakuna › Coordination directory). */
  readonly canOpenContact = computed(() => canOpenSub(this.access.current(), 'sakuna', 'coordination-directory'));
  /** The way back to the person in Admin users, above the page. */
  readonly personBack = computed(() => {
    const p = this.chosenStaff();
    return this.fromPerson && p ? { label: p.name, link: '/access/admin-users', query: { person: p.id } } : null;
  });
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
    const g = this.generation,
      search = this.contactSearch(),
      // More was typed since: that search's own answer is the one to show.
      old = () => g !== this.generation || search !== this.contactSearch();
    const first = this.route.snapshot.queryParamMap?.get('contact');
    try {
      const page = await this.api.list({ search }, this.controller?.signal);
      if (old()) return;
      this.contactResults.set(page.items);
      const chosen = first && page.items.find((c) => c.id === first);
      if (chosen) this.openAudit(chosen);
      else if (first) this.openAudit({ id: first, state: { data: { name: 'This contact' } } } as CoordinationContact);
    } catch (e) {
      if (old()) return;
      if (e instanceof ApiError && e.status === 401) this.error.set(describeError(e));
      // A link from the Audit log names the contact already: its history is shown without the list (live test, 19 Dec
      // 2026). Pasting a link or ID is only for someone who came here without one.
      else if (first) {
        this.openAudit({ id: first, state: { data: { name: 'This contact' } } });
        return;
      }
      this.typedAudit.set(true);
    } finally {
      if (!old()) this.auditListed.set(true);
    }
  }
  findContacts() {
    this.auditContact.set(null);
    this.auditListed.set(false);
    void this.listForAudit();
  }
  /** Shows one contact's history: who did what, their role then, when, and what changed. */
  openAudit(c: Pick<CoordinationContact, 'id'> & { state: { data: { name: string } } }) {
    // Pressed right after the last letter: that search would bring the list back over this contact's history.
    this.contactBox.cancel();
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
    let done = '',
      gone = '';
    await this.run(async (g) => {
      const c = await this.api.get(ac.id, this.controller?.signal);
      const data = structuredClone(c.state.data) as unknown as Record<string, unknown>;
      const back = e.changes.filter((ch) => JSON.stringify(data[ch.key] ?? null) === JSON.stringify(ch.to ?? null));
      if (g !== this.generation) return;
      if (!back.length) {
        this.notice.set('Nothing was put back: these details were changed again since.');
        return;
      }
      // WA1 (25 Dec 2026): putting a value back is an edit, so a contact residents see leaves their app. Said first.
      if (
        c.publication_current &&
        !confirm(
          'Residents see this contact now. Putting the old value back takes it out of their app until it is verified and ' +
            'put in the app again. Put it back?',
        )
      )
        return;
      for (const ch of back) data[ch.key] = structuredClone(ch.from ?? null);
      await this.api.edit(c.id, {
        client_uuid: crypto.randomUUID(),
        expected_version: c.version,
        data: data as unknown as CoordinationData,
      });
      done = back.map((ch) => ch.label.replace(/ · staff only$/, '') + ' is “' + ch.before + '” again').join('. ') + '.';
      const now: CoordinationContact = {
        ...c,
        verification_current: false,
        publication_current: false,
        state: { ...c.state, data: data as unknown as CoordinationData },
      };
      if (c.publication_current) gone = ' It is out of the residents’ app now. ' + this.nextToApp(now);
    });
    if (done && this.auditContact()?.id === ac.id) {
      this.openAudit({ id: ac.id, state: { data: { name: ac.name } } });
      this.notice.set(gone ? 'Saved. ' + (done + gone).trim() : done);
      this.toasts.success('Old value put back.' + (gone ? ' Out of the app until it is verified again.' : ''));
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
  /** History: one row until Show; the first Show reads the contact's audit and saved versions (each read is a history line). */
  toggleHistory() {
    const open = !this.historyOpen();
    this.historyOpen.set(open);
    const id = this.contact()?.id;
    if (open && id && this.timelineFor !== id && this.allowed('Audit')) this.loadTimeline();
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
    this.attested.set(false);
    this.takeOut.set(null);
  }
  private apply(c: CoordinationContact) {
    this.history.set([]);
    this.historyNext.set(null);
    this.audit.set([]);
    this.auditNext.set(null);
    this.timelineFor = null;
    this.contact.set(c);
    this.draft.set(structuredClone(c.state.data));
    this.formFromDraft();
    this.latest.set(null);
    this.conflict.set(false);
    this.refused.set(null);
    this.clearActionInputs();
    this.pending = null;
  }
  /** The box the last refusal was about: red, with the reason under it, until it is changed. */
  readonly refused = signal<keyof CoordinationData | null>(null);
  /** The same for a value the page itself can tell is wrong. */
  private refuseBox(box: keyof CoordinationData, why: string) {
    this.error.set(why);
    this.goToRefused(box);
  }
  /** Marks the box and goes to it once the form is open again. */
  private goToRefused(box: keyof CoordinationData) {
    this.refused.set(box);
    const name = box === 'source_checked_at' ? 'checked_on' : box;
    if (box === 'website') this.extras.update((s) => new Set([...s, 'website' as const]));
    afterNextRender(
      () => {
        const el = this.host.nativeElement.querySelector<HTMLElement>(`[name="${name}"]`);
        el?.scrollIntoView?.({ block: 'center' });
        el?.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }
  /** The page's choices read back from the saved contact: Source and link, Same as the office, Covers. */
  private formFromDraft() {
    const d = this.draft();
    this.source.set(sourcePick(d.public_source_label));
    this.ownOrganization.set(null);
    this.someBarangays.set(d.barangay_ids.length > 0);
    this.barangayOpen.set(false);
    this.barangayFind.set('');
    this.extras.set(new Set());
  }
  /** Any change to the contact clears "I checked this number…": the check was of the saved contact. */
  private change(patch: Partial<CoordinationData>) {
    const refused = this.refused();
    if (refused && refused in patch) {
      this.refused.set(null);
      this.error.set('');
    }
    this.draft.update((d) => ({ ...d, ...patch }));
    this.attested.set(false);
  }
  setChoice<K extends 'group' | 'visibility'>(key: K, value: CoordinationData[K]) {
    this.change({ [key]: value } as Partial<CoordinationData>);
  }
  setField(
    key: 'name' | 'organization' | 'office_id' | 'phone' | 'website' | 'public_location' | 'private_location' | 'private_note',
    value: string,
  ) {
    const d = this.draft(),
      names = this.allNames(),
      patch: Partial<CoordinationData> = { [key]: ['phone', 'website', 'public_location'].includes(key) ? value || null : value };
    // Flow 4 (17 Dec 2026): the Organization follows the Office while "Same as the office" is ticked.
    if (key === 'office_id' && (!this.typedOrganization() || !d.organization.trim()) && names.get(value))
      patch.organization = names.get(value)!;
    this.change(patch);
  }
  /** The office's name, for "Same as the office"; empty while the office names are not read. */
  readonly officeName = computed(() => this.allNames().get(this.draft().office_id) ?? '');
  /** The Organization is typed: "Same as the office" is off, or the saved one is not the office's name. */
  readonly typedOrganization = computed(() => {
    const own = this.ownOrganization(),
      org = this.draft().organization.trim();
    return own ?? (!!org && org !== this.officeName());
  });
  sameAsOffice(on: boolean) {
    this.ownOrganization.set(!on);
    if (on && this.officeName()) this.change({ organization: this.officeName() });
  }
  /** Covers: the whole municipality (no barangay) or the barangays ticked in the dropdown. */
  setCovers(some: boolean) {
    this.someBarangays.set(some);
    this.barangayOpen.set(some);
    if (!some && this.draft().barangay_ids.length) this.change({ barangay_ids: [] });
  }
  readonly barangayMatches = computed(() => this.barangayOptions().filter((o) => textHas(this.label(o), this.barangayFind())));
  /** "2 barangays", "Tawad", or "Choose barangays". */
  readonly barangayLine = computed(() => {
    const ids = this.draft().barangay_ids,
      names = this.allNames();
    if (!ids.length) return 'Choose barangays';
    return ids.length === 1 ? (names.get(ids[0]) ?? '1 barangay') : ids.length + ' barangays';
  });
  closeBarangays(e: FocusEvent) {
    const box = (e.currentTarget as HTMLElement | null) ?? null;
    if (box && e.relatedTarget instanceof Node && box.contains(e.relatedTarget)) return;
    this.barangayOpen.set(false);
  }
  /** A "+" extra is open when it has a value or was opened this visit. */
  shows(x: Extra) {
    return this.extras().has(x) || !!String(this.draft()[x] ?? '').trim();
  }
  openExtra(x: Extra) {
    this.extras.update((s) => new Set([...s, x]));
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>(`[name="${x}"]`)?.focus());
  }
  /** Where the number came from: the choice and the link write the label residents see and the staff-only evidence. */
  setSource(patch: Partial<SourcePick>) {
    const p = { ...this.source(), ...patch };
    this.source.set(p);
    const label = sourceLabel(p);
    this.change({ public_source_label: label, source_evidence: label });
  }
  /** The most each box takes, as the server does. */
  readonly max = CONTACT_MAX;
  readonly sourceMax = (box: 'link' | 'other') => sourceRoom(this.source(), box);
  /** Checked on is a day (Manila); the same day keeps the saved time. Good for keeps its length. */
  readonly checkedDay = computed(() => manilaDay(this.draft().source_checked_at));
  private readonly clock = inject(Clock);
  readonly today = this.clock.today;
  setCheckedOn(day: string) {
    if (!day || day === this.checkedDay()) return;
    const at = fromManilaInput(day + 'T00:00');
    if (!at) return;
    const months = this.goodFor() || 6;
    this.change({ source_checked_at: at, source_expires_at: this.addMonths(at, months) });
    // I18 (25 Dec 2026): a typed day can still be past the calendar's last one; the server refuses it only at Verify.
    if (this.checkedLater()) {
      this.error.set(CHECKED_LATER);
      this.refused.set('source_checked_at');
    }
  }
  private checkedLater() {
    return this.checkedDay() > manilaDay(this.serverClock.now());
  }
  /** Good for: 6, 12 or 24 months after Checked on; 0 when the saved dates are some other length. */
  readonly goodFor = computed(() => {
    const d = this.draft();
    const from = Date.parse(d.source_checked_at),
      to = Date.parse(d.source_expires_at);
    if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
    // Up to 3 days: contacts saved before 25 Dec 2026 counted the months on the UTC day (R12).
    return GOOD_FOR.find((g) => Math.abs(Date.parse(this.addMonths(d.source_checked_at, g.months)) - to) <= 3 * DAY)?.months ?? 0;
  });
  setGoodFor(months: number) {
    const at = this.draft().source_checked_at || new Date(this.serverClock.now()).toISOString();
    this.change({ source_checked_at: at, source_expires_at: this.addMonths(at, months) });
  }
  /**
   * Edge check R12 (25 Dec 2026): months on the Manila calendar. Midnight in Milagros is still the day before in UTC, so
   * "checked 1 Dec, good for 6 months" ended on 31 May. A month without that day ends on its last one.
   */
  private addMonths(iso: string, months: number) {
    const at = Date.parse(iso) + 8 * 3600_000;
    if (!Number.isFinite(at)) return '';
    const t = new Date(at),
      day = t.getUTCDate();
    t.setUTCDate(1);
    t.setUTCMonth(t.getUTCMonth() + months);
    t.setUTCDate(Math.min(day, new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate()));
    return new Date(t.getTime() - 8 * 3600_000).toISOString();
  }
  /** If the line does not answer: one of the two choices, or the saved words when they are neither. */
  readonly fallbackKey = computed(
    () => FALLBACK_CHOICES.find((f) => f.says === this.draft().fallback)?.key ?? (this.draft().fallback ? 'keep' : ''),
  );
  setFallback(key: string) {
    const f = FALLBACK_CHOICES.find((c) => c.key === key);
    if (f) this.change({ fallback: f.says });
  }
  /** The three steps of Check and publish. */
  readonly steps = computed(() => {
    const c = this.contact();
    if (!c) return [];
    const v = c.state.verification,
      d = c.state.data;
    return [
      { label: 'Saved', done: true, line: this.when(c.updated_at) || 'Saved' },
      {
        label: 'Verified',
        done: c.verification_current,
        line:
          c.verification_current && v ? 'Until ' + fmtDate(v.expires_at) : c.state.revoked_at ? 'Taken back' : v ? 'Ran out' : 'Not yet',
      },
      {
        label: 'In the app',
        done: c.publication_current,
        line: c.publication_current ? 'Residents can call it' : d.visibility === 'internal' ? 'Staff only' : 'Not yet',
      },
    ];
  });
  /** Publish is its own step, as before: Verify again never puts the contact in the app by itself. */
  readonly canPublish = computed(() => {
    const c = this.contact();
    return !!c && c.verification_current && !c.publication_current && c.state.data.visibility === 'public' && this.allowed('Publish');
  });
  /**
   * WA1 (25 Dec 2026): any change to a contact, and checking its number again, takes it out of the residents' app at once,
   * and nothing said so: on a typhoon night the hospital's number was tidied up and stayed out until morning. Said beside
   * the button before it is pressed, while residents see the contact.
   */
  readonly saveWarning = computed(() => {
    const c = this.contact();
    if (!c?.publication_current || !this.allowed('Edit') || !this.dirty()) return '';
    if (this.draft().visibility === 'internal') return 'Residents see this contact now. Once this is saved, only staff see it.';
    const verify = this.allowed('Verify'),
      publish = this.allowed('Publish');
    const then =
      verify && publish
        ? 'You can do both here once it is saved.'
        : verify
          ? 'You can verify it here. Then ' + PUTS_IN + ' puts it back.'
          : 'Someone who can verify contacts checks it first. Then ' + (publish ? 'you can put it back here.' : PUTS_IN + ' puts it back.');
    return 'Residents see this contact now. Saving takes it out of their app until it is verified and put in the app again. ' + then;
  });
  readonly verifyWarning = computed(() => {
    if (!this.contact()?.publication_current || !this.allowed('Verify') || this.dirty()) return '';
    return (
      'Residents see this contact now. Verifying it again takes it out of their app until ' +
      (this.allowed('Publish') ? 'you press Put in the app.' : PUTS_IN + ' puts it back.')
    );
  });
  /** What is left to do before residents see a contact, and who does it; empty when nothing is, or it is for staff only. */
  private nextToApp(c: CoordinationContact): string {
    if (c.publication_current || c.state.revoked_at || c.state.data.visibility === 'internal') return '';
    const publish = this.allowed('Publish'),
      putIn = publish ? 'press Put in the app.' : PUTS_IN + ' puts it in the app.';
    if (!c.verification_current) {
      const check = this.allowed('Verify') ? 'check the number and press Verify.' : 'someone who can verify contacts checks it.';
      return 'Next: ' + check + ' Then ' + putIn;
    }
    // Not every one is in that list: waitsForApp leaves out a line reported not working.
    const listed = !publish && waitsForApp(c) ? ' It is in their “Waiting for me” list on the Sakuna overview.' : '';
    return 'Next: ' + putIn + listed;
  }
  /** Checked, and waiting for someone else to put it in the app: the page says who, also after a reload. */
  readonly waitsForOther = computed(() => {
    const c = this.contact();
    return c && !this.dirty() && !this.allowed('Publish') && waitsForApp(c) ? this.nextToApp(c) : '';
  });
  /** Line status: Working or Not working while the test call's 3 days last, else Not checked. */
  lineOf(c: Pick<CoordinationContact, 'state'>): CoordinationAvailability['value'] {
    const a = c.state.availability;
    const until = Date.parse(a?.expires_at ?? '');
    return a && a.value !== 'unknown' && Number.isFinite(until) && until > Date.now() ? a.value : 'unknown';
  }
  /** The saved contact has a number to call: only then can a test call mark its line (test matrix E6.4). */
  hasPhone(c: Pick<CoordinationContact, 'state'>) {
    return !!c.state.data.phone?.trim();
  }
  setLine(value: CoordinationAvailability['value']) {
    const c = this.contact();
    if (!c || this.dirty() || !this.allowed('Availability') || value === this.lineOf(c)) return;
    // E6.4: Working or Not working means someone called the number; a contact without one can only go back to Not checked.
    if (value !== 'unknown' && !this.hasPhone(c)) {
      this.error.set('A phone number is needed to test the line. Add one under Phone, then Save changes. Nothing was saved.');
      return;
    }
    // A minute back, by the server's clock, so it never reads as a check in the future.
    const now = this.serverClock.now() - 60_000;
    const availability: CoordinationAvailability =
      value === 'unknown'
        ? { value, source_evidence: '', checked_at: null, expires_at: null }
        : {
            value,
            source_evidence:
              value === 'reported_available' ? 'Test call by staff: the line answered.' : 'Test call by staff: the line did not answer.',
            checked_at: new Date(now).toISOString(),
            expires_at: new Date(now + LINE_DAYS * DAY).toISOString(),
          };
    void this.write('availability', availability, (key) => this.api.availability(c.id, { ...key, availability }));
  }
  /** "Take out of the app…" is offered when the contact is in the app (Publish) or verified (Revoke). */
  readonly takeOutKinds = computed(() => {
    const c = this.contact();
    if (!c) return [] as ('withdraw' | 'revoke')[];
    return [
      ...(this.allowed('Publish') && c.publication_current ? (['withdraw'] as const) : []),
      ...(this.allowed('Revoke') && !!c.state.verification && !c.state.revoked_at ? (['revoke'] as const) : []),
    ];
  });
  /** A3 (25 Dec 2026): the box is over the page, so what went wrong is said in it, never behind it. */
  readonly takingOut = computed(() => !!this.takeOut() && !!this.contact());
  openTakeOut() {
    const kinds = this.takeOutKinds();
    if (!kinds.length || this.dirty()) return;
    // Nothing is said in it yet: an older message is not about it.
    this.error.set('');
    this.refused.set(null);
    this.reason.set('');
    this.takeOut.set({ kind: kinds[0], why: TAKE_OUT_REASONS[0], other: '' });
  }
  /** Escape, Close, Cancel and a press beside the box: a choice or a reason made in it is asked about first. */
  closeTakeOut() {
    if (this.takeOutChanged() && !confirm('Close and discard the reason you chose?')) return;
    this.takeOut.set(null);
  }
  private takeOutChanged() {
    const t = this.takeOut();
    return !!t && (t.kind !== this.takeOutKinds()[0] || t.why !== TAKE_OUT_REASONS[0] || !!t.other.trim());
  }
  setTakeOut(patch: Partial<{ kind: 'withdraw' | 'revoke'; why: string; other: string }>) {
    const t = this.takeOut();
    if (t) this.takeOut.set({ ...t, ...patch });
  }
  readonly takeOutReason = computed(() => {
    const t = this.takeOut();
    return !t ? '' : t.why === 'Other' ? t.other.trim() : t.why;
  });
  async confirmTakeOut() {
    const t = this.takeOut();
    if (!t || !this.takeOutReason()) return;
    this.reason.set(this.takeOutReason());
    await this.suppress(t.kind);
    if (!this.error()) this.takeOut.set(null);
  }
  /** Directory: counts for the tiles, over the contacts loaded; "25+" while some are still not read. */
  readonly counts = computed(() => {
    const rows = this.rows();
    return {
      all: rows.length,
      app: rows.filter((c) => c.publication_current).length,
      staff: rows.filter((c) => c.state.data.visibility === 'internal').length,
      due: rows.filter((c) => this.due(c)).length,
    };
  });
  /** The table shows 25 contacts at a time. */
  readonly dirSize = 25;
  readonly dirPage = signal(0);
  readonly pageRows = computed(() => pageOf(this.shown(), this.dirPage(), this.dirSize).rows);
  /** Needs a check within 30 days: not verified, or its verification runs out within 30 days. */
  due(c: CoordinationContact) {
    const until = Date.parse(c.state.verification?.expires_at ?? '');
    return !c.verification_current || !Number.isFinite(until) || until - this.clock.now() <= 30 * DAY;
  }
  /** Directory: how many loaded contacts are marked for each disaster. */
  readonly taggedCounts = computed(() => disasterCounts(this.rows()));
  /**
   * Directory: the disasters to narrow the list to, from the same list as "Also for a disaster" on the contact page,
   * plus any a loaded contact is marked for and the one chosen (the Hotlines board uses the same list).
   */
  readonly disasterOptions = computed(() =>
    disasterChoices(
      this.context(),
      this.events(),
      [...this.taggedCounts().keys(), ...(this.disaster() ? [this.disaster()] : [])],
      this.allNames(),
    ),
  );
  /** The chosen disaster's name, for the empty-list line. */
  readonly disasterName = computed(() => {
    const id = this.disaster();
    return id ? this.label(this.disasterOptions().find((o) => o.id === id) ?? { id, name: this.allNames().get(id) ?? '' }) : '';
  });
  /** A disaster no loaded contact is marked for: how to mark one (the same words as on the Hotlines board). */
  readonly notMarked = computed(() => notMarkedForDisaster(this.disasterName()));
  readonly shown = computed(() => {
    const f = this.filter(),
      g = this.service(),
      e = this.disaster();
    return this.rows().filter(
      (c) =>
        (!g || c.state.data.group === g) &&
        (!e || (c.state.data.event_ids ?? []).includes(e)) &&
        (f === 'all' ||
          (f === 'app' && c.publication_current) ||
          (f === 'staff' && c.state.data.visibility === 'internal') ||
          (f === 'due' && this.due(c))),
    );
  });
  /** Verified until: "2 Oct 2027 · 288 days", and how much of the check is left for the bar (0–100). */
  life(c: CoordinationContact) {
    const v = c.state.verification;
    if (!c.verification_current || !v) return { text: c.state.revoked_at ? 'Taken back' : v ? 'Ran out' : 'Not verified', left: 0 };
    const from = Date.parse(v.checked_at),
      to = Date.parse(v.expires_at),
      days = Math.max(0, Math.ceil((to - Date.now()) / DAY));
    const left = to > from ? Math.round(Math.min(1, Math.max(0, (to - Date.now()) / (to - from))) * 100) : 0;
    return { text: fmtDate(v.expires_at) + ' · ' + days + (days === 1 ? ' day' : ' days'), left };
  }
  appPill(c: CoordinationContact) {
    return c.publication_current
      ? { text: 'Shown', tone: 'green' }
      : c.state.data.visibility === 'internal'
        ? { text: 'Staff only', tone: 'slate' }
        : { text: 'Not shown', tone: 'gold' };
  }
  readonly tiles: readonly { key: DirFilter; label: string; icon: string }[] = [
    { key: 'all', label: 'All contacts', icon: 'phone' },
    { key: 'app', label: 'In the app', icon: 'eye' },
    { key: 'staff', label: 'Staff only', icon: 'lock' },
    { key: 'due', label: 'Check due in 30 days', icon: 'clock' },
  ];
  phoneText(c: CoordinationContact) {
    const d = c.state.data;
    return d.phone ? localPhone(d.phone) : (d.website ?? '');
  }
  /** The same in the parts a narrow column may break it at: a website after a slash or before a dot, never inside a word (look check, 25 Dec 2026). */
  phoneParts(c: CoordinationContact) {
    return this.phoneText(c).match(/\.?[^/.]+\/*|[/.]+/g) ?? [];
  }
  /*
   * The phone is a copy of the app's Public contact page (Milagros-Mobile contact_list_parts.dart ContactDetailCard,
   * 7d3d868). Proposal section 1 (Kim, 19 Dec 2026): the website is never written on a button; the app shows
   * "Open official website" instead, so a long address cannot run past it.
   */
  /** The office under the name, only when it differs from the name, as the app shows it. */
  readonly previewOffice = computed(() => {
    const d = this.draft();
    const office = d.organization.trim();
    return office && office !== (d.name || 'New contact') ? office : '';
  });
  /** The number as residents read it ("0963 226 0916"). */
  readonly previewNumber = computed(() => localPhone(this.draft().phone));
  /** The source as residents read it: the saved label, link included (the app shows public_source_label). */
  readonly previewSource = computed(() => {
    const d = this.draft();
    if (d.public_source_label.trim()) return d.public_source_label;
    return sourceLabel(this.source());
  });
  /** "Reported available" or "Reported unavailable" while the report is current; the app shows nothing otherwise. */
  readonly previewAvailability = computed(() => {
    const a = this.contact()?.state.availability;
    if (!a || a.value === 'unknown') return '';
    const now = Date.now(),
      from = Date.parse(a.checked_at ?? ''),
      to = Date.parse(a.expires_at ?? '');
    if (!(from <= now && to > now)) return '';
    return a.value === 'reported_available' ? 'Reported available' : 'Reported unavailable';
  });
  /** The card's one note: "We can’t be sure someone will answer." when there is a number, then the fallback. */
  readonly previewNote = computed(() => {
    const d = this.draft();
    return [d.phone ? 'We can’t be sure someone will answer.' : '', d.fallback.trim()].filter(Boolean).join(' ');
  });
  readonly phoneCaption = computed(() => {
    const c = this.contact();
    if (this.draft().visibility === 'internal') return 'Staff only: residents do not see this contact.';
    if (c?.publication_current && !this.dirty()) return 'In the app, as residents see it.';
    return 'How residents will see it once it is verified and in the app.';
  });
  open(c: CoordinationContact) {
    void this.router.navigate(['/sakuna/hotlines/verify', c.id]);
  }
  /** Barangays typed as IDs, when the barangay list could not be read. */
  setArray(key: (typeof this.arrayFields)[number], value: string) {
    this.change({ [key]: this.ids(value) } as Partial<CoordinationData>);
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
  dirty() {
    return !!this.contact() && JSON.stringify(this.contact()!.state.data) !== JSON.stringify(this.draft());
  }
  /** A new contact's boxes as the page filled them in (office, source dates, fallback): typing beyond these is unsaved. */
  private newBaseline = '';
  /** Typed and not saved (test matrix E6.3): a change to the saved contact, or anything typed into a new one. */
  unsaved() {
    if (this.view !== 'verify') return false;
    if (this.contact()) return this.dirty() || this.takeOutChanged();
    return this.id === 'new' && !this.receipt() && !!this.newBaseline && JSON.stringify(this.draft()) !== this.newBaseline;
  }
  /** Leaving with unsaved changes asks first (the route's canDeactivate, as on Add resident and Center teams). */
  leave(): boolean {
    if (!this.unsaved()) return true;
    const name = this.contact()?.state.data.name;
    return confirm(
      name
        ? 'Your changes to ' + name + ' aren’t saved. Leave this page and discard them?'
        : 'This new contact isn’t saved. Leave this page and discard it?',
    );
  }
  @HostListener('window:beforeunload', ['$event'])
  protected unload(e: BeforeUnloadEvent) {
    if (this.unsaved()) e.preventDefault();
  }
  async refresh(more = false) {
    if (this.busy()) return;
    await this.run((g) => this.readDirectory(g, more ? this.next() : null));
    // The contacts read before stay on the list, and the reason says from when they are.
    if (this.error()) this.error.update((why) => why + shownFrom(this.listAt()));
  }
  /**
   * Edge matrix O6 (25 Dec 2026): every contact is read, page after page, because the tiles count them: with the first 25
   * only, "Check due in 30 days" left out contacts whose check was running out. What is still not read is said ("25+").
   * P3-7 (26 Dec 2026): the same list read again stays whole until all of it is in, and when that fails. Contacts found
   * for other words don't stay under words that could not be searched: those are looked up in the last whole list, by
   * name and office as the server does, so a weak signal doesn't take the numbers away from someone who needs one now.
   */
  private async readDirectory(g: number, from: string | null = null) {
    const search = from ? this.searched() : this.search(),
      again = !from && !!this.listAt() && search.trim() === this.searched();
    let cursor = from,
      rows = from ? this.rows() : [];
    try {
      for (let n = 1; n <= DIRECTORY_READS; n++) {
        const page = await this.api.list({ search, limit: 50, cursor: cursor ?? undefined }, this.controller?.signal);
        if (g !== this.generation) return;
        const ids = new Set(rows.map((c) => c.id));
        rows = [...rows, ...page.items.filter((c) => !ids.has(c.id))];
        cursor = page.next_cursor;
        if (again && cursor && n < DIRECTORY_READS) continue;
        this.searched.set(search.trim());
        this.rows.set(rows);
        this.next.set(cursor);
        if (!from) this.listAt.set(new Date().toISOString());
        if (!cursor) {
          if (!search.trim()) this.whole = { rows, at: this.listAt() };
          return;
        }
      }
    } catch (e) {
      if (g === this.generation && !from && search.trim() !== this.searched()) {
        const kept = this.whole;
        this.rows.set(kept?.rows.filter((c) => textHas(c.state.data.name + ' ' + c.state.data.organization, search)) ?? []);
        this.next.set(null);
        this.listAt.set(kept?.at ?? '');
        if (kept) this.searched.set(search.trim());
      }
      throw e;
    }
  }
  private key(action: string, body: unknown) {
    const fingerprint = JSON.stringify([this.contact()?.id, action, this.contact()?.version, body]);
    if (this.pending?.fingerprint !== fingerprint) this.pending = { fingerprint, uuid: crypto.randomUUID() };
    return { client_uuid: this.pending.uuid, expected_version: this.contact()?.version ?? 0 };
  }
  /** What each write says when it is done. */
  private readonly doneWords: Record<string, string> = {
    save: 'Contact saved.',
    verify: 'Verified.',
    publish: 'In the app: residents can see it and call or open it.',
    withdraw: 'Taken out of the app.',
    revoke: 'Verified taken away.',
    availability: 'Line status saved.',
  };
  private write(
    action: string,
    body: unknown,
    request: (key: { client_uuid: string; expected_version: number }) => Promise<CoordinationReceipt>,
  ): Promise<void> {
    if (this.conflict()) return Promise.resolve();
    const key = this.key(action, body);
    // WA1 (25 Dec 2026): whether this takes the contact away from residents, read before it is sent.
    const wasIn = !!this.contact()?.publication_current,
      leaves = wasIn && (action === 'verify' || (action === 'save' && this.dirty())),
      staffOnly = this.draft().visibility === 'internal';
    return this.run(async (g) => {
      const receipt = await request(key);
      if (g !== this.generation) return;
      this.receipt.set(receipt);
      this.notice.set('Saved. Reading the contact again…');
      const out = !leaves
        ? ''
        : action === 'verify'
          ? ' Out of the app until it is put back.'
          : staffOnly
            ? ' Only staff see it now.'
            : ' Out of the app until it is verified and put back.';
      this.toasts.success((this.doneWords[action] ?? 'Contact saved.') + out);
      try {
        const current = await this.api.get(receipt.entity_id, this.controller?.signal);
        if (g === this.generation) {
          this.apply(current);
          const next = action === 'save' || action === 'verify' ? this.nextToApp(current) : '';
          this.notice.set(
            (action === 'verify' ? 'Saved as verified.' : 'Saved.') +
              (wasIn && !current.publication_current ? ' It is out of the residents’ app now.' : '') +
              ' ' +
              (next || 'This is the contact as it is now.'),
          );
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
  /** Save pressed with boxes empty: they turn red and one line names them (test matrix A10). */
  readonly tried = signal(false);
  private readonly missing = computed(() => {
    const d = this.draft();
    const all: [string, string, boolean][] = [
      ['name', 'Name', !d.name?.trim()],
      ['phone', 'Phone (or a website)', !d.phone?.trim() && !d.website?.trim()],
      ['office', 'Office in charge', !d.office_id],
      ['organization', 'Organization', !d.organization?.trim()],
      ['group', 'Service', !d.group],
    ];
    return all.filter((m) => m[2]);
  });
  readonly bad = computed<ReadonlySet<string>>(() => {
    const refused = this.refused();
    return new Set([...(this.tried() ? this.missing().map((m) => m[0]) : []), ...(refused ? [refused] : [])]);
  });
  save() {
    const data = structuredClone(this.draft()),
      c = this.contact();
    if (!c && this.id !== 'new') return Promise.resolve();
    const miss = this.missing();
    if (miss.length) {
      this.tried.set(true);
      this.error.set('Fill in the boxes in red: ' + miss.map((m) => m[1]).join(', ') + '. Nothing was saved.');
      return Promise.resolve();
    }
    this.tried.set(false);
    if (this.checkedLater()) {
      this.refuseBox('source_checked_at', CHECKED_LATER);
      return Promise.resolve();
    }
    return this.write('save', data, (key) =>
      c ? this.api.edit(c.id, { ...key, data }) : this.api.create({ client_uuid: key.client_uuid, data }),
    );
  }
  /**
   * Verify again: the saved source, checked now (never before Checked on), good until the source's own Good for date.
   * The server takes Verified away from a contact whose source has run out, and says so.
   */
  verify() {
    const c = this.contact();
    if (!c || this.dirty() || !this.attested()) return Promise.resolve();
    const d = c.state.data,
      from = Date.parse(d.source_checked_at),
      now = this.serverClock.now() - 60_000;
    // I18: a source that has run out, or was "checked" after today, is refused here in words that say what to change.
    const until = Date.parse(d.source_expires_at);
    if (this.checkedLater() || (Number.isFinite(until) && until <= this.serverClock.now())) {
      this.refuseBox(
        'source_checked_at',
        this.checkedLater()
          ? CHECKED_LATER
          : 'The last check of this number ran out on ' +
              fmtDate(d.source_expires_at) +
              '. Check the number again, set Checked on to that day and save. Then verify it.',
      );
      return Promise.resolve();
    }
    const body = {
      attested: true as const,
      evidence: ('Checked against the source: ' + (d.public_source_label || 'the saved source')).slice(0, CONTACT_MAX.source),
      checked_at: new Date(Number.isFinite(from) ? Math.max(from, now) : now).toISOString(),
      expires_at: d.source_expires_at,
    };
    return this.write('verify', body, (key) => this.api.verify(c.id, { ...key, ...body }));
  }
  publish() {
    const c = this.contact();
    if (!c || this.dirty()) return Promise.resolve();
    return this.write('publish', {}, (key) => this.api.publish(c.id, key));
  }
  suppress(action: 'withdraw' | 'revoke') {
    const c = this.contact();
    if (!c || this.dirty()) return Promise.resolve();
    const reason = this.reason();
    return this.write(action, { reason }, (key) => this.api.suppress(c.id, action, { ...key, reason }));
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
  /**
   * I2 (25 Dec 2026): what this person changed, put on the contact as it is saved now. Boxes they left alone take the
   * other person's values, so Save changes undoes nobody's work. Nothing is saved until they press it.
   */
  keepMine() {
    const c = this.latest(),
      was = this.contact();
    if (!c || !was || this.busy()) return;
    const data = keepTyped(was.state.data, this.draft(), c.state.data),
      reason = this.reason(),
      takeOut = this.takeOut();
    this.apply(c);
    this.draft.set(data);
    this.formFromDraft();
    this.reason.set(reason);
    this.takeOut.set(takeOut);
    this.error.set('');
    this.notice.set(
      this.dirty()
        ? 'What you typed is kept on the latest saved contact. Check it, then press Save changes.'
        : 'This is the latest saved contact. Nothing was saved.',
    );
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
        this.notice.set(
          'Contacts area saved. What they can do with those contacts comes from their role and What they can do on their page.',
        );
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
  /**
   * FE-27: the contacts on the screen as an A4 list. Internal contacts are not public, so the sheet is confidential.
   * P3 (25 Dec 2026): the tile, service, disaster and search in use narrow the sheet as they do the screen, and are named on it.
   */
  print() {
    const filters = [
      this.filter() === 'all' ? '' : (this.tiles.find((t) => t.key === this.filter())?.label ?? ''),
      this.service() ? 'Service: ' + this.service() : '',
      this.disaster() ? 'Disaster: ' + this.disasterName() : '',
      this.searched() ? 'Search: ' + this.searched() : '',
    ].filter(Boolean);
    const rows = this.shown().map((c) => {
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
      empty: filters.length ? 'No contacts match these filters.' : 'No contacts to show.',
      lines: [
        filters.join(' · ') || 'All contacts',
        rows.length +
          (rows.length === 1 ? ' contact' : ' contacts') +
          (this.listAt() ? ', as of ' + dayTime(this.listAt()) : '') +
          (this.next() ? '. More contacts are not loaded: use Load more contacts first to print them too.' : ''),
      ],
      heads: ['Contact', 'Office', 'Service', 'Number or website', 'Shown to', 'Verification'],
      rows,
    });
  }
}
