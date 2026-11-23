import { Component, computed, input } from '@angular/core';
import { ConfigSnapshot, ConfigEvidence } from '../core/centre-configuration';
@Component({
  selector: 'app-configuration-summary',
  template: `
@if(mode()==='snapshot'){
<dl><div><dt>Centre / profile dependency</dt><dd>{{snapshot().name}} · {{snapshot().id}} · profile revision {{snapshot().profile_revision}}</dd></div><div><dt>Configuration / dependency revision</dt><dd>{{snapshot().version}} / {{snapshot().dependency_revision}} · {{snapshot().review}}</dd></div><div><dt>Reported capacity</dt><dd>{{snapshot().reported_capacity??'Unknown'}} people · usable authority unavailable</dd></div></dl>
<h4>Room configuration in this snapshot</h4>@for(room of snapshot().rooms;track room.id){<section><p><strong>{{zone(room.zone_id)}} / {{room.name}}</strong> · {{room.archived?'Archived':'Proposed active'}}</p><p>Zone {{room.zone_id}} · room {{room.id}}</p><p>Proposed limit: {{room.people??'Unknown'}} people · reported accessibility {{room.accessible}}</p><p>Restrictions / out-of-service notes: {{room.restrictions||'Not recorded'}}</p></section>}@empty{<p>No rooms in this snapshot.</p>}
<h4>Draft policy in this snapshot</h4><dl><div><dt>Source / revision</dt><dd>{{snapshot().policy.source||'Unset'}} / {{snapshot().policy.revision||'Unset'}}</dd></div><div><dt>Proposed roles / separation</dt><dd>{{snapshot().policy.proposed_roles||'Unset'}} / {{snapshot().policy.separation}}</dd></div><div><dt>Proposed receiving office</dt><dd>{{snapshot().policy.receiving_office||'Unset'}} · unverified, no assignment</dd></div><div><dt>Rule proposals</dt><dd>{{snapshot().policy.requirements||'Unset'}}</dd></div><div><dt>Proposed effective / expiry</dt><dd>{{snapshot().policy.effective||'Unset'}} / {{snapshot().policy.expires||'Unset'}}</dd></div><div><dt>Actual approving policy</dt><dd>{{snapshot().policy.approver_policy}} · admission unavailable</dd></div></dl>
<h4>Evidence in this snapshot</h4>
}
@for(e of evidence();track e.id){<article><h3>{{e.subject}} · {{e.kind}}</h3><dl>
<div><dt>Applies to</dt><dd>{{scope(e)}} · evidence {{e.id}}</dd></div>
@if(e.kind==='capacity'){<div><dt>Proposed usable person limit</dt><dd>{{e.limit??'Unknown'}} {{e.unit}} · unverified, admission unavailable</dd></div>}
@if(e.kind==='service'){<div><dt>Reported service state</dt><dd>{{e.status}} · mandatory/advisory requirement Unset</dd></div>}
@if(e.kind==='assessment'){<div><dt>Claimed assessor</dt><dd>{{e.claimed_assessor||'Unspecified'}} · authorization {{e.authorization}}</dd></div><div><dt>Claimed qualification / authority source</dt><dd>{{e.qualification_source||'Unspecified'}} · unverified</dd></div>}
<div><dt>Proposed source / revision</dt><dd>{{e.source}} / {{e.source_revision}}</dd></div><div><dt>Finding / restrictions</dt><dd>{{e.finding}}</dd></div><div><dt>Proposed corrective action</dt><dd>{{e.action||'Not recorded'}}</dd></div><div><dt>Proposed effective / expiry</dt><dd>{{e.effective}} / {{e.expires}}</dd></div><div><dt>Proposed date applicability</dt><dd>{{period(e)}} · authority {{e.authorization}}</dd></div><div><dt>Actual exercise recorder</dt><dd>{{e.entered_by}} · distinct from claimed assessor</dd></div>
</dl></article>}@empty{<p>No {{kind()||'saved'}} evidence proposals in this snapshot. Readiness remains unverified.</p>}
`,
  styles: [
    `:host{display:block;min-width:0}article,section{border-top:1px solid #d8dee7;padding:var(--s-3) 0}dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s-4)}dl div{min-width:0}dt{font-weight:600}dd{margin:var(--s-1) 0;overflow-wrap:anywhere}p{overflow-wrap:anywhere}@media(max-width:736px){dl{grid-template-columns:minmax(0,1fr)}}`,
  ],
})
export class ConfigurationSummary {
  readonly snapshot = input.required<ConfigSnapshot>();
  readonly mode = input<'evidence' | 'snapshot'>('evidence');
  readonly kind = input('');
  readonly evidence = computed(() => this.snapshot().evidence.filter((e) => !this.kind() || e.kind === this.kind()));
  zone(id: string) {
    return this.snapshot().zones.find((z) => z.id === id)?.name ?? 'Unknown zone';
  }
  scope(e: ConfigEvidence) {
    const c = this.snapshot();
    if (!e.room_id) return 'Centre-wide: ' + c.name + ' · ' + c.id;
    const room = c.rooms.find((r) => r.id === e.room_id);
    return room
      ? this.zone(room.zone_id) + ' / ' + room.name + ' · zone ' + room.zone_id + ' · room ' + room.id
      : 'Room reference ' + e.room_id + ' · label unavailable';
  }
  period(e: ConfigEvidence) {
    const now = Date.now(),
      from = Date.parse(e.effective),
      until = Date.parse(e.expires);
    return !Number.isFinite(from) || !Number.isFinite(until)
      ? 'Dates unverified'
      : now < from
        ? 'Not yet within proposed period'
        : now >= until
          ? 'Proposed period expired'
          : 'Within proposed period only';
  }
}
