import { can, canOpenSub, type Person } from './access';
import { fieldsSaid, listed } from './audit-fields';
import { manilaDay } from './dates';
import { canReadDisasters } from './disasters-api';
import { peso } from './money';
import { DOMAINS } from './office-access-api';
/**
 * Plain words for the server's audit log (`GET /staff/audit-log`). The server records a dotted action key
 * ("staff_user.grants.update") and a record type ("staff_user"); staff see a short sentence instead. Every action the
 * server knows has its words here (`audit-labels.spec.ts` holds the server's list); one it adds later falls back to a
 * verb + record-type sentence, then to the key in words.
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
  /** What the record was before and after the change (staff accounts carry the person's name and role). */
  before?: unknown;
  after?: unknown;
  /**
   * Backend 1f26626 (19 Dec 2026), on a role or staff account entry only: true when that role or account no longer
   * exists, false while it does. Absent from an older server, and then the portal works it out as before.
   */
  entity_deleted?: boolean;
  /**
   * The fields below come from the server of 26 Dec 2026 on (`filters` in its answer says so); an older one leaves them
   * out, and then the entry itself says what it can.
   */
  /** The role the person had when they did it. */
  actor_role?: string | null;
  /** The record staff would open for this entry, with its number or public name (never a resident's name). */
  record?: AuditRef | null;
  /** The resident the record belongs to. */
  resident?: { id: string; number: string } | null;
  /** The names of the fields that changed, also of the private ones, never their values. */
  changed?: string[] | null;
}
export interface AuditRef {
  entity: string;
  id: string;
  label: string | null;
  exists: boolean;
  /** A request's section, which its page's address needs. */
  tab?: 'dokyu' | 'tulong';
}

/** Record types, as staff call them: the names on the pages themselves, in the groups of the Record box, the everyday ones first. */
export const AUDIT_RECORD_GROUPS: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  [
    'Residents',
    {
      resident: 'Resident',
      resident_user: 'Resident',
      household: 'Household',
      family: 'Family',
      family_vulnerability: 'Vulnerability record',
      verification_submission: 'Verification',
      duplicate_candidate: 'Possible duplicate',
      resident_id: 'Resident ID',
      id_scan: 'Resident ID scan',
      wallet_id: 'Government ID',
      signature: 'Signature',
      master_file: 'Master File document',
      file: 'File',
      barangay_update: 'Barangay update',
      import: 'Import',
      registry_export: 'Registry download',
      registry_report: 'Registry report',
    },
  ],
  [
    'Requests, services and payments',
    {
      request: 'Request',
      request_chat: 'Request chat',
      service: 'Service',
      tulong_programme: 'Program budget',
      payment: 'Payment',
      reconciliation: 'Day of payments',
    },
  ],
  [
    'Relief',
    {
      relief_intake: 'Relief request',
      relief_operation: 'Relief hand-out',
      relief_distribution_reference: 'Relief QR code',
      relief_cycle: 'Relief operation',
      relief_list: 'Relief list',
      relief_list_family: 'Family on a relief list',
      relief_rule: 'Relief allowance',
      relief_lot: 'Stock batch',
      relief_item: 'Relief item',
      relief_warehouse: 'Warehouse',
      relief_request: 'Relief request draft',
    },
  ],
  [
    'Evacuation centers and evacuees',
    {
      evacuation_centre: 'Evacuation center',
      centre_profile: 'Center profile',
      centre_readiness: 'Center readiness',
      readiness_assignment: 'Center readiness assignment',
      centre_team: 'Center team',
      centre_configuration: 'Center setup',
      centre_review: 'Center review',
      centre_original_intent: 'Center file',
      centre_import: 'Center import',
      evacuation_family: 'Evacuee family',
      evacuation_assistance: 'Help given to an evacuee family',
      evacuation_planning_source: 'Evacuation planning',
    },
  ],
  [
    'Disasters, incidents and advisories',
    {
      disaster: 'Disaster',
      damage_event: 'Disaster',
      casualty: 'Dead, injured or missing person',
      casualty_list: 'List of dead, injured and missing',
      command_incident: 'Incident',
      command_resource: 'Response resource',
      incident: 'Older incident report',
      damage_assessment: 'Damage assessment',
      preparedness_assessment: 'Preparedness assessment',
      disaster_sitrep: 'SitRep',
      disaster_report: 'Disaster report',
      report_improvement: 'Improvement',
      sakuna_export: 'Sakuna download',
      alert_advisory: 'Advisory',
      alert_community: 'Advisory audience',
      alert_membership: 'Person in an advisory audience',
      advisory: 'Older advisory',
      coordination_contact: 'Emergency contact',
      hotline: 'Hotline',
    },
  ],
  [
    'Balita, app content and city pages',
    {
      post: 'Balita post',
      post_category: 'Category',
      post_comment: 'Comment',
      event: 'Event',
      balita_export: 'Balita report',
      app_content: 'App content',
      directory_office: 'Directory office',
      official: 'Elected official',
      barangay: 'Barangay',
      barangay_hall: 'Barangay hall',
      office_hours: 'Office hours',
      faq: 'FAQ question',
    },
  ],
  [
    'Staff accounts and access',
    {
      staff_user: 'Staff account',
      role: 'Role',
      coordination_access: 'Emergency contacts a person can see',
      relief_intake_assignment: 'Relief reviews',
      alert_office_access: 'Offices for Advisories & alerts',
      command_office_access: 'Offices for Incident reports',
      damage_office_access: 'Offices for Damage & needs',
      evacuation_access: 'Offices for Evacuees',
      evacuation_office_access: 'Offices for Evacuees',
      relief_access: 'Offices for Relief & logistics',
      report_office_access: 'Offices for Reports',
      access_catalogue: 'Permission list',
    },
  ],
  [
    'Messages, privacy and settings',
    {
      broadcast: 'Broadcast',
      delivery_log: 'Delivery log',
      notification_template: 'Notification template',
      staff_notice: 'Staff announcement',
      chat_settings: 'Chat settings',
      chat_quick_reply: 'Quick reply',
      problem_report: 'Problem report',
      privacy_request: 'Privacy request',
      privacy_settings: 'Privacy request settings',
      id_template: 'ID card template',
      system_setting: 'Setting',
      retention_sweep: 'Daily clean-up',
      overview_export: 'Overview download',
      staff_export: 'Export',
    },
  ],
];
/** Every record type and its name. */
export const AUDIT_RECORDS: Readonly<Record<string, string>> = Object.fromEntries(
  AUDIT_RECORD_GROUPS.flatMap(([, records]) => Object.entries(records)),
);

