import { Injectable, signal } from '@angular/core';
import { Person, can, canOpenSub } from './access';
export interface AffectedCommunity {
  id: string;
  barangay: string;
  name: string;
}
export const EXERCISE_COMMUNITIES: AffectedCommunity[] = [
  { id: 'exercise-matanglad-a', barangay: 'Matanglad', name: 'Exercise community A' },
  { id: 'exercise-matanglad-b', barangay: 'Matanglad', name: 'Exercise community B' },
  { id: 'exercise-tawad-a', barangay: 'Tawad', name: 'Exercise community A' },
];
export type ReviewCheck = 'audience' | 'action' | 'equivalence';
export interface Outreach {
  community_id: string;
  source: string;
  confirmed_at: string;
  actor: string;
}
export interface AlertDraft {
  id: string;
  version: number;
  content_revision: number;
  title: string;
  authority: string;
  level: 'info' | 'warning' | 'danger';
  communities: string[];
  body: string;
  action: string;
  help: string;
  issued_at: string;
  expires_at: string;
  push: string;
  sms: string;
  state: 'Draft' | 'Review' | 'Approved' | 'Exercise queued';
  checks: Record<ReviewCheck, boolean>;
  review_source: string;
  approval: { actor: string; at: string; version: number; content_revision: number } | null;
  outreach: Outreach[];
}
export type AlertResult = { ok: true; alert: AlertDraft } | { ok: false; code: 'denied' | 'conflict' | 'invalid'; errors: string[] };
export function alertPermission(p: Person, action = 'View') {
  return canOpenSub(p, 'sakuna', 'advisories-and-alerts') && can(p, 'sakuna', 'Advisories & alerts', action);
}
/** FE-24: `all` is the audiences the sample-data build keeps (`SampleAudiences.affected`); the exercise three by default. */
export function communitiesFor<T extends AffectedCommunity>(p: Person, all: T[] = EXERCISE_COMMUNITIES as T[]): T[] {
  return all.filter((c) => p.superAdmin || p.scope === 'lgu' || p.scope.includes(c.barangay));
}
export function canReadAlert(p: Person, a: AlertDraft, all: AffectedCommunity[] = EXERCISE_COMMUNITIES) {
  const allowed = communitiesFor(p, all);
  return alertPermission(p) && a.communities.every((id) => allowed.some((c) => c.id === id));
}
export function alertTime(iso: string) {
  const d = new Date(iso);
  return Number.isFinite(d.getTime())
    ? new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }).format(d) + ' PHT'
    : 'Not supplied';
}
export function alertCurrent(a: AlertDraft, now = Date.now()) {
  return Date.parse(a.expires_at) <= now ? 'Expired' : Date.parse(a.issued_at) > now ? 'Not issued' : 'Current';
}
export function blankAlert(): AlertDraft {
  return {
    id: crypto.randomUUID(),
    version: 0,
    content_revision: 0,
    title: '',
    authority: '',
    level: 'info',
    communities: [],
    body: '',
    action: '',
    help: '',
    issued_at: new Date().toISOString(),
    expires_at: '',
    push: '',
    sms: '',
    state: 'Draft',
    checks: { audience: false, action: false, equivalence: false },
    review_source: '',
    approval: null,
    outreach: [],
  };
}
function alertErrors(a: AlertDraft, p: Person, review = false, all: AffectedCommunity[] = EXERCISE_COMMUNITIES) {
  const errors: string[] = [];
  if (!a.title.trim() || !a.authority.trim() || !a.body.trim() || !a.action.trim() || !a.help.trim())
    errors.push('Record title, issuing authority, message, protective action and assistance/contact path.');
  if (
    !a.communities.length ||
    new Set(a.communities).size !== a.communities.length ||
    a.communities.some((id) => !communitiesFor(p, all).some((c) => c.id === id))
  )
    errors.push('Select unique affected exercise communities within your scope.');
  if (
    !Number.isFinite(Date.parse(a.issued_at)) ||
    !Number.isFinite(Date.parse(a.expires_at)) ||
    Date.parse(a.expires_at) <= Date.parse(a.issued_at)
  )
    errors.push('Record valid issue and expiry instants; expiry must follow issue.');
  if (a.title.length > 140 || a.body.length > 4000 || a.push.length > 1000 || a.sms.length > 1000)
    errors.push('Review the message length limits.');
  if (review) {
    if (!a.push.trim() || !a.sms.trim()) errors.push('Prepare equivalent push and SMS text.');
    if (!Object.values(a.checks).every(Boolean) || !a.review_source.trim())
      errors.push('Independently review audience, protective action and channel equivalence, and record the review source.');
    if (alertCurrent(a) !== 'Current')
      errors.push('Only a currently issued, unexpired advisory can be approved or queued in this exercise.');
  }
  return errors;
}
const content = (a: AlertDraft) =>
  JSON.stringify([a.title, a.authority, a.level, a.communities, a.body, a.action, a.help, a.issued_at, a.expires_at, a.push, a.sms]);
