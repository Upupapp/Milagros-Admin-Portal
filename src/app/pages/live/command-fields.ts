import { Component, computed, input, output } from '@angular/core';
import { Icon } from '../../core/ui';
import { FormsModule } from '@angular/forms';
import { CommandCase, CommandClosure, CommandEvidence, CommandFields, CommandLocation } from '../../core/command-api';
import { completePoint, nearMilagros } from '../../core/centre-map';
import { CommandOriginal } from './command-original';
import { typeLabel } from '../../core/incident-register-api';
import { reliefLocalTime, reliefTimeFromPHT } from '../../core/relief-time';
import { dateTime } from '../../core/dates';
@Component({
  selector: 'app-command-fields',
  imports: [FormsModule, Icon],
  host: { '[class.split]': "part() !== 'all'" },
  // Redesign 2 (designer, 8 Dec 2026, board RD2-07b): the fields in rows, the location in its own box.
  // Round 5 board 38 B: the staff intake shows the report fields (part "report") and the location box (part "location") in two columns.
  template: `@if(part()!=='location'){<div class="fg g2"><label class="field">Type of incident<select [ngModel]="value().type" (ngModelChange)="set('type',$event)">@for(type of types;track type){<option [value]="type">{{typeWord(type)}}</option>}</select></label><label class="field">How urgent<select [ngModel]="value().reported_urgency" (ngModelChange)="set('reported_urgency',$event)">@if(value().reported_urgency==='unknown'){<option value="unknown" disabled>Choose how urgent</option>}@for(s of severities;track s){<option [value]="s">{{urgencyWord(s)}}</option>}</select></label></div><label class="field">Short title<span class="req-mark" aria-hidden="true">*</span><input maxlength="140" aria-required="true" [attr.aria-invalid]="missing().has('title')||null" placeholder="For example: Flooded road near the school" [ngModel]="value().title" (ngModelChange)="set('title',$event)" /></label><label class="field">What did they say?<span class="req-mark" aria-hidden="true">*</span><textarea maxlength="2000" aria-required="true" [attr.aria-invalid]="missing().has('description')||null" [ngModel]="value().description" (ngModelChange)="set('description',$event)"></textarea></label><div class="fg g2"><label class="field"><span class="lt">People <span class="hint">· blank if not known</span></span><input type="number" min="0" max="10000000" step="1" [ngModel]="value().people" (ngModelChange)="set('people',$event)" /></label><label class="field"><span class="lt">Households <span class="hint">· blank if not known</span></span><input type="number" min="0" max="10000000" step="1" [ngModel]="value().households" (ngModelChange)="set('households',$event)" /></label></div><!-- Owner (16 Dec 2026): rarely used, so folded: a family or household number the caller gave. --><details class="more" [open]="value().relation.kind!=='none'"><summary>They gave a family or household number</summary><div class="fg g3"><label class="field">Which<select [ngModel]="value().relation.kind" (ngModelChange)="relationKind($event)"><option value="none">None</option><option value="family">Family number</option><option value="household">Household number</option></select></label>@if(value().relation.kind!=='none'){<label class="field">The number<input maxlength="200" [ngModel]="value().relation.reported_id" (ngModelChange)="relation('reported_id',$event)" /></label><label class="field">Who gave it<input maxlength="1000" [ngModel]="value().relation.source" (ngModelChange)="relation('source',$event)" /></label>}</div></details>}@if(part()!=='report'){<fieldset class="locbox"><legend>@if(part()!=='all'){<app-icon name="pin" [size]="16" />}Where</legend><label class="field">Place or landmark<span class="req-mark" aria-hidden="true">*</span><input maxlength="1000" required aria-required="true" [attr.aria-invalid]="missing().has('place')||null" placeholder="For example: Purok 3, near the chapel" [ngModel]="value().location.description" (ngModelChange)="location('description',$event)" /></label><!-- Owner (16 Dec 2026): the phone-location fields are for a report sent from a phone; folded for staff. --><details class="more" [open]="value().location.mode!=='manual'"><summary>Add a map position (optional)</summary><div class="fg g3"><label class="field">Where the position came from<select [ngModel]="value().location.mode" (ngModelChange)="location('mode',$event)"><option value="manual">Told by the caller, not checked</option><option value="device_approximate">From their phone, approximate</option><option value="denied">Phone location was refused</option><option value="unavailable">Phone location not available</option></select></label><label class="field">Latitude<input type="number" min="-90" max="90" step="any" [ngModel]="value().location.lat" (ngModelChange)="location('lat',$event)" /></label><label class="field">Longitude<input type="number" min="-180" max="180" step="any" [ngModel]="value().location.lng" (ngModelChange)="location('lng',$event)" /></label>@if(value().location.mode==='device_approximate'){<label class="field">Accurate to (metres)<input type="number" min="0" step="any" [ngModel]="value().location.accuracy_m" (ngModelChange)="location('accuracy_m',$event)" /></label><label class="field">Seen at<input type="datetime-local" step="1" [ngModel]="localTime(value().location.observed_at||'')" (ngModelChange)="location('observed_at',time($event))" /></label>}</div>@if(positionNote();as warn){<p class="note warn" role="status">{{warn}}</p>}</details></fieldset>}`,
  styles: `:host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .fg { display: grid; gap: var(--s-3); }
    .g2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .g3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .fnote { font-size: var(--fs-xs); margin: 0; }
    .more summary { cursor: pointer; font-size: var(--fs-sm); color: var(--brand-700); }
    .more[open] summary { margin-bottom: var(--s-2); }
    .locbox { margin: 0; padding: var(--s-4); border: 0; border-radius: var(--r-lg); background: var(--brand-wash); display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .locbox legend { float: left; padding: 0; font-weight: 500; color: var(--ink); }
    .locbox legend + * { clear: both; }
    .locbox legend { display: inline-flex; align-items: center; gap: var(--s-2); color: var(--ink); }
    .locbox legend app-icon { color: var(--brand-700); }
    :host(.split) .locbox { padding: var(--s-3); border: 1px solid var(--line); }
    :host(.split) .g3 { grid-template-columns: minmax(0, 0.8fr) minmax(0, 0.8fr) minmax(0, 1.4fr); }
    :host(.split) .l1 { grid-template-columns: minmax(0, 2.4fr) minmax(0, 1fr) minmax(0, 1fr); }
    :host(.split) .l2 { grid-template-columns: minmax(0, 1.2fr) minmax(0, 0.8fr) minmax(0, 1.4fr); }
    @media (max-width: 700px) { .g2, .g3, :host(.split) .g3, :host(.split) .l1, :host(.split) .l2 { grid-template-columns: minmax(0, 1fr); } }`,
  styleUrls: ['../vulnerability.css', '../command.css'],
})
export class CommandFieldsEditor {
  readonly value = input.required<CommandFields>();
  readonly changed = output<CommandFields>();
  /** Which fields to draw: all of them (an incident's correction), the report fields only, or the location box only. */
  readonly part = input<'all' | 'report' | 'location'>('all');
  /** Boxes left empty after the form's button was pressed ('title', 'description', 'place'): shown in red. */
  readonly missing = input<ReadonlySet<string>>(new Set());
  readonly types = ['sos', 'rescue', 'flood', 'fire', 'landslide', 'medical', 'road', 'other'];
  /** Owner (16 Dec 2026): no "Not sure"; a report still saved as unknown shows "Choose how urgent". */
  readonly severities = ['critical', 'high', 'moderate', 'low'];
  readonly localTime = reliefLocalTime;
  readonly typeWord = typeLabel;
  readonly urgencyWord = (u: string) => urgencyWord(u);
  readonly time = (v: string) => reliefTimeFromPHT(v) || null;
  /**
   * Edge check J5 (25 Dec 2026): a position far from Milagros is pointed out, never refused: a relative may report from
   * another town. Latitude past 90 with a longitude that fits one means the two were typed in each other's box.
   */
  readonly positionNote = computed(() => {
    const { lat, lng } = this.value().location;
    if (lat === null || lng === null) return '';
    if (Math.abs(lat) > 90 && Math.abs(lng) <= 90)
      return 'Latitude and longitude look swapped. In Milagros, latitude is about 12 and longitude about 123.';
    return completePoint(lat, lng) && !nearMilagros(lat, lng)
      ? 'This position is outside Milagros. Check the numbers, or leave them if the report is about another place.'
      : '';
  });
  set<K extends keyof CommandFields>(key: K, value: CommandFields[K]) {
    this.changed.emit({ ...this.value(), [key]: value });
  }
  location<K extends keyof CommandLocation>(key: K, value: CommandLocation[K]) {
    this.set('location', { ...this.value().location, [key]: value });
  }
  relation(key: 'reported_id' | 'source', value: string) {
    this.set('relation', { ...this.value().relation, [key]: value });
  }
  relationKind(kind: CommandFields['relation']['kind']) {
    this.set('relation', kind === 'none' ? { kind, reported_id: '', source: '' } : { ...this.value().relation, kind });
  }
}

