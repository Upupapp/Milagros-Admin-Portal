import {Injectable,inject} from '@angular/core';
import {ApiClient} from './api-client';
export interface AlertRow{id:string;version:number;created_at:string;updated_at:string;}
export interface AlertPage<T>{items:T[];next_cursor:string|null;}
export interface AlertProvenance{source:string;checked_at:string;expires_at:string;}
export interface AlertCommunityData{office_id:string;barangay_id:string;name:string;provenance:AlertProvenance;active:boolean;}
export interface AlertCommunity extends AlertRow,AlertCommunityData{/** BE-16: active memberships (on the list only). */member_count?:number;}
/** BE-16 `GET /staff/alert-communities/:id/members`: one resident in an audience, without contacts. */
export interface AlertMember{user_id:string;membership_id:string;version:number;display_name:string;purok:string|null;resident_no:string;current:boolean;checked_at:string;expires_at:string;}
/** BE-16 `GET /staff/alert-communities/:id/candidates`: a resident of the audience's barangay, with the one membership they hold. */
export interface AlertCandidate{user_id:string;display_name:string;purok:string|null;resident_no:string;account_status:string;membership:{community_id:string;community_name:string|null;version:number;active:boolean}|null;}
export interface AlertMembership extends AlertRow{user_id:string;community_id:string;provenance:AlertProvenance;active:boolean;account_fingerprint:string;}
export interface AlertContent{office_id:string;title:string;authority:string;authority_source:string;level:'info'|'warning'|'danger';audience:'communities'|'municipality_public';community_ids:string[];body:string;protective_action:string;assistance:string;assistance_source:string;source_url:string|null;issued_at:string;expires_at:string;push_text:string;sms_text:string;}
export interface AlertChecks{audience:true;action:true;equivalence:true;}
export interface AlertApproval{content_revision:number;audience_fingerprint:string;checks:AlertChecks;source:string;actor_user_id:string;acting_person_id:string;recorded_at:string;}
export type AlertStage='Draft'|'In_review'|'Approved'|'Published'|'Withdrawn'|'Superseded';
export interface CanonicalAlert extends AlertRow{advisory_id:string;office_id:string;content:AlertContent;content_revision:number;state:AlertStage;review:AlertApproval|null;approval:AlertApproval|null;published_at:string|null;published_by_user_id:string|null;withdrawal_reason:string|null;superseded_by:string|null;legacy_origin:'Draft'|'Published'|'Archived'|null;}
export interface AlertCoverage{community_id:string;current:boolean;reason:string|null;known_registered_eligible:number;unresolved_registered:number|null;missing_phone:number;missing_device:number;muted_push:number;paused_push:number;provider_delivered:number|null;outreach_confirmed:boolean;}
export interface AlertAudience{captured_at:string;fingerprint:string;current:boolean;complete_population:'unknown';known_registered_eligible:number;unresolved_registered:number;communities:AlertCoverage[];template_paused:boolean;source:string;provider:'unavailable';}
export interface AlertOutreach extends AlertRow{advisory_id:string;advisory_version:number;community_id:string;office_id:string;content_revision:number;community_version:number;source:string;occurred_at:string;actor_user_id:string;acting_person_id:string;recorded_at:string;applicable:boolean;}
export interface AlertBundle{advisory:CanonicalAlert;audience:AlertAudience;approval_current:boolean;outreach:AlertOutreach[];outreach_history_complete:boolean;provider:{state:'unavailable'|'sandbox';delivery_proven:false};server_time:string;}
export interface AlertTask extends AlertRow{advisory_id:string;office_id:string;community_id:string;content_revision:number;owner_person_id:string;finding:string;action:string;due_on:string;state:'open'|'completed';completion_source:string|null;actor_user_id:string;acting_person_id:string;recorded_at:string;}
export interface AlertHistory extends AlertRow{advisory_id:string;action:string;reason:string;actor_user_id:string;acting_person_id:string;recorded_at:string;snapshot:CanonicalAlert;}
export interface AlertDelivery extends AlertRow{advisory_id:string;office_id:string;content_revision:number;audience_fingerprint:string;user_id:string;channel:'push'|'sms';state:'queued'|'sending'|'provider_accepted'|'provider_delivered'|'failed'|'unknown'|'cancelled';provider:'sandbox';attempt_id:string;attempt_started_at:string;attempt_number:number;idempotency_key:string;requested_by_user_id:string;acting_person_id:string;provider_ref:string|null;accepted_at:string|null;delivered_at:string|null;error:string|null;retry_eligible:boolean;last_receipt_at:string|null;}
export interface AlertKey{client_uuid:string;expected_version:number;}
export interface AlertContext{offices:{id:string;name:string}[];barangays:{id:string;name:string}[];provider:'unavailable'|'sandbox';server_time:string;notice:string;}
export const emptyAlertContent=():AlertContent=>({office_id:'',title:'',authority:'',authority_source:'',level:'info',audience:'communities',community_ids:[],body:'',protective_action:'',assistance:'',assistance_source:'',source_url:null,issued_at:'',expires_at:'',push_text:'',sms_text:''});
@Injectable({providedIn:'root'})
export class AlertsApi{
 private client=inject(ApiClient);private root='/staff/alert-advisories';
 context(signal?:AbortSignal){return this.client.get<AlertContext>('/staff/alert-context',{signal});}
 list(query:{state?:AlertStage;office_id?:string;level?:string;cursor?:string}={},signal?:AbortSignal){return this.client.get<AlertPage<CanonicalAlert>>(this.root,{query,signal});}
 get(id:string,signal?:AbortSignal){return this.client.get<AlertBundle>(this.root+'/'+id,{signal});}
 create(body:{client_uuid:string;content:AlertContent},dispatchGuard?:()=>boolean){return this.client.post<AlertBundle>(this.root,body,{retryUnauthorized:false,dispatchGuard});}
 edit(id:string,body:AlertKey&{content:AlertContent;reason:string},dispatchGuard?:()=>boolean){return this.client.patch<AlertBundle>(this.root+'/'+id,body,{retryUnauthorized:false,dispatchGuard});}
 review(id:string,body:AlertKey&{checks:AlertChecks;source:string},dispatchGuard?:()=>boolean){return this.client.post<AlertBundle>(this.root+'/'+id+'/review',body,{retryUnauthorized:false,dispatchGuard});}
 approve(id:string,body:AlertKey&{checks:AlertChecks;source:string},dispatchGuard?:()=>boolean){return this.client.post<AlertBundle>(this.root+'/'+id+'/approve',body,{retryUnauthorized:false,dispatchGuard});}
 decision(id:string,action:'publish'|'withdraw',body:AlertKey&{reason:string},dispatchGuard?:()=>boolean){return this.client.post<AlertBundle>(this.root+'/'+id+'/'+action,body,{retryUnauthorized:false,dispatchGuard});}
 supersede(id:string,body:AlertKey&{reason:string;replacement_id:string},dispatchGuard?:()=>boolean){return this.client.post<AlertBundle>(this.root+'/'+id+'/supersede',body,{retryUnauthorized:false,dispatchGuard});}
 audience(id:string,signal?:AbortSignal){return this.client.get<AlertAudience>(this.root+'/'+id+'/audience',{signal});}
 outreach(id:string,body:AlertKey&{community_id:string;source:string;occurred_at:string},dispatchGuard?:()=>boolean){return this.client.post<AlertBundle>(this.root+'/'+id+'/outreach',body,{retryUnauthorized:false,dispatchGuard});}
 followup(id:string,body:AlertKey&{community_id:string;owner_person_id:string;finding:string;action:string;due_on:string},dispatchGuard?:()=>boolean){return this.client.post<AlertBundle>(this.root+'/'+id+'/followup',body,{retryUnauthorized:false,dispatchGuard});}
 tasks(id:string,cursor?:string,signal?:AbortSignal){return this.client.get<AlertPage<AlertTask>>(this.root+'/'+id+'/followups',{query:{cursor},signal});}
 complete(id:string,body:AlertKey&{advisory_expected_version:number;source:string}){return this.client.post<AlertTask>('/staff/alert-followups/'+id+'/complete',body);}
 history(id:string,cursor?:string,signal?:AbortSignal){return this.client.get<AlertPage<AlertHistory>&{withheld_scopes:boolean}>(this.root+'/'+id+'/history',{query:{cursor},signal});}
 deliveries(id:string,cursor?:string,signal?:AbortSignal){return this.client.get<AlertPage<AlertDelivery>>(this.root+'/'+id+'/deliveries',{query:{cursor},signal});}
 send(id:string,body:AlertKey&{channels:('push'|'sms')[];delivery_ids?:string[]},retry=false){return this.client.post<{advisory_version:number;deliveries:AlertDelivery[];skipped:Record<string,number>}>(this.root+'/'+id+(retry?'/retry':'/send'),body);}
 communities(cursor?:string,signal?:AbortSignal){return this.client.get<AlertPage<AlertCommunity>>('/staff/alert-communities',{query:{cursor,limit:50},signal});}
 community(id:string,signal?:AbortSignal){return this.client.get<AlertCommunity>('/staff/alert-communities/'+id,{signal});}
 createCommunity(body:{client_uuid:string;data:AlertCommunityData}){return this.client.post<AlertCommunity>('/staff/alert-communities',body);}
 editCommunity(id:string,body:AlertKey&{data:AlertCommunityData}){return this.client.patch<AlertCommunity>('/staff/alert-communities/'+id,body);}
 members(id:string,cursor?:string,signal?:AbortSignal){return this.client.get<AlertPage<AlertMember>&{total:number}>('/staff/alert-communities/'+id+'/members',{query:{cursor,limit:50},signal});}
 candidates(id:string,q:string,signal?:AbortSignal){return this.client.get<{items:AlertCandidate[]}>('/staff/alert-communities/'+id+'/candidates',{query:{q},signal});}
 membership(userId:string,signal?:AbortSignal){return this.client.get<AlertMembership>('/staff/alert-memberships/'+userId,{signal});}
 setMembership(userId:string,body:AlertKey&{community_id:string;provenance:AlertProvenance;active:boolean}){return this.client.put<AlertMembership>('/staff/alert-memberships/'+userId,body);}
 owner(personId:string,community_id:string,signal?:AbortSignal){return this.client.get<{person_id:string;display_name:string;office_id:string;community_id:string}>('/staff/alert-followup-owners/'+encodeURIComponent(personId),{query:{community_id},signal});}
 target(userId:string,community_id:string,signal?:AbortSignal){return this.client.get<{user_id:string;account_id:string;display_name:string;barangay_id:string;registered:true}>('/staff/alert-target-accounts/'+encodeURIComponent(userId),{query:{community_id},signal});}
}
