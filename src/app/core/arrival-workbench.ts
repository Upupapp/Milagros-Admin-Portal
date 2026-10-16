import { signal } from '@angular/core';
import {
  ArrivalFixture,
  ArrivalKind,
  ArrivalReceipt,
  ArrivalScenario,
  FixtureActor,
  FixtureCommand,
  FixtureProblem,
  FixtureView,
  RecoveryRef,
  Transport,
  immutable,
} from './arrival-fixture';
export interface ReferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
const kinds: ArrivalKind[] = ['draft_create', 'draft_edit', 'confirmation', 'arrival'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function parseArrivalRef(raw: string, actor: string): RecoveryRef {
  const p = JSON.parse(raw);
  if (
    !p ||
    Object.keys(p).sort().join(',') !== 'actor,api,kind,uuid' ||
    p.actor !== actor ||
    !uuid.test(p.uuid) ||
    !kinds.includes(p.kind) ||
    typeof p.api !== 'string' ||
    !p.api.startsWith('local-volatile-arrival:') ||
    !uuid.test(p.api.slice('local-volatile-arrival:'.length))
  )
    throw Error('INVALID_MINIMAL_RECOVERY_REFERENCE');
  return p;
}
export class ArrivalWorkbench {
  readonly server = new ArrivalFixture();
  readonly current = signal<FixtureView | null>(null);
  readonly original = signal<ArrivalReceipt | null>(null);
  readonly pending = signal<RecoveryRef | null>(null);
  readonly notice = signal('Read NEW local fixture explicitly. No backend is connected.');
  readonly busy = signal(false);
  readonly online = signal(true);
  readonly storageFault = signal(false);
  readonly role = signal<FixtureActor>('operator');
  selected: string[] = [];
  room = '';
  manualSource = '';
  observed = false;
  activeDraft: string | null = null;
  transport: Transport = 'deliver';
  showAll = false;
  readonly confirmationReviewBlocked = signal(false);
  private lockedRefs = new Map<string, RecoveryRef>();
  private faultActors = new Set<string>();
  private epoch = 0;
  private originalCommand: FixtureCommand | null = null;
  private delayed: FixtureCommand | null = null;
  constructor(private readonly storage: ReferenceStorage) {
    this.restore();
  }
  actor() {
    return this.server.actor(this.role());
  }
  private key() {
    return 'milagros-s06a.recovery.v1:' + this.actor();
  }
  private restore() {
    this.pending.set(null);
    try {
      const raw = this.storage.getItem(this.key());
      if (raw !== null) {
        const ref = parseArrivalRef(raw, this.actor());
        const locked = this.lockedRefs.get(this.actor());
        if (locked && JSON.stringify(locked) !== JSON.stringify(ref))
          throw Error('REFERENCE_CHANGED');
        this.pending.set(ref);
        this.lockedRefs.set(this.actor(), ref);
      } else if (this.lockedRefs.has(this.actor()))
        this.pending.set(this.lockedRefs.get(this.actor())!);
      if (this.faultActors.has(this.actor())) this.storageFault.set(true);
    } catch {
      this.storageFault.set(true);
      this.faultActors.add(this.actor());
      const locked = this.lockedRefs.get(this.actor());
      if (locked) this.pending.set(locked);
      this.notice.set(
        'Recovery storage unavailable, corrupt or foreign. No new simulation command is allowed.',
      );
    }
  }
  private clearPrivate() {
    this.epoch++;
    this.current.set(null);
    this.original.set(null);
    this.selected = [];
    this.room = '';
    this.manualSource = '';
    this.observed = false;
    this.activeDraft = null;
    this.originalCommand = null;
    this.busy.set(false);
  }
  read() {
    if (!this.online() || this.busy()) return;
    try {
      const v = this.server.view(this.actor());
      this.current.set(v);
      this.notice.set(
        'Fresh NEW local fixture only; known baseline0 comes from this isolated fixture ledger, not a real empty centre.',
      );
    } catch (e) {
      this.clearPrivate();
      this.notice.set(this.message(e));
    }
  }
  canAct() {
    return (
      this.online() &&
      !this.busy() &&
      !this.storageFault() &&
      !this.pending() &&
      !!this.current() &&
      this.role() === 'operator' &&
      !this.server.revoked &&
      !this.server.viewAs
    );
  }
  private message(e: unknown) {
    return e instanceof FixtureProblem
      ? e.code
      : e instanceof Error
        ? e.message
        : 'LOCAL_FIXTURE_UNAVAILABLE';
  }
  private remember(ref: RecoveryRef) {
    this.pending.set(immutable(ref));
    this.lockedRefs.set(this.actor(), immutable(ref));
    try {
      const prior = this.storage.getItem(this.key());
      if (prior !== null) {
        parseArrivalRef(prior, this.actor());
        throw Error('EXISTING_REFERENCE_MUST_NOT_BE_REPLACED');
      }
      const raw = JSON.stringify(ref);
      this.storage.setItem(this.key(), raw);
      const read = this.storage.getItem(this.key());
      if (read !== raw) throw Error('REFERENCE_WRITE_READBACK_MISMATCH');
      parseArrivalRef(read, ref.actor);
    } catch (e) {
      this.storageFault.set(true);
      this.faultActors.add(this.actor());
      throw e;
    }
  }
  private closeReference() {
    try {
      const expected = this.pending();
      const raw = this.storage.getItem(this.key());
      if (!expected || raw === null) throw Error('EXACT_PENDING_REFERENCE_REQUIRED');
      const stored = parseArrivalRef(raw, this.actor());
      if (
        stored.actor !== expected.actor ||
        stored.api !== expected.api ||
        stored.kind !== expected.kind ||
        stored.uuid !== expected.uuid
      )
        throw Error('PENDING_REFERENCE_CHANGED_BEFORE_CLEANUP');
      this.storage.removeItem(this.key());
      if (this.storage.getItem(this.key()) !== null) throw Error('REFERENCE_REMOVAL_NOT_VERIFIED');
      this.pending.set(null);
      this.lockedRefs.delete(this.actor());
      this.faultActors.delete(this.actor());
      this.originalCommand = null;
      return true;
    } catch {
      this.storageFault.set(true);
      this.faultActors.add(this.actor());
      this.notice.set(
        'Original outcome known, but reference cleanup failed. It remains pending; no replacement operation or replay.',
      );
      return false;
    }
  }
  select(id: string, value: boolean) {
    if (!this.canAct()) return;
    this.confirmationReviewBlocked.set(true);
    if (value) {
      if (this.selected.length >= 31) {
        this.notice.set('Select at most31 unique canonical fixture members.');
        return;
      }
      if (!this.selected.includes(id)) this.selected.push(id);
    } else this.selected = this.selected.filter((v) => v !== id);
    this.observed = false;
    this.notice.set(
      'Unsaved selection changed; saved draft/confirmation is not silently changed. Save an explicit edit before attesting.',
    );
  }
  setRoom(id: string) {
    if (!this.canAct()) return;
    this.confirmationReviewBlocked.set(true);
    this.room = id;
    this.observed = false;
    this.notice.set('Room input changed. Save an explicit edit; original receipt stays immutable.');
  }
  configure(s: ArrivalScenario) {
    if (this.busy()) return;
    this.confirmationReviewBlocked.set(true);
    this.server.configure(s);
    this.current.set(null);
    this.observed = false;
    this.notice.set(
      'NEW fixture dependency revision changed; explicit fresh read and reprepare required. Reverting values never revives a confirmation.',
    );
  }
  advance(ms: number) {
    this.server.advance(ms);
    this.current.set(null);
    this.notice.set(
      'Synthetic clock advanced, never rewound. Read current confirmation/qualification; original receipt cannot renew it.',
    );
  }
  context(role: FixtureActor, revoked = false, viewAs = false) {
    this.clearPrivate();
    this.role.set(role);
    this.server.revoked = revoked;
    this.server.viewAs = viewAs;
    this.storageFault.set(false);
    this.restore();
    this.notice.set(
      'Fixture actor/access context changed. Private input/results cleared; original operation reference remains actor-scoped. Read explicitly.',
    );
  }
  freshDraft() {
    if (!this.canAct()) return;
    this.activeDraft = null;
    this.selected = [];
    this.room = '';
    this.manualSource = '';
    this.observed = false;
    this.notice.set('Fresh local form only; no saved draft or movement created.');
  }
  adoptDraft() {
    if (!this.canAct()) return;
    const d = this.current()?.draft;
    if (!d) return;
    this.activeDraft = d.id;
    this.selected = [...d.member_ids];
    this.room = d.room_id;
    this.manualSource = '';
    this.observed = false;
    this.notice.set(
      'Current saved fixture draft explicitly adopted for review; no new attestation.',
    );
  }
  private command(kind: ArrivalKind): FixtureCommand {
    const v = this.current();
    if (!v) throw Error('FRESH_PRIVATE_READ_REQUIRED');
    const d = v.draft;
    return {
      kind,
      uuid: crypto.randomUUID(),
      actor: this.actor(),
      draft_id: this.activeDraft,
      expected_aggregate: v.aggregate_version,
      expected_draft: this.activeDraft && d?.id === this.activeDraft ? d.version : null,
      ...(kind === 'draft_create' || kind === 'draft_edit'
        ? { member_ids: [...this.selected], room_id: this.room }
        : {}),
      ...(kind === 'confirmation'
        ? { observed: this.observed, manual_source: this.manualSource }
        : {}),
    };
  }
  async saveDraft() {
    if (!this.selected.length || !this.room) return;
    await this.send(this.activeDraft ? 'draft_edit' : 'draft_create');
  }
  formMatches() {
    const d = this.current()?.draft;
    return (
      !!d &&
      this.activeDraft === d.id &&
      this.room === d.room_id &&
      JSON.stringify([...this.selected].sort()) === JSON.stringify([...d.member_ids].sort())
    );
  }
  async confirm() {
    if (!this.formMatches() || !this.observed || !this.manualSource.trim()) return;
    await this.send('confirmation');
  }
  async arrive() {
    if (
      !this.formMatches() ||
      this.confirmationReviewBlocked() ||
      !this.current()?.confirmation_current
    )
      return;
    await this.send('arrival');
  }
  private async send(kind: ArrivalKind) {
    if (!this.canAct()) return;
    const n = ++this.epoch,
      c = this.command(kind),
      ref = { actor: c.actor, api: this.server.api, kind, uuid: c.uuid };
    this.busy.set(true);
    try {
      this.remember(ref);
      this.originalCommand = immutable(c);
      if (this.transport === 'drop_before_forward') {
        this.notice.set(
          'Dropped locally before forwarding. Outcome remains unresolved; GET404 is not nonexecution.',
        );
        return;
      }
      if (this.transport === 'delay') {
        this.delayed = immutable(c);
        this.notice.set(
          'Request delayed in this fixture; no execution yet. Resolve or explicitly release the delayed test request; never create a replacement UUID.',
        );
        return;
      }
      const r = await this.server.execute(c);
      if (n !== this.epoch) return;
      if (this.transport === 'lose_after_commit') {
        this.notice.set(
          'Fixture committed but response delivery was lost. Unresolved; recover the same UUID, do not resend.',
        );
        return;
      }
      this.accept(r);
    } catch (e) {
      if (n === this.epoch) {
        this.notice.set(
          this.message(e) +
            '. Pending reference is not replaced. Resolve the original outcome before another command.',
        );
        if (this.storageFault()) {
          this.current.set(null);
          this.selected = [];
          this.room = '';
          this.manualSource = '';
          this.observed = false;
        }
      }
    } finally {
      if (n === this.epoch) this.busy.set(false);
    }
  }
  private accept(r: ArrivalReceipt) {
    this.original.set(immutable(r));
    this.current.set(this.server.view(this.actor()));
    if (r.kind === 'confirmation' && r.outcome === 'committed')
      this.confirmationReviewBlocked.set(false);
    if (r.outcome === 'committed' && r.original.draft) this.activeDraft = r.original.draft.id;
    this.manualSource = '';
    this.observed = false;
    if (this.closeReference())
      this.notice.set(
        r.outcome === 'committed'
          ? 'Original local fixture outcome committed. Fresh current state is separate; no real evacuation movement.'
          : 'Definitive LOCAL nonexecution tombstone. No arrival/confirmation consumption; late same-UUID execution cannot apply.',
      );
  }
  recover() {
    const ref = this.pending();
    if (!ref || !this.online() || this.busy()) return;
    try {
      const r = this.server.recover(ref);
      this.accept(r);
    } catch (e) {
      this.notice.set(
        this.message(e) +
          '. Still unresolved; no replacement UUID, guessed receipt or automatic retry.',
      );
    }
  }
  async fence() {
    const ref = this.pending();
    if (!ref || !this.online() || this.busy() || this.storageFault()) return;
    try {
      const raw = this.storage.getItem(this.key());
      if (!raw || JSON.stringify(parseArrivalRef(raw, this.actor())) !== JSON.stringify(ref))
        throw Error('PENDING_REFERENCE_READBACK_CHANGED');
    } catch {
      this.storageFault.set(true);
      this.faultActors.add(this.actor());
      this.clearPrivate();
      this.notice.set(
        'Recovery reference did not verify before the local fence. Nothing forwarded; original operation remains unresolved.',
      );
      return;
    }
    const n = ++this.epoch;
    this.busy.set(true);
    try {
      const r = await this.server.fence(ref, this.originalCommand);
      if (n !== this.epoch) return;
      if (this.transport === 'lose_after_commit') {
        this.notice.set(
          'Local fence response delivery lost. Same original reference remains unresolved; recover it explicitly.',
        );
        return;
      }
      this.accept(r);
    } catch (e) {
      if (n === this.epoch)
        this.notice.set(
          this.message(e) + '. Nonexecution is not established; pending reference retained.',
        );
    } finally {
      if (n === this.epoch) this.busy.set(false);
    }
  }
  async releaseDelayed() {
    const c = this.delayed;
    if (!c || this.busy() || !this.online()) return;
    if (c.actor !== this.actor() || this.server.revoked || this.server.viewAs) return;
    this.delayed = null;
    const n = this.epoch;
    this.busy.set(true);
    try {
      const r = await this.server.execute(c);
      if (n !== this.epoch) return;
      this.notice.set(
        'Delayed fixture response observed: ' +
          r.outcome +
          '. No automatic adoption; explicitly recover original UUID if pending.',
      );
    } catch (e) {
      if (n === this.epoch) this.notice.set('Delayed fixture request: ' + this.message(e));
    } finally {
      if (n === this.epoch) this.busy.set(false);
    }
  }
  hasDelayed() {
    return !!this.delayed;
  }
  offline() {
    this.online.set(false);
    this.clearPrivate();
    this.notice.set(
      'Offline: protected inputs/needs/manual evidence/receipts cleared. Only the minimal actor-scoped pending reference remains; no replay.',
    );
  }
  reconnect() {
    this.online.set(true);
    this.notice.set('Connection flag restored. Read/recover explicitly; no automatic request.');
  }
  destroy() {
    this.clearPrivate();
    this.delayed = null;
  }
}
