import { describe, it, expect } from 'vitest';
import {
  AuthorityReviewExercise,
  exerciseActor,
  ExerciseScenario,
} from './authority-review-exercise';
const A = exerciseActor('author'),
  B = exerciseActor('reviewer'),
  C = exerciseActor('configurer'),
  X = exerciseActor('limited');
const uid = () => crypto.randomUUID();
function submitted() {
  const e = new AuthorityReviewExercise();
  e.simulate('configured');
  const r = e.create(A, uid());
  e.submit(A, uid(), r.resource_id, r.version);
  return { e, id: r.resource_id };
}
function decided() {
  const { e, id } = submitted();
  const r = e.decide(
    B,
    uid(),
    id,
    2,
    'administrative_approved',
    'SYNTHETIC administrative decision reason',
  );
  return { e, id, r };
}
describe('synthetic authority review invariants — no operational adapter', () => {
  it('defaults real policy unavailable and all physical values unavailable', () => {
    const e = new AuthorityReviewExercise();
    expect(e.project(A).operational_authority).toBe('unavailable');
    expect(e.blockers()).toContain('Actual policy unavailable; no LGU authority is configured.');
    const r = e.create(A, uid());
    expect(() => e.submit(A, uid(), r.resource_id, 1)).toThrow(/prerequisites/);
  });
  for (const scenario of [
    'missing_policy',
    'criteria_unset',
    'designation_missing',
    'separation_unset',
    'qualification_unknown',
  ] as ExerciseScenario[])
    it('blocks positive transitions for ' + scenario, () => {
      const e = new AuthorityReviewExercise();
      e.simulate(scenario);
      const r = e.create(A, uid());
      expect(() => e.submit(A, uid(), r.resource_id, 1)).toThrow();
      expect(e.project(A).cases![0].decision).toBeNull();
    });
  it('separates draft, submission and administrative decision without authority', () => {
    const { e, id } = submitted();
    expect(e.project(A).cases![0].state).toBe('submitted');
    e.decide(B, uid(), id, 2, 'administrative_approved', 'Synthetic reason');
    expect(e.applicability(id)).toContain('operational authority unavailable');
    expect(e.project(B).operational_authority).toBe('unavailable');
  });
  it('rejects self-review even with alternative claimed person and SA/viewAs flags', () => {
    const { e, id } = submitted();
    for (const a of [
      A,
      { ...A, person: B.person },
      { ...A, person: B.person, user: A.user, superAdmin: true },
      { ...B, viewAs: true },
      { ...B, superAdmin: true },
    ])
      expect(() => e.decide(a, uid(), id, 2, 'administrative_approved', 'Synthetic')).toThrow();
    expect(e.project(B).cases![0].state).toBe('submitted');
  });
  it('provenance editor cannot decide or appoint itself through draft fields', () => {
    const { e, id } = submitted();
    expect(() => e.decide(C, uid(), id, 2, 'administrative_approved', 'Synthetic')).toThrow();
    const before = e.policyView();
    expect(() =>
      e.saveProvenance(C, uid(), {
        source: 'SYNTHETIC',
        revision: 'S1',
        notes: '',
        reviewers: [C],
      } as any),
    ).toThrow();
    e.saveProvenance(C, uid(), {
      source: 'Synthetic draft update',
      revision: 'Draft2',
      notes: 'No grants',
    });
    expect(e.policyView().reviewers).toEqual(before.reviewers);
    expect(e.policyView().fixture).toBe(before.fixture);
  });
  it('saving draft cannot configure an absent real policy', () => {
    const e = new AuthorityReviewExercise();
    e.saveProvenance(C, uid(), {
      source: 'Synthetic draft',
      revision: 'S1',
      notes: 'No real policy',
    });
    expect(e.policyView().configured).toBe(false);
    expect(e.blockers().length).toBeGreaterThan(0);
  });
  it('requires exact expected case version and reason', () => {
    const { e, id } = submitted();
    expect(() => e.decide(B, uid(), id, 1, 'administrative_approved', 'Synthetic')).toThrow(
      /version/,
    );
    expect(() => e.decide(B, uid(), id, 2, 'rejected', ' ')).toThrow(/reason/);
  });
  it('stale material changes block decisions without silent rebind', () => {
    const { e, id } = submitted();
    e.changeRoom();
    expect(() => e.decide(B, uid(), id, 2, 'administrative_approved', 'Synthetic')).toThrow(
      /manifest/,
    );
    expect(e.project(A).cases![0].bound.inventory_revision).not.toBe(
      e.manifest().inventory_revision,
    );
  });
  it('explicit recapture only applies to a preparer draft', () => {
    const e = new AuthorityReviewExercise();
    e.simulate('configured');
    const c = e.create(A, uid());
    e.changeRoom();
    expect(() => e.submit(A, uid(), c.resource_id, 1)).toThrow();
    const rec = e.capture(A, uid(), c.resource_id, 1);
    expect(rec.version).toBe(2);
    e.submit(A, uid(), c.resource_id, 2);
    expect(() => e.capture(A, uid(), c.resource_id, 3)).toThrow();
  });
  it('value change and revert cannot resurrect an old positive decision', () => {
    const { e, id } = decided(),
      original = e.project(B).cases![0].decision;
    e.changeRoom();
    e.changeRoom();
    expect(e.manifest().proposed_room_people).toBe(0);
    expect(e.applicability(id)).toMatch(/^Invalidated/);
    expect(e.project(B).cases![0].decision).toEqual(original);
  });
  it('expiry boundary is monotonic and leaves original outcome unchanged', () => {
    const { e, id } = decided(),
      original = e.project(B).cases![0].decision;
    e.advanceExpiry();
    e.simulate('configured');
    expect(e.clock).toBe(e.expiry);
    expect(e.blockers()).toContain('Synthetic policy/source validity has reached expiry.');
    expect(e.applicability(id)).toMatch(/Invalidated|Expired/);
    expect(e.project(B).cases![0].decision).toEqual(original);
  });
  it('revocation is allowed with unavailable bytes and retains original decision', () => {
    const { e, id } = decided(),
      original = e.project(B).cases![0].decision;
    e.toggleBytes();
    const r = e.revoke(B, uid(), id, 3, 'Synthetic unavailable-source revocation');
    expect(r.version).toBe(4);
    expect(e.applicability(id)).toContain('revocation');
    expect(e.project(B).cases![0].decision).toEqual(original);
    expect(e.project(B).events!.at(-1)?.reason).toBe('Synthetic unavailable-source revocation');
  });
  it('revocation stays terminal after bytes/value/policy return', () => {
    const { e, id } = decided();
    e.revoke(B, uid(), id, 3, 'Synthetic revoke');
    e.toggleBytes();
    e.toggleBytes();
    e.simulate('configured');
    expect(e.applicability(id)).toContain('revocation');
    expect(() => e.revoke(B, uid(), id, 4, 'Again')).toThrow();
  });
  it('replacement draft is separate and old decision stays until new review', () => {
    const { e, id } = decided(),
      old = e.project(B).cases![0].decision;
    const r = e.create(A, uid(), id, 'Synthetic replacement');
    expect(e.applicability(id)).not.toContain('Superseded');
    e.submit(A, uid(), r.resource_id, 1);
    e.decide(
      B,
      uid(),
      r.resource_id,
      2,
      'administrative_approved',
      'Synthetic replacement decision',
    );
    expect(e.applicability(id)).toContain('Superseded');
    expect(e.project(B).cases!.find((c) => c.id === id)!.decision).toEqual(old);
    expect(e.project(B).cases!.find((c) => c.id === r.resource_id)!.replaces_id).toBe(id);
  });
  it('reject keeps reason/actor/time and cannot count as administrative approval', () => {
    const { e, id } = submitted();
    e.decide(B, uid(), id, 2, 'rejected', 'Synthetic missing source');
    const d = e.project(B).cases![0].decision!;
    expect(d.reason).toBe('Synthetic missing source');
    expect(d.actor_user).toBe(B.user);
    expect(d.recorded_at).toBe('2026-10-16T00:00:00.000Z');
    expect(e.applicability(id)).toBe('Synthetic rejection recorded');
    expect(() => e.revoke(B, uid(), id, 3, 'Revoke')).toThrow();
  });
  it('exact same UUID returns immutable receipt without event/case churn', () => {
    const { e, id } = submitted(),
      u = uid();
    const r = e.decide(B, u, id, 2, 'administrative_approved', 'Synthetic');
    const before = e.project(B);
    expect(e.decide(B, u, id, 2, 'administrative_approved', 'Synthetic')).toEqual(r);
    expect(e.project(B)).toEqual(before);
    expect(() => e.decide(B, u, id, 2, 'administrative_approved', 'Changed')).toThrow(/UUID/);
  });
  it('unknown or other-actor receipts are never absence or fake Saved', () => {
    const { e, id } = submitted(),
      u = uid();
    e.decide(B, u, id, 2, 'rejected', 'Synthetic');
    expect(() => e.recover(A, u)).toThrow(/absence/);
    expect(() => e.recover(B, uid())).toThrow(/absence/);
    expect(() => e.recover(X, u)).toThrow(/private/);
  });
  it('private projection withholds cases/policy/designations/history not fake empty arrays', () => {
    const { e } = decided();
    const p = e.project(X);
    expect(p.private_fields).toBe('withheld');
    expect(p.cases).toBeNull();
    expect(p.events).toBeNull();
    expect(p.policy).toBeNull();
    expect(p.manifest).toBeNull();
  });
  it('returned data cannot mutate fixed fixture records or event snapshots', () => {
    const { e } = decided();
    const p = e.project(B);
    p.cases![0].decision!.reason = 'Changed outside';
    p.events![0].reason = 'Changed outside';
    p.policy!.reviewers[0] = { ...p.policy!.reviewers[0], label: 'Changed' } as any;
    expect(e.project(B).cases![0].decision!.reason).toBe(
      'SYNTHETIC administrative decision reason',
    );
    expect(e.project(B).events![0].reason).not.toBe('Changed outside');
    expect(e.policyView().reviewers[0].label).toBe('Synthetic reviewer B');
  });
});
