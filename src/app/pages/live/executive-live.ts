import { Component, DestroyRef, computed, effect, inject, signal, untracked, viewChildren } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule, NgModel } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, FieldLabels, describeError } from '../../core/api-client';
import { Clock } from '../../core/clock';
import { ManilaPipe, dateTime, fmtDate, manilaDay, shownFrom } from '../../core/dates';
import { DidNote } from '../../core/did-note';
import { DisastersApi, canReadDisasters } from '../../core/disasters-api';
import {
  ExecutiveApi,
  ExecutiveComparison,
  ExecutiveContext,
  ExecutiveHistory,
  ExecutiveImprovement,
  ExecutiveKind,
  ExecutiveParams,
  ExecutivePlan,
  ExecutiveReport,
  emptyExecutivePlan,
} from '../../core/executive-api';
import { exportFileName } from '../../core/file-names';
import { plainKey } from '../../core/plain-words';
import { printSheet } from '../../core/print';
import { isRefused } from '../../core/refused-read';
import { reliefLocalTime, reliefTimeFromPHT } from '../../core/relief-time';
import { REPORT_KINDS, comparedFigures, reportView } from '../../core/report-view';
import { reportFigures, reportGaps, reportNotes, sourceNotes } from '../../core/report-words';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import {
  NO_STATES,
  currentFirst,
  eventChoice,
  isEnded,
  readDisasterStates,
  saysEnded,
  type DisasterStates,
  type EventStatus,
} from '../../core/disaster-states';
import { Icon } from '../../core/ui';
import { ServerClock } from '../../core/server-clock';
import { revealRefusals } from '../reveal-alert';
import { PlainRecord } from '../plain-record';
import { AsOf } from './live-bits';
import { OfficeAssignmentHint } from './office-hint';
import { ActionMenu, REPORTS_LIBRARY, ReportPop, ReportsHead, Squares, Steps } from './report-kit';
import { WhoCanNote } from './who-can';

/** What the library shows: one disaster, and some of the person's offices and barangays. */
type Scope = Pick<ExecutiveParams, 'event_id' | 'office_ids' | 'barangay_ids'>;
/** Pages of saved reports read for the cards; a disaster has far fewer. */
const MAX_PAGES = 12;
const sameIds = (a: string[], b: string[]) => a.length === b.length && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const length = (r: ExecutiveReport) => Date.parse(r.manifest.params.through) - Date.parse(r.manifest.params.from);
const sameReportParams = (a: ExecutiveParams, b: ExecutiveParams) =>
  a.kind === b.kind &&
  a.event_id === b.event_id &&
  a.source_basis === b.source_basis &&
  (['from', 'through'] as const).every((k) => Number.isFinite(Date.parse(a[k])) && Date.parse(a[k]) === Date.parse(b[k])) &&
  (a.cutoff === null
    ? b.cutoff === null
    : b.cutoff !== null && Number.isFinite(Date.parse(a.cutoff)) && Date.parse(a.cutoff) === Date.parse(b.cutoff)) &&
  (['office_ids', 'barangay_ids'] as const).every((k) => JSON.stringify([...a[k]].sort()) === JSON.stringify([...b[k]].sort()));
const initialParams = (now: number): ExecutiveParams => {
  const end = new Date(Math.floor(now / 1000) * 1000).toISOString();
  return {
    kind: 'executive',
    event_id: '',
    office_ids: [],
    barangay_ids: [],
    from: new Date(Date.parse(end) - 86400000).toISOString(),
    through: end,
    cutoff: null,
  };
};

/**
 * F4.13 (24 Dec 2026): the improvement form's boxes by the words on screen, so Save with empty ones names them, and a
 * VALIDATION_FAILED from the server names the box too.
 */
const PLAN_BOXES: Readonly<Record<string, string>> = {
  finding: 'What needs to improve',
  barangay: 'Barangay',
  role: 'In charge',
  due: 'Due',
  evidence: 'How we know',
  measure: 'How we will know it is fixed',
  observed: 'When it was seen',
};
const PLAN_LABELS: FieldLabels = {
  '/plan/finding': PLAN_BOXES['finding'],
  '/barangay_id': PLAN_BOXES['barangay'],
  '/office_id': PLAN_BOXES['role'],
  '/plan/owner_role_id': PLAN_BOXES['role'],
  '/plan/due': PLAN_BOXES['due'],
  '/plan/evidence': PLAN_BOXES['evidence'],
  '/plan/success_measure': PLAN_BOXES['measure'],
  '/plan/observed_at': PLAN_BOXES['observed'],
  '/evidence': 'What shows it is done',
};
/** The plan's boxes in the order of the form, for Show both and the history's "what changed". */
const PLAN_KEYS: [keyof ExecutivePlan, string][] = [
  ['finding', PLAN_BOXES['finding']],
  ['owner_role_id', PLAN_BOXES['role']],
  ['due', PLAN_BOXES['due']],
  ['evidence', PLAN_BOXES['evidence']],
  ['success_measure', PLAN_BOXES['measure']],
  ['observed_at', PLAN_BOXES['observed']],
];
/** F4.20 (24 Dec 2026): the history says what the buttons say. */
const PLAN_ACTIONS: Readonly<Record<string, string>> = { create: 'Added', save: 'Changed', close: 'Marked done' };
const stageWord = (stage: string | undefined) => (stage === 'completed' ? 'Done' : stage ? 'Open' : '');
/** F4.8 (24 Dec 2026): each kind downloads under its own name, with the disaster in it. */
export function reportFileName(kindLabel: string, disaster: string | null | undefined, ext: string) {
  return exportFileName([kindLabel.replace(/\s+report$/i, ''), 'report', disaster ?? ''].filter(Boolean).join(' '), ext);
}

/**
 * Sakuna › Reports & executive › Reports (API builds). Six cards, one per kind of report, each with the main figure of
 * its latest saved report (owner, 18 Dec 2026). A card opens the report as charts; + Report makes a new one in a pop-up,
 * and the after-action report carries its improvements. One address: `?snapshot=<id>` is an open report and
 * `?make=<kind>` the New report pop-up (with a disaster's `event` and `from`), so a link and the Back button work.
 * The older addresses of this section lead here (app.routes.ts).
 */
