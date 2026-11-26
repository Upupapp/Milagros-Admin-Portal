import { Component, computed, effect, inject, signal, untracked, viewChildren } from '@angular/core';
import { FormsModule, NgModel } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService } from '../core/access';
import { BARANGAYS } from '../core/barangays';
import { download } from '../core/csv';
import { reliefLocalTime, reliefTimeFromPHT } from '../core/relief-time';
import {
  ImprovementData,
  REPORT_EVENTS,
  ReportImprovement,
  ReportKind,
  ReportParams,
  ReportResult,
  ReportReviewStore,
  ReportSnapshot,
  compareReportSnapshots,
  reportPermission,
  reportScope,
  snapshotCsv,
} from '../core/report-review';
import { formatPHT } from '../core/dates';
import { Toasts } from '../core/toast';
const initialPeriod = () => {
  const end = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
  return { from: new Date(Date.parse(end) - 24 * 3600000).toISOString(), through: end, cutoff: end };
};
const initialPlan = (): ImprovementData => ({
  snapshot: '',
  event: 'EVENT-EX-01',
  barangay: '',
  finding: '',
  observedAt: '',
  evidence: '',
  owner: '',
  due: '',
  measure: '',
});
@Component({
  selector: 'app-disaster-reports',
  imports: [FormsModule, RouterLink],
  templateUrl: './disaster-reports.html',
  styleUrls: ['./vulnerability.css', './centres.css'],
})
export class DisasterReportsPage {
  readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  readonly store = inject(ReportReviewStore);
  private route = inject(ActivatedRoute);
  readonly view = this.route.snapshot.data['view'] as ReportKind | 'library';
  readonly queryId = toSignal(this.route.queryParamMap.pipe(map((p) => p.get('snapshot'))));
  readonly period = signal(initialPeriod());
  readonly event = signal('EVENT-EX-01');
  readonly scope = signal('authorized');
  readonly snapshot = signal<ReportSnapshot | null>(null);
  readonly comparisonId = signal('');
  readonly state = signal('ready');
  readonly errors = signal<string[]>([]);
  readonly notice = signal('');
  readonly libraryQuery = signal('');
  private actor = JSON.stringify(this.access.current());
  private loadedQuery = '';
  private key = crypto.randomUUID();
  private readonly models = viewChildren(NgModel);
  readonly plan = signal(initialPlan());
  readonly savedPlan = signal<ReportImprovement | null>(null);
  readonly latestPlan = signal<ReportImprovement | null>(null);
  readonly planChoice = signal('');
  readonly planConflict = signal(false);
  readonly completionSource = signal('');
  readonly completionAt = signal('');
  readonly completionReviewed = signal(false);
  readonly time = formatPHT;
  readonly localTime = reliefLocalTime;
  readonly events = REPORT_EVENTS;
  readonly views = [
    ['executive', 'Executive decision view'],
    ['library', 'Disaster report library'],
    ['situation', 'Situation report'],
    ['vulnerability', 'Vulnerability & preparedness'],
    ['evacuation', 'Evacuation & relief'],
    ['damage', 'Damage & immediate needs'],
    ['afteraction', 'After-action improvements'],
  ];
  readonly titles = Object.fromEntries(this.views);
  readonly canView = computed(() => this.access.mode === 'local' && reportPermission(this.access.current()));
  readonly barangays = computed(() => BARANGAYS.filter((b) => reportScope(this.access.current(), b.name)).map((b) => b.name));
  readonly params = computed<ReportParams>(() => ({
    event: this.event(),
    ...this.period(),
    scope: (this.scope() === 'authorized' ? [...this.barangays()] : [this.scope()]).sort(),
  }));
  readonly dirty = computed(() => !!this.snapshot() && JSON.stringify(this.snapshot()!.params) !== JSON.stringify(this.params()));
  readonly library = computed(() =>
    this.store
      .library(this.access.current())
      .filter((s) => `${s.id} ${s.kind} ${s.params.event}`.toLowerCase().includes(this.libraryQuery().toLowerCase())),
  );
  readonly candidates = computed(() =>
    this.store.library(this.access.current()).filter((s) => s.kind === this.view && s.id !== this.snapshot()?.id),
  );
  readonly comparison = computed(() => {
    const s = this.snapshot(),
      old = this.candidates().find((x) => x.id === this.comparisonId());
    return s && old ? compareReportSnapshots(s, old) : null;
  });
  readonly plans = computed(() =>
    this.store
      .improvements()
      .filter(
        (r) =>
          r.data.event === this.event() &&
          this.params().scope.includes(r.data.barangay) &&
          reportScope(this.access.current(), r.data.barangay),
      ),
  );
  readonly decisions = computed(() => this.snapshot()?.facts.filter((f) => !!f.decision) ?? []);
  constructor() {
    effect(() => {
      const actor = JSON.stringify(this.access.current()),
        id = this.queryId();
      if (actor !== this.actor) {
        this.actor = actor;
        untracked(() => {
          this.snapshot.set(null);
          this.period.set(initialPeriod());
          this.scope.set('authorized');
          this.newPlan();
        });
      }
      if (id && id !== this.loadedQuery) {
        this.loadedQuery = id;
        untracked(() => this.restore(id));
      }
    });
  }
  permission(action: string) {
    return reportPermission(this.access.current(), action);
  }
  link(view: string) {
    return ['/sakuna/reports-and-executive', view];
  }
  coverage(s: ReportSnapshot) {
    return [...new Set(s.facts.map((f) => f.barangay))].sort();
  }
  eventName(id: string) {
    return this.events.find((e) => e.id === id)?.name ?? 'Unknown event';
  }
  setTime(key: 'from' | 'through' | 'cutoff', value: string) {
    this.period.update((p) => ({ ...p, [key]: reliefTimeFromPHT(value) }));
  }
  value(value: number | null, unit: string) {
    return value === null
      ? 'Unknown'
      : unit === 'PHP cents'
        ? new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(value / 100)
        : String(value);
  }
  generate() {
    if (!this.canView() || this.view === 'library' || (this.state() !== 'ready' && this.state() !== 'empty')) {
      this.errors.set(['Report data is unavailable right now. The last preview is kept.']);
      return;
    }
    const result = this.store.generate(this.access.current(), this.view, this.params(), this.state() === 'empty');
    if (!result.ok) {
      this.errors.set(result.errors);
      return;
    }
    this.snapshot.set(result.value);
    this.comparisonId.set('');
    this.errors.set([]);
    this.notice.set('Made a sample report only. No official report was published.');
    if (!this.savedPlan()) this.newPlan();
  }
  restore(id: string) {
    const s = this.store.library(this.access.current()).find((row) => row.id === id);
    if (!s || s.kind !== this.view) {
      this.snapshot.set(null);
      this.errors.set(['This report is not available for this template or your access.']);
      return;
    }
    this.snapshot.set(structuredClone(s));
    this.event.set(s.params.event);
    this.period.set({ from: s.params.from, through: s.params.through, cutoff: s.params.cutoff });
    const authorized = [...this.barangays()].sort();
    this.scope.set(
      JSON.stringify(authorized) === JSON.stringify(s.params.scope)
        ? 'authorized'
        : s.params.scope.length === 1
          ? s.params.scope[0]
          : 'authorized',
    );
    this.errors.set([]);
    this.comparisonId.set('');
  }
  export(format: 'csv' | 'json') {
    const s = this.snapshot();
    if (!this.canView() || !s) return;
    const result = this.store.export(this.access.current(), s.id, this.params());
    if (!result.ok) {
      this.errors.set(result.errors);
      return;
    }
    const name = 'milagros-exercise-' + s.kind + '-' + s.id + '.' + format;
    download(name, format === 'csv' ? snapshotCsv(result.value) : JSON.stringify(result.value, null, 2));
    this.toasts.success('Downloaded ' + name + '.');
    this.notice.set(
      'Downloaded the sample report. Private household, member, contact and medical records and improvement notes are left out.',
    );
  }
  private clearCompletion() {
    for (const m of this.models()) if (String(m.name) === 'completion-reviewed') m.control.setValue(false);
    this.completionReviewed.set(false);
  }
  newPlan() {
    const s = this.snapshot();
    this.savedPlan.set(null);
    this.latestPlan.set(null);
    this.planConflict.set(false);
    this.planChoice.set('');
    this.plan.set({
      ...initialPlan(),
      snapshot: s?.id ?? '',
      event: s?.params.event ?? this.event(),
      barangay: s?.params.scope[0] ?? this.barangays()[0] ?? '',
    });
    this.completionAt.set('');
    this.completionSource.set('');
    this.clearCompletion();
    this.key = crypto.randomUUID();
  }
  setPlan<K extends keyof ImprovementData>(key: K, value: ImprovementData[K]) {
    this.plan.update((p) => ({ ...p, [key]: value }));
    this.clearCompletion();
    this.key = crypto.randomUUID();
  }
  setPlanTime(value: string) {
    this.setPlan('observedAt', reliefTimeFromPHT(value));
  }
  setCompletionTime(value: string) {
    this.completionAt.set(reliefTimeFromPHT(value));
    this.clearCompletion();
  }
  setCompletionSource(value: string) {
    this.completionSource.set(value);
    this.clearCompletion();
  }
  loadPlan() {
    const r = this.plans().find((x) => x.id === this.planChoice());
    if (!r) {
      this.errors.set(['This improvement is outside your access.']);
      return;
    }
    this.planResult({ ok: true, value: structuredClone(r) });
  }
  private planResult(result: ReportResult<ReportImprovement>) {
    if (!result.ok) {
      this.errors.set(result.errors);
      this.planConflict.set(result.code === 'conflict');
      return;
    }
    this.savedPlan.set(structuredClone(result.value));
    this.plan.set(structuredClone(result.value.data));
    this.latestPlan.set(null);
    this.planConflict.set(false);
    this.errors.set([]);
    this.clearCompletion();
    this.completionAt.set('');
    this.completionSource.set('');
    this.key = crypto.randomUUID();
    this.notice.set('Saved an exercise improvement only. Marking it complete is a claim, not an independent check.');
    this.toasts.success('Exercise improvement saved.');
  }
  savePlan() {
    if (!this.canView() || this.state() !== 'ready' || this.planConflict()) {
      this.errors.set(['The improvement could not be saved, or someone else changed it. Your input is kept.']);
      return;
    }
    if (!this.savedPlan() && (!this.snapshot() || this.dirty())) {
      this.errors.set(['Make or restore the report before adding an improvement.']);
      return;
    }
    const r = this.savedPlan();
    this.planResult(this.store.saveImprovement(this.access.current(), r?.id ?? null, r?.version ?? 0, this.plan(), this.key));
  }
  completePlan() {
    const r = this.savedPlan();
    if (!r || !this.canView() || this.state() !== 'ready' || this.planConflict()) return;
    if (JSON.stringify(r.data) !== JSON.stringify(this.plan())) {
      this.errors.set(['Save changed improvement details first; review the current saved version separately.']);
      return;
    }
    this.planResult(
      this.store.completeImprovement(this.access.current(), r.id, r.version, {
        source: this.completionSource(),
        at: this.completionAt(),
        reviewed: this.completionReviewed(),
      }),
    );
  }
  compete() {
    const r = this.savedPlan() && this.store.improvements().find((x) => x.id === this.savedPlan()!.id);
    if (r)
      this.store.saveImprovement(
        this.access.current(),
        r.id,
        r.version,
        { ...r.data, owner: r.data.owner + ' · concurrent exercise owner' },
        crypto.randomUUID(),
      );
  }
  comparePlan() {
    const r = this.plans().find((x) => x.id === this.savedPlan()?.id);
    if (r) this.latestPlan.set(structuredClone(r));
    else {
      this.savedPlan.set(null);
      this.plan.set(initialPlan());
      this.errors.set(['This improvement is no longer in your access.']);
    }
  }
  discardPlan() {
    const r = this.latestPlan();
    if (r) this.planResult({ ok: true, value: r });
  }
  planEntries(p: ImprovementData) {
    return [
      'Report ' + p.snapshot + ' · ' + this.eventName(p.event) + ' · ' + p.barangay,
      'Finding ' + p.finding + ' · ' + this.time(p.observedAt),
      'Evidence ' + p.evidence,
      'Owner ' + p.owner + ' · due ' + p.due,
      'Success measure ' + p.measure,
    ];
  }
}