const URGENCY: Record<string, string> = { critical: 'Critical', high: 'High', moderate: 'Moderate', low: 'Low', unknown: 'Not sure' };
/** QA (1 Dec 2026): a reported urgency in one word everywhere (the app's "Not sure", never "Unknown" beside it). */
export function urgencyWord(u: string | null | undefined): string {
  return u ? (URGENCY[u] ?? u) : '';
}
const LOCATION: Record<string, string> = {
  manual: 'typed by the reporter, not confirmed',
  device_approximate: 'approximate phone location',
  denied: 'phone location refused',
  unavailable: 'phone location unavailable',
};
const OUTCOME: Record<string, string> = {
  resolved: 'Resolved',
  referred: 'Referred to another office',
  unable_to_complete: 'Could not be completed',
};
/** A proposed closure's outcome in words. */
export const outcomeWord = (o: string) => OUTCOME[o] ?? o;

/** DR-17 (Sakuna data review, 24 Dec 2026): "4 people · 1 household" on a queue row; '' when the report gives neither. */
export function queuePeople(f: Pick<CommandFields, 'people' | 'households'>): string {
  const n = (v: number | null, one: string, many: string) =>
    v === null || v === undefined ? '' : v.toLocaleString('en-PH') + ' ' + (v === 1 ? one : many);
  return [n(f.people, 'person', 'people'), n(f.households, 'household', 'households')].filter(Boolean).join(' · ');
}
/** The resident's tracking of a report, as both servers send it with each queue row. */
type Tracking = { public_updates?: CommandCase['public_updates'] | null };
/** When the team was sent that has posted nothing yet; a handover asked for meanwhile adds a later line of the same phase. */
function sentAt(c: Tracking): string | null {
  const all = c.public_updates ?? [];
  return all[all.map((u) => u.phase !== 'dispatched').lastIndexOf(true) + 1]?.occurred_at ?? null;
}
/** A length of time in the queue's words: "under a minute", "23 min", "1 h 20 min", "5 h", "2 days". */
export function howLong(minutes: number): string {
  const h = Math.floor(minutes / 60);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return minutes + ' min';
  if (h < 3 && minutes % 60) return `${h} h ${minutes % 60} min`;
  return h < 48 ? h + ' h' : Math.floor(h / 24) + ' days';
}
/**
 * DR-17: how long a report has waited for staff: since it came in while it waits for review, and since it was validated
 * while it waits for a team. "waiting 23 min", "waiting 1 h 20 min", "waiting 5 h", "waiting 2 days". CMD-3 (25 Dec 2026):
 * a team that was sent and has posted nothing shows too: "sent 40 min ago, no update yet". Null once it posted something.
 */
