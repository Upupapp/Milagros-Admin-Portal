import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError } from './api-client';

/**
 * S9 (decided 26 Dec 2026): in a disaster, families on a list that is approved once get their relief at a counter, without a
 * request in the app. The server is Milagros-Backend `src/modules/relief-lists/`: it takes the families from the centers and
 * the approved damage reports, checks what each one may still get, and writes the pack down like any other one.
 */
export type ReliefListSource = 'centers' | 'damage';
export interface ReliefListProgram {
  key: string;
  label: string;
  item: { id: string; label: string };
  unit: { unit_code: string; precision: number };
  quantity: string;
  allowance: string;
}
export interface ReliefList {
  id: string;
  version: number;
  cycle_id: string;
  name: string;
  status: 'draft' | 'approved' | 'discarded';
  program: { key: string; label: string };
  item: { id: string; label: string };
  unit: { unit_code: string; precision: number };
  /** For a family of the usual size; each family's own amount is on its row. */
  quantity: string;
  allowance: string;
  sources: ReliefListSource[];
  made_by: string;
  made_at: string;
  approved_by: string | null;
  approved_at: string | null;
  families: number;
  given: number;
}
export interface ReliefListRights {
  make: boolean;
  approve: boolean;
  hand_out: boolean;
}
export type NoListWhy = 'NO_DISASTER' | 'DISASTER_ENDED' | 'OPERATION_NOT_OPEN' | 'NO_PROGRAM';
export interface ReliefLists {
  items: ReliefList[];
  can: ReliefListRights;
  /** Why no list can be made in this operation now. */
  why_not: NoListWhy | null;
  programs: ReliefListProgram[];
  /** The families that got a pack by list in this operation, in the barangays the person covers. */
  served_family_ids: string[];
}
export interface ReliefHandout {
  id: string;
  at: string;
  by: string;
  received_by: string;
  warehouse: string;
  batch: string;
  quantity: string;
  can_undo: boolean;
}
export interface ReliefListFamily {
  id: string;
  version: number;
  family_id: string;
  /** Null when the household record was deleted. */
  name: string | null;
  head: string;
  people: number;
  barangay: string;
  source: ReliefListSource | 'hand';
  reason: string;
  quantity: string;
  handout: ReliefHandout | null;
}
export interface ReliefListBatch {
  id: string;
  label: string;
  warehouse: string;
  expires_on: string | null;
  available: string | null;
  usable: boolean;
}
export type ListStopped = 'NOT_APPROVED' | 'OPERATION_NOT_OPEN' | 'PROGRAM_NOT_PUBLISHED' | 'RELIEF_STOPPED';
export interface ReliefListPage {
  list: ReliefList;
  /** `approve_needs`: why somebody with Approve relief can't approve this list. */
  can: ReliefListRights & { approve_needs?: 'WHOLE_TOWN' | 'ASSIGNMENT' | null };
  /** Why nothing can be handed out from it now. */
  stopped: ListStopped | null;
  batches: ReliefListBatch[];
  families: ReliefListFamily[];
}
/** What one family can get now, read when its pack is about to be handed out. */
export interface ReliefListCounter {
  id: string;
  members: { id: string; name: string; is_head: boolean }[];
  quantity: string;
  can_get_now: boolean;
  reason: string | null;
  next_pack_date: string | null;
  last_pack: { date: string; quantity: string } | null;
}
export interface FoundFamily {
  family_id: string;
  name: string;
  head: string;
  people: number;
  barangay: string;
}

@Injectable({ providedIn: 'root' })
export class ReliefListsApi {
  private readonly api = inject(ApiClient);
  private of(operation: string) {
    return '/staff/relief-cycles/' + encodeURIComponent(operation) + '/lists';
  }
  private one(id: string) {
    return '/staff/relief-lists/' + encodeURIComponent(id);
  }
  private row(id: string) {
    return '/staff/relief-list-families/' + encodeURIComponent(id);
  }
  lists(operation: string, signal?: AbortSignal) {
    return this.api.get<ReliefLists>(this.of(operation), { signal });
  }
  /**
   * The families that got a pack by list in an operation. None on a server from before lists, and none for staff of another
   * relief office: they are not sent its lists.
   */
  async served(operation: string, signal?: AbortSignal): Promise<string[]> {
    try {
      return (await this.lists(operation, signal)).served_family_ids;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return [];
      throw e;
    }
  }
  /** The same `client_uuid` sent again makes one list. */
  make(
    operation: string,
    body: { client_uuid: string; program_key: string; name: string; sources: ReliefListSource[]; barangay_ids: string[] },
  ) {
    return this.api.post<ReliefListPage>(this.of(operation), body);
  }
  get(id: string, signal?: AbortSignal) {
    return this.api.get<ReliefListPage>(this.one(id), { signal });
  }
  approve(id: string, body: { expected_version: number; families: number }) {
    return this.api.post<ReliefListPage>(this.one(id) + '/approve', body);
  }
  discard(id: string, expected_version: number) {
    return this.api.post<ReliefLists>(this.one(id) + '/discard', { expected_version });
  }
  search(id: string, q: string, cursor?: string) {
    return this.api.get<{ items: FoundFamily[]; next_cursor: string | null }>(this.one(id) + '/families-to-add', { query: { q, cursor } });
  }
  addFamily(id: string, body: { family_id: string; reason: string }) {
    return this.api.post<ReliefListPage>(this.one(id) + '/families', body);
  }
  byIdCard(id: string, token: string) {
    return this.api.post<{ row_id: string | null; family_id: string; family_name: string }>(this.one(id) + '/find-by-id-card', { token });
  }
  counter(row: string) {
    return this.api.get<ReliefListCounter>(this.row(row));
  }
  /** The same `client_uuid` sent again hands out one pack. */
  handOut(row: string, body: { client_uuid: string; lot_id: string; receiver_member_id: string }) {
    return this.api.post<ReliefListPage>(this.row(row) + '/hand-out', body);
  }
  remove(row: string, expected_version: number) {
    return this.api.post<ReliefListPage>(this.row(row) + '/remove', { expected_version });
  }
  undo(handout: string, reason: string) {
    return this.api.post<ReliefListPage>('/staff/relief-list-handouts/' + encodeURIComponent(handout) + '/undo', { reason });
  }
}
