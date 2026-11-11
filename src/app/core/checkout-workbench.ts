import { signal } from '@angular/core';
import {
  CheckoutFixture,
  CheckoutKind,
  CheckoutRootKind,
  ExitCommand,
  ExitDelivery,
  ExitDetails,
  ExitMarker,
  ExitReceipt,
  ExitRef,
  ExitScenario,
  ExitSelection,
  ExitView,
  EXIT_ACTOR,
  EXIT_AGGREGATE,
  EXIT_FAMILY,
  checkoutKinds,
  exitCopy,
} from './checkout-fixture';
export interface ExitStorage {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function keys(v: object, expected: string) {
  if (Object.keys(v).sort().join(',') !== expected) throw Error('MALFORMED_RECOVERY_REFERENCE');
}
function refValid(v: ExitRef, fence: boolean) {
  if (!v || !uuid.test(v.uuid) || !checkoutKinds.includes(v.kind))
    throw Error('MALFORMED_RECOVERY_REFERENCE');
  keys(v, fence ? 'kind,target,uuid' : 'kind,uuid');
  if (fence) {
    if (
      v.kind !== 'checkout_fence' ||
      !v.target ||
      !uuid.test(v.target.uuid) ||
      !checkoutKinds.includes(v.target.kind)
    )
      throw Error('MALFORMED_FENCE_REFERENCE');
    keys(v.target, 'kind,uuid');
  } else if (v.kind === 'checkout_fence') throw Error('ROOT_KIND_REQUIRED');
}
export function parseCheckoutMarker(raw: string, actor: string): ExitMarker {
  const p = JSON.parse(raw) as ExitMarker;
  if (!p || typeof p !== 'object') throw Error('MALFORMED_RECOVERY_REFERENCE');
  keys(p, 'actor,aggregate,api,fences,root,version');
  if (
    p.version !== 1 ||
    p.actor !== actor ||
    p.aggregate !== EXIT_AGGREGATE ||
    typeof p.api !== 'string' ||
    !p.api.startsWith('local-volatile-checkout:') ||
    !uuid.test(p.api.slice('local-volatile-checkout:'.length)) ||
    !Array.isArray(p.fences) ||
    p.fences.length > 8
  )
    throw Error('FOREIGN_OR_MALFORMED_RECOVERY_REFERENCE');
  refValid(p.root, false);
  const seen = new Map<string, CheckoutKind>([[p.root.uuid, p.root.kind]]);
  for (const f of p.fences) {
    refValid(f, true);
    if (seen.has(f.uuid) || seen.get(f.target!.uuid) !== f.target!.kind)
      throw Error('INVALID_FENCE_GRAPH');
    seen.set(f.uuid, f.kind);
  }
  return p;
}
const blank = (): ExitDetails => ({
  destinationStatus: 'stated',
  destination: '',
  followUpStatus: 'stated',
  followUp: '',
});
export class CheckoutWorkbench {
  readonly fixture = new CheckoutFixture();
  readonly current = signal<ExitView | null>(null);
  readonly pending = signal<ExitMarker | null>(null);
  readonly original = signal<ExitReceipt | null>(null);
  readonly outcomes = signal<ExitReceipt[]>([]);
  readonly fault = signal(false);
  readonly notice = signal('Load the sample data to begin. Nothing here changes live records.');
  readonly online = signal(true);
  readonly role = signal<'operator' | 'limited'>('operator');
  readonly tick = signal(0);
  readonly knownKinds: CheckoutRootKind[] = [
    'checkout_draft_create',
    'checkout_draft_edit',
    'checkout_observe',
    'checkout',
  ];
  room = '';
  selected: string[] = [];
  details = blank();
  observed = false;
  dirty = false;
  private editRequired = false;
  private observationBlocked = true;
  delivery: ExitDelivery = 'deliver';
  knownUUID = '';
  knownKind: CheckoutRootKind = 'checkout';
  private raw: string | null = null;
  private known = new Map<string, ExitReceipt>();
  private delayed: ExitCommand | null = null;
  private readonly key = 'milagros-s06c.prototype.recovery.v1:' + EXIT_ACTOR;
  constructor(private readonly storage: ExitStorage) {
    this.restore();
  }
  private restore() {
    try {
      this.raw = this.storage.getItem(this.key);
      if (this.raw !== null) this.pending.set(parseCheckoutMarker(this.raw, EXIT_ACTOR));
    } catch {
      this.fault.set(true);
      this.notice.set(
        'Recovery storage is malformed, foreign or unreadable. Original bytes are preserved; new commands are blocked.',
      );
    }
  }
  private message(e: unknown) {
    return e instanceof Error ? e.message : 'LOCAL_FIXTURE_UNAVAILABLE';
  }
  private clearPrivate() {
    this.current.set(null);
    this.original.set(null);
    this.outcomes.set([]);
    this.known.clear();
    this.selected = [];
    this.room = '';
    this.details = blank();
    this.observed = false;
    this.observationBlocked = true;
    this.dirty = false;
    this.knownUUID = '';
  }
  read() {
    if (!this.online()) return;
    try {
      this.current.set(this.fixture.view());
      this.notice.set(
        'Sample data loaded. Counts are sample data, not real occupancy.',
      );
    } catch (e) {
      this.clearPrivate();
      this.notice.set(this.message(e));
    }
  }
  available() {
    return (
      this.online() &&
      this.role() === 'operator' &&
      this.fixture.allowed &&
      !this.fixture.viewAs &&
      !!this.current()
    );
  }
  canAct() {
    return this.available() && !this.pending() && !this.fault() && !this.fixture.block();
  }
  changed() {
    this.dirty = true;
    this.editRequired = true;
    this.observationBlocked = true;
    this.observed = false;
    this.tick.update((n) => n + 1);
  }
  chooseRoom(room: string) {
    this.room = room;
    this.selected = [];
    this.changed();
  }
  select(id: string, checked: boolean) {
    if (!this.canAct()) return;
    if (checked && !this.selected.includes(id)) this.selected = [...this.selected, id];
    else if (!checked) this.selected = this.selected.filter((v) => v !== id);
    this.changed();
  }
  selection(): ExitSelection {
    return { ...this.details, members: [...this.selected], room: this.room };
  }
  validSelection() {
    const v = this.current();
    return (
      !!v &&
      this.selected.length > 0 &&
      this.selected.length <= 31 &&
      new Set(this.selected).size === this.selected.length &&
      this.selected.every((id) =>
        v.members.some(
          (m) =>
            m.id === id &&
            m.family === EXIT_FAMILY &&
            m.state === 'present' &&
            m.room === this.room,
        ),
      ) &&
      this.details.destination.trim().length > 0 &&
      this.details.destination.trim().length <= 2000 &&
      this.details.followUp.trim().length > 0 &&
      this.details.followUp.trim().length <= 2000
    );
  }
  savedMatches() {
    this.tick();
    const d = this.current()?.draft;
    return (
      !!d &&
      !d.consumed &&
      !this.dirty &&
      JSON.stringify(this.selection()) ===
        JSON.stringify({
          destinationStatus: d.destinationStatus,
          destination: d.destination,
          followUpStatus: d.followUpStatus,
          followUp: d.followUp,
          members: d.members,
          room: d.room,
        })
    );
  }
  adopt() {
    const d = this.current()?.draft;
    if (!d || d.consumed || !this.canAct()) return;
    this.room = d.room;
    this.selected = [...d.members];
    this.details = {
      destinationStatus: d.destinationStatus,
      destination: d.destination,
      followUpStatus: d.followUpStatus,
      followUp: d.followUp,
    };
    this.dirty = false;
    this.observed = false;
    this.tick.update((n) => n + 1);
    this.notice.set('Saved draft loaded. Recheck the current people before recording an observation.');
  }
  canObserve() {
    return this.canAct() && this.savedMatches() && !this.editRequired && this.observed;
  }
  canCheckout() {
    return (
      this.canAct() &&
      this.savedMatches() &&
      !this.editRequired &&
      !this.observationBlocked &&
      this.current()?.observationCurrent === true &&
      this.fixture.observationCurrent()
    );
  }
  private command(kind: CheckoutKind): ExitCommand {
    const v = this.current();
    if (!v) throw Error('FRESH_CURRENT_READ_REQUIRED');
    return {
      uuid: crypto.randomUUID(),
      kind,
      actor: this.fixture.actor,
      aggregate: EXIT_AGGREGATE,
      expectedAggregate: v.aggregateVersion,
      expectedCounter: v.counterVersion,
      draftId: v.draft?.id ?? null,
      expectedDraft: v.draft?.version ?? null,
    };
  }
  execute(kind: CheckoutRootKind) {
    if (!this.canAct()) return;
    if (
      (kind === 'checkout_draft_create' || kind === 'checkout_draft_edit') &&
      !this.validSelection()
    )
      return;
    if (kind === 'checkout_observe' && !this.canObserve()) return;
    if (kind === 'checkout' && !this.canCheckout()) return;
    const c = this.command(kind);
    if (kind === 'checkout_draft_create' || kind === 'checkout_draft_edit')
      c.selection = this.selection();
    if (kind === 'checkout_observe') c.observed = true;
    const marker: ExitMarker = {
      version: 1,
      api: this.fixture.api,
      actor: c.actor,
      aggregate: EXIT_AGGREGATE,
      root: { uuid: c.uuid, kind },
      fences: [],
    };
    if (!this.persist(marker, true)) return;
    this.send(c);
  }
  private persist(marker: ExitMarker, fresh: boolean) {
    const next = JSON.stringify(marker);
    try {
      const actual = this.storage.getItem(this.key);
      if (actual !== this.raw || (fresh && actual !== null)) throw Error('RECOVERY_BYTES_CHANGED');
      this.pending.set(exitCopy(marker)); // Keep references even if storage acknowledgement fails.
      this.storage.setItem(this.key, next);
      if (this.storage.getItem(this.key) !== next) throw Error('RECOVERY_WRITE_READBACK_FAILED');
      parseCheckoutMarker(next, EXIT_ACTOR);
      this.raw = next;
      return true;
    } catch (e) {
      this.fault.set(true);
      this.notice.set(this.message(e) + ' · no simulation forwarded; preserve all references.');
      return false;
    }
  }
  private send(c: ExitCommand) {
    this.original.set(null);
    if (this.delivery === 'drop_before_forward' || this.delivery === 'delay') {
      if (this.delivery === 'delay') this.delayed = exitCopy(c);
      this.notice.set(
        'Result unknown. A missing reply does not mean it failed. Check this action; do not replace or resend it.',
      );
      return;
    }
    try {
      const receipt = this.fixture.apply(c);
      if (this.delivery === 'lose_after_commit') {
        this.notice.set('Local result delivery lost. Outcome remains unknown until an own lookup.');
        this.current.set(null);
        return;
      }
      this.accept(receipt, { uuid: c.uuid, kind: c.kind });
      this.current.set(this.fixture.view());
      this.settle();
      if (c.kind === 'checkout_draft_create' || c.kind === 'checkout_draft_edit') {
        this.dirty = false;
        this.editRequired = false;
        this.observationBlocked = true;
      }
      if (c.kind === 'checkout_observe') this.observationBlocked = false;
      if (c.kind === 'checkout') {
        this.selected = [];
        this.observed = false;
        this.dirty = true;
        this.details = blank();
      }
    } catch (e) {
      this.current.set(null);
      this.notice.set(
        this.message(e) + ' · keep the unresolved reference; read or fence explicitly.',
      );
    }
  }
  refs() {
    const m = this.pending();
    return m ? [m.root, ...m.fences] : [];
  }
  isKnown(id: string) {
    this.tick();
    return this.known.has(id);
  }
  recover(ref: ExitRef) {
    const m = this.pending();
    if (!m || this.fault() || !this.online()) return;
    try {
      const r = this.fixture.lookup(ref, m.api, m.actor);
      if (!r) {
        this.original.set(null);
        this.notice.set(
          'Result unknown. This does not prove the action did not run. The earlier references stay. A full page reload starts new sample data and cannot recover this one.',
        );
        return;
      }
      this.accept(r, ref);
      this.current.set(this.fixture.view());
      this.settle();
    } catch (e) {
      this.clearPrivate();
      this.notice.set(this.message(e));
    }
  }
  private accept(r: ExitReceipt, ref: ExitRef) {
    const m = this.pending();
    if (
      !m ||
      r.api !== m.api ||
      r.actor !== m.actor ||
      r.aggregate !== m.aggregate ||
      r.uuid !== ref.uuid ||
      r.kind !== ref.kind ||
      !['recorded', 'terminal'].includes(r.outcome)
    )
      throw Error('OWN_TYPED_OUTCOME_MISMATCH');
    this.known.set(r.uuid, exitCopy(r));
    this.outcomes.set([...this.known.values()].map(exitCopy));
    this.original.set(exitCopy(r));
    this.tick.update((n) => n + 1);
  }
  private settle() {
    const m = this.pending();
    if (!m || !this.refs().every((r) => this.known.has(r.uuid))) {
      this.notice.set(
        'This outcome is known; other root/fence references remain unresolved. New actions stay blocked.',
      );
      return;
    }
    try {
      const raw = this.storage.getItem(this.key);
      if (
        raw !== this.raw ||
        raw === null ||
        JSON.stringify(parseCheckoutMarker(raw, m.actor)) !== JSON.stringify(m)
      )
        throw Error('EXACT_RECOVERY_CLEANUP_REQUIRED');
      this.storage.removeItem(this.key);
      if (this.storage.getItem(this.key) !== null) throw Error('RECOVERY_REMOVAL_READBACK_FAILED');
      this.raw = null;
      this.pending.set(null);
      this.notice.set(
        'Every referenced outcome is independently known. Exact reference cleanup verified. Original receipt and current applicability are separate.',
      );
    } catch (e) {
      this.fault.set(true);
      this.notice.set(this.message(e) + ' · outcome known, cleanup blocked; no new command.');
    }
  }
  canFence(ref: ExitRef) {
    const m = this.pending();
    return (
      !!m &&
      m.api === this.fixture.api &&
      this.online() &&
      !this.fault() &&
      this.role() === 'operator' &&
      this.fixture.allowed &&
      !this.fixture.viewAs &&
      this.fixture.scenario !== 'recover_revoked' &&
      !this.known.has(ref.uuid) &&
      m.fences.length < 8 &&
      !m.fences.some((f) => f.target?.uuid === ref.uuid && !this.known.has(f.uuid))
    );
  }
  fence(ref: ExitRef) {
    if (!this.canFence(ref)) return;
    const m = exitCopy(this.pending()!);
    const c: ExitCommand = {
      uuid: crypto.randomUUID(),
      kind: 'checkout_fence',
      actor: m.actor,
      aggregate: m.aggregate,
      expectedAggregate: 0,
      expectedCounter: 0,
      draftId: null,
      expectedDraft: null,
      target: { uuid: ref.uuid, kind: ref.kind },
    };
    m.fences.push({ uuid: c.uuid, kind: c.kind, target: c.target });
    if (this.persist(m, false)) this.send(c);
  }
  lookupKnown() {
    this.original.set(null);
    if (
      this.pending() ||
      this.fault() ||
      !this.online() ||
      !uuid.test(this.knownUUID) ||
      !this.knownKinds.includes(this.knownKind)
    ) {
      this.notice.set(
        'To look up an action, enter its exact reference and type, and fix any storage problem first.',
      );
      return;
    }
    try {
      const r = this.fixture.lookup(
        { uuid: this.knownUUID, kind: this.knownKind },
        this.fixture.api,
        this.fixture.actor,
      );
      if (!r) {
        this.notice.set('Reference not found, or the wrong type. No earlier private receipt was kept.');
        return;
      }
      this.original.set(r);
      this.current.set(this.fixture.view());
      this.notice.set('Your original record is loaded (it can\'t be changed); the current family is shown separately.');
    } catch (e) {
      this.clearPrivate();
      this.notice.set(this.message(e));
    }
  }
  hasDelayed() {
    this.tick();
    return this.delayed !== null;
  }
  releaseDelayed() {
    if (!this.delayed || !this.online() || this.role() !== 'operator' || !this.fixture.allowed)
      return;
    const c = this.delayed;
    this.delayed = null;
    try {
      this.fixture.apply(c);
      this.notice.set(
        'The delayed test request was delivered. Check that action for its result; nothing is applied automatically.',
      );
    } catch (e) {
      this.notice.set(this.message(e) + ' · explicit delayed request had no inferred replacement.');
    }
    this.tick.update((n) => n + 1);
  }
  configure(s: ExitScenario) {
    this.fixture.configure(s);
    this.changed();
    this.clearPrivate();
    this.read();
  }
  advance() {
    this.fixture.clock += 120000;
    this.observed = false;
    this.read();
  }
  bumpNeeds() {
    this.fixture.bumpNeeds();
    this.changed();
    this.read();
  }
  context(role: 'operator' | 'limited', viewAs = false, revoked = false) {
    this.clearPrivate();
    this.role.set(role);
    this.fixture.allowed = role === 'operator' && !revoked;
    this.fixture.viewAs = viewAs;
    this.notice.set(
      'Context changed. Private inputs and outcomes cleared. Read current scope again.',
    );
  }
  offline() {
    this.online.set(false);
    this.fixture.online = false;
    this.clearPrivate();
    this.notice.set('Offline: private inputs and outcomes cleared. Recovery references retained.');
  }
  reconnect() {
    this.online.set(true);
    this.fixture.online = true;
    this.notice.set('Online. Explicitly read current scope; no automatic command or recovery.');
  }
  blur() {
    this.clearPrivate();
    this.notice.set(
      'Window inactive: private inputs and outcomes cleared. Explicitly read current scope.',
    );
  }
}
