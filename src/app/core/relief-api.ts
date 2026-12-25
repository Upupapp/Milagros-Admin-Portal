import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
export interface ReliefRow {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
}
export interface ReliefProvenance {
  source: string;
  checked_at: string;
  expires_at: string;
}
export interface ReliefWarehouse extends ReliefRow {
  office_id: string;
  barangay_id: string;
  name: string;
  active: boolean;
  provenance: ReliefProvenance;
  /** Relief stage B (backend 9c06d2b, 21 Dec 2026): optional; an older server leaves them out. */
  address?: string | null;
  description?: string | null;
}
/** Relief stage B: what kind of goods an item is. */
export const RELIEF_ITEM_CATEGORIES = ['food', 'water', 'hygiene', 'shelter', 'medical', 'clothing', 'other'] as const;
export type ReliefItemCategory = (typeof RELIEF_ITEM_CATEGORIES)[number];
export interface ReliefItem extends ReliefRow {
  office_id: string;
  name: string;
  unit_code: string;
  precision: number;
  low_buffer: string;
  active: boolean;
  provenance: ReliefProvenance;
  category?: ReliefItemCategory | null;
}
export interface ReliefCycle extends ReliefRow {
  office_id: string;
  code: string;
  name: string;
  opens_at: string;
  closes_at: string;
  event_id: string | null;
  active: boolean;
  provenance: ReliefProvenance;
  /** Relief plan 4.1: a regular operation, or one for a disaster (which names its damage event). */
  kind?: 'regular' | 'disaster';
  closed_at?: string | null;
  closed_by_user_id?: string | null;
  close_reason?: string | null;
  /** Relief stage B (draft from stage C): worked out by the server on read (never sent back as data). */
  status?: 'draft' | 'scheduled' | 'open' | 'closed' | 'archived';
  /**
   * Archived operations (22 Dec 2026): a closed operation put away for the records. The key is present (null when not
   * archived) on a server that can archive; absent on an older one. Archived wins over closed in `status`.
   */
  archived_at?: string | null;
  /** Relief stage B: the barangays the operation serves ([] or absent: not set). */
  barangay_ids?: string[];
  /**
   * Relief stage C (backend b745441): a draft takes no requests and no program's allowance can name it until it is
   * started (edit with `draft: false`). Answers always carry it from stage C on; absent on an older server.
   */
  draft?: boolean;
  /** Relief stage C: the distribution plan, one site per barangay and item. Reserves nothing; checked against stock. */
  sites?: ReliefSite[];
}
/** Relief stage C: where and how much of an item an operation plans to hand out, from which warehouse. */
export interface ReliefSite {
  /** Made by the portal (a UUID), kept across edits. */
  id: string;
  barangay_id: string;
  warehouse_id: string;
  item_id: string;
  /** A decimal string at the item's precision, more than zero. */
  planned_quantity: string;
  starts_at?: string | null;
  ends_at?: string | null;
  note?: string | null;
}
/** Relief stage C: GET /staff/relief-cycles/:id/plan, the plan read against stock and requests now. */
export interface ReliefPlanRead {
  cycle_id: string;
  sites: {
    id: string;
    barangay_id: string;
    warehouse_id: string;
    item_id: string;
    planned_quantity: string;
    giveable_now: string;
    approved_waiting: number;
    handed_out: number;
    handed_out_quantity?: string;
    /** Newer server: what left the warehouse and isn't received yet. An older one counts it in `handed_out_quantity`. */
    released_waiting_quantity?: string;
    /** Newer server: of `approved_waiting`, what is on hold for its families; it is off `giveable_now` already. */
    held_quantity?: string;
    unit_code: string;
  }[];
  server_time: string;
}
/** Relief stage C is on the server when its operations carry `draft` (true or false). */
export function reliefStageC(cycles: readonly Pick<ReliefCycle, 'draft'>[] | null | undefined): boolean {
  return !!cycles?.some((c) => typeof c.draft === 'boolean');
}
/** The server can archive operations when its operations carry `archived_at` (a time or null). */
export function reliefArchive(cycles: readonly Pick<ReliefCycle, 'archived_at'>[] | null | undefined): boolean {
  return !!cycles?.some((c) => c.archived_at !== undefined);
}
/** Relief plan 4.1: who closing a relief operation affects, counted before it is closed. */
export interface ReliefCloseImpact {
  cycle_id: string;
  open: boolean;
  /**
   * Matrix S S7.11 (25 Dec 2026), newer server: `draft_pending` marks a program with an allowance change saved and not
   * published (closing is then refused, RELIEF_ALLOWANCE_DRAFT_PENDING); `draft_cycle_id` is the operation it names.
   */
  programs: { key: string; label: string; draft_pending?: boolean; draft_cycle_id?: string | null }[];
  /** Newer server: programs saved as moving into this operation whose move was not published. */
  incoming?: { key: string; label: string; draft_version: number }[];
  approved: number;
  under_review: number;
  waiting: number;
  server_time: string;
}
export interface ReliefLot extends ReliefRow {
  warehouse_id: string;
  item_id: string;
  lot_code: string;
  expiry_kind: 'known' | 'unknown' | 'not_applicable';
  expires_on: string | null;
  unit_code: string;
  precision: number;
  authority: 'unavailable';
}
export interface ReliefBalance {
  lot_id: string;
  lot_version: number;
  warehouse_id: string;
  item_id: string;
  unit_code: string;
  precision: number;
  expiry_kind: string;
  expires_on: string | null;
  authority: 'unavailable' | 'test_only';
  availability: 'unavailable' | 'expired' | 'expiry_unknown' | 'current';
  on_hand: string | null;
  reserved: string | null;
  quarantined: string | null;
  available: string | null;
  low_stock: boolean | null;
  server_time: string;
}
export interface ReliefFields {
  warehouse_id: string;
  item_id: string;
  cycle_id: string;
  target: { kind: 'family'; family_id: string } | { kind: 'centre'; centre_id: string };
  quantity: string;
  need: string;
  source: string;
  citizen_note: string;
}
export interface ReliefRequestRecord extends ReliefRow, ReliefFields {
  owner_account_id: string | null;
  owner_user_id: string | null;
  recipient_barangay_id: string | null;
  private_note: string;
  phase: 'draft' | 'submitted' | 'approved' | 'reserved' | 'in_transit' | 'received' | 'distributed' | 'cancelled';
  quantity_atoms: string | null;
  unit_code: string | null;
  precision: number | null;
  identity_fingerprint: string | null;
  person_keys: string[];
  policy_revision: string | null;
  approved_by: string | null;
  approved_at: string | null;
  lot_id: string | null;
  reservation_expires_at: string | null;
  issued_by: string | null;
  issued_at: string | null;
  received_by: string | null;
  received_at: string | null;
  received_atoms: string | null;
  damaged_atoms: string | null;
  returned_atoms: string;
  variance: string | null;
  follow_up: string | null;
  origin: 'local_reference' | 'test_only';
}
export interface ReliefReceipt {
  entity_id: string;
  version: number;
  kind: 'warehouse' | 'item' | 'cycle' | 'lot' | 'request' | 'draft';
  command_uuid: string;
  recorded_at: string;
}
export interface ReliefHistory extends ReliefRow {
  request_id: string;
  action: string;
  actor_user_id: string;
  recorded_at: string;
  snapshot: ReliefRequestRecord;
}
/** Warehouse and item summaries the stock context lists (the caller's assigned warehouses and their offices' items). */
export interface ReliefContextInventory {
  /** `active` false: removed (archived); see core/relief-warehouse-remove.ts. */
  warehouses: { id: string; version: number; office_id: string; name: string; barangay_id: string; active?: boolean }[];
  items: { id: string; version: number; office_id: string; name: string; unit_code: string; precision: number; active: boolean }[];
  /** The stock capabilities; `transfer_stock` is there (true or false) only from relief stage B (backend 9c06d2b) on. */
  capabilities?: Partial<Record<string, boolean>>;
}
/** True when the server has relief stage B (address, category, receipt reference, transfer). */
export function reliefStageB(capabilities: Partial<Record<string, boolean>> | null | undefined): boolean {
  return !!capabilities && typeof capabilities['transfer_stock'] === 'boolean';
}
/** `offices` names the caller's relief offices (all offices for the Super Admin); older servers leave it out. */
export interface ReliefContext {
  offices?: { id: string; name: string }[];
  inventory?: ReliefContextInventory | null;
  office_ids: string[] | null;
  warehouse_ids: string[] | null;
  policy: 'unavailable';
  submission: 'unavailable';
  stock: 'unavailable';
  centre_dependency: 'unavailable';
  server_time: string;
}
/** The body of a warehouse, item or cycle create: the record without its server-set row fields. */
export type ReliefWarehouseData = Omit<ReliefWarehouse, keyof ReliefRow>;
export type ReliefItemData = Omit<ReliefItem, keyof ReliefRow>;
export type ReliefCycleData = Omit<
  ReliefCycle,
  keyof ReliefRow | 'closed_at' | 'closed_by_user_id' | 'close_reason' | 'status' | 'archived_at'
