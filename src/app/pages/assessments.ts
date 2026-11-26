import { Component, computed, effect, inject, signal, untracked, viewChildren } from '@angular/core';
import { FormsModule, NgModel } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService } from '../core/access';
import { BARANGAYS } from '../core/barangays';
import { AssessmentEvidenceView } from './assessment-evidence';
import { reliefLocalTime, reliefTimeFromPHT } from '../core/relief-time';
import {
  ASSESSMENT_EVENTS,
  ASSESSMENT_IDENTITIES,
  AssessmentData,
  AssessmentRecord,
  AssessmentResult,
  AssessmentReviewStore,
  assessmentCents,
  assessmentMunicipal,
  assessmentPermission,
  assessmentScope,
  consolidateAssessments,
  emptyAssessment,
} from '../core/assessment-review';
import { formatPHT } from '../core/dates';
import { Toasts } from '../core/toast';
@Component({
  selector: 'app-assessments',
  imports: [FormsModule, RouterLink, AssessmentEvidenceView],
  templateUrl: './assessments.html',
  styleUrls: ['./vulnerability.css', './centres.css'],
})
export class AssessmentsPage {
  readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  readonly store = inject(AssessmentReviewStore);
  private route = inject(ActivatedRoute);
  readonly view = this.route.snapshot.data['view'] as string;
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly draft = signal<AssessmentData>(emptyAssessment());
  readonly saved = signal<AssessmentRecord | null>(null);
  readonly latest = signal<AssessmentRecord | null>(null);
  readonly conflict = signal(false);
  readonly errors = signal<string[]>([]);
  readonly notice = signal('');
  readonly state = signal('ready');
  readonly query = signal('');
  readonly status = signal('All');
  readonly event = signal('EVENT-EX-01');
  readonly reviewSource = signal('');
  readonly outcome = signal<'Validated' | 'Needs correction'>('Validated');
  readonly checks = signal([false, false, false]);
  readonly evidenceSource = signal('');
  private key = crypto.randomUUID();
  private actor = JSON.stringify(this.access.current());
  private readonly models = viewChildren(NgModel);
  readonly canView = computed(() => this.access.mode === 'local' && assessmentPermission(this.access.current()));
  readonly municipal = computed(() => assessmentMunicipal(this.access.current()));
  readonly events = ASSESSMENT_EVENTS;
  readonly identities = computed(() => ASSESSMENT_IDENTITIES.filter((f) => f.barangay === this.draft().barangay));
  readonly barangays = computed(() => BARANGAYS.filter((b) => assessmentScope(this.access.current(), b.name)).map((b) => b.name));
  readonly rows = computed(() =>
    this.store
      .scoped(this.access.current())
      .filter(
        (r) =>
          r.data.event === this.event() &&
          (this.status() === 'All' || r.status === this.status()) &&
          `${r.id} ${r.data.barangay} ${r.data.source}`.toLowerCase().includes(this.query().toLowerCase()),
      ),
  );
  readonly summary = computed(() => consolidateAssessments(this.store.scoped(this.access.current()), this.event()));
  readonly titles: Record<string, string> = {
    registry: 'Damage & needs assessments',
    capture: 'Capture barangay damage & needs',
    review: 'Validate barangay assessment',
    summary: 'Municipal damage consolidation',
  };
  readonly time = formatPHT;
  readonly localTime = reliefLocalTime;
  readonly cents = assessmentCents;
  constructor() {
    this.load();
    effect(() => {
      const id = this.id(),
        actor = JSON.stringify(this.access.current());
      if ((id !== this.saved()?.id && id !== null) || actor !== this.actor) {
        this.actor = actor;
        untracked(() => this.load());
      }
    });
    effect(() => {
      const r = this.saved();
      if (r?.submission && this.missingEvidence(r.submission)) untracked(() => this.clearReview());
    });
  }
  permission(action: string) {
    return assessmentPermission(this.access.current(), action);
  }
  link(view: string, id?: string) {
    return ['/sakuna/damage-and-needs', view, ...(id ? [id] : [])];
  }
  eventName(id: string) {
    return this.events.find((e) => e.id === id)?.name ?? 'Unknown event';
  }
  money(cents: number | null) {
    return cents === null
      ? 'Unknown'
      : Number.isFinite(cents)
        ? new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(cents / 100)
        : 'Invalid PHP estimate';
  }
  load() {
    const r = this.id() ? this.store.byId(this.id()!) : null;
    this.saved.set(r && this.store.scoped(this.access.current()).some((x) => x.id === r.id) ? structuredClone(r) : null);
    this.draft.set(this.saved() ? structuredClone(this.saved()!.data) : { ...emptyAssessment(), barangay: this.barangays()[0] ?? '' });
    this.conflict.set(false);
    this.latest.set(null);
    this.errors.set([]);
    this.notice.set('');
    this.reviewSource.set('');
    this.checks.set([false, false, false]);
    this.key = crypto.randomUUID();
  }
  missingEvidence(d: AssessmentData | null) {
    return d?.evidence.some((e) => !this.store.evidenceAvailable(e)) ?? false;
  }
  entries(d: AssessmentData) {
    return [
      'Event ' + this.eventName(d.event) + ' · ' + d.barangay + ' · ' + this.time(d.at),
      'Reported families ' + (d.families ?? 'Unknown') + ' / people ' + (d.people ?? 'Unknown'),
      'Identified families ' +
        (d.familyIds || 'None') +
        ' · people ' +
        (d.personIds || 'None') +
        ' · coverage ' +
        (d.completeCoverage ? 'complete within report' : 'incomplete'),
      'Houses totally damaged ' + (d.housesTotal ?? 'Unknown') + ' / partially ' + (d.housesPartial ?? 'Unknown'),
      'Method ' + d.method + ' · source ' + d.source,
      ...d.categories.map((c) => c.name + ': ' + this.money(this.cents(c.estimate)) + ' · ' + c.description + ' · ' + c.source),
      ...d.needs.map(
        (n) =>
          'Need ' +
          n.kind +
          ': ' +
          (n.quantity ?? 'Unknown') +
          ' ' +
          n.unit +
          ' · ' +
          n.detail +
          ' · owner ' +
          (n.owner || 'Unassigned') +
          ' · proposed unverified request ' +
          n.requestRef,
      ),
      ...d.evidence.map((e) => 'Local evidence ' + e.name + ' · ' + e.source + ' · ' + e.type + ' · ' + e.size + ' bytes'),
    ];
  }
  dirty() {
    return !!this.saved() && JSON.stringify(this.saved()!.data) !== JSON.stringify(this.draft());
  }
  private clearReview() {
    for (const m of this.models()) if (String(m.name).startsWith('review-check-')) m.control.setValue(false);
    this.checks.set([false, false, false]);
  }
  set<K extends keyof AssessmentData>(key: K, value: AssessmentData[K]) {
    this.draft.update((d) => ({ ...d, [key]: value }));
    if (['families', 'people', 'familyIds', 'personIds', 'barangay', 'event'].includes(key)) {
      for (const m of this.models()) if (String(m.name) === 'coverage') m.control.setValue(false);
      this.draft.update((d) => ({ ...d, completeCoverage: false }));
    }
    if (key === 'barangay') this.draft.update((d) => ({ ...d, familyIds: '', personIds: '', completeCoverage: false }));
    this.key = crypto.randomUUID();
    this.clearReview();
  }
  setTime(value: string) {
    this.set('at', reliefTimeFromPHT(value));
  }
  setCategory(index: number, key: 'estimate' | 'description' | 'source', value: string) {
    this.draft.update((d) => ({ ...d, categories: d.categories.map((c, i) => (i === index ? { ...c, [key]: value } : c)) }));
    this.key = crypto.randomUUID();
    this.clearReview();
  }
  addNeed() {
    this.set('needs', [
      ...this.draft().needs,
      { id: crypto.randomUUID(), kind: 'Water', quantity: null, unit: 'litres', detail: '', owner: '', requestRef: '' },
    ]);
  }
  need(index: number, key: string, value: unknown) {
    this.set(
      'needs',
      this.draft().needs.map((n, i) => (i === index ? { ...n, [key]: value } : n)),
    );
  }
  removeNeed(id: string) {
    this.set(
      'needs',
      this.draft().needs.filter((n) => n.id !== id),
    );
  }
  async files(event: Event) {
    const files = Array.from((event.target as HTMLInputElement).files ?? []);
    try {
      if (files.length + this.draft().evidence.length > 5) throw Error('At most five evidence files per assessment.');
      for (const file of files) {
        const evidence = this.store.addMedia(file, this.evidenceSource());
        this.set('evidence', [...this.draft().evidence, evidence]);
      }
      this.errors.set([]);
    } catch (e) {
      this.errors.set([e instanceof Error ? e.message : 'Evidence selection failed.']);
    }
  }
  removeEvidence(id: string) {
    this.set(
      'evidence',
      this.draft().evidence.filter((e) => e.id !== id),
    );
  }
  check(index: number, value: boolean) {
    this.checks.update((checks) => checks.map((old, i) => (i === index ? value : old)));
  }
  private allowed(action: string) {
    if (!this.canView() || !this.permission(action) || this.state() !== 'ready' || this.conflict()) {
      this.errors.set(['Required scope/action or exercise service is unavailable; your input is retained.']);
      return false;
    }
    return true;
  }
  private result(r: AssessmentResult) {
    if (!r.ok) {
      this.errors.set(r.errors);
      this.conflict.set(r.code === 'conflict');
      return;
    }
    this.saved.set(structuredClone(r.record));
    this.draft.set(structuredClone(r.record.data));
    this.latest.set(null);
    this.conflict.set(false);
    this.errors.set([]);
    this.clearReview();
    this.reviewSource.set('');
    this.key = crypto.randomUUID();
    this.notice.set('Saved in this practice session only. No official assessment, upload or resource request was changed.');
    this.toasts.success('Saved in this practice session.');
  }
  save() {
    if (!this.allowed('Edit assessment')) return;
    if (this.id() && !this.saved()) {
      this.errors.set(['Assessment unavailable; return to the scoped list.']);
      return;
    }
    const r = this.saved();
    this.result(this.store.save(this.access.current(), r?.id ?? null, r?.version ?? 0, this.draft(), this.key));
  }
  submit() {
    const r = this.saved();
    if (!r || !this.allowed('Submit assessment')) return;
    if (this.dirty()) {
      this.errors.set(['Save changed evidence first, then submit the current saved revision separately.']);
      return;
    }
    this.result(this.store.submit(this.access.current(), r.id, r.version));
  }
  review() {
    const r = this.saved();
    if (!r || !this.allowed('Validate assessment') || !this.municipal()) return;
    this.result(
      this.store.review(this.access.current(), r.id, r.version, {
        outcome: this.outcome(),
        source: this.reviewSource(),
        checks: this.checks(),
      }),
    );
  }
  compare() {
    const r = this.saved() && this.store.scoped(this.access.current()).find((x) => x.id === this.saved()!.id);
    if (r) this.latest.set(structuredClone(r));
    else {
      this.saved.set(null);
      this.draft.set(emptyAssessment());
      this.errors.set(['Assessment unavailable in current scope.']);
    }
  }
  discard() {
    const r = this.latest();
    if (r) {
      this.saved.set(structuredClone(r));
      this.draft.set(structuredClone(r.data));
      this.latest.set(null);
      this.conflict.set(false);
      this.errors.set([]);
      this.clearReview();
      this.key = crypto.randomUUID();
    }
  }
  compete() {
    const r = this.saved() && this.store.byId(this.saved()!.id);
    if (r && this.allowed('Edit assessment'))
      this.store.save(
        this.access.current(),
        r.id,
        r.version,
        { ...r.data, method: r.data.method + ' · sample field review by another user' },
        crypto.randomUUID(),
      );
  }
}
