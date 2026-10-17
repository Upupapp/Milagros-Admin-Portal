import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
/** Proposed transport, NOT implemented by accepted b080. Await backend freeze. */
export const NORMAL_ARRIVAL_CONTRACT = 'S06-NORMAL-ARRIVAL-1' as const;
export type NACommandKind = 'draft' | 'confirm' | 'arrive';
export interface NAActor { user_id: string; person_id: string; viewing_as: boolean }
export interface NAPlacement { centre_id: string; room_id: string }
export interface NAMember { id: string; name: string; eligible: boolean; reasons: string[]; needs_summary: string; state: 'not_present' | 'present' | 'in_transit' | 'departed'; centre_id: string | null; centre_name: string | null; room_id: string | null; room_name: string | null }
export interface NACounts { present: number | null; present_families: number | null; reserved: number | null; reserved_families: number | null; available: number | null }
export interface NARoom { id: string; name: string; limit: number | null; counts: NACounts; allowed: boolean; reasons: string[]; support_summary: string; binding: NABinding | null }
export interface NACentre { id: string; name: string; limit: number | null; counts: NACounts; rooms: NARoom[]; allowed: boolean; reasons: string[] }
export interface NABinding { centre_id: string; room_id: string; selected_member_ids: string[]; identity_fingerprint: string; needs_revision: number; basis_hash: string; source_hash: string; profile_revision: number; inventory_revision: number; dependency_revision: number; policy_revision: number; declaration_id: string; declaration_version: number; material_version: number; decision_id: string; configuration_version: number; room_revision: number; opening_generation: number; counter_version: number; affected_centres: { centre_id: string; counter_version: number; population_hash: string }[] }
export interface NAContext { contract: typeof NORMAL_ARRIVAL_CONTRACT; actor: NAActor; aggregate_id: string; aggregate_version: number; family_name: string; members: NAMember[]; centres: NACentre[]; options_selected_member_ids: string[]; options_complete: boolean; next_cursor: string | null; capabilities: { prepare: boolean; attest: boolean; arrive: boolean }; reasons: string[]; server_time: string }
export interface NADraft { id: string; version: number; aggregate_id: string; aggregate_version: number; selection_revision: number; member_ids: string[]; placement: NAPlacement; binding: NABinding; consumed_at: string | null }
export interface NAConfirmation { id: string; draft_id: string; draft_version: number; selection_revision: number; actor: NAActor; expires_at: string; binding: NABinding }
export interface NACurrent { context: NAContext; draft: NADraft | null; confirmation: NAConfirmation | null; member_states: { member_id: string; state: 'not_present' | 'present' | 'in_transit' | 'departed'; centre_id: string | null; room_id: string | null }[]; centre_counts: { centre_id: string; counts: NACounts; rooms: { room_id: string; counts: NACounts }[] }[] }
export interface NAReceipt { namespace: typeof NORMAL_ARRIVAL_CONTRACT; client_uuid: string; kind: NACommandKind; aggregate_id: string; actor: NAActor; draft_id: string; draft_version: number; aggregate_version: number; confirmation_id: string | null; recorded_at: string }
export interface NAOutcome { original: NAReceipt; current: NACurrent }
export interface NADraftBody { client_uuid: string; expected_version: number; expected_draft_version: number; draft_id: string | null; member_ids: string[]; placement: NAPlacement; binding: NABinding }
export interface NAConfirmBody { client_uuid: string; expected_version: number; draft_id: string; expected_draft_version: number; selection_revision: number; binding: NABinding; physical_confirmed: true; identity: { kind: 'manual'; source: string } }
export interface NAArriveBody { client_uuid: string; expected_version: number; draft_id: string; expected_draft_version: number; confirmation_id: string; binding: NABinding }
@Injectable({ providedIn: 'root' })
export class NormalArrivalApi {
 private client=inject(ApiClient); private path(id:string){return '/staff/normal-arrivals/'+encodeURIComponent(id);}
 context(id:string,signal?:AbortSignal){return this.client.get<NAContext>(this.path(id)+'/context',{signal});}
 options(id:string,member_ids:string[],signal?:AbortSignal){return this.client.get<NAContext>(this.path(id)+'/options',{query:{member_ids:member_ids.join(',')},signal});}
 draft(id:string,body:NADraftBody){return this.client.post<NAOutcome>(this.path(id)+'/drafts',body,{retryUnauthorized:false});}
 confirm(id:string,body:NAConfirmBody){return this.client.post<NAOutcome>(this.path(id)+'/confirmations',body,{retryUnauthorized:false});}
 arrive(id:string,body:NAArriveBody){return this.client.post<NAOutcome>(this.path(id)+'/arrivals',body,{retryUnauthorized:false});}
 receipt(uuid:string,signal?:AbortSignal){return this.client.get<NAOutcome>('/staff/normal-arrival-commands/'+encodeURIComponent(uuid),{signal});}
}
