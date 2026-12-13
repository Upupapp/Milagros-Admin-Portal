import { AssessmentFields, LiveAssessment, PreparednessBundle } from './preparedness-api';
import { plainKey } from './plain-words';

/**
 * The record's four steps. Owner (13 Dec 2026): the "Saved assessment" step and its "Jump to" list were dropped; the barangay
 * page's Preparedness profile card is the overview, and the record's status sits in the profile's header.
 */
export const PREPAREDNESS_STEPS = ['Evidence', 'Planning checks', 'Validate and publish', 'Audit history'];
/** The thirteen evidence fields in the three short parts of Record evidence (Form A). Household references are kept as they are. */
export const EVIDENCE_PARTS: { title: string; group: string; keys: (keyof AssessmentFields)[] }[] = [
  { title: 'Hazard and dates', group: 'Hazard', keys: ['hazard', 'risk', 'assessed_on', 'expires_on', 'method', 'source'] },
  { title: 'People and capacity', group: 'People', keys: ['exposed_households', 'vulnerable_groups', 'capacity', 'capacity_source'] },
  { title: 'Assets, sources and gaps', group: 'Assets', keys: ['assets', 'assets_source', 'gaps'] },
];
export const EVIDENCE_KEYS = EVIDENCE_PARTS.flatMap((p) => p.keys);

/** Whether a saved evidence field holds something (an unassessed category does not count). */
export function hasEvidence(a: LiveAssessment, k: keyof AssessmentFields) {
  const v = a[k];
  if (k === 'risk') return v !== 'unassessed';
  return Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined && v !== '';
}
export function evidenceCount(a: LiveAssessment) {
  return EVIDENCE_KEYS.filter((k) => hasEvidence(a, k)).length;
}
export function checksComplete(a: LiveAssessment) {
  return a.actions.filter((c) => c.status === 'complete').length;
}
/**
 * One line per step for the step bar and the barangay page's Preparedness profile card (owner, 13 Dec 2026). `events` is
 * the audit history's count as read ("20+" when more pages remain), or empty while unknown.
 */
export function stepValues(b: PreparednessBundle, events: string) {
  const a = b.assessment;
  return [
    evidenceCount(a) + ' of ' + EVIDENCE_KEYS.length + ' recorded',
    checksComplete(a) + ' of ' + a.actions.length + ' complete',
    a.publication ? 'Published' : plainKey(a.validation.state) + ', not published',
    events ? events + (events === '1' ? ' event' : ' events') : 'Field and publication changes',
  ];
}
