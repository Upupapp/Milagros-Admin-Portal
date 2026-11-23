import { Injectable, signal } from '@angular/core';
import { Person, can, canOpenSub } from './access';
import { BARANGAYS } from './barangays';
export const reliefPermission = (p: Person, action = 'View') =>
  canOpenSub(p, 'sakuna', 'relief-and-logistics') && can(p, 'sakuna', 'Relief & logistics', action);
export const RELIEF_RECIPIENTS = [
  {
    id: 'FAMILY-EX-A',
    name: 'Exercise Family A',
    barangay: 'Matanglad',
    type: 'Family',
    centre: 'CENTRE-EX-A',
    qr: 'EXERCISE-RELIEF-NOT-VALID-A',
  },
  { id: 'FAMILY-EX-B', name: 'Exercise Family B', barangay: 'Matanglad', type: 'Family', centre: 'CENTRE-EX-A', qr: '' },
  { id: 'CENTRE-EX-A', name: 'Exercise Centre A', barangay: 'Matanglad', type: 'Centre', centre: 'CENTRE-EX-A', qr: '' },
  {
    id: 'FAMILY-EX-C',
    name: 'Exercise Family C',
    barangay: 'Tawad',
    type: 'Family',
    centre: 'CENTRE-EX-C',
    qr: 'EXERCISE-RELIEF-NOT-VALID-C',
  },
] as const;
export const RELIEF_ITEMS = [
  { id: 'WATER-EX', name: 'Exercise bottled water', unit: 'bottle', buffer: 10 },
  { id: 'RICE-EX', name: 'Exercise rice', unit: 'kg', buffer: 5 },
  { id: 'PACK-EX', name: 'Exercise family pack', unit: 'pack', buffer: 5 },
] as const;
export const inReliefScope = (p: Person, barangay: string) => p.superAdmin || p.scope === 'lgu' || p.scope.includes(barangay);
export interface ReliefBatch {
  id: string;
  item: string;
  barangay: string;
  reference: string;
  expires: string;
  onHand: number;
}
export interface ReliefRequest {
  id: string;
  version: number;
  recipient: string;
  cycle: string;
  item: string;
  quantity: number;
  source: string;
  status: 'Requested' | 'Reserved' | 'In transit' | 'Received' | 'Distributed';
  batch: string;
  approval: string;
  transport: string;
  releasedAt: string | null;
  received: number | null;
  damaged: number | null;
  variance: string;
}
export interface ReliefEvent {
  id: string;
  at: string;
  recordedAt: string;
  actor: string;
  kind: string;
  batch: string;
  request: string;
  quantity: number;
  unit: string;
  source: string;
}
export interface ReliefState {
  version: number;
  batches: ReliefBatch[];
  requests: ReliefRequest[];
  events: ReliefEvent[];
}
export type ReliefResult = { ok: true; replayed: boolean } | { ok: false; code: 'denied' | 'conflict' | 'invalid'; errors: string[] };
export interface ReliefCommand {
  key: string;
  expected: number;
  at: string;
  source: string;
}
const fail = (code: 'denied' | 'conflict' | 'invalid', message: string): ReliefResult => ({ ok: false, code, errors: [message] });
const quantity = (n: number) => Number.isSafeInteger(n) && n > 0;
const validTime = (at: string, after?: string) =>
  Number.isFinite(Date.parse(at)) && Date.parse(at) <= Date.now() && (!after || Date.parse(at) >= Date.parse(after));