/** Sentences for the actions whose key and record type alone would read as a code, or would say something untrue. */
const EXACT: Readonly<Record<string, string>> = {
  // Staff and access
  'staff_user.grants.update': 'Changed what a staff member can open and do',
  'staff_user.grants.ruling': 'Gave a staff member the access that now comes with their role',
  'staff_user.role.apply': 'Applied a role to a staff account',
  'staff_user.password_change': 'Changed their own password',
  'staff_user.password_link': 'Emailed a staff member a link to choose a password',
  'staff_user.password_set': 'Chose their password with the link',
  'staff_user.one_time_password': 'Gave a staff member a one-time password',
  'resident.password_reset': 'Changed a forgotten password',
  'role.ruling': 'Added access to a role',
  'role.reset': 'Put a role back to how it came',
  'coordination.scope_assign.ruling': 'Set which emergency contacts a staff member can see, as now comes with their role',
  'view_as.start': 'Started viewing the portal as another staff member',
  'access.retired_subs.normalise': 'Tidied old permission entries',
  'access.reset': 'Put the sample staff back to their starting access',
  'coordination.catalogue_read': 'Opened the permission list of the emergency contacts',
  'coordination.scope_read': 'Checked which emergency contacts staff can see',
  // Residents
  'resident.register': 'Resident signed up in the app',
  'resident.create': 'Added a resident',
  'resident.update': 'Changed a resident’s details',
  'resident.profile_update': 'Resident changed their profile in the app',
  'resident.mobile_change': 'Resident changed their mobile number',
  'resident.mobile_remove': 'Removed a resident’s mobile number',
  'resident.photo_set': 'Resident changed their photo',
  'resident.photo_remove': 'Resident removed their photo',
  'resident.transfer': 'Moved a resident to another barangay',
  'resident.search': 'Searched the residents and requests',
  'resident.requests_read': 'Opened the requests of a resident',
  'resident.registry_list': 'Viewed the resident registry list',
  'resident.privacy_search': 'Searched residents for a privacy request',
  'household.member_add': 'Added a household member',
  'household.member_update': 'Changed a household member',
  'household.member_remove': 'Removed a household member',
  'household.combine': 'Combined two households',
  'household.combine_view': 'Looked at two households before combining them',
  'household.applications_read': 'Opened the requests of a household',
  'vulnerability.update': 'Changed a family’s vulnerability record',
  'vulnerability.read': 'Opened a family’s vulnerability record',
  'vulnerability.history_read': 'Opened the history of a family’s vulnerability record',
  'family_vulnerability.update': 'Resident changed their family’s needs in the app',
  'verification.approve': 'Approved a resident’s verification',
  'verification.reject': 'Rejected a resident’s verification',
  'verification.revoke': 'Took back a resident’s verification',
  'verification.request_info': 'Asked a resident for more details',
  'verification_submission.submit': 'Resident sent their ID for verification',
  'verification_submission.respond': 'Resident answered a verification question',
  'duplicate.settle': 'Settled a possible duplicate',
  'duplicate.reopen': 'Reopened a possible duplicate',
  'duplicate_candidate.answer': 'Resident answered about a possible duplicate',
  'resident_id.issue': 'Issued a Resident ID',
  'resident_id.reissue': 'Reissued a Resident ID',
  'resident_id.suspend': 'Suspended a Resident ID',
  'resident_id.reinstate': 'Put a Resident ID back in use',
  'resident_id.scan': 'Checked a Resident ID',
  'signature.set': 'Resident saved their signature',
  'signature.remove': 'Resident removed their signature',
  'master_file.add': 'Resident added a document to their Master File',
  'master_file.remove': 'Resident removed a document from their Master File',
  'wallet_id.add': 'Resident added a government ID to their wallet',
  'wallet_id.update': 'Resident changed a government ID in their wallet',
  'wallet_id.remove': 'Resident removed a government ID from their wallet',
  'wallet_id.type_holders_read': 'Opened the list of residents with one type of government ID',
  'file.upload': 'Uploaded a file',
  'file.url_issue': 'Opened a file',
  'barangay_update.submit': 'Sent a barangay update for approval',
  'barangay_update.decide': 'Decided on a barangay update',
  'barangay_update.people_list': 'Looked up people for a barangay update',
  'barangay_update.families_list': 'Looked up families for a barangay update',
  'barangay_update.proof_read': 'Opened the proof of a barangay update',
  'import.start': 'Started an import',
  'import.rows': 'Added rows to an import',
  'import.finish': 'Finished an import',
  'import.undo': 'Undid an import',
  'import.rows_read': 'Opened the rows of an import',
  'import.rows_download': 'Downloaded the rows of an import',
  'registry.export': 'Downloaded a list from the resident registry',
  'registry.report': 'Downloaded a registry report',
  // Requests, services, payments
  'request.create': 'Resident sent a request',
  'request.withdraw': 'Resident cancelled their request',
  'request.appeal': 'Resident appealed a rejected request',
  'request.requirement_replace': 'Resident replaced a document on their request',
  'request.details_correct': 'Resident corrected the details of their request',
  'request.resubmit': 'Resident sent their request again',
  'request.walk_in': 'Recorded a walk-in request',
  'request.link_resident': 'Linked an imported request to a resident',
  'request.claim': 'Started working on a request',
  'request.unclaim': 'Stopped working on a request',
  'request.transition': 'Changed the status of a request',
  'request.requirement': 'Marked which requirements of a request were received',
  'request.fee': 'Set a request fee',
  'request.payment': 'Recorded a payment',
  'request.claim_code_reissue': 'Gave a request a new claim code',
  'request.chat_message': 'Sent a chat message on a request',
  'request.chat_read': 'Opened the chat of a request',
  'request.pickup_list': 'Viewed the release and pickup list',
  'request.payout_list': 'Viewed the payout list',
  'request_chat.list': 'Looked at the request chats',
  'chat.settings': 'Changed the chat settings',
  'service.pause': 'Paused a service',
  'service.resume': 'Resumed a service',
  'service.restore': 'Restored a service',
  'service.copy': 'Copied a service into a new draft',
  'service.mark_sample': 'Marked a service’s fee and time as samples',
  'service.fill_description': 'Description filled in from the app',
  'service.processing_days_set': 'Set how many days a service should take',
  'program.window': 'Changed when a program takes applications',
  'service.window_close': 'Closed a program: its last day has passed',
  'tulong.budget_set': 'Set a program’s budget',
  'tulong.budget_removed': 'Removed a program’s budget',
  'payment.mark_paid': 'Marked a payment paid',
  'payment.refund': 'Refunded a payment',
  'payment.reconcile': 'Reconciled a day of payments',
  'payment.reconcile_note': 'Added a note to a reconciled payment',
  // Disasters, reports
  'disaster.create': 'Added a disaster',
  'damage.event_create': 'Added a disaster',
  'disaster.update': 'Changed a disaster',
  'disaster.affected_export': 'Downloaded a disaster’s list of affected families',
  'disaster.evacuee_records_read': 'Opened the evacuee list of a disaster',
  'disaster.sitrep': 'Made a SitRep',
  'disaster.casualties_read': 'Opened the list of dead, injured and missing people',
  'casualty.history_read': 'Looked at the history of a dead, injured or missing person’s entry',
  'casualty.record': 'Added a dead, injured or missing person',
  'casualty.change': 'Corrected a dead, injured or missing person’s entry',
  'casualty.confirm': 'Checked a dead, injured or missing person',
  'casualty.return': 'Returned a dead, injured or missing person’s entry to be corrected',
  'casualty.found_alive': 'Marked a missing person as found alive',
  'casualty.mistake': 'Took a person recorded by mistake off the list of dead, injured and missing',
  'casualty.list_approve': 'Approved the list of dead, injured and missing',
  'sitrep.schedule': 'Changed how often SitReps are due',
  'report.generate': 'Made a disaster report',
  'report.export': 'Downloaded a disaster report',
  'report.improvement_create': 'Added an improvement after a disaster',
  'report.improvement_save': 'Changed an improvement after a disaster',
  'report.improvement_close': 'Closed an improvement after a disaster',
  'sakuna.export': 'Downloaded a Sakuna list',
  'overview.export': 'Downloaded an overview',
  'overview.export_refused': 'The download of an overview was refused',
  'export.create': 'Made an export',
  // Advisories
  'alert.create': 'Wrote an advisory draft',
  'alert.adopt': 'Brought in an older advisory',
  'alert.supersede': 'Replaced an advisory with a newer one',
  'alert.outreach': 'Recorded outreach for an advisory',
  'alert.followup': 'Added a follow-up to an advisory',
  'alert.complete_followup': 'Marked the follow-up of an advisory done',
  'alert.publication_recorded': 'Saved who had received an earlier advisory',
  'alert.notices_retired': 'Took down the notices of an ended advisory',
  'alert.community': 'Saved an advisory audience',
  'alert.membership': 'Changed who is in an advisory audience',
  'alert_community.members_read': 'Opened the people of an advisory audience',
  'alert_community.candidates_read': 'Looked for people for an advisory audience',
  'resident_user.alert_target_read': 'Opened a resident to send them an advisory',
  'settings.advisory_push.update': 'Changed whether advisories also go out as phone alerts',
  // Incidents
  'command_incident.report': 'Resident reported an incident in the app',
  'incident.report': 'Resident reported an incident in the app',
  'incident.transition': 'Changed the status of an incident report',
  'incident.register_list': 'Viewed the incident report list',
  'incident.photo_read': 'Opened the photo of an incident report',
  'command.intake': 'Recorded an incident from a call or walk-in',
  'command.edit': 'Corrected an incident',
  'command.link': 'Changed the disaster an incident belongs to',
  'command.verify': 'Checked an incident',
  'command.dispatch': 'Sent responders to an incident',
  'command.cancel': 'Cancelled the dispatch for an incident',
  'command.response': 'Added a responder update',
  'command.closure': 'Asked to close an incident',
  'command.review': 'Decided on closing an incident',
  'command.admission': 'Confirmed the center admission for an incident',
  'command.handoff_request': 'Asked for the hand over of an incident',
  'command.handoff_ack': 'Confirmed the hand over of an incident',
  'command.legacy_adopt': 'Brought in an older incident report',
  'command.chat_message': 'Sent a message on an incident',
  'command.reporter_read': 'Opened who reported an incident',
  'command.resource_create': 'Added a response resource',
  'command.resource_save': 'Changed a response resource',
  'command.resource_check': 'Recorded the readiness of a response resource',
  'command_incident.chat_read': 'Opened the messages of an incident',
  'command_incident.admission_read': 'Opened the center admission of an incident',
  // Evacuation centers
  'centre_configuration.create': 'Started the setup of a center',
  'centre_configuration.inventory': 'Saved the rooms and zones of a center',
  'centre_configuration.policy': 'Saved the draft approval rules of a center',
  'centre_configuration.evidence': 'Saved the capacity evidence of a center',
  'centre_configuration.submit': 'Sent the setup of a center for review',
  'centre_configuration.withdraw': 'Took the setup of a center back from review',
  'centre_configuration.rebind': 'Matched the setup of a center to its latest profile',
  'centre_configuration.original_attach': 'Attached a file to the evidence of a center',
  'centre_configuration.original_unlink': 'Took a file off the evidence of a center',
  'centre_original.reserve': 'Started uploading a file for a center',
  'centre_original.cancel_fence': 'Cancelled the upload of a file for a center',
  'centre_original.commit': 'Finished uploading a file for a center',
  'centre_review.provenance': 'Saved where the review of a center comes from',
  'centre_review.prepare': 'Prepared the review of a center',
  'centre_review.recapture': 'Read the details again for the review of a center',
  'centre_review.submit': 'Sent in the review of a center',
  'centre_review.decide': 'Decided on the review of a center',
  'centre_review.revoke': 'Took back a decision on a center',
  'centre_review.invalidate': 'Marked the review of a center out of date',
  'centre_review.terminal_fence': 'Closed an unfinished step in the review of a center',
  'centre_import.skip': 'Skipped a row of a center import',
  'centre_import.failed': 'A row of a center import could not be saved',
  'centre_import.results_read': 'Opened the results of a center import',
  'centre_profile.create': 'Added a center',
  'centre_profile.adopt': 'Took over the profile of a center',
  'centre_profile.edit': 'Changed the profile of a center',
  'centre_profile.status': 'Changed the status of a center',
  'centre_profile.share': 'Shared a center with residents',
  'centre_profile.withdraw': 'Stopped sharing a center with residents',
  'centre_profile.context_read': 'Opened the form of a center',
  'centre_profile.history_read': 'Opened the history of a center',
  'centre_profile.list_read': 'Viewed the list of centers',
  'centre_team.set': 'Set the team of a center',
  'readiness.material': 'Saved the readiness details of a center',
  'readiness.submit': 'Sent the readiness of a center for MDRRMO review',
  'readiness.decision': 'Decided on the readiness of a center',
  'readiness.assignment': 'Changed who works on the readiness of a center',
  'centre_readiness.read': 'Opened the readiness of a center',
  'centre_readiness.command_read': 'Opened the readiness of a center',
  // Evacuees
  'evacuation.identity_lookup': 'Looked up a family by their Resident ID',
  'family.evacuation_identity_list': 'Searched families for check-in',
  'family.evacuation_identity_read': 'Opened a family for check-in',
  'evacuation.register_identity_only': 'Registered an evacuee family',
  'evacuation.draft_create': 'Started the check-in of an evacuee family',
  'evacuation.draft_edit': 'Changed the check-in of an evacuee family',
  'evacuation.arrive': 'Checked in an evacuee family',
  'evacuation.depart': 'Recorded that an evacuee family left for another center',
  'evacuation.receive': 'Received an evacuee family from another center',
  'evacuation.checkout': 'Checked out an evacuee family',
  'evacuation.physical_arrival_attested_manual': 'Confirmed in person that an evacuee family arrived',
  'evacuation.physical_arrival_attested_resident_qr': 'Confirmed by QR code that an evacuee family arrived',
  'evacuation.physical_departure_attested_manual': 'Confirmed in person that an evacuee family left for another center',
  'evacuation.physical_departure_attested_resident_qr': 'Confirmed by QR code that an evacuee family left for another center',
  'evacuation.physical_receipt_attested_manual': 'Confirmed in person that an evacuee family came from another center',
  'evacuation.physical_receipt_attested_resident_qr': 'Confirmed by QR code that an evacuee family came from another center',
  'evacuation.physical_checkout_attested_manual': 'Confirmed in person that an evacuee family checked out',
  'evacuation.physical_checkout_attested_resident_qr': 'Confirmed by QR code that an evacuee family checked out',
  'evacuation.transfer_reserve': 'Started the transfer of an evacuee family',
  'evacuation.transfer_cancel': 'Cancelled the transfer of an evacuee family',
  'evacuation.assistance_record': 'Recorded help given to an evacuee family',
  'evacuation.assistance_followup_complete': 'Marked the help for an evacuee family done',
  'evacuation_family.assistance_request': 'Resident asked for help in the evacuation center',
  'evacuation_family.history_read': 'Opened the history of an evacuee family',
  'evacuation_family.assistance_read': 'Opened the help given to an evacuee family',
  'evacuation_family.assistance_requests_read': 'Opened a request for help of an evacuee family',
  'evacuation_family.assistance_requests_list': 'Viewed the requests for help of evacuee families',
  'evacuation_family.arrival_read': 'Opened the check-in of an evacuee family',
  'evacuation_family.arrival_options_read': 'Opened the check-in of an evacuee family',
  'evacuation_family.checkout_read': 'Opened the check-out of an evacuee family',
  'evacuation_family.checkout_options_read': 'Opened the check-out of an evacuee family',
  'evacuation_family.transfer_read': 'Opened the transfer of an evacuee family',
  'evacuation_family.transfer_options_read': 'Opened the transfer of an evacuee family',
  'evacuation_family.transfer_inbox_list': 'Viewed the families on their way to a center',
  'evacuation_assistance.history_read': 'Opened the history of help given to an evacuee family',
  'evacuation_planning_source.read': 'Opened the details behind an evacuation plan',
  'evacuee_profiling.export': 'Downloaded the evacuee list of a center',
  'evacuee_profiling.export_refused': 'The download of a center’s evacuee list was refused',
  'synthetic_arrival.draft_create': 'Sample: started a check-in',
  'synthetic_arrival.draft_edit': 'Sample: changed a check-in',
  'synthetic_arrival.confirm': 'Sample: confirmed an arrival',
  'synthetic_arrival.arrive': 'Sample: checked in a family',
  'synthetic_arrival.fence': 'Sample: closed an unfinished check-in',
  'synthetic_checkout.checkout_draft_create': 'Sample: started a check-out',
  'synthetic_checkout.checkout_draft_edit': 'Sample: changed a check-out',
  'synthetic_checkout.checkout_observe': 'Sample: confirmed a departure',
  'synthetic_checkout.checkout': 'Sample: checked out a family',
  'synthetic_checkout.checkout_fence': 'Sample: closed an unfinished check-out',
  'family.synthetic_arrival_list': 'Sample: searched families for check-in',
  'family.synthetic_arrival_read': 'Sample: opened a family for check-in',
  'evacuation_family.synthetic_checkout_list': 'Sample: viewed the families to check out',
  'evacuation_family.synthetic_checkout_read': 'Sample: opened a family to check out',
  // Damage, preparedness
  'damage.create': 'Started a damage assessment',
  'damage.submit': 'Sent a damage assessment for review',
  'damage.validate': 'Validated a damage assessment',
  'damage.correction': 'Returned a damage assessment for correction',
  'barangay.damage_families_read': 'Opened the damage families of a barangay',
  'preparedness.history_read': 'Opened the history of a preparedness assessment',
  // Emergency contacts
  'coordination.adopt': 'Brought in an emergency contact from the older directory',
  'coordination.verify': 'Verified an emergency contact',
  'coordination.publish': 'Published an emergency contact',
  'coordination.withdraw': 'Took an emergency contact out of the app',
  'coordination.revoke': 'Took back the verification of an emergency contact',
  'coordination.availability': 'Recorded the availability of an emergency contact',
  'coordination.order': 'Changed the order of the emergency contacts',
  'coordination.context_read': 'Opened the form of an emergency contact',
  'coordination.history_read': 'Opened the saved versions of an emergency contact',
  'coordination.audit_read': 'Opened the history of an emergency contact',
  // Relief
  'relief_intake.create': 'Resident started a relief request',
  'relief_intake.update': 'Resident changed their relief request',
  'relief_intake.submit': 'Resident sent a relief request',
  'relief_intake.appeal': 'Resident appealed a declined relief request',
  'relief_intake.distribution_reference': 'Resident made a relief QR code',
  'relief_intake.start_assessment': 'Started reviewing a relief request',
  'relief_intake.assign': 'Changed who reviews relief requests',
  'relief_intake.revoke': 'Stopped a staff member reviewing relief requests',
  'relief_request.draft_create': 'Resident started a relief request draft',
  'relief_request.draft_update': 'Resident changed a relief request draft',
  'relief_request.draft_submit': 'Resident sent a relief request draft',
  'relief.draft_create': 'Started a relief request draft for a family',
  'relief.draft_edit': 'Changed a relief request draft of a family',
  'relief.request_review': 'Reviewed a relief request draft',
  'relief_rules.save_draft': 'Saved a draft of a relief allowance',
  'relief_rules.publish': 'Published a relief allowance',
  'relief_rules.revoke': 'Stopped a program from giving relief',
  'relief_list.make': 'Made a relief list of families',
  'relief_list.approve': 'Approved a relief list',
  'relief_list.discard': 'Took a relief list away',
  'relief_list.add_family': 'Added a family to a relief list',
  'relief_list.remove_family': 'Took a family off a relief list',
  'relief_list.hand_out': 'Handed out a relief pack by list',
  'relief_list.undo': 'Undid a hand-out by list',
  'relief_list.family_lookup': 'Looked up a family on a relief list by its Resident ID',
  'relief_list.families_read': 'Opened a relief list with its families',
  'relief_list_family.read': 'Looked at what a family on a relief list can get',
  'family.relief_search_list': 'Searched families to add to a relief list',
  'relief_rules.move': 'Moved a program to another relief operation',
  'relief_rules.map': 'Chose the program for a relief request',
  'relief_coverage.add_entry': 'Recorded past relief of a family',
  'relief_coverage.correct_entry': 'Corrected the past relief of a family',
  'relief_coverage.review': 'Checked the past relief of a family',
  'relief_coverage.approve': 'Decided to give relief to a family',
  'relief_coverage.decline': 'Declined a relief request',
  'relief_decision.waiting_list': 'Put a relief request on the waiting list',
  'relief_decision.waiting_list_removed': 'Took a relief request off the waiting list',
  'relief_decision.make_up_approved': 'Approved a make-up pack',
  'relief_decision.make_up_refused': 'Refused a make-up pack',
  'relief_physical.reserve': 'Held relief stock for a family',
  'relief_physical.release': 'Released relief from the warehouse',
  'relief_physical.deliver': 'Recorded a relief delivery',
  'relief_physical.receive': 'Recorded that a family received relief',
  'relief_physical.expire': 'Freed relief stock from an ended hold',
  'relief_physical.cancel': 'Cancelled approved relief',
  'relief_physical.resolve_variance': 'Resolved damaged or missing relief items',
  'relief_qr.generate': 'Resident made a relief QR code',
  'relief_qr.resolve': 'Looked up a relief QR code',
  'relief.assign_scope': 'Changed a staff member’s relief offices',
  'relief.office_reference_edit': 'Changed a relief office',
  'relief.warehouse_reference': 'Added a warehouse',
  'relief.warehouse_reference_edit': 'Changed a warehouse',
  'relief.item_reference': 'Added a relief item',
  'relief.item_reference_edit': 'Changed a relief item',
  'relief.cycle_reference': 'Added a relief operation',
  'relief.cycle_reference_edit': 'Changed a relief operation',
  'relief.cycle_closed': 'Closed a relief operation',
  'relief.cycle_archived': 'Archived a relief operation',
  'relief.cycle_unarchived': 'Took a relief operation out of the archive',
  'relief.lot_reference': 'Added a stock batch',
  'relief.lot_reference_edit': 'Changed a stock batch',
  'relief.stock_opening': 'Recorded a batch’s starting count',
  'relief.stock_receive': 'Received relief stock',
  'relief.stock_adjustment': 'Corrected a stock count',
  'relief.stock_expiry': 'Changed the expiry date of a stock batch',
  'relief.stock_quarantine': 'Took relief stock off Free to give',
  'relief.stock_unquarantine': 'Put relief stock back on Free to give',
  'relief.stock_transfer': 'Moved relief stock to another warehouse',
  // Balita and app content
  'post.schedule': 'Scheduled a Balita post',
  'post.unschedule': 'Took a Balita post off its schedule',
  'post.publish_scheduled': 'Published a scheduled Balita post',
  'demo_cleanup.post_removed': 'Removed a test post',
  'demo_cleanup.comment_removed': 'Removed a test comment',
  'comment.hide': 'Hid a comment',
  'comment.restore': 'Showed a comment again',
  'comment.reply': 'Replied to a comment',
  'comment.reply_update': 'Changed a reply to a comment',
  'comment.reply_remove': 'Removed a reply to a comment',
  'balita.export': 'Downloaded the Balita report',
  'balita.export_refused': 'The download of the Balita report was refused',
  // Messages, privacy, settings
  'staff_notice.announce': 'Announced an update to all staff',
  'delivery_log.list': 'Viewed the delivery log',
  'problem_report.create': 'Resident reported a problem',
  'problem_report.reply': 'Replied to a problem report',
  'problem_report.close': 'Closed a problem report',
  'problem_report.write_back': 'Resident wrote back on a problem report',
  'privacy_request.create': 'Resident made a privacy request',
  'privacy_request.account_deletion': 'Resident asked to delete their account',
  'privacy_request.record': 'Recorded a privacy request',
  'privacy_request.verify': 'Checked the identity for a privacy request',
  'privacy_request.complete': 'Completed a privacy request',
  'privacy_request.decline': 'Declined a privacy request',
  'privacy_request.erase': 'Deleted a resident’s account after their privacy request',
  'privacy_settings.update': 'Changed the privacy request settings',
  'office_hours.update': 'Changed the office hours',
  'settings.branding.update': 'Changed the branding',
  'settings.retention.update': 'Changed how long records are kept',
  'settings.retention.stop': 'Stopped a new rule for how long records are kept',
  'retention.sweep': 'Daily clean-up',
  'settings.resident_case_notices.update': 'Changed which updates residents get about their cases',
};