export function queueWaiting(
  c: { phase: string; created_at: string; triage?: { recorded_at?: string | null } | null } & Tracking,
  now: number = Date.now(),
): { text: string; minutes: number } | null {
  const sent = c.phase === 'dispatched',
    from =
      c.phase === 'received' ? c.created_at : c.phase === 'validated' ? (c.triage?.recorded_at ?? c.created_at) : sent ? sentAt(c) : null;
  const t = from ? Date.parse(from) : NaN;
  if (!Number.isFinite(t)) return null;
  const min = Math.max(0, Math.floor((now - t) / 60_000)),
    text = howLong(min);
  return { text: sent ? `sent ${text} ago, no update yet` : 'waiting ' + text, minutes: min };
}
/**
 * The team updates posted since the team was last sent, found as the server finds them: it tells the resident once per
 * dispatch that responders are on the way, and once that they arrived.
 */
export function sinceDispatch(c: Tracking): string[] {
  const all = c.public_updates ?? [];
  return all.slice(all.map((u) => u.phase).lastIndexOf('dispatched') + 1).flatMap((u) => u.kind ?? []);
}
const RELATION: Record<string, string> = { family: 'A family', household: 'A household' };
/** "1 photo or file", "3 photos or files", "None". */
export function filesCount(n: number): string {
  return n ? n + (n === 1 ? ' photo or file' : ' photos or files') : 'None';
}

