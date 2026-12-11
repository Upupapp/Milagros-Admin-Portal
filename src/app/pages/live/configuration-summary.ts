import { Component, input } from '@angular/core';
import { OView, OEvidence, configurationReason } from '../../core/centre-configuration-api';
import { plainKey } from '../../core/plain-words';
import { dateTime } from '../../core/dates';
@Component({
  selector: 'app-live-configuration-summary',
  template: `
@if(full()){
<h3>Center profile</h3><dl><div><dt>Review · profile</dt><dd>{{w(value().proposal_status)}} · {{value().profile_matches?'Matches the center’s profile':'The profile changed'}}</dd></div><div><dt>Profile when linked</dt><dd>{{value().profile_snapshot.name}} · {{value().profile_snapshot.address}} · reported capacity {{value().profile_snapshot.reported_capacity??'Not recorded'}}</dd></div><div><dt>Profile now</dt><dd>{{value().current_profile.name}} · {{value().current_profile.address}} · reported capacity {{value().current_profile.reported_capacity??'Not recorded'}}</dd></div></dl>
<h3>Rooms</h3>@for(room of value().inventory.rooms;track room.id){<p><strong>{{zone(room.zone_id)}} / {{room.name}}</strong> · limit {{room.people??'unknown'}} people · {{room.archived?'archived':'in use (not yet approved)'}} · accessible: {{room.accessible}} · limits or notes: {{room.restrictions||'none recorded'}}</p>}@empty{<p>No rooms yet. That doesn’t mean there’s space.</p>}
<h3>Draft approval rules · approves nothing yet</h3>@if(value().policy;as p){<dl><div><dt>Source · version · notes</dt><dd>{{p.source||'Not set'}} · {{p.source_revision||'Not set'}} · {{p.context||'Not set'}}</dd></div><div><dt>Draft rules</dt><dd>{{p.requirements||'Not set'}}</dd></div><div><dt>Roles · people who may approve</dt><dd>{{p.proposed_roles.join(', ')||'Not set'}} · {{p.proposed_approver_ids.length?p.proposed_approver_ids.length+' named':'Not set'}}</dd></div><div><dt>Who reviews</dt><dd>{{separation(p.separation)}}</dd></div><div><dt>Takes effect · expires</dt><dd>{{when(p.effective)||'Not set'}} · {{when(p.expires)||'Not set'}}</dd></div><div><dt>Offices</dt><dd>@for(o of p.proposed_receiving_offices;track o.id){<p>{{o.name}} · not yet assigned to receive evacuees</p>}@empty{Not set}</dd></div></dl>}@else{<p>You don’t have access to the draft rules.</p>}
}
@for(e of value().evidence;track e.id){@if(!kind()||e.kind===kind()){<article><h3>{{e.private?.subject||'Staff-only evidence'}} · {{w(e.kind)}}</h3><dl><div><dt>Covers</dt><dd>{{scope(e)}}</dd></div>@if(e.kind==='capacity'){<div><dt>Usable limit</dt><dd>{{e.limit??'Unknown'}} {{e.unit}} · not checked yet</dd></div>}@if(e.kind==='service'){<div><dt>Service status</dt><dd>{{e.status}} · not yet decided whether it’s required</dd></div>}<div><dt>Saved</dt><dd>{{when(e.recorded_at)}}{{e.withdrawn?' · withdrawn':''}}</dd></div><div><dt>Still needed</dt><dd>{{reasons(e.applicability.reasons)}}</dd></div></dl>
@if(e.private;as p){<dl>@if(e.kind==='assessment'){<div><dt>Who assessed it · their qualification</dt><dd>{{p.claimed_assessor||'Not given'}} · {{p.qualification_source||'Not given'}} · not checked yet</dd></div>}<div><dt>Where the evidence is · version</dt><dd>{{p.source||'Not given'}} · {{p.source_revision||'Not given'}}</dd></div><div><dt>What was found · what needs to be done</dt><dd>{{p.finding||'Not recorded'}} · {{p.action||'Not recorded'}}</dd></div><div><dt>Takes effect · expires</dt><dd>{{when(p.effective)||'Not set'}} · {{when(p.expires)||'Not set'}}</dd></div><div><dt>Saved by</dt><dd>A signed-in staff member (not necessarily the assessor) · {{w(e.authorization)==='Unverified'?'not checked yet':w(e.authorization)}}</dd></div></dl>}@else{<p>You don’t have access to this evidence’s details.</p>}</article>}}@empty{<p>No evidence saved yet.</p>}
`,
  styles: [
    `:host{display:block;min-width:0}dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s-4)}dt{font-weight:600}dd{margin:var(--s-1) 0;overflow-wrap:anywhere}dl div,p,article{min-width:0;overflow-wrap:anywhere}article{border-top:1px solid #d8dee7;padding:var(--s-3) 0}@media(max-width:736px){dl{grid-template-columns:minmax(0,1fr)}}`,
  ],
})
export class LiveConfigurationSummary {
  readonly w = plainKey;
  separation(v: string) {
    return v === 'proposed_separate'
      ? 'Someone other than the author'
      : v === 'proposed_same_author'
        ? 'The author may review'
        : 'Not decided';
  }
  readonly when = dateTime;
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
    if (!e.room_id) return 'Center-wide';
    const r = this.value().inventory.rooms.find((r) => r.id === e.room_id);
    return r ? this.zone(r.zone_id) + ' / ' + r.name : 'Room label unavailable';
  }
}