@Injectable({ providedIn: 'root' })
export class AlertReviewStore {
  readonly all = signal<AlertDraft[]>([]);
  /** The audiences an advisory may name; the sample page sets it from `SampleAudiences` (FE-24). */
  known: () => AffectedCommunity[] = () => EXERCISE_COMMUNITIES;
  byId(id: string) {
    return this.all().find((a) => a.id === id);
  }
  save(p: Person, draft: AlertDraft, expected: number): AlertResult {
    if (!alertPermission(p, 'Publish')) return { ok: false, code: 'denied', errors: ['Advisory Publish authority is required.'] };
    const before = this.byId(draft.id);
    if (before && !canReadAlert(p, before, this.known()))
      return { ok: false, code: 'denied', errors: ['This advisory is outside your scope.'] };
    if ((before?.version ?? 0) !== expected)
      return {
        ok: false,
        code: 'conflict',
        errors: ['The exercise advisory changed. Your draft is preserved; load the latest version for comparison.'],
      };
    const errors = alertErrors(draft, p, false, this.known());
    if (errors.length) return { ok: false, code: 'invalid', errors };
    if (before && content(before) === content(draft)) return { ok: true, alert: structuredClone(before) };
    const next = structuredClone(draft);
    next.version = expected + 1;
    next.content_revision = (before?.content_revision ?? 0) + 1;
    if (!before || content(before) !== content(next)) {
      next.state = 'Draft';
      next.checks = { audience: false, action: false, equivalence: false };
      next.review_source = '';
      next.approval = null;
      next.outreach = [];
    }
    this.all.update((rows) => [next, ...rows.filter((a) => a.id !== next.id)]);
    return { ok: true, alert: structuredClone(next) };
  }
  review(p: Person, id: string, expected: number, checks: Record<ReviewCheck, boolean>, source: string): AlertResult {
    const before = this.byId(id);
    if (!before || !canReadAlert(p, before, this.known()) || !alertPermission(p, 'Publish'))
      return { ok: false, code: 'denied', errors: ['Advisory review requires scoped Publish authority.'] };
    if (before.version !== expected)
      return { ok: false, code: 'conflict', errors: ['The saved advisory changed. Reopen its current version before review.'] };
    const next = { ...structuredClone(before), checks: { ...checks }, review_source: source.trim() };
    const errors = alertErrors(next, p, true, this.known());
    if (errors.length) return { ok: false, code: 'invalid', errors };
    next.version++;
    next.state = 'Approved';
    next.approval = { actor: p.id, at: new Date().toISOString(), version: next.version, content_revision: next.content_revision };
    this.all.update((rows) => rows.map((a) => (a.id === id ? next : a)));
    return { ok: true, alert: structuredClone(next) };
  }
  queue(p: Person, id: string, expected: number): AlertResult {
    const before = this.byId(id);
    if (!before || !canReadAlert(p, before, this.known()) || !alertPermission(p, 'Publish'))
      return { ok: false, code: 'denied', errors: ['Scoped advisory Publish authority is required.'] };
    if (before.version !== expected) return { ok: false, code: 'conflict', errors: ['The advisory changed; review its latest version.'] };
    if (
      before.state !== 'Approved' ||
      before.approval?.content_revision !== before.content_revision ||
      alertErrors(before, p, true, this.known()).length
    )
      return { ok: false, code: 'invalid', errors: ['Approve the current unexpired advisory before simulating its queue.'] };
    const next = { ...structuredClone(before), version: before.version + 1, state: 'Exercise queued' as const };
    this.all.update((rows) => rows.map((a) => (a.id === id ? next : a)));
    return { ok: true, alert: structuredClone(next) };
  }
  outreach(p: Person, id: string, expected: number, community_id: string, source: string): AlertResult {
    const before = this.byId(id);
    if (!before || !canReadAlert(p, before, this.known()) || !alertPermission(p, 'Publish'))
      return { ok: false, code: 'denied', errors: ['Scoped advisory Publish authority is required.'] };
    if (before.version !== expected)
      return { ok: false, code: 'conflict', errors: ['The advisory changed; reload before recording outreach.'] };
    if (!before.communities.includes(community_id) || !source.trim())
      return { ok: false, code: 'invalid', errors: ['Select a targeted community and record its focal confirmation evidence.'] };
    const next = structuredClone(before);
    next.version++;
    next.outreach = next.outreach.filter((o) => o.community_id !== community_id);
    next.outreach.push({ community_id, source: source.trim(), actor: p.id, confirmed_at: new Date().toISOString() });
    this.all.update((rows) => rows.map((a) => (a.id === id ? next : a)));
    return { ok: true, alert: structuredClone(next) };
  }
}
