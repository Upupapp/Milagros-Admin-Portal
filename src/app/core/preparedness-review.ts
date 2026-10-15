import { Injectable, signal } from '@angular/core';
import { BARANGAYS } from './barangays';
import { Person, can, canOpenSub } from './access';

export interface ReadinessAction { id: string; title: string; owner: string; status: 'Unknown' | 'Open' | 'Complete'; evidence: string }
export interface BarangayAssessment {
  id: string; barangay: string; version: number; hazard: string; risk: string;
  source: string; date: string; method: string; validation: 'Draft' | 'Needs validation' | 'Validated';
  exposed: number | null; vulnerable: string; assets: string; capacity: number | null; capacitySource: string;
  gaps: string; actions: ReadinessAction[];
}
export function canReadAssessment(p: Person, a: BarangayAssessment): boolean {
  return canOpenSub(p, 'sakuna', 'barangay-preparedness') && can(p, 'sakuna', 'Barangay preparedness', 'View') && (p.superAdmin || p.scope === 'lgu' || p.scope.includes(a.barangay));
}
export function assessmentErrors(a: BarangayAssessment): string[] {
  const errors: string[] = [];
  for (const [label, value] of [['Exposed households', a.exposed], ['Centre capacity', a.capacity]] as const) if (value !== null && (!Number.isInteger(value) || value < 0)) errors.push(`${label} must be a whole number of zero or more, or left unknown.`);
  if (a.capacity !== null && !a.capacitySource.trim()) errors.push('Provide a source for centre capacity.');
  if (a.validation === 'Validated' && (!a.hazard.trim() || a.risk === 'Unassessed' || !a.source.trim() || !a.date || !a.method.trim())) errors.push('Validation requires hazard, assessed risk, evidence source, assessment date and method.');
  if (a.date && (!/^\d{4}-\d{2}-\d{2}$/.test(a.date) || Number.isNaN(Date.parse(a.date)) || new Date(a.date).toISOString().slice(0,10) !== a.date || a.date > new Date().toISOString().slice(0,10))) errors.push('Use a valid assessment date that is not in the future.');
  for (const action of a.actions) if (action.status === 'Complete' && (!action.owner.trim() || !action.evidence.trim())) errors.push(`${action.title}: completion requires an owner and evidence.`);
  return errors;
}
export function invalidateAssessment(before: BarangayAssessment, after: BarangayAssessment): void {
  const evidence = (a: BarangayAssessment) => JSON.stringify([a.hazard,a.risk,a.source,a.date,a.method,a.exposed,a.vulnerable,a.assets,a.capacity,a.capacitySource,a.gaps]);
  if (evidence(before) !== evidence(after)) {
    after.validation = 'Needs validation';
    after.actions.forEach(a => { if (a.status === 'Complete') a.status = 'Open'; });
  }
  for (const action of after.actions) {
    const old = before.actions.find(a => a.id === action.id);
    if (old && (old.owner !== action.owner || old.evidence !== action.evidence) && action.status === 'Complete') action.status = 'Open';
  }
}
/** Screen review fixtures only. No public hazard ranking or live capacity is asserted. */
@Injectable({providedIn:'root'})
export class PreparednessReviewStore {
  readonly records = signal<BarangayAssessment[]>(BARANGAYS.map((b,i) => ({
    id: `BRGY-EX-${i+1}`, barangay:b.name, version:1, hazard:'',risk:'Unassessed',source:'',date:'',method:'',validation:'Draft',exposed:null,vulnerable:'',assets:'',capacity:null,capacitySource:'',gaps:'',
    actions:[{id:`ACTION-EX-${i+1}`,title:'Review exposure and household assistance planning',owner:'',status:'Unknown',evidence:''}],
  })));
  save(next: BarangayAssessment, actor: Person): 'saved' | 'conflict' | 'denied' | 'invalid' {
    const current=this.records().find(a=>a.id===next.id);
    if (!current || !canReadAssessment(actor,current) || !can(actor,'sakuna','Barangay preparedness','Edit')) return 'denied';
    if (next.version!==current.version) return 'conflict';
    if (next.validation==='Validated' && !can(actor,'sakuna','Barangay preparedness','Publish')) return 'denied';
    if (assessmentErrors(next).length) return 'invalid';
    this.records.update(rows=>rows.map(a=>a.id===next.id?{...structuredClone(next),version:a.version+1}:a));
    return 'saved';
  }
}
