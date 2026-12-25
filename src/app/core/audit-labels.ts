import { can, canOpenSub, type Person } from './access';
import { DOMAINS } from './office-access-api';
import { fmtDate } from './dates';
import { peso } from './money';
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
  /** What the record was before and after the change (staff accounts carry the person's name and role). */
  before?: unknown;
  after?: unknown;
  /**
   * Backend 1f26626 (19 Dec 2026), on a role or staff account entry only: true when that role or account no longer
   * exists, false while it does. Absent from an older server, and then the portal works it out as before.
   */
  entity_deleted?: boolean;
}

/** Record types, as staff call them. */
export const AUDIT_RECORDS: Readonly<Record<string, string>> = {
  advisory: 'Advisory',
  alert_advisory: 'Alert',
  alert_community: 'Alert community',
  alert_membership: 'Alert community members',
  access_catalogue: 'Permission list',
  app_content: 'App content',
  barangay: 'Barangay',
  barangay_hall: 'Barangay hall',
  barangay_update: 'Barangay update',
  broadcast: 'Broadcast',
  centre_profile: 'Evacuation center profile',
  centre_readiness: 'Center readiness',
  command_incident: 'Incident',
  command_office_access: 'Command office access',
  command_resource: 'Response resource',
  coordination_access: 'Emergency contacts access',
  coordination_contact: 'Emergency contact',
  damage_assessment: 'Damage assessment',
  damage_event: 'Damage event',
  directory_office: 'Directory office',
  disaster: 'Disaster',
  duplicate_candidate: 'Possible duplicate',
  evacuation_access: 'Evacuation access',
  evacuation_centre: 'Evacuation center',
  evacuation_family: 'Evacuee family',
  event: 'Event',
  family: 'Family',
  family_vulnerability: 'Family vulnerability',
  faq: 'FAQ question',
  file: 'File',
  hotline: 'Hotline',
  household: 'Household',
  import: 'Import',
  incident: 'Incident report',
  notification_template: 'Notification template',
  office_hours: 'Office hours',
  official: 'Elected official',
  payment: 'Payment',
  post: 'News post',
  post_category: 'Category',
  post_comment: 'Comment',
  preparedness_assessment: 'Preparedness assessment',
  privacy_request: 'Privacy request',
  privacy_settings: 'Privacy request settings',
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
  relief_request: 'Relief request draft',
  relief_warehouse: 'Warehouse',
  request: 'Service request',
  request_chat: 'Request chat',
  resident: 'Resident',
  resident_id: 'Resident ID',
  role: 'Role',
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
  'staff_user.password_change': 'Changed their own password',
  'service.fill_description': 'Description filled in from the app',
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
  'payment.mark_paid': 'Marked a payment paid',
  'payment.refund': 'Refunded a payment',
  'payment.reconcile': 'Reconciled a day of payments',
  'payment.reconcile_note': 'Added a note to a reconciled payment',
  'request.fee': 'Set a request fee',
  'request.transition': 'Moved a request to its next status',
  'problem_report.reply': 'Replied to a problem report',
  'problem_report.close': 'Closed a problem report',
  'problem_report.write_back': 'Resident wrote back on a problem report',
  'privacy_request.verify': 'Checked the identity for a privacy request',
  'privacy_request.complete': 'Completed a privacy request',
  'privacy_request.decline': 'Declined a privacy request',
  'privacy_request.record': 'Recorded a privacy request',
  'resident.privacy_search': 'Searched residents for a privacy request',
  'privacy_settings.update': 'Changed the privacy request settings',
  'office_hours.update': 'Changed the office hours',
  'post.schedule': 'Scheduled a news post',
  'post.unschedule': 'Took a news post off its schedule',
  'post.publish_scheduled': 'Published a scheduled news post',
  'comment.hide': 'Hid a comment',
  'comment.restore': 'Showed a comment again',
  'comment.reply': 'Replied to a comment',
  'comment.reply_update': 'Changed a reply to a comment',
  'comment.reply_remove': 'Removed a reply to a comment',
  'file.upload': 'Uploaded a file',
  'file.url_issue': 'Opened a file',
  'alert.notices_retired': 'Retired old alert notices',
  'access.retired_subs.normalise': 'Tidied old permission entries',
  'access.reset': 'Put the sample staff back to their starting access',
};

/** Last part of the action key → past-tense verb. */
const VERBS: Readonly<Record<string, string>> = {
  create: 'Added',
  update: 'Updated',
  edit: 'Edited',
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
const article = (thing: string) => (/^[aeiou]/.test(thing) ? 'an ' : 'a ') + thing;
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
/** The record type inside a sentence: "home banner", "FAQ question". */
function thingOf(action: string, entity: string): string {
  const kind = entity === 'app_content' ? APP_CONTENT_KINDS[action.split('.')[1]] : undefined;
  return (
    kind ??
    recordLabel(entity)
      .toLowerCase()
      .replace(/^faq\b/, 'FAQ')
  );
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
  // Flow 4 (17 Dec 2026): the server's own setting changes ("settings.case_notice_ruling_….apply") in words.
  if (action.startsWith('settings.') && action.endsWith('.apply')) return 'Applied a settings update';
  const last = action.split('.').pop() ?? '';
  const thing = thingOf(action, entity);
  if (isView(action)) return last.endsWith('list') ? 'Viewed the ' + thing + ' list' : 'Opened ' + article(thing);
  const verb = VERBS[last];
  if (verb) return verb + ' ' + article(thing);
  return sentence(words(action));
}

/** Who did it, naming the person whose access they used while viewing as someone else. */
export function actorLabel(e: AuditEntry): string {
  const who = (e.actor_name || e.actor_label || 'System')
    .replace(/^system\b/, 'System')
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (d) => fmtDate(d));
  return e.viewing_as_name ? who + ', viewing as ' + e.viewing_as_name : who;
}

