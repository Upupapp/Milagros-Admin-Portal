import { Injectable, signal } from '@angular/core';
import { Person, can, canOpenSub } from './access';
export const CONTACT_GROUPS = ['MDRRMO', 'Responder', 'PNP', 'BFP', 'Hospital', 'Agency'] as const;
export interface CoordinationData {
  name: string;
  organization: string;
  group: (typeof CONTACT_GROUPS)[number];
  barangay: string;
  address: string;
  phone: string;
  website: string;
  availability: 'unknown' | 'reported_available' | 'reported_unavailable';
  availabilitySource: string;
  availabilityUntil: string;
  visibility: 'internal' | 'public';
  source: string;
  fallback: string;
  internalNotes: string;
}
export interface CoordinationContact {
  id: string;
  version: number;
  contentRevision: number;
  data: CoordinationData;
  verification: { revision: number; verifier: string; source: string; checkedOn: string; expiresOn: string } | null;
  publication: { revision: number; at: string; actor: string } | null;
  history: { id: string; at: string; actor: string; action: string; revision: number; source: string }[];
}
export const OPERATION_DOMAINS = ['incident', 'assessment', 'centre', 'relief', 'report', 'directory'] as const;
export const OPERATION_ACTIONS = [
  'View',
  'Edit',
  'Verify',
  'Dispatch',
  'Validate',
  'Publish',
  'Approve',
  'Release',
  'Export',
  'Close',
] as const;
export interface ObjectBoundary {
  lgu: boolean;
  barangays: string[];
  centres: string[];
  offices: string[];
  events: string[];
}
export interface OperationRule {
  domain: (typeof OPERATION_DOMAINS)[number];
  actions: string[];
  boundary: ObjectBoundary;
}
export interface OperationRole {
  id: string;
  version: number;
  name: string;
  purpose: string;
  rules: OperationRule[];
}
export interface OperationObject {
  domain: OperationRule['domain'];
  barangay: string;
  centre: string;
  office: string;
  event: string;
}
export interface CoordinationAudit {
  id: string;
  at: string;
  actor: string;
  action: string;
  entity: string;
  revision: number;
  reason: string;
  barangay: string;
}
export type DirectoryResult<T> = { ok: true; value: T } | { ok: false; code: 'denied' | 'invalid' | 'conflict'; errors: string[] };
const fail = <T>(code: 'denied' | 'invalid' | 'conflict', ...errors: string[]): DirectoryResult<T> => ({ ok: false, code, errors });
const day = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
const validDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value + 'T00:00:00Z')) &&
  new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
export const emptyCoordination = (): CoordinationData => ({
  name: '',
  organization: '',
  group: 'Agency',
  barangay: '',
  address: '',
  phone: '',
  website: '',
  availability: 'unknown',
  availabilitySource: '',
  availabilityUntil: '',
  visibility: 'internal',
  source: '',
  fallback: '',
  internalNotes: '',
});
export const directoryPermission = (p: Person, action = 'View') =>
  canOpenSub(p, 'sakuna', 'hotlines') && can(p, 'sakuna', 'Hotlines', 'View') && can(p, 'sakuna', 'Hotlines', action);
export const operationalPermission = (p: Person, item: 'Roles' | 'Permissions' | 'Audit log', action = 'View') =>
  canOpenSub(p, 'access', item === 'Audit log' ? 'audit-log' : item.toLowerCase()) &&
  can(p, 'access', item, 'View') &&
  can(p, 'access', item, action);
