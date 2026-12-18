import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiClient, ApiError } from '../../core/api-client';
import { AuditEntry, actionLabel, actorLabel, auditRecord, auditSentence, isView, withoutRepeats } from '../../core/audit-labels';
import { until } from '../../../testing/until';
import { LiveAuditLog } from './audit-log';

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

function setup(get: ReturnType<typeof vi.fn>) {
  TestBed.configureTestingModule({
    imports: [LiveAuditLog],
    providers: [
      provideRouter([]),
      { provide: ApiClient, useValue: { get } },
      { provide: AccessService, useValue: { current: signal(me), signedIn: signal(me), scopeFilter: signal('ALL') } },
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
    expect(actionLabel('alert.publish', 'alert_advisory')).toBe('Published an alert');
    expect(actionLabel('resident.read', 'resident')).toBe('Opened a resident');
    expect(actionLabel('request_chat.list', 'request_chat')).toBe('Viewed the request chat list');
    expect(actionLabel('mystery.thing_done', 'mystery_box')).toBe('Mystery thing done');
    expect(isView('evacuation.identity_lookup')).toBe(true);
    expect(isView('relief_rules.publish')).toBe(false);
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
    expect(auditSentence(edit, names)).toBe('Edited the emergency contact Tawad evacuation desk');
    expect(auditRecord(edit, names).link).toBe('/access/audit-log/operational');
    expect(auditSentence(edit)).toBe('Edited an emergency contact');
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
    expect(withoutRepeats([a, b]).map((x) => x.id)).toEqual(['a', 'b']);
  });
  it('shows a repeat of the same entry once', () => {
    const a = entry('a', 'view_as.start', 'staff_user', { actor_user_id: 'u', entity_id: 'editor1', at: '2026-12-12T01:00:03Z' });
    const b = { ...a, id: 'b', at: '2026-12-12T01:00:00Z' };
    const c = { ...a, id: 'c', at: '2026-12-12T00:50:00Z' };
    expect(withoutRepeats([a, b, c]).map((x) => x.id)).toEqual(['a', 'c']);
  });
});

describe('Audit log page', () => {
  it('shows changes only by default, reading on until a page is found, and Next continues from there', async () => {
    const views = Array.from({ length: 90 }, (_, i) => entry('v' + i, 'request_chat.list', 'request_chat'));
    const get = vi
      .fn()
      .mockResolvedValueOnce({ items: [entry('a', 'relief_rules.publish', 'relief_rule'), ...views], next_cursor: 'c1' })
      .mockResolvedValueOnce({ items: [entry('b', 'view_as.start', 'staff_user')], next_cursor: null });
    const s = setup(get);
    await s.settle(() => s.rows().length === 2);
    expect(s.rows()[0]).toContain('Published a relief rule');
    expect(s.rows()[0]).toContain('Relief rule');
    expect(s.rows()[1]).toContain('Looked at the portal as another staff member');
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[1][1].query.cursor).toBe('c1');
    expect(s.el.textContent).not.toContain('Viewed the request chat list');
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

  it('says plainly when the person lacks the Audit log', async () => {
    const get = vi.fn().mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'no', undefined));
    const s = setup(get);
    await s.settle(() => (s.el.textContent ?? '').includes('Your access does not include the Audit log'));
    expect(s.rows()).toEqual([]);
  });
});