>;
export type ReliefReferenceKind = 'warehouse' | 'item' | 'cycle';
export interface ReliefReferenceCreate<T> {
  client_uuid: string;
  data: T;
}
export interface ReliefReferenceEdit<T> {
  client_uuid: string;
  expected_version: number;
  data: T;
}
export interface ReliefCyclePage {
  items: ReliefCycle[];
  next_cursor: string | null;
  server_time: string;
}
/** An office a relief record can belong to. The label is null when the office directory cannot be read. */
export interface ReliefOfficeOption {
  id: string;
  name: string | null;
}
/**
 * The offices a relief record can be made for. The Super Admin (office_ids null) chooses any office; others only their
 * relief offices. Names come with the relief context, or from the office directory on older servers; null without one.
 */
export function reliefOfficeChoices(c: ReliefContext | null, directory: ReliefOfficeOption[] | null): ReliefOfficeOption[] {
  if (!c) return [];
  const known = c.offices ?? directory ?? [],
    named = new Map(known.map((o) => [o.id, o.name]));
  if (c.office_ids === null) return known.map((o) => ({ id: o.id, name: o.name }));
  return c.office_ids.map((id) => ({ id, name: named.get(id) ?? null }));
}
export interface ReliefBarangayOption {
  id: string;
  name: string;
}
export const emptyReliefFields = (): ReliefFields => ({
  warehouse_id: '',
  item_id: '',
  cycle_id: '',
  target: { kind: 'family', family_id: '' },
  quantity: '',
  need: '',
  source: '',
  citizen_note: '',
});
export function reliefFieldsOf(r: ReliefRequestRecord): ReliefFields {
  return {
    warehouse_id: r.warehouse_id,
    item_id: r.item_id,
    cycle_id: r.cycle_id,
    target: structuredClone(r.target),
    quantity: r.quantity,
    need: r.need,
    source: r.source,
    citizen_note: r.citizen_note,
  };
}
@Injectable({ providedIn: 'root' })
export class ReliefApi {
  private client = inject(ApiClient);
  context(signal?: AbortSignal) {
    return this.client.get<ReliefContext>('/staff/relief-context', { signal });
  }
  warehouse(id: string, signal?: AbortSignal) {
    return this.client.get<ReliefWarehouse>('/staff/relief-warehouses/' + encodeURIComponent(id), { signal });
  }
  item(id: string, signal?: AbortSignal) {
    return this.client.get<ReliefItem>('/staff/relief-items/' + encodeURIComponent(id), { signal });
  }
  cycle(id: string, signal?: AbortSignal) {
    return this.client.get<ReliefCycle>('/staff/relief-cycles/' + encodeURIComponent(id), { signal });
  }
  lot(id: string, signal?: AbortSignal) {
    return this.client.get<ReliefLot>('/staff/relief-lots/' + encodeURIComponent(id), { signal });
  }
  balance(id: string, signal?: AbortSignal) {
    return this.client.get<ReliefBalance>('/staff/relief-lots/' + encodeURIComponent(id) + '/balance', { signal });
  }
  get(id: string, signal?: AbortSignal) {
    return this.client.get<ReliefRequestRecord>('/staff/relief-requests/' + encodeURIComponent(id), { signal });
  }
  history(id: string, cursor?: string, signal?: AbortSignal) {
    return this.client.get<{ items: ReliefHistory[]; next_cursor: string | null }>(
      '/staff/relief-requests/' + encodeURIComponent(id) + '/history',
      { query: { cursor }, signal },
    );
  }
  create(body: { client_uuid: string; fields: ReliefFields; private_note: string }) {
    return this.client.post<ReliefReceipt>('/staff/relief-requests', body);
  }
  edit(id: string, body: { client_uuid: string; expected_version: number; fields: ReliefFields; private_note: string }) {
    return this.client.patch<ReliefReceipt>('/staff/relief-requests/' + encodeURIComponent(id), body);
  }
  submit(id: string, body: { client_uuid: string; expected_version: number }) {
    return this.client.post<ReliefReceipt>('/staff/relief-requests/' + encodeURIComponent(id) + '/submit', body);
  }
  /** The record's ID is the caller's client_uuid, so a retry with the same UUID can never create a second record. */
  createWarehouse(body: ReliefReferenceCreate<ReliefWarehouseData>) {
    return this.client.post<ReliefWarehouse>('/staff/relief-warehouses', body);
  }
  createItem(body: ReliefReferenceCreate<ReliefItemData>) {
    return this.client.post<ReliefItem>('/staff/relief-items', body);
  }
  createCycle(body: ReliefReferenceCreate<ReliefCycleData>) {
    return this.client.post<ReliefCycle>('/staff/relief-cycles', body);
  }
  /** Edits send the full create data with the changes. The same client_uuid makes a retry of an applied edit answer the current record. */
  editWarehouse(id: string, body: ReliefReferenceEdit<ReliefWarehouseData>) {
    return this.client.patch<ReliefWarehouse>('/staff/relief-warehouses/' + encodeURIComponent(id), body);
  }
  editItem(id: string, body: ReliefReferenceEdit<ReliefItemData>) {
    return this.client.patch<ReliefItem>('/staff/relief-items/' + encodeURIComponent(id), body);
  }
  editCycle(id: string, body: ReliefReferenceEdit<ReliefCycleData>) {
    return this.client.patch<ReliefCycle>('/staff/relief-cycles/' + encodeURIComponent(id), body);
  }
  /** Relief stage C: the operation's plan against stock and requests now. */
  cyclePlan(id: string, signal?: AbortSignal) {
    return this.client.get<ReliefPlanRead>('/staff/relief-cycles/' + encodeURIComponent(id) + '/plan', { signal });
  }
  /** Relief plan 4.1: the requests closing an operation affects. */
  closeImpact(id: string, signal?: AbortSignal) {
    return this.client.get<ReliefCloseImpact>('/staff/relief-cycles/' + encodeURIComponent(id) + '/close-impact', { signal });
  }
  /** Relief plan 4.1: close a relief operation with a reason (Manage relief catalogue). */
  closeCycle(id: string, body: { client_uuid: string; expected_version: number; reason: string }) {
    return this.client.post<ReliefCycle>('/staff/relief-cycles/' + encodeURIComponent(id) + '/close', body);
  }
  /** Archived operations (22 Dec 2026): put a closed operation away, or bring it back (Manage relief catalogue). */
  archiveCycle(id: string, body: { client_uuid: string; expected_version: number }, archive = true) {
    return this.client.post<ReliefCycle>('/staff/relief-cycles/' + encodeURIComponent(id) + (archive ? '/archive' : '/unarchive'), body);
  }
  /**
   * Cycles in the caller's relief offices, or one of them; the server refuses an office outside that scope.
   * `archived` is sent only when asked for: an older server does not know it.
   */
  cycles(
    query: { office_id?: string; cursor?: string; limit?: number; archived?: 'include' | 'exclude' | 'only' } = {},
    signal?: AbortSignal,
  ) {
    return this.client.get<ReliefCyclePage>('/staff/relief-cycles', {
      query: { office_id: query.office_id || undefined, cursor: query.cursor, limit: query.limit ?? 25, archived: query.archived },
      signal,
    });
  }
  /**
   * Fallback office labels for servers whose relief context has no `offices` yet: the canonical office list the
   * evacuation module serves. Staff without evacuation access get a refusal; callers then show office IDs.
   */
  async offices(signal?: AbortSignal): Promise<ReliefOfficeOption[]> {
    const out: ReliefOfficeOption[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const r = await this.client.get<{ items: { id: string; name: string }[]; next_cursor: string | null }>('/staff/evacuation-offices', {
        query: { limit: 25, cursor },
        signal,
      });
      out.push(...r.items.map((o) => ({ id: o.id, name: o.name })));
      if (!r.next_cursor) return out;
      cursor = r.next_cursor;
    }
    return out;
  }
  /** The offices this person can make a relief record for ({@link reliefOfficeChoices}), with the directory read only if needed. */
  async officeChoices(signal?: AbortSignal): Promise<ReliefOfficeOption[]> {
    const c = await this.context(signal);
    let directory: ReliefOfficeOption[] | null = null;
    if (!c.offices)
      try {
        directory = await this.offices(signal);
      } catch {
        directory = null;
      }
    return reliefOfficeChoices(c, directory);
  }
  async barangays(signal?: AbortSignal): Promise<ReliefBarangayOption[]> {
    const r = await this.client.get<{ items: { id: string; name: string }[] }>('/barangays', { anonymous: true, signal });
    return r.items.map((b) => ({ id: b.id, name: b.name }));
  }
}