const contactScope = (p: Person, b: string) => !b || p.superAdmin || p.scope === 'lgu' || p.scope.includes(b);
const contactWriteScope = (p: Person, b: string) => p.superAdmin || p.scope === 'lgu' || (!!b && p.scope.includes(b));
export function contactCurrent(c: CoordinationContact, today = day()) {
  const v = c.verification;
  return !!v && v.revision === c.contentRevision && v.checkedOn <= today && v.expiresOn >= today;
}
export function contactPublished(c: CoordinationContact, today = day()) {
  return c.data.visibility === 'public' && contactCurrent(c, today) && c.publication?.revision === c.contentRevision;
}
export function reportedAvailability(c: CoordinationContact, today = day()) {
  return c.data.availability !== 'unknown' && validDay(c.data.availabilityUntil) && c.data.availabilityUntil >= today
    ? c.data.availability
    : 'unknown';
}
export function evaluateOperation(role: OperationRole, obj: OperationObject, action: string) {
  const rule = role.rules.find((r) => r.domain === obj.domain);
  if (!rule || !rule.actions.includes('View') || !rule.actions.includes(action))
    return { allowed: false, reason: 'Dedicated domain/action is not granted.' };
  const b = rule.boundary;
  if (!b.lgu && !b.barangays.length && !b.centres.length && !b.offices.length && !b.events.length)
    return { allowed: false, reason: 'No explicit object boundary is assigned.' };
  for (const [key, value] of [
    ['barangays', obj.barangay],
    ['centres', obj.centre],
    ['offices', obj.office],
    ['events', obj.event],
  ] as const)
    if (b[key].length && (!value || !b[key].includes(value)))
      return { allowed: false, reason: 'Object is outside the assigned ' + key + ' boundary.' };
  return { allowed: true, reason: 'The exercise policy allows this action within every assigned area.' };
}
export const EXERCISE_OBJECTS = {
  barangays: ['Matanglad', 'Bacolod', 'Tawad'],
  centres: ['CENTRE-EX-01', 'CENTRE-EX-02'],
  offices: ['OFFICE-EX-OPS', 'OFFICE-EX-LOGISTICS'],
  events: ['EVENT-EX-01', 'EVENT-EX-02'],
};
const boundary = (partial: Partial<ObjectBoundary>): ObjectBoundary => ({
  lgu: false,
  barangays: [],
  centres: [],
  offices: [],
  events: [],
  ...partial,
});
const rule = (domain: OperationRule['domain'], actions: string[], b: ObjectBoundary): OperationRule => ({ domain, actions, boundary: b });
const initialRoles = (): OperationRole[] => [
  {
    id: 'command',
    version: 1,
    name: 'Command coordinator',
    purpose: 'Exercise municipal incident coordination; no automatic export or role administration.',
    rules: [
      rule(
        'incident',
        ['View', 'Edit', 'Verify', 'Dispatch'],
        boundary({ lgu: true, events: ['EVENT-EX-01'], offices: ['OFFICE-EX-OPS'] }),
      ),
    ],
  },
  {
    id: 'barangay',
    version: 1,
    name: 'Barangay focal',
    purpose: 'Exercise Matanglad assessment preparation; municipal validation is separate.',
    rules: [rule('assessment', ['View', 'Edit'], boundary({ barangays: ['Matanglad'], events: ['EVENT-EX-01'] }))],
  },
  {
    id: 'responder',
    version: 1,
    name: 'Responder',
    purpose: 'Exercise assigned incident work; cannot approve relief or close municipal review.',
    rules: [rule('incident', ['View', 'Edit'], boundary({ barangays: ['Matanglad'], events: ['EVENT-EX-01'] }))],
  },
  {
    id: 'centre',
    version: 1,
    name: 'Centre manager',
    purpose: 'Exercise only assigned centre/office; no cross-centre admission authority.',
    rules: [rule('centre', ['View', 'Edit'], boundary({ centres: ['CENTRE-EX-01'], offices: ['OFFICE-EX-OPS'] }))],
  },
  {
    id: 'logistics',
    version: 1,
    name: 'Logistics office',
    purpose: 'Exercise relief preparation; approval/release remain separately granted actions.',
    rules: [rule('relief', ['View', 'Edit'], boundary({ offices: ['OFFICE-EX-LOGISTICS'], events: ['EVENT-EX-01'] }))],
  },
  {
    id: 'executive',
    version: 1,
    name: 'Executive reader',
    purpose: 'Practice summary figures for decisions, without household details or export by default.',
    rules: [rule('report', ['View'], boundary({ lgu: true, events: ['EVENT-EX-01'] }))],
  },
];
@Injectable({ providedIn: 'root' })
export class DirectoryReviewStore {
  readonly contacts = signal<CoordinationContact[]>(
    CONTACT_GROUPS.map((group, i) => ({
      id: 'CONTACT-EX-' + String(i + 1).padStart(2, '0'),
      version: 1,
      contentRevision: 1,
      data: {
        ...emptyCoordination(),
        name: 'Sample ' + group + ' coordination desk',
        organization: 'Exercise ' + group,
        group,
        barangay: i === 1 ? 'Matanglad' : '',
        source: 'Sample entry for screen review. No verified phone number or official service hours.',
        fallback: 'Consult another independently verified public directory entry; this preview supplies no emergency number.',
      },
      verification: null,
      publication: null,
      history: [],
    })),
  );
  readonly roles = signal(initialRoles());
  readonly audit = signal<CoordinationAudit[]>([]);
  private log(p: Person, action: string, entity: string, revision: number, reason: string, barangay = '') {
    this.audit.update((rows) => [
      { id: crypto.randomUUID(), at: new Date().toISOString(), actor: p.id, action, entity, revision, reason, barangay },
      ...rows,
    ]);
  }
  private copy<T>(value: T): DirectoryResult<T> {
    return { ok: true, value: structuredClone(value) };
  }
  list(p: Person) {
    return directoryPermission(p)
      ? this.contacts()
          .filter((c) => contactScope(p, c.data.barangay))
          .map((c) => structuredClone(c))
      : [];
  }
  get(p: Person, id: string): DirectoryResult<CoordinationContact> {
    const c = this.contacts().find((c) => c.id === id);
    if (!directoryPermission(p) || !c || !contactScope(p, c.data.barangay))
      return fail('denied', 'Contact is unavailable under current directory/barangay access.');
    this.log(p, 'contact.read', id, c.version, 'Protected coordination contact inspected.', c.data.barangay);
    return this.copy(c);
  }
  save(p: Person, id: string | null, expected: number, data: CoordinationData): DirectoryResult<CoordinationContact> {
    if (!directoryPermission(p, 'Edit') || !contactWriteScope(p, data.barangay))
      return fail('denied', 'Contact Edit and matching barangay scope are required.');
    const old = id ? this.contacts().find((c) => c.id === id) : null;
    if (id && (!old || !contactWriteScope(p, old.data.barangay))) return fail('denied', 'Existing contact unavailable in this scope.');
    if (old && old.version !== expected)
      return fail('conflict', 'Newer contact exists. Retained input must be compared before replacement.');
    const errors: string[] = [];
    if (!data.name.trim() || !data.organization.trim() || !data.source.trim() || !data.fallback.trim())
      errors.push('Name, organization, source and fallback path are required.');
    if (data.barangay && !EXERCISE_OBJECTS.barangays.includes(data.barangay))
      errors.push('Choose a barangay from the list, or make it a municipality-wide contact.');
    if (data.phone && !/^\+?[0-9][0-9 ()-]{5,24}$/.test(data.phone))
      errors.push('Record a sourced telephone value, or leave it blank; no placeholder telephone is generated.');
    if (data.website) {
      try {
        const u = new URL(data.website);
        if (u.protocol !== 'https:' || u.username || u.password) throw new Error();
      } catch {
        errors.push('Enter the full website address, starting with https://, with no username or password.');
      }
    }
    if (
      data.availability !== 'unknown' &&
      (!data.availabilitySource.trim() || !validDay(data.availabilityUntil) || data.availabilityUntil < day())
    )
      errors.push('Reported availability needs its own source and nonexpired PHT review day.');
    if (errors.length) return fail('invalid', ...errors);
    if (old && JSON.stringify(old.data) === JSON.stringify(data)) return this.copy(old);
    const c: CoordinationContact = {
      id: old?.id || crypto.randomUUID(),
      version: (old?.version ?? 0) + 1,
      contentRevision: (old?.contentRevision ?? 0) + 1,
      data: structuredClone(data),
      verification: null,
      publication: null,
      history: [
        ...(old?.history ?? []),
        {
          id: crypto.randomUUID(),
          at: new Date().toISOString(),
          actor: p.id,
          action: 'content saved; verification/publication reopened',
          revision: (old?.version ?? 0) + 1,
          source: data.source,
        },
      ],
    };
    this.contacts.update((rows) => (old ? rows.map((row) => (row.id === old.id ? c : row)) : [c, ...rows]));
    this.log(p, 'contact.edit', c.id, c.version, 'Content revision changed; prior verification/publication cleared.', data.barangay);
    return this.copy(c);
  }
  verify(
    p: Person,
    id: string,
    expected: number,
    input: { source: string; checkedOn: string; expiresOn: string; attested: boolean },
  ): DirectoryResult<CoordinationContact> {
    const c = this.contacts().find((c) => c.id === id);
    if (!c || !directoryPermission(p, 'Verify') || !contactWriteScope(p, c.data.barangay))
      return fail('denied', 'Directory Verify and matching scope required.');
    if (c.version !== expected) return fail('conflict', 'Contact revision changed before verification.');
    if (
      !input.attested ||
      !input.source.trim() ||
      !validDay(input.checkedOn) ||
      !validDay(input.expiresOn) ||
      input.checkedOn > day() ||
      input.expiresOn < input.checkedOn ||
      input.expiresOn < day() ||
      (!c.data.phone && !c.data.website)
    )
      return fail(
        'invalid',
        'Check a sourced phone number or website, record the day you verified it (not a future date), its expiry and source, then confirm you checked this saved version.',
      );
    if (
      c.verification?.revision === c.contentRevision &&
      c.verification.verifier === p.id &&
      c.verification.source === input.source &&
      c.verification.checkedOn === input.checkedOn &&
      c.verification.expiresOn === input.expiresOn
    )
      return this.copy(c);
    const next = {
      ...structuredClone(c),
      version: c.version + 1,
      publication: null,
      verification: {
        revision: c.contentRevision,
        verifier: p.id,
        source: input.source,
        checkedOn: input.checkedOn,
        expiresOn: input.expiresOn,
      },
    };
    next.history.push({
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      actor: p.id,
      action: 'saved contact revision verified',
      revision: next.version,
      source: input.source,
    });
    this.contacts.update((rows) => rows.map((row) => (row.id === id ? next : row)));
    this.log(p, 'contact.verify', id, next.version, input.source, c.data.barangay);
    return this.copy(next);
  }
  publish(p: Person, id: string, expected: number, published: boolean): DirectoryResult<CoordinationContact> {
    const c = this.contacts().find((c) => c.id === id);
    if (!c || !directoryPermission(p, 'Publish') || !contactWriteScope(p, c.data.barangay))
      return fail('denied', 'Dedicated Publish and matching directory scope required.');
    if (c.version !== expected) return fail('conflict', 'Contact revision changed before publication.');
    if (published && (c.data.visibility !== 'public' || !contactCurrent(c)))
      return fail('invalid', 'Save public visibility and verify this current contact revision before separately publishing.');
    if (!!c.publication === published) return this.copy(c);
    const next = {
      ...structuredClone(c),
      version: c.version + 1,
      publication: published ? { revision: c.contentRevision, at: new Date().toISOString(), actor: p.id } : null,
    };
    next.history.push({
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      actor: p.id,
      action: published ? 'public projection published' : 'public projection withdrawn',
      revision: next.version,
      source: 'Separate explicit publication action.',
    });
    this.contacts.update((rows) => rows.map((row) => (row.id === id ? next : row)));
    this.log(
      p,
      published ? 'contact.publish' : 'contact.withdraw',
      id,
      next.version,
      'Public allowlist projection changed.',
      c.data.barangay,
    );
    return this.copy(next);
  }
  publicProjection() {
    return this.contacts()
      .filter((c) => contactPublished(c))
      .map((c) => ({
        id: c.id,
        revision: c.version,
        name: c.data.name,
        organization: c.data.organization,
        group: c.data.group,
        barangay: c.data.barangay,
        phone: c.data.phone || null,
        website: c.data.website || null,
        reported_availability: reportedAvailability(c),
        source: c.data.source,
        fallback: c.data.fallback,
        verified_on: c.verification!.checkedOn,
        expires_on: c.verification!.expiresOn,
      }));
  }
  readRoles(p: Person) {
    return operationalPermission(p, 'Roles') || operationalPermission(p, 'Permissions') ? structuredClone(this.roles()) : [];
  }
  saveRule(p: Person, id: string, expected: number, rule: OperationRule, reason: string): DirectoryResult<OperationRole> {
    if (
      !operationalPermission(p, 'Permissions', 'Grant') ||
      !operationalPermission(p, 'Permissions', 'Revoke') ||
      (!p.superAdmin && p.scope !== 'lgu')
    )
      return fail('denied', 'Municipal Permissions Grant and Revoke are required.');
    const role = this.roles().find((r) => r.id === id);
    if (!role) return fail('invalid', 'Choose an existing exercise role.');
    if (role.version !== expected) return fail('conflict', 'Newer role policy exists; compare before replacing.');
    if (
      !reason.trim() ||
      !OPERATION_DOMAINS.includes(rule.domain) ||
      rule.actions.some((a) => !OPERATION_ACTIONS.includes(a as (typeof OPERATION_ACTIONS)[number])) ||
      (rule.actions.length > 0 && !rule.actions.includes('View'))
    )
      return fail('invalid', 'Record a reason and valid actions; removing View must remove every action.');
    const b = rule.boundary;
    if (!b.lgu && !b.barangays.length && !b.centres.length && !b.offices.length && !b.events.length)
      return fail('invalid', 'Choose an explicit object boundary; empty scope never means all.');
    for (const key of ['barangays', 'centres', 'offices', 'events'] as const)
      if (new Set(b[key]).size !== b[key].length || b[key].some((value) => !EXERCISE_OBJECTS[key].includes(value)))
        return fail('invalid', 'Unknown/duplicate ' + key + ' reference.');
    const old = role.rules.find((r) => r.domain === rule.domain);
    if (old && JSON.stringify(old) === JSON.stringify(rule)) return this.copy(role);
    const next = {
      ...structuredClone(role),
      version: role.version + 1,
      rules: [...role.rules.filter((r) => r.domain !== rule.domain), structuredClone(rule)],
    };
    this.roles.update((rows) => rows.map((r) => (r.id === id ? next : r)));
    this.log(p, 'exercise.policy.change', id, next.version, reason);
    return this.copy(next);
  }
  readAudit(p: Person) {
    return operationalPermission(p, 'Audit log')
      ? this.audit()
          .filter((a) => contactWriteScope(p, a.barangay))
          .map((a) => structuredClone(a))
      : [];
  }
}
