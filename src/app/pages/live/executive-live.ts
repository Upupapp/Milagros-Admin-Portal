import { PlainRecord } from '../plain-record';
import { DidNote } from '../../core/did-note';
import { plainKey } from '../../core/plain-words';
import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, computed, effect, inject, signal, untracked, viewChildren } from '@angular/core';
import { FormsModule, NgModel } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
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
import { reliefLocalTime, reliefTimeFromPHT } from '../../core/relief-time';
import { OfficeAssignmentHint } from './office-access';
const sameReportParams = (a: ExecutiveParams, b: ExecutiveParams) =>
  a.kind === b.kind &&
  a.event_id === b.event_id &&
  a.source_basis === b.source_basis &&
  (['from', 'through'] as const).every((k) => Number.isFinite(Date.parse(a[k])) && Date.parse(a[k]) === Date.parse(b[k])) &&
  (a.cutoff === null
    ? b.cutoff === null
    : b.cutoff !== null && Number.isFinite(Date.parse(a.cutoff)) && Date.parse(a.cutoff) === Date.parse(b.cutoff)) &&
  (['office_ids', 'barangay_ids'] as const).every((k) => JSON.stringify([...a[k]].sort()) === JSON.stringify([...b[k]].sort()));
const initialParams = (): ExecutiveParams => {
  const end = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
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
import { reportFigures, reportGaps, reportNotes } from '../../core/report-words';
import { dateTime, ManilaPipe } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { exportFileName } from '../../core/file-names';
@Component({
  selector: 'app-live-executive',
  imports: [DidNote, NgTemplateOutlet, PlainRecord, ManilaPipe, FormsModule, RouterLink, OfficeAssignmentHint],
  templateUrl: './executive-live.html',
  styleUrls: ['../vulnerability.css', '../centres.css'],
  styles: [
    '.wrap{gap:var(--s-2)} .note{margin:0;padding:var(--s-2) var(--s-3);border-radius:var(--r-md);background:var(--brand-50);font-size:var(--fs-sm)} .note.warn{background:var(--gold-50)} .note.bad{background:var(--rose-50);color:var(--rose)} .problem{margin:0;color:var(--rose);font-size:var(--fs-sm)} .problem:empty{display:none} .filters3{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:var(--s-3) var(--s-4);align-items:end} .reqgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s-3) var(--s-4)} .reqgrid .full{grid-column:1/-1} @media(max-width:736px){.reqgrid{grid-template-columns:minmax(0,1fr)}} .fold>summary{cursor:pointer;font-weight:600} .fold[open]>summary{margin-bottom:var(--s-3)} .more>summary{cursor:pointer;color:var(--brand);font-size:var(--fs-sm)} .more[open]>summary{margin-bottom:var(--s-3)} .rtop{display:flex;flex-wrap:wrap;align-items:start;justify-content:space-between;gap:var(--s-3)} .rtop h2,.rtop p{margin:0} .rrow{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--s-2) var(--s-3)} .rrow h3,.rrow p{margin:0} .scope>summary{cursor:pointer;display:flex;flex-wrap:wrap;justify-content:space-between;gap:var(--s-1) var(--s-3)} .scope .link{color:var(--brand);margin-left:var(--s-3)} .scope[open] .link{display:none} .scope>.wrap{align-items:end;margin-block:var(--s-3)} .scope fieldset{border:0;margin:0;padding:0;min-width:0} .rfig{width:100%;border-collapse:collapse} .rfig th,.rfig td{text-align:left;padding:var(--s-2) var(--s-3) var(--s-2) 0;border-bottom:1px solid var(--line);font-weight:400} .rfig thead th{color:var(--muted);font-size:var(--fs-sm)} .rnotes{margin:0;padding-left:var(--s-5);color:var(--muted);font-size:var(--fs-sm)} .checks{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,11rem),1fr));gap:var(--s-1) var(--s-3)} pre { white-space: pre-wrap; overflow-wrap: anywhere; max-width: 100%; }',
  ],
})
export class LiveExecutivePage {
  readonly api = inject(ExecutiveApi);
  private readonly toasts = inject(Toasts);
  readonly client = inject(ApiClient);
  readonly access = inject(AccessService);
  private route = inject(ActivatedRoute);
  readonly view = this.route.snapshot.data['view'] as ExecutiveKind | 'library';
  readonly queryId = toSignal(this.route.queryParamMap.pipe(map((p) => p.get('snapshot'))));
  /** Opened from a disaster's Generate SitRep (Sakuna step 3): start on the request, not the library. */
  readonly fromDisaster = !!this.route.snapshot?.queryParamMap?.get('event');
  readonly context = signal<ExecutiveContext | null>(null);
  readonly params = signal(initialParams());
  readonly knowledgeMode = signal<'current' | 'historical'>('current');
  readonly report = signal<ExecutiveReport | null>(null);
  readonly reports = signal<ExecutiveReport[]>([]);
  readonly cursor = signal<string | null>(null);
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
  /** One library and one place to make a report; the kinds of report are a choice on each, not a tab each (E2E review,
   *  16 Dec 2026). The older addresses still open with their kind chosen. */
  readonly views = computed(() => [
    ['library', 'Report library'],
    ...(this.permission('Generate reports') ? [['situation', 'Make a report']] : []),
    ['relief', 'Relief distribution'],
    ['afteraction', 'After-action'],
  ]);
  readonly making = !['library', 'afteraction'].includes(this.view);
  readonly kinds: { id: ExecutiveKind; label: string }[] = [
    { id: 'executive', label: 'Executive' },
    { id: 'situation', label: 'Situation' },
    { id: 'vulnerability', label: 'Vulnerability & preparedness' },
    { id: 'evacuation', label: 'Evacuation & relief' },
    { id: 'damage', label: 'Damage & needs' },
    { id: 'afteraction', label: 'After-action' },
  ];
  /** The library's report type; After-action starts on its own. */
  readonly kindFilter = signal<ExecutiveKind | ''>(this.view === 'afteraction' ? 'afteraction' : '');
  readonly shownReports = computed(() => this.reports().filter((r) => !this.kindFilter() || r.manifest.kind === this.kindFilter()));
  kindLabel(kind: string) {
    return this.kinds.find((k) => k.id === kind)?.label ?? plainKey(kind);
  }
  readonly currentScoped = computed(() => this.params().source_basis === 'current_scoped');
  readonly supportsCurrentScoped = computed(() => ['situation', 'vulnerability', 'evacuation'].includes(this.params().kind));
  readonly title = computed(() =>
    this.view === 'library' ? 'Report library' : this.view === 'afteraction' ? 'After-action' : 'Make a report',
  );
  /** What is wrong with the period, said beside the dates before anything is sent. */
  readonly periodProblem = computed(() => {
    const p = this.params(),
      from = Date.parse(p.from),
      through = Date.parse(p.through);
    if (!Number.isFinite(from)) return 'Choose when the period starts.';
    if (!Number.isFinite(through)) return 'Choose when the period ends.';
    if (through > Date.now()) return 'The end time can’t be in the future.';
    if (from > through) return 'The period must start before it ends.';
    if (through - from > 366 * 86400000) return 'Choose a period of 366 days or less.';
    const cutoff = this.knowledgeMode() === 'historical' && p.cutoff ? Date.parse(p.cutoff) : NaN;
    if (cutoff > Date.now()) return 'The cut-off can’t be in the future.';
    if (through > cutoff) return 'The cut-off can’t be before the period ends.';
    return '';
  });
  readonly figures = computed(() => reportFigures(this.report()?.manifest.metrics ?? []));
  readonly gaps = computed(() => (this.report() ? reportGaps(this.report()!.manifest) : ''));
  readonly notes = computed(() => (this.report() ? reportNotes(this.report()!.manifest) : []));
  /** What each scope list is searched for. */
  readonly find = signal<Record<'office_ids' | 'barangay_ids', string>>({ office_ids: '', barangay_ids: '' });
  /** The report's area, folded: "All 24", or the names chosen (owner, 16 Dec 2026: 51 tick boxes, two of them ticked already). */
  readonly scopes = computed(() => {
    const c = this.context();
    const part = (key: 'office_ids' | 'barangay_ids', label: string, one: string, all: { id: string; name: string }[]) => {
      const chosen = all.filter((o) => this.params()[key].includes(o.id)),
        q = this.find()[key].trim().toLowerCase();
      return {
        key,
        label,
        one,
        all,
        shown: q ? all.filter((o) => o.name.toLowerCase().includes(q)) : all,
        text: !chosen.length
          ? 'None chosen'
          : chosen.length === all.length
            ? 'All ' + all.length
            : chosen.length <= 3
              ? chosen.map((o) => o.name).join(', ')
              : chosen.length + ' of ' + all.length,
      };
    };
    return [
      part('office_ids', 'Offices', 'an office', c?.offices ?? []),
      part('barangay_ids', 'Barangays', 'a barangay', c?.barangays ?? []),
    ];
  });
  readonly localTime = reliefLocalTime;
  readonly json = (v: unknown) => JSON.stringify(v, null, 2);
  readonly selectedRoles = computed(
    () => this.context()?.roles.filter((r) => r.office === this.context()?.offices.find((o) => o.id === this.planOffice())?.name) ?? [],
  );
  readonly filtersChanged = computed(() => {
    const r = this.report();
    return (
      !!r &&
      (!sameReportParams(r.manifest.params, this.params()) ||
        (r.manifest.cutoff_mode === 'historical_known_at') !== (this.knowledgeMode() === 'historical'))
    );
  });
  constructor() {
    effect(() => {
      this.actor();
      this.queryId();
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
    return this.canView() && can(this.access.current(), 'sakuna', 'Reports & executive', action);
  }
  link(view: string) {
    return ['/sakuna/reports-and-executive', view];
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
    this.params.set(initialParams());
    this.knowledgeMode.set('current');
    this.report.set(null);
    this.reports.set([]);
    this.cursor.set(null);
    this.comparison.set(null);
    this.comparisonId.set('');
    this.source.set(null);
    this.plans.set([]);
    this.planCursor.set(null);
    this.selectedPlan.set(null);
    this.plan.set(emptyExecutivePlan());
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
  private handle(error: unknown) {
    if (error instanceof ApiError && [401, 403].includes(error.status)) {
      this.clear();
      this.busy.set(false);
      this.error.set(describeError(error));
      return;
    }
    this.error.set(describeError(error));
  }
  async load() {
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const context = await this.api.context(this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.context.set(context);
      const asked = this.route.snapshot?.queryParamMap?.get('kind'),
        kind = this.kinds.find((k) => k.id === asked)?.id ?? (this.view === 'library' ? 'executive' : this.view);
      this.params.update((p) => ({
        ...p,
        kind,
        ...(['situation', 'vulnerability', 'evacuation'].includes(kind) ? { source_basis: 'current_scoped' as const } : {}),
        ...this.preset(context),
      }));
      if (this.queryId()) await this.open(this.queryId()!);
      else if (!this.making || (context.events.length && context.offices.length && context.barangays.length)) await this.loadLibrary();
    } catch (e) {
      if (epoch === this.epoch && (e as Error)?.name !== 'AbortError') this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** Sakuna step 3: "Generate SitRep" on a disaster opens this page with ?event=<disaster>&from=<last SitRep>; that disaster, every office and barangay the person may use, and the period since the last SitRep are chosen. Otherwise the first disaster with every office and barangay the person may use: none is picked for them (owner, 16 Dec 2026). */
  private preset(context: { events: { id: string }[]; offices: { id: string }[]; barangays: { id: string }[] }) {
    const q = this.route.snapshot?.queryParamMap,
      ev = q?.get('event') ?? null,
      from = q?.get('from') ?? null,
      known = !!ev && context.events.some((e) => e.id === ev);
    return {
      event_id: known ? ev! : context.events[0]?.id || '',
      office_ids: context.offices.map((o) => o.id),
      barangay_ids: context.barangays.map((b) => b.id),
      ...(known && from && Number.isFinite(Date.parse(from)) && Date.parse(from) < Date.now()
        ? { from: new Date(Date.parse(from)).toISOString() }
        : {}),
    };
  }
  setParam<K extends keyof ExecutiveParams>(key: K, value: ExecutiveParams[K]) {
    this.params.update((p) => {
      const next = { ...p, [key]: value };
      if (key === 'kind' && !['situation', 'vulnerability', 'evacuation'].includes(String(value))) delete next.source_basis;
      return next;
    });
    this.generateKey = crypto.randomUUID();
    this.comparison.set(null);
    this.reports.set([]);
    this.cursor.set(null);
    this.listSequence++;
  }
  /** The kind also sets where its figures come from: current records where the report can use them. */
  setKind(kind: ExecutiveKind) {
    this.setParam('kind', kind);
    if (this.supportsCurrentScoped()) this.setSourceBasis('current_scoped');
  }
  /** The library follows the event at once. */
  pickEvent(id: string) {
    this.setParam('event_id', id);
    if (id) void this.loadLibrary();
  }
  /** Make a report starts with the event and the kind the library shows. */
  makeQuery() {
    return { event: this.params().event_id || null, kind: this.kindFilter() || null };
  }
  useSavedParams() {
    const r = this.report();
    if (!r || this.busy() || this.writing()) return;
    this.params.set(structuredClone(r.manifest.params));
    this.knowledgeMode.set(r.manifest.cutoff_mode === 'historical_known_at' ? 'historical' : 'current');
    this.generateKey = crypto.randomUUID();
    this.reports.set([]);
    this.cursor.set(null);
    this.comparison.set(null);
    this.listSequence++;
    this.notice.set('The saved report’s settings are filled in below. No new report was made.');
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
    this.comparison.set(null);
    this.reports.set([]);
    this.cursor.set(null);
    this.listSequence++;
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
  setFind(key: 'office_ids' | 'barangay_ids', value: string) {
    this.find.update((f) => ({ ...f, [key]: value }));
  }
  chooseAll(key: 'office_ids' | 'barangay_ids', all: boolean) {
    const list = key === 'office_ids' ? this.context()?.offices : this.context()?.barangays;
    this.setParam(key, all ? (list ?? []).map((v) => v.id) : []);
  }
  async loadLibrary(more = false) {
    const p = structuredClone(this.params()),
      sequence = ++this.listSequence,
      epoch = this.epoch;
    if (!p.event_id || !p.office_ids.length || !p.barangay_ids.length) {
      this.error.set('Choose an event and at least one office and barangay.');
      return;
    }
    this.busy.set(true);
    try {
      const page = await this.api.list(p, more ? (this.cursor() ?? undefined) : undefined, this.controller?.signal);
      if (epoch === this.epoch && sequence === this.listSequence) {
        this.reports.set(more ? [...this.reports(), ...page.items] : page.items);
        this.cursor.set(page.next_cursor);
        this.error.set('');
      }
    } catch (e) {
      if (epoch === this.epoch && sequence === this.listSequence) this.handle(e);
    } finally {
      if (epoch === this.epoch && sequence === this.listSequence) this.busy.set(false);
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
      this.error.set('Choose an event and at least one office and barangay.');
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
      this.reports.update((rows) => [r, ...rows.filter((old) => old.id !== r.id)]);
      this.toasts.success('Report saved.');
      this.notice.set('');
      this.error.set('');
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  private applyReport(r: ExecutiveReport) {
    this.report.set(r);
    this.comparison.set(null);
    this.source.set(null);
    this.plans.set([]);
    this.planCursor.set(null);
    this.selectedPlan.set(null);
    this.plan.set(emptyExecutivePlan());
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
  /** Back to the list of saved reports. */
  closeReport() {
    this.report.set(null);
    this.comparison.set(null);
    this.comparisonId.set('');
    this.source.set(null);
    this.selectedPlan.set(null);
    this.notice.set('');
    if (!this.reports().length) void this.loadLibrary();
  }
  async open(id: string) {
    if (this.writing()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const r = await this.api.get(id, this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.applyReport(r);
      this.notice.set('');
      this.error.set('');
      if (this.view === 'afteraction') await this.loadPlans();
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && e.status === 404) this.report.set(null);
        this.handle(e);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async export(format: 'json' | 'csv') {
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
      const name = exportFileName('disaster-report', format);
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
  async compare() {
    const r = this.report();
    if (!r || !this.comparisonId() || this.busy()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const c = await this.api.compare(r.id, this.comparisonId(), this.controller?.signal);
      if (epoch === this.epoch) this.comparison.set(c);
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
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
  setPlanOffice(id: string) {
    this.planOffice.set(id);
    this.setPlan('owner_role_id', '');
  }
  setPlanBarangay(id: string) {
    this.planBarangay.set(id);
    this.planKey = crypto.randomUUID();
    this.clearAttestation();
  }
  newPlan() {
    this.selectedPlan.set(null);
    this.plan.set(emptyExecutivePlan());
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
  async openPlan(id: string) {
    const epoch = this.epoch;
    if (this.busy() || this.writing()) return;
    this.busy.set(true);
    try {
      const p = await this.api.improvement(id, this.controller?.signal);
      if (epoch === this.epoch) {
        this.applyPlan(p);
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
      this.requiresReload.set(true);
      this.toasts.success('Plan saved.');
      this.error.set('');
      await this.refreshPlan(saved.id, epoch);
    } catch (e) {
      if (epoch === this.epoch) {
        this.handle(e);
        if (e instanceof ApiError && e.status === 409) this.conflict.set(true);
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  setCompletion(value: string) {
    this.completionEvidence.set(value);
    this.clearAttestation();
  }
  attest(value: boolean) {
    this.completionAttested.set(value);
    this.closeKey = crypto.randomUUID();
  }
  async closePlan() {
    const p = this.selectedPlan();
    if (!p || !this.permission('Close improvements') || this.busy() || this.writing() || this.conflict() || this.requiresReload()) return;
    if (this.dirtyPlan() || !this.completionAttested() || !this.completionEvidence().trim()) {
      this.error.set('Save your changes first, then say what shows it is done and tick the box.');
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
      this.requiresReload.set(true);
      this.toasts.success('Improvement marked as completed.');
      this.error.set('');
      await this.refreshPlan(saved.id, epoch);
    } catch (e) {
      if (epoch === this.epoch) {
        this.handle(e);
        if (e instanceof ApiError && e.status === 409) this.conflict.set(true);
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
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
    await this.openPlan(p.id);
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
    this.notice.set('The saved plan is loaded. Your changes were removed.');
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
