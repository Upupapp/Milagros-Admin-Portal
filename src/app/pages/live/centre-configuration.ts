import { plainKey } from '../../core/plain-words';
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
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, FieldLabels, describeError } from '../../core/api-client';
import { loadApiSession } from '../../core/session';
import {
  CentreConfigurationApi,
  OContext,
  OCentre,
  OOffice,
  OView,
  OHistory,
  OReceipt,
  OInventory,
  OEFields,
  OEvidence,
  OPolicy,
  emptyOE,
  emptyOP,
  OPage,
  configurationReason,
  CHECKLIST,
  RESULTS,
  checklistText,
  readChecklist,
  resultOf,
} from '../../core/centre-configuration-api';
import { askSaved } from '../../core/check-save';
import { keepRows, keepTyped, sameBoxes } from '../../core/keep-typed';
import {
  CentreOriginalsApi,
  OriginalIntent,
  ORIGINAL_MAX_BYTES,
  originalDigest,
  originalMime,
  saidNo,
} from '../../core/centre-originals-api';
import { OTHER_UPLOAD_OPEN, UnfinishedUpload } from '../../core/unfinished-upload';
import { CentreReadinessApi, RView, approvalEndsNote } from '../../core/centre-readiness-api';
import { LiveConfigurationSummary } from './configuration-summary';
import { dateTime, fmtDate, fromManilaInput, manilaDay, manilaInput, timeOfDay } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { ServerClock } from '../../core/server-clock';
import { InfoTip } from '../info-tip';
type CommandKind = 'create' | 'inventory' | 'policy' | 'evidence' | 'submit' | 'withdraw' | 'rebind';
/** What the corner says when it isn't a plain save. */
const SETUP_TOLD: Partial<Record<CommandKind, string>> = {
  submit: 'Center setup sent for review.',
  withdraw: 'Center setup taken back from review.',
  rebind: 'Center setup linked to the new profile.',
};
/** `file`: one was picked for this evidence. It goes up after the save, so a save whose answer got lost left it unsent. */
type Pending = { uuid: string; kind: CommandKind | 'lookup'; centre_id: string; file?: true };
type FormKind = 'inventory' | 'evidence' | 'policy';
/** A box a part still needs: its key (for the red box), its label on the page, and how the Setup pop-up says it. */
type Gap = [key: string, label: string, phrase: string];
/** Both ways the server may point into the rooms: from the request (`/inventory/rooms/0/name`) or from the inventory. */
const inventoryLabels = (pairs: [string, string][]): FieldLabels =>
  Object.fromEntries(pairs.flatMap(([path, label]) => [['/inventory' + path, label] as const, [path, label] as const]));
/** The rooms form's labels, so a refused save names each box as the page does (test matrix D1.2, D1.4), never "Rooms people". */
const INVENTORY_LABELS = inventoryLabels([
  ['/zones/*/name', 'Zone name'],
  ['/zones/*/archived', 'Zone in use'],
  ['/rooms/*/name', 'Room name'],
  ['/rooms/*/zone_id', 'Zone'],
  ['/rooms/*/people', 'Limit'],
  ['/rooms/*/accessible', 'Accessible'],
  ['/rooms/*/restrictions', 'Restrictions'],
  ['/rooms/*/archived', 'Room in use'],
]);
/** The evidence form's labels by kind (test matrix D1.7–D1.9): "What this covers" or "Service", never "Fields subject". */
function evidenceLabels(kind: OEFields['kind']): FieldLabels {
  return {
    '/fields/subject': kind === 'service' ? 'Service' : 'What this covers',
    '/fields/claimed_assessor': 'Who assessed it',
    '/fields/qualification_source': 'Where their qualification is recorded',
    '/fields/status': kind === 'service' ? 'Service status' : 'Result',
    '/fields/room_id': 'Rooms covered',
    '/fields/limit': 'Usable limit (people)',
    '/fields/source': 'Where the evidence is',
    '/fields/source_revision': 'Version or date of the source',
    '/fields/effective': 'Takes effect',
    '/fields/expires': 'Expires',
    '/fields/finding': kind === 'capacity' ? 'Notes on the limit' : kind === 'service' ? 'What was found, and any limits' : 'Checks',
    '/fields/action': 'What needs to be done',
  };
}
const POLICY_LABELS: FieldLabels = {
  '/policy/source': 'Source',
  '/policy/source_revision': 'Version or date of the source',
  '/policy/context': 'Notes',
  '/policy/requirements': 'Draft rules',
  '/policy/separation': 'Who reviews',
  '/policy/effective': 'Takes effect',
  '/policy/expires': 'Expires',
  '/policy/proposed_roles': 'Roles that may approve',
  '/policy/proposed_approver_ids': 'People who may approve',
};
/** The evidence form as it was typed, held while the page can't show it. */
interface HeldEvidence {
  fields: OEFields;
  ticks: Record<string, boolean>;
  note: string;
  editing: OEvidence | null;
  pickDate: boolean;
  more: boolean;
  file: File | null;
  part: string;
}

