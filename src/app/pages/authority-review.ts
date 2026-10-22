import { Component, HostListener, OnDestroy, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  AuthorityReviewExercise,
  ExerciseActor,
  ExerciseCase,
  ExerciseCommand,
  ExerciseFailure,
  ExerciseProjection,
  ExerciseReceipt,
  ExerciseRole,
  ExerciseScenario,
  EXERCISE_ROLES,
  EXERCISE_CENTRE,
  EXERCISE_POLICY,
  exerciseActor,
} from '../core/authority-review-exercise';
interface Pending {
  uuid: string;
  kind: ExerciseCommand;
  centre_id: string;
  case_id: string | null;
  policy_id: string;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
@Component({
  selector: 'app-authority-review-exercise',
  imports: [FormsModule, RouterLink],
  templateUrl: './authority-review.html',
  styleUrls: ['./original-evidence.css', './authority-review.css'],
})
export class AuthorityReviewPage implements OnDestroy {
  readonly engine = inject(AuthorityReviewExercise);
  readonly enabled = !environment.apiBaseUrl;
  readonly view = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('view') ?? 'overview')),
    { initialValue: 'overview' },
  );
  readonly roles = EXERCISE_ROLES;
  readonly tabs = [
    ['overview', 'OP01 Authority overview'],
    ['policy', 'OP02 Policy provenance'],
    ['designation', 'OP03 Reviewer designation'],
    ['compare', 'OP04 Compare & submit'],
    ['decision', 'OP05 Synthetic decision'],
    ['lifecycle', 'OP06 Lifecycle'],
    ['history', 'OP07 History & recovery'],
  ];
  readonly projection = signal<ExerciseProjection | null>(null);
  readonly pending = signal<Pending | null>(null);
  readonly corrupt = signal(false);
  readonly receipt = signal<ExerciseReceipt | null>(null);
  readonly selectedCase = signal('');
  readonly notice = signal('');
  readonly error = signal('');
  readonly lost = signal(false);
  readonly online = signal(true);
  role: ExerciseRole = 'author';
  scenario: ExerciseScenario = 'missing_policy';
  viewAs = false;
  superAdmin = false;
  alias = false;
  decisionReason = '';
  lifecycleReason = '';
  draftSource = '';
  draftRevision = '';
  draftNotes = '';
  loseNext = false;
  readonly current = computed(
    () => this.projection()?.cases?.find((c) => c.id === this.selectedCase()) ?? null,
  );
  readonly privateRead = computed(
    () => this.enabled && this.online() && this.projection()?.private_fields === 'included',
  );
  readonly base = computed(() => this.privateRead() && !this.pending() && !this.corrupt());
  constructor() {
    if (this.enabled) {
      this.restore();
      this.read();
    }
  }
  actor(): ExerciseActor {
    const a = exerciseActor(this.role);
    return {
      ...a,
      viewAs: this.viewAs,
      superAdmin: this.superAdmin,
      person: this.alias ? 'synthetic-person-B' : a.person,
    };
  }
  get key() {
    return (
      'milagros.synthetic.op.reference.v1:local-only:' +
      this.actor().user +
      ':' +
      this.actor().person
    );
  }
  actorLabel() {
    return this.roles.find((r) => r.role === this.role)?.label ?? 'Unknown synthetic actor';
  }
  canPrepare() {
    return this.base() && this.role === 'author' && this.engine.role(this.actor()) === 'author';
  }
  canSubmit() {
    return (
      this.canPrepare() &&
      this.current()?.state === 'draft' &&
      this.projection()!.blockers.length === 0 &&
      this.manifestMatches()
    );
  }
  canDecide() {
    return (
      this.base() &&
      ['reviewer', 'second_reviewer'].includes(this.role) &&
      this.engine.role(this.actor()) === this.role &&
      this.current()?.state === 'submitted' &&
      this.current()?.author_user !== this.actor().user &&
      this.projection()!.blockers.length === 0 &&
      this.manifestMatches()
    );
  }
  canRevoke() {
    const c = this.current();
    return (
      this.base() &&
      ['reviewer', 'second_reviewer'].includes(this.role) &&
      this.engine.role(this.actor()) === this.role &&
      this.scenario !== 'designation_missing' &&
      c?.decision?.result === 'administrative_approved' &&
      !/revocation|Superseded/.test(this.engine.applicability(c.id))
    );
  }
  manifestMatches() {
    return (
      !!this.current() &&
      JSON.stringify(this.current()!.bound) === JSON.stringify(this.projection()?.manifest)
    );
  }
  applicability(c: ExerciseCase) {
    return this.engine.applicability(c.id);
  }
  clearPrivate() {
    this.projection.set(null);
    this.receipt.set(null);
    this.selectedCase.set('');
    this.decisionReason = '';
    this.lifecycleReason = '';
    this.draftSource = '';
    this.draftRevision = '';
    this.draftNotes = '';
    this.notice.set('');
    this.error.set('');
  }
  private fault(message: string) {
    this.corrupt.set(true);
    this.clearPrivate();
    this.notice.set(
      message + ' Raw reference is preserved; no replacement, replay or new UUID is authorized.',
    );
  }
  private restore() {
    this.pending.set(null);
    this.corrupt.set(false);
    try {
      const raw = sessionStorage.getItem(this.key);
      if (raw === null) return;
      const p = JSON.parse(raw) as Pending;
      if (
        !p ||
        Object.keys(p).sort().join(',') !== 'case_id,centre_id,kind,policy_id,uuid' ||
        !UUID.test(p.uuid) ||
        p.centre_id !== EXERCISE_CENTRE ||
        p.policy_id !== EXERCISE_POLICY ||
        (p.case_id !== null && !UUID.test(p.case_id)) ||
        ![
          'create',
          'capture',
          'submit',
          'approve',
          'reject',
          'revoke',
          'replacement',
          'policy_draft',
        ].includes(p.kind)
      )
        throw Error('Invalid ref');
      this.pending.set(p);
    } catch {
      this.fault('Recovery reference unavailable or corrupt.');
    }
  }
  private keep(p: Pending) {
    try {
      const raw = JSON.stringify(p),
        old = sessionStorage.getItem(this.key);
      if (old !== null && old !== raw) throw Error('Another reference exists');
      sessionStorage.setItem(this.key, raw);
      if (sessionStorage.getItem(this.key) !== raw) throw Error('Readback failure');
      this.pending.set(p);
      return true;
    } catch {
      this.pending.set(p);
      this.fault('Minimal recovery reference cannot be retained. No fixture command was sent.');
      return false;
    }
  }
  private resolve() {
    try {
      if (sessionStorage.getItem(this.key) !== JSON.stringify(this.pending()))
        throw Error('Ref changed');
      sessionStorage.removeItem(this.key);
      if (sessionStorage.getItem(this.key) !== null) throw Error('Remove failed');
      this.pending.set(null);
      return true;
    } catch {
      this.fault('Known result read but recovery storage cannot be reconciled.');
      return false;
    }
  }
  read() {
    if (!this.enabled || !this.online()) return;
    const prior = this.selectedCase();
    this.clearPrivate();
    const p = this.engine.project(this.actor());
    this.projection.set(p);
    if (p.private_fields === 'included') {
      this.selectedCase.set(
        p.cases!.some((c) => c.id === prior) ? prior : (p.cases?.at(-1)?.id ?? ''),
      );
      this.draftSource = p.policy!.provenance_draft.source;
      this.draftRevision = p.policy!.provenance_draft.revision;
      this.draftNotes = p.policy!.provenance_draft.notes;
    }
    this.notice.set(
      this.corrupt()
        ? 'Recovery reference unavailable or corrupt; new intents remain blocked.'
        : this.pending()
          ? 'Original fixture intent unresolved. Read the same UUID; no replacement.'
          : 'Fresh local fixture read only; no API call.',
    );
  }
  changeActor() {
    this.clearPrivate();
    this.restore();
    this.read();
  }
  chooseCase(id: string) {
    if (this.pending() || this.corrupt()) return;
    this.clearPrivate();
    const p = this.engine.project(this.actor());
    this.projection.set(p);
    this.selectedCase.set(p.cases?.some((c) => c.id === id) ? id : '');
  }
  simulate() {
    if (this.pending() || this.corrupt()) return;
    this.clearPrivate();
    this.engine.simulate(this.scenario);
    this.read();
  }
  changeRoom() {
    if (this.pending() || this.corrupt()) return;
    this.clearPrivate();
    this.engine.changeRoom();
    this.read();
  }
  toggleBytes() {
    if (this.pending() || this.corrupt()) return;
    this.clearPrivate();
    this.engine.toggleBytes();
    this.read();
  }
  expire() {
    if (this.pending() || this.corrupt()) return;
    this.clearPrivate();
    this.engine.advanceExpiry();
    this.read();
  }
  async perform(kind: ExerciseCommand) {
    if (!this.base()) return;
    const c = this.current(),
      actor = this.actor(),
      uuid = crypto.randomUUID(),
      p: Pending = {
        uuid,
        kind,
        centre_id: EXERCISE_CENTRE,
        case_id: c?.id ?? null,
        policy_id: EXERCISE_POLICY,
      };
    const decision = this.decisionReason,
      lifecycle = this.lifecycleReason,
      source = this.draftSource,
      revision = this.draftRevision,
      notes = this.draftNotes;
    if (
      (kind === 'create' && !this.canPrepare()) ||
      (kind === 'capture' && (!this.canPrepare() || c?.state !== 'draft')) ||
      (kind === 'submit' && !this.canSubmit()) ||
      (['approve', 'reject'].includes(kind) && (!this.canDecide() || !decision.trim())) ||
      (kind === 'revoke' && (!this.canRevoke() || !lifecycle.trim())) ||
      (kind === 'replacement' && (!this.canPrepare() || !c?.decision || !lifecycle.trim())) ||
      (kind === 'policy_draft' &&
        (this.role !== 'configurer' || this.engine.role(actor) !== 'configurer'))
    )
      return;
    if (!this.keep(p)) return;
    try {
      let r: ExerciseReceipt;
      if (kind === 'create') r = this.engine.create(actor, uuid);
      else if (kind === 'replacement') r = this.engine.create(actor, uuid, c!.id, lifecycle);
      else if (kind === 'capture') r = this.engine.capture(actor, uuid, c!.id, c!.version);
      else if (kind === 'submit') r = this.engine.submit(actor, uuid, c!.id, c!.version);
      else if (kind === 'approve' || kind === 'reject')
        r = this.engine.decide(
          actor,
          uuid,
          c!.id,
          c!.version,
          kind === 'approve' ? 'administrative_approved' : 'rejected',
          decision,
        );
      else if (kind === 'revoke') r = this.engine.revoke(actor, uuid, c!.id, c!.version, lifecycle);
      else r = this.engine.saveProvenance(actor, uuid, { source, revision, notes });
      if (this.loseNext) {
        this.loseNext = false;
        this.lost.set(true);
        throw new ExerciseFailure(
          'unknown',
          'Synthetic response delivery lost after the fixture command.',
        );
      }
      this.clearPrivate();
      this.read();
      this.receipt.set(r);
      if (kind !== 'policy_draft') this.selectedCase.set(r.resource_id);
      if (this.resolve())
        this.notice.set(
          'Synthetic fixture result recorded. Original receipt stays separate from current applicability. No operational authority or API change.',
        );
    } catch (e) {
      this.clearPrivate();
      this.notice.set(
        'Outcome unresolved. Same UUID only; no automatic clear/retry/replacement. Conflicts are not absence.',
      );
      this.error.set(e instanceof ExerciseFailure ? e.message : 'Fixture result unavailable.');
    }
  }
  recover() {
    if (!this.enabled || !this.online() || this.corrupt() || !this.pending()) return;
    const p = this.pending()!;
    this.clearPrivate();
    try {
      const r = this.engine.recover(this.actor(), p.uuid);
      if (
        r.uuid !== p.uuid ||
        r.kind !== p.kind ||
        r.actor_user !== this.actor().user ||
        (p.kind === 'policy_draft' && r.resource_id !== EXERCISE_POLICY) ||
        (!['create', 'replacement', 'policy_draft'].includes(p.kind) && r.resource_id !== p.case_id)
      )
        throw Error('Receipt target/kind mismatch');
      this.read();
      if (this.projection()?.private_fields !== 'included') throw Error('Private access changed');
      if (
        p.kind !== 'policy_draft' &&
        !this.projection()?.cases?.some(
          (c) =>
            c.id === r.resource_id && (p.kind !== 'replacement' || c.replaces_id === p.case_id),
        )
      )
        throw Error('Original receipt is not in the current fixture');
      this.receipt.set(r);
      if (p.kind !== 'policy_draft') this.selectedCase.set(r.resource_id);
      if (this.resolve())
        this.notice.set(
          'Same-UUID fixture receipt and current state read separately. No command repeated. Full reload resets the fake backend, so an unknown receipt must remain unresolved.',
        );
    } catch (e) {
      this.clearPrivate();
      this.notice.set(
        'Receipt unknown or denied. This is not absence; replacement remains blocked.',
      );
      this.error.set(e instanceof Error ? e.message : 'Recovery unavailable');
    }
  }
  retryReference() {
    if (!this.corrupt() || !this.pending()) return;
    const p = this.pending()!;
    try {
      const raw = JSON.stringify(p),
        old = sessionStorage.getItem(this.key);
      if (old !== null && old !== raw) throw Error('Different raw');
      sessionStorage.setItem(this.key, raw);
      if (sessionStorage.getItem(this.key) !== raw) throw Error('Readback');
      this.corrupt.set(false);
      this.read();
      this.notice.set(
        'Same minimal reference retained. Read/reconcile only; no command or replacement sent.',
      );
    } catch {
      this.notice.set(
        'Reference still unavailable. Preserve raw and request manual reconciliation; all new intents remain blocked.',
      );
    }
  }
  reconcile() {
    this.notice.set(
      'Synthetic manual reconciliation requested. No proof of absence, raw deletion, new UUID or replacement is authorized.',
    );
  }
  @HostListener('window:offline') offline() {
    this.online.set(false);
    this.clearPrivate();
    this.notice.set(
      'Offline: all private views, comparisons, receipts and forms cleared. Minimal unresolved identifiers retained.',
    );
  }
  @HostListener('window:online') connected() {
    this.online.set(true);
    this.read();
  }
  ngOnDestroy() {
    this.clearPrivate();
  }
}