/** Flow 4 (17 Dec 2026): names the audit log can use, when the reader may see them (staff by person id, contacts by id). */
export interface AuditNames {
  people: ReadonlyMap<string, string>;
  contacts: ReadonlyMap<string, string>;
  /** True when `people` holds every staff account, so a person missing from it no longer has one (their page would be empty). */
  staffComplete?: boolean;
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

/**
 * The entry as one sentence that names who and what (Flow 4): "Gave Content Editor 1 the role MDRRMO staff (was Content
 * editor)", "Set which emergency contacts Content Editor 1 can see", "Edited the emergency contact Tawad evacuation desk".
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
      return `Made a portal account for ${subjectName(e, n) || 'a staff member'}`;
    case 'staff_user.remove':
      return `Deleted ${subjectName(e, n) || 'a staff member'}'s portal account`;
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
      if (str(a['role']) && str(a['role']) !== str(b['role'])) return `Set ${who}'s role title to ${str(a['role'])}`;
      if (str(a['name']) && str(a['name']) !== str(b['name'])) return `Renamed ${str(b['name']) || 'a staff member'} to ${str(a['name'])}`;
      return `Updated ${who}'s account`;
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
    case 'role.restore':
      return `Put back the role ${str(a['title']) || e.entity_id || ''}`.trim();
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
  const contact = e.entity === 'coordination_contact' && e.entity_id ? n?.contacts.get(e.entity_id) : '';
  return contact ? base.replace(/\ban? emergency contact$/, 'the emergency contact ' + contact) : base;
}

/** The rows that hold one person's offices in one Sakuna section. */
const OFFICE_ENTITIES = new Set([
  'command_office_access',
  'alert_office_access',
  'damage_office_access',
  'report_office_access',
  'evacuation_access',
  'relief_access',
]);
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

/** The record an entry is about, by name where known, and where to open it (Admin users, or the contact's history). */
export function auditRecord(e: AuditEntry, n?: AuditNames): { text: string; link: string | null; query: Record<string, string> | null } {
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
    return { text: subjectName(e, n) || recordLabel(e.entity), ...link };
  }
  if (e.entity === 'coordination_access') {
    const id = str(obj(e.after)['person_id']);
    return { text: (id && n?.people.get(id)) || recordLabel(e.entity), ...staffLink(id, n) };
  }
  if (OFFICE_ENTITIES.has(e.entity)) {
    const id = str(obj(e.after)['person_id']) || str(obj(e.before)['person_id']);
    return { text: (id && n?.people.get(id)) || recordLabel(e.entity), ...staffLink(id, n) };
  }
  if (e.entity === 'relief_intake_assignment') {
    const id = str(obj(e.after)['target_person_id']);
    return { text: (id && n?.people.get(id)) || recordLabel(e.entity), ...staffLink(id, n) };
  }
  if (e.entity === 'coordination_contact' && e.entity_id)
    return {
      text: n?.contacts.get(e.entity_id) || recordLabel(e.entity),
      link: '/access/audit-log/operational',
      query: { contact: e.entity_id },
    };
  if (e.entity === 'payment') return { text: str(obj(e.after)['ref']) || recordLabel(e.entity), link: null, query: null };
  if (e.entity === 'role' && e.entity_id) {
    const title = str(obj(e.after)['title']) || str(obj(e.before)['title']);
    // A deleted role has no page (live test, 19 Dec 2026): not on its "Deleted the role" entry, nor on any entry before it.
    // The server says so where it can (and a role put back since is there again); else the roles list read decides.
    const gone = deletedPerServer(e) ?? (e.action === 'role.delete' || (!!n?.roles && !n.roles.has(e.entity_id)));
    return gone
      ? { text: title || recordLabel(e.entity), link: null, query: null }
      : { text: title || recordLabel(e.entity), link: '/access/roles', query: { id: e.entity_id } };
  }
  return { text: recordTitle(e) || recordLabel(e.entity), link: null, query: null };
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

/** True when this person can open a link {@link auditRecord} gives: the page's own sub function in Access control. */
export function auditLinkOpens(p: Person, link: string): boolean {
  if (link.startsWith('/access/admin-users')) return canOpenSub(p, 'access', 'admin-users');
  if (link.startsWith('/access/roles')) return canOpenSub(p, 'access', 'roles');
  // A contact's own history reads the contact's audit, which the Audit log alone does not open (live test, 19 Dec 2026).
  if (link.startsWith('/access/audit-log/operational')) return canOpenSub(p, 'access', 'audit-log') && canReadContactHistory(p);
  if (link.startsWith('/access/audit-log')) return canOpenSub(p, 'access', 'audit-log');
  return false;
}

/** Repeats of one entry (the same person doing the same thing to the same record within two minutes, as a reload does) shown once. */
export function withoutRepeats(rows: AuditEntry[]): AuditEntry[] {
  const out: AuditEntry[] = [];
  for (const x of rows) {
    const prev = out.at(-1);
    const same =
      prev &&
      prev.action === x.action &&
      prev.entity_id === x.entity_id &&
      prev.actor_user_id === x.actor_user_id &&
      prev.viewing_as_person_id === x.viewing_as_person_id &&
      // Turning an account off and then on is two changes, not a repeat (owner, 19 Dec 2026).
      JSON.stringify(prev.after ?? null) === JSON.stringify(x.after ?? null) &&
      Math.abs(Date.parse(prev.at) - Date.parse(x.at)) < 120_000;
    if (!same) out.push(x);
  }
  return out;
}
