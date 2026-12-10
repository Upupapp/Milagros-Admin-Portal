/** Staff copy only. Wire values and authority decisions stay unchanged. */
const states: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Submitted for MDRRMO review',
  approved: 'Approved',
  changes_requested: 'Changes requested',
};
const actions: Record<string, string> = {
  material: 'Material saved',
  submit: 'Submitted for MDRRMO review',
  decision: 'Decision recorded',
  assignment: 'Assignment updated',
};
const reasons: Record<string, string> = {
  EXPLICIT_MDRRMO_APPROVAL_REQUIRED: 'MDRRMO approval required. Obtain designated MDRRMO approval for this exact material.',
  READINESS_BASIS_CHANGED:
    'The source or opening details changed. Compare the latest center details, review your kept input and send the current material again.',
  READINESS_MATERIAL_CONFLICT: 'The saved material changed. Compare the latest revision before saving again.',
  READINESS_NOT_APPLICABLE: 'Readiness cannot be confirmed. Resolve the source, room facts and opening reconciliation before submitting.',
  READINESS_ASSIGNMENT_REQUIRED: 'An explicit center assignment is required. Ask an authorized administrator to review the assignment.',
  READINESS_ACTUAL_ACTOR: 'Use your own authenticated staff account to record this command.',
  READINESS_PREPARER_CHANGED: 'The preparer’s authority changed. Review, save and submit a new material revision.',
  READINESS_SUBMISSION_CHANGED: 'The submission changed. Read and review the current exact submission before deciding.',
  READINESS_RESUBMISSION_REQUIRED: 'Edit and save the material, review the returned draft, then submit it explicitly.',
  READINESS_OPENING_EXISTS: 'An opening already exists. Review whether to preserve it or explicitly reconcile a new generation.',
  READINESS_OPENING_UNKNOWN: 'The opening has not been established. Review and source an explicit initial opening.',
  READINESS_EVIDENCE_REFERENCE: 'Select current evidence references and exact revisions from the center’s evidence list.',
  READINESS_DECLARATION_REQUIRED: 'Save and review sourced material before submitting a declaration.',
  READINESS_PRIVATE_REQUIRED: 'Private readiness access is required. Ask an authorized administrator to review your access.',
  SOURCE_NOT_EFFECTIVE: 'The source is not yet effective. Check the sourced start date before submitting.',
  SOURCE_ENDED: 'The source period has ended. Review and save current sourced material before resubmitting.',
  DUPLICATE_EVIDENCE: 'Evidence is selected more than once. Review the selected references.',
  EVIDENCE_NOT_CURRENT: 'Selected evidence is no longer current. Review its revision and source bindings.',
  EVIDENCE_BINDING_CHANGED: 'Evidence source bindings changed. Review the current evidence before resubmitting.',
  EVIDENCE_ENDED: 'The evidence period has ended. Select current sourced evidence.',
  EVIDENCE_NOT_EFFECTIVE: 'The evidence is not yet effective. Check its sourced start date.',
  EVIDENCE_WITHDRAWN: 'The evidence was withdrawn. Select current evidence before resubmitting.',
  CENTRE_FACTS_UNKNOWN_OR_NOT_READY: 'Center readiness or its person limit is unknown or not ready. Complete the sourced center facts.',
  OPENING_NOT_FULLY_RECONCILED:
    'Opening reconciliation is incomplete. Review all people and reservations, resolve overlap and source the remaining counts.',
  ACTIVE_ROOM_REQUIRED: 'An active configured room is required. Review the center configuration.',
  ROOM_SET_CHANGED: 'The configured rooms changed. Compare the latest details and review every current room.',
  CENTRE_OVER_CAPACITY: 'Present and reserved people exceed the center limit. Resolve the counts or source a valid limit.',
  ROOM_OVER_CAPACITY: 'Present and reserved people exceed a room limit. Review the affected room and reconcile its counts.',
  ROOM_FACTS_UNKNOWN_OR_NOT_READY: 'Room readiness, capacity or support facts are incomplete or not ready. Review every room.',
  PERSON_NEEDS_UNKNOWN: 'A person’s needs are unknown. Update their needs before approval.',
  PERSON_SUPPORT_UNAVAILABLE: 'A room cannot support a person’s recorded needs. Review the person and room support facts.',
  APPROVED_MATERIAL_CHANGED:
    'Approved material or its source changed. Save, review and submit a new material revision for MDRRMO approval.',
  OPENING_GENERATION_CHANGED: 'The approved opening changed. Review the current opening and obtain approval for the matching generation.',
  CANONICAL_COUNTER_RECONCILIATION_REQUIRED:
    'The people or reservations do not match the opening count. Match the records and review the opening again.',
  READINESS_CONFIGURATION_REQUIRED: 'A current center configuration is required before readiness can be declared.',
  READINESS_IDENTITY_CHANGED: 'The family records changed. Check the current people before reviewing the opening.',
  READINESS_INDEX_INCOMPLETE:
    'The opening records are incomplete. Ask an authorized administrator to match them. Missing counts are not treated as zero.',
  READINESS_INDEX_INCONSISTENT: 'The opening records disagree. Match the records before you continue.',
  READINESS_LOCAL_LIMIT: 'The current scope exceeds the supported local limit. Narrow the scope; incomplete counts cannot be used.',
  READINESS_MANAGED_REQUIRED: 'A managed center profile is required before readiness can be declared.',
  READINESS_MEMBER_SCOPE: 'Current access cannot cover the complete member scope. Ask an authorized administrator to review access.',
  READINESS_OVERLAP: 'Some people are both present and reserved. Fix the duplicates before approval.',
  READINESS_PROJECTION_MISMATCH: 'Member room placements disagree. Match the records before approval.',
  READINESS_ROOM_UNAVAILABLE: 'A referenced room is missing or inactive. Review the current room configuration.',
  READINESS_SOURCE_CHANGED: 'The source changed. Compare the latest details, review and send the current material again.',
  READINESS_SYNTHETIC_SOURCE: 'This source cannot establish normal readiness. Use normal, sourced records.',
};
export function readinessStateLabel(value?: string | null): string {
  return value ? (states[value] ?? 'Status unavailable') : 'No declaration';
}
export function readinessActionLabel(value: string): string {
  return actions[value] ?? 'History entry';
}
/**
 * A reason read against the declaration's state, so it says what comes next from where it stands (E2E 10 Dec 2026:
 * after submitting, the page still asked to save and submit a new revision). Saving material keeps the earlier
 * decision on record, so the server still reports APPROVED_MATERIAL_CHANGED for a new draft or submission.
 */
export function readinessReasonLabel(code: string, state?: string): string {
  if (code === 'EXPLICIT_MDRRMO_APPROVAL_REQUIRED' && state === 'changes_requested')
    return 'MDRRMO requested changes. Edit and save the material, review the returned draft, then resubmit for approval.';
  if (code === 'EXPLICIT_MDRRMO_APPROVAL_REQUIRED' && state === 'submitted') return 'Submitted. Waiting for the MDRRMO decision.';
  if (code === 'EXPLICIT_MDRRMO_APPROVAL_REQUIRED' && state === 'draft')
    return 'The saved draft is not submitted yet. Review it, then submit it for MDRRMO approval.';
  if (code === 'APPROVED_MATERIAL_CHANGED' && (state === 'draft' || state === 'submitted'))
    return 'The earlier approval no longer applies: newer material was saved.';
  return reasons[code] ?? 'Readiness could not be confirmed. Review the source and current center details before you continue.';
}
