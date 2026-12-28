import { Component, DestroyRef, computed, effect, inject, signal, untracked, viewChildren } from '@angular/core';
import { FormsModule, NgModel } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService } from '../core/access';
import { BARANGAYS } from '../core/barangays';
import { tabByKey } from '../core/nav';
import { Icon } from '../core/ui';
import { BannerFigure, PageFrame } from './page-frame';
import { BackLink } from './back-link';
import { ImageViewer } from './image-viewer';
import { fileSize, fileType } from '../core/files-api';
import { BOARD_STYLES, BoardTab, BoardTabs } from './board/board-kit';
import { SAKUNA_BOARD_STYLES, groupChips } from './board/sakuna-chips';
import { OPS_BOARD_STYLES, severityTone } from './board/ops-board';
import { IncidentPanel, IncidentPanelView, incidentSeverity } from './board/incident-panel';
import { IncidentProgress } from './step-progress';
import {
  CommandIncident,
  CommandResource,
  CommandResult,
  CommandReviewStore,
  ResponseAction,
  ReviewMedia,
  SEVERITIES,
  RESPONSE_ACTIONS,
  canReadIncident,
  commandPermission,
  invalidateResource,
  incidentActive,
  newIncident,
  prioritizeIncidents,
  resourceAvailable,
} from '../core/command-review';
import { exactDateTime, ManilaPipe } from '../core/dates';
import { Toasts } from '../core/toast';
import { phaseTone } from '../core/status';
import { textHas } from '../core/text-match';
import { RowOpen } from './row-open';