/** QA-04 M7: a report's fields as staff read them, never as stored data. */
@Component({
  selector: 'app-command-fields-summary',
  template: `<dl class="kv intake-summary">
<div><dt>Type</dt><dd>{{type(value().type)}}</dd></div>
<div><dt>Title</dt><dd>{{value().title||'Not recorded'}}</dd></div>
<div><dt>Urgency</dt><dd>{{urgency(value().reported_urgency)}}</dd></div>
<div><dt>What was reported</dt><dd class="said">{{value().description||'Not recorded'}}</dd></div>
<div><dt>People · households</dt><dd>{{value().people??'not given'}} · {{value().households??'not given'}}</dd></div>
<div><dt>Location</dt><dd>{{value().location.description||'Not recorded'}} ({{place(value().location.mode)}})@if(value().location.lat!==null&&value().location.lng!==null){ · {{value().location.lat}}, {{value().location.lng}}}</dd></div>
@if(value().relation.kind!=='none'){<div><dt>Reported for</dt><dd>{{relation(value().relation.kind)}} · {{value().relation.reported_id||'no reference given'}}</dd></div>}
<div><dt>Photos or files</dt><dd>{{count(value().evidence_ids.length)}}</dd></div>
</dl>
@if(incident();as id){@for(e of files();track e.id){<app-command-original [incident]="id" [fileId]="e.id" [metadata]="e" [context]="context()" />}}`,
  imports: [CommandOriginal],
  // Edge check K3 (25 Dec 2026): what people wrote keeps its line breaks.
  styles: '.said { white-space: pre-line; overflow-wrap: anywhere; }',
  styleUrls: ['../vulnerability.css', '../command.css'],
})
export class CommandFieldsSummary {
  readonly value = input.required<CommandFields>();
  /**
   * E2E (10 Dec 2026): the incident and its kept files, so the photos and files the summary counts can be opened
   * (it said only "Photos or files: 1"). Without them the count stays as it was.
   */
  readonly incident = input<string | null>(null);
  readonly files = input<CommandEvidence[]>([]);
  readonly context = input('full report');
  count(n: number) {
    return filesCount(n);
  }
  type(t: string) {
    return typeLabel(t);
  }
  urgency(u: string) {
    return URGENCY[u] ?? u;
  }
  place(m: string) {
    return LOCATION[m] ?? m;
  }
  relation(k: string) {
    return RELATION[k] ?? k;
  }
}

/** QA-04 M7: the closure proposal under review, as readable fields. */
@Component({
  selector: 'app-command-closure-summary',
  template: `<dl class="kv intake-summary">
<div><dt>Outcome</dt><dd>{{outcome(value().outcome)}}</dd></div>
<div><dt>What was done</dt><dd class="said">{{value().summary||'Not recorded'}}</dd></div>
<div><dt>People helped</dt><dd>{{value().people??'Not recorded'}}</dd></div>
@if(value().exception){<div><dt>Why some proof is missing</dt><dd class="said">{{value().exception}}</dd></div>}
<div><dt>Handed to another office</dt><dd>{{value().handoff_required?'Yes':'No'}}@if(!value().handoff_required&&value().no_handoff_reason){ · {{value().no_handoff_reason}}}</dd></div>
@if(value().followup){<div><dt>Follow-up</dt><dd class="said">{{value().followup}}</dd></div>}
<div><dt>Files attached to the closure</dt><dd>{{count(value().evidence_ids.length)}}</dd></div>
<div><dt>Proposed</dt><dd>{{when(value().proposed_at)}}</dd></div>
</dl>`,
  // Edge check K3 (25 Dec 2026): what people wrote keeps its line breaks.
  styles: '.said { white-space: pre-line; overflow-wrap: anywhere; }',
  styleUrls: ['../vulnerability.css', '../command.css'],
})
export class CommandClosureSummary {
  readonly value = input.required<CommandClosure>();
  readonly when = dateTime;
  count(n: number) {
    return filesCount(n);
  }
  outcome(o: string) {
    return OUTCOME[o] ?? o;
  }
}