@Component({
  selector: 'app-live-centre-configuration',
  imports: [DidNote, FormsModule, RouterLink, LiveConfigurationSummary, Icon, InfoTip],
  templateUrl: './centre-configuration.html',
  styleUrls: ['../centre-configuration.css', './centre-configuration.css'],
})
export class LiveCentreConfiguration {
  readonly reasonLabel = configurationReason;
  readonly w = plainKey;
  readonly when = dateTime;
  readonly time = timeOfDay;
  /** Date-and-time pickers show and take Manila time; the record keeps the instant (E2E 11 Dec 2026: no typed ISO times). */
  readonly localTime = (v: string | null | undefined) => (v ? manilaInput(v) : '');
  readonly fromLocal = (v: string) => (v ? fromManilaInput(v) : null);
  /** Test matrix D3.0: a facility tick changes the profile but not its name or address, so "When linked" and "Now" match. */
  sameSummary(r: OView) {
    return r.profile_snapshot.name === r.current_profile.name && r.profile_snapshot.address === r.current_profile.address;
  }
  /** A room's zone by name, from the record already read. */
  zoneName(r: OView, id: string) {
    return r.inventory.zones.find((z) => z.id === id)?.name ?? 'No zone';
  }
  centreName(id: string) {
    return this.centres().find((c) => c.id === id)?.name ?? 'not in your current list';
  }
  evidenceLabel(e: OEvidence) {
    return e.private?.subject || plainKey(e.kind) + ' evidence';
  }
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  readonly api = inject(CentreConfigurationApi);
  private originals = inject(CentreOriginalsApi);
  private unfinished = inject(UnfinishedUpload);
  private config = inject(API_CONFIG);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroy = inject(DestroyRef);
  /**
   * In the center page's Setup pop-up (owner, 15 Dec 2026) this runs embedded: the center and the part come from the pop-up,
   * and the picker bar, the section tabs and the overview are left out.
   */
  readonly centre = input('');
  readonly part = input('rooms');
  /** After each confirmed save, so the center page can read the setup and readiness again. */
  readonly saved = output<void>();
  /** In the pop-up: what a save ends (the readiness approval), as the center page read it (test matrix D2.11, D4.2). */
  readonly endsNote = input<string | null>(null);
  /**
   * In the pop-up: evidence the center's readiness says must be saved again for the current rooms (FI-26, live test D4.4:
   * one "Fix in Setup" opened a part where that item had no Save again, because only this page's own check marked it).
   */
  readonly redo = input<string[]>([]);
  /** In the pop-up: the evidence its "Fix in Setup" was for, brought into view and outlined. */
  readonly focus = input('');
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly injector = inject(Injector);
  private readonly readinessApi = inject(CentreReadinessApi);
  /** On the full page, the center's readiness, read for the same note; null when this person can't open readiness. */
  readonly readiness = signal<RView | null>(null);
  /**
   * L16 (25 Dec 2026): whether the center is approved and can take people is its readiness, not this setup. The page said
   * "Can't be approved yet" of every center, even an approved one with families inside. Null: not read, so nothing is said.
   */
  readonly standing = computed(() => {
    const r = this.readiness();
    if (!r) return null;
    const counts = r.basis?.counts ?? r.counter?.counts;
    return {
      approved: !!approvalEndsNote(r),
      receiving: r.applicability.available,
      present: counts?.present ?? null,
      reserved: counts?.reserved ?? null,
    };
  });
  /** The center's Readiness page, for those who can open it. */
  readonly opensReadiness = computed(() => {
    const p = this.access.current();
    return canOpenSub(p, 'sakuna', 'centre-readiness') && can(p, 'sakuna', 'Centre readiness', 'View');
  });
  readonly embedded = computed(() => !!this.centre());
  private readonly routeView = toSignal(this.route.paramMap.pipe(map((p) => p.get('view') ?? 'overview')), { initialValue: 'overview' });
  private readonly routeQuery = toSignal(this.route.queryParamMap.pipe(map((p) => p.get('centre') ?? '')), { initialValue: '' });
  /** N16: a part in the address that isn't one opens the Overview, never tabs with nothing marked over an empty page. */
  readonly view = computed(() => {
    if (this.embedded()) return this.part();
    const asked = this.routeView();
    return this.tabs.some(([key]) => key === asked) ? asked : 'overview';
  });
  readonly query = computed(() => this.centre() || this.routeQuery());
  readonly context = signal<OContext | null>(null);
  readonly centres = signal<OCentre[]>([]);
  readonly offices = signal<OOffice[]>([]);
  readonly selected = signal('');
  readonly record = signal<OView | null>(null);
  readonly latest = signal<OView | null>(null);
  readonly history = signal<OHistory[]>([]);
  readonly receipt = signal<OReceipt | null>(null);
  readonly pending = signal<Pending | null>(null);
  readonly invalidRef = signal(false);
  readonly busy = signal(false);
  readonly dirty = signal(false);
  readonly conflict = signal(false);
  readonly notice = signal('');
  readonly errors = signal<string[]>([]);
  readonly online = signal(typeof navigator === 'undefined' || navigator.onLine);
  readonly manual = signal('');
  readonly loadedActor = signal('');
  readonly chosen = computed(() => this.centres().find((c) => c.id === this.selected()) ?? null);
  readonly tabs = [
    ['overview', 'Overview'],
    ['rooms', 'Rooms and zones'],
    ['capacity', 'Capacity evidence'],
    ['assessment', 'Assessments'],
    ['service', 'Service gaps'],
    ['policy', 'Draft policy'],
    ['review', 'Review and history'],
  ];
  readonly services = [
    'Water supply',
    'Toilets & hygiene',
    'Medical station',
    'Generator power',
    'Food area',
    'Child-friendly space',
    'PWD-accessible zones',
    'Security post',
    'Relief distribution point',
  ];
  inventory: OInventory = { zones: [], rooms: [] };
  fields: OEFields = emptyOE();
  /** Evidence (owner, 15 Dec 2026): an assessment's result is picked and its checks ticked; one photo or PDF is attached. */
  readonly results = RESULTS;
  readonly checklist = CHECKLIST;
  ticks: Record<string, boolean> = {};
  note = '';
  /** The one file a new piece of evidence attaches after it is saved (the server keeps one per evidence). */
  readonly file = signal<File | null>(null);
  readonly fileError = signal('');
  readonly uploading = signal('');
  /** Takes effect starts as now; Change shows the picker. More details holds the source date and qualification. */
  pickDate = false;
  more = false;
  policy: OPolicy = emptyOP();
  roles = '';
  approvers = '';
  editing: OEvidence | null = null;
  private epoch = 0;
  private controller = new AbortController();
  private key = '';
  private identity = '';
  private scope = '';
  constructor() {
    effect(() => {
      const who = this.access.current();
      const as = this.access.viewingAs();
      if (!this.embedded()) this.routeView();
      this.query();
      untracked(() => {
        this.scope = JSON.stringify({ id: who.id, scope: who.scope, tabs: who.tabs, as, sid: loadApiSession()?.sessionId });
        void this.initialize();
      });
    });
    // FI-26: "Fix in Setup" for one piece of evidence brings that row into view once its part has been read.
    effect(() => {
      const id = this.focus(),
        r = this.record();
      this.part();
      if (!this.embedded() || !id || !r?.evidence.some((e) => e.id === id)) return;
      afterNextRender(
        () =>
          Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('[data-ev]'))
            .find((n) => n.dataset['ev'] === id)
            ?.scrollIntoView?.({ block: 'nearest' }),
        { injector: this.injector },
      );
    });
    // In the pop-up, changing part keeps the record and only resets the forms for that part.
    effect(() => {
      const part = this.part();
      untracked(() => {
        const r = this.record();
        if (this.embedded() && r && part) this.resetFrom(r);
      });
    });
    this.destroy.onDestroy(() => {
      this.epoch++;
      this.controller.abort();
      this.held = null;
      this.clearProtected();
      this.context.set(null);
      this.identity = '';
    });
  }
  actorMatches() {
    return (
      this.scope ===
        JSON.stringify({
          id: this.access.current().id,
          scope: this.access.current().scope,
          tabs: this.access.current().tabs,
          as: this.access.viewingAs(),
          sid: loadApiSession()?.sessionId,
        }) &&
      this.loadedActor() === this.access.current().id &&
      !this.access.viewingAs() &&
      this.identity !== ''
    );
  }
  can(action: string) {
    return this.actorMatches() && !!this.context()?.actions.includes(action);
  }
  writable(action: string, source = true) {
    return (
      (!['Record configuration evidence', 'Edit configuration policy'].includes(action) || this.record()?.private_fields === 'included') &&
      this.can(action) &&
      this.online() &&
      !this.busy() &&
      !this.pending() &&
      !this.invalidRef() &&
      !this.conflict() &&
      !!this.chosen() &&
      (!source || !this.record() || this.record()!.profile_matches)
    );
  }
  /** Something typed is not saved: on the screen, or held until the connection is back. */
  unsaved(): boolean {
    return this.dirty() || !!this.held;
  }
  @HostListener('window:beforeunload', ['$event']) beforeUnload(e: BeforeUnloadEvent) {
    if (this.unsaved()) {
      e.preventDefault();
      e.returnValue = '';
    }
  }
  /**
   * X5 (25 Dec 2026): a short Wi-Fi drop cleared the zones, rooms and limits being typed. They are no staff-only detail,
   * so they wait here, off the screen, and come back for the same person and center once the setup is read again.
   */
  private held: {
    scope: string;
    centre: string;
    version: number;
    base: OInventory;
    inventory: OInventory;
    evidence: HeldEvidence;
    was: OPolicy;
    policy: OPolicy;
    roles: string;
    approvers: string;
  } | null = null;
  /**
   * CG5d (25 Dec 2026): the evidence and the draft rules being typed wait there too. They are for staff only, so they come back
   * only while this person may still see and record them. Also after a save without an answer, until it is checked.
   */
  private hold() {
    const r = this.record();
    if (!r || !this.dirty()) return;
    const { fields, ticks, note, editing, pickDate, more, policy, roles, approvers } = this;
    this.held = {
      scope: this.scope,
      centre: r.centre_id,
      version: r.version,
      base: structuredClone(r.inventory),
      inventory: structuredClone(this.inventory),
      evidence: { fields, ticks, note, editing, pickDate, more, file: this.file(), part: this.view() },
      was: this.policyFields(r.policy ?? emptyOP()),
      policy,
      roles,
      approvers,
    };
  }
  /** Puts back what was held, on the setup as it is saved now (after `resetFrom`); true when something is there to save. `how` starts the message. */
  private bringBack(r: OView, how = 'You’re back online, and the '): boolean {
    const h = this.held,
      back: string[] = [];
    this.held = null;
    if (!h || h.scope !== this.scope || h.centre !== r.centre_id) return false;
    if (this.can('Edit configuration inventory')) {
      this.inventory = this.keepInventory(h.base, h.inventory, r.inventory);
      // Saved after all, just before the signal dropped: nothing is left to save.
      if (JSON.stringify(this.inventory) !== JSON.stringify(r.inventory)) back.push('zones and rooms');
    }
    if (r.private_fields === 'included' && this.can('View private configuration evidence')) {
      if (this.can('Record configuration evidence') && this.evidenceBack(h.evidence, r)) back.push('evidence details');
      if (this.can('Edit configuration policy')) {
        const rules = () => JSON.stringify([this.policyFields(this.policy), this.roles, this.approvers]),
          saved = rules();
        this.policyBack(h.was, h, this.policyFields(this.policy));
        if (rules() !== saved) back.push('draft rules');
      }
    }
    if (!back.length) return false;
    this.dirty.set(true);
    this.notice.set(
      how +
        back.join(' and ') +
        ' you hadn’t saved are here again. Check them, then save.' +
        (r.version === h.version ? '' : ' Someone else saved this setup meanwhile: the boxes you left alone show what they saved.'),
    );
    return true;
  }
  /** The evidence form as it was typed; false when it was empty, or is for another part or evidence that can't be edited now. */
  private evidenceBack(h: HeldEvidence, r: OView): boolean {
    const now = h.editing ? r.evidence.find((e) => e.id === h.editing!.id) : null,
      typed =
        h.editing ||
        h.file ||
        h.note ||
        Object.values(h.ticks).some(Boolean) ||
        !sameBoxes({ ...h.fields, effective: this.fields.effective }, this.fields);
    if (h.part !== this.view() || !typed || (h.editing && !(h.editing.private && now?.private))) return false;
    this.fields = h.editing && now ? keepTyped(this.evidenceFields(h.editing), h.fields, this.evidenceFields(now)) : h.fields;
    ({ ticks: this.ticks, note: this.note, pickDate: this.pickDate, more: this.more } = h);
    this.editing = now ?? null;
    this.file.set(h.file);
    return true;
  }
  private policyBack(before: OPolicy, typed: { policy: OPolicy; roles: string; approvers: string }, after: OPolicy) {
    const lines = (mine: string, base: string[], saved: string[]) => (mine === base.join('\n') ? saved.join('\n') : mine);
    this.policy = keepTyped(before, typed.policy, after);
    this.roles = lines(typed.roles, before.proposed_roles, after.proposed_roles);
    this.approvers = lines(typed.approvers, before.proposed_approver_ids, after.proposed_approver_ids);
  }
  private keepInventory(base: OInventory, typed: OInventory, saved: OInventory): OInventory {
    return { zones: keepRows(base.zones, typed.zones, saved.zones), rooms: keepRows(base.rooms, typed.rooms, saved.rooms) };
  }
  @HostListener('window:offline') offline() {
    this.hold();
    this.online.set(false);
    this.epoch++;
    this.controller.abort();
    this.clearProtected();
    this.context.set(null);
    this.busy.set(false);
    this.notice.set(
      this.held
        ? 'You’re offline. The details you hadn’t saved are kept and come back when you reconnect, so leave this page open. Staff-only details are hidden until then.'
        : 'You’re offline. Staff-only details and unsaved changes were cleared. Reconnect and reload before saving.',
    );
  }
  @HostListener('window:online') connected() {
    this.online.set(true);
    void this.initialize();
  }
  clearProtected() {
    this.clearForms();
    this.record.set(null);
    this.readiness.set(null);
    this.latest.set(null);
    this.receipt.set(null);
    this.history.set([]);
    this.offices.set([]);
    this.manual.set('');
    this.conflict.set(false);
    this.errors.set([]);
    this.notice.set('');
  }
  private authority(ctx: OContext) {
    if (ctx.person_id !== this.access.current().id) throw Error('Actor context mismatch');
    if (JSON.stringify(ctx.actions) !== JSON.stringify(this.context()?.actions)) {
      this.clearProtected();
      this.notice.set('Your access changed. Staff-only details and unsaved changes were cleared.');
    }
    this.context.set(ctx);
  }
  clearForms() {
    this.tried.set('');
    this.inventory = { zones: [], rooms: [] };
    this.blankEvidence();
    this.policy = emptyOP();
    this.roles = '';
    this.approvers = '';
    this.editing = null;
    this.dirty.set(false);
  }
  private generation() {
    this.controller.abort();
    this.controller = new AbortController();
    return ++this.epoch;
  }
  private valid(n: number) {
    return (
      n === this.epoch &&
      this.scope ===
        JSON.stringify({
          id: this.access.current().id,
          scope: this.access.current().scope,
          tabs: this.access.current().tabs,
          as: this.access.viewingAs(),
          sid: loadApiSession()?.sessionId,
        })
    );
  }
  async pages<T extends { id: string }>(fetch: (cursor?: string) => Promise<OPage<T>>) {
    const generation = this.epoch;
    const rows: T[] = [],
      seen = new Set<string>(),
      cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      if (generation !== this.epoch) throw Error('Read context changed');
      const p = await fetch(cursor);
      if (generation !== this.epoch) throw Error('Read context changed');
      for (const r of p.items) {
        if (seen.has(r.id)) throw Error('Repeated record in paged response');
        seen.add(r.id);
        rows.push(r);
      }
      if (rows.length > 500) throw Error('Configuration read exceeded its safe bound');
      if (!p.next_cursor) break;
      if (cursors.has(p.next_cursor)) throw Error('Repeated page cursor');
      cursors.add(p.next_cursor);
      cursor = p.next_cursor;
    } while (true);
    return rows;
  }
  private restore() {
    this.pending.set(null);
    this.invalidRef.set(false);
    try {
      const raw = sessionStorage.getItem(this.key);
      if (!raw) return;
      const p = JSON.parse(raw) as Pending;
      if (
        !p ||
        Object.keys(p)
          .filter((k) => k !== 'file')
          .sort()
          .join(',') !== 'centre_id,kind,uuid' ||
        (p.file !== undefined && p.file !== true) ||
        !/^[-0-9a-f]{36}$/i.test(p.uuid) ||
        !/^[-0-9a-f]{36}$/i.test(p.centre_id) ||
        !['create', 'inventory', 'policy', 'evidence', 'submit', 'withdraw', 'rebind', 'lookup'].includes(p.kind)
      )
        throw Error('Invalid recovery reference');
      this.pending.set(p);
    } catch {
      this.invalidRef.set(true);
      this.notice.set('The record of your last save can’t be read. Saving is blocked until someone checks what was saved.');
    }
  }
  private keep(p: Pending) {
    try {
      sessionStorage.setItem(this.key, JSON.stringify(p));
      if (sessionStorage.getItem(this.key) !== JSON.stringify(p)) throw Error('Reference not retained');
      this.pending.set(p);
      return true;
    } catch {
      this.invalidRef.set(true);
      this.notice.set('This browser couldn’t keep a note of the save, so nothing was sent. Try again.');
      return false;
    }
  }
  private resolved() {
    sessionStorage.removeItem(this.key);
    this.pending.set(null);
    this.invalidRef.set(false);
  }
  private fail(e: unknown) {
    this.clearProtected();
    this.context.set(null);
    this.errors.set([e instanceof ApiError ? describeError(e) : 'The setup couldn’t be loaded. Try again.']);
  }

  async initialize() {
    const n = this.generation();
    if (this.held?.scope !== this.scope) this.held = null;
    this.clearForms();
    this.pending.set(null);
    this.invalidRef.set(false);
    this.manual.set('');
    this.key = '';
    this.selected.set('');
    this.notice.set('');
    this.record.set(null);
    this.readiness.set(null);
    this.latest.set(null);
    this.history.set([]);
    this.receipt.set(null);
    this.context.set(null);
    this.centres.set([]);
    this.offices.set([]);
    this.loadedActor.set('');
    this.identity = '';
    this.errors.set([]);
    this.conflict.set(false);
    this.busy.set(true);
    try {
      if (!this.online()) return;
      const [ctx, auth] = await Promise.all([this.api.context(this.controller.signal), this.api.identity(this.controller.signal)]);
      if (!this.valid(n)) return;
      if (!auth.user?.id || ctx.person_id !== this.access.current().id) throw Error('Actor context mismatch');
      this.identity = auth.user.id;
      this.key = 'milagros.s05-o.reference.v1:' + this.config.baseUrl + ':' + auth.user.id + ':' + ctx.person_id;
      this.context.set(ctx);
      this.loadedActor.set(ctx.person_id);
      this.restore();
      const centres = await this.pages((c) => this.api.centres(c, this.controller.signal));
      if (!this.valid(n)) return;
      this.centres.set(centres);
      this.selected.set(this.pending()?.centre_id || this.query() || '');
      if (this.context()?.actions.includes('Edit configuration policy')) {
        const offices = await this.pages((c) => this.api.offices(c, this.controller.signal));
        if (!this.valid(n)) return;
        this.offices.set(offices);
      }
      const chosen = this.chosen();
      if (chosen?.configuration_id) {
        const r = await this.api.get(chosen.configuration_id, this.controller.signal);
        if (!this.valid(n)) return;
        this.record.set(r);
        this.resetFrom(r);
        // While an earlier save is unclear, what was typed for it waits until that is checked.
        if (!this.pending()) this.bringBack(r);
      } else if (chosen) this.notice.set('This center hasn’t been set up. Opening this page doesn’t start it.');
      if (chosen) void this.readApproval(n);
      if (this.pending()) this.notice.set('An earlier save didn’t finish clearly. Check what was saved; new saves are blocked until then.');
    } catch (e) {
      if (this.valid(n)) this.fail(e);
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  resetFrom(r: OView) {
    this.tried.set('');
    this.inventory = structuredClone(r.inventory);
    this.policy = r.policy ? this.policyFields(r.policy) : emptyOP();
    this.roles = this.policy.proposed_roles.join('\n');
    this.approvers = this.policy.proposed_approver_ids.join('\n');
    this.blankEvidence();
  }
  /** A new piece of evidence for the open part: it takes effect now, with no file, result or ticks yet. */
  blankEvidence() {
    const kind = this.view();
    this.fields = emptyOE(['capacity', 'assessment', 'service'].includes(kind) ? (kind as OEFields['kind']) : 'capacity');
    this.fields.effective = new Date(this.serverClock.now()).toISOString();
    this.editing = null;
    this.ticks = {};
    this.note = '';
    this.file.set(null);
    this.fileError.set('');
    this.pickDate = false;
    this.more = false;
  }
  effectiveText() {
    const e = this.fields.effective;
    if (!e) return 'not set';
    return manilaDay(e) === this.serverClock.today() ? 'today, ' + fmtDate(e) : dateTime(e);
  }
  setResult(status: OEFields['status']) {
    this.fields.status = status;
    this.changed();
  }
  async pickFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) await this.takeFile(f);
  }
  dropFile(event: DragEvent) {
    event.preventDefault();
    const f = event.dataTransfer?.files?.[0];
    if (f) void this.takeFile(f);
  }
  /** Checks the file on this device: a photo or a PDF, up to 10 MB, with a usable name. */
  async takeFile(f: File) {
    this.fileError.set('');
    if (this.editing || !this.writable('Record configuration evidence')) return;
    if (f.size < 1 || f.size > ORIGINAL_MAX_BYTES || !f.name || f.name.length > 200 || /[\x00-\x1f\x7f]/.test(f.name)) {
      this.fileError.set('Choose a photo or PDF up to 10 MB, with a name of 1 to 200 characters.');
      return;
    }
    if (!originalMime(new Uint8Array(await f.slice(0, 16).arrayBuffer()))) {
      this.fileError.set('Only a JPEG, PNG or WebP photo, or a PDF, can be attached.');
      return;
    }
    this.file.set(f);
    if (!this.fields.source_revision.trim()) this.fields.source_revision = 'Uploaded ' + fmtDate(Date.now());
    this.changed();
  }
  clearFile() {
    this.file.set(null);
    this.changed();
  }
  fileSize(n: number) {
    return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  }
  policyFields(p: OPolicy): OPolicy {
    return {
      source: p.source,
      source_revision: p.source_revision,
      context: p.context,
      requirements: p.requirements,
      proposed_roles: [...p.proposed_roles],
      proposed_approver_ids: [...p.proposed_approver_ids],
      separation: p.separation,
      proposed_receiving_office_ids: [...p.proposed_receiving_office_ids],
      effective: p.effective,
      expires: p.expires,
    };
  }
  /** N16: the address names a center that isn't one of this person's: said beside the choice, not left at "Choose one". */
  readonly centreUnknown = computed(() => !this.embedded() && !!this.routeQuery() && !!this.centres().length && !this.chosen());
  async pick(id: string, select?: HTMLSelectElement) {
    if (this.unsaved() && !confirm('Change center and discard unsaved inputs?')) {
      if (select) select.value = this.selected();
      return;
    }
    if (this.pending() || this.invalidRef()) {
      this.notice.set('Check what your last save did before choosing another center.');
      if (select) select.value = this.selected();
      return;
    }
    await this.router.navigate([], { relativeTo: this.route, queryParams: { centre: id } });
  }
  toggleOffice(id: string) {
    if (!this.writable('Edit configuration policy')) return;
    this.policy.proposed_receiving_office_ids = this.policy.proposed_receiving_office_ids.includes(id)
      ? this.policy.proposed_receiving_office_ids.filter((v) => v !== id)
      : [...this.policy.proposed_receiving_office_ids, id];
    this.changed();
  }
  changed() {
    this.dirty.set(true);
    this.notice.set('');
  }
  addZone() {
    if (!this.writable('Edit configuration inventory')) return;
    this.inventory.zones.push({ id: crypto.randomUUID(), name: '', archived: false });
    this.changed();
  }
  addRoom() {
    if (!this.writable('Edit configuration inventory')) return;
    this.inventory.rooms.push({
      id: crypto.randomUUID(),
      zone_id: '',
      name: '',
      people: null,
      accessible: 'Unknown',
      restrictions: '',
      archived: false,
    });
    this.changed();
  }
  /** A saved piece of evidence as the form holds it. */
  private evidenceFields(e: OEvidence): OEFields {
    const p = e.private!;
    return {
      kind: e.kind,
      withdrawn: e.withdrawn,
      subject: p.subject,
      claimed_assessor: p.claimed_assessor,
      qualification_source: p.qualification_source,
      status: e.status,
      room_id: e.room_id,
      limit: e.limit,
      unit: e.unit,
      source: p.source,
      source_revision: p.source_revision,
      effective: p.effective,
      expires: p.expires,
      finding: p.finding,
      action: p.action,
    };
  }
  editEvidence(e: OEvidence) {
    if (this.dirty() && !confirm('Discard unsaved evidence inputs before opening this saved revision?')) return;
    if (!this.writable('Record configuration evidence') || !this.can('View private configuration evidence') || !e.private) return;
    this.editing = e;
    const p = e.private;
    this.fields = this.evidenceFields(e);
    ({ ticks: this.ticks, note: this.note } = e.kind === 'assessment' ? readChecklist(p.finding) : { ticks: {}, note: '' });
    this.file.set(null);
    this.fileError.set('');
    this.pickDate = true;
    this.more = !!(p.source_revision || p.qualification_source || (e.kind === 'capacity' && p.finding));
    this.changed();
  }
  /** Evidence saved before the rooms, the profile or the draft rules last changed. */
  stale(e: OEvidence) {
    return (
      this.redo().includes(e.id) ||
      e.applicability.reasons.some((r) =>
        ['inventory_revision_mismatch', 'profile_revision_mismatch', 'policy_revision_mismatch'].includes(r),
      )
    );
  }
  /** EC-7 (25 Dec 2026): there is evidence that a change of the Draft policy puts out of date. */
  evidenceKept(r: OView) {
    return r.evidence.some((e) => !e.withdrawn);
  }
  /** One line for a saved piece of evidence in the pop-up. */
  evidenceLine(r: OView, e: OEvidence) {
    const room = e.room_id ? (r.inventory.rooms.find((x) => x.id === e.room_id)?.name ?? 'A room') : 'Center-wide';
    const parts = [room];
    if (e.kind === 'capacity') parts.push('usable limit ' + (e.limit ?? 'unknown'));
    if (e.kind === 'assessment' && resultOf(e.status)) parts.push(resultOf(e.status));
    if (e.private?.source_revision) parts.push(e.private.source_revision);
    if (e.private?.expires) parts.push('expires ' + dateTime(e.private.expires));
    return parts.join(' · ');
  }
  /** Saves a piece of evidence again unchanged, so it applies to the current rooms, profile and draft rules. */
  async resave(e: OEvidence) {
    this.editEvidence(e);
    if (this.editing?.id === e.id) await this.write('evidence');
  }
  async refresh() {
    const n = this.epoch;
    if (this.busy() || !this.actorMatches() || !this.chosen()) return;
    this.busy.set(true);
    try {
      const ctx = await this.api.context(this.controller.signal);
      if (!this.valid(n)) return;
      this.authority(ctx);
      const chosen = this.chosen()!;
      if (chosen.configuration_id) {
        const r = await this.api.get(chosen.configuration_id, this.controller.signal);
        if (!this.valid(n)) return;
        if (r.private_fields === 'withheld') this.clearProtected();
        if (this.dirty() || this.conflict()) this.latest.set(r);
        else {
          this.record.set(r);
          this.resetFrom(r);
        }
      }
    } catch (e) {
      if (this.valid(n)) this.fail(e);
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  /**
   * I2 (25 Dec 2026): what was typed, put on the setup as it is saved now; discarding it was the only way on. Boxes and
   * rooms left alone take what the other person saved. Nothing is saved until Save is pressed again.
   */
  keepMine() {
    const was = this.record(),
      now = this.latest();
    if (!was || !now || !this.actorMatches() || !this.online() || this.busy() || this.pending()) return;
    if (now.private_fields === 'included' && !this.can('View private configuration evidence')) return;
    const before = was.policy ? this.policyFields(was.policy) : null,
      after = now.policy ? this.policyFields(now.policy) : null;
    this.inventory = this.keepInventory(was.inventory, this.inventory, now.inventory);
    if (before && after) this.policyBack(before, this, after);
    if (this.editing) {
      const from = this.editing,
        saved = now.evidence.find((e) => e.id === from.id) ?? null;
      // 25 Dec 2026: every box of the evidence being changed went over what the other person saved in it.
      if (from.private && saved?.private) {
        const first = readChecklist(from.private.finding),
          left = checklistText(this.ticks, this.note) === checklistText(first.ticks, first.note);
        this.fields = keepTyped(this.evidenceFields(from), this.fields, this.evidenceFields(saved));
        if (from.kind === 'assessment' && left) ({ ticks: this.ticks, note: this.note } = readChecklist(saved.private.finding));
      }
      this.editing = saved;
    }
    this.record.set(now);
    this.latest.set(null);
    this.conflict.set(false);
    this.errors.set([]);
    this.dirty.set(true);
    this.notice.set('What you typed is kept on the latest saved setup. Check it, then save again.');
  }
  adopt() {
    if (
      !this.actorMatches() ||
      !this.online() ||
      this.busy() ||
      this.pending() ||
      !this.latest() ||
      (this.latest()!.private_fields === 'included' && !this.can('View private configuration evidence')) ||
      !confirm('Use the current configuration shown and discard unsaved changes?')
    )
      return;
    const r = this.latest()!;
    this.record.set(r);
    this.resetFrom(r);
    this.latest.set(null);
    this.conflict.set(false);
    this.dirty.set(false);
  }
  async readHistory() {
    const r = this.record();
    if (this.busy() || !r || !this.can('View configuration history')) return;
    const n = this.epoch;
    this.busy.set(true);
    try {
      const ctx = await this.api.context(this.controller.signal);
      if (!this.valid(n)) return;
      this.authority(ctx);
      if (!this.can('View configuration history')) throw new ApiError(403, 'MISSING_ACTION', 'History permission changed');
      let current = await this.api.get(r.id, this.controller.signal);
      if (!this.valid(n)) return;
      const rows = await this.pages((c) => this.api.history(r.id, c, this.controller.signal));
      if (!this.valid(n)) return;
      if (current.private_fields === 'withheld' || rows.some((h) => h.snapshot.private_fields === 'withheld')) {
        this.clearProtected();
        current = await this.api.get(r.id, this.controller.signal);
        if (!this.valid(n)) return;
      }
      this.record.set(current);
      this.resetFrom(current);
      this.history.set(rows);
    } catch (e) {
      if (this.valid(n)) this.fail(e);
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }

  /** The person's centers and one center's setup as they are now; no setup while none was started. */
  private async readAgain(id: string) {
    const centres = await this.pages((c) => this.api.centres(c, this.controller.signal)),
      now = centres.find((c) => c.id === id);
    if (!now) throw Error('That center is not in the list anymore');
    return {
      centres,
      offices: this.can('Edit configuration policy') ? await this.pages((c) => this.api.offices(c, this.controller.signal)) : [],
      setup: now.configuration_id ? await this.api.get(now.configuration_id, this.controller.signal) : null,
    };
  }
  /** The last save never arrived (review of 25 Dec 2026, no. 1): the page goes on, with what was typed for it. */
  private notSaved(kind: Pending['kind'], now: { centres: OCentre[]; offices: OOffice[]; setup: OView | null }) {
    const r = now.setup;
    this.resolved();
    this.centres.set(now.centres);
    this.offices.set(now.offices);
    this.latest.set(null);
    this.conflict.set(false);
    this.dirty.set(false);
    this.record.set(r);
    if (r) this.resetFrom(r);
    void this.readApproval(this.epoch);
    if (r && this.bringBack(r, 'It was not saved. The ')) return;
    this.notice.set(
      kind === 'lookup'
        ? 'No save was found under that reference.'
        : kind === 'create' && r
          ? 'It was not saved: someone else started this center’s setup.'
          : ['inventory', 'evidence', 'policy'].includes(kind)
            ? 'It was not saved. Enter it again, then save.'
            : 'It was not saved. You can do it again.',
    );
  }
  async recover() {
    const n = this.epoch;
    if (this.busy() || !this.actorMatches()) return;
    const p = this.pending(),
      uuid = p?.uuid || this.manual().trim();
    if (!uuid) {
      this.notice.set('Nothing of yours is waiting to be checked. To look up an earlier save, type its reference first.');
      return;
    }
    this.busy.set(true);
    this.errors.set([]);
    try {
      const ctx = await this.api.context(this.controller.signal);
      if (!this.valid(n)) return;
      this.authority(ctx);
      const ask = () => this.api.receipt(uuid, this.controller.signal),
        answer = p ? await askSaved('NOT_FOUND', ask, () => this.readAgain(p.centre_id)) : { saved: await ask() };
      if (!this.valid(n)) return;
      if (answer.saved === null) {
        this.notSaved(p!.kind, answer.now);
        this.toasts.info(this.notice());
        return;
      }
      const receipt = answer.saved;
      if (
        receipt.client_uuid !== uuid ||
        (p &&
          (receipt.centre_id !== p.centre_id ||
            (p.kind !== 'lookup' && (p.kind === 'evidence') !== (receipt.resource_kind === 'evidence'))))
      )
        throw Error('Receipt center mismatch');
      const r = await this.api.get(receipt.configuration_id, this.controller.signal);
      if (!this.valid(n)) return;
      if (
        r.centre_id !== receipt.centre_id ||
        r.version < receipt.configuration_version ||
        (receipt.resource_kind === 'evidence' &&
          !r.evidence.some((e) => e.id === receipt.resource_id && e.version >= receipt.resource_version))
      )
        throw Error('Original result is not in the current configuration');
      if (r.private_fields === 'withheld') this.clearProtected();
      this.latest.set(null);
      this.receipt.set(receipt);
      this.record.set(r);
      this.selected.set(r.centre_id);
      this.centres.update((rows) => rows.map((c) => (c.id === r.centre_id ? { ...c, configuration_id: r.id } : c)));
      this.resetFrom(r);
      this.dirty.set(false);
      this.conflict.set(false);
      this.resolved();
      this.held = null;
      this.notice.set(
        'Found what your last save recorded. Nothing was saved again.' + (p?.file ? ' The file you picked isn’t attached to it yet.' : ''),
      );
      if (p?.file) this.toasts.info('It was saved, but the file you picked isn’t attached. Add it with Files beside the evidence.');
      else this.toasts.success('It was saved. Nothing was saved twice.');
    } catch (e) {
      if (this.valid(n)) {
        if (!p && /^[-0-9a-f]{36}$/i.test(uuid) && this.chosen()) this.keep({ uuid, kind: 'lookup', centre_id: this.chosen()!.id });
        this.fail(e);
        this.notice.set('It’s still unclear what your last save did. Saving again is blocked.');
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  /**
   * The boxes a part still needs, empty when it can be saved. Owner, 15 Dec 2026: in the Setup pop-up a part saves only once
   * they are filled, and the next part opens only after it is saved; the pop-up also wants a zone and a room in use. Test
   * matrix D1.2, D1.7–D1.9 (24 Dec 2026): the full page checks the same boxes before sending, and turns them red.
   */
  private gaps(kind: FormKind): Gap[] {
    const blank = (s: string | null | undefined) => !s?.trim();
    const out: Gap[] = [];
    if (kind === 'inventory') {
      const inv = this.inventory,
        pop = this.embedded();
      if (pop && !inv.zones.some((z) => !z.archived)) out.push(['zones', 'A zone in use', 'a zone in use']);
      for (const z of inv.zones) if (blank(z.name)) out.push(['zone:' + z.id, 'Zone name', 'each zone’s name']);
      if (pop && !inv.rooms.some((r) => !r.archived)) out.push(['rooms', 'A room in use', 'a room in use']);
      for (const r of inv.rooms) if (blank(r.name)) out.push(['room:' + r.id + ':name', 'Room name', 'each room’s name']);
      for (const r of inv.rooms) if (!r.zone_id) out.push(['room:' + r.id + ':zone', 'Zone', 'each room’s zone']);
      // Test matrix B2.6, D1.4: a limit below 0 was refused by the server as "Rooms people"; the page says it first.
      for (const r of inv.rooms)
        if (r.people !== null && (!Number.isInteger(r.people) || r.people < 0))
          out.push(['room:' + r.id + ':limit', 'Limit (a whole number, 0 or more)', 'each room’s limit as a whole number, 0 or more']);
      return out;
    }
    if (kind === 'policy') {
      const p = this.policy;
      if (blank(p.source)) out.push(['policy-source', 'Source', 'Source']);
      if (!p.effective) out.push(['policy-effective', 'Takes effect', 'Takes effect']);
      if (blank(p.requirements)) out.push(['requirements', 'Draft rules', 'Draft rules']);
      return out;
    }
    const f = this.fields;
    if (f.withdrawn) return out;
    const subject = f.kind === 'service' ? 'Service' : 'What this covers';
    if (blank(f.subject)) out.push(['subject', subject, subject]);
    if (f.kind === 'service') return out;
    if (f.kind === 'assessment' && blank(f.claimed_assessor)) out.push(['claimed', 'Who assessed it', 'Who assessed it']);
    if (f.kind === 'assessment' && !resultOf(f.status)) out.push(['result', 'Result', 'the result']);
    if (f.kind === 'assessment' && this.needsAction() && blank(f.action))
      out.push(['action', 'What needs to be done', 'What needs to be done']);
    if (!f.effective) out.push(['effective', 'Takes effect', 'Takes effect']);
    if (blank(f.source) && !this.file())
      out.push([
        'source',
        this.editing ? 'Where the evidence is' : 'Where the evidence is (or attach a file)',
        'a file, or where the evidence is',
      ]);
    return out;
  }
  /** What the Setup pop-up still needs, beside its greyed Save. The full page checks when Save is pressed instead. */
  need(kind: FormKind): string[] {
    if (!this.embedded()) return [];
    return [...new Set(this.gaps(kind).map((g) => g[2]))];
  }
  /** Save pressed on the full page with boxes empty: which form, so its boxes turn red (test matrix D1.2, D1.7–D1.9). */
  readonly tried = signal<FormKind | ''>('');
  /** A box to show red: Save was pressed and it is still empty or wrong. */
  bad(kind: FormKind, key: string): true | null {
    return this.tried() === kind && this.gaps(kind).some((g) => g[0] === key) ? true : null;
  }
  /** The line under the form naming the red boxes by their labels; it goes once they are filled. */
  missingLine(kind: FormKind): string {
    if (this.tried() !== kind) return '';
    const labels = [...new Set(this.gaps(kind).map((g) => g[1]))];
    return labels.length ? 'Fill in the boxes in red: ' + labels.join(', ') + '. Nothing was saved.' : '';
  }
  /**
   * Test matrix D2.11, D4.2: the MDRRMO approves the center's setup as it is, so any save here ends an approval in force and
   * stops check-in. Said beside each Save, with how many people are inside.
   */
  approvalNote(): string {
    return this.embedded() ? (this.endsNote() ?? '') : approvalEndsNote(this.readiness());
  }
  /** The full page reads the center's readiness for that note, when this person can open readiness; quietly none if not. */
  private async readApproval(n: number) {
    this.readiness.set(null);
    const c = this.chosen();
    if (this.embedded() || !c || !this.opensReadiness()) return;
    try {
      const r = await this.readinessApi.get(c.id, this.controller.signal);
      if (this.valid(n) && this.chosen()?.id === c.id) this.readiness.set(r);
    } catch {
      // No note without the record: the save itself is unchanged.
    }
  }
  /** Needs work and Failed say what needs to be done; Passed doesn't. */
  needsAction() {
    return this.fields.status === 'Attention' || this.fields.status === 'Unavailable';
  }
  async write(kind: CommandKind) {
    if (kind === 'inventory' || kind === 'evidence' || kind === 'policy') {
      if (this.need(kind).length) return;
      // The draft rules keep the server's own rules on the full page; rooms and evidence are checked as in the pop-up.
      const miss = kind === 'policy' ? [] : this.gaps(kind);
      if (miss.length) {
        this.tried.set(kind);
        // A missing start date shows its picker, so the red box is on screen.
        if (miss.some((g) => g[0] === 'effective')) this.pickDate = true;
        return;
      }
      this.tried.set('');
    }
    const action =
      kind === 'evidence'
        ? 'Record configuration evidence'
        : kind === 'policy'
          ? 'Edit configuration policy'
          : kind === 'submit' || kind === 'withdraw'
            ? 'Submit configuration proposal'
            : 'Edit configuration inventory';
    if (!this.writable(action, !['withdraw', 'rebind'].includes(kind))) return;
    if (['evidence', 'policy'].includes(kind) && !this.can('View private configuration evidence')) return;
    const c = this.chosen()!,
      r = this.record();
    if (kind !== 'create' && !r) return;
    const uuid = crypto.randomUUID(),
      file = kind === 'evidence' && !this.editing && this.fields.kind !== 'service' ? this.file() : null,
      p: Pending = { uuid, kind, centre_id: c.id, ...(file ? { file: true as const } : {}) };
    if (!this.keep(p)) return;
    const n = this.epoch;
    const key = {
      client_uuid: uuid,
      expected_version: r?.version ?? 1,
      profile_revision: r?.current_profile_revision ?? c.profile_revision,
    };
    this.busy.set(true);
    this.errors.set([]);
    try {
      let receipt: OReceipt;
      if (kind === 'create') receipt = await this.api.create(uuid, c.id, c.profile_revision);
      else if (kind === 'evidence') {
        const fields = structuredClone(this.fields);
        if (fields.kind === 'assessment') {
          fields.finding = checklistText(this.ticks, this.note);
          if (!this.needsAction()) fields.action = '';
        }
        if (file && !fields.source.trim()) fields.source = 'Attached file: ' + file.name;
        receipt = await this.api.evidence(
          r!.id,
          { ...key, expected_version: this.editing?.version ?? r!.version },
          fields,
          this.editing ? { id: this.editing.id, configuration_version: r!.version } : undefined,
        );
      } else if (kind === 'policy') {
        const policy = this.policyFields(this.policy);
        policy.proposed_roles = this.roles
          .split('\n')
          .map((v) => v.trim())
          .filter(Boolean);
        policy.proposed_approver_ids = this.approvers
          .split('\n')
          .map((v) => v.trim())
          .filter(Boolean);
        receipt = await this.api.change(r!.id, kind, key, { policy });
      } else receipt = await this.api.change(r!.id, kind, key, kind === 'inventory' ? { inventory: structuredClone(this.inventory) } : {});
      if (!this.valid(n)) return;
      const currentContext = await this.api.context(this.controller.signal);
      if (!this.valid(n)) return;
      this.authority(currentContext);
      if (!this.can(action) || (['evidence', 'policy'].includes(kind) && !this.can('View private configuration evidence')))
        throw new ApiError(403, 'MISSING_ACTION', 'Command authority changed; original reference retained');
      this.latest.set(null);
      this.clearForms();
      const fresh = await this.api.get(receipt.configuration_id, this.controller.signal);
      if (!this.valid(n)) return;
      if (
        receipt.client_uuid !== uuid ||
        fresh.centre_id !== c.id ||
        fresh.version < receipt.configuration_version ||
        (receipt.resource_kind === 'evidence' &&
          !fresh.evidence.some((e) => e.id === receipt.resource_id && e.version >= receipt.resource_version))
      )
        throw Error('Original result is not confirmed in current configuration');
      if (fresh.private_fields === 'withheld') {
        this.clearProtected();
        if (['evidence', 'policy'].includes(kind))
          throw new ApiError(403, 'MISSING_ACTION', 'Private authority changed; original reference retained');
      }
      this.receipt.set(receipt);
      this.centres.update((rows) => rows.map((row) => (row.id === c.id ? { ...row, configuration_id: fresh.id } : row)));
      this.record.set(fresh);
      this.resetFrom(fresh);
      this.history.set([]);
      this.resolved();
      this.notice.set('Saved. The center still can’t receive evacuees until it is approved.');
      let told = SETUP_TOLD[kind] ?? 'Center setup saved.',
        failed = '';
      if (file && receipt.resource_kind === 'evidence') {
        failed = await this.attachFile(file, fresh, receipt.resource_id, n);
        if (!this.valid(n)) return;
        told = 'Center setup saved, with the file.';
        this.notice.set(failed || 'Saved with the file attached. The center still can’t receive evacuees until it is approved.');
      }
      // Not attached, or not sure: the corner says which, with what to do.
      if (failed) this.toasts.info(failed);
      else this.toasts.success(told);
      // The save ended any approval in force, so the note beside Save is read again.
      void this.readApproval(n);
      this.saved.emit();
    } catch (e) {
      if (!this.valid(n)) return;
      if (e instanceof ApiError && [400, 409, 422].includes(e.status)) {
        this.resolved();
        const labels =
          kind === 'inventory'
            ? INVENTORY_LABELS
            : kind === 'evidence'
              ? evidenceLabels(this.fields.kind)
              : kind === 'policy'
                ? POLICY_LABELS
                : undefined;
        this.errors.set([describeError(e, labels)]);
        if (e.status === 409) {
          this.conflict.set(true);
          try {
            if (r) {
              const fresh = await this.api.get(r.id, this.controller.signal);
              if (this.valid(n)) {
                if (fresh.private_fields === 'withheld') {
                  this.clearProtected();
                  this.record.set(fresh);
                  this.resetFrom(fresh);
                } else this.latest.set(fresh);
              }
            }
          } catch (readError) {
            if (this.valid(n)) {
              this.fail(readError);
              this.notice.set('The newer version couldn’t be loaded. Staff-only details were cleared; reload before saving again.');
            }
          }
        }
      } else {
        if (!(e instanceof ApiError && [401, 403].includes(e.status))) this.hold();
        this.clearProtected();
        this.notice.set('It’s unclear whether the save went through. Check what was saved and reload. New saves are blocked until then.');
        if (e instanceof ApiError && [401, 403].includes(e.status)) {
          this.clearProtected();
          this.context.set(null);
        }
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  /**
   * Attaches the chosen file to evidence that was just saved: reserve, send, then attach (the server takes one file per
   * evidence, and only once the evidence exists). An upload that doesn't finish is cancelled, so Files can start again; on a
   * dead line that fails too, so its numbers are kept and the next upload cancels it (review of 25 Dec 2026, no. 4).
   * Returns '' when attached, else what to tell the person.
   */
  private async attachFile(file: File, r: OView, evidenceId: string, n: number): Promise<string> {
    const e = r.evidence.find((x) => x.id === evidenceId);
    const not = (why: string) => 'The evidence is saved, but the file didn’t attach. ' + why + ' Add it with Files beside the evidence.';
    if (!e) return not('The saved evidence wasn’t found.');
    const t = { configuration_id: r.id, evidence_id: e.id },
      versions = { expected_version: e.version, expected_configuration_version: r.version, profile_revision: r.current_profile_revision },
      uuid = crypto.randomUUID(),
      owner = this.identity + ':' + this.loadedActor();
    let step: 'start' | 'send' | 'attach' = 'start';
    this.uploading.set('Attaching ' + file.name + '…');
    try {
      const sha256 = await originalDigest(await file.arrayBuffer()),
        wait = await this.unfinished.clear(owner);
      if (wait) return not(wait);
      this.unfinished.keep(owner, t, uuid, true);
      await this.originals.reserve(t, uuid, versions, { size: file.size, sha256, original_name: file.name });
      step = 'send';
      let intent: OriginalIntent,
        why = '';
      try {
        intent = await this.originals.transfer(t, uuid, file, () => undefined, this.controller.signal);
      } catch (err) {
        why = err instanceof ApiError ? describeError(err) : '';
        intent = await this.originals.cancel(t, uuid);
      }
      if (intent.state !== 'committed') intent = await this.originals.cancel(t, uuid);
      this.unfinished.seen(owner, intent);
      if (intent.state !== 'committed' || !intent.file_id) return not(why || 'The upload didn’t finish.');
      step = 'attach';
      await this.originals.link(t, 'attach', crypto.randomUUID(), intent.file_id, versions);
    } catch (err) {
      // Attached or not: the answer was lost, so neither is said.
      if (step === 'attach' && !saidNo(err))
        return 'The evidence is saved, but we couldn’t confirm that the file attached. Open Files beside the evidence: if it isn’t there, add it again.';
      if (step === 'start' && saidNo(err)) {
        this.unfinished.forget(owner, uuid);
        if (err.code === 'ORIGINAL_CONFLICT') return not(OTHER_UPLOAD_OPEN);
      }
      return not(err instanceof ApiError ? describeError(err) : 'The file couldn’t be sent.');
    } finally {
      this.unfinished.stopped(owner, uuid);
      this.uploading.set('');
    }
    // It is attached, also when the setup can't be read again just now.
    try {
      const fresh = await this.api.get(r.id, this.controller.signal);
      if (this.valid(n)) {
        this.record.set(fresh);
        this.resetFrom(fresh);
      }
    } catch {
      // The next save compares with what is saved by then.
    }
    return '';
  }
}
