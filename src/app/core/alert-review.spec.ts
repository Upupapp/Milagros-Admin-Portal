import { AlertDraft, AlertReviewStore, alertCurrent, blankAlert } from './alert-review';
import { Person } from './access';
const actor: Person = {
  id: 'exercise-author',
  name: 'Exercise author',
  role: 'Staff',
  superAdmin: false,
  scope: ['Matanglad'],
  tabs: { sakuna: { subs: ['advisories-and-alerts'], items: { 'Advisories & alerts': ['View', 'Publish'] } } },
};
function draft(): AlertDraft {
  return {
    ...blankAlert(),
    title: 'Synthetic advisory',
    authority: 'Exercise authority',
    communities: ['exercise-matanglad-a'],
    body: 'Synthetic exercise message',
    action: 'Synthetic reviewed action',
    help: 'Exercise focal path',
    issued_at: new Date(Date.now() - 60000).toISOString(),
    expires_at: new Date(Date.now() + 3600000).toISOString(),
    push: 'Synthetic equivalent push',
    sms: 'Synthetic equivalent SMS',
  };
}
const checks = { audience: true, action: true, equivalence: true };
describe('S04 revision-bound advisory review', () => {
  it('keeps unchanged message approval valid when separate outreach advances the record version', () => {
    const store = new AlertReviewStore(),
      d = draft();
    store.save(actor, d, 0);
    store.review(actor, d.id, 1, checks, 'Source');
    const approved = store.byId(d.id)!;
    store.outreach(actor, d.id, approved.version, d.communities[0], 'Synthetic independent focal confirmation');
    const after = store.byId(d.id)!;
    expect(after.version).toBeGreaterThan(approved.version);
    expect(after.content_revision).toBe(approved.content_revision);
    expect(after.approval!.content_revision).toBe(after.content_revision);
    expect(store.queue(actor, d.id, after.version).ok).toBe(true);
  });
  it('keeps an already queued message queued after outreach without enabling a duplicate queue', () => {
    const store = new AlertReviewStore(),
      d = draft();
    store.save(actor, d, 0);
    store.review(actor, d.id, 1, checks, 'Source');
    store.queue(actor, d.id, 2);
    const queued = store.byId(d.id)!;
    expect(store.outreach(actor, d.id, queued.version, d.communities[0], 'Synthetic focal evidence').ok).toBe(true);
    const after = store.byId(d.id)!;
    expect(after.state).toBe('Exercise queued');
    expect(after.approval!.content_revision).toBe(after.content_revision);
    expect(store.queue(actor, d.id, after.version).ok).toBe(false);
  });
  it('requires scoped advisory authority and rejects a cross-scope replacement of an existing ID', () => {
    const store = new AlertReviewStore(),
      d = draft();
    expect(store.save({ ...actor, tabs: {} }, d, 0).ok).toBe(false);
    expect(store.save(actor, { ...d, communities: ['exercise-tawad-a'] }, 0).ok).toBe(false);
    expect(store.save(actor, d, 0).ok).toBe(true);
    const other = { ...actor, scope: ['Tawad'] };
    expect(store.save(other, { ...d, communities: ['exercise-tawad-a'] }, 1)).toMatchObject({ ok: false, code: 'denied' });
  });
  it('binds approval to content and invalidates approval/outreach for each edited dependency', () => {
    for (const field of ['title', 'authority', 'body', 'action', 'help', 'push', 'sms'] as const) {
      const store = new AlertReviewStore(),
        d = draft();
      store.save(actor, d, 0);
      const approved = store.review(actor, d.id, 1, checks, 'Synthetic review source');
      expect(approved.ok).toBe(true);
      const before = store.byId(d.id)!;
      store.outreach(actor, d.id, before.version, d.communities[0], 'Synthetic focal evidence');
      const current = store.byId(d.id)!;
      const result = store.save(actor, { ...structuredClone(current), [field]: current[field] + ' changed' }, current.version);
      expect(result.ok).toBe(true);
      expect(store.byId(d.id)).toMatchObject({
        state: 'Draft',
        approval: null,
        outreach: [],
        checks: { audience: false, action: false, equivalence: false },
      });
    }
  });
  it('keeps unchanged content a no-op and cannot forge approval metadata through draft save', () => {
    const store = new AlertReviewStore(),
      d = draft();
    store.save(actor, d, 0);
    const forged = {
      ...store.byId(d.id)!,
      state: 'Approved' as const,
      checks,
      approval: { actor: 'forged', at: new Date().toISOString(), version: 2, content_revision: 1 },
    };
    store.save(actor, forged, 1);
    expect(store.byId(d.id)).toMatchObject({ version: 1, state: 'Draft', approval: null });
  });
  it('rejects stale edits without overwriting the current message', () => {
    const store = new AlertReviewStore(),
      d = draft();
    store.save(actor, d, 0);
    store.save(actor, { ...store.byId(d.id)!, title: 'Concurrent exercise title' }, 1);
    expect(store.save(actor, { ...d, title: 'Stale draft' }, 1)).toMatchObject({ ok: false, code: 'conflict' });
    expect(store.byId(d.id)!.title).toBe('Concurrent exercise title');
  });
  it('requires source and independent checks, and never queues expired or future-issued content', () => {
    const store = new AlertReviewStore(),
      d = draft();
    store.save(actor, d, 0);
    expect(store.review(actor, d.id, 1, { ...checks, action: false }, 'Source').ok).toBe(false);
    expect(store.review(actor, d.id, 1, checks, ' ').ok).toBe(false);
    store.review(actor, d.id, 1, checks, 'Source');
    expect(store.queue(actor, d.id, 2).ok).toBe(true);
    expect(store.queue(actor, d.id, 3).ok).toBe(false);
    expect(alertCurrent({ ...d, expires_at: new Date(Date.now() - 1).toISOString() })).toBe('Expired');
    const expired = new AlertReviewStore(),
      e = { ...draft(), issued_at: new Date(Date.now() - 120000).toISOString(), expires_at: new Date(Date.now() - 60000).toISOString() };
    expired.save(actor, e, 0);
    expect(expired.review(actor, e.id, 1, checks, 'Source').ok).toBe(false);
  });
  it('records outreach only for a targeted community and preserves its distinction from provider evidence', () => {
    const store = new AlertReviewStore(),
      d = draft();
    store.save(actor, d, 0);
    expect(store.outreach(actor, d.id, 1, 'exercise-matanglad-b', 'Source').ok).toBe(false);
    expect(store.outreach(actor, d.id, 1, d.communities[0], ' ').ok).toBe(false);
    expect(store.outreach(actor, d.id, 1, d.communities[0], 'Synthetic focal contact').ok).toBe(true);
    const a = store.byId(d.id)!;
    expect(a.outreach).toHaveLength(1);
    expect(a.state).toBe('Draft');
    expect(a).not.toHaveProperty('providerDelivered');
  });
  it('invalidates approval after audience, severity and validity changes, and rejects future issue approval', () => {
    const changes: Partial<AlertDraft>[] = [
      { communities: ['exercise-matanglad-b'] },
      { level: 'danger' },
      { issued_at: new Date(Date.now() - 120000).toISOString() },
      { expires_at: new Date(Date.now() + 7200000).toISOString() },
    ];
    for (const change of changes) {
      const store = new AlertReviewStore(),
        d = draft();
      store.save(actor, d, 0);
      store.review(actor, d.id, 1, checks, 'Source');
      const saved = store.byId(d.id)!;
      store.save(actor, { ...saved, ...change }, saved.version);
      expect(store.byId(d.id)).toMatchObject({ state: 'Draft', approval: null });
    }
    const future = new AlertReviewStore(),
      d = { ...draft(), issued_at: new Date(Date.now() + 60000).toISOString() };
    future.save(actor, d, 0);
    expect(future.review(actor, d.id, 1, checks, 'Source').ok).toBe(false);
  });
  it('rechecks expiry at queue time even after a valid approval', () => {
    const store = new AlertReviewStore(),
      d = draft();
    store.save(actor, d, 0);
    store.review(actor, d.id, 1, checks, 'Source');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 7200000);
    try {
      expect(store.queue(actor, d.id, 2).ok).toBe(false);
      expect(store.byId(d.id)!.state).toBe('Approved');
    } finally {
      clock.mockRestore();
    }
  });
});
