import {
  Component,
  DestroyRef,
  HostListener,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService } from '../../core/access';
import { plainKey } from '../../core/plain-words';
import { API_CONFIG } from '../../core/api-config';
import { loadApiSession } from '../../core/session';
import { describeError } from '../../core/api-client';
import { CentreConfigurationApi, OCentre } from '../../core/centre-configuration-api';
import {
  CentreReviewApi,
  ReviewContext,
  ReviewPolicy,
  ReviewManifest,
  ReviewSummary,
  ReviewCurrent,
  ReviewReceipt,
  ReviewEvent,
  ReviewKind,
} from '../../core/centre-review-api';
import { manilaDateTime } from '../../core/dates';
export interface ReviewReference {
  uuid: string;
  kind: ReviewKind;
  centre_id: string;
  configuration_id: string;
  case_id: string | null;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTION: Record<ReviewKind, string> = {
  provenance: 'Edit review provenance',
  prepare: 'Prepare administrative review',
  recapture: 'Prepare administrative review',
  submit: 'Submit administrative review',
  decide: 'Decide administrative review',
  revoke: 'Revoke administrative review',
};
@Component({
  selector: 'app-live-centre-review',
  imports: [FormsModule, RouterLink],
  templateUrl: './centre-review.html',
  styleUrls: ['../original-evidence.css', '../authority-review.css', './centre-review.css'],
})
export class LiveCentreReview {
  readonly w = plainKey;
  readonly when = manilaDateTime;
  reasons(list: string[]) {
    return list.map(plainKey).join(', ');
  }
  readonly access = inject(AccessService);
  readonly api = inject(CentreReviewApi);
  private configs = inject(CentreConfigurationApi);
  private config = inject(API_CONFIG);
  private route = inject(ActivatedRoute);
  private destroy = inject(DestroyRef);
  readonly view = toSignal(this.route.paramMap.pipe(map((p) => p.get('view') ?? 'overview')), {
    initialValue: 'overview',
  });
  readonly query = toSignal(this.route.queryParamMap.pipe(map((p) => p.get('centre') ?? '')), {
    initialValue: '',
  });
  readonly tabs = [
    ['overview', 'Authority overview'],
    ['policy', 'Policy source'],
    ['designation', 'Reviewer designation'],
    ['compare', 'Compare & submit'],
    ['decision', 'Sample decision'],
    ['lifecycle', 'Lifecycle'],
    ['history', 'History & recovery'],
  ];
  readonly ctx = signal<ReviewContext | null>(null);
  readonly centres = signal<OCentre[]>([]);
  readonly centre = signal('');
  readonly policy = signal<ReviewPolicy | null>(null);
  readonly manifest = signal<ReviewManifest | null>(null);
  readonly cases = signal<ReviewSummary[]>([]);
  readonly current = signal<ReviewCurrent | null>(null);
  readonly events = signal<ReviewEvent[]>([]);
  readonly caseCursor = signal<string | null>(null);
  readonly eventCursor = signal<string | null>(null);
  readonly selectedCase = signal('');
  readonly receipt = signal<ReviewReceipt | null>(null);
  readonly pending = signal<ReviewReference | null>(null);
  readonly corrupt = signal(false);
  readonly busy = signal(false);
  readonly notice = signal('');
  readonly error = signal('');
  readonly manifestError = signal('');
  readonly online = signal(typeof navigator === 'undefined' || navigator.onLine);
  readonly target = computed(() => this.centres().find((c) => c.id === this.centre()) ?? null);
  readonly configuration = computed(() => this.target()?.configuration_id ?? '');
  reason = '';
  source = '';
  sourceRevision = '';
  notes = '';
  private epoch = 0;
  private reads = new AbortController();
  private stampValue = '';
  private identity = '';
  private key = '';
  private seen = new Map<
    string,
    { caseVersion: number; headVersion: number | null; invalidated: string | null }
  >();
  constructor() {
    effect(() => {
      this.access.current();
      this.access.viewingAs();
      this.query();
      untracked(() => void this.initialize());
    });
    this.destroy.onDestroy(() => {
      this.epoch++;
      this.reads.abort();
      this.clear();
      this.ctx.set(null);
      this.identity = '';
    });
  }
  private stamp() {
    const p = this.access.current();
    return JSON.stringify({
      id: p.id,
      scope: p.scope,
      tabs: p.tabs,
      as: this.access.viewingAs(),
      superAdmin: p.superAdmin,
      sid: loadApiSession()?.sessionId,
    });
  }
  private valid(n: number) {
    return n === this.epoch && this.stampValue === this.stamp();
  }
  actor() {
    return (
      !!this.identity &&
      this.stampValue === this.stamp() &&
      !this.access.current().superAdmin &&
      !this.access.viewingAs() &&
      this.ctx()?.person_id === this.access.current().id
    );
  }
  can(a: string) {
    return this.actor() && !!this.ctx()?.actions.includes(a);
  }
  privateRead() {
    return (
      this.online() &&
      this.can('View review private') &&
      this.policy()?.private_fields === 'included'
    );
  }
  base() {
    return (
      this.privateRead() &&
      !this.busy() &&
      !this.pending() &&
      !this.corrupt() &&
      !!this.configuration()
    );
  }
  designation(role: 'preparer' | 'reviewer' | 'editor', allowExpiredPolicy = false) {
    const p = this.policy()?.policy,
      c = this.ctx();
    if (!p || !c || !this.actor() || !this.ctx()?.synthetic_enabled) return false;
    const now = Math.max(Date.parse(c.server_time), Date.now());
    const valid = (d: { effective: string; expires: string; revoked: boolean }) =>
      !d.revoked && Date.parse(d.effective) <= now && now < Date.parse(d.expires);
    return (
      (allowExpiredPolicy || valid(p)) &&
      p.designations.some(
        (d) =>
          d.role === role &&
          d.user_id === c.user_id &&
          d.person_id === c.person_id &&
          d.purpose === p.purpose &&
          valid(d),
      )
    );
  }
  matches() {
    return (
      !!this.current() &&
      !!this.manifest() &&
      JSON.stringify(this.current()!.case.manifest) === JSON.stringify(this.manifest())
    );
  }
  separated() {
    const c = this.current()?.case,
      u = this.ctx()?.user_id;
    return (
      !!c &&
      !!u &&
      c.prepared_by !== u &&
      c.prepared_person_id !== this.ctx()?.person_id &&
      !c.manifest.input_authors.includes(u)
    );
  }
  canPrepare() {
    return (
      this.base() && this.can(ACTION.prepare) && this.designation('preparer') && !!this.manifest()
    );
  }
  canNew() {
    return (
      this.canPrepare() &&
      (this.cases().length === 0 ||
        (!!this.current()?.lineage && this.current()?.lineage?.current_case_id === null))
    );
  }
  canCapture() {
    return (
      this.canPrepare() &&
      this.current()?.case.state === 'draft' &&
      this.current()?.case.prepared_by === this.ctx()?.user_id &&
      !!this.current()?.lineage &&
      this.current()?.case.predecessor_id === this.current()?.lineage?.current_case_id
    );
  }
  lineageMatches() {
    return (
      !!this.current()?.lineage &&
      this.current()!.case.captured_lineage_version === this.current()!.lineage!.version &&
      this.current()!.case.predecessor_id === this.current()!.lineage!.current_case_id
    );
  }
  hasReviewer() {
    const p = this.policy()?.policy,
      c = this.current()?.case;
    const now = Math.max(Date.parse(this.ctx()?.server_time ?? ''), Date.now());
    return (
      !!p &&
      p.designations.some(
        (d) =>
          d.role === 'reviewer' &&
          !d.revoked &&
          d.purpose === p.purpose &&
          Date.parse(d.effective) <= now &&
          now < Date.parse(d.expires) &&
          d.user_id !== c?.prepared_by &&
          d.person_id !== c?.prepared_person_id &&
          !c?.manifest.input_authors.includes(d.user_id),
      )
    );
  }
  canSubmit() {
    return (
      this.base() &&
      this.can(ACTION.submit) &&
      this.hasReviewer() &&
      this.designation('preparer') &&
      this.current()?.case.state === 'draft' &&
      this.current()?.case.prepared_by === this.ctx()?.user_id &&
      this.matches() &&
      this.lineageMatches()
    );
  }
  canDecide() {
    return (
      this.base() &&
      this.can(ACTION.decide) &&
      this.designation('reviewer') &&
      this.current()?.case.state === 'submitted' &&
      this.separated() &&
      this.matches() &&
      this.lineageMatches()
    );
  }
  canRevoke() {
    return (
      this.base() &&
      this.can(ACTION.revoke) &&
      this.designation('reviewer', true) &&
      !!this.current()?.decision &&
      this.current()?.case.state !== 'revoked' &&
      this.separated()
    );
  }
  canReplace() {
    return (
      this.canPrepare() &&
      !!this.current()?.decision &&
      this.current()?.lineage?.current_case_id === this.current()?.case.id
    );
  }
  clear() {
    this.policy.set(null);
    this.manifest.set(null);
    this.cases.set([]);
    this.current.set(null);
    this.events.set([]);
    this.receipt.set(null);
    this.selectedCase.set('');
    this.caseCursor.set(null);
    this.eventCursor.set(null);
    this.reason = '';
    this.source = '';
    this.sourceRevision = '';
    this.notes = '';
    this.notice.set('');
    this.error.set('');
    this.manifestError.set('');
  }
  get recoveryKey() {
    return this.key;
  }
  private fault(message: string) {
    this.corrupt.set(true);
    this.clear();
    this.notice.set(message + ' Original raw reference preserved; no replacement or replay.');
  }
  private restore() {
    this.pending.set(null);
    this.corrupt.set(false);
    if (!this.key) return;
    try {
      const raw = sessionStorage.getItem(this.key);
      if (raw === null) return;
      const p = JSON.parse(raw) as ReviewReference;
      if (
        !p ||
        Object.keys(p).sort().join(',') !== 'case_id,centre_id,configuration_id,kind,uuid' ||
        ![p.uuid, p.centre_id, p.configuration_id].every(
          (x) => typeof x === 'string' && UUID.test(x),
        ) ||
        (p.case_id !== null && (typeof p.case_id !== 'string' || !UUID.test(p.case_id))) ||
        !Object.hasOwn(ACTION, p.kind)
      )
        throw Error('Invalid shape');
      this.pending.set(p);
    } catch {
      this.fault('Recovery reference unavailable or corrupt.');
    }
  }
  private keep(p: ReviewReference) {
    try {
      const raw = JSON.stringify(p),
        old = sessionStorage.getItem(this.key);
      if (old !== null && old !== raw) throw Error('Existing reference');
      sessionStorage.setItem(this.key, raw);
      if (sessionStorage.getItem(this.key) !== raw) throw Error('Readback');
      this.pending.set(p);
      return true;
    } catch {
      this.pending.set(p);
      this.fault('Minimal reference could not be retained; no command sent.');
      return false;
    }
  }
  private resolve() {
    try {
      if (sessionStorage.getItem(this.key) !== JSON.stringify(this.pending()))
        throw Error('Changed reference');
      sessionStorage.removeItem(this.key);
      if (sessionStorage.getItem(this.key) !== null) throw Error('Remove failure');
      this.pending.set(null);
      return true;
    } catch {
      this.fault('Confirmed receipt read but storage reconciliation failed.');
      return false;
    }
  }
  retryRetention() {
    if (!this.corrupt() || !this.pending()) return;
    const p = this.pending()!;
    try {
      const raw = JSON.stringify(p),
        old = sessionStorage.getItem(this.key);
      if (old !== null && old !== raw) throw Error('Different raw');
      sessionStorage.setItem(this.key, raw);
      if (sessionStorage.getItem(this.key) !== raw) throw Error('Readback');
      this.corrupt.set(false);
      this.notice.set(
        'Same reference retained; recover by GET or explicitly fence. No command replay.',
      );
    } catch {
      this.notice.set(
        'Reference still not available; a manual check is needed. Nothing is deleted and no new action is started.',
      );
    }
  }
  reconcile() {
    this.notice.set(
      'Manual check requested. Nothing is deleted, replaced or sent again.',
    );
  }
  async initialize() {
    const previous = { key: this.key, pending: this.pending() };
    const n = ++this.epoch;
    this.reads.abort();
    this.reads = new AbortController();
    this.stampValue = this.stamp();
    this.clear();
    this.ctx.set(null);
    this.centres.set([]);
    this.identity = '';
    this.key = '';
    this.pending.set(null);
    this.corrupt.set(false);
    this.busy.set(true);
    this.seen.clear();
    try {
      if (!this.online()) return;
      const [id, ctx] = await Promise.all([
        this.configs.identity(this.reads.signal),
        this.api.context(this.reads.signal),
      ]);
      if (!this.valid(n)) return;
      if (
        !id.user ||
        id.user.id !== ctx.user_id ||
        ctx.person_id !== this.access.current().id ||
        this.access.viewingAs() ||
        this.access.current().superAdmin
      )
        throw Error('Actual review identity unavailable');
      this.identity = id.user.id;
      this.ctx.set(ctx);
      this.key =
        'milagros.review.reference.v1:' +
        location.origin +
        ':' +
        this.config.baseUrl +
        ':' +
        id.user.id +
        ':' +
        ctx.person_id;
      this.restore();
      if (
        previous.key === this.key &&
        previous.pending &&
        JSON.stringify(previous.pending) !== JSON.stringify(this.pending())
      ) {
        this.pending.set(previous.pending);
        this.fault('Original in-memory reference differs from storage.');
      }
      let cursor: string | undefined;
      const centres: OCentre[] = [];
      do {
        const p = await this.configs.centres(cursor, this.reads.signal);
        if (!this.valid(n)) return;
        centres.push(...p.items);
        cursor = p.next_cursor ?? undefined;
        if (centres.length > 10000) throw Error('Centre bound exceeded');
      } while (cursor);
      this.centres.set(centres);
      const requested = this.pending()?.centre_id ?? this.query() ?? '';
      const idCentre = centres.some((c) => c.id === requested)
        ? requested
        : (centres.find((c) => c.configuration_id)?.id ?? '');
      this.centre.set(idCentre);
      if (this.pending() && this.pending()!.configuration_id !== this.configuration())
        throw Error('Recovery target not available');
      await this.readTarget(n);
      if (this.valid(n))
        this.notice.set(
          this.corrupt()
            ? 'Recovery reference unavailable or corrupt; all new intents blocked.'
            : this.pending()
              ? 'Earlier action unresolved; recover that same action only.'
              : 'Fresh data loaded. No review action was sent.',
        );
    } catch (e) {
      if (this.valid(n)) {
        this.clear();
        this.ctx.set(null);
        this.error.set(describeError(e));
        this.notice.set('Private context unavailable; no empty-result or success fallback.');
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  private async freshContext(n: number) {
    const c = await this.api.context(this.reads.signal);
    if (!this.valid(n)) return false;
    if (
      c.user_id !== this.identity ||
      c.person_id !== this.access.current().id ||
      JSON.stringify(c.actions) !== JSON.stringify(this.ctx()?.actions)
    )
      throw Error('Current authority changed');
    if (this.configuration() && c.actions.includes('View review private')) {
      const privacy = await this.api.policy(this.configuration(), this.reads.signal);
      if (!this.valid(n)) return false;
      if (
        privacy.configuration_id !== this.configuration() ||
        privacy.private_fields !== 'included'
      )
        throw Error('Configuration private authority changed');
      this.policy.set(privacy);
    }
    this.ctx.set(c);
    return true;
  }
  private async readTarget(n: number) {
    const id = this.configuration();
    if (!id) return;
    const p = await this.api.policy(id, this.reads.signal);
    if (!this.valid(n) || !(await this.freshContext(n))) return;
    this.policy.set(p);
    if (p.private_fields !== 'included') return;
    const list = await this.api.cases(id, undefined, this.reads.signal);
    if (!this.valid(n)) return;
    let manifest: ReviewManifest | null = null;
    try {
      manifest = await this.api.manifest(id, this.reads.signal);
    } catch (e) {
      if (!this.valid(n)) return;
      this.manifestError.set(describeError(e));
    }
    if (!(await this.freshContext(n))) return;
    this.cases.set(list.items);
    this.caseCursor.set(list.next_cursor);
    this.manifest.set(manifest);
    this.source = p.provenance?.source ?? '';
    this.sourceRevision = p.provenance?.source_revision ?? '';
    this.notes = p.provenance?.notes ?? '';
  }
  async chooseCentre(id: string) {
    if (this.busy() || this.pending() || this.corrupt()) return;
    this.centre.set(id);
    this.clear();
    const n = ++this.epoch;
    this.reads.abort();
    this.reads = new AbortController();
    this.busy.set(true);
    try {
      await this.readTarget(n);
    } catch (e) {
      if (this.valid(n)) {
        this.clear();
        this.error.set(describeError(e));
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  async refresh() {
    await this.initialize();
  }
  private async getCurrent(caseId: string, n: number, expected?: number) {
    const r = await this.api.current(this.configuration(), caseId, this.reads.signal);
    if (!this.valid(n)) return;
    if (
      r.case.configuration_id !== this.configuration() ||
      r.case.id !== caseId ||
      (expected !== undefined && r.case.version < expected)
    )
      throw Error('Current resource mismatch');
    const prior = this.seen.get(caseId);
    if (
      (r.case.invalidated_at &&
        !prior?.invalidated &&
        r.case.version > (expected ?? this.cases().find((c) => c.id === caseId)?.version ?? 0)) ||
      (prior && r.case.version !== prior.caseVersion && expected === undefined)
    )
      throw Error(
        'The case changed unexpectedly. Stop and ask the system administrator to confirm it.',
      );
    if (!(await this.freshContext(n))) return;
    this.seen.set(caseId, {
      caseVersion: r.case.version,
      headVersion: r.lineage?.version ?? null,
      invalidated: r.case.invalidated_at,
    });
    this.current.set(r);
    this.selectedCase.set(caseId);
    this.manifest.set(r.current_manifest);
  }
  async openCase(id: string) {
    if (this.busy() || !this.privateRead() || !UUID.test(id)) return;
    const n = this.epoch;
    this.current.set(null);
    this.receipt.set(null);
    this.reason = '';
    this.busy.set(true);
    try {
      await this.getCurrent(id, n);
      if (this.valid(n))
        this.notice.set(
          'Records rechecked. A newly found invalidation may be recorded and update the case. The original decision does not change.',
        );
    } catch (e) {
      if (this.valid(n)) {
        this.clear();
        this.error.set(describeError(e));
        this.notice.set(
          'The case check is unavailable or the case changed unexpectedly. Stop here; nothing is checked again automatically.',
        );
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  async more(kind: 'cases' | 'history') {
    if (this.busy() || !this.privateRead()) return;
    const cursor = kind === 'cases' ? this.caseCursor() : this.eventCursor();
    if (!cursor) return;
    const n = this.epoch;
    this.busy.set(true);
    try {
      if (kind === 'cases') {
        const p = await this.api.cases(this.configuration(), cursor, this.reads.signal);
        if (!this.valid(n) || !(await this.freshContext(n))) return;
        this.cases.update((a) => [...a, ...p.items]);
        this.caseCursor.set(p.next_cursor);
      } else {
        const p = await this.api.history(this.configuration(), cursor, this.reads.signal);
        if (!this.valid(n) || !(await this.freshContext(n))) return;
        this.events.update((a) => [...a, ...p.items]);
        this.eventCursor.set(p.next_cursor);
      }
    } catch (e) {
      if (this.valid(n)) {
        this.clear();
        this.error.set(describeError(e));
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  async history() {
    if (this.busy() || !this.privateRead() || !this.can('View review history')) return;
    const n = this.epoch;
    this.events.set([]);
    this.busy.set(true);
    try {
      const p = await this.api.history(this.configuration(), undefined, this.reads.signal);
      if (!this.valid(n) || !(await this.freshContext(n))) return;
      this.events.set(p.items);
      this.eventCursor.set(p.next_cursor);
    } catch (e) {
      if (this.valid(n)) {
        this.clear();
        this.error.set(describeError(e));
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  private checkReceipt(r: ReviewReceipt, p: ReviewReference) {
    if (
      r.client_uuid !== p.uuid ||
      r.configuration_id !== p.configuration_id ||
      r.kind !== p.kind ||
      !['recorded', 'closed_without_execution'].includes(r.state) ||
      (r.state === 'closed_without_execution' &&
        (!r.definitive_no_execution ||
          r.resource_id !== null ||
          r.resource_version !== null ||
          r.case_id !== null)) ||
      (r.state === 'recorded' &&
        (!r.resource_id ||
          !Number.isInteger(r.resource_version) ||
          (r.resource_version ?? 0) < 1 ||
          r.definitive_no_execution ||
          (p.kind !== 'provenance' && r.case_id !== r.resource_id) ||
          (p.kind !== 'prepare' && p.kind !== 'provenance' && r.case_id !== p.case_id)))
    )
      throw Error('Original receipt mismatch');
  }
  async command(
    kind: ReviewKind,
    outcome?: 'administratively_approved' | 'administratively_rejected',
    replacement = false,
  ) {
    if (!this.base()) return;
    const c = this.current(),
      reason = this.reason.trim();
    if (
      (kind === 'prepare' && (!(replacement ? this.canReplace() : this.canNew()) || !reason)) ||
      (kind === 'recapture' && !this.canCapture()) ||
      (kind === 'submit' && !this.canSubmit()) ||
      (kind === 'decide' && (!this.canDecide() || !reason || !outcome)) ||
      (kind === 'revoke' && (!this.canRevoke() || !reason)) ||
      (kind === 'provenance' &&
        (!this.can(ACTION.provenance) ||
          !this.designation('editor') ||
          !this.source.trim() ||
          !this.sourceRevision.trim() ||
          !this.notes.trim()))
    )
      return;
    if (
      reason.length > 2000 ||
      [this.source, this.sourceRevision, this.notes].some((s) => s.length > 2000)
    )
      return;
    if (
      !confirm(
        'Record this sample decision against the versions shown? It gives no real authority.',
      )
    )
      return;
    const p: ReviewReference = {
      uuid: crypto.randomUUID(),
      kind,
      centre_id: this.centre(),
      configuration_id: this.configuration(),
      case_id:
        kind === 'prepare'
          ? replacement
            ? c!.case.id
            : null
          : kind === 'provenance'
            ? null
            : c!.case.id,
    };
    let body: Record<string, unknown> = { client_uuid: p.uuid };
    if (kind === 'prepare')
      body = {
        ...body,
        manifest: this.manifest(),
        predecessor_id: p.case_id,
        expected_lineage_version: c?.lineage?.version ?? 0,
        reason,
      };
    else if (kind === 'provenance')
      body = {
        ...body,
        expected_version: this.policy()?.provenance?.version ?? 0,
        source: this.source.trim(),
        source_revision: this.sourceRevision.trim(),
        notes: this.notes.trim(),
      };
    else {
      body['expected_version'] = c!.case.version;
      if (kind === 'recapture') body['manifest'] = this.manifest();
      if (kind === 'decide') {
        body['outcome'] = outcome;
        body['reason'] = reason;
      }
      if (kind === 'revoke') {
        body['decision_id'] = c!.decision!.id;
        body['reason'] = reason;
      }
    }
    if (!this.keep(p)) return;
    const n = this.epoch;
    this.busy.set(true);
    this.clear();
    try {
      const r = await this.api.command(
        p.configuration_id,
        kind,
        body,
        kind === 'prepare' || kind === 'provenance' ? undefined : p.case_id!,
      );
      if (!this.valid(n)) return;
      await this.acceptReceipt(r, p, n);
    } catch (e) {
      if (this.valid(n)) {
        this.clear();
        this.error.set(describeError(e));
        this.notice.set(
          'Result unresolved. Keep the same reference; do not resend or start a new action. A conflict, denial or unavailable reply does not mean it failed.',
        );
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  private async acceptReceipt(r: ReviewReceipt, p: ReviewReference, n: number) {
    this.checkReceipt(r, p);
    await this.readTarget(n);
    if (!this.valid(n) || !this.privateRead()) throw Error('Current private authority unavailable');
    if (r.state === 'recorded' && r.case_id)
      await this.getCurrent(r.case_id, n, r.resource_version ?? undefined);
    if (!this.valid(n) || !this.privateRead()) return;
    if (
      r.state === 'recorded' &&
      p.kind === 'prepare' &&
      this.current()?.case.predecessor_id !== p.case_id
    )
      throw Error('Prepared predecessor mismatch');
    if (
      r.state === 'recorded' &&
      p.kind === 'provenance' &&
      (this.policy()?.provenance?.id !== r.resource_id ||
        (this.policy()?.provenance?.version ?? 0) < (r.resource_version ?? 1))
    )
      throw Error('The source record changed; reload and check it');
    this.receipt.set(r);
    if (this.resolve())
      this.notice.set(
        r.state === 'closed_without_execution'
          ? 'Explicit serialized terminal no-execution fence confirmed. No command replay or operational authority.'
          : 'Receipt confirmed. The current case status was loaded separately. This gives no real authority.',
      );
  }
  async recover(fence = false) {
    if (
      this.busy() ||
      !this.privateRead() ||
      this.corrupt() ||
      !this.pending() ||
      !this.can(ACTION[this.pending()!.kind])
    )
      return;
    const p = this.pending()!;
    if (p.configuration_id !== this.configuration() || p.centre_id !== this.centre()) return;
    if (
      fence &&
      !confirm(
        'Cancel this same pending action? If it was already recorded, you get its original receipt; if not, it is stopped and cannot run later.',
      )
    )
      return;
    const n = this.epoch;
    this.busy.set(true);
    this.clear();
    try {
      const r = fence
        ? await this.api.fence(p.configuration_id, p.uuid, p.kind)
        : await this.api.receipt(p.configuration_id, p.uuid, this.reads.signal);
      if (!this.valid(n)) return;
      await this.acceptReceipt(r, p, n);
    } catch (e) {
      if (this.valid(n)) {
        this.clear();
        this.error.set(describeError(e));
        this.notice.set(
          'Still unresolved (unknown, denied, conflict or unavailable). Nothing is cancelled, deleted, started or resent automatically.',
        );
      }
    } finally {
      if (this.valid(n)) this.busy.set(false);
    }
  }
  json(value: unknown) {
    return JSON.stringify(value, null, 2);
  }
  @HostListener('window:offline') offline() {
    this.online.set(false);
    this.epoch++;
    this.reads.abort();
    this.clear();
    this.ctx.set(null);
    this.busy.set(false);
    this.notice.set(
      'Offline: protected data/forms cleared; minimal unresolved reference retained. No automatic retry.',
    );
  }
  @HostListener('window:online') connected() {
    this.online.set(true);
    void this.initialize();
  }
}
