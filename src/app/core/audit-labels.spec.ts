import { describe, expect, it } from 'vitest';
import type { Person } from './access';
import { fieldNames, fieldsSaid, listed } from './audit-fields';
import {
  AUDIT_RECORDS,
  AUDIT_RECORD_GROUPS,
  AuditEntry,
  actorLabel,
  actorName,
  actorSmall,
  auditLinkOpens,
  auditRecord,
  auditSentence,
  foldRepeats,
  historyOf,
  isView,
  recordKind,
  retentionRule,
} from './audit-labels';

/**
 * Every action the server writes in the audit log, by the kind of record it files it under. Read from Milagros-Backend
 * 5146d9e on 26 Dec 2026: each `audit(…)` call and each look in its audit policy. An action the server adds goes here, and
 * gets its words in audit-labels.ts: without them the first test fails.
 */
const CHANGES = `
staff_user: access.reset access.retired_subs.normalise staff_user.create staff_user.grants.ruling staff_user.grants.update
  staff_user.password_change staff_user.remove staff_user.role.apply staff_user.update
role: role.create role.delete role.restore role.ruling role.update
coordination_access: coordination.scope_assign coordination.scope_assign.ruling
relief_access: relief.assign_scope relief.assign_scope.ruling relief.office_reference_edit
alert_office_access: alert.office_access alert.office_access.ruling
command_office_access: command.office_access command.office_access.ruling
evacuation_office_access: evacuation.office_access.ruling
damage_office_access: damage.office_access damage.office_access.ruling
report_office_access: report.office_access report.office_access.ruling
system_setting: settings.access_ruling_mdrrmo_full_sakuna.apply settings.advisory_push.update settings.branding.update
  settings.case_notice_ruling_relief_waiting_notice.apply settings.catalog_dokyu_two_services.apply settings.resident_case_notices.update
  settings.retention.update sitrep.schedule
alert_advisory: alert.adopt alert.approve alert.complete_followup alert.create alert.edit alert.followup alert.notices_retired
  alert.outreach alert.publication_recorded alert.publish alert.review alert.supersede alert.withdraw
alert_community: alert.community
alert_membership: alert.membership
app_content: app_content.banner.create app_content.banner.delete app_content.banner.discard app_content.banner.edit
  app_content.banner.hide app_content.banner.publish app_content.poster.create app_content.poster.delete app_content.poster.discard
  app_content.poster.edit app_content.poster.hide app_content.poster.publish app_content.text.create app_content.text.delete
  app_content.text.discard app_content.text.edit app_content.text.hide app_content.text.publish app_content.welcome.discard
  app_content.welcome.edit app_content.welcome.publish
barangay_update: barangay_update.decide barangay_update.submit
service: program.window service.archive service.copy service.create service.delete service.fill_description service.mark_sample
  service.pause service.processing_days_set service.publish service.restore service.resume service.save_draft
centre_configuration: centre_configuration.create centre_configuration.evidence centre_configuration.inventory
  centre_configuration.original_attach centre_configuration.original_unlink centre_configuration.policy centre_configuration.rebind
  centre_configuration.submit centre_configuration.withdraw
centre_original_intent: centre_original.cancel_fence centre_original.commit centre_original.reserve
centre_readiness: readiness.decision readiness.material readiness.submit
readiness_assignment: readiness.assignment
evacuation_centre: evacuation_centre.create evacuation_centre.delete evacuation_centre.update evacuee_profiling.export
  evacuee_profiling.export_refused readiness.assignment
centre_review: centre_review.decide centre_review.invalidate centre_review.prepare centre_review.provenance centre_review.recapture
  centre_review.revoke centre_review.submit centre_review.terminal_fence
centre_import: centre_import.failed centre_import.skip
centre_profile: centre_profile.adopt centre_profile.create centre_profile.edit centre_profile.share centre_profile.status
  centre_profile.withdraw
command_incident: command.admission command.cancel command.chat_message command.closure command.dispatch command.edit command.handoff_ack
  command.handoff_request command.intake command.legacy_adopt command.link command.response command.review command.verify
  command_incident.report
command_resource: command.resource_check command.resource_create command.resource_save
balita_export: balita.export balita.export_refused
post_comment: comment.hide comment.reply comment.reply_remove comment.reply_update comment.restore demo_cleanup.comment_removed
post: demo_cleanup.post_removed post.archive post.create post.delete post.publish post.publish_scheduled post.schedule post.unschedule
  post.update
post_category: category.create category.update
event: event.archive event.create event.delete event.publish event.update
coordination_contact: coordination.adopt coordination.availability coordination.create coordination.edit coordination.order
  coordination.publish coordination.revoke coordination.verify coordination.withdraw
damage_assessment: damage.correction damage.create damage.save damage.submit damage.validate
damage_event: damage.event_create disaster.affected_export disaster.create disaster.update
directory_office: directory_office.create directory_office.delete directory_office.update
official: official.create official.delete official.update
office_hours: office_hours.update
barangay_hall: barangay_hall.update
disaster_sitrep: disaster.sitrep
centre_team: centre_team.set
duplicate_candidate: duplicate.reopen duplicate.settle duplicate_candidate.answer
evacuation_access: evacuation.assign_scope
evacuation_family: evacuation.arrive evacuation.assistance_followup_complete evacuation.assistance_record evacuation.checkout
  evacuation.depart evacuation.draft_create evacuation.draft_edit evacuation.physical_arrival_attested_manual
  evacuation.physical_arrival_attested_resident_qr evacuation.physical_checkout_attested_manual
  evacuation.physical_checkout_attested_resident_qr evacuation.physical_departure_attested_manual
  evacuation.physical_departure_attested_resident_qr evacuation.physical_receipt_attested_manual
  evacuation.physical_receipt_attested_resident_qr evacuation.receive evacuation.register_identity_only evacuation.transfer_cancel
  evacuation.transfer_reserve evacuation_family.assistance_request synthetic_arrival.arrive synthetic_arrival.confirm
  synthetic_arrival.draft_create synthetic_arrival.draft_edit synthetic_arrival.fence synthetic_checkout.checkout
  synthetic_checkout.checkout_draft_create synthetic_checkout.checkout_draft_edit synthetic_checkout.checkout_fence
  synthetic_checkout.checkout_observe
report_improvement: report.improvement_close report.improvement_create report.improvement_save
disaster_report: report.export report.generate
request: request.appeal request.chat_message request.claim request.claim_code_reissue request.create request.details_correct request.fee
  request.link_resident request.payment request.requirement request.requirement_replace request.resubmit request.transition
  request.unclaim request.walk_in request.withdraw
import: import.finish import.rows import.rows_download import.start import.undo
notification_template: notification_template.update
broadcast: broadcast.cancel broadcast.create
overview_export: overview.export overview.export_refused
tulong_programme: tulong.budget_removed tulong.budget_set
payment: payment.mark_paid payment.refund
reconciliation: payment.reconcile payment.reconcile_note
preparedness_assessment: preparedness.publish preparedness.update
registry_export: registry.export
registry_report: registry.report
resident: resident.create resident.mobile_change resident.mobile_remove resident.photo_remove resident.photo_set resident.profile_update
  resident.register resident.transfer resident.update verification.revoke
relief_warehouse: relief.warehouse_reference relief.warehouse_reference_edit
relief_item: relief.item_reference relief.item_reference_edit
relief_cycle: relief.cycle_archived relief.cycle_closed relief.cycle_reference relief.cycle_reference_edit relief.cycle_unarchived
relief_lot: relief.lot_reference relief.lot_reference_edit relief.stock_adjustment relief.stock_expiry relief.stock_opening
  relief.stock_quarantine relief.stock_receive relief.stock_transfer relief.stock_unquarantine
relief_request: relief.draft_create relief.draft_edit relief.request_review relief_request.draft_create relief_request.draft_submit
  relief_request.draft_update
relief_intake: relief_decision.make_up_approved relief_decision.make_up_refused relief_decision.waiting_list
  relief_decision.waiting_list_removed relief_intake.appeal relief_intake.create relief_intake.distribution_reference
  relief_intake.start_assessment relief_intake.submit relief_intake.update
relief_operation: relief_coverage.add_entry relief_coverage.approve relief_coverage.correct_entry relief_coverage.decline
  relief_coverage.review relief_physical.cancel relief_physical.deliver relief_physical.expire relief_physical.receive
  relief_physical.release relief_physical.reserve relief_physical.resolve_variance relief_rules.map
relief_intake_assignment: relief_intake.assign relief_intake.revoke
relief_distribution_reference: relief_qr.generate
relief_rule: relief_rules.move relief_rules.publish relief_rules.revoke relief_rules.save_draft
staff_export: export.create
chat_settings: chat.settings
chat_quick_reply: chat.quick_reply.create chat.quick_reply.delete chat.quick_reply.update
resident_id: resident_id.issue resident_id.reinstate resident_id.reissue resident_id.suspend
id_template: id_template.update
household: household.create household.member_add household.member_remove household.member_update household.update
family_vulnerability: family_vulnerability.update vulnerability.update
incident: incident.report incident.transition
hotline: hotline.create hotline.delete hotline.update
advisory: advisory.archive advisory.create advisory.publish advisory.update
sakuna_export: sakuna.export
staff_notice: staff_notice.announce
privacy_settings: privacy_settings.update
problem_report: problem_report.close problem_report.create problem_report.reply problem_report.write_back
faq: faq.create faq.delete faq.update
privacy_request: privacy_request.account_deletion privacy_request.complete privacy_request.create privacy_request.decline
  privacy_request.record privacy_request.verify
verification_submission: verification.approve verification.reject verification.request_info verification_submission.respond
  verification_submission.submit
master_file: master_file.add master_file.remove
wallet_id: wallet_id.add wallet_id.remove wallet_id.update
signature: signature.remove signature.set
file: file.upload
`;
/** Agreed with the server for the version after it (26 Dec 2026). */
const NEW_CHANGES = `
retention_sweep: retention.sweep
service: service.window_close
privacy_request: privacy_request.erase
system_setting: settings.retention.stop
role: role.reset
household: household.combine
`;
/** The actions that only look something up. */
const LOOKS = `
staff_user: view_as.start
centre_import: centre_import.results_read
centre_profile: centre_profile.context_read centre_profile.history_read centre_profile.list_read centre_profile.read
command_incident: command.reporter_read command_incident.admission_read command_incident.chat_read
coordination_access: coordination.scope_read
access_catalogue: coordination.catalogue_read
coordination_contact: coordination.audit_read coordination.context_read coordination.history_read coordination.list coordination.read
family: evacuation.identity_lookup family.evacuation_identity_list family.evacuation_identity_read family.synthetic_arrival_list
  family.synthetic_arrival_read
file: file.url_issue
preparedness_assessment: preparedness.history_read preparedness.read
relief_distribution_reference: relief_qr.resolve
id_scan: id_scan.list resident_id.scan
family_vulnerability: vulnerability.history_read vulnerability.read
resident: resident.list resident.privacy_search resident.read resident.registry_list resident.requests_read resident.search
household: household.applications_read household.combine_view household.list household.read
barangay_update: barangay_update.families_list barangay_update.list barangay_update.people_list barangay_update.proof_read
  barangay_update.read
import: import.rows_read
duplicate_candidate: duplicate_candidate.list duplicate_candidate.read
verification_submission: verification_submission.list verification_submission.read
delivery_log: delivery_log.list
resident_id: resident_id.list resident_id.read
wallet_id: wallet_id.type_holders_read
request: request.chat_read request.list request.payout_list request.pickup_list request.read
request_chat: request_chat.list
payment: payment.list payment.read
incident: incident.list incident.photo_read incident.read incident.register_list
disaster: disaster.evacuee_records_read
evacuation_family: evacuation_family.arrival_options_read evacuation_family.arrival_read evacuation_family.assistance_read
  evacuation_family.assistance_requests_list evacuation_family.assistance_requests_read evacuation_family.checkout_options_read
  evacuation_family.checkout_read evacuation_family.history_read evacuation_family.list evacuation_family.read
  evacuation_family.synthetic_checkout_list evacuation_family.synthetic_checkout_read evacuation_family.transfer_inbox_list
  evacuation_family.transfer_options_read evacuation_family.transfer_read
evacuation_assistance: evacuation_assistance.history_read
evacuation_planning_source: evacuation_planning_source.read
centre_readiness: centre_readiness.command_read centre_readiness.read
relief_intake: relief_intake.list relief_intake.read
barangay: barangay.damage_families_read
alert_community: alert_community.candidates_read alert_community.members_read
resident_user: resident_user.alert_target_read
privacy_request: privacy_request.list privacy_request.read
problem_report: problem_report.list problem_report.read
`;
/** "role: role.create role.delete" → ["role.create", "role"], ["role.delete", "role"]; a line that goes on starts with two spaces. */
const pairs = (list: string) =>
  list
    .trim()
    .replace(/\n {2}/g, ' ')
    .split('\n')
    .flatMap((line) => {
      const [entity, actions] = line.split(': ');
      return actions.split(' ').map((action) => [action, entity] as const);
    });