@Component({
  selector: 'app-live-executive',
  imports: [
    WhoCanNote,
    AsOf,
    ReportsHead,
    ReportPop,
    ActionMenu,
    Squares,
    Steps,
    Icon,
    DidNote,
    NgTemplateOutlet,
    PlainRecord,
    ManilaPipe,
    FormsModule,
    OfficeAssignmentHint,
    RouterLink,
  ],
  templateUrl: './executive-live.html',
  styleUrls: ['./reports.css', './report-forms.css'],
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-4); }
  `,
})
export class LiveExecutivePage {
  readonly api = inject(ExecutiveApi);
  private readonly toasts = inject(Toasts);
  private readonly clock = inject(Clock);
  readonly client = inject(ApiClient);
  private readonly disasters = inject(DisastersApi);
  /**
   * F5.8 (24 Dec 2026): the disaster's own SitReps, newest first, so the Situation card shows the latest one even when
   * no situation report was built in Reports.
   */
  readonly sitreps = signal<{ id: string; number: number; created_at: string }[]>([]);
  readonly sitrep = computed(() => {
    const s = this.sitreps()[0],
      event = this.scope()?.event_id;
    return s && event ? { ...s, link: ['/sakuna/disasters', event, 'sitreps', s.id] } : null;
  });
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  readonly queryId = computed(() => this.query().get('snapshot'));
  /** The pop-up on show. */
  readonly pop = signal<'' | 'make' | 'details' | 'earlier' | 'plan' | 'close'>('');
  readonly scope = signal<Scope | null>(null);
  /** The kind whose earlier reports are listed. */
  readonly earlierKind = signal<ExecutiveKind>('executive');
  /** New report: the person is ticking several barangays. */
  readonly several = signal(false);
  /** Improvement: the "seen" time is being changed. */
  readonly seenOpen = signal(false);
  /** Improvements of the latest after-action report, for its card. */
  readonly counts = signal<{ open: number; done: number } | null>(null);
  private opening = '';
  readonly context = signal<ExecutiveContext | null>(null);
  readonly params = signal(initialParams(this.serverClock.now()));
  readonly knowledgeMode = signal<'current' | 'historical'>('current');
  readonly report = signal<ExecutiveReport | null>(null);
  /** Every saved report of the disaster and area on show, newest first. */
  readonly reports = signal<ExecutiveReport[]>([]);
  /** There are more saved reports than the page reads. */
  readonly moreReports = signal(false);
  /**
   * E3 (25 Dec 2026): one saved report outside the person's access makes the server refuse the disaster's whole list. The
   * page emptied itself, with a Try again that never helped and no box to choose another disaster.
   */
  readonly listRefused = signal(false);
  /** P3-7 (26 Dec 2026): when the reports on the cards were read; '' until the disaster's list was. */
  readonly listAt = signal('');
  /** Why the saved reports could not be read, and from when those still on the cards are. */
  readonly listFailure = signal('');
  /** Which disaster, offices and barangays the cards are of. */
  private listFor = '';
  /** The after-action report whose improvements are counted, and when that and the SitReps were read. */
  private countsOf = '';
  private countsAt = '';
  private sitrepsAt = '';
  /** What a card with no report says: "none" only when the list was read. */
  readonly noReport = computed(() =>
    this.busy() && !this.listAt()
      ? 'Loading…'
      : this.listRefused() || (this.listFailure() && !this.listAt())
        ? 'Not shown'
        : 'No report yet',
  );
  /** The disaster's SitReps were never read, so the incidents card, which stands for them too, can't say "No report yet" (30 Dec 2026). */
  private readonly sitrepsUnread = signal(false);
  noReportOf(id: string) {
    return id === 'situation' && this.sitrepsUnread() && this.noReport() === 'No report yet' ? 'Not shown' : this.noReport();
  }
  readonly listSay = computed(() =>
    this.listRefused()
      ? 'One of this disaster’s saved reports can’t be opened with your access, so ' +
        (this.reports().length ? 'not every report is listed here' : 'none can be listed here') +
        '. Choose another disaster or barangay, or ask whoever made the report for a printed copy.'
      : '',
  );
  /** The list holds only reports made for just these offices and barangays, so an empty card says whose it means. */
  readonly noneFor = computed(() => {
    const n = this.context()?.offices.length ?? 0,
      area = this.area();
    if (!n) return '';
    return (
      (this.allOffices() ? (n === 1 ? 'for your office' : 'for your offices') : 'for these offices') +
      (area && area !== 'some' ? ' in ' + this.barangayName(area) : '')
    );
  });
  readonly comparisonId = signal('');
  readonly comparison = signal<ExecutiveComparison | null>(null);
  readonly source = signal<{ ref: string; assessment_id: string; history_id: string | null; record: unknown } | null>(null);
  readonly plans = signal<ExecutiveImprovement[]>([]);
  readonly planCursor = signal<string | null>(null);
  readonly selectedPlan = signal<ExecutiveImprovement | null>(null);
  readonly plan = signal<ExecutivePlan>(emptyExecutivePlan());
  readonly planOffice = signal('');
  readonly planBarangay = signal('');
  readonly latest = signal<ExecutiveImprovement | null>(null);
  readonly history = signal<ExecutiveHistory[]>([]);
  readonly historyCursor = signal<string | null>(null);
  readonly completionEvidence = signal('');
  readonly completionAttested = signal(false);
  /** F4.13 (24 Dec 2026): Save was pressed with empty boxes; they turn red and are named. */
  readonly planTried = signal(false);
  readonly planMissing = computed(() => {
    const p = this.plan(),
      out: string[] = [];
    if (!p.finding.trim()) out.push('finding');
    if (!this.planBarangay()) out.push('barangay');
    if (!p.owner_role_id || !this.planOffice()) out.push('role');
    if (!p.due.trim()) out.push('due');
    if (!p.evidence.trim()) out.push('evidence');
    if (!p.success_measure.trim()) out.push('measure');
    if (!p.observed_at.trim()) out.push('observed');
    return out;
  });
  planBad(box: string) {
    return this.planTried() && this.planMissing().includes(box);
  }
  /** F4.14 (24 Dec 2026): the form's barangays A to Z. */
  readonly planBarangays = computed(() =>
    [...(this.report()?.manifest.params.barangay_ids ?? [])].sort((a, b) => this.barangayName(a).localeCompare(this.barangayName(b))),
  );
  private roleTitle(id: string) {
    return this.context()?.roles.find((r) => r.id === id)?.title ?? '';
  }
  /** F4.17 (24 Dec 2026): Show both, under the form's own words; the rows that differ are marked. */
  readonly clashRows = computed(() => {
    const saved = this.latest();
    if (!saved) return [];
    const mine = this.plan(),
      show = (k: keyof ExecutivePlan, v: string) =>
        k === 'owner_role_id' ? this.roleTitle(v) : k === 'due' ? fmtDate(v) : k === 'observed_at' ? dateTime(v) : v;
    const rows: [string, string, string][] = PLAN_KEYS.map(([k, label]) => [label, show(k, saved.plan[k]), show(k, mine[k])]);
    rows.push(['Status', stageWord(saved.stage), stageWord(this.selectedPlan()?.stage)]);
    if (this.pop() === 'close') rows.push(['What shows it is done', saved.completion, this.completionEvidence()]);
    return rows.map(([label, now, yours]) => ({ label, now: now || '—', yours: yours || '—', differs: (now || '') !== (yours || '') }));
  });
  /** F4.20 (24 Dec 2026): each change in the form's words, who made it, and which boxes changed. */
  readonly historyRows = computed(() => {
    const items = this.history(),
      me = this.access.current().id;
    return items.map((h) => {
      const before = items
        .filter((o) => o.snapshot.version < h.snapshot.version)
        .sort((a, b) => b.snapshot.version - a.snapshot.version)[0]?.snapshot;
      const changed =
        before && h.action !== 'close' ? PLAN_KEYS.filter(([k]) => before.plan[k] !== h.snapshot.plan[k]).map(([, box]) => box) : [];
      return {
        h,
        what: PLAN_ACTIONS[h.action] ?? plainKey(h.action),
        who: h.acting_person_id && h.acting_person_id === me ? 'you' : 'another staff member',
        changed: changed.length ? 'changed ' + changed.join(', ') : '',
      };
    });
  });
  readonly conflict = signal(false);
  readonly requiresReload = signal(false);
  readonly busy = signal(true);
  readonly writing = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  private epoch = 0;
  private listSequence = 0;
  private controller: AbortController | null = null;
  private generateKey = crypto.randomUUID();
  private planKey = crypto.randomUUID();
  private closeKey = crypto.randomUUID();
  private models = viewChildren(NgModel);
  readonly actor = computed(() =>
    JSON.stringify([this.access.current().id, this.access.current().scope, this.access.current().superAdmin, this.access.current().tabs]),
  );
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'reports-and-executive') &&
      can(this.access.current(), 'sakuna', 'Reports & executive', 'View'),
  );
  /** Matrix S S7-DATA-2: a Damage & needs report without needs links to Damage & needs, for whoever can open it. */
  readonly canDamage = computed(() => canOpenSub(this.access.current(), 'sakuna', 'damage-and-needs'));
  readonly kinds = REPORT_KINDS;
  kindLabel(kind: string) {
    return this.kinds.find((k) => k.id === kind)?.label ?? plainKey(kind);
  }
  private readonly ofKind = (kind: ExecutiveKind) => this.reports().filter((r) => r.manifest.kind === kind);
  /** One card per kind: its latest saved report and how many came before it. */
  readonly tiles = computed(() =>
    this.kinds.map((k) => {
      const [latest, ...earlier] = this.ofKind(k.id);
      return {
        ...k,
        latest: latest ?? null,
        tile: latest ? reportView(latest, undefined, null, this.counts()).tile : null,
        earlier: earlier.length ? earlier.length + (this.moreReports() ? '+' : '') + ' earlier' : '',
      };
    }),
  );
  readonly earlier = computed(() => this.ofKind(this.earlierKind()));
  /** The open report as cards. */
  readonly shown = computed(() => {
    const r = this.report();
    return r ? reportView(r, (id) => this.barangayName(id), this.comparison()) : null;
  });
  /** Earlier reports the server can set beside the open one: the same kind, area, cut-off and length of time. */
  readonly comparable = computed(() => {
    const r = this.report();
    if (!r) return [];
    const m = r.manifest;
    return this.reports().filter(
      (o) =>
        o.id !== r.id &&
        o.manifest.kind === m.kind &&
        o.manifest.schema_version === m.schema_version &&
        o.manifest.params.event_id === m.params.event_id &&
        o.manifest.scope_key === m.scope_key &&
        o.manifest.cutoff_mode === m.cutoff_mode &&
        length(o) === length(r) &&
        Date.parse(o.created_at) < Date.parse(r.created_at),
    );
  });
  /** Said when a comparison has no change to show on the cards. */
  readonly compareSay = computed(() => {
    const c = this.comparison();
    if (!c) return '';
    if (!c.compatible) return 'These two reports can’t be compared.';
    return c.rows.some((x) => x.delta !== null)
      ? ''
      : 'No change to show. A change shows only when every barangay gave the figure in both reports.';
  });
  /** The comparison's figures that either report has. */
  readonly differences = computed(() => comparedFigures(this.comparison(), this.report()?.manifest.metrics ?? []));
  /** "" for every barangay, one barangay's id, or "some". */
  private areaOf(ids: string[] | undefined) {
    const all = this.context()?.barangays ?? [];
    return !ids || ids.length === all.length ? '' : ids.length === 1 ? ids[0] : 'some';
  }
  readonly area = computed(() => this.areaOf(this.scope()?.barangay_ids));
  readonly makeArea = computed(() => (this.several() ? 'some' : this.areaOf(this.params().barangay_ids)));
  readonly allOffices = computed(() => (this.scope()?.office_ids.length ?? 0) === (this.context()?.offices.length ?? 0));
  /** Where the open report looks, said only when it is not everywhere. */
  readonly reportArea = computed(() => {
    const ids = this.report()?.manifest.params.barangay_ids ?? [];
    if (!this.areaOf(ids)) return '';
    return ids.length > 3 ? ids.length + ' barangays' : this.barangayNames(ids);
  });
  readonly currentScoped = computed(() => this.params().source_basis === 'current_scoped');
  readonly supportsCurrentScoped = computed(() => ['situation', 'vulnerability', 'evacuation'].includes(this.params().kind));
  /**
   * E4 (25 Dec 2026): the server numbers an Incidents report together with the disaster's SitReps and counts the time to
   * the next SitRep from it. One made for a single barangay silently became SitRep 4, so the box says it first.
   */
  readonly takesNumber = computed(() => {
    const p = this.params(),
      event = this.context()?.events.find((e) => e.id === p.event_id);
    if (p.kind !== 'situation') return '';
    return (
      'An Incidents report counts as the disaster’s next SitRep: it takes the next number' +
      (event && isEnded(this.states(), event) ? '.' : ', and the time to the next one starts again.')
    );
  });
  /** What is wrong with the period, said beside the dates before anything is sent. */
  readonly periodProblem = computed(() => {
    const p = this.params(),
      // The clock's tick clears "in the future" by itself once that time has come.
      now = this.serverClock.now(Math.max(this.clock.now(), Date.now())),
      from = Date.parse(p.from),
      through = Date.parse(p.through);
    if (!Number.isFinite(from)) return 'Choose when the period starts.';
    if (!Number.isFinite(through)) return 'Choose when the period ends.';
    if (through > now) return 'The end time can’t be in the future.';
    // Edge matrix J34 (25 Dec 2026): the same minute twice covers no time at all.
    if (from >= through) return 'The period must start before it ends.';
    if (through - from > 366 * 86400000) return 'Choose a period of 366 days or less.';
    const cutoff = this.knowledgeMode() === 'historical' && p.cutoff ? Date.parse(p.cutoff) : NaN;
    if (cutoff > now) return 'The cut-off can’t be in the future.';
    if (through > cutoff) return 'The cut-off can’t be before the period ends.';
    return '';
  });
  readonly figures = computed(() => reportFigures(this.report()?.manifest.metrics ?? []));
  readonly gaps = computed(() => (this.report() ? reportGaps(this.report()!.manifest) : ''));
  readonly notes = computed(() => (this.report() ? reportNotes(this.report()!.manifest) : []));
  readonly sourceNotes = sourceNotes;
  readonly localTime = reliefLocalTime;
  readonly json = (v: unknown) => JSON.stringify(v, null, 2);
  /** Who can be put in charge: the roles of the report's offices, or of the plan's own office once it is saved. */
  readonly owners = computed(() => {
    const c = this.context(),
      r = this.report(),
      saved = this.selectedPlan();
    if (!c || !r) return [];
    const ids = saved ? [saved.office_id] : r.manifest.params.office_ids;
    return c.offices
      .filter((o) => ids.includes(o.id))
      .map((o) => ({ ...o, roles: c.roles.filter((x) => x.office === o.name).sort((a, b) => a.title.localeCompare(b.title)) }))
      .filter((o) => o.roles.length);
  });
  ownerName(p: ExecutiveImprovement) {
    return this.context()?.roles.find((r) => r.id === p.plan.owner_role_id)?.title ?? this.officeName(p.office_id);
  }
  /** Open ones first, the nearest due date first; then the ones that are done. */
  readonly sortedPlans = computed(() =>
    [...this.plans()].sort(
      (a, b) =>
        Number(a.stage === 'completed') - Number(b.stage === 'completed') ||
        (a.stage === 'completed' ? (b.completed_at ?? '').localeCompare(a.completed_at ?? '') : a.plan.due.localeCompare(b.plan.due)),
    ),
  );
  /** The add button fills the last row of improvements; with a full last row it goes to the card's top. */
  readonly addTile = computed(() => this.permission('Edit improvements') && (!this.plans().length || this.plans().length % 3 !== 0));
  /** "Seen today, 18 Dec 2026". */
  readonly seen = computed(() => {
    const at = this.plan().observed_at;
    if (!at) return 'When it was seen';
    return 'Seen ' + (manilaDay(at) === this.serverClock.today() ? 'today, ' : '') + fmtDate(at);
  });
  constructor() {
    revealRefusals(() => this.error());
    effect(() => {
      this.actor();
      untracked(() => {
        this.clear();
        if (this.canView()) void this.load();
        else this.busy.set(false);
      });
    });
    effect(() => {
      this.query();
      untracked(() => this.follow());
    });
    // A box as it opens, or none: what the person types or chooses from there on is theirs.
    effect(() => {
      this.pop();
      untracked(() => this.typed.settled());
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
  }
  permission(action: string) {
    return this.canView() && can(this.access.current(), 'sakuna', 'Reports & executive', action);
  }
  legacyProvenance(r: ExecutiveReport) {
    return r.manifest.schema_version === 'S09-1' ? r.manifest.provenance : [];
  }
  aggregateProvenance(r: ExecutiveReport) {
    return r.manifest.schema_version === 'S09-2' ? r.manifest.provenance : [];
  }
  readonly w = plainKey;
  readonly when = dateTime;
  officeName(id: string) {
    return this.context()?.offices.find((o) => o.id === id)?.name || 'Office not in your list';
  }
  officeNames(ids: string[] | null | undefined) {
    return (ids ?? []).map((id) => this.officeName(id)).join(', ');
  }
  barangayNames(ids: string[] | null | undefined) {
    return (ids ?? []).map((id) => this.barangayName(id)).join(', ');
  }
  barangayName(id: string) {
    return this.context()?.barangays.find((b) => b.id === id)?.name || 'Barangay not in your list';
  }
  private clearAttestation() {
    for (const m of this.models()) if (String(m.name) === 'completion-attested') m.control.setValue(false);
    this.completionAttested.set(false);
    this.closeKey = crypto.randomUUID();
  }
  private clear() {
    this.epoch++;
    this.listSequence++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.context.set(null);
    this.params.set(initialParams(this.serverClock.now()));
    this.knowledgeMode.set('current');
    this.report.set(null);
    this.clearLibrary();
    this.scope.set(null);
    this.pop.set('');
    this.opening = '';
    this.comparison.set(null);
    this.comparisonId.set('');
    this.source.set(null);
    this.plans.set([]);
    this.planCursor.set(null);
    this.selectedPlan.set(null);
    this.plan.set(emptyExecutivePlan());
    this.planTried.set(false);
    this.planOffice.set('');
    this.planBarangay.set('');
    this.latest.set(null);
    this.history.set([]);
    this.historyCursor.set(null);
    this.completionEvidence.set('');
    this.clearAttestation();
    this.conflict.set(false);
    this.requiresReload.set(false);
    this.error.set('');
    this.notice.set('');
    this.busy.set(true);
    this.writing.set(false);
    this.generateKey = crypto.randomUUID();
    this.planKey = crypto.randomUUID();
  }
  private handle(error: unknown, labels?: FieldLabels) {
    if (error instanceof ApiError && [401, 403].includes(error.status)) {
      this.clear();
      this.busy.set(false);
      this.error.set(describeError(error));
      return;
    }
    this.error.set(describeError(error, labels));
  }
  /**
   * E3: a refusal has two causes. The person's access to reports changed, and then everything goes, as before; or one
   * saved report holds records they may not open. What the server now gives them to choose from tells which.
   */
  private async oneLocked(error: unknown): Promise<boolean> {
    const had = this.context();
    if (!had || !isRefused(error)) return false;
    try {
      const now = await this.api.context(this.controller?.signal);
      const kept = (a: { id: string }[], b: { id: string }[]) => a.every((x) => b.some((y) => y.id === x.id));
      return kept(had.offices, now.offices) && kept(had.barangays, now.barangays);
    } catch {
      return false;
    }
  }
  async load() {
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const context = await this.api.context(this.controller?.signal);
      if (epoch !== this.epoch) return;
      // F4.1 (24 Dec 2026): the newest disaster first, and the library opens on it unless the address names one. Live
      // test 24 Dec: the disasters still going on come before the ended ones (by the server's `open`), so it opens on an
      // open disaster rather than a completed one. Live run L1.2 (25 Dec 2026): an older server's list doesn't say which
      // are over (New report opened on a drought that had ended), so the disaster register does.
      const states = saysEnded(context.events)
        ? NO_STATES
        : await readDisasterStates(this.disasters, canReadDisasters(this.access.current()), this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.states.set(states);
      const events = currentFirst(context.events, states);
      this.context.set({ ...context, events, barangays: [...context.barangays].sort((a, b) => a.name.localeCompare(b.name)) });
      // N6 (25 Dec 2026): a link to a disaster that isn't in the list leaves the box empty and says so, never another one.
      const asked = this.query().get('event'),
        // Edge matrix O8 (25 Dec 2026): the disaster and the barangay chosen stay on reload and on Back.
        area = context.barangays.find((b) => b.name === this.query().get('barangay'));
      this.unknownEvent.set(!!asked && !events.some((e) => e.id === asked));
      this.scope.set({
        event_id: this.unknownEvent() ? '' : asked || events[0]?.id || '',
        office_ids: context.offices.map((o) => o.id),
        barangay_ids: area ? [area.id] : context.barangays.map((b) => b.id),
      });
      this.params.update((p) => ({ ...p, ...this.scope()! }));
      if (this.queryId()) await this.open(this.queryId()!);
      else await this.loadLibrary();
      if (epoch === this.epoch) this.follow();
    } catch (e) {
      if (epoch === this.epoch && (e as Error)?.name !== 'AbortError') this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** What the open box holds that isn't sent yet: closing it (Escape, Close, Cancel) or leaving the page asks first. */
  readonly typed = typedWork({
    read: () => {
      const pop = this.pop();
      if (pop === 'make') return { params: this.params(), several: this.several(), knows: this.knowledgeMode() };
      if (pop === 'plan') return { plan: this.plan(), barangay: this.planBarangay() };
      return pop === 'close' ? { proof: this.completionEvidence().trim(), checked: this.completionAttested() } : {};
    },
    ask: () =>
      this.pop() === 'make'
        ? 'This report isn’t made yet. Discard what you chose?'
        : this.pop() === 'plan'
          ? 'This improvement isn’t saved. Discard what you typed?'
          : 'This improvement isn’t marked as done yet. Discard what you typed?',
  });
  /** The address named a disaster that is not in the person's list. */
  private readonly unknownEvent = signal(false);
  /** N6: what in the address could not be used, said on the page or in the New report pop-up until it is chosen. */
  readonly linkNote = computed(() => {
    const make = this.query().get('make'),
      making = this.pop() === 'make';
    const noEvent = this.unknownEvent() && !(making ? this.params().event_id : this.scope()?.event_id) && !this.report();
    return [
      make !== null && this.canView() && !!this.context() && !this.permission('Generate reports')
        ? 'Your access lets you read reports but not make them. Ask the person who manages Access control for “Generate reports”.'
        : '',
      noEvent ? 'The link names a disaster that isn’t in your list. Choose the disaster.' : '',
      making && make && !this.kinds.some((k) => k.id === make)
        ? 'The link names a kind of report that doesn’t exist. Choose the kind you need.'
        : '',
    ]
      .filter(Boolean)
      .join(' ');
  });
  /** Shows what the address asks for: a saved report, the New report pop-up, or the latest report of a kind. */
  private follow() {
    const q = this.query(),
      id = q.get('snapshot');
    if (!this.context() || !this.canView()) return;
    // The browser's Back, or another report's address, asks before an open box with something typed is lost, as Close
    // does (25 Dec 2026). "Stay" puts the report back in the address.
    const open = this.report()?.id;
    if (open && id !== open && id !== this.opening && !this.typed.leave()) {
      this.show(open);
      return;
    }
    if (id) {
      if (id !== this.report()?.id && id !== this.opening) void this.open(id);
      return;
    }
    if (this.report()) this.closeReport();
    const kind = (name: string) => this.kinds.find((k) => k.id === q.get(name))?.id;
    if (q.has('make') && this.pop() !== 'make') this.startMake(kind('make') ?? 'executive', q.get('from'));
    const latest = kind('open') && this.ofKind(kind('open')!)[0];
    if (latest) this.show(latest.id, true);
  }
  /** Puts a report (or, with none, the six cards) in the address; the page follows it. */
  show(id: string | null, replace = this.query().has('make')) {
    void this.router.navigate([REPORTS_LIBRARY], {
      queryParams: { ...(id ? { snapshot: id } : {}), ...this.where() },
      replaceUrl: replace,
    });
  }
  /** O8: the disaster and barangay on show, for the address; nothing for the ones the library opens on by itself. */
  private where(): Record<string, string> {
    const c = this.context(),
      s = this.scope();
    if (!c || !s) return {};
    const one = c.barangays.length > 1 && s.barangay_ids.length === 1 && c.barangays.find((b) => b.id === s.barangay_ids[0]);
    return {
      ...(s.event_id && s.event_id !== c.events[0]?.id ? { event: s.event_id } : {}),
      ...(one ? { barangay: one.name } : {}),
    };
  }
  /**
   * Opens the New report pop-up. It starts with the kind asked for (or the open report's), the disaster and area on show,
   * every office the person may use and the last 24 hours. Sakuna step 3: from a disaster's SitReps the period starts at
   * its last SitRep (`from`).
   */
  startMake(kind?: ExecutiveKind, from: string | null = null) {
    const c = this.context(),
      s = this.scope();
    if (!c || !s || !this.permission('Generate reports')) return;
    const since = from ? Date.parse(from) : NaN;
    this.params.set({ ...initialParams(this.serverClock.now()), ...s, office_ids: c.offices.map((o) => o.id) });
    if (since < this.serverClock.now()) this.params.update((p) => ({ ...p, from: new Date(since).toISOString() }));
    this.knowledgeMode.set('current');
    this.several.set(this.area() === 'some');
    this.setKind(kind ?? this.report()?.manifest.kind ?? 'executive');
    this.error.set('');
    this.notice.set('');
    this.pop.set('make');
  }
  closePop() {
    if (!this.typed.leave()) return;
    const making = this.pop() === 'make';
    this.pop.set('');
    this.error.set('');
    this.notice.set('');
    this.conflict.set(false);
    if (making && this.query().has('make')) this.show(null, true);
  }
  setParam<K extends keyof ExecutiveParams>(key: K, value: ExecutiveParams[K]) {
    this.params.update((p) => {
      const next = { ...p, [key]: value };
      if (key === 'kind' && !['situation', 'vulnerability', 'evacuation'].includes(String(value))) delete next.source_basis;
      return next;
    });
    this.generateKey = crypto.randomUUID();
  }
  /** The kind also sets where its figures come from: current records where the report can use them. */
  setKind(kind: ExecutiveKind) {
    this.setParam('kind', kind);
    if (this.supportsCurrentScoped()) this.setSourceBasis('current_scoped');
  }
  /** Live test F4.1 (24 Dec 2026): a disaster's name in the pickers, "(ended)" once the server says it is completed. */
  eventLabel(e: EventStatus & { name: string }) {
    return eventChoice(e, this.states());
  }
  /** Each disaster's state from the register, when the server's own list doesn't say. */
  private readonly states = signal<DisasterStates>(NO_STATES);
  /** The library follows the disaster at once. */
  pickEvent(id: string) {
    this.setScope({ event_id: id });
  }
  pickArea(value: string) {
    if (value !== 'some') this.setScope({ barangay_ids: value ? [value] : (this.context()?.barangays ?? []).map((b) => b.id) });
  }
  everyOffice() {
    this.setScope({ office_ids: (this.context()?.offices ?? []).map((o) => o.id) });
  }
  private setScope(change: Partial<Scope>) {
    this.scope.update((s) => (s ? { ...s, ...change } : s));
    void this.loadLibrary();
    this.show(this.queryId(), true);
  }
  pickMakeArea(value: string) {
    this.several.set(value === 'some');
    if (value === 'some') this.chooseAll('barangay_ids', false);
    else if (value) this.setParam('barangay_ids', [value]);
    else this.chooseAll('barangay_ids', true);
  }
  /**
   * Makes the same report again with today's data: the pop-up opens with the saved report's settings, and its period,
   * just as long, now ends at this moment (F4.12, 24 Dec 2026), so the new one can be set beside the saved one.
   */
  useSavedParams() {
    const r = this.report();
    if (!r || this.busy() || this.writing()) return;
    const saved = structuredClone(r.manifest.params),
      now = initialParams(this.serverClock.now()),
      span = Date.parse(saved.through) - Date.parse(saved.from);
    const from = Number.isFinite(span) && span > 0 ? new Date(Date.parse(now.through) - span).toISOString() : now.from;
    this.params.set({ ...saved, from, through: now.through, cutoff: null });
    this.knowledgeMode.set('current');
    this.several.set(this.areaOf(r.manifest.params.barangay_ids) === 'some');
    this.generateKey = crypto.randomUUID();
    this.pop.set('make');
  }
  setTime(key: 'from' | 'through' | 'cutoff', value: string) {
    this.setParam(key, reliefTimeFromPHT(value) || (key === 'cutoff' ? null : ''));
  }
  setSourceBasis(basis: string) {
    const { source_basis: ignored, ...params } = this.params();
    this.params.set(
      basis === 'current_scoped' && this.supportsCurrentScoped() ? { ...params, source_basis: 'current_scoped', cutoff: null } : params,
    );
    if (basis === 'current_scoped') this.knowledgeMode.set('current');
    this.generateKey = crypto.randomUUID();
  }
  setKnowledgeMode(mode: 'current' | 'historical') {
    if (this.currentScoped() && mode === 'historical') return;
    this.knowledgeMode.set(mode);
    this.setParam('cutoff', mode === 'current' ? null : (this.params().cutoff ?? this.params().through));
  }
  toggleScope(key: 'office_ids' | 'barangay_ids', id: string, value: boolean) {
    const ids = this.params()[key];
    this.setParam(key, value ? [...new Set([...ids, id])] : ids.filter((old) => old !== id));
  }
  chooseAll(key: 'office_ids' | 'barangay_ids', all: boolean) {
    const list = key === 'office_ids' ? this.context()?.offices : this.context()?.barangays;
    this.setParam(key, all ? (list ?? []).map((v) => v.id) : []);
  }
  private sameScope(r: ExecutiveReport) {
    const s = this.scope(),
      p = r.manifest.params;
    return !!s && s.event_id === p.event_id && sameIds(s.office_ids, p.office_ids) && sameIds(s.barangay_ids, p.barangay_ids);
  }
  /** The saved reports of an open report's own area, to compare it with; nothing to read when they are on hand. */
  private async beside(r: ExecutiveReport) {
    if (this.sameScope(r) && this.reports().length) return;
    const { event_id, office_ids, barangay_ids } = r.manifest.params;
    this.scope.set({ event_id, office_ids, barangay_ids });
    await this.loadLibrary(true);
  }
  /** F5.8: the disaster's SitReps; the disaster's own page lists them too. A failure is said, and their card says no "none". */
  private async loadSitreps(event: string, live: () => boolean) {
    try {
      const it = await this.disasters.get(event, this.controller?.signal);
      if (!live()) return;
      const all = (it.sitrep?.reports ?? []).filter((r) => r.kind === 'sitrep');
      this.sitreps.set([...all].sort((a, b) => b.number - a.number));
      this.sitrepsAt = new Date().toISOString();
      this.sitrepsUnread.set(false);
    } catch (e) {
      const had = this.sitreps().length > 0,
        // Someone without the disaster's page has no SitReps to miss: left out, as before.
        refused = e instanceof ApiError && (e.status === 403 || e.status === 404);
      if (!live() || (refused && !had)) return;
      if (!had) this.sitrepsUnread.set(true);
      if (!this.listFailure())
        this.listFailure.set('The disaster’s SitReps could not be read' + (had ? ' again.' + shownFrom(this.sitrepsAt) : '.'));
    }
  }
  private clearLibrary() {
    this.reports.set([]);
    this.moreReports.set(false);
    this.listRefused.set(false);
    this.counts.set(null);
    this.sitreps.set([]);
    this.sitrepsUnread.set(false);
    this.listAt.set('');
    this.listFailure.set('');
    this.listFor = '';
    this.countsOf = '';
  }
  /**
   * Reads the disaster's saved reports. P3-7 (26 Dec 2026): the cards stay while they are read again and when that fails;
   * those of another disaster, office or barangay go at once.
   */
  async loadLibrary(keepError = false) {
    const s = this.scope(),
      key = JSON.stringify(s),
      sequence = ++this.listSequence,
      epoch = this.epoch,
      live = () => epoch === this.epoch && sequence === this.listSequence;
    if (key !== this.listFor) this.clearLibrary();
    this.listFailure.set('');
    if (!s?.event_id || !s.office_ids.length || !s.barangay_ids.length) return this.clearLibrary();
    this.listFor = key;
    void this.loadSitreps(s.event_id, live);
    this.busy.set(true);
    const all: ExecutiveReport[] = [],
      list = () => this.reports.set(all.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)));
    try {
      let cursor: string | null = null;
      for (let page = 0; page < MAX_PAGES && (page === 0 || cursor); page++) {
        const got: { items: ExecutiveReport[]; next_cursor: string | null } = await this.api.list(
          s,
          cursor ?? undefined,
          this.controller?.signal,
        );
        if (!live()) return;
        all.push(...got.items);
        cursor = got.next_cursor;
      }
      list();
      this.moreReports.set(!!cursor);
      this.listRefused.set(false);
      this.listAt.set(new Date().toISOString());
      if (!keepError) this.error.set('');
      await this.countPlans(live);
    } catch (e) {
      const locked = live() && (await this.oneLocked(e));
      if (!live()) return;
      if (locked) {
        list();
        this.moreReports.set(false);
        this.listRefused.set(true);
        this.listAt.set(new Date().toISOString());
        if (!keepError) this.error.set('');
      } else if (e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
      else this.listFailure.set(describeError(e) + shownFrom(this.listAt()));
    } finally {
      if (live()) this.busy.set(false);
    }
  }
  /**
   * How many improvements of the latest after-action report are open. When they can't be counted, the card says "–"; one
   * counted before keeps its figure, and the page says from when that is.
   */
  private async countPlans(live: () => boolean) {
    const latest = this.ofKind('afteraction')[0];
    if (latest?.id !== this.countsOf) this.counts.set(null);
    if (!latest) return;
    try {
      const { items } = await this.api.improvements(latest.id, undefined, this.controller?.signal);
      const done = items.filter((p) => p.stage === 'completed').length;
      if (!live()) return;
      this.counts.set({ open: items.length - done, done });
      this.countsOf = latest.id;
      this.countsAt = new Date().toISOString();
    } catch {
      if (live() && this.counts()) this.listFailure.set('The improvements could not be counted again.' + shownFrom(this.countsAt));
    }
  }
  async generate() {
    if (
      !this.access.signedIn() ||
      this.access.signedIn()?.id !== this.access.current().id ||
      this.access.viewingAs() ||
      !this.permission('Generate reports') ||
      this.busy() ||
      this.writing()
    )
      return;
    const epoch = this.epoch,
      actor = this.actor(),
      params = structuredClone(this.params());
    if (!params.event_id || !params.office_ids.length || !params.barangay_ids.length) {
      this.error.set('Choose a disaster and at least one office and barangay.');
      return;
    }
    if (this.currentScoped() && (!this.supportsCurrentScoped() || params.cutoff !== null)) {
      this.error.set('Current scoped sources require a supported basic template and current server knowledge.');
      return;
    }
    if (this.knowledgeMode() === 'historical' && (!params.cutoff || !Number.isFinite(Date.parse(params.cutoff)))) {
      this.error.set(
        'A past cutoff time is needed. Enter a valid date and time, or choose What the system knows now. The saved report and your other input are kept.',
      );
      return;
    }
    // Said beside the dates; nothing is sent.
    if (this.periodProblem()) {
      this.error.set('');
      return;
    }
    if (this.knowledgeMode() === 'current') params.cutoff = null;
    this.writing.set(true);
    try {
      const r = await this.api.generate(
        params,
        this.generateKey,
        () =>
          epoch === this.epoch &&
          actor === this.actor() &&
          !!this.access.signedIn() &&
          this.access.signedIn()?.id === this.access.current().id &&
          !this.access.viewingAs() &&
          this.permission('Generate reports') &&
          sameReportParams(params, this.params()),
      );
      if (epoch !== this.epoch) return;
      this.applyReport(r);
      // Sent and saved: making it again with the same settings takes the latest data.
      this.generateKey = crypto.randomUUID();
      if (this.sameScope(r)) this.reports.update((rows) => [r, ...rows.filter((old) => old.id !== r.id)]);
      this.toasts.success('Report saved.');
      this.notice.set('');
      this.error.set('');
      this.pop.set('');
      this.show(r.id);
      void this.beside(r);
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  private applyReport(r: ExecutiveReport) {
    this.report.set(r);
    this.comparison.set(null);
    this.comparisonId.set('');
    this.source.set(null);
    this.plans.set([]);
    this.planCursor.set(null);
    this.selectedPlan.set(null);
    this.plan.set(emptyExecutivePlan());
    this.planTried.set(false);
    this.latest.set(null);
    this.history.set([]);
    this.historyCursor.set(null);
    this.conflict.set(false);
    this.requiresReload.set(false);
    this.completionEvidence.set('');
    this.clearAttestation();
    this.planOffice.set(r.manifest.params.office_ids[0] || '');
    this.planBarangay.set(r.manifest.params.barangay_ids[0] || '');
    this.planKey = crypto.randomUUID();
  }
  /** Back to the six cards. */
  closeReport() {
    this.report.set(null);
    this.comparison.set(null);
    this.comparisonId.set('');
    this.source.set(null);
    this.selectedPlan.set(null);
    this.notice.set('');
    this.pop.set('');
    // Its improvements may have changed while it was open.
    void this.loadLibrary();
  }
  async open(id: string) {
    if (this.writing()) return;
    const epoch = this.epoch;
    this.opening = id;
    this.busy.set(true);
    try {
      const r = await this.api.get(id, this.controller?.signal);
      if (epoch !== this.epoch || this.opening !== id) return;
      this.applyReport(r);
      this.pop.set('');
      this.notice.set('');
      this.error.set('');
      if (r.manifest.kind === 'afteraction') await this.loadPlans();
      if (epoch === this.epoch) await this.beside(r);
    } catch (e) {
      const locked = epoch === this.epoch && (await this.oneLocked(e));
      if (epoch === this.epoch) {
        if (locked || (e instanceof ApiError && e.status === 404)) this.report.set(null);
        if (locked) this.error.set('This saved report can’t be opened with your access. Ask whoever made it for a printed copy.');
        else this.handle(e);
        if (this.canView() && this.context() && !this.report() && !this.reports().length) await this.loadLibrary(true);
      }
    } finally {
      if (epoch === this.epoch) {
        if (this.opening === id) this.opening = '';
        this.busy.set(false);
      }
    }
  }
  /**
   * FI-56 (24 Dec 2026): the open saved report on A4, from the figures on screen: each figure with its validated and
   * not-yet-validated values, then the notes. Anyone who can open the report can print it; Excel and the data file stay
   * with Export reports. Nothing is sent or stored.
   */
  printReport() {
    const r = this.report();
    if (!r) return;
    const p = r.manifest.params;
    const event = this.context()?.events.find((e) => e.id === p.event_id)?.name;
    printSheet({
      title: this.kindLabel(p.kind) + ' report',
      lines: [
        event ? 'Disaster: ' + event : '',
        this.reportArea() ? 'Barangays: ' + this.reportArea() : 'Every barangay in the report',
        'Period: ' + dateTime(p.from) + ' to ' + dateTime(p.through) + ' · saved ' + dateTime(r.created_at),
        this.gaps(),
        ...this.notes(),
        // Details says these beside each source; the sheet has no such list, so each line names its source.
        ...(r.manifest.current_sources ?? [])
          .filter((s) => s.reasons.length)
          .map((s) => this.w(s.source) + ': ' + sourceNotes(s).join(' ')),
      ],
      heads: ['Figure', 'Validated', 'Not validated yet', 'No data from'],
      rows: this.figures().map((f) => [f.label, f.validated, f.preliminary, f.missing]),
      empty: 'This report has no figures.',
      by: this.access.current().role,
    });
  }
  /** Section 32 (Kim, 18 Dec 2026): Excel is a real workbook in the portal's greens; the server still offers CSV. */
  async export(format: 'json' | 'xlsx') {
    const r = this.report();
    if (!r || !this.permission('Export reports') || this.busy() || this.writing()) return;
    const epoch = this.epoch;
    this.writing.set(true);
    try {
      const blob = await this.api.export(r.id, format, this.controller?.signal);
      if (epoch !== this.epoch) return;
      if (format === 'json') {
        const returned = JSON.parse(await blob.text());
        if (JSON.stringify(returned) !== JSON.stringify(r))
          throw new Error('The export differs from the loaded saved report. Reload and review before downloading.');
      }
      if (epoch !== this.epoch) return;
      const name = reportFileName(this.kindLabel(r.manifest.params.kind), r.manifest.event_name, format);
      const url = URL.createObjectURL(blob);
      try {
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
      } finally {
        URL.revokeObjectURL(url);
      }
      this.toasts.success('Downloaded ' + name + '.');
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  /** Sets the open report beside an earlier one at once; none takes the changes away. */
  async compare(id: string) {
    const r = this.report();
    this.comparisonId.set(id);
    this.comparison.set(null);
    if (!r || !id) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const c = await this.api.compare(r.id, id, this.controller?.signal);
      if (epoch === this.epoch && this.comparisonId() === id && this.report()?.id === r.id) this.comparison.set(c);
    } catch (e) {
      if (epoch === this.epoch) {
        this.comparisonId.set('');
        this.handle(e);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async inspectSource(ref: string) {
    const r = this.report();
    if (!r || this.busy()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const link = await this.api.provenance(r.id, ref, this.controller?.signal);
      const bundle = await this.client.get<{ assessment: unknown }>(link.route, { signal: this.controller?.signal });
      if (epoch === this.epoch) this.source.set({ ref, ...link, record: bundle });
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async loadPlans(more = false) {
    const r = this.report();
    if (!r) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const page = await this.api.improvements(r.id, more ? (this.planCursor() ?? undefined) : undefined, this.controller?.signal);
      if (epoch === this.epoch) {
        this.plans.set(more ? [...this.plans(), ...page.items] : page.items);
        this.planCursor.set(page.next_cursor);
        this.error.set('');
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  setPlan<K extends keyof ExecutivePlan>(key: K, value: ExecutivePlan[K]) {
    this.plan.update((p) => ({ ...p, [key]: value }));
    this.planKey = crypto.randomUUID();
    this.clearAttestation();
  }
  setPlanTime(value: string) {
    this.setPlan('observed_at', reliefTimeFromPHT(value));
  }
  /** The role in charge also says which office the improvement belongs to. */
  setOwner(roleId: string) {
    const office = this.owners().find((o) => o.roles.some((r) => r.id === roleId));
    if (office && !this.selectedPlan()) this.planOffice.set(office.id);
    this.setPlan('owner_role_id', roleId);
  }
  setPlanBarangay(id: string) {
    this.planBarangay.set(id);
    this.planKey = crypto.randomUUID();
    this.clearAttestation();
  }
  /** A blank plan, seen now unless the person changes it. */
  newPlan() {
    this.planTried.set(false);
    this.notice.set('');
    this.selectedPlan.set(null);
    this.plan.set({ ...emptyExecutivePlan(), observed_at: initialParams(this.serverClock.now()).through });
    this.planBarangay.set('');
    this.seenOpen.set(false);
    this.error.set('');
    this.pop.set('plan');
    this.latest.set(null);
    this.history.set([]);
    this.historyCursor.set(null);
    this.requiresReload.set(false);
    this.conflict.set(false);
    this.completionEvidence.set('');
    this.clearAttestation();
    this.planKey = crypto.randomUUID();
  }
  private applyPlan(p: ExecutiveImprovement) {
    this.planTried.set(false);
    this.selectedPlan.set(p);
    this.plan.set(structuredClone(p.plan));
    this.planOffice.set(p.office_id);
    this.planBarangay.set(p.barangay_id);
    this.latest.set(null);
    this.conflict.set(false);
    this.requiresReload.set(false);
    this.completionEvidence.set('');
    this.clearAttestation();
    this.planKey = crypto.randomUUID();
  }
  async openPlan(id: string, pop: 'plan' | 'close' = 'plan') {
    const epoch = this.epoch;
    if (this.busy() || this.writing()) return;
    this.busy.set(true);
    try {
      const p = await this.api.improvement(id, this.controller?.signal);
      if (epoch === this.epoch) {
        this.applyPlan(p);
        this.error.set('');
        this.seenOpen.set(false);
        this.pop.set(pop);
        this.typed.settled();
        await this.loadHistory();
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  dirtyPlan() {
    const p = this.selectedPlan();
    return !!p && JSON.stringify(p.plan) !== JSON.stringify(this.plan());
  }
  async savePlan() {
    const r = this.report();
    if (!r || !this.permission('Edit improvements') || this.busy() || this.writing() || this.conflict() || this.requiresReload()) return;
    const epoch = this.epoch,
      p = this.selectedPlan(),
      plan = structuredClone(this.plan());
    const missing = this.planMissing();
    if (missing.length) {
      this.planTried.set(true);
      if (missing.includes('observed')) this.seenOpen.set(true);
      this.error.set('Fill in the boxes in red: ' + missing.map((k) => PLAN_BOXES[k]).join(', ') + '. Nothing was saved.');
      return;
    }
    this.writing.set(true);
    try {
      const saved = p
        ? await this.api.save(p.id, { client_uuid: this.planKey, expected_version: p.version, plan })
        : await this.api.create({
            client_uuid: this.planKey,
            report_id: r.id,
            barangay_id: this.planBarangay(),
            office_id: this.planOffice(),
            plan,
          });
      if (epoch !== this.epoch) return;
      this.applyPlan(saved);
      this.typed.settled();
      this.requiresReload.set(true);
      this.toasts.success('Improvement saved.');
      this.error.set('');
      await this.refreshPlan(saved.id, epoch);
      // It closes once the page shows what was saved; when that failed, it stays open with the Reload button.
      if (epoch === this.epoch && !this.requiresReload()) this.pop.set('');
    } catch (e) {
      if (epoch === this.epoch) this.failedPlan(e);
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  /** F4.19 (24 Dec 2026): typing the proof keeps the tick; Mark done sends the words in the box at that moment. */
  setCompletion(value: string) {
    this.completionEvidence.set(value);
    this.closeKey = crypto.randomUUID();
  }
  attest(value: boolean) {
    this.completionAttested.set(value);
    this.closeKey = crypto.randomUUID();
  }
  async closePlan() {
    const p = this.selectedPlan();
    if (!p || !this.permission('Close improvements') || this.busy() || this.writing() || this.conflict() || this.requiresReload()) return;
    if (this.dirtyPlan() || !this.completionAttested() || !this.completionEvidence().trim()) {
      this.error.set('Say what shows it is done, then tick the box.');
      return;
    }
    const epoch = this.epoch;
    this.writing.set(true);
    try {
      const saved = await this.api.close(p.id, {
        client_uuid: this.closeKey,
        expected_version: p.version,
        evidence: this.completionEvidence(),
        attested: true,
      });
      if (epoch !== this.epoch) return;
      this.applyPlan(saved);
      this.typed.settled();
      this.requiresReload.set(true);
      this.toasts.success('Improvement marked as done.');
      this.error.set('');
      await this.refreshPlan(saved.id, epoch);
      // It closes once the page shows what was saved; when that failed, it stays open with the Reload button.
      if (epoch === this.epoch && !this.requiresReload()) this.pop.set('');
    } catch (e) {
      if (epoch === this.epoch) this.failedPlan(e);
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  /**
   * F4.17 (24 Dec 2026): a newer version saved by someone else is said once, in the box above the form, with Show both;
   * the general "reload it" line would contradict it.
   */
  private failedPlan(e: unknown) {
    if (e instanceof ApiError && e.status === 409) {
      this.error.set('');
      this.conflict.set(true);
      return;
    }
    this.handle(e, PLAN_LABELS);
  }
  /** F4.17: keeps what this person typed on top of the newer saved version; Save (or Mark done) then sends it. */
  keepMine() {
    const p = this.latest();
    if (!p) return;
    const mine = this.plan(),
      proof = this.completionEvidence(),
      closing = this.pop() === 'close';
    this.applyPlan(p);
    if (!closing) this.plan.set(mine);
    this.completionEvidence.set(proof);
    this.error.set('');
    this.notice.set(
      closing
        ? 'Your words are kept on the newer version. Tick the box and press Mark done again.'
        : 'Your changes are kept on the newer version. Press Save to save them.',
    );
    void this.loadHistory();
  }
  /** Reads the saved plan and the list again after a save. When that fails, the Reload button stays. */
  private async refreshPlan(id: string, epoch: number) {
    try {
      const p = await this.api.improvement(id, this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.applyPlan(p);
      this.plans.update((all) => (all.some((o) => o.id === p.id) ? all.map((o) => (o.id === p.id ? p : o)) : [p, ...all]));
      await this.loadHistory();
    } catch (e) {
      if (epoch === this.epoch && e instanceof ApiError && [401, 403].includes(e.status)) this.handle(e);
    }
  }
  async reloadPlan() {
    const p = this.selectedPlan();
    if (!p) return;
    await this.openPlan(p.id, this.pop() === 'close' ? 'close' : 'plan');
  }
  async comparePlan() {
    const p = this.selectedPlan();
    if (!p || this.busy() || this.writing()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const latest = await this.api.improvement(p.id, this.controller?.signal);
      if (epoch === this.epoch) this.latest.set(latest);
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async adoptPlan() {
    const p = this.latest();
    if (!p) return;
    this.applyPlan(p);
    this.error.set('');
    this.notice.set('The saved version is loaded. Your changes were removed.');
    await this.loadHistory();
  }
  async loadHistory(more = false) {
    const p = this.selectedPlan();
    if (!p) return;
    const epoch = this.epoch;
    try {
      const page = await this.api.history(p.id, more ? (this.historyCursor() ?? undefined) : undefined, this.controller?.signal);
      if (epoch === this.epoch) {
        this.history.set(more ? [...this.history(), ...page.items] : page.items);
        this.historyCursor.set(page.next_cursor);
      }
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    }
  }
}
