/**
 * Plain words for the server's audit log (`GET /staff/audit-log`). The server records a dotted action key
 * ("staff_user.grants.update") and a record type ("staff_user"); staff see a short sentence instead. Keys made at
 * run time on the server (`command.${kind}`) fall back to a verb + record-type sentence, then to the key in words.
 */

/** One row of `GET /staff/audit-log`, newest first. */
export interface AuditEntry {
  id: string;
  at: string;
  actor_user_id: string | null;
  actor_person_id: string | null;
  actor_name: string | null;
  viewing_as_person_id: string | null;
  viewing_as_name: string | null;
  actor_label: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  request_id: string | null;
}

/** Record types, as staff call them. */
export const AUDIT_RECORDS: Readonly<Record<string, string>> = {
  advisory: 'Advisory',
  alert_advisory: 'Alert',
  alert_community: 'Alert community',
  alert_membership: 'Alert community members',
  access_catalogue: 'Permission list',
  barangay: 'Barangay',
  barangay_update: 'Barangay update',
  centre_profile: 'Evacuation center profile',
  centre_readiness: 'Center readiness',
  command_incident: 'Incident',
  command_office_access: 'Command office access',
  command_resource: 'Response resource',
  coordination_contact: 'Hotline contact',
  damage_assessment: 'Damage assessment',
  damage_event: 'Damage event',
  disaster: 'Disaster',
  duplicate_candidate: 'Possible duplicate',
  evacuation_access: 'Evacuation access',
  evacuation_centre: 'Evacuation center',
  evacuation_family: 'Evacuee family',
  event: 'Event',
  family: 'Family',
  family_vulnerability: 'Family vulnerability',
  file: 'File',
  hotline: 'Hotline',
  household: 'Household',
  import: 'Import',
  incident: 'Incident report',
  payment: 'Payment',
  post: 'News post',
  preparedness_assessment: 'Preparedness assessment',
  privacy_request: 'Privacy request',
  problem_report: 'Problem report',
  readiness_assignment: 'Readiness assignment',
  relief_access: 'Relief office access',
  relief_cycle: 'Relief cycle',
  relief_intake: 'Relief request',
  relief_intake_assignment: 'Relief review assignment',
  relief_item: 'Relief item',
  relief_lot: 'Stock batch',
  relief_rule: 'Relief rule',
  relief_operation: 'Relief hand-out record',
  relief_distribution_reference: 'Relief QR code',
  relief_request: 'Relief request',
  relief_warehouse: 'Warehouse',
  request: 'Service request',
  request_chat: 'Request chat',
  resident: 'Resident',
  resident_id: 'Resident ID',
  signature: 'Signature',
  staff_profile: 'Staff profile',
  staff_user: 'Staff account',
  system_setting: 'Setting',
  verification_submission: 'Verification',
};