const currentBatch = (b: ReliefBatch) => !!b.expires && b.expires >= new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
@Injectable({ providedIn: 'root' })
export class ReliefReviewStore {
  readonly state = signal<ReliefState>({ version: 1, batches: [], requests: [], events: [] });
  private receipts = new Map<string, { actor: string; kind: string; payload: string; barangay: string }>();
  recipient(id: string) {
    return RELIEF_RECIPIENTS.find((r) => r.id === id);
  }
  scoped(p: Person) {
    const s = this.state(),
      requests = s.requests.filter((r) => inReliefScope(p, this.recipient(r.recipient)!.barangay)),
      batches = s.batches.filter((b) => inReliefScope(p, b.barangay));
    return {
      ...s,
      requests,
      batches,
      events: s.events.filter((e) => (e.request ? requests.some((r) => r.id === e.request) : batches.some((b) => b.id === e.batch))),
    };
  }
  reserved(batch: string) {
    return this.state()
      .requests.filter((r) => r.batch === batch && r.status === 'Reserved')
      .reduce((n, r) => n + r.quantity, 0);
  }
  available(b: ReliefBatch) {
    return currentBatch(b) ? Math.max(0, b.onHand - this.reserved(b.id)) : 0;
  }
  expired(b: ReliefBatch) {
    return !currentBatch(b);
  }
  private execute(
    p: Person,
    action: string,
    c: ReliefCommand,
    barangay: string,
    payload: unknown,
    run: (s: ReliefState) => ReliefResult,
  ): ReliefResult {
    if (!reliefPermission(p, action) || !inReliefScope(p, barangay))
      return fail('denied', 'Dedicated ' + action + ' permission and recipient/warehouse barangay scope are required.');
    const fingerprint = JSON.stringify(payload),
      receipt = this.receipts.get(c.key);
    if (receipt)
      return receipt.actor === p.id && receipt.kind === action && receipt.payload === fingerprint && receipt.barangay === barangay
        ? { ok: true, replayed: true }
        : fail('invalid', 'This action reference was already used for a different action.');
    if (c.expected !== this.state().version)
      return fail('conflict', 'Relief ledger changed. Draft retained; compare and deliberately reload before retrying.');
    if (!c.key || !c.source.trim() || !validTime(c.at))
      return fail('invalid', 'Record a stable action reference, nonfuture occurred time and accountable evidence.');
    const s = structuredClone(this.state()),
      result = run(s);
    if (!result.ok) return result;
    s.version++;
    this.state.set(s);
    this.receipts.set(c.key, { actor: p.id, kind: action, payload: fingerprint, barangay });
    return { ok: true, replayed: false };
  }
  private event(s: ReliefState, p: Person, c: ReliefCommand, kind: string, batch: string, request: string, n: number, item: string) {
    s.events.push({
      id: crypto.randomUUID(),
      at: c.at,
      recordedAt: new Date().toISOString(),
      actor: p.id,
      kind,
      batch,
      request,
      quantity: n,
      unit: RELIEF_ITEMS.find((i) => i.id === item)!.unit,
      source: c.source,
    });
  }
  stock(
    p: Person,
    c: ReliefCommand,
    b: {
      item: string;
      barangay: string;
      reference: string;
      expires: string;
      quantity: number;
      mode: 'Receive' | 'Adjust';
      batch: string;
      physical: boolean;
    },
  ): ReliefResult {
    return this.execute(
      p,
      b.mode === 'Receive' ? 'Receive stock' : 'Adjust stock',
      c,
      b.barangay,
      { ...b, at: c.at, source: c.source },
      (s) => {
        if (
          !BARANGAYS.some((x) => x.name === b.barangay) ||
          !RELIEF_ITEMS.some((i) => i.id === b.item) ||
          !b.physical ||
          !Number.isSafeInteger(b.quantity) ||
          b.quantity === 0 ||
          (b.mode === 'Receive' && b.quantity < 0) ||
          !b.reference.trim()
        )
          return fail(
            'invalid',
            'Choose a known unit/item, nonzero whole quantity, batch reference and physical stock confirmation. Receipts must be positive.',
          );
        if (
          b.expires &&
          (!/^\d{4}-\d{2}-\d{2}$/.test(b.expires) ||
            !Number.isFinite(Date.parse(b.expires)) ||
            new Date(b.expires).toISOString().slice(0, 10) !== b.expires)
        )
          return fail('invalid', 'Use a valid expiry date or leave unknown.');
        let batch = s.batches.find((x) => x.id === b.batch);
        if (b.mode === 'Adjust') {
          if (!batch || batch.barangay !== b.barangay || batch.item !== b.item || !inReliefScope(p, batch.barangay))
            return fail('invalid', 'Select the current scoped batch for adjustment.');
          if (batch.onHand + b.quantity < this.reserved(batch.id))
            return fail(
              'invalid',
              'Adjustment cannot consume reserved stock or make on-hand negative; reconcile/cancel reservations first.',
            );
        } else {
          if (
            s.batches.some(
              (x) => x.reference.toLowerCase() === b.reference.trim().toLowerCase() && x.barangay === b.barangay && x.item === b.item,
            )
          )
            return fail('invalid', 'Batch reference already exists; use a separate accountable adjustment.');
          batch = {
            id: crypto.randomUUID(),
            item: b.item,
            barangay: b.barangay,
            reference: b.reference.trim(),
            expires: b.expires,
            onHand: 0,
          };
          s.batches.push(batch);
        }
        batch!.onHand += b.quantity;
        this.event(s, p, c, b.mode === 'Receive' ? 'Stock received' : 'Stock adjusted', batch!.id, '', b.quantity, b.item);
        return { ok: true, replayed: false };
      },
    );
  }
  request(
    p: Person,
    c: ReliefCommand,
    b: { recipient: string; cycle: string; item: string; quantity: number; overlapReviewed: boolean },
  ): ReliefResult {
    const recipient = this.recipient(b.recipient);
    if (!recipient) return fail('invalid', 'Choose an exercise recipient.');
    return this.execute(p, 'Request relief', c, recipient.barangay, { ...b, at: c.at, source: c.source }, (s) => {
      if (!b.cycle.trim() || !quantity(b.quantity) || !RELIEF_ITEMS.some((i) => i.id === b.item) || !b.overlapReviewed)
        return fail(
          'invalid',
          'Record cycle, known item/unit and positive whole quantity; review family/centre overlap before submission.',
        );
      if (s.requests.some((r) => r.recipient === b.recipient && r.cycle === b.cycle.trim() && r.item === b.item))
        return fail(
          'invalid',
          'This recipient/item/cycle already has a request or assistance record. Open it; no duplicate assistance was created.',
        );
      const overlapping = s.requests.some((r) => {
        const old = this.recipient(r.recipient)!;
        return old.centre === recipient.centre && old.type !== recipient.type && r.cycle === b.cycle.trim() && r.item === b.item;
      });
      if (overlapping)
        return fail(
          'invalid',
          'Family/centre cycle overlap is unresolved. No allocation was made; obtain reconciled eligibility/recipient coverage before another request.',
        );
      const r: ReliefRequest = {
        id: crypto.randomUUID(),
        version: 1,
        ...b,
        cycle: b.cycle.trim(),
        source: c.source,
        status: 'Requested',
        batch: '',
        approval: '',
        transport: '',
        releasedAt: null,
        received: null,
        damaged: null,
        variance: '',
      };
      s.requests.push(r);
      this.event(s, p, c, 'Relief requested', '', r.id, b.quantity, b.item);
      return { ok: true, replayed: false };
    });
  }
  approve(p: Person, c: ReliefCommand, b: { request: string; batch: string; reviewed: boolean }): ReliefResult {
    const request = this.state().requests.find((r) => r.id === b.request),
      recipient = request && this.recipient(request.recipient);
    if (!request || !recipient) return fail('denied', 'Scoped request is unavailable.');
    return this.execute(p, 'Approve relief', c, recipient.barangay, { ...b, at: c.at, source: c.source }, (s) => {
      const r = s.requests.find((r) => r.id === b.request)!,
        batch = s.batches.find((x) => x.id === b.batch);
      if (
        !validTime(c.at, s.events.filter((e) => e.request === r.id).at(-1)?.at) ||
        r.status !== 'Requested' ||
        !b.reviewed ||
        !batch ||
        !inReliefScope(p, batch.barangay) ||
        batch.item !== r.item ||
        this.available(batch) < r.quantity
      )
        return fail('invalid', 'Review request, recipient/cycle and an in-scope nonexpired batch with sufficient available units.');
      r.status = 'Reserved';
      r.batch = batch.id;
      r.approval = c.source;
      r.version++;
      this.event(s, p, c, 'Approval reserved stock', batch.id, r.id, r.quantity, r.item);
      return { ok: true, replayed: false };
    });
  }
  issue(
    p: Person,
    c: ReliefCommand,
    b: { request: string; physical: boolean; transport: string; direct: boolean; qr: string },
  ): ReliefResult {
    const request = this.state().requests.find((r) => r.id === b.request),
      recipient = request && this.recipient(request.recipient);
    if (!request || !recipient) return fail('denied', 'Scoped request is unavailable.');
    return this.execute(
      p,
      b.direct ? 'Distribute relief' : 'Release relief',
      c,
      recipient.barangay,
      { ...b, at: c.at, source: c.source },
      (s) => {
        const r = s.requests.find((r) => r.id === b.request)!,
          batch = s.batches.find((x) => x.id === r.batch);
        if (
          !validTime(c.at, s.events.filter((e) => e.request === r.id).at(-1)?.at) ||
          r.status !== 'Reserved' ||
          !batch ||
          !inReliefScope(p, batch.barangay) ||
          !currentBatch(batch) ||
          batch.onHand < r.quantity ||
          !b.physical ||
          !b.transport.trim()
        )
          return fail(
            'invalid',
            'A current reservation, nonexpired physical stock, transport/handoff evidence and fresh physical confirmation are required.',
          );
        if (b.direct && (recipient.type !== 'Family' || !recipient.qr || b.qr !== recipient.qr))
          return fail('invalid', 'Match the exact verified exercise QR recipient; this cannot validate a real QR or centre distribution.');
        batch.onHand -= r.quantity;
        r.status = b.direct ? 'Distributed' : 'In transit';
        r.transport = b.transport;
        r.releasedAt = c.at;
        r.version++;
        if (b.direct) {
          r.received = r.quantity;
          r.damaged = 0;
        }
        this.event(s, p, c, b.direct ? 'Physical direct handoff' : 'Physical warehouse release', batch.id, r.id, -r.quantity, r.item);
        return { ok: true, replayed: false };
      },
    );
  }
  receive(
    p: Person,
    c: ReliefCommand,
    b: { request: string; received: number; damaged: number; variance: string; physical: boolean },
  ): ReliefResult {
    const request = this.state().requests.find((r) => r.id === b.request),
      recipient = request && this.recipient(request.recipient);
    if (!request || !recipient) return fail('denied', 'Scoped request is unavailable.');
    return this.execute(p, 'Receive relief', c, recipient.barangay, { ...b, at: c.at, source: c.source }, (s) => {
      const r = s.requests.find((r) => r.id === b.request)!;
      if (
        r.status !== 'In transit' ||
        !b.physical ||
        !Number.isSafeInteger(b.received) ||
        !Number.isSafeInteger(b.damaged) ||
        b.received < 0 ||
        b.received > r.quantity ||
        b.damaged < 0 ||
        b.damaged > b.received ||
        !validTime(c.at, r.releasedAt!) ||
        ((b.received < r.quantity || b.damaged > 0) && !b.variance.trim())
      )
        return fail(
          'invalid',
          'Confirm physical received/damaged quantities in the original unit, receipt after release, and variance resolution evidence.',
        );
      r.status = 'Received';
      r.received = b.received;
      r.damaged = b.damaged;
      r.variance = b.variance;
      r.version++;
      this.event(s, p, c, 'Delivery receipt — no warehouse restock', r.batch, r.id, b.received, r.item);
      return { ok: true, replayed: false };
    });
  }
}
