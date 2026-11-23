import { Component, input } from '@angular/core';
import { OView, OEvidence, configurationReason } from '../../core/centre-configuration-api';
import { plainKey } from '../../core/plain-words';
import { manilaDateTime } from '../../core/dates';
@Component({
  selector: 'app-live-configuration-summary',
  template: `
@if(full()){
<h3>Original snapshot and current source</h3><dl><div><dt>Proposal / current profile</dt><dd>{{w(value().proposal_status)}} · {{value().profile_matches?'Profile matches':'Source mismatch'}}</dd></div><div><dt>Original centre profile</dt><dd>{{value().profile_snapshot.name}} · {{value().profile_snapshot.address}} · reported capacity {{value().profile_snapshot.reported_capacity??'Unknown'}}</dd></div><div><dt>Current centre profile</dt><dd>{{value().current_profile.name}} · {{value().current_profile.address}} · reported capacity {{value().current_profile.reported_capacity??'Unknown'}}</dd></div></dl>
<h3>Room inventory</h3>@for(room of value().inventory.rooms;track room.id){<p><strong>{{zone(room.zone_id)}} / {{room.name}}</strong> · proposed {{room.people??'Unknown'}} people · {{room.archived?'Archived':'Proposed active'}} · accessibility {{room.accessible}} · restrictions {{room.restrictions||'Not recorded'}}</p>}@empty{<p>No room inventory. This does not imply available space.</p>}
<h3>Draft policy · never active authority</h3>@if(value().policy;as p){<dl><div><dt>Source / revision / context</dt><dd>{{p.source||'Unset'}} / {{p.source_revision||'Unset'}} / {{p.context||'Unset'}}</dd></div><div><dt>Rule proposals</dt><dd>{{p.requirements||'Unset'}}</dd></div><div><dt>Proposed roles / approvers</dt><dd>{{p.proposed_roles.join(', ')||'Unset'}} / {{p.proposed_approver_ids.length?p.proposed_approver_ids.length+' proposed':'Unset'}}</dd></div><div><dt>Proposed separation</dt><dd>{{w(p.separation)}} · actual policy Unconfigured</dd></div><div><dt>Proposed effective / expiry</dt><dd>{{when(p.effective)||'Unverified'}} / {{when(p.expires)||'Unverified'}}</dd></div><div><dt>Proposed receiving offices</dt><dd>@for(o of p.proposed_receiving_offices;track o.id){<p>{{o.name}} · no receiving assignment</p>}@empty{Unset}</dd></div></dl>}@else{<p>Private policy fields withheld by current permission.</p>}
}
@for(e of value().evidence;track e.id){@if(!kind()||e.kind===kind()){<article><h3>{{e.private?.subject||'Private subject withheld'}} · {{w(e.kind)}}</h3><dl><div><dt>Scope</dt><dd>{{scope(e)}}</dd></div>@if(e.kind==='capacity'){<div><dt>Proposed usable person limit</dt><dd>{{e.limit??'Unknown'}} {{e.unit}} · unverified</dd></div>}@if(e.kind==='service'){<div><dt>Reported service state</dt><dd>{{e.status}} · mandatory/advisory requirement Unset</dd></div>}<div><dt>Administrative withdrawal / recorded time</dt><dd>{{e.withdrawn?'Withdrawn':'Not withdrawn'}} / {{when(e.recorded_at)}}</dd></div><div><dt>Why it applies</dt><dd>{{reasons(e.applicability.reasons)}} · approval unavailable</dd></div></dl>
@if(e.private;as p){<dl>@if(e.kind==='assessment'){<div><dt>Claimed assessor / qualification source</dt><dd>{{p.claimed_assessor||'Unspecified'}} / {{p.qualification_source||'Unspecified'}} · unverified</dd></div>}<div><dt>Proposed source / revision</dt><dd>{{p.source||'Unspecified'}} / {{p.source_revision||'Unspecified'}}</dd></div><div><dt>Finding / restrictions / action</dt><dd>{{p.finding||'Not recorded'}} / {{p.action||'Not recorded'}}</dd></div><div><dt>Proposed effective / expiry</dt><dd>{{when(p.effective)||'Unverified'}} / {{when(p.expires)||'Unverified'}}</dd></div><div><dt>Actual authenticated recorder</dt><dd>Recorded by a signed-in staff account · distinct from claimed assessor, authorization {{w(e.authorization)}}</dd></div></dl>}@else{<p>Private evidence fields withheld by current permission; no empty or approved source is inferred.</p>}</article>}}@empty{<p>No evidence records in this snapshot.</p>}
`,
  styles: [
    `:host{display:block;min-width:0}dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s-4)}dt{font-weight:600}dd{margin:var(--s-1) 0;overflow-wrap:anywhere}dl div,p,article{min-width:0;overflow-wrap:anywhere}article{border-top:1px solid #d8dee7;padding:var(--s-3) 0}@media(max-width:736px){dl{grid-template-columns:minmax(0,1fr)}}`,
  ],
})
export class LiveConfigurationSummary {
  readonly w = plainKey;
  readonly when = manilaDateTime;
  reasons(values: string[]) {
    return values.map(configurationReason).join('; ');
  }
  readonly value = input.required<OView>();
  readonly full = input(false);
  readonly kind = input('');
  zone(id: string) {
    return this.value().inventory.zones.find((z) => z.id === id)?.name ?? 'Unknown zone';
  }
  scope(e: OEvidence) {
    if (!e.room_id) return 'Centre-wide';
    const r = this.value().inventory.rooms.find((r) => r.id === e.room_id);
    return r ? this.zone(r.zone_id) + ' / ' + r.name : 'Room label unavailable';
  }
}