/** Sentences for actions whose verb alone would mislead or read oddly. */
const EXACT: Readonly<Record<string, string>> = {
  'staff_user.grants.update': 'Changed what a staff member can open and do',
  'staff_user.role.apply': 'Applied a role to a staff account',
  'view_as.start': 'Started viewing the portal as another staff member',
  'verification.approve': 'Approved a resident’s verification',
  'verification.revoke': 'Took back a resident’s verification',
  'verification.request_info': 'Asked a resident for more details',
  'verification_submission.submit': 'Resident sent their ID for verification',
  'verification_submission.respond': 'Resident answered a verification question',
  'resident.register': 'Resident signed up in the app',
  'resident.create': 'Added a resident',
  'resident.profile_update': 'Updated a resident’s profile',
  'command_incident.report': 'Resident reported an incident in the app',
  'command.intake': 'Recorded an incident from a call or walk-in',
  'command.verify': 'Checked and validated an incident',
  'command.dispatch': 'Sent responders to an incident',
  'command.response': 'Added a responder update',
  'command.closure': 'Asked to close an incident',
  'command.review': 'Reviewed an incident closure',
  'command.chat_message': 'Sent a message on an incident',
  'relief_intake.create': 'Resident started a relief request',
  'relief_intake.submit': 'Resident sent a relief request',
  'relief_intake.start_assessment': 'Started reviewing a relief request',
  'relief_intake.assign': 'Changed who reviews relief requests',
  'relief_rules.save_draft': 'Saved a relief rule draft',
  'relief_rules.publish': 'Published a relief rule',
  'relief.stock_opening': 'Recorded a batch’s starting count',
  'relief.stock_receive': 'Received relief stock',
  'relief.stock_adjustment': 'Corrected a stock count',
  'relief.lot_reference': 'Added a stock batch',
  'relief.cycle_reference': 'Saved a relief cycle',
  'relief.item_reference': 'Saved a relief item',
  'relief.warehouse_reference': 'Saved a warehouse',
  'relief.assign_scope': 'Changed a staff member’s relief offices',
  'relief_qr.generate': 'Resident made a relief QR code',
  'relief_qr.resolve': 'Looked up a relief QR code',
  'relief_physical.reserve': 'Reserved relief stock for a family',
  'relief_physical.release': 'Recorded relief leaving the warehouse',
  'relief_physical.deliver': 'Recorded a relief delivery',
  'relief_physical.receive': 'Recorded relief received by a family',
  'relief_physical.expire': 'Returned stock from an expired reservation',
  'relief_physical.cancel': 'Cancelled approved relief',
  'relief.warehouse_reference_edit': 'Edited a warehouse',
  'relief.item_reference_edit': 'Edited a relief item',
  'relief.cycle_reference_edit': 'Edited a relief cycle',
  'relief.lot_reference_edit': 'Edited a stock batch',
  'relief.office_reference_edit': 'Edited a relief office',
  'request.walk_in': 'Recorded a walk-in request',
  'request.claim': 'Released a request to the resident',
  'request.payment': 'Recorded a payment',
  'request.fee': 'Set a request fee',
  'request.transition': 'Moved a request to its next status',
  'problem_report.reply': 'Replied to a problem report',
  'problem_report.close': 'Closed a problem report',
  'file.upload': 'Uploaded a file',
  'file.url_issue': 'Opened a file',
  'alert.notices_retired': 'Retired old alert notices',
  'access.retired_subs.normalise': 'Tidied old permission entries',
};

/** Last part of the action key → past-tense verb. */
const VERBS: Readonly<Record<string, string>> = {
  create: 'Added',
  update: 'Updated',
  edit: 'Edited',
  delete: 'Deleted',
  remove: 'Removed',
  publish: 'Published',
  approve: 'Approved',
  review: 'Reviewed',
  withdraw: 'Withdrew',
  revoke: 'Took back',
  submit: 'Submitted',
  reply: 'Replied to',
  close: 'Closed',
  decide: 'Decided on',
  share: 'Shared',
  export: 'Exported',
  import: 'Imported',
  issue: 'Issued',
  reissue: 'Reissued',
  save: 'Saved',
  save_draft: 'Saved a draft of',
  schedule: 'Scheduled',
  set: 'Set',
  followup: 'Followed up on',
  arrive: 'Recorded the arrival of',
  checkout: 'Recorded the check-out of',
};

const words = (key: string) => key.replace(/[._]+/g, ' ').trim();
const article = (thing: string) => (/^[aeiou]/.test(thing) ? 'an ' : 'a ') + thing;
const sentence = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** The record type in words; an unknown type reads as its key in words. */
export function recordLabel(entity: string): string {
  return AUDIT_RECORDS[entity] ?? sentence(words(entity));
}

/** True when the entry only records that someone looked at something (a list, a record, a file). */
export function isView(action: string): boolean {
  const last = action.split('.').pop() ?? '';
  return /(^|_)(list|read|reads|lookup)$/.test(last) || last === 'url_issue';
}

/** The action as one short sentence. */
export function actionLabel(action: string, entity: string): string {
  const exact = EXACT[action];
  if (exact) return exact;
  const last = action.split('.').pop() ?? '';
  const thing = recordLabel(entity).toLowerCase();
  if (isView(action)) return last.endsWith('list') ? 'Viewed the ' + thing + ' list' : 'Opened ' + article(thing);
  const verb = VERBS[last];
  if (verb) return verb + ' ' + article(thing);
  return sentence(words(action));
}

/** Who did it, naming the person whose access they used while viewing as someone else. */
export function actorLabel(e: AuditEntry): string {
  const who = e.actor_name || e.actor_label || 'System';
  return e.viewing_as_name ? who + ', viewing as ' + e.viewing_as_name : who;
}
