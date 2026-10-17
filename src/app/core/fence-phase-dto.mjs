// Strict DATA-ONLY display contract. Source/session/live-owner/stage proof validation stays in Node.
const e=Object.freeze({actor:'014b00a1-8fa1-4b25-ba6e-9dd58300731c',person:'viewer',cohort:'92fb8f50-e575-44b7-bf2b-3649a12a3612',root:'5c33149b-63f9-4250-a858-bc71324df43e',fence:'9c19cab5-9e86-48b2-bd5b-e6c883ee83dc'});
export const provenanceHashes=Object.freeze({capture_sha256:'6d337edbc429737178579a8b0315b139d347ea468704b25f3c6887f2fd757e40',raw_sha256:'2c09d08e28a42916a019c21d973af64c8235c95fe98ef3c23f1f24a76129eeaf',closure_sha256:'59b79c366a1416b65834426c289fd5850a921754aeff8cb0c85d6e7258cc068f',actor_origin_descriptor_sha256:'ece0128ae21e390b75edd4e5be5bce06de22124665f692ef8d70ff3a520209e5'});
const check=v=>{if(!v)throw new Error('FENCE_OBSERVATION_UNAVAILABLE');};
const exact=(v,wanted)=>{check(v&&typeof v==='object'&&!Array.isArray(v));check(Object.keys(v).sort().join('|')===[...wanted].sort().join('|'));};
const iso=v=>{check(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(v));const t=Date.parse(v);check(Number.isFinite(t));return t;};
const commonKeys=['kind','api_origin','actor_user_id','acting_person_id','cohort_id','verified_at','view_expires_at','current_scope','preserved_fence','provenance','references','old_storage','cleanup_authorized','positive_checkout_ready','material_authorized'];
const deepFreeze=v=>{if(v&&typeof v==='object'){for(const x of Object.values(v))deepFreeze(x);Object.freeze(v);}return v;};
function common(v,kind,now,reconciliation){
  exact(v,reconciliation?[...commonKeys,'named_server_graph']:commonKeys);check(v.kind===kind);check(v.api_origin==='http://127.0.0.1:3018/api/v1'&&v.actor_user_id===e.actor&&v.acting_person_id===e.person&&v.cohort_id===e.cohort);
  const times=[];const fresh=value=>{const t=iso(value);check(t<=now+5000&&now-t<30000);times.push(t);return t;};fresh(v.verified_at);
  exact(v.current_scope,['checked_at','canonical_history_checked_at','recover_observed','close_observed','canonical_history_view_observed','atomic_future_command_authority']);
  const c=v.current_scope;fresh(c.checked_at);fresh(c.canonical_history_checked_at);check(c.recover_observed===true&&c.close_observed===true&&c.canonical_history_view_observed===true&&c.atomic_future_command_authority===false);
  exact(v.preserved_fence,['client_uuid','kind','target_uuid','target_kind']);check(v.preserved_fence.client_uuid===e.fence&&v.preserved_fence.kind==='checkout_fence'&&v.preserved_fence.target_uuid===e.root&&v.preserved_fence.target_kind==='checkout');
  exact(v.provenance,[...Object.keys(provenanceHashes),'historical_capture_only','current_authority']);for(const[k,h]of Object.entries(provenanceHashes))check(v.provenance[k]===h);check(v.provenance.historical_capture_only===true&&v.provenance.current_authority===false);
  check(v.old_storage==='UNAVAILABLE_NOT_CERTIFIED_CLEAN'&&v.cleanup_authorized===false&&v.positive_checkout_ready===false&&v.material_authorized===false);exact(v.references,['root','fence']);
  return {fresh,times,expiry:iso(v.view_expires_at)};
}
function reference(v,kind,fresh,allowKnown){
  const id=kind==='checkout'?e.root:e.fence;check(v?.client_uuid===id&&v.kind===kind);
  if(v.read_state==='UNKNOWN'){exact(v,['client_uuid','kind','read_state','checked_at','definitive_no_execution']);fresh(v.checked_at);check(v.definitive_no_execution===false);return false;}
  check(allowKnown&&v.read_state==='VERIFIED');exact(v,['client_uuid','kind','read_state','original','current']);exact(v.current,['aggregate_version','server_time']);check(v.current.aggregate_version===4);const readAt=fresh(v.current.server_time);
  exact(v.original,['state','recorded_at','definitive_no_execution','result']);check(iso(v.original.recorded_at)<=readAt+5000);
  if(kind==='checkout')check(v.original.state==='closed_without_execution'&&v.original.definitive_no_execution===true&&v.original.result===null);
  else{check(v.original.state==='recorded'&&v.original.definitive_no_execution===false);exact(v.original.result,['kind','target_uuid','target_kind','settlement']);const r=v.original.result;check(r.kind==='checkout_fence'&&r.target_uuid===e.root&&r.target_kind==='checkout'&&r.settlement==='closed_without_execution');}
  return true;
}
function validate(v,now,reconciliation){
  const c=common(v,reconciliation?'PRESERVED_FENCE_RECONCILIATION_OBSERVATION':'PRESERVED_FENCE_PREFLIGHT_OBSERVATION',now,reconciliation);
  const root=reference(v.references.root,'checkout',c.fresh,reconciliation),fence=reference(v.references.fence,'checkout_fence',c.fresh,reconciliation);
  if(reconciliation)check(v.named_server_graph===(root&&fence?'RECONCILED_NAMED_TARGET_ONLY':'UNRESOLVED'));
  check(c.expiry>now&&c.expiry<=Math.min(...c.times)+30000);
  return deepFreeze(structuredClone(v));
}
export const validateFencePreflightObservation=(v,now=Date.now())=>validate(v,now,false);
export const validateFenceReconciliationObservation=(v,now=Date.now())=>validate(v,now,true);
export const fenceObservationRemainingMs=(v,now=Date.now())=>Math.max(0,Date.parse(v.view_expires_at)-now);
