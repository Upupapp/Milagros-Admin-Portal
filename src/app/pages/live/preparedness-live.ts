import { Component, DestroyRef, ElementRef, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { plainKey } from '../../core/plain-words';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, FieldLabels } from '../../core/api-client';
import {
  AssessmentFields,
  FIELD_KEYS,
  FIELD_LABELS,
  FIELD_PATHS,
  LiveAssessment,
  PlanningRow,
  PreparednessApi,
  PreparednessBundle,
  PreparednessHistoryItem,
  PreparednessWrite,
  assessmentFields,
  evidenceProblems,
  historyLine,
  preparednessError,
  recorderFromHistory,
  validationGaps,
  validationWho,
} from '../../core/preparedness-api';
import { supportTime } from '../../core/vulnerability-api';
import { fmtDate, manilaDay } from '../../core/dates';
import { PageParts } from '../page-parts';
import { Toasts } from '../../core/toast';
import { revealAlert } from '../reveal-alert';
type SaveKind = 'evidence' | 'checks' | 'validation' | 'publish' | 'withdraw';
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
  private readonly host = inject(ElementRef);
  private readonly injector = inject(Injector);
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
  readonly history = signal<PreparednessHistoryItem[]>([]);
  readonly historyError = signal('');
  readonly historyCursor = signal<string | null>(null);
  /**
   * E2E 10 Dec 2026: a save's message, shown in the step whose button made it (validation, publication and withdrawal
   * share the Validate step), so a refusal keeps the page and the step. `bad` is a refusal; otherwise a reminder.
   */
  readonly stepNote = signal<{ kind: SaveKind; text: string; bad: boolean } | null>(null);
  /** The signed-in user's id (`GET /auth/me`), or null while unknown. */
  readonly me = signal<string | null>(null);
  /**
   * Who recorded the current evidence: the assessment says, or for an older one its history does. The history comes newest
   * first, so the latest evidence edit among the rows read so far is the latest one (null while none is read).
   */
  readonly recorder = computed(() => {
    const a = this.bundle()?.assessment;
    if (!a) return null;
    if (a.recorded_by_user_id !== undefined) return a.recorded_by_user_id;
    return recorderFromHistory(this.history());
  });
  /**
   * Why this person can't record "Validated" (the server's 403 INDEPENDENT_VALIDATION_REQUIRED), or '' when they can:
   * the person who recorded the current evidence, and anyone viewing as someone else, may not validate it.
   */
  readonly validateBlock = computed(() => {
    if (this.access.viewingAs()) return 'Validating needs your own account. Return to your own account to validate this assessment.';
    const me = this.me();
    if (me && me === this.recorder())
      return 'You recorded the current evidence, so another staff member must validate it. You can still mark it pending or draft.';
    return '';
  });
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
  readonly fieldLabels: Record<keyof AssessmentFields, string> = FIELD_LABELS;
  /** Bug 5: a history row in plain words with who did it ("Validated by <name> (<role>)"), never its raw reason. */
  line(h: PreparednessHistoryItem) {
    return historyLine(h, this.me());
  }
  /** Who made the current validation, named from its history row when the server recorded the name. */
  validatedBy(validation: { actor_user_id: string | null }) {
    return validationWho(validation, this.history(), this.me());
  }
  /** A save's message for one step: the evidence form, the planning checks, or the Validate step. */
  noteFor(step: 'evidence' | 'checks' | 'validate') {
    const n = this.stepNote();
    if (!n) return null;
    return (n.kind === 'evidence' || n.kind === 'checks' ? n.kind : 'validate') === step ? n : null;
  }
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
    this.stepNote.set(null);
    this.me.set(null);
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
  /** The saved record becomes the baseline the draft is compared with: after a load, and after a save (its reply). */
  private apply(b: PreparednessBundle) {
    this.stepNote.set(null);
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
        const [b] = await Promise.all([this.api.get(this.id()!, signal), this.loadMe(epoch, signal)]);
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
  /** Who is signed in, to tell the recorder before they try to validate. Unknown on failure: the server still decides. */
  private async loadMe(epoch: number, signal: AbortSignal) {
    if (this.me()) return;
    try {
      const r = await this.api.identity(signal);
      if (epoch === this.epoch) this.me.set(r.user?.id ?? null);
    } catch {
      // Left unknown: a refused validation still says why, in the Validate step.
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
      // The history is newest first since 10 Dec 2026: a cursor from before (or from a list that changed) is refused as
      // INVALID_CURSOR, so the history is read again from the newest row.
      if (epoch === this.epoch && e instanceof ApiError && e.code === 'INVALID_CURSOR') await this.loadHistory(epoch);
      else if (epoch === this.epoch && !this.denied(e)) this.historyError.set(preparednessError(e));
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
  /** A save the page or the server refused: said in the step whose button was pressed, and moved to (STYLE: revealAlert). */
  private refuse(kind: SaveKind, text: string) {
    this.stepNote.set({ kind, text, bad: true });
    revealAlert(this.host, this.injector);
  }
  /** The form's field names for the server's field errors, the planning checks by their area. */
  private labels(): FieldLabels {
    const checks = (this.draft()?.actions ?? []).flatMap((a, i) => [
      ['/actions/' + i + '/owner', plainKey(a.domain) + ' owner'],
      ['/actions/' + i + '/evidence', plainKey(a.domain) + ' evidence'],
      ['/actions/' + i + '/status', plainKey(a.domain) + ' status'],
    ]);
    return { ...FIELD_PATHS, ...Object.fromEntries(checks) };
  }
  async save(kind: SaveKind) {
    const b = this.bundle(),
      d = this.draft();
    if (!b || !d || !this.canEdit() || this.busy() || this.conflict()) return;
    const decision = kind === 'validation' || kind === 'publish' || kind === 'withdraw';
    if (decision && !this.canPublish()) return;
    this.stepNote.set(null);
    if ((kind === 'evidence' && this.dirtyChecks()) || (kind === 'checks' && this.dirtyFields())) {
      this.refuse(kind, 'Save one evidence or planning form at a time; the other draft is preserved.');
      return;
    }
    if (decision && this.dirty()) {
      this.refuse(kind, 'Save your changes to the evidence or planning checks before you validate or publish.');
      return;
    }
    // Bug 6: an empty or invalid evidence form is not sent, and an unchanged one is not reported as saved.
    if (kind === 'evidence') {
      const problems = evidenceProblems(assessmentFields(d), manilaDay());
      if (problems.length || !this.dirtyFields()) {
        this.refuse(kind, problems.length ? problems.join(' ') : 'Nothing to save: the evidence is the same as the saved version.');
        return;
      }
    }
    if (kind === 'checks' && !this.dirtyChecks()) {
      this.refuse(kind, 'Nothing to save: the planning checks are the same as the saved version.');
      return;
    }
    if (kind === 'validation' && !this.source.trim()) {
      this.refuse(kind, 'Some details need fixing. Validation source: fill this in.');
      return;
    }
    // Bug 3: the server refuses "Validated" from the recorder and while viewing as someone; say so without asking it.
    if (kind === 'validation' && this.validation === 'validated' && this.validateBlock()) {
      this.refuse(kind, this.validateBlock());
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
      const r =
        decision && kind !== 'validation'
          ? await this.api.publish(b.assessment.barangay_id, b.assessment.version, kind === 'publish')
          : await this.api.save(b.assessment.barangay_id, write);
      if (epoch !== this.epoch) return;
      // Bug 4: the saved record in the reply is the new baseline, so the draft is clean and validation can follow at once.
      this.apply(r);
      this.source = '';
      this.notice.set('Saved. The current version is shown.');
      this.toasts.success('Preparedness record saved.');
      const gaps = kind === 'evidence' ? validationGaps(r.assessment, manilaDay()) : [];
      if (gaps.length) this.stepNote.set({ kind, text: `Before it can be validated, also record: ${gaps.join(', ')}.`, bad: false });
      await this.loadHistory(epoch);
    } catch (e) {
      if (epoch !== this.epoch) return;
      // Bug 3: a rule about who may validate, or any refusal while viewing as someone, refuses this one action; the
      // page, its draft and its step stay. Only lost access (denied) clears the record.
      if (e instanceof ApiError && e.status === 403 && (e.code === 'INDEPENDENT_VALIDATION_REQUIRED' || this.access.viewingAs())) {
        this.refuse(kind, (e.code === 'INDEPENDENT_VALIDATION_REQUIRED' && this.validateBlock()) || preparednessError(e, this.labels()));
        return;
      }
      if (this.denied(e)) return;
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
        this.conflict.set(true);
        this.error.set(preparednessError(e));
        return;
      }
      this.refuse(kind, preparednessError(e, this.labels()));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
}
