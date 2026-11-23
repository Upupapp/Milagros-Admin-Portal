import { TestBed } from '@angular/core/testing';
import { Person } from './access';
import {
  CoordinationContact,
  DirectoryResult,
  DirectoryReviewStore,
  contactCurrent,
  contactPublished,
  emptyCoordination,
  evaluateOperation,
} from './directory-review';
const municipal: Person = {
  id: 'synthetic-reviewer',
  name: 'Synthetic reviewer',
  role: 'Staff',
  superAdmin: false,
  scope: 'lgu',
  tabs: {
    sakuna: { subs: ['hotlines'], items: { Hotlines: ['View', 'Edit', 'Verify', 'Publish'] } },
    access: {
      subs: ['roles', 'permissions', 'audit-log'],
      items: { Roles: ['View'], Permissions: ['View', 'Grant', 'Revoke'], 'Audit log': ['View'] },
    },
  },
};
const value = <T>(r: DirectoryResult<T>): T => {
  if (!r.ok) throw new Error(r.errors.join(';'));
  return r.value;
};
const data = () => ({
  ...emptyCoordination(),
  name: 'SYNTHETIC nonoperational review contact',
  organization: 'Synthetic agency',
  website: 'https://example.com',
  visibility: 'public' as const,
  source: 'SYNTHETIC review reference only',
  fallback: 'SYNTHETIC alternative independently verified directory entry',
  internalNotes: 'PRIVATE-COORDINATION-NOTES',
  address: 'PRIVATE-INTERNAL-LOCATION',
});
describe('S10 directory applicability and explicit object boundaries', () => {
  it('does not seed telephone values or publish unverified contacts', () => {
    const store = TestBed.inject(DirectoryReviewStore);
    expect(store.contacts().every((c) => c.data.phone === '')).toBe(true);
    expect(store.publicProjection()).toEqual([]);
  });
  it('requires renewed verification publication to be deliberate and audits the resulting record version', () => {
    const store = TestBed.inject(DirectoryReviewStore),
      checkedOn = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
    let c = value(store.save(municipal, null, 0, data()));
    c = value(
      store.verify(municipal, c.id, c.version, { source: 'First synthetic review', checkedOn, expiresOn: '2099-12-31', attested: true }),
    );
    expect(store.readAudit(municipal)).toContainEqual(
      expect.objectContaining({ action: 'contact.verify', entity: c.id, revision: c.version }),
    );
    c = value(store.publish(municipal, c.id, c.version, true));
    expect(contactPublished(c)).toBe(true);
    c = value(
      store.verify(municipal, c.id, c.version, { source: 'Renewed synthetic review', checkedOn, expiresOn: '2099-12-31', attested: true }),
    );
    expect(contactCurrent(c)).toBe(true);
    expect(contactPublished(c)).toBe(false);
    expect(store.publicProjection()).toEqual([]);
  });
  it('separates content, verification and publication revisions and reopens on edit/revert', () => {
    const store = TestBed.inject(DirectoryReviewStore);
    let c = value(store.save(municipal, null, 0, data()));
    expect(contactCurrent(c)).toBe(false);
    expect(store.publish(municipal, c.id, c.version, true).ok).toBe(false);
    const checkedOn = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
    c = value(
      store.verify(municipal, c.id, c.version, {
        source: 'SYNTHETIC inspected channel',
        checkedOn,
        expiresOn: '2099-12-31',
        attested: true,
      }),
    );
    expect(c.version).toBe(2);
    expect(c.contentRevision).toBe(1);
    expect(contactCurrent(c)).toBe(true);
    expect(contactPublished(c)).toBe(false);
    c = value(store.publish(municipal, c.id, c.version, true));
    expect(c.version).toBe(3);
    expect(contactPublished(c)).toBe(true);
    expect(JSON.stringify(store.publicProjection())).not.toContain('PRIVATE-');
    expect(JSON.stringify(store.publicProjection())).not.toContain('verifier');
    expect(contactPublished(c, '2100-01-01')).toBe(false);
    const original = structuredClone(c.data);
    c = value(store.save(municipal, c.id, c.version, { ...c.data, website: 'https://example.org' }));
    expect(c.verification).toBeNull();
    expect(c.publication).toBeNull();
    c = value(store.save(municipal, c.id, c.version, original));
    expect(contactCurrent(c)).toBe(false);
    expect(store.publicProjection()).toEqual([]);
  });
  it('retains no-op versions and refuses stale writes even when only verification metadata changed', () => {
    const store = TestBed.inject(DirectoryReviewStore);
    const c = value(store.save(municipal, null, 0, data()));
    expect(value(store.save(municipal, c.id, c.version, c.data)).version).toBe(c.version);
    const checkedOn = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
    const verified = value(
      store.verify(municipal, c.id, c.version, { source: 'Synthetic verification', checkedOn, expiresOn: '2099-12-31', attested: true }),
    );
    expect(store.save(municipal, c.id, c.version, { ...c.data, name: 'Retained stale draft' })).toMatchObject({
      ok: false,
      code: 'conflict',
    });
    expect(store.get(municipal, c.id)).toMatchObject({ ok: true, value: { version: verified.version, data: { name: c.data.name } } });
  });
  it('prevents barangay editors from writing municipal or other-barangay contacts and denies action-only grants without View', () => {
    const store = TestBed.inject(DirectoryReviewStore),
      local = { ...municipal, scope: ['Matanglad'] };
    expect(store.save(local, null, 0, data())).toMatchObject({ ok: false, code: 'denied' });
    expect(store.save(local, null, 0, { ...data(), barangay: 'Bacolod' })).toMatchObject({ ok: false, code: 'denied' });
    expect(store.save(local, null, 0, { ...data(), barangay: 'Matanglad' }).ok).toBe(true);
    const noView = { ...municipal, tabs: { sakuna: { subs: ['hotlines'], items: { Hotlines: ['Edit', 'Verify', 'Publish'] } } } };
    expect(store.save(noView, null, 0, data())).toMatchObject({ ok: false, code: 'denied' });
  });
  it('requires every assigned centre/office/event constraint even with a whole-LGU base', () => {
    const store = TestBed.inject(DirectoryReviewStore),
      role = store.readRoles(municipal).find((r) => r.id === 'command')!,
      obj = { domain: 'incident' as const, barangay: 'Matanglad', centre: 'CENTRE-EX-01', office: 'OFFICE-EX-OPS', event: 'EVENT-EX-01' };
    expect(evaluateOperation(role, obj, 'Dispatch').allowed).toBe(true);
    expect(evaluateOperation(role, { ...obj, event: 'EVENT-EX-02' }, 'Dispatch').allowed).toBe(false);
    expect(evaluateOperation(role, { ...obj, office: '' }, 'Dispatch').allowed).toBe(false);
    expect(evaluateOperation(role, obj, 'Export').allowed).toBe(false);
  });
  it('rejects empty implicit-all policy boundaries and stale role revisions while auditing valid changes', () => {
    const store = TestBed.inject(DirectoryReviewStore),
      role = store.readRoles(municipal)[0],
      rule = structuredClone(role.rules[0]);
    rule.boundary = { lgu: false, barangays: [], centres: [], offices: [], events: [] };
    expect(store.saveRule(municipal, role.id, role.version, rule, 'Synthetic reason')).toMatchObject({ ok: false, code: 'invalid' });
    const changed = { ...role.rules[0], actions: ['View'] };
    const saved = value(store.saveRule(municipal, role.id, role.version, changed, 'Synthetic least privilege reduction'));
    expect(saved.version).toBe(2);
    expect(store.saveRule(municipal, role.id, 1, role.rules[0], 'Stale')).toMatchObject({ ok: false, code: 'conflict' });
    expect(store.readAudit(municipal)).toContainEqual(
      expect.objectContaining({ action: 'exercise.policy.change', entity: role.id, revision: 2 }),
    );
  });
});
