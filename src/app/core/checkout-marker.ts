import { CheckoutCommandKind, CheckoutRootKind } from './synthetic-checkout-api';
import { ReferenceStorage } from './arrival-workbench';
export interface CheckoutRef {
  kind: CheckoutRootKind;
  uuid: string;
  aggregate_id: string;
}
export interface CheckoutFenceRef {
  kind: 'checkout_fence';
  uuid: string;
  aggregate_id: string;
  target_uuid: string;
  target_kind: CheckoutCommandKind;
}
export interface CheckoutMarker {
  version: 1;
  api: string;
  cohort_id: string;
  actor_user_id: string;
  acting_person_id: string;
  root: CheckoutRef;
  fences: CheckoutFenceRef[];
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const roots: CheckoutCommandKind[] = [
  'checkout_draft_create',
  'checkout_draft_edit',
  'checkout_observe',
  'checkout',
];
function keys(o: unknown, wanted: string[]) {
  return (
    !!o &&
    typeof o === 'object' &&
    !Array.isArray(o) &&
    Object.keys(o).sort().join(',') === [...wanted].sort().join(',')
  );
}
export function parseRemoteCheckoutMarker(raw: string): CheckoutMarker {
  const p = JSON.parse(raw) as CheckoutMarker;
  if (
    !keys(p, [
      'version',
      'api',
      'cohort_id',
      'actor_user_id',
      'acting_person_id',
      'root',
      'fences',
    ]) ||
    p.version !== 1 ||
    typeof p.api !== 'string' ||
    !/^https?:\/\/[^\s]+\/api\/v1$/.test(p.api) ||
    !uuid.test(p.cohort_id) ||
    !uuid.test(p.actor_user_id) ||
    typeof p.acting_person_id !== 'string' ||
    !p.acting_person_id ||
    p.acting_person_id.length > 128 ||
    !keys(p.root, ['kind', 'uuid', 'aggregate_id']) ||
    !roots.includes(p.root.kind) ||
    !uuid.test(p.root.uuid) ||
    !uuid.test(p.root.aggregate_id) ||
    !Array.isArray(p.fences) ||
    p.fences.length > 8
  )
    throw Error('MALFORMED_RECOVERY_MARKER');
  const seen = new Map<string, CheckoutCommandKind>([[p.root.uuid, p.root.kind]]);
  for (const f of p.fences) {
    if (
      !keys(f, ['kind', 'uuid', 'aggregate_id', 'target_uuid', 'target_kind']) ||
      f.kind !== 'checkout_fence' ||
      !uuid.test(f.uuid) ||
      seen.has(f.uuid) ||
      f.aggregate_id !== p.root.aggregate_id ||
      seen.get(f.target_uuid) !== f.target_kind
    )
      throw Error('MALFORMED_FENCE_REFERENCE');
    seen.set(f.uuid, 'checkout_fence');
  }
  return p;
}
export function sameMarker(a: CheckoutMarker, b: CheckoutMarker) {
  return (
    JSON.stringify([
      a.version,
      a.api,
      a.cohort_id,
      a.actor_user_id,
      a.acting_person_id,
      a.root.kind,
      a.root.uuid,
      a.root.aggregate_id,
      a.fences.map((f) => [f.kind, f.uuid, f.aggregate_id, f.target_uuid, f.target_kind]),
    ]) ===
    JSON.stringify([
      b.version,
      b.api,
      b.cohort_id,
      b.actor_user_id,
      b.acting_person_id,
      b.root.kind,
      b.root.uuid,
      b.root.aggregate_id,
      b.fences.map((f) => [f.kind, f.uuid, f.aggregate_id, f.target_uuid, f.target_kind]),
    ])
  );
}
/** Sequential browser checks only; not a cross-process CAS or durable server guarantee. */
export class CheckoutMarkerStore {
  private raw: string | null = null;
  locked: CheckoutMarker | null = null;
  fault = false;
  constructor(
    private readonly storage: ReferenceStorage,
    readonly key: string,
  ) {}
  read() {
    try {
      const raw = this.storage.getItem(this.key);
      if (raw === null) return this.locked;
      const p = parseRemoteCheckoutMarker(raw);
      if (this.locked && this.raw !== null && raw !== this.raw)
        throw Error('RECOVERY_RAW_BYTES_CHANGED');
      if (this.locked && !sameMarker(this.locked, p)) throw Error('RECOVERY_MARKER_CHANGED');
      this.raw = raw;
      this.locked = structuredClone(p);
      return structuredClone(p);
    } catch (e) {
      this.fault = true;
      throw e;
    }
  }
  write(next: CheckoutMarker, previous: CheckoutMarker | null) {
    if (this.fault) throw Error('RECOVERY_STORAGE_FAULT_LOCKED');
    parseRemoteCheckoutMarker(JSON.stringify(next));
    try {
      const raw = this.storage.getItem(this.key);
      if (previous) {
        if (
          raw === null ||
          raw !== this.raw ||
          !sameMarker(parseRemoteCheckoutMarker(raw), previous)
        )
          throw Error('RECOVERY_MARKER_CHANGED');
      } else if (raw !== null) {
        parseRemoteCheckoutMarker(raw);
        throw Error('EXISTING_MARKER_MUST_NOT_BE_REPLACED');
      }
      this.locked = structuredClone(next);
      this.storage.setItem(this.key, JSON.stringify(next));
      const saved = this.storage.getItem(this.key);
      if (saved !== JSON.stringify(next) || !sameMarker(parseRemoteCheckoutMarker(saved), next))
        throw Error('MARKER_WRITE_READBACK_FAILED');
      this.raw = saved;
      return structuredClone(next);
    } catch (e) {
      this.fault = true;
      if (!this.locked) this.locked = structuredClone(previous ?? next);
      throw e;
    }
  }
  clear(expected: CheckoutMarker) {
    try {
      const raw = this.storage.getItem(this.key);
      if (raw === null || raw !== this.raw || !sameMarker(parseRemoteCheckoutMarker(raw), expected))
        throw Error('RECOVERY_MARKER_CHANGED_BEFORE_ERASE');
      this.storage.removeItem(this.key);
      if (this.storage.getItem(this.key) !== null) throw Error('RECOVERY_MARKER_REMOVAL_FAILED');
      this.locked = null;
      this.raw = null;
      return true;
    } catch (e) {
      this.fault = true;
      this.locked = structuredClone(expected);
      throw e;
    }
  }
}