const ALL = [...pairs(CHANGES), ...pairs(NEW_CHANGES), ...pairs(LOOKS)];

const AT = '2026-12-26T02:00:00.000Z';
const entry = (action: string, entity: string, extra: Partial<AuditEntry> = {}): AuditEntry => ({
  id: 'e-1',
  at: AT,
  actor_user_id: 'u-1',
  actor_person_id: 'p-1',
  actor_name: 'MSWDO Staff 2',
  viewing_as_person_id: null,
  viewing_as_name: null,
  actor_label: null,
  action,
  entity,
  entity_id: 'r-1',
  request_id: null,
  ...extra,
});
const says = (action: string, entity: string, before: unknown = null, after: unknown = null, extra: Partial<AuditEntry> = {}) =>
  auditSentence(entry(action, entity, { before, after, ...extra }));
/** A resident's own change in the app: the server saves their account, and no staff member. */
const resident: Partial<AuditEntry> = { actor_name: 'Resident', actor_person_id: null, actor_user_id: 'account-1' };
const system: Partial<AuditEntry> = { actor_name: 'system', actor_person_id: null, actor_user_id: null };

describe('Audit log: every action of the server in words (L1, L2, L7)', () => {
  /** What an action without words would read as. */
  const code = (action: string) => {
    const s = action.replace(/[._]+/g, ' ').trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  it('has a plain sentence for each one, never its code', () => {
    const bad = ALL.map(([action, entity]) => [action, entity, says(action, entity)]).filter(
      ([action, , s]) => s === code(action) || !/^[A-Z]/.test(s) || /_|centre|programme|undefined|null|\s{2}|\.$/i.test(s),
    );
    expect(bad).toEqual([]);
  });
  it('sorts each one right: a change or only a look', () => {
    expect([...pairs(CHANGES), ...pairs(NEW_CHANGES)].filter(([action]) => isView(action))).toEqual([]);
    expect(pairs(LOOKS).filter(([action]) => !isView(action))).toEqual([]);
    // Ends like a list, but somebody was put on it.
    expect(isView('relief_decision.waiting_list')).toBe(false);
    expect(says('relief_decision.waiting_list', 'relief_intake')).toBe('Put a relief request on the waiting list');
  });
  it('names each kind of record, once, in one group of the Record box', () => {
    const kinds = AUDIT_RECORD_GROUPS.flatMap(([, records]) => Object.keys(records));
    expect(kinds.filter((k, i) => kinds.indexOf(k) !== i)).toEqual([]);
    expect([...new Set(ALL.map(([, entity]) => entity))].filter((k) => !(k in AUDIT_RECORDS))).toEqual([]);
    expect(Object.values(AUDIT_RECORDS).filter((name) => /_|centre|programme/i.test(name))).toEqual([]);
  });
  it('says what really happened, not what the code sounds like', () => {
    expect(says('request.claim', 'request')).toBe('Started working on a request');
    expect(says('request.unclaim', 'request')).toBe('Stopped working on a request');
    expect(says('command.cancel', 'command_incident')).toBe('Cancelled the dispatch for an incident');
    expect(says('alert.followup', 'alert_advisory')).toBe('Added a follow-up to an advisory');
    expect(says('evacuee_profiling.export', 'evacuation_centre')).toBe('Downloaded the evacuee list of a center');
    expect(says('sitrep.schedule', 'system_setting')).toBe('Changed how often SitReps are due');
    expect(says('relief_coverage.approve', 'relief_operation')).toBe('Decided to give relief to a family');
    // 2 Jan 2027: two households become one, and the look before it.
    expect(says('household.combine', 'household')).toBe('Combined two households');
    expect(says('household.combine_view', 'household')).toBe('Looked at two households before combining them');
    expect(isView('household.combine')).toBe(false);
  });
  it('says how a check, a closing or a decision ended', () => {
    const checked = (decision: string) => says('command.verify', 'command_incident', { phase: 'received' }, { triage: { decision } });
    expect(checked('validate')).toBe('Validated an incident');
    expect(checked('duplicate')).toBe('Marked an incident as a duplicate');
    expect(checked('not_actionable')).toBe('Marked an incident as not actionable');
    expect(checked('needs_information')).toBe('Asked for more details on an incident');
    expect(checked('something new')).toBe('Checked an incident');
    const closing = (from: string, to: string) => says('command.review', 'command_incident', { phase: from }, { phase: to });
    expect(closing('closure_review', 'closed')).toBe('Approved closing an incident');
    expect(closing('closure_review', 'responding')).toBe('Sent back the request to close an incident');
    expect(closing('closed', 'received')).toBe('Reopened an incident');
    expect(says('request.transition', 'request', { status: 'Submitted' }, { status: 'Under Review' })).toBe(
      'Changed a request from Submitted to Under Review',
    );
    expect(says('barangay_update.decide', 'barangay_update', {}, { update: { status: 'Rejected' } })).toBe('Rejected a barangay update');
    expect(says('duplicate.settle', 'duplicate_candidate', {}, { resolution: 'same' })).toBe(
      'Settled a possible duplicate as the same person',
    );
  });
  it('tells a broadcast sent now from one that goes out later', () => {
    const broadcast = (scheduled_at: string) =>
      says('broadcast.create', 'broadcast', null, { title: 'Classes are suspended', scheduled_at });
    expect(broadcast(AT)).toBe('Sent the broadcast “Classes are suspended”');
    expect(broadcast('2026-12-28T02:00:00.000Z')).toBe('Scheduled the broadcast “Classes are suspended”');
  });
  it('says which details changed, by their names and never by their values (L6)', () => {
    const edit = { changed: ['complete_address', 'occupation'], complete_address: '[withheld]' };
    expect(says('resident.update', 'resident', {}, edit)).toBe('Changed a resident’s address and occupation');
    expect(says('resident.update', 'resident')).toBe('Changed a resident’s details');
    expect(says('resident.profile_update', 'resident', null, null, { ...resident, changed: ['mobile'] })).toBe(
      'Resident changed their mobile number in the app',
    );
    expect(says('household.update', 'household', null, { fields: ['electricity_source'] })).toBe('Changed a household’s electricity');
    expect(says('household.update', 'household', null, null, resident)).toBe('Resident changed their household’s details in the app');
  });
  it('does not say that a family changed its address when the app only sent the whole household form', () => {
    const fields = ['household.sitio_purok', 'household.complete_address', 'household.number_of_rooms'];
    const save = (extra: Partial<AuditEntry> = {}) => says('household.update', 'household', null, { fields }, { ...resident, ...extra });
    expect(save()).toBe('Resident saved their household’s details in the app');
    // The next server copies the names that were sent. A shorter list is what changed.
    expect(save({ changed: fields })).toBe('Resident saved their household’s details in the app');
    expect(save({ changed: ['number_of_rooms'] })).toBe('Resident changed their household’s number of rooms in the app');
    expect(says('household.update', 'household', null, { fields: ['other_families'] }, resident)).toBe(
      'Resident changed their household’s other families in the house in the app',
    );
  });
  it('calls them family members when the resident changed them in the app, as the app does', () => {
    const did = (verb: string, by: Partial<AuditEntry> = {}) =>
      says('household.member_' + verb, 'household', null, { fields: ['first_name', 'birthdate'] }, by);
    expect(did('add', resident)).toBe('Resident added a family member in the app');
    expect(did('update', resident)).toBe('Resident changed a family member’s details in the app');
    expect(did('remove', resident)).toBe('Resident removed a family member in the app');
    expect(did('add')).toBe('Added a household member');
    expect(did('update')).toBe('Changed a household member');
  });
  it('says that a request went back to the list by itself, and why; by hand somebody stopped working on it', () => {
    const back = (because?: string, claimed_by: string | null = 'MSWDO Staff 2') =>
      says('request.unclaim', 'request', { claimed_by }, { claimed_by: null, ...(because ? { because } : {}) });
    expect(back()).toBe('Stopped working on a request');
    expect(back('account_off')).toBe('A request MSWDO Staff 2 was working on went back to the list, because their account is off');
    expect(back('access_changed')).toBe('A request MSWDO Staff 2 was working on went back to the list, because their access changed');
    // A reason that came later, or an entry without the name: only what is sure.
    expect(back('something_new')).toBe('A request MSWDO Staff 2 was working on went back to the list');
    expect(back('account_off', null)).toBe('A request went back to the list');
  });
  it('says what a role is called now when the server renamed it, and who changed a title by hand', () => {
    const named = (extra: Partial<AuditEntry> = {}) =>
      says('staff_user.update', 'staff_user', { name: 'Ana', role: 'Relief stocks' }, { name: 'Ana', role: 'Relief Stock Officer' }, extra);
    expect(named(system)).toBe("Ana's role is now called Relief Stock Officer");
    expect(named()).toBe("Set Ana's role title to Relief Stock Officer");
    expect(says('staff_user.update', 'staff_user', { role: 'A' }, { role: 'B' }, system)).toBe("A staff member's role is now called B");
  });
  it('says how many people were checked in or out and where, once the server saves it (W50)', () => {
    const desk = (action: string, after: object = {}) => says('evacuation.' + action, 'evacuation_family', null, after);
    const here = { people: 5, centre_name: 'Tawad Elementary School' };
    expect(desk('checkout', here)).toBe('Checked out 5 people of a family from Tawad Elementary School');
    expect(desk('arrive', { ...here, people: 1 })).toBe('Checked in 1 person of a family at Tawad Elementary School');
    expect(desk('depart', here)).toBe('Recorded that 5 people of a family left Tawad Elementary School for another center');
    expect(desk('receive', here)).toBe('Received 5 people of a family at Tawad Elementary School from another center');
    expect(desk('checkout', { version: 3 })).toBe('Checked out an evacuee family');
  });
  it('says which file was opened (L13)', () => {
    const opened = (purpose: string) => says('file.url_issue', 'file', null, { purpose });
    expect(opened('id_scan')).toBe('Opened a resident’s ID photo');
    expect(opened('selfie')).toBe('Opened a resident’s selfie');
    expect(opened('requirement')).toBe('Opened a document of a request');
    expect(opened('something_new')).toBe('Opened a file');
    expect(says('file.upload', 'file', null, { purpose: 'id_scan' }, resident)).toBe('Resident uploaded an ID photo');
    expect(says('file.upload', 'file', null, { purpose: 'signature' })).toBe('Uploaded a signature');
  });
  it('says what the system did by itself, and only calls it System (L21, L22)', () => {
    expect(actorName(entry('retention.sweep', 'retention_sweep', system))).toBe('System');
    expect(actorName(entry('x', 'alert_advisory', { ...system, actor_name: 'system (BE-24 publication snapshot)' }))).toBe('System');
    expect(actorName(entry('x', 'role', { ...system, actor_name: null }))).toBe('System');
    // A person's name that only begins like it stays.
    expect(actorName(entry('x', 'role', { actor_name: 'Systema Cruz' }))).toBe('Systema Cruz');
    expect(actorLabel(entry('x', 'role', { actor_name: 'Super Admin', viewing_as_name: 'MSWDO Staff' }))).toBe(
      'Super Admin, viewing as MSWDO Staff',
    );
    // "Looked at the portal as MSWDO Staff" names them already.
    expect(actorLabel(entry('view_as.start', 'staff_user', { actor_name: 'Super Admin', viewing_as_name: 'MSWDO Staff' }))).toBe(
      'Super Admin',
    );
    expect(actorSmall(entry('x', 'role', { viewing_as_name: 'MSWDO Staff', actor_role: 'Super Admin' }))).toBe('viewing as MSWDO Staff');
    expect(actorSmall(entry('x', 'role', { actor_name: 'Ana Cruz', actor_role: 'MSWDO staff' }))).toBe('MSWDO staff');
    // Many accounts are named after their role: it isn't said twice.
    expect(actorSmall(entry('x', 'role', { actor_name: 'MSWDO Staff', actor_role: 'MSWDO staff' }))).toBe('');
    const night = (after: unknown) => says('retention.sweep', 'retention_sweep', null, after);
    expect(night({ files_expired: 12, staff_notices_removed: 1, deleted: { payments: 1, incident_reports: 0 } })).toBe(
      'Daily clean-up: removed 12 old files, 1 old notice and 1 payment',
    );
    expect(night({ files_expired: 0, deleted: {} })).toBe('Daily clean-up: nothing was removed');
    expect(says('service.window_close', 'service', null, { to: '2026-12-20' })).toBe('Closed a program: its last day has passed');
  });
  it('names the retention rule that changed, in an old entry and in a new one', () => {
    const rule = (record: string, label: string, set_at: string) => ({ record, label, keep_days: 3650, set_at });
    const old = entry('settings.retention.update', 'system_setting', {
      entity_id: 'retention',
      before: rule('payments', 'Payments', '1'),
      after: { incident_reports: rule('incident_reports', 'Incident reports', '2'), payments: rule('payments', 'Payments', '3') },
    });
    expect(auditSentence(old)).toBe('Changed how long payments are kept');
    expect(retentionRule(old)?.record).toBe('payments');
    const now = entry('settings.retention.stop', 'system_setting', {
      entity_id: 'retention:audit_log',
      before: { keep_days: 30 },
      after: {},
    });
    expect(auditSentence(now)).toBe('Stopped the new rule for how long audit log entries are kept');
  });
  it('keeps the capitals of names inside a sentence (L30)', () => {
    expect(says('resident_id.read', 'resident_id')).toBe('Opened a Resident ID');
    expect(says('faq.create', 'faq')).toBe('Added an FAQ question');
    expect(says('post.create', 'post')).toBe('Added a Balita post');
  });
});

describe('Names of fields in the log', () => {
  it('reads a saved field as staff call it, each name once', () => {
    expect(fieldNames(['complete_address', 'completeAddress', 'personal.civil_status', 'number_of_rooms'])).toEqual([
      'Address',
      'Civil status',
      'Number of rooms',
    ]);
    expect(fieldsSaid(['is_pwd', 'birthdate'])).toBe('PWD and date of birth');
    expect(fieldsSaid(['a', 'b', 'c', 'd', 'e'])).toBe('a, b, c and 2 more');
    expect(fieldsSaid([])).toBe('');
    expect(listed(['Tawad'])).toBe('Tawad');
  });
});

describe('Audit log: the record a row is about (L4, L8, L13)', () => {
  const record = (entity: string, id: string, label: string | null, more: object = {}) => ({ entity, id, label, exists: true, ...more });
  it('takes the record, its number and its page from the server', () => {
    const e = entry('resident.update', 'resident', { record: record('resident', 'r-1', 'MM-RES-2026-0001') });
    expect(auditRecord(e)).toEqual({ text: 'MM-RES-2026-0001', link: '/residents/resident/r-1', query: null });
    expect(recordKind(e, 'MM-RES-2026-0001')).toBe('Resident');
    const request = entry('request.transition', 'request', { record: record('request', 'q-1', 'TUL-2026-0014', { tab: 'tulong' }) });
    expect(auditRecord(request)).toEqual({ text: 'TUL-2026-0014', link: '/requests/tulong/q-1', query: null });
    const house = entry('household.update', 'household', {
      record: record('household', 'h-1', null),
      resident: { id: 'r-1', number: 'MM-RES-2026-0001' },
    });
    expect(auditRecord(house)).toEqual({ text: 'Household of MM-RES-2026-0001', link: '/residents/household/h-1', query: null });
    expect(recordKind(house, 'Household of MM-RES-2026-0001')).toBe('');
  });
  it('gives no link to a record that is gone, and keeps its name', () => {
    const gone = entry('post.update', 'post', { record: { entity: 'post', id: 'b-1', label: 'Coastal cleanup', exists: false } });
    expect(auditRecord(gone)).toEqual({ text: 'Coastal cleanup', link: null, query: null });
    expect(auditRecord(entry('post.delete', 'post', { before: { title: 'Coastal cleanup' } })).link).toBeNull();
  });
  it('says and opens what it can with an older server', () => {
    expect(auditRecord(entry('resident.update', 'resident'))).toEqual({ text: 'Resident', link: '/residents/resident/r-1', query: null });
    expect(auditRecord(entry('relief_intake.submit', 'relief_intake')).link).toBe('/sakuna/relief-and-logistics/needs/r-1');
    expect(auditRecord(entry('duplicate.settle', 'duplicate_candidate'))).toMatchObject({
      link: '/residents/duplicate-accounts',
      query: { open: 'r-1' },
    });
    // A request opens under its own section only, which the entry says by its number or not at all.
    expect(auditRecord(entry('request.fee', 'request')).link).toBeNull();
    expect(auditRecord(entry('request.fee', 'request', { after: { reference: 'DOK-2026-1188' } }))).toEqual({
      text: 'DOK-2026-1188',
      link: '/requests/dokyu/r-1',
      query: null,
    });
    // A payment has no page of its own: the transactions, searched for its number.
    expect(auditRecord(entry('payment.mark_paid', 'payment', { after: { ref: 'PAY-2026-0020' } }))).toEqual({
      text: 'PAY-2026-0020',
      link: '/payments/transactions',
      query: { q: 'PAY-2026-0020' },
    });
    // A file leads to what it belongs to.
    const photo = entry('file.url_issue', 'file', {
      after: { purpose: 'id_scan', attached_to: { entity: 'verification_submission', entity_id: 'v-1' } },
    });
    expect(auditRecord(photo)).toEqual({ text: 'Verification', link: '/residents/verification/v-1', query: null });
    // What a resident changed about a family member is filed under that member, who has no page.
    expect(auditRecord(entry('household.member_update', 'household', resident)).link).toBeNull();
    // A record opened by its number: the number is its name.
    expect(auditRecord(entry('resident.read', 'resident', { entity_id: 'MM-RES-2026-0001' })).text).toBe('MM-RES-2026-0001');
  });
  it('opens the history of that record, and none where there is no record', () => {
    expect(historyOf(entry('role.update', 'role', { entity_id: 'tourism' }))).toEqual({ entity: 'role', id: 'tourism' });
    const photo = entry('file.url_issue', 'file', { record: record('verification_submission', 'v-1', null) });
    expect(historyOf(photo)).toEqual({ entity: 'verification_submission', id: 'v-1' });
    expect(historyOf(entry('resident.search', 'resident', { entity_id: null }))).toBeNull();
    const needs = entry('family_vulnerability.update', 'family_vulnerability', {
      entity_id: null,
      resident: { id: 'r-1', number: 'MM-RES-2026-0001' },
    });
    expect(historyOf(needs)).toEqual({ entity: 'resident', id: 'r-1' });
  });
  it('offers a link only to someone who can open that page', () => {
    const who = (tab: string, sub: string): Person => ({
      id: 'p-1',
      name: 'Synthetic staff',
      role: 'Descriptive title',
      superAdmin: false,
      scope: 'lgu',
      tabs: { [tab]: { subs: [sub], items: {} } },
    });
    const pages: [string, string, string][] = [
      ['/residents/resident/r-1', 'residents', 'resident-registry'],
      ['/residents/household/h-1', 'residents', 'households'],
      ['/residents/verification/v-1', 'residents', 'verification-queue'],
      ['/requests/tulong/q-1', 'tulong', 'applications'],
      ['/requests/dokyu/q-1', 'dokyu', 'request-queue'],
      ['/payments/transactions', 'payments', 'transactions'],
      ['/sakuna/relief-and-logistics/needs/n-1', 'sakuna', 'relief-and-logistics'],
    ];
    for (const [link, tab, sub] of pages) {
      expect([link, auditLinkOpens(who(tab, sub), link)]).toEqual([link, true]);
      expect([link, auditLinkOpens(who('access', 'audit-log'), link)]).toEqual([link, false]);
    }
  });
});

describe('Audit log: the same look again and again is one line (L12, L28, L29)', () => {
  const look = (id: string, at: string, extra: Partial<AuditEntry> = {}) =>
    entry('request_chat.list', 'request_chat', { id, at, entity_id: null, ...extra });
  it('counts the repeats and says since when, also with others in between', () => {
    const lines = foldRepeats([
      look('a3', '2026-12-26T02:02:00Z'),
      look('b1', '2026-12-26T02:01:30Z', { actor_user_id: 'u-2' }),
      look('a2', '2026-12-26T02:01:00Z'),
      look('a1', '2026-12-26T02:00:00Z'),
    ]);
    expect(lines.map((l) => [l.e.id, l.times, l.since])).toEqual([
      ['a3', 3, '2026-12-26T02:00:00Z'],
      ['b1', 1, '2026-12-26T02:01:30Z'],
    ]);
  });
  it('starts a new line after a pause, and on another day', () => {
    expect(foldRepeats([look('b', '2026-12-26T02:10:00Z'), look('a', '2026-12-26T02:00:00Z')])).toHaveLength(2);
    // 12:00 and 11:59 at night in the town: two days.
    expect(foldRepeats([look('b', '2026-12-25T16:00:00Z'), look('a', '2026-12-25T15:59:00Z')])).toHaveLength(2);
  });
  it('puts the steps of one check-in or check-out under the line that ended it (W50)', () => {
    const desk = (id: string, action: string, at: string, extra: Partial<AuditEntry> = {}) =>
      entry('evacuation.' + action, 'evacuation_family', { id, at: `2026-12-26T${at}Z`, entity_id: 'f-1', ...extra });
    const lines = foldRepeats([
      desk('o3', 'checkout', '02:23:20'),
      desk('o2', 'physical_checkout_attested_manual', '02:23:10'),
      desk('o1', 'draft_create', '02:22:00'),
      desk('i3', 'arrive', '02:10:00'),
      desk('x1', 'draft_create', '02:09:30', { entity_id: 'f-2' }),
      desk('i2', 'physical_arrival_attested_resident_qr', '02:09:00'),
      desk('i1', 'draft_create', '02:08:00', { actor_user_id: 'u-2' }),
      desk('i0', 'draft_edit', '01:30:00'),
    ]);
    // Another family's, a colleague's, and one that was started long before stay lines of their own.
    expect(lines.map((l) => [l.e.id, l.steps.map((s) => s.id)])).toEqual([
      ['o3', ['o2', 'o1']],
      ['i3', ['i2']],
      ['x1', []],
      ['i1', []],
      ['i0', []],
    ]);
  });
  it('never folds a change: off, on and off again are three', () => {
    const off = (id: string, at: string) => entry('staff_user.update', 'staff_user', { id, at, after: { disabled_at: 'x' } });
    expect(foldRepeats([off('c', '2026-12-26T02:00:20Z'), off('b', '2026-12-26T02:00:10Z'), off('a', AT)])).toHaveLength(3);
  });
});
