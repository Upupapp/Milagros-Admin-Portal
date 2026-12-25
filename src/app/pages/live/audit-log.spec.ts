import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiClient, ApiError } from '../../core/api-client';
import {
  AUDIT_RECORDS,
  AuditEntry,
  actionLabel,
  actorLabel,
  auditLinkOpens,
  auditRecord,
  auditSentence,
  canReadContactHistory,
  foldRepeats,
  isView,
} from '../../core/audit-labels';
import { until } from '../../../testing/until';
import { LiveAuditLog } from './audit-log';
import { changedFields } from './record-history';

const me: Person = {
  id: 'synthetic-auditor',
  name: 'Synthetic auditor',
  role: 'Descriptive title',
  superAdmin: false,
  scope: 'lgu',
  tabs: { access: { subs: ['audit-log'], items: { 'Audit log': ['View'] } } },
};
const entry = (id: string, action: string, entity: string, extra: Partial<AuditEntry> = {}): AuditEntry => ({
  id,
  at: '2026-12-12T01:00:00Z',
  actor_user_id: 'u-' + id,
  actor_person_id: 'p-' + id,
  actor_name: 'Synthetic Staff ' + id,
  viewing_as_person_id: null,
  viewing_as_name: null,
  actor_label: null,
  action,
  entity,
  entity_id: 'record-' + id,
  request_id: 'req-' + id,
  ...extra,
});