const localTime = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 23);
const CR = '/sakuna/command-and-response';
@Component({
  selector: 'app-command',
  imports: [
    RowOpen,
    ManilaPipe,
    FormsModule,
    RouterLink,
    PageFrame,
    BoardTabs,
    BackLink,
    Icon,
    ImageViewer,
    IncidentPanel,
    IncidentProgress,
  ],
  templateUrl: './command.html',
  styleUrls: ['./vulnerability.css', './command.css'],
  styles: [BOARD_STYLES + SAKUNA_BOARD_STYLES + OPS_BOARD_STYLES],
})
export class CommandPage {
  readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  readonly store = inject(CommandReviewStore);
  /** An archived evidence image on show in the pop-up (tester, 14 Dec 2026: images open in a pop-up, not a new tab). */
  readonly archived = signal<ReviewMedia | null>(null);
  /** "JPEG image · 1.2 MB", under the image's name in the pop-up. */
  mediaDetail(m: ReviewMedia) {
    return fileType(m.type) + ' · ' + fileSize(m.size);
  }
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly view = this.route.snapshot.data['view'] as string;
  /** The intake source as shown: the stored value "Citizen app" reads "Resident app" (standards batch 3). */
  sourceLabel = (s: string) => (s === 'Citizen app' ? 'Resident app' : s);
  readonly titles: Record<string, string> = {
    command: 'Command overview',
    queue: 'Incident & SOS queue',
    intake: 'Receive incident / SOS',
    incident: 'Incident detail',
    validate: 'Validate incident',
    dispatch: 'Assign response resources',
    resources: 'Responder teams & assets',
    'resource-edit': 'Resource readiness & roster',
    response: 'Response timeline & handoff',
    closure: 'Close incident & confirm handoff',
    'closure-review': 'Review incident closure',
  };
  readonly title = this.titles[this.view];
  readonly local = this.access.mode === 'local';
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly reviewReason = signal('');
  private readonly models = viewChildren(NgModel);
  /** Reset both domain evidence and the form control; rapid batched input must not leave a checked DOM value. */
  private clearChecks(...names: string[]) {
    for (const model of this.models()) if (names.includes(String(model.name))) model.control.setValue(false);
  }
  readonly state = signal('ready');
  readonly errors = signal<string[]>([]);
  readonly notice = signal('');
  readonly query = signal('');
  readonly filter = signal('Active');
  readonly severity = signal('All');
  readonly page = signal(1);
  readonly severities = SEVERITIES;
  readonly responseActions = RESPONSE_ACTIONS;
  readonly barangays = BARANGAYS.map((b) => b.name);
  readonly resourceAvailable = resourceAvailable;
  readonly exactDateTime = exactDateTime;
  readonly stages = ['Received', 'Validated', 'Dispatched', 'Responding', 'Closure review', 'Closed'];
  readonly rows = computed(() => this.store.incidents().filter((i) => canReadIncident(this.access.current(), i)));
  readonly shown = computed(() =>
    prioritizeIncidents(
      this.rows().filter(
        (i) =>
          textHas(`${i.id} ${i.title} ${i.barangay} ${i.source}`, this.query()) &&
          (this.filter() === 'All' || (this.filter() === 'Active' ? incidentActive(i) : i.stage === this.filter())) &&
          (this.severity() === 'All' || i.severity === this.severity()),
      ),
    ),
  );
  readonly pages = computed(() => Math.max(1, Math.ceil(this.shown().length / 8)));
  readonly paged = computed(() =>
    this.shown().slice((Math.min(this.page(), this.pages()) - 1) * 8, Math.min(this.page(), this.pages()) * 8),
  );
  readonly selected = computed(() => this.rows().find((i) => i.id === this.id()) ?? null);
  readonly draft = signal<CommandIncident | null>(null);
  readonly resourceDraft = signal<CommandResource | null>(null);
  readonly event = signal<ResponseAction>({
    action: 'En route',
    at: '',
    notes: '',
    people: null,
    destination: '',
    receiver: '',
    reference: '',
    confirmed: false,
    media: [],
  });
  readonly eventTime = signal(localTime());
  readonly active = computed(() => this.rows().filter(incidentActive));
  readonly critical = computed(() => this.active().filter((i) => i.severity === 'Critical').length);
  readonly affected = computed(() => new Set(this.active().map((i) => i.barangay)).size);
  readonly reportedHouseholds = computed(() => this.active().reduce((sum, i) => sum + (i.households ?? 0), 0));
  readonly unknownHouseholds = computed(() => this.active().filter((i) => i.households === null).length);
  readonly resources = computed(() => (commandPermission(this.access.current(), 'View') ? this.store.resources() : []));
  readonly deployed = computed(() => this.resources().filter((r) => r.assignedTo && this.rows().some((i) => i.id === r.assignedTo)).length);
  readonly canManageResources = computed(
    () => this.may('Edit') && (this.access.current().superAdmin || this.access.current().scope === 'lgu'),
  );
  /** FE-06 board: the Sakuna tab, the group's chips (sample-data build) and the chip this view is under. */
  readonly tab = tabByKey('sakuna')!;
  readonly chips = computed(() => groupChips('incident-reports', this.access.current(), {}, 'local'));
  readonly chipPath = ['incident', 'validate', 'dispatch', 'response', 'closure', 'closure-review'].includes(this.view)
    ? '/sakuna/incident-reports'
    : this.view === 'queue'
      ? CR + '/queue'
      : ['resources', 'resource-edit'].includes(this.view)
        ? CR + '/resources'
        : this.view === 'intake'
          ? CR + '/intake'
          : CR;
  /** The incident's workflow screens, as the page linked them (each step only for the person who holds its action). */
  caseTabs(id: string): BoardTab[] {
    const t = (label: string, v: string): BoardTab => ({ label, link: CR + '/' + v + '/' + id, value: v });
    return [
      t('Incident detail', 'incident'),
      ...(this.may('Verify') ? [t('Validation', 'validate')] : []),
      ...(this.may('Dispatch') ? [t('Dispatch', 'dispatch')] : []),
      t('Response timeline', 'response'),
      ...(this.may('Respond') ? [t('Prepare closure', 'closure')] : []),
      ...(this.may('Close') ? [t('Closure review', 'closure-review')] : []),
    ];
  }
  /** Banner figures: the page's scoped command summary, or the open incident's stage, severity and location. */
  readonly figures = computed<BannerFigure[]>(() => {
    const d = this.draft();
    if (d?.id)
      return [
        { label: 'Stage', value: d.stage },
        { label: 'Severity', value: d.severity, tone: d.severity === 'Critical' ? 'danger' : undefined },
        { label: 'Location', value: d.locationConfirmed ? 'Confirmed' : 'Unverified', tone: d.locationConfirmed ? undefined : 'warning' },
      ];
    if (!['command', 'queue'].includes(this.view)) return [];
    return [
      { label: 'Active exercise incidents', value: String(this.active().length) },
      { label: 'Critical in your scope', value: String(this.critical()), tone: this.critical() ? 'danger' : undefined },
      { label: 'Affected barangays in scope', value: String(this.affected()) },
    ];
  });
  readonly stageFilters = ['Active', 'All', ...this.stages];
  stageCount(s: string) {
    return s === 'All' ? this.rows().length : s === 'Active' ? this.active().length : this.rows().filter((i) => i.stage === s).length;
  }
  stageAt(stage: string) {
    return Math.max(0, this.stages.indexOf(stage));
  }
  /** A sample stage ("Closure review") as the live phase key ("closure_review"), for the shared step line. */
  phaseOf(stage: string) {
    return stage.toLowerCase().replace(/ /g, '_');
  }
  /** A sample triage decision as the live decision key, so a report closed without a team skips the same steps. */
  decisionOf(decision: string) {
    return (
      (
        { 'Not actionable': 'not_actionable', Duplicate: 'duplicate', 'Needs more information': 'needs_information' } as Record<
          string,
          string
        >
      )[decision] ?? null
    );
  }
  stageTone(stage: string) {
    return phaseTone(stage);
  }
  readonly sevTone = severityTone;
  /** The queue's selected row (the first on the page until one is picked). */
  readonly pickedId = signal('');
  readonly picked = computed(() => this.paged().find((i) => i.id === this.pickedId()) ?? this.paged()[0] ?? null);
  /** The shared incident panel (the live Command & response queue and Incident reports show the same one). */
  readonly panel = computed<IncidentPanelView | null>(() => {
    const i = this.picked();
    if (!i) return null;
    const sev = incidentSeverity(null, i.severity),
      next = this.nextStep(i),
      n = i.media?.length ?? 0;
    return {
      ref: i.id,
      status: { label: i.stage, tone: this.stageTone(i.stage) },
      tags: sev ? [sev] : [],
      title: i.title,
      line: 'Brgy. ' + i.barangay + ' · ' + exactDateTime(i.createdAt),
      phase: this.phaseOf(i.stage),
      decision: this.decisionOf(i.decision),
      facts: [
        { label: 'Reporter', value: i.reporter || 'Not recorded' },
        { label: 'Type', value: i.category || 'Not recorded' },
        { label: 'Source', value: this.sourceLabel(i.source) },
        { label: 'Evidence', value: n ? n + (n === 1 ? ' file' : ' files') : 'None' },
      ],
      location: i.location ? { text: i.location, unverified: !i.locationConfirmed } : null,
      primary: next ? { label: this.titles[next], link: this.link(next, i.id) } : null,
      open: { label: 'Open report', link: this.link('incident', i.id), sr: i.id },
    };
  });
  /** The queue panel's next step for the incident's stage, when the person holds that step's action. */
  nextStep(i: CommandIncident): string | null {
    if (i.stage === 'Received' && this.may('Verify')) return 'validate';
    if (i.stage === 'Validated' && this.may('Dispatch')) return 'dispatch';
    if ((i.stage === 'Dispatched' || i.stage === 'Responding') && this.may('Respond')) return 'response';
    if (i.stage === 'Closure review' && this.may('Close')) return 'closure-review';
    return null;
  }
  private readonly intakeKey = crypto.randomUUID();
  constructor() {
    inject(DestroyRef).onDestroy(() => this.store.releaseUnusedMedia());
    effect(() => {
      this.access.current();
      this.id();
      untracked(() => {
        this.draft.set(this.view === 'intake' ? newIncident() : this.selected() ? structuredClone(this.selected()!) : null);
        const r = this.resources().find((r) => r.id === this.id());
        this.resourceDraft.set(this.view === 'resource-edit' ? (r ? structuredClone(r) : this.id() ? null : this.blankResource()) : null);
        this.errors.set([]);
        this.notice.set('');
        this.eventTime.set(localTime());
      });
    });
  }
  may(action: string) {
    return commandPermission(this.access.current(), action);
  }
  link(view: string, id?: string) {
    return ['/sakuna/command-and-response', view, ...(id ? [id] : [])];
  }
  typeResources(kind: CommandResource['kind']) {
    return this.resources().filter((r) => r.kind === kind);
  }
  resourceName(id: string) {
    return this.resources().find((r) => r.id === id)?.name || 'Unassigned';
  }
  resourceIncident(r: CommandResource) {
    return r.assignedTo ? (this.rows().some((i) => i.id === r.assignedTo) ? r.assignedTo : 'Assigned outside your scope') : 'Not assigned';
  }
  resourceState(r: CommandResource) {
    return r.assignedTo ? 'Deployed' : resourceAvailable(r) ? 'Available' : r.status === 'Available' ? 'Needs check' : r.status;
  }
  chooseResource(kind: 'team' | 'vehicle' | 'equipment', id: string) {
    const d = this.draft();
    if (!d) return;
    d.assignment[kind] = id;
    const r = this.resources().find((r) => r.id === id);
    if (r) d.assignment.versions[id] = r.version;
    d.assignment.suitable = false;
    this.clearChecks('suitable');
    if (kind === 'team') d.assignment.lead = r?.lead ?? '';
  }
  changeIncident(target: object, key: string, value: unknown) {
    const d = this.draft();
    if (!d) return;
    const before = structuredClone(d);
    (target as Record<string, unknown>)[key] = value;
    if (d.location !== before.location) {
      d.locationConfirmed = false;
      this.clearChecks('location-confirmed');
    }
    if (d.verificationSource !== before.verificationSource) {
      d.sourceChecked = false;
      this.clearChecks('source-checked');
    }
    if (
      d.severity !== before.severity ||
      d.people !== before.people ||
      d.households !== before.households ||
      d.verificationNotes !== before.verificationNotes
    ) {
      d.needsReviewed = false;
      this.clearChecks('needs-reviewed');
    }
    if (JSON.stringify(d.closure) !== JSON.stringify(before.closure) && !['handoffConfirmed'].includes(key)) {
      d.closure.handoffConfirmed = false;
      d.evidenceReviewed = d.handoffReviewed = false;
      this.clearChecks('handoff-confirmed', 'evidence-reviewed', 'handoff-reviewed');
    }
  }
  changeResource(key: string, value: unknown) {
    const r = this.resourceDraft();
    if (!r) return;
    const before = structuredClone(r);
    (r as unknown as Record<string, unknown>)[key] = value;
    invalidateResource(before, r);
    if (!r.rosterReady && !r.equipmentReady && !r.commsReady) this.clearChecks('roster-ready', 'equipment-ready', 'comms-ready');
  }
  changeEvent(key: string, value: unknown) {
    const e = this.event();
    (e as unknown as Record<string, unknown>)[key] = value;
    if (['destination', 'receiver', 'reference', 'people'].includes(key)) {
      e.confirmed = false;
      this.clearChecks('response-handoff');
    }
  }
  async attach(files: FileList | null, target: 'incident' | 'event' | 'closure') {
    if (!files) return;
    this.errors.set([]);
    const d = this.draft();
    const list = target === 'incident' ? d?.media : target === 'closure' ? d?.closure.evidence : this.event().media;
    if (!list) return;
    for (const file of Array.from(files)) {
      if (!this.validFile(file) || list.length >= 5) {
        this.errors.set(['Use up to five JPEG/PNG/WebP photos (at most 10 MB each) or MP4/WebM videos (at most 25 MB each).']);
        continue;
      }
      list.push(this.store.createMedia(file));
    }
    this.evidenceChanged();
  }
  private validFile(f: File) {
    return (
      ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm'].includes(f.type) &&
      f.size <= (f.type.startsWith('video/') ? 25 : 10) * 1024 * 1024
    );
  }
  editableMedia() {
    const d = this.draft();
    return (
      !!d &&
      ((this.view === 'intake' && this.may('Edit')) ||
        (['response', 'closure'].includes(this.view) && ['Dispatched', 'Responding'].includes(d.stage) && this.may('Respond')))
    );
  }
  removeMedia(index: number) {
    if (!this.editableMedia()) return;
    this.mediaList().splice(index, 1);
    this.errors.set([]);
    this.evidenceChanged();
  }
  replaceMedia(index: number, file: File | undefined) {
    if (!file || !this.editableMedia()) return;
    if (!this.validFile(file)) {
      this.errors.set(['Replacement must be a supported photo of at most 10 MB, or a video of at most 25 MB.']);
      return;
    }
    this.mediaList().splice(index, 1, this.store.createMedia(file));
    this.errors.set([]);
    this.evidenceChanged();
  }
  private evidenceChanged() {
    const d = this.draft();
    if (d) {
      d.evidenceReviewed = false;
      this.clearChecks('evidence-reviewed');
    }
    this.pruneMedia();
  }
  private pruneMedia() {
    const d = this.draft();
    this.store.releaseUnusedMedia([...(d?.media ?? []), ...(d?.closure.evidence ?? []), ...this.event().media]);
  }
  relationKind(kind: 'None' | 'Household' | 'Family') {
    const d = this.draft();
    if (!d) return;
    d.reportedRelation.kind = kind;
    if (kind === 'None') {
      d.reportedRelation.id = '';
      d.reportedRelation.source = '';
    }
  }
  mediaList(): ReviewMedia[] {
    const d = this.draft();
    return this.view === 'response' ? this.event().media : this.view === 'closure' ? (d?.closure.evidence ?? []) : (d?.media ?? []);
  }
  private allowed() {
    this.errors.set([]);
    this.notice.set('');
    if (!this.local) {
      this.errors.set(['Practice actions are not available in the live system.']);
      return false;
    }
    if (this.state() !== 'ready') {
      this.errors.set(['No change saved. Your draft is preserved; resolve the service/version state first.']);
      return false;
    }
    return true;
  }
  private finish(result: CommandResult) {
    if (!result.ok) {
      this.errors.set(result.errors);
      if (result.conflict) this.state.set('conflict');
      return false;
    }
    this.notice.set('Saved in this exercise session only. No real report, dispatch or notification was sent.');
    this.toasts.success('Saved in this exercise session.');
    return true;
  }
  async create() {
    if (!this.allowed()) return;
    const d = this.draft();
    if (!d) return;
    const r = this.store.create(d, this.intakeKey, this.access.current());
    if (this.finish(r)) await this.router.navigate(this.link('incident', r.id));
  }
  async saveResource() {
    if (!this.allowed()) return;
    const d = this.resourceDraft();
    if (!d) return;
    const r = this.store.saveResource(d, this.access.current());
    if (this.finish(r)) {
      if (!d.id) await this.router.navigate(this.link('resource-edit', r.id));
      else this.resourceDraft.set(structuredClone(this.resources().find((a) => a.id === r.id)!));
    }
  }
  act(action: 'validate' | 'dispatch' | 'response' | 'propose closure' | 'close' | 'return') {
    if (!this.allowed()) return;
    const d = this.draft();
    if (!d) return;
    const e = structuredClone(this.event());
    e.at = this.eventTime() + '+08:00';
    const result = this.store.act(d, action, this.access.current(), action === 'response' ? e : undefined, this.reviewReason());
    if (this.finish(result)) {
      this.draft.set(structuredClone(this.selected()!));
      if (action === 'response') {
        this.event.set({
          action: 'En route',
          at: '',
          notes: '',
          people: null,
          destination: '',
          receiver: '',
          reference: '',
          confirmed: false,
          media: [],
        });
        this.eventTime.set(localTime());
      }
      this.pruneMedia();
    }
  }
  reload() {
    const current = this.selected();
    this.draft.set(this.view === 'intake' ? newIncident() : current ? structuredClone(current) : null);
    const r = this.resources().find((r) => r.id === this.id());
    if (r) this.resourceDraft.set(structuredClone(r));
    this.errors.set([]);
    this.state.set('ready');
    this.notice.set('Latest exercise record loaded; previous draft discarded.');
  }
  private blankResource(): CommandResource {
    return {
      id: '',
      version: 0,
      name: '',
      kind: 'Team',
      lead: '',
      roster: '',
      shift: '',
      capabilities: '',
      status: 'Needs check',
      rosterReady: false,
      equipmentReady: false,
      commsReady: false,
      notes: '',
      checkedAt: '',
      assignedTo: null,
    };
  }
}