/** The other actions that only look something up. The rest is decided by the end of the action's name. */
const LOOKS = new Set([
  'resident.search',
  'resident.privacy_search',
  'relief_qr.resolve',
  'resident_id.scan',
  'view_as.start',
  'household.combine_view',
]);
/** Ends like a look, but changes the record. */
const NOT_LOOKS = new Set(['relief_decision.waiting_list']);

/** Last part of the action key → past-tense verb. */
const VERBS: Readonly<Record<string, string>> = {
  create: 'Added',
  update: 'Changed',
  edit: 'Changed',
  delete: 'Deleted',
  remove: 'Removed',
  publish: 'Published',
  archive: 'Archived',
  hide: 'Hid',
  discard: 'Discarded the unpublished changes to',
  cancel: 'Cancelled',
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
const article = (thing: string) => (/^(?:[aeiou]|FAQ\b)/i.test(thing) ? 'an ' : 'a ') + thing;
const sentence = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** The record type in words; an unknown type reads as its key in words. */
export function recordLabel(entity: string): string {
  return AUDIT_RECORDS[entity] ?? sentence(words(entity));
}

/** The kinds of app content, named in their action ("app_content.banner.publish"). */
const APP_CONTENT_KINDS: Readonly<Record<string, string>> = {
  banner: 'home banner',
  poster: 'pop-up poster',
  welcome: 'welcome screen',
  text: 'app text',
};
/** The record type inside a sentence: "home banner", "FAQ question", "Resident ID", "Balita post". */
function thingOf(action: string, entity: string): string {
  const kind = entity === 'app_content' ? APP_CONTENT_KINDS[action.split('.')[1]] : undefined;
  return (
    kind ??
    recordLabel(entity)
      .split(' ')
      .map((w) => (/[A-Z].*[A-Z]/.test(w) ? w : w.toLowerCase()))
      .join(' ')
      .replace(/^balita\b/, 'Balita')
      .replace(/^resident ID/, 'Resident ID')
  );
}

/** The record type inside a sentence, for a page about one record: "this Resident ID", "this evacuee family". */
export const recordInside = (entity: string): string => thingOf('', entity);

/** True when the entry only records that someone looked at something (a list, a record, a file). The server sorts them by the same rule. */
export function isView(action: string): boolean {
  if (LOOKS.has(action)) return true;
  if (NOT_LOOKS.has(action)) return false;
  const last = action.split('.').pop() ?? '';
  return /(^|_)(list|read|reads|lookup)$/.test(last) || last === 'url_issue';
}

/** The action as one short sentence. */
export function actionLabel(action: string, entity: string): string {
  const exact = EXACT[action];
  if (exact) return exact;
  // Flow 4 (17 Dec 2026): the server's own setting changes ("settings.case_notice_ruling_….apply") in words.
  if (action.startsWith('settings.') && action.endsWith('.apply')) return 'Applied a settings update';
  const last = action.split('.').pop() ?? '';
  const thing = thingOf(action, entity);
  if (isView(action)) return last.endsWith('list') ? 'Viewed the ' + thing + ' list' : 'Opened ' + article(thing);
  const verb = VERBS[last];
  if (verb) return verb + ' ' + article(thing);
  return sentence(words(action));
}

/** Who did it, by name. What the system did by itself is only "System": the server also saves which of its programs it was. */
export function actorName(e: AuditEntry): string {
  const who = e.actor_name || e.actor_label || 'System';
  return /^system(?:\s*\(.*\))?$/i.test(who) ? 'System' : who;
}
/** Whose access they used while viewing as someone else; "Looked at the portal as …" says it itself. */
const viewingAs = (e: AuditEntry) => (e.action === 'view_as.start' ? '' : (e.viewing_as_name ?? ''));
/** Who did it, naming the person whose access they used while viewing as someone else. */
export function actorLabel(e: AuditEntry): string {
  return actorName(e) + (viewingAs(e) ? ', viewing as ' + viewingAs(e) : '');
}

/** What stands small beside the name: whose access they used, or their role when the name isn't the role itself. */
export function actorSmall(e: AuditEntry): string {
  if (viewingAs(e)) return 'viewing as ' + viewingAs(e);
  const role = e.actor_role ?? '';
  return role.toLowerCase() === actorName(e).toLowerCase() ? '' : role;
}

/** Flow 4 (17 Dec 2026): names the audit log can use, when the reader may see them (staff by person id, contacts by id). */
export interface AuditNames {
  people: ReadonlyMap<string, string>;
  contacts: ReadonlyMap<string, string>;
  /** True when `people` holds every staff account, so a person missing from it no longer has one (their page would be empty). */
  staffComplete?: boolean;
  /** Barangays by id, for entries that hold only the id. */
  barangays?: ReadonlyMap<string, string>;
  /** The keys of every role there is now, once read (`GET /staff/roles`): a role missing from it was deleted and has no page. */
  roles?: ReadonlySet<string>;
}
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** The staff member a staff-account entry is about: the name it recorded, else the name read for its person id. */
function subjectName(e: AuditEntry, n?: AuditNames): string {
  const a = obj(e.after),
    b = obj(e.before);
  return str(a['name']) || str(b['name']) || (e.entity_id ? (n?.people.get(e.entity_id) ?? '') : '');
}

/** Records whose entries carry their own public title: app content, Balita, the directory and the FAQ. */
const TITLED = new Set([
  'app_content',
  'post',
  'event',
  'post_category',
  'directory_office',
  'official',
  'barangay_hall',
  'faq',
  'notification_template',
]);
/** The title the entry kept ("Park Naton at dusk"), or '' (older entries, and records that have none). */
function recordTitle(e: AuditEntry): string {
  if (!TITLED.has(e.entity)) return '';
  for (const side of [obj(e.after), obj(e.before)])
    for (const o of [side, obj(side['draft']), obj(side['live'])]) {
      const t = str(o['name']) || str(o['hall_name']) || str(o['question']) || str(o['title']) || str(o['alt']);
      if (t) return t;
      if (o['n']) return 'Welcome screen ' + String(o['n']);
    }
  return '';
}

/** The names of the fields an entry says were changed, without their values: the server's list, or the entry's own. */
export function changedKeys(e: Pick<AuditEntry, 'after' | 'changed'>): string[] {
  const own = obj(e.after);
  const list = [e.changed, own['changed'], own['fields']].find((x) => Array.isArray(x) && x.length);
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
}
/** A resident did it themselves, in the app: the server saves no staff member. */
const byResident = (e: AuditEntry) => !e.actor_person_id && !!e.actor_user_id;
/**
 * The app's household form sends all its answers with every save, and the server notes the names of what was sent, also when
 * one answer changed or none (a save sent again after a lost answer). Which of them changed is not in the entry, so it is
 * not said: "Who changed this family's address?" must not get a wrong name. A shorter list of what changed is believed.
 */
export function sentWhole(e: AuditEntry): boolean {
  const sent = obj(e.after)['fields'];
  return (
    e.action === 'household.update' &&
    byResident(e) &&
    Array.isArray(sent) &&
    sent.some((k) => typeof k === 'string' && k.startsWith('household.')) &&
    changedKeys(e).length >= sent.length
  );
}
/** The server did it by itself: there is no account behind it. */
const bySystem = (e: AuditEntry) => !e.actor_person_id && !e.actor_user_id;

/** What was opened, by the kind of file the server saved with the entry (files/routes.ts). */
const OPENED_FILES: Readonly<Record<string, string>> = {
  id_scan: 'Opened a resident’s ID photo',
  selfie: 'Opened a resident’s selfie',
  profile_photo: 'Opened a resident’s profile photo',
  signature: 'Opened a resident’s signature',
  wallet_front: 'Opened a photo of a resident’s government ID',
  wallet_back: 'Opened a photo of a resident’s government ID',
  requirement: 'Opened a document of a request',
  output_document: 'Opened the finished document of a request',
  chat_photo: 'Opened a photo in a chat',
  incident_photo: 'Opened the photo of an incident report',
  command_citizen_evidence: 'Opened a resident’s photo of an incident',
  barangay_update_proof: 'Opened the proof of a barangay update',
  privacy_export: 'Opened the data copy of a privacy request',
};
/** What was uploaded, by the same kinds. */
const UPLOADED_FILES: Readonly<Record<string, string>> = {
  id_scan: 'an ID photo',
  selfie: 'a selfie',
  profile_photo: 'a profile photo',
  signature: 'a signature',
  wallet_front: 'a photo of a government ID',
  wallet_back: 'a photo of a government ID',
  requirement: 'a document for a request',
  chat_photo: 'a photo in a chat',
  incident_photo: 'a photo of an incident',
  command_citizen_evidence: 'a photo of an incident',
  barangay_update_proof: 'the proof of a barangay update',
};

/** The records of Data retention, inside a sentence. */
const KEPT_RECORDS: Readonly<Record<string, string>> = {
  document_requests: 'document requests',
  assistance_applications: 'assistance applications',
  payments: 'payments',
  incident_reports: 'incident reports',
  verification_documents: 'verification documents',
  resident_profiles: 'resident profiles',
  audit_log: 'audit log entries',
};
/**
 * The retention rule an entry changed. Newer servers save that one rule and name it in the entry (`retention:payments`);
 * older ones saved every rule by its name after the change, with the one rule before it (directory/service.ts putSetting).
 */
export function retentionRule(e: AuditEntry): { record: string; label: string; before: unknown; after: unknown } | null {
  if (!e.action.startsWith('settings.retention.')) return null;
  const a = obj(e.after),
    b = obj(e.before),
    named = /^retention:(.+)$/.exec(e.entity_id ?? '')?.[1] ?? '';
  const rules = Object.values(a).filter((x) => x && typeof x === 'object' && !Array.isArray(x)) as Record<string, unknown>[];
  const rule =
    named || !rules.length
      ? a
      : (rules.find((r) => str(r['record']) && str(r['record']) === str(b['record'])) ??
        [...rules].sort((x, y) => str(y['set_at']).localeCompare(str(x['set_at'])))[0]);
  const record = named || str(rule['record']);
  const label = KEPT_RECORDS[record] ?? str(rule['label']).toLowerCase();
  return label ? { record, label, before: e.before, after: rule } : null;
}
/** "1 payment", "12 old files": how many the daily clean-up removed of each. */
function removedCounts(e: AuditEntry): string[] {
  const a = obj(e.after);
  const said = (n: unknown, one: string, many: string) => (typeof n === 'number' && n > 0 ? [`${n} ${n === 1 ? one : many}`] : []);
  return [
    ...said(a['files_expired'], 'old file', 'old files'),
    ...said(a['staff_notices_removed'], 'old notice', 'old notices'),
    ...Object.entries(obj(a['deleted'])).flatMap(([k, n]) => {
      const many = KEPT_RECORDS[k] ?? words(k);
      return said(n, many.replace(/ies$/, 'y').replace(/s$/, ''), many);
    }),
  ];
}

/**
 * The entry as one sentence that names who and what (Flow 4): "Gave Content Editor 1 the role MDRRMO staff (was Content
 * editor)", "Set which emergency contacts Content Editor 1 can see", "Changed the emergency contact Tawad evacuation desk".
 * Falls back to {@link actionLabel} when the names are not known.
 */
export function auditSentence(e: AuditEntry, n?: AuditNames): string {
  const a = obj(e.after),
    b = obj(e.before);
  switch (e.action) {
    case 'staff_user.role.apply': {
      const who = subjectName(e, n) || 'a staff member',
        to = str(a['role']),
        was = str(b['role']);
      return to ? `Gave ${who} the role ${to}${was && was !== to ? ` (was ${was})` : ''}` : `Gave ${who} a role`;
    }
    case 'staff_user.grants.update': {
      const who = subjectName(e, n) || 'a staff member';
      const sameTabs = JSON.stringify(sortDeep(a['tabs'] ?? null)) === JSON.stringify(sortDeep(b['tabs'] ?? null));
      return sameTabs && JSON.stringify(a['scope'] ?? null) !== JSON.stringify(b['scope'] ?? null)
        ? `Changed which barangays ${who} works in`
        : `Changed what ${who} can open and do`;
    }
    // Milagros-Backend access/admin.ts createStaffUser / removeStaffUser.
    case 'staff_user.create':
      return `Made a staff account for ${subjectName(e, n) || 'a new staff member'}`;
    case 'staff_user.remove':
      return `Deleted ${subjectName(e, n) || 'a staff member'}'s staff account`;
    // relief-intake/service.ts: who reviews relief requests, naming the staff member it is about.
    case 'relief_intake.assign':
    case 'relief_intake.revoke': {
      const id = str(a['target_person_id']),
        who = (id && n?.people.get(id)) || '';
      if (!who) return actionLabel(e.action, e.entity);
      return e.action === 'relief_intake.assign' ? `Let ${who} review relief requests` : `Stopped ${who} reviewing relief requests`;
    }
    case 'view_as.start':
      return `Looked at the portal as ${e.viewing_as_name || subjectName(e, n) || 'another staff member'}`;
    case 'coordination.scope_assign': {
      const id = str(a['person_id']);
      return `Set which emergency contacts ${(id && n?.people.get(id)) || 'a staff member'} can see`;
    }
    // Owner, 19 Dec 2026: an account turned off or on, renamed or given a title says which.
    case 'staff_user.update': {
      const who = subjectName(e, n) || 'a staff member';
      if (!!a['disabled_at'] !== !!b['disabled_at']) return a['disabled_at'] ? `Turned off ${who}'s account` : `Turned on ${who}'s account`;
      // The server itself, when it starts: their role has got another name (26 Dec 2026).
      if (bySystem(e) && str(a['role'])) return sentence(`${who}'s role is now called ${str(a['role'])}`);
      if (str(a['role']) && str(a['role']) !== str(b['role'])) return `Set ${who}'s role title to ${str(a['role'])}`;
      if (str(a['name']) && str(a['name']) !== str(b['name'])) return `Renamed ${str(b['name']) || 'a staff member'} to ${str(a['name'])}`;
      return `Changed ${who}'s account`;
    }
    case 'command.office_access':
    case 'alert.office_access':
    case 'damage.office_access':
    case 'report.office_access':
    case 'evacuation.assign_scope':
    case 'relief.assign_scope': {
      const id = str(a['person_id']) || str(b['person_id']);
      const section = DOMAINS.find((d) => d.key === e.action.split('.')[0])?.label ?? 'a Sakuna section';
      return `Changed ${(id && n?.people.get(id)) || 'a staff member'}'s offices for ${section}`;
    }
    // PAY-21: which payment, and how much was given back.
    case 'payment.mark_paid':
      return str(a['ref']) ? `Marked ${str(a['ref'])} paid` : actionLabel(e.action, e.entity);
    case 'request.payment':
      return str(a['reference']) ? `Recorded payment ${str(a['reference'])}` : actionLabel(e.action, e.entity);
    case 'payment.refund': {
      const given = Number(a['refunded_centavos']) - Number(b['refunded_centavos'] ?? 0);
      return given > 0 ? `Refunded ${peso(given)}${str(a['ref']) ? ' of ' + str(a['ref']) : ''}` : actionLabel(e.action, e.entity);
    }
    // One action, more than one ending: the sentence says which (server command/cases.ts: triage, phase).
    case 'command.verify':
      return (
        (
          {
            validate: 'Validated an incident',
            needs_information: 'Asked for more details on an incident',
            duplicate: 'Marked an incident as a duplicate',
            not_actionable: 'Marked an incident as not actionable',
          } as Record<string, string>
        )[str(obj(a['triage'])['decision'])] ?? actionLabel(e.action, e.entity)
      );
    case 'command.review':
      if (/closed$/.test(str(b['phase']))) return 'Reopened an incident';
      if (str(a['phase']) === 'closed') return 'Approved closing an incident';
      return str(a['phase']) ? 'Sent back the request to close an incident' : actionLabel(e.action, e.entity);
    // The server gives it back when the account of whoever had it is turned off or deleted, or their access changes: the
    // person of the entry only made that change (26 Dec 2026).
    case 'request.unclaim': {
      if (!str(a['because'])) return actionLabel(e.action, e.entity);
      const who = str(b['claimed_by']);
      const why = ({ account_off: 'their account is off', access_changed: 'their access changed' } as Record<string, string>)[
        str(a['because'])
      ];
      return `A request${who ? ` ${who} was working on` : ''} went back to the list` + (why && who ? `, because ${why}` : '');
    }
    // W50: how many people, and which center, where the server saves them with the entry.
    case 'evacuation.arrive':
    case 'evacuation.checkout':
    case 'evacuation.depart':
    case 'evacuation.receive': {
      const n = Number(a['people']),
        at = str(a['centre_name']);
      if (!(n > 0) || !at) return actionLabel(e.action, e.entity);
      const them = `${n} ${n === 1 ? 'person' : 'people'} of a family`;
      return (
        {
          arrive: `Checked in ${them} at ${at}`,
          checkout: `Checked out ${them} from ${at}`,
          depart: `Recorded that ${them} left ${at} for another center`,
          receive: `Received ${them} at ${at} from another center`,
        } as Record<string, string>
      )[e.action.split('.')[1]];
    }
    case 'request.transition':
      return str(a['status']) && str(b['status']) && str(a['status']) !== str(b['status'])
        ? `Changed a request from ${str(b['status'])} to ${str(a['status'])}`
        : actionLabel(e.action, e.entity);
    case 'barangay_update.decide': {
      const status = str(obj(a['update'])['status']);
      return status === 'Approved' || status === 'Rejected' ? `${status} a barangay update` : actionLabel(e.action, e.entity);
    }
    case 'duplicate.settle': {
      const as = ({ same: 'the same person', different: 'different people' } as Record<string, string>)[str(a['resolution'])];
      return actionLabel(e.action, e.entity) + (as ? ' as ' + as : '');
    }
    // The server saves "send now" as a schedule for this minute (notifications/service.ts).
    case 'broadcast.create': {
      const sendAt = Date.parse(str(a['scheduled_at'])),
        title = str(a['title']);
      const verb = !sendAt ? 'Made' : sendAt - Date.parse(e.at) > 60_000 ? 'Scheduled' : 'Sent';
      return title ? `${verb} the broadcast “${title}”` : `${verb} a broadcast`;
    }
    case 'settings.advisory_push.update':
      return typeof a['enabled'] === 'boolean'
        ? `Turned ${a['enabled'] ? 'on' : 'off'} phone alerts for advisories`
        : actionLabel(e.action, e.entity);
    case 'settings.retention.update':
    case 'settings.retention.stop': {
      const label = retentionRule(e)?.label;
      if (!label) return actionLabel(e.action, e.entity);
      return e.action.endsWith('.stop') ? `Stopped the new rule for how long ${label} are kept` : `Changed how long ${label} are kept`;
    }
    case 'retention.sweep': {
      const removed = removedCounts(e);
      return removed.length ? `Daily clean-up: removed ${listed(removed, 4)}` : 'Daily clean-up: nothing was removed';
    }
    case 'file.url_issue':
      return OPENED_FILES[str(a['purpose'])] ?? actionLabel(e.action, e.entity);
    case 'file.upload': {
      const what = UPLOADED_FILES[str(a['purpose'])];
      return what ? `${byResident(e) ? 'Resident uploaded' : 'Uploaded'} ${what}` : actionLabel(e.action, e.entity);
    }
    // Which details, by their names: the values of residents' details are never in the log.
    case 'resident.update':
      return `Changed a resident’s ${fieldsSaid(changedKeys(e)) || 'details'}`;
    case 'resident.profile_update':
      return `Resident changed their ${fieldsSaid(changedKeys(e)) || 'profile'} in the app`;
    case 'household.update': {
      if (sentWhole(e)) return 'Resident saved their household’s details in the app';
      const what = fieldsSaid(changedKeys(e)) || 'details';
      return byResident(e) ? `Resident changed their household’s ${what} in the app` : `Changed a household’s ${what}`;
    }
    // The app calls them family members (Family information); it sends the whole form, so which detail changed isn't said.
    case 'household.member_add':
      return byResident(e) ? 'Resident added a family member in the app' : actionLabel(e.action, e.entity);
    case 'household.member_update':
      return byResident(e) ? 'Resident changed a family member’s details in the app' : actionLabel(e.action, e.entity);
    case 'household.member_remove':
      return byResident(e) ? 'Resident removed a family member in the app' : actionLabel(e.action, e.entity);
    // The server's own updates of a role's access, once each (access/role-rulings.ts).
    case 'staff_user.grants.ruling':
      return `Gave ${subjectName(e, n) || 'a staff member'} the access that now comes with their role`;
    case 'role.ruling':
      return `Added access to the role ${str(a['title']) || str(b['title']) || e.entity_id || ''}`.trim();
    case 'alert.office_access.ruling':
    case 'command.office_access.ruling':
    case 'damage.office_access.ruling':
    case 'evacuation.office_access.ruling':
    case 'relief.assign_scope.ruling':
    case 'report.office_access.ruling': {
      const section = DOMAINS.find((d) => d.key === e.action.split('.')[0])?.label ?? 'a Sakuna section';
      const id = str(a['person_id']) || str(b['person_id']) || (e.entity_id ?? '');
      return `Set ${(id && n?.people.get(id)) || 'a staff member'}'s offices for ${section}, as now comes with their role`;
    }
    case 'role.restore':
      return `Put back the role ${str(a['title']) || e.entity_id || ''}`.trim();
    case 'role.reset':
      return `Put the role ${str(a['title']) || str(b['title']) || e.entity_id || ''} back to how it came`;
    // Roles carry access (owner, 18 Dec 2026), so a role's entry names it and says whether its access changed.
    case 'role.create':
      return `Added the role ${str(a['title']) || e.entity_id || ''}`.trim();
    case 'role.delete':
      return `Deleted the role ${str(b['title']) || e.entity_id || ''}`.trim();
    case 'role.update': {
      const title = str(a['title']) || str(b['title']) || e.entity_id || 'a role';
      return JSON.stringify(a['grant'] ?? null) !== JSON.stringify(b['grant'] ?? null)
        ? `Changed what the role ${title} can do`
        : `Changed the role ${title}`;
    }
  }
  const base = actionLabel(e.action, e.entity);
  // content-21: which banner, poster, post, event, office or question.
  const title = recordTitle(e);
  if (title) {
    const thing = thingOf(e.action, e.entity);
    if (title.toLowerCase().startsWith(thing))
      return base.replace(new RegExp(`\\ban? ${thing}$`), () => title.charAt(0).toLowerCase() + title.slice(1));
    return base.replace(new RegExp(`\\ban? ((?:scheduled )?${thing})\\b`), (_m, t: string) => `the ${t} “${title}”`);
  }
  if (e.entity === 'post_comment') {
    const post = str(a['post_title']) || str(b['post_title']);
    return post ? `${base} on “${post}”` : base;
  }
  const contact = e.entity === 'coordination_contact' && e.entity_id ? n?.contacts.get(e.entity_id) || e.record?.label : '';
  return contact ? base.replace(/\ban? emergency contact$/, 'the emergency contact ' + contact) : base;
}

/** The rows that hold one person's offices in one Sakuna section. */
const OFFICE_ENTITIES = new Set([
  'command_office_access',
  'alert_office_access',
  'damage_office_access',
  'report_office_access',
  'evacuation_access',
  'evacuation_office_access',
  'relief_access',
]);
/** Records of the LGU itself, named by their own name or title. A resident's name never comes from here. */
const NAMED = new Set([
  'advisory',
  'alert_advisory',
  'alert_community',
  'broadcast',
  'command_resource',
  'damage_event',
  'disaster',
  'evacuation_centre',
  'hotline',
  'relief_cycle',
  'relief_item',
  'relief_rule',
  'relief_warehouse',
  'report_improvement',
  'service',
]);
/** The field that holds a record's public number. */
const NUMBERED: Readonly<Record<string, readonly string[]>> = {
  resident: ['resident_no'],
  request: ['reference', 'reference_no'],
  payment: ['ref'],
  command_incident: ['ref'],
  incident: ['ref'],
  duplicate_candidate: ['ref'],
  privacy_request: ['ref'],
  problem_report: ['ref'],
  import: ['ref'],
  relief_lot: ['lot_code'],
};
/** "MM-RES-2026-0001", "TUL-2026-0014": a number staff know, not the record's own code. */
const NUMBER = /^[A-Z]{2,}(?:-[A-Z]+)*-\d{4}-\d+$/;

/** The number or public name an entry holds for its record, or ''. */
function ownName(e: AuditEntry): string {
  const keys = NUMBERED[e.entity] ?? (NAMED.has(e.entity) ? ['name', 'title', 'label'] : []);
  const title = recordTitle(e);
  if (title) return title;
  for (const side of [obj(e.after), obj(e.before)]) for (const k of keys) if (str(side[k])) return str(side[k]);
  return NUMBER.test(e.entity_id ?? '') ? (e.entity_id ?? '') : '';
}

/** The record staff would open for an entry. */
export interface EntryRecord {
  kind: string;
  id: string | null;
  label: string;
  /** A request's section, '' when it isn't known. */
  tab: string;
  gone: boolean;
}
/** In the server's words where it gives them; from an older server as far as the entry itself says. */
export function entryRecord(e: AuditEntry): EntryRecord {
  const own = ownName(e),
    r = e.record;
  if (r) return { kind: r.entity, id: r.id, label: r.label || (r.entity === e.entity ? own : ''), tab: r.tab ?? '', gone: !r.exists };
  // A file's entry says what the file belongs to: that is the record to open.
  const to = obj(obj(e.after)['attached_to']);
  if (e.entity === 'file' && str(to['entity']) && str(to['entity_id']))
    return { kind: str(to['entity']), id: str(to['entity_id']), label: '', tab: '', gone: false };
  // What a resident changed about a family member in the app is filed under the member, who has no page.
  const id = e.action.startsWith('household.member_') && byResident(e) ? null : e.entity_id;
  const tab = own.startsWith('TUL-') ? 'tulong' : own.startsWith('DOK-') ? 'dokyu' : '';
  return { kind: e.entity, id, label: own, tab, gone: /\.(?:delete|remove)$/.test(e.action) };
}

/** Pages that open one record by its id, by kind. */
const RECORD_PAGES: Readonly<Record<string, string>> = {
  resident: '/residents/resident/',
  household: '/residents/household/',
  verification_submission: '/residents/verification/',
  barangay_update: '/residents/barangay-updates/',
  service: '/services/',
  post: '/balita/balita-posts/',
  disaster: '/sakuna/disasters/',
  damage_event: '/sakuna/disasters/',
  incident: '/sakuna/incident-reports/',
  command_incident: '/sakuna/command-and-response/incident/',
  evacuation_family: '/sakuna/evacuee-monitoring/family/',
  evacuation_centre: '/sakuna/evacuation-centres/profile/',
  centre_profile: '/sakuna/evacuation-centres/profile/',
  relief_intake: '/sakuna/relief-and-logistics/needs/',
  relief_cycle: '/sakuna/relief-and-logistics/operations/',
  relief_list: '/sakuna/relief-and-logistics/lists/',
  relief_rule: '/sakuna/relief-and-logistics/program-rules/',
  relief_lot: '/sakuna/relief-and-logistics/inventory/',
  relief_warehouse: '/sakuna/relief-and-logistics/warehouses/',
  relief_item: '/sakuna/relief-and-logistics/items/',
};
/** Lists that open one of their records by `?open=`. */
const RECORD_LISTS: Readonly<Record<string, string>> = {
  duplicate_candidate: '/residents/duplicate-accounts',
  privacy_request: '/support/privacy-requests',
  problem_report: '/support/problem-reports',
};
type Where = { link: string | null; query: Record<string, string> | null };
/** Where a record opens, or nowhere: it is gone, has no page, or its address needs more than is known. */
function recordPage(r: EntryRecord): Where {
  const none = { link: null, query: null };
  if (r.gone) return none;
  // A payment has no page of its own: Transactions, searched for its number.
  if (r.kind === 'payment') return r.label ? { link: '/payments/transactions', query: { q: r.label } } : none;
  if (!r.id) return none;
  const id = encodeURIComponent(r.id);
  if (r.kind === 'request') return r.tab ? { link: `/requests/${r.tab}/${id}`, query: null } : none;
  if (RECORD_LISTS[r.kind]) return { link: RECORD_LISTS[r.kind], query: { open: r.id } };
  return RECORD_PAGES[r.kind] ? { link: RECORD_PAGES[r.kind] + id, query: null } : none;
}
/** A value with its object keys sorted, so the same access saved in another order compares equal. */
function sortDeep(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(sortDeep);
  if (!x || typeof x !== 'object') return x;
  return Object.fromEntries(
    Object.keys(x as object)
      .sort()
      .map((k) => [k, sortDeep((x as Record<string, unknown>)[k])]),
  );
}

/** A staff member's page in Admin users, unless their account is known to be gone (deleted accounts have no page). */
function staffLink(id: string, n?: AuditNames) {
  return id && !(n?.staffComplete && !n.people.has(id))
    ? { link: '/access/admin-users', query: { person: id } }
    : { link: null, query: null };
}

/** The server's word on whether the entry's role or staff account is gone (`entity_deleted`), or null when it gave none. */
function deletedPerServer(e: AuditEntry): boolean | null {
  return typeof e.entity_deleted === 'boolean' ? e.entity_deleted : null;
}

/** " of MM-RES-2026-0001": whose record it is, where the server says it and the record isn't the resident. */
const ofResident = (e: AuditEntry, kind: string) => (kind !== 'resident' && e.resident?.number ? ` of ${e.resident.number}` : '');
/**
 * What stands small under a record's name: what kind it is and whose. '' when the name says that already ("Household of
 * MM-RES-2026-0001").
 */
export function recordKind(e: AuditEntry, text: string): string {
  const kind = entryRecord(e).kind,
    // A person's offices are filed under the person: the name is theirs, the kind says which of their settings it was.
    said = recordLabel(kind === 'staff_user' ? e.entity : kind) + ofResident(e, kind);
  return said === text ? '' : said;
}

/** Whether this is the record's own name or number, not only what kind it is. */
export const isNamed = (e: AuditEntry, text: string): boolean =>
  text !== recordLabel(e.entity) && text !== recordLabel(entryRecord(e).kind);

/** The record an entry is about, by its number or name where known, and where it opens. */
export function auditRecord(e: AuditEntry, n?: AuditNames): { text: string } & Where {
  if (e.entity === 'staff_user' && e.entity_id) {
    // A deleted account has no page to open. The server says so where it can; else its "Deleted" entry, or (once every
    // account is known) an account missing from the list, is taken as gone.
    const deleted = deletedPerServer(e);
    const link =
      deleted === false
        ? { link: '/access/admin-users', query: { person: e.entity_id } }
        : deleted || e.action === 'staff_user.remove'
          ? { link: null, query: null }
          : staffLink(e.entity_id, n);
    return { text: subjectName(e, n) || e.record?.label || recordLabel(e.entity), ...link };
  }
  if (e.entity === 'coordination_access' || e.entity === 'relief_intake_assignment' || OFFICE_ENTITIES.has(e.entity)) {
    const id = settingOf(e);
    return { text: (id && n?.people.get(id)) || e.record?.label || recordLabel(e.entity), ...staffLink(id, n) };
  }
  if (e.entity === 'coordination_contact' && e.entity_id)
    return {
      text: n?.contacts.get(e.entity_id) || e.record?.label || recordLabel(e.entity),
      link: '/access/audit-log/operational',
      query: { contact: e.entity_id },
    };
  if (e.entity === 'role' && e.entity_id) {
    const title = str(obj(e.after)['title']) || str(obj(e.before)['title']) || (e.record?.label ?? '');
    // A deleted role has no page (live test, 19 Dec 2026): not on its "Deleted the role" entry, nor on any entry before it.
    // The server says so where it can (and a role put back since is there again); else the roles list read decides.
    const gone = deletedPerServer(e) ?? (e.action === 'role.delete' || (!!n?.roles && !n.roles.has(e.entity_id)));
    return gone
      ? { text: title || recordLabel(e.entity), link: null, query: null }
      : { text: title || recordLabel(e.entity), link: '/access/roles', query: { id: e.entity_id } };
  }
  const r = entryRecord(e);
  return { text: r.label || recordLabel(r.kind) + ofResident(e, r.kind), ...recordPage(r) };
}

/** The person whose offices, contacts or relief reviews an entry changed. */
function settingOf(e: AuditEntry): string {
  for (const side of [obj(e.after), obj(e.before)]) {
    const id = str(side['target_person_id']) || str(side['person_id']);
    if (id) return id;
  }
  return e.record?.entity === 'staff_user' ? e.record.id : '';
}

/**
 * The record whose history a row opens. A newer server keeps everything about one record together (a file with its
 * verification, a person's offices with their account); an older one only what was filed under the very same record.
 */
export function historyOf(e: AuditEntry): { entity: string; id: string } | null {
  if (e.record) return { entity: e.record.entity, id: e.record.id };
  if (e.entity_id) return { entity: e.entity, id: e.entity_id };
  return e.resident ? { entity: 'resident', id: e.resident.id } : null;
}

/**
 * An emergency contact's history (`GET /staff/coordination-contacts/:id/audit` and `/history`) needs the Coordination
 * directory with View coordination audit there (Milagros-Backend coordination/routes.ts, `scoped(…, 'View coordination
 * audit')`); the Super Admin has it.
 */
export function canReadContactHistory(p: Person): boolean {
  return (
    canOpenSub(p, 'sakuna', 'coordination-directory') &&
    can(p, 'sakuna', 'Coordination directory', 'View') &&
    can(p, 'sakuna', 'Coordination directory', 'View coordination audit')
  );
}

/** What someone must be able to open for a record's page, by how its address begins: a section and its page (app.routes.ts). */
const PAGE_NEEDS: readonly (readonly [string, string, string])[] = [
  ['/residents/resident/', 'residents', 'resident-registry'],
  ['/residents/household/', 'residents', 'households'],
  ['/residents/verification/', 'residents', 'verification-queue'],
  ['/residents/barangay-updates/', 'residents', 'barangay-updates'],
  ['/residents/duplicate-accounts', 'residents', 'duplicate-accounts'],
  ['/requests/dokyu/', 'dokyu', 'request-queue'],
  ['/requests/tulong/', 'tulong', 'applications'],
  ['/services/', 'dokyu', 'services-catalogue'],
  ['/services/', 'tulong', 'programs'],
  ['/payments/transactions', 'payments', 'transactions'],
  ['/balita/balita-posts/', 'balita', 'balita-posts'],
  ['/sakuna/incident-reports/', 'sakuna', 'incident-reports'],
  ['/sakuna/command-and-response/', 'sakuna', 'command-and-response'],
  ['/sakuna/evacuee-monitoring/', 'sakuna', 'evacuee-monitoring'],
  ['/sakuna/evacuation-centres/', 'sakuna', 'centre-profiles'],
  ['/sakuna/relief-and-logistics/', 'sakuna', 'relief-and-logistics'],
  ['/support/privacy-requests', 'support', 'privacy-requests'],
  ['/support/problem-reports', 'support', 'problem-reports'],
];

/** True when this person can open a link {@link auditRecord} gives. */
export function auditLinkOpens(p: Person, link: string): boolean {
  if (link.startsWith('/access/admin-users')) return canOpenSub(p, 'access', 'admin-users');
  if (link.startsWith('/access/roles')) return canOpenSub(p, 'access', 'roles');
  // A contact's own history reads the contact's audit, which the Audit log alone does not open (live test, 19 Dec 2026).
  if (link.startsWith('/access/audit-log/operational')) return canOpenSub(p, 'access', 'audit-log') && canReadContactHistory(p);
  if (link.startsWith('/access/audit-log')) return canOpenSub(p, 'access', 'audit-log');
  if (link.startsWith('/sakuna/disasters/')) return canReadDisasters(p);
  return PAGE_NEEDS.some(([address, tab, sub]) => link.startsWith(address) && canOpenSub(p, tab, sub));
}

/** One line of the log: the newest entry of a run, how often it came and since when, and the steps that led to it. */
export interface AuditLine {
  e: AuditEntry;
  times: number;
  since: string;
  /** Saved on the way to it: the form that was started, the family counted at the desk. Newest first. */
  steps: AuditEntry[];
}
/** What ends a check-in, a check-out or a transfer, and what is saved on the way there. */
const ENDS = /^evacuation\.(?:arrive|checkout|depart|receive)$/;
const STEP = /^evacuation\.(?:draft_create|draft_edit|physical_\w+)$/;
/** A form that was started longer than this before its end is a line of its own. */
const STEP_MS = 30 * 60_000;
/** The longest pause between two of the same look that still count as one line. */
const REPEAT_MS = 120_000;
/**
 * The same person looking at the same thing again and again on one day (a reload, a page that asks again every minute) is
 * one line that says how often, also when others did something in between. A change is never folded: turning an account
 * off, on and off again is three changes (owner, 19 Dec 2026). Only the steps of one check-in, check-out or transfer stand
 * under the line that ended it (W50): one press at the desk filled three. The rows come newest first.
 */
export function foldRepeats(rows: readonly AuditEntry[]): AuditLine[] {
  const out: AuditLine[] = [],
    looks = new Map<string, AuditLine>(),
    ended = new Map<string, AuditLine>();
  for (const x of rows) {
    const same = [x.entity, x.entity_id, x.actor_user_id, manilaDay(x.at)],
      record = JSON.stringify(same),
      key = isView(x.action) ? JSON.stringify([x.action, ...same, x.viewing_as_person_id, x.after ?? null]) : '';
    const line = key ? looks.get(key) : undefined;
    if (line && Date.parse(line.since) - Date.parse(x.at) < REPEAT_MS) {
      line.times++;
      line.since = x.at;
      continue;
    }
    const end = STEP.test(x.action) ? ended.get(record) : undefined;
    if (end && Date.parse(end.e.at) - Date.parse(x.at) < STEP_MS) {
      end.steps.push(x);
      continue;
    }
    const first: AuditLine = { e: x, times: 1, since: x.at, steps: [] };
    out.push(first);
    if (key) looks.set(key, first);
    if (ENDS.test(x.action)) ended.set(record, first);
  }
  return out;
}
