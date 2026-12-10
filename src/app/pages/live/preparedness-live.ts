import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { plainKey } from '../../core/plain-words';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError } from '../../core/api-client';
import {
  AssessmentFields,
  FIELD_KEYS,
  LiveAssessment,
  PlanningRow,
  PreparednessApi,
  PreparednessBundle,
  PreparednessWrite,
  assessmentFields,
  preparednessError,
} from '../../core/preparedness-api';
import { supportTime } from '../../core/vulnerability-api';
import { fmtDate } from '../../core/dates';
import { PageParts } from '../page-parts';
import { Toasts } from '../../core/toast';
@Component({
  selector: 'app-live-preparedness',
  imports: [FormsModule, RouterLink, PageParts],
  templateUrl: './preparedness-live.html',
  styleUrls: ['../vulnerability.css', './vulnerability-live.css'],
})
export class LivePreparednessPage {
  /** QA9-02: server keys in plain words. */
  readonly w = plainKey;
  readonly api = inject(PreparednessApi);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private route = inject(ActivatedRoute);
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly view = this.route.snapshot.data['view'] as string;
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'barangay-preparedness') &&
      can(this.access.current(), 'sakuna', 'Barangay preparedness', 'View'),
  );
  readonly canEdit = computed(() => this.canView() && can(this.access.current(), 'sakuna', 'Barangay preparedness', 'Edit'));
  readonly canPublish = computed(() => this.canEdit() && can(this.access.current(), 'sakuna', 'Barangay preparedness', 'Publish'));
  readonly rows = signal<PreparednessBundle[]>([]);
  readonly actions = signal<PlanningRow[]>([]);
  readonly total = signal(0);
  readonly counts = signal<Record<string, number>>({});
  readonly cursor = signal<string | null>(null);
  readonly bundle = signal<PreparednessBundle | null>(null);
  readonly draft = signal<LiveAssessment | null>(null);
  readonly latest = signal<PreparednessBundle | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly conflict = signal(false);
  readonly history = signal<{ id: string; reason: string; actor_user_id: string | null; created_at: string }[]>([]);
  readonly historyError = signal('');
  readonly historyCursor = signal<string | null>(null);
  query = '';
  risk = '';
  group = '';
  validationFilter = '';
  domain = '';
  status = 'unresolved';
  source = '';
  validation: 'draft' | 'pending' | 'validated' = 'pending';
  readonly fields = FIELD_KEYS;
  readonly groups = ['validated', 'pending', 'stale', 'unassessed'];
  readonly time = supportTime;
  readonly day = fmtDate;
  readonly fieldLabels: Record<keyof AssessmentFields, string> = {
    hazard: 'Recorded hazard',
    risk: 'Recorded category',
    source: 'Evidence source',
    assessed_on: 'Assessed on',
    method: 'Recorded method',
    expires_on: 'Review expiry',
    exposed_households: 'Exposed households',
    vulnerable_groups: 'Vulnerable-group planning notes',
    household_refs: 'Household references',
    assets: 'Proposed assets',
    assets_source: 'Asset evidence source',
    capacity: 'Proposed center capacity',
    capacity_source: 'Capacity evidence source',
    gaps: 'Gaps',
  };
  readonly requiresReload = signal(false);
  private epoch = 0;
  private controller: AbortController | null = null;
  private actor = computed(() =>
    JSON.stringify([this.access.current().id, this.access.current().superAdmin, this.access.current().scope, this.access.current().tabs]),
  );
  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
    effect(() => {
      this.actor();
      this.id();
      untracked(() => {
        this.clear();
        if (this.canView()) void this.load();
      });
    });
  }
  link(view: string, id?: string) {
    return ['/sakuna/barangay-preparedness', view, ...(id ? [id] : [])];
  }
  groupRows(group: string) {
    return this.rows().filter((r) => r.group === group);
  }
  value(a: LiveAssessment, key: keyof AssessmentFields) {
    const v = a[key];
    if (Array.isArray(v)) return v.join(', ') || 'None recorded';
    if (v === null || v === '') return 'Not recorded';
    return key === 'assessed_on' || key === 'expires_on' ? fmtDate(String(v)) : String(v);
  }
  dirty() {
    const b = this.bundle(),
      d = this.draft();
    return (
      !!b &&
      !!d &&
      (JSON.stringify(assessmentFields(b.assessment)) !== JSON.stringify(assessmentFields(d)) ||
        JSON.stringify(b.assessment.actions) !== JSON.stringify(d.actions))
    );
  }
  dirtyFields() {
    const b = this.bundle(),
      d = this.draft();
    return !!b && !!d && JSON.stringify(assessmentFields(b.assessment)) !== JSON.stringify(assessmentFields(d));
  }
  dirtyChecks() {
    const b = this.bundle(),
      d = this.draft();
    return !!b && !!d && JSON.stringify(b.assessment.actions) !== JSON.stringify(d.actions);
  }
  private clear() {
    this.epoch++;
    this.controller?.abort();
    this.busy.set(false);
    this.rows.set([]);
    this.actions.set([]);
    this.bundle.set(null);
    this.draft.set(null);
    this.latest.set(null);
    this.history.set([]);
    this.historyCursor.set(null);
    this.historyError.set('');
    this.cursor.set(null);
    this.total.set(0);
    this.counts.set({});
    this.conflict.set(false);
    this.error.set('');
    this.notice.set('');
    this.source = '';
  }
  private denied(e: unknown) {
    if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
      this.clear();
      this.error.set(preparednessError(e));
      return true;
    }
    return false;
  }
  private apply(b: PreparednessBundle) {
    this.requiresReload.set(false);
    this.bundle.set(b);
    this.draft.set(structuredClone(b.assessment));
    this.latest.set(null);
    this.conflict.set(false);
    this.validation = b.assessment.validation.state;
  }
  async load(more = false) {
    if (!this.canView() || this.busy()) return;
    this.controller?.abort();
    this.controller = new AbortController();
    const signal = this.controller.signal,
      epoch = ++this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      if (this.id()) {
        const b = await this.api.get(this.id()!, signal);
        if (epoch !== this.epoch) return;
        this.apply(b);
        await this.loadHistory(epoch);
      } else {
        const cursor = more ? (this.cursor() ?? undefined) : undefined;
        if (this.view === 'planning') {
          const r = await this.api.planning(
            {
              q: this.query || undefined,
              domain: this.domain || undefined,
              status: ['unknown', 'open', 'complete'].includes(this.status) ? this.status : undefined,
              unresolved: this.status === 'unresolved' ? true : undefined,
              limit: 8,
              cursor,
            },
            signal,
          );
          if (epoch !== this.epoch) return;
          this.actions.set(r.items);
          this.cursor.set(r.next_cursor);
          this.total.set(r.total);
        } else {
          const r = await this.api.list(
            {
              q: this.query || undefined,
              risk: this.risk || undefined,
              validation: this.validationFilter || undefined,
              group: this.group || undefined,
              limit: 50,
              cursor,
            },
            signal,
          );
          if (epoch !== this.epoch) return;
          this.rows.set(more ? [...this.rows(), ...r.items] : r.items);
          this.cursor.set(r.next_cursor);
          this.total.set(r.total);
          this.counts.set(r.groups);
        }
      }
    } catch (e) {
      if (epoch === this.epoch && !signal.aborted && !this.denied(e)) this.error.set(preparednessError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private async loadHistory(epoch: number) {
    try {
      const h = await this.api.history(this.id()!);
      if (epoch === this.epoch) {
        this.history.set(h.items);
        this.historyCursor.set(h.next_cursor);
        this.historyError.set('');
      }
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) this.historyError.set(preparednessError(e));
    }
  }
  async olderHistory() {
    if (this.busy() || !this.id() || !this.historyCursor()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const h = await this.api.history(this.id()!, this.historyCursor()!);
      if (epoch === this.epoch) {
        this.history.update((rows) => [...rows, ...h.items]);
        this.historyCursor.set(h.next_cursor);
      }
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) this.historyError.set(preparednessError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async compare() {
    if (this.busy() || !this.id()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const b = await this.api.get(this.id()!);
      if (epoch === this.epoch) this.latest.set(b);
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) this.error.set(preparednessError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  discard() {
    const b = this.latest();
    if (b) {
      this.apply(b);
      this.error.set('');
      this.notice.set('Latest assessment loaded; previous draft discarded. Re-enter reviewed changes deliberately.');
    } else void this.load();
  }
  async save(kind: 'evidence' | 'checks' | 'validation' | 'publish' | 'withdraw') {
    const b = this.bundle(),
      d = this.draft();
    if (!b || !d || !this.canEdit() || this.busy() || this.conflict()) return;
    if (['validation', 'publish', 'withdraw'].includes(kind) && !this.canPublish()) return;
    if ((kind === 'evidence' && this.dirtyChecks()) || (kind === 'checks' && this.dirtyFields())) {
      this.error.set('Save one evidence or planning form at a time; the other draft is preserved.');
      return;
    }
    if (['validation', 'publish', 'withdraw'].includes(kind) && (this.dirty() || this.requiresReload())) {
      this.error.set('Save and reload draft evidence/checks before validation or publication.');
      return;
    }
    if (kind === 'validation' && !this.source.trim()) {
      this.error.set('Record the validation source.');
      return;
    }
    const write: PreparednessWrite = { expected_version: b.assessment.version };
    if (kind === 'evidence') write.fields = assessmentFields(d);
    if (kind === 'checks') write.actions = d.actions.map((a) => ({ id: a.id, owner: a.owner, evidence: a.evidence, status: a.status }));
    if (kind === 'validation') write.validation = { state: this.validation, source: this.source.trim() };
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const r = ['publish', 'withdraw'].includes(kind)
        ? await this.api.publish(b.assessment.barangay_id, b.assessment.version, kind === 'publish')
        : await this.api.save(b.assessment.barangay_id, write);
      if (epoch !== this.epoch) return;
      this.apply(r);
      this.requiresReload.set(kind === 'evidence' || kind === 'checks');
      this.source = '';
      this.notice.set('Saved. The current version is shown.');
      this.toasts.success('Preparedness record saved.');
      await this.loadHistory(epoch);
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) {
        this.error.set(preparednessError(e));
        if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') this.conflict.set(true);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
}