function setup(get: ReturnType<typeof vi.fn>, person: Person = me) {
  TestBed.configureTestingModule({
    imports: [LiveAuditLog],
    providers: [
      provideRouter([]),
      { provide: ApiClient, useValue: { get } },
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL') } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.synthetic/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(LiveAuditLog);
  const el = fixture.nativeElement as HTMLElement;
  const settle = (ready: () => boolean) => until(ready, () => fixture.detectChanges());
  const rows = () => Array.from(el.querySelectorAll('tbody tr')).map((r) => r.textContent!.replace(/\s+/g, ' ').trim());
  return { fixture, el, settle, rows };
}

describe('Audit log labels', () => {
  it('names actions in plain words, with a fallback for keys made at run time', () => {
    expect(actionLabel('staff_user.grants.update', 'staff_user')).toBe('Changed what a staff member can open and do');
    expect(actionLabel('alert.publish', 'alert_advisory')).toBe('Published an advisory');
    expect(actionLabel('resident.read', 'resident')).toBe('Opened a resident');
    expect(actionLabel('request_chat.list', 'request_chat')).toBe('Looked at the request chats');
    expect(actionLabel('mystery.thing_done', 'mystery_box')).toBe('Mystery thing done');
    expect(isView('evacuation.identity_lookup')).toBe(true);
    expect(isView('relief_rules.publish')).toBe(false);
  });
  it('says which payment was marked paid and how much was refunded, with plain field names (PAY-21)', () => {
    const paid = { before: { status: 'pending' }, after: { status: 'paid', ref: 'PAY-2026-0020', or_number: 'OR-1001' } };
    expect(auditSentence(entry('1', 'payment.mark_paid', 'payment', paid))).toBe('Marked PAY-2026-0020 paid');
    expect(auditRecord(entry('1', 'payment.mark_paid', 'payment', paid)).text).toBe('PAY-2026-0020');
    const back = { before: { status: 'paid', refunded_centavos: 0 }, after: { status: 'refunded', refunded_centavos: 15500 } };
    expect(auditSentence(entry('2', 'payment.refund', 'payment', back))).toBe('Refunded ₱155.00');
    const named = { ...back, after: { ...back.after, ref: 'PAY-2026-0020' } };
    expect(auditSentence(entry('2', 'payment.refund', 'payment', named))).toBe('Refunded ₱155.00 of PAY-2026-0020');
    expect(auditRecord(entry('2', 'payment.refund', 'payment', named)).text).toBe('PAY-2026-0020');
    expect(auditSentence(entry('3', 'payment.refund', 'payment'))).toBe('Refunded a payment');
    expect(changedFields(paid).map((c) => c.label)).toContain('Official Receipt no.');
    expect(changedFields(back).find((c) => c.label === 'Refunded')).toMatchObject({ before: '₱0.00', after: '₱155.00' });
  });
  it('says whose access was used while viewing as someone else', () => {
    expect(actorLabel(entry('1', 'grants.update', 'staff_user', { actor_name: 'Super Admin', viewing_as_name: 'MSWDO Staff' }))).toBe(
      'Super Admin, viewing as MSWDO Staff',
    );
  });
});

describe('Audit log sentences (Flow 4)', () => {
  const names = { people: new Map([['editor1', 'Content Editor 1']]), contacts: new Map([['c-1', 'Tawad evacuation desk']]) };
  it('names who got which role, whose contacts area changed and which contact was edited', () => {
    const role = entry('r', 'staff_user.role.apply', 'staff_user', {
      entity_id: 'editor1',
      before: { name: 'Content Editor 1', role: 'Content editor' },
      after: { name: 'Content Editor 1', role: 'MDRRMO staff' },
    });
    expect(auditSentence(role, names)).toBe('Gave Content Editor 1 the role MDRRMO staff (was Content editor)');
    expect(auditRecord(role, names)).toEqual({ text: 'Content Editor 1', link: '/access/admin-users', query: { person: 'editor1' } });
    const area = entry('s', 'coordination.scope_assign', 'coordination_access', { after: { person_id: 'editor1' } });
    expect(auditSentence(area, names)).toBe('Set which emergency contacts Content Editor 1 can see');
    const edit = entry('e', 'coordination.edit', 'coordination_contact', { entity_id: 'c-1' });
    expect(auditSentence(edit, names)).toBe('Changed the emergency contact Tawad evacuation desk');
    expect(auditRecord(edit, names).link).toBe('/access/audit-log/operational');
    expect(auditSentence(edit)).toBe('Changed an emergency contact');
  });
  it('says the new comment reply, privacy and password entries in words (B14, S1, W11)', () => {
    const said = (action: string, entity: string) => auditSentence(entry('x', action, entity));
    expect(said('comment.reply', 'post_comment')).toBe('Replied to a comment');
    expect(said('comment.reply_update', 'post_comment')).toBe('Changed a reply to a comment');
    expect(said('comment.reply_remove', 'post_comment')).toBe('Removed a reply to a comment');
    expect(said('privacy_request.record', 'privacy_request')).toBe('Recorded a privacy request');
    expect(said('resident.privacy_search', 'resident')).toBe('Searched residents for a privacy request');
    expect(said('privacy_settings.update', 'privacy_settings')).toBe('Changed the privacy request settings');
    expect(said('staff_user.password_change', 'staff_user')).toBe('Changed their own password');
    expect(said('service.fill_description', 'service')).toBe('Description filled in from the app');
    expect(auditRecord(entry('x', 'privacy_settings.update', 'privacy_settings')).text).toBe('Privacy request settings');
  });
  it('names the role and says when what it can do changed (roles carry access, 18 Dec 2026)', () => {
    const g = { support: { subs: ['help-faq'], items: {} } };
    const grant = entry('g', 'role.update', 'role', {
      entity_id: 'information-staff',
      before: { title: 'Content editor', grant: {} },
      after: { title: 'Content editor', grant: g },
    });
    expect(auditSentence(grant)).toBe('Changed what the role Content editor can do');
    expect(auditRecord(grant)).toEqual({ text: 'Content editor', link: '/access/roles', query: { id: 'information-staff' } });
    const note = entry('n', 'role.update', 'role', {
      entity_id: 'information-staff',
      before: { title: 'Content editor', grant: g, note: 'a' },
      after: { title: 'Content editor', grant: g, note: 'b' },
    });
    expect(auditSentence(note)).toBe('Changed the role Content editor');
  });
  it('says which account change, whose offices in which section, barangays only, and a role put back (owner, 19 Dec 2026)', () => {
    const off = entry('o', 'staff_user.update', 'staff_user', {
      entity_id: 'editor1',
      before: { name: 'Content Editor 1', disabled_at: null },
      after: { name: 'Content Editor 1', disabled_at: '2026-12-19T00:00:00Z' },
    });
    expect(auditSentence(off, names)).toBe("Turned off Content Editor 1's account");
    const on = { ...off, before: off.after, after: off.before };
    expect(auditSentence(on, names)).toBe("Turned on Content Editor 1's account");
    const offices = entry('d', 'damage.office_access', 'damage_office_access', { after: { person_id: 'editor1', office_ids: ['o1'] } });
    expect(auditSentence(offices, names)).toBe("Changed Content Editor 1's offices for Damage & needs");
    expect(auditRecord(offices, names)).toEqual({ text: 'Content Editor 1', link: '/access/admin-users', query: { person: 'editor1' } });
    const cmd = entry('c', 'command.office_access', 'command_office_access', { after: { person_id: 'editor1' } });
    expect(auditSentence(cmd, names)).toBe("Changed Content Editor 1's offices for Incident reports");
    const tabs = { sakuna: { subs: ['hotlines'], items: {} } };
    const brgy = entry('b', 'staff_user.grants.update', 'staff_user', {
      entity_id: 'editor1',
      before: { scope: 'lgu', tabs },
      after: { scope: ['Tawad'], tabs: { sakuna: { items: {}, subs: ['hotlines'] } } },
    });
    expect(auditSentence(brgy, names)).toBe('Changed which barangays Content Editor 1 works in');
    const back = entry('r', 'role.restore', 'role', { entity_id: 'tourism', after: { title: 'Tourism Officer' } });
    expect(auditSentence(back)).toBe('Put back the role Tourism Officer');
  });
  it('keeps turning an account off and then on as two entries', () => {
    const a = entry('a', 'staff_user.update', 'staff_user', {
      actor_user_id: 'u',
      entity_id: 'editor1',
      at: '2026-12-12T01:00:30Z',
      after: { disabled_at: null },
    });
    const b = { ...a, id: 'b', at: '2026-12-12T01:00:00Z', after: { disabled_at: '2026-12-12T01:00:00Z' } };
    expect(foldRepeats([a, b]).map((x) => x.e.id)).toEqual(['a', 'b']);
  });
  it('names the account made or deleted, the sample reset and whose relief reviews changed (access audit parity)', () => {
    const made = entry('m', 'staff_user.create', 'staff_user', { entity_id: 'editor1', before: null, after: { name: 'Content Editor 1' } });
    expect(auditSentence(made, names)).toBe('Made a staff account for Content Editor 1');
    expect(auditRecord(made, names).link).toBe('/access/admin-users');
    // A deleted account has no page: no link, the name it had stays.
    const gone = entry('x', 'staff_user.remove', 'staff_user', { entity_id: 'gone1', before: { name: 'MSWDO Staff 9' }, after: null });
    expect(auditSentence(gone, names)).toBe("Deleted MSWDO Staff 9's staff account");
    expect(auditRecord(gone, names)).toEqual({ text: 'MSWDO Staff 9', link: null, query: null });
    const reset = entry('z', 'access.reset', 'staff_user', { entity_id: null, after: { reset: ['editor1'] } });
    expect(auditSentence(reset, names)).toBe('Put the sample staff back to their starting access');
    expect(auditRecord(reset, names).link).toBeNull();
    const give = entry('i', 'relief_intake.assign', 'relief_intake_assignment', { after: { kind: 'assign', target_person_id: 'editor1' } });
    expect(auditSentence(give, names)).toBe('Let Content Editor 1 review relief requests');
    expect(auditRecord(give, names)).toEqual({ text: 'Content Editor 1', link: '/access/admin-users', query: { person: 'editor1' } });
    const take = entry('t', 'relief_intake.revoke', 'relief_intake_assignment', { after: { kind: 'revoke', target_person_id: 'editor1' } });
    expect(auditSentence(take, names)).toBe('Stopped Content Editor 1 reviewing relief requests');
    expect(auditSentence(take)).toBe('Stopped a staff member reviewing relief requests');
    // Roles are a record type of their own in the Record filter.
    expect(AUDIT_RECORDS['role']).toBe('Role');
    // SUP-14: the directory, office hours and the FAQ can be filtered too.
    for (const k of ['directory_office', 'official', 'barangay_hall', 'office_hours', 'faq', 'app_content'])
      expect(AUDIT_RECORDS[k]).toBeTruthy();
  });
  it('names content, directory and support changes in plain words, with their titles (content-21, SUP-14)', () => {
    const say = (action: string, entity: string, after: unknown = {}, before: unknown = {}) =>
      auditSentence(entry('x', action, entity, { after, before }));
    expect(say('app_content.banner.publish', 'app_content', { live: { alt: 'Park Naton' } })).toBe(
      'Published the home banner “Park Naton”',
    );
    expect(say('app_content.welcome.edit', 'app_content', { name: 'Welcome screen 2' })).toBe('Changed welcome screen 2');
    expect(say('app_content.banner.hide', 'app_content')).toBe('Hid a home banner');
    expect(say('post.archive', 'post', { title: 'Coastal cleanup' })).toBe('Archived the Balita post “Coastal cleanup”');
    expect(say('event.archive', 'event')).toBe('Archived an event');
    expect(say('comment.hide', 'post_comment', { post_title: 'Coastal cleanup' })).toBe('Hid a comment on “Coastal cleanup”');
    expect(say('office_hours.update', 'office_hours')).toBe('Changed the office hours');
    expect(say('faq.update', 'faq', { question: 'What is Dokyu?' })).toBe('Changed the FAQ question “What is Dokyu?”');
    expect(say('privacy_request.verify', 'privacy_request')).toBe('Checked the identity for a privacy request');
  });
  it("links to a staff member's page only while they still have an account, once every account is known", () => {
    const old = entry('o', 'staff_user.update', 'staff_user', {
      entity_id: 'gone1',
      before: { name: 'MSWDO Staff 9' },
      after: { name: 'MSWDO Staff 9' },
    });
    expect(auditRecord(old, names).link).toBe('/access/admin-users');
    expect(auditRecord(old, { ...names, staffComplete: true })).toEqual({ text: 'MSWDO Staff 9', link: null, query: null });
    const here = entry('h', 'staff_user.update', 'staff_user', { entity_id: 'editor1' });
    expect(auditRecord(here, { ...names, staffComplete: true }).link).toBe('/access/admin-users');
  });
  it('a link is offered only to someone who can open that page', () => {
    expect(auditLinkOpens(me, '/access/roles')).toBe(false);
    expect(auditLinkOpens(me, '/access/admin-users')).toBe(false);
    expect(auditLinkOpens(me, '/access/audit-log/history')).toBe(true);
    const admin: Person = { ...me, tabs: { access: { subs: ['audit-log', 'roles', 'admin-users'], items: {} } } };
    expect(auditLinkOpens(admin, '/access/roles')).toBe(true);
    expect(auditLinkOpens(admin, '/access/admin-users')).toBe(true);
  });
  it("links an emergency contact's own history only for someone who may read its audit (live test, 19 Dec 2026)", () => {
    // The Audit log alone: the contact's history page would be refused (GET /staff/coordination-contacts/:id/audit).
    expect(canReadContactHistory(me)).toBe(false);
    expect(auditLinkOpens(me, '/access/audit-log/operational')).toBe(false);
    const viewer: Person = {
      ...me,
      tabs: { ...me.tabs, sakuna: { subs: ['coordination-directory'], items: { 'Coordination directory': ['View'] } } },
    };
    expect(auditLinkOpens(viewer, '/access/audit-log/operational')).toBe(false);
    const auditor: Person = {
      ...me,
      tabs: {
        ...me.tabs,
        sakuna: { subs: ['coordination-directory'], items: { 'Coordination directory': ['View', 'View coordination audit'] } },
      },
    };
    expect(auditLinkOpens(auditor, '/access/audit-log/operational')).toBe(true);
    expect(auditLinkOpens({ ...me, superAdmin: true, tabs: {} }, '/access/audit-log/operational')).toBe(true);
  });
  it('links a role only while it is still there (live test, 19 Dec 2026)', () => {
    const edit = (id: string) =>
      entry('g' + id, 'role.update', 'role', { entity_id: id, before: { title: 'QA Test Role' }, after: { title: 'QA Test Role' } });
    const roles = new Set(['tourism']);
    expect(auditRecord(edit('qa-test-role'), { ...names, roles })).toEqual({ text: 'QA Test Role', link: null, query: null });
    expect(auditRecord(edit('tourism'), { ...names, roles }).link).toBe('/access/roles');
    // Roles not read (no Roles page, or the read failed): nothing is taken as deleted.
    expect(auditRecord(edit('qa-test-role'), names).link).toBe('/access/roles');
  });
  it('follows the server on whether a role or a staff account is gone, where it says (backend 1f26626, 19 Dec 2026)', () => {
    const flag = (deleted?: boolean) => (deleted === undefined ? {} : { entity_deleted: deleted });
    const role = (deleted?: boolean, action = 'role.update') =>
      entry('r', action, 'role', { entity_id: 'qa-test-role', after: { title: 'QA Test Role' }, ...flag(deleted) });
    const roles = new Set(['tourism']);
    // Gone per the server: no link, even where the roles list read has it or none was read.
    expect(auditRecord(role(true), { ...names, roles: new Set(['qa-test-role']) })).toEqual({
      text: 'QA Test Role',
      link: null,
      query: null,
    });
    expect(auditRecord(role(true), names).link).toBeNull();
    // There per the server: a link, even when the roles list misses it, and on the "Deleted" entry of a role put back since.
    expect(auditRecord(role(false), { ...names, roles })).toEqual({
      text: 'QA Test Role',
      link: '/access/roles',
      query: { id: 'qa-test-role' },
    });
    expect(auditRecord(role(false, 'role.delete'), { ...names, roles }).link).toBe('/access/roles');
    // An older server says nothing: the roles list and the "Deleted" entry decide, as before.
    expect(auditRecord(role(), { ...names, roles }).link).toBeNull();
    expect(auditRecord(role(), names).link).toBe('/access/roles');
    expect(auditRecord(role(undefined, 'role.delete'), names).link).toBeNull();

    const account = (deleted?: boolean, action = 'staff_user.update') =>
      entry('s', action, 'staff_user', { entity_id: 'gone1', after: { name: 'MSWDO Staff 9' }, ...flag(deleted) });
    const all = { ...names, staffComplete: true };
    expect(auditRecord(account(true), names)).toEqual({ text: 'MSWDO Staff 9', link: null, query: null });
    expect(auditRecord(account(false), all)).toEqual({ text: 'MSWDO Staff 9', link: '/access/admin-users', query: { person: 'gone1' } });
    // An older server: a "Deleted" entry, or an account missing from the whole staff list, has no page.
    expect(auditRecord(account(), all).link).toBeNull();
    expect(auditRecord(account(), names).link).toBe('/access/admin-users');
    expect(auditRecord(account(undefined, 'staff_user.remove'), names).link).toBeNull();
  });
  it('shows the same look again within two minutes as one line', () => {
    const a = entry('a', 'view_as.start', 'staff_user', { actor_user_id: 'u', entity_id: 'editor1', at: '2026-12-12T01:00:03Z' });
    const b = { ...a, id: 'b', at: '2026-12-12T01:00:00Z' };
    const c = { ...a, id: 'c', at: '2026-12-12T00:50:00Z' };
    expect(foldRepeats([a, b, c]).map((x) => [x.e.id, x.times])).toEqual([
      ['a', 2],
      ['c', 1],
    ]);
  });
});

describe('Audit log page', () => {
  it('shows changes only by default, reading on until a page is found, and Next continues from there', async () => {
    const views = Array.from({ length: 90 }, (_, i) => entry('v' + i, 'request_chat.list', 'request_chat'));
    const get = vi
      .fn()
      .mockResolvedValueOnce({ items: [entry('a', 'relief_rules.publish', 'relief_rule'), ...views], next_cursor: 'c1' })
      .mockResolvedValueOnce({ items: [entry('b', 'staff_user.create', 'staff_user')], next_cursor: null });
    const s = setup(get);
    await s.settle(() => s.rows().length === 2);
    expect(s.rows()[0]).toContain('Published a relief allowance');
    expect(s.rows()[0]).toContain('Relief allowance');
    expect(s.rows()[1]).toContain('Made a staff account for a new staff member');
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[1][1].query.cursor).toBe('c1');
    expect(s.el.textContent).not.toContain('Looked at the request chats');
  });

  it('shows views too when asked, and narrows by record type on the server', async () => {
    const get = vi.fn().mockResolvedValue({ items: [entry('v', 'resident.read', 'resident')], next_cursor: null });
    const s = setup(get);
    await s.settle(() => !!s.el.querySelector('app-list-state') && get.mock.calls.length === 1);
    const show = s.el.querySelector<HTMLSelectElement>('select[aria-label="Show"]')!;
    show.value = 'all';
    show.dispatchEvent(new Event('change'));
    await s.settle(() => s.rows().length === 1);
    expect(s.rows()[0]).toContain('Opened a resident');
    const select = s.el.querySelector<HTMLSelectElement>('select[aria-label="Record type"]')!;
    select.value = 'staff_user';
    select.dispatchEvent(new Event('change'));
    await s.settle(() => get.mock.calls.at(-1)![1].query.entity === 'staff_user');
  });

  it("shows a role's name without a link to someone who cannot open Roles", async () => {
    const role = entry('r', 'role.update', 'role', {
      entity_id: 'tourism',
      before: { title: 'Tourism Officer' },
      after: { title: 'Tourism Officer' },
    });
    const get = vi
      .fn()
      .mockImplementation(async (path: string) =>
        path === '/staff/roles' ? { items: [{ key: 'tourism' }] } : { items: [role], next_cursor: null },
      );
    const s = setup(get);
    await s.settle(() => s.rows().length === 1);
    expect(s.rows()[0]).toContain('Tourism Officer');
    expect(s.el.querySelector('tbody a')).toBeNull();
    // Without Roles, the list of roles is not asked for (the server would refuse it).
    expect(get.mock.calls.some((c) => c[0] === '/staff/roles')).toBe(false);
    TestBed.resetTestingModule();
    const t = setup(get, { ...me, tabs: { access: { subs: ['audit-log', 'roles'], items: { 'Audit log': ['View'], Roles: ['View'] } } } });
    await t.settle(() => !!t.el.querySelector('tbody a'));
    expect(t.el.querySelector('tbody a')!.getAttribute('href')).toBe('/access/roles?id=tourism');
  });

  it('shows a role deleted since without a link, and sends a contact row without its audit to this log (live test, 19 Dec 2026)', async () => {
    const gone = entry('q', 'role.update', 'role', {
      entity_id: 'qa-test-role-1604',
      before: { title: 'QA Test Role 1604', grant: {} },
      after: { title: 'QA Test Role 1604', grant: { balita: {} } },
    });
    const edit = entry('e', 'coordination.edit', 'coordination_contact', { entity_id: 'c-1' });
    const get = vi
      .fn()
      .mockImplementation(async (path: string) =>
        path === '/staff/roles' ? { items: [{ key: 'tourism' }] } : { items: [gone, edit], next_cursor: null },
      );
    const s = setup(get, { ...me, tabs: { access: { subs: ['audit-log', 'roles'], items: { 'Audit log': ['View'], Roles: ['View'] } } } });
    await s.settle(() => s.rows().length === 2 && get.mock.calls.some((c) => c[0] === '/staff/roles'));
    await s.settle(() => !s.el.querySelector('tbody a'));
    expect(s.rows()[0]).toContain('Changed what the role QA Test Role 1604 can do');
    // Neither row links: the role is gone, and the contact's own history needs the directory's audit.
    expect(s.el.querySelectorAll('tbody a').length).toBe(0);
    const page = s.fixture.componentInstance;
    expect(page.history(edit)).toEqual({
      link: ['/access/audit-log/history'],
      // Never a name: it would stay in the browser's history (25 Dec 2026).
      query: { entity: 'coordination_contact', id: 'c-1' },
    });
  });

  it("links a role the server says is there though the roles list can't be read, and never one it says is gone", async () => {
    const here = entry('h', 'role.update', 'role', { entity_id: 'tourism', after: { title: 'Tourism Officer' }, entity_deleted: false });
    const gone = entry('g', 'role.update', 'role', { entity_id: 'qa-test-role', after: { title: 'QA Test Role' }, entity_deleted: true });
    const get = vi.fn().mockImplementation(async (path: string) => {
      if (path === '/staff/roles') throw new ApiError(403, 'MISSING_ACTION', 'no');
      return { items: [here, gone], next_cursor: null };
    });
    const roles: Person = { ...me, tabs: { access: { subs: ['audit-log', 'roles'], items: { 'Audit log': ['View'] } } } };
    const s = setup(get, roles);
    await s.settle(() => s.rows().length === 2 && !!s.el.querySelector('tbody a'));
    expect(Array.from(s.el.querySelectorAll('tbody a')).map((a) => a.getAttribute('href'))).toEqual(['/access/roles?id=tourism']);
    expect(s.rows()[1]).toContain('QA Test Role');
    // Still only for someone who can open Roles.
    TestBed.resetTestingModule();
    const t = setup(get);
    await t.settle(() => t.rows().length === 2);
    expect(t.el.querySelector('tbody a')).toBeNull();
  });

  it('lists every staff member in Who, reading all pages of the staff list', async () => {
    const get = vi.fn().mockImplementation(async (path: string, o: { query: Record<string, unknown> }) => {
      if (path !== '/staff/users') return { items: [], next_cursor: null };
      return o.query['cursor'] === 'p2'
        ? { items: [{ person_id: 'p-two', name: 'MSWDO Staff 2' }], next_cursor: null }
        : { items: [{ person_id: 'p-one', name: 'MDRRMO Staff 1' }], next_cursor: 'p2' };
    });
    const s = setup(get, { ...me, tabs: { access: { subs: ['audit-log', 'admin-users'], items: { 'Audit log': ['View'] } } } });
    const who = () => Array.from(s.el.querySelectorAll('select[aria-label="Who"] option')).map((o) => o.textContent!.trim());
    await s.settle(() => who().length === 3);
    expect(who()).toEqual(['Everyone', 'MDRRMO Staff 1', 'MSWDO Staff 2']);
    const reads = get.mock.calls.filter((c) => c[0] === '/staff/users');
    expect(reads.map((c) => c[1].query.limit)).toEqual([500, 500]);
  });

  it('says plainly when the person lacks the Audit log', async () => {
    const get = vi.fn().mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'no', undefined));
    const s = setup(get);
    await s.settle(() => (s.el.textContent ?? '').includes('Your access does not include the Audit log'));
    expect(s.rows()).toEqual([]);
  });
});
