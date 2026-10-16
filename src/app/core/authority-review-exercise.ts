import { Injectable } from '@angular/core';
export const EXERCISE_CENTRE = '10101010-1010-4010-8010-101010101010';
export const EXERCISE_POLICY = '20202020-2020-4020-8020-202020202020';
export type ExerciseRole = 'author' | 'reviewer' | 'second_reviewer' | 'configurer' | 'limited';
export interface ExerciseActor {
  user: string;
  person: string;
  viewAs: boolean;
  superAdmin: boolean;
}
const ROSTER = Object.freeze({
  author: Object.freeze({
    user: 'synthetic-user-A',
    person: 'synthetic-person-A',
    label: 'Synthetic preparer A',
  }),
  reviewer: Object.freeze({
    user: 'synthetic-user-B',
    person: 'synthetic-person-B',
    label: 'Synthetic reviewer B',
  }),
  second_reviewer: Object.freeze({
    user: 'synthetic-user-D',
    person: 'synthetic-person-D',
    label: 'Synthetic reviewer D',
  }),
  configurer: Object.freeze({
    user: 'synthetic-user-C',
    person: 'synthetic-person-C',
    label: 'Synthetic provenance editor C',
  }),
  limited: Object.freeze({
    user: 'synthetic-user-X',
    person: 'synthetic-person-X',
    label: 'Synthetic limited viewer X',
  }),
});
export const EXERCISE_ROLES = Object.entries(ROSTER).map(([role, a]) => ({
  role: role as ExerciseRole,
  label: a.label,
}));
export const exerciseActor = (role: ExerciseRole): ExerciseActor => ({
  user: ROSTER[role].user,
  person: ROSTER[role].person,
  viewAs: false,
  superAdmin: false,
});
export type ExerciseScenario =
  | 'configured'
  | 'missing_policy'
  | 'criteria_unset'
  | 'designation_missing'
  | 'separation_unset'
  | 'qualification_unknown';
export interface ReviewManifest {
  centre_id: string;
  profile_revision: number;
  configuration_revision: number;
  dependency_revision: number;
  inventory_revision: number;
  proposal_policy_revision: number;
  authority_policy_id: string;
  authority_policy_revision: number;
  designation_revision: number;
  qualification_revision: number;
  evidence: { id: string; version: number; kind: 'assessment' };
  original: {
    id: string;
    sha256: string;
    size: number;
    mime: string;
    recorded_composite: {
      action: 'attach';
      configuration_version: number;
      evidence_version: number;
      dependency_revision: number;
    };
  };
  proposed_room_people: number | null;
}
export interface ExerciseDecision {
  result: 'administrative_approved' | 'rejected';
  reason: string;
  actor_user: string;
  actor_person: string;
  recorded_at: string;
  case_version: number;
  manifest: ReviewManifest;
}
export interface ExerciseCase {
  id: string;
  version: number;
  author_user: string;
  author_person: string;
  created_at: string;
  state: 'draft' | 'submitted' | 'reviewed';
  replaces_id: string | null;
  bound: ReviewManifest;
  decision: ExerciseDecision | null;
}
export interface ExerciseEvent {
  id: string;
  case_id: string | null;
  action: string;
  reason: string;
  actor_user: string;
  actor_person: string;
  recorded_at: string;
  result_version: number | null;
  snapshot: ExerciseCase | null;
}
export type ExerciseCommand =
  | 'create'
  | 'capture'
  | 'submit'
  | 'approve'
  | 'reject'
  | 'revoke'
  | 'replacement'
  | 'policy_draft';
export interface ExerciseReceipt {
  uuid: string;
  kind: ExerciseCommand;
  resource_id: string;
  version: number;
  actor_user: string;
  recorded_at: string;
}
export interface ExerciseProjection {
  private_fields: 'included' | 'withheld';
  cases: ExerciseCase[] | null;
  events: ExerciseEvent[] | null;
  policy: ReturnType<AuthorityReviewExercise['policyView']> | null;
  manifest: ReviewManifest | null;
  blockers: string[];
  clock: string;
  operational_authority: 'unavailable';
}
export class ExerciseFailure extends Error {
  constructor(
    readonly code: 'denied' | 'invalid' | 'conflict' | 'unknown',
    message: string,
  ) {
    super(message);
  }
}
const clone = <T>(x: T): T => structuredClone(x);
function freeze<T>(x: T): T {
  if (x && typeof x === 'object') {
    Object.values(x).forEach(freeze);
    Object.freeze(x);
  }
  return x;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** In-memory SYNTHETIC fixture service. No HTTP, operational adapter, file bytes or real policy. */
@Injectable({ providedIn: 'root' })
export class AuthorityReviewExercise {
  private cases: ExerciseCase[] = [];
  private events: ExerciseEvent[] = [];
  private receipts = new Map<string, { body: string; receipt: ExerciseReceipt; person: string }>();
  private invalid = new Map<string, string>();
  private revoked = new Set<string>();
  private superseded = new Map<string, string>();
  scenario: ExerciseScenario = 'missing_policy';
  clock = Date.parse('2026-10-16T00:00:00Z');
  readonly expiry = Date.parse('2026-10-17T00:00:00Z');
  private revision = 1;
  private inventory = 1;
  private evidenceVersion = 1;
  private people: number | null = 0;
  private bytesAvailable = true;
  private draft = {
    version: 1,
    source: 'SYNTHETIC provenance draft — no real issuer',
    revision: 'SYNTHETIC-DRAFT-1',
    notes: 'Saving cannot configure trust or assign reviewers.',
  };
  role(a: ExerciseActor): ExerciseRole | null {
    if (a.viewAs || a.superAdmin) return null;
    return (
      (Object.keys(ROSTER) as ExerciseRole[]).find(
        (r) => ROSTER[r].user === a.user && ROSTER[r].person === a.person,
      ) ?? null
    );
  }
  private readable(a: ExerciseActor) {
    const r = this.role(a);
    return !!r && r !== 'limited';
  }
  private require(a: ExerciseActor, roles: ExerciseRole[]) {
    if (
      !this.readable(a) ||
      !roles.includes(this.role(a)!) ||
      (roles.some((r) => r === 'reviewer' || r === 'second_reviewer') &&
        this.scenario === 'designation_missing')
    )
      throw new ExerciseFailure(
        'denied',
        'The fixed synthetic designation does not permit this actual user/person action. View-as and Super Admin flags do not authorize it.',
      );
  }
  policyView() {
    return {
      id: EXERCISE_POLICY,
      version: this.revision,
      fixture: 'SYNTHETIC-FIXED-BOOTSTRAP-1',
      configured: this.scenario !== 'missing_policy',
      source: 'SYNTHETIC policy fixture; no LGU policy or qualification asserted',
      effective: '2026-10-16T00:00:00Z',
      expires: '2026-10-17T00:00:00Z',
      criteria:
        this.scenario === 'criteria_unset'
          ? 'Unset'
          : 'SYNTHETIC-C1: current purpose-qualified simulation source and exact bound inputs',
      separation:
        this.scenario === 'separation_unset'
          ? 'Unset'
          : 'SYNTHETIC rule: distinct actual preparer, provenance editor and designated reviewer',
      reviewers: [ROSTER.reviewer, ROSTER.second_reviewer],
      configurer: ROSTER.configurer,
      qualification:
        this.scenario === 'qualification_unknown'
          ? 'Unverified'
          : 'Accepted for SIMULATED purpose only; not professional qualification',
      bytes_available: this.bytesAvailable,
      provenance_draft: clone(this.draft),
    };
  }
  manifest(): ReviewManifest {
    return {
      centre_id: EXERCISE_CENTRE,
      profile_revision: 1,
      configuration_revision: this.revision,
      dependency_revision: this.revision,
      inventory_revision: this.inventory,
      proposal_policy_revision: 1,
      authority_policy_id: EXERCISE_POLICY,
      authority_policy_revision: this.revision,
      designation_revision: this.revision,
      qualification_revision: this.revision,
      evidence: {
        id: '30303030-3030-4030-8030-303030303030',
        version: this.evidenceVersion,
        kind: 'assessment',
      },
      original: {
        id: '40404040-4040-4040-8040-404040404040',
        sha256: 'e'.repeat(64),
        size: 2048,
        mime: 'application/pdf',
        recorded_composite: {
          action: 'attach',
          configuration_version: 1,
          evidence_version: 1,
          dependency_revision: 1,
        },
      },
      proposed_room_people: this.people,
    };
  }
  blockers() {
    const b: string[] = [];
    if (this.scenario === 'missing_policy')
      b.push('Actual policy unavailable; no LGU authority is configured.');
    if (this.scenario === 'criteria_unset') b.push('Required simulation criteria are unset.');
    if (this.scenario === 'designation_missing') b.push('Reviewer designation unavailable.');
    if (this.scenario === 'separation_unset') b.push('Actor separation policy is unset.');
    if (this.scenario === 'qualification_unknown')
      b.push('Source purpose/qualification is unverified; a file hash is not qualification.');
    if (!this.bytesAvailable) b.push('Relied-on synthetic original is unavailable.');
    if (this.clock >= this.expiry) b.push('Synthetic policy/source validity has reached expiry.');
    return b;
  }
  project(a: ExerciseActor): ExerciseProjection {
    const included = this.readable(a);
    return {
      private_fields: included ? 'included' : 'withheld',
      cases: included ? clone(this.cases) : null,
      events: included ? clone(this.events) : null,
      policy: included ? this.policyView() : null,
      manifest: included ? this.manifest() : null,
      blockers: included
        ? this.blockers()
        : ['Private review details withheld; this does not mean no policy or cases exist.'],
      clock: new Date(this.clock).toISOString(),
      operational_authority: 'unavailable',
    };
  }
  applicability(id: string) {
    const c = this.cases.find((c) => c.id === id);
    if (!c) return 'Unavailable';
    if (this.revoked.has(id)) return 'Synthetic administrative revocation recorded';
    if (this.superseded.has(id)) return 'Superseded by a separate synthetic case';
    if (this.invalid.has(id)) return 'Invalidated: ' + this.invalid.get(id);
    if (this.clock >= this.expiry) return 'Expired at synthetic clock boundary';
    if (c.decision?.result === 'administrative_approved')
      return 'Synthetic administrative approval recorded — operational authority unavailable';
    if (c.decision?.result === 'rejected') return 'Synthetic rejection recorded';
    return c.state === 'submitted'
      ? 'Submitted for synthetic administrative review'
      : 'Synthetic draft — no decision';
  }
  private event(a: ExerciseActor, action: string, reason: string, c: ExerciseCase | null) {
    this.events = [
      ...this.events,
      freeze({
        id: crypto.randomUUID(),
        case_id: c?.id ?? null,
        action,
        reason,
        actor_user: a.user,
        actor_person: a.person,
        recorded_at: new Date(this.clock).toISOString(),
        result_version: c?.version ?? null,
        snapshot: c ? clone(c) : null,
      }),
    ];
  }
  private invalidate(reason: string) {
    for (const c of this.cases)
      if (c.state !== 'draft' && !this.invalid.has(c.id)) this.invalid.set(c.id, reason);
  }
  /** Explicitly local fixture controls, never product policy registration or an API operation. */
  simulate(scenario: ExerciseScenario) {
    this.scenario = scenario;
    this.revision++;
    this.invalidate(
      'A simulation policy/designation/source dependency changed; reverting values cannot restore the original decision.',
    );
  }
  changeRoom() {
    this.people = this.people === 0 ? 2 : 0;
    this.inventory++;
    this.revision++;
    this.invalidate('Proposed inventory changed at a newer dependency revision.');
  }
  toggleBytes() {
    this.bytesAvailable = !this.bytesAvailable;
    this.revision++;
    this.evidenceVersion++;
    this.invalidate('Relied-on original availability/link dependency changed.');
  }
  advanceExpiry() {
    this.clock = Math.max(this.clock, this.expiry);
    this.invalidate('Synthetic expiry boundary reached; clock cannot move backwards.');
  }
  private current(id: string, expected: number) {
    const c = this.cases.find((c) => c.id === id);
    if (!c) throw new ExerciseFailure('unknown', 'Synthetic case unavailable.');
    if (c.version !== expected)
      throw new ExerciseFailure(
        'conflict',
        'Case version changed. Outcome must be reconciled; no automatic replacement intent.',
      );
    return c;
  }
  private replace(c: ExerciseCase) {
    this.cases = this.cases.map((old) => (old.id === c.id ? freeze(clone(c)) : old));
  }
  private ready(c: ExerciseCase) {
    if (this.blockers().length || !same(c.bound, this.manifest()) || this.invalid.has(c.id))
      throw new ExerciseFailure(
        'conflict',
        'Policy prerequisites or exact dependency manifest are not current. Compare deliberately; no silent rebind or approval.',
      );
  }
  private execute(
    a: ExerciseActor,
    uuid: string,
    kind: ExerciseCommand,
    body: unknown,
    work: () => { id: string; version: number },
  ): ExerciseReceipt {
    if (!this.readable(a))
      throw new ExerciseFailure('denied', 'Current actual-user private access is required.');
    if (!/^[0-9a-f-]{36}$/i.test(uuid))
      throw new ExerciseFailure('invalid', 'Valid UUID required.');
    const key = a.user + ':' + uuid,
      value = JSON.stringify({ kind, body }),
      prior = this.receipts.get(key);
    if (prior) {
      if (prior.person !== a.person || prior.body !== value)
        throw new ExerciseFailure(
          'conflict',
          'UUID belongs to a different kind/body/acting person.',
        );
      return clone(prior.receipt);
    }
    if (this.events.length >= 100 || this.cases.length >= 20)
      throw new ExerciseFailure(
        'invalid',
        'Synthetic exercise bound reached; do not infer production capacity.',
      );
    const r = work(),
      receipt = freeze({
        uuid,
        kind,
        resource_id: r.id,
        version: r.version,
        actor_user: a.user,
        recorded_at: new Date(this.clock).toISOString(),
      });
    this.receipts.set(key, { body: value, receipt, person: a.person });
    return clone(receipt);
  }
  recover(a: ExerciseActor, uuid: string) {
    if (!this.readable(a))
      throw new ExerciseFailure('denied', 'Current private access unavailable.');
    const p = this.receipts.get(a.user + ':' + uuid);
    if (!p || p.person !== a.person)
      throw new ExerciseFailure('unknown', 'No known own receipt. Unknown does not prove absence.');
    return clone(p.receipt);
  }
  create(a: ExerciseActor, uuid: string, replaces: string | null = null, reason = '') {
    this.require(a, ['author']);
    return this.execute(a, uuid, replaces ? 'replacement' : 'create', { replaces, reason }, () => {
      if (
        (replaces && !this.cases.some((c) => c.id === replaces && c.decision)) ||
        (replaces && !reason.trim())
      )
        throw new ExerciseFailure(
          'invalid',
          'Replacement requires an existing decided case and a reason.',
        );
      const c = freeze({
        id: crypto.randomUUID(),
        version: 1,
        author_user: a.user,
        author_person: a.person,
        created_at: new Date(this.clock).toISOString(),
        state: 'draft' as const,
        replaces_id: replaces,
        bound: this.manifest(),
        decision: null,
      });
      this.cases = [...this.cases, c];
      this.event(a, replaces ? 'replacement_draft' : 'draft_created', reason, c);
      return { id: c.id, version: 1 };
    });
  }
  capture(a: ExerciseActor, uuid: string, id: string, expected: number) {
    this.require(a, ['author']);
    return this.execute(a, uuid, 'capture', { id, expected }, () => {
      const c = this.current(id, expected);
      if (c.state !== 'draft' || c.author_user !== a.user)
        throw new ExerciseFailure('denied', 'Only its preparer may explicitly recapture a draft.');
      const next = { ...c, version: c.version + 1, bound: this.manifest() };
      this.replace(next);
      this.event(
        a,
        'draft_inputs_recaptured',
        'Explicit current comparison adopted for this draft only',
        next,
      );
      return { id, version: next.version };
    });
  }
  submit(a: ExerciseActor, uuid: string, id: string, expected: number) {
    this.require(a, ['author']);
    return this.execute(a, uuid, 'submit', { id, expected }, () => {
      const c = this.current(id, expected);
      if (c.state !== 'draft' || c.author_user !== a.user)
        throw new ExerciseFailure('denied', 'Only its actual preparer submits a draft.');
      this.ready(c);
      const next = { ...c, version: c.version + 1, state: 'submitted' as const };
      this.replace(next);
      this.event(a, 'submitted', 'Synthetic administrative submission only', next);
      return { id, version: next.version };
    });
  }
  decide(
    a: ExerciseActor,
    uuid: string,
    id: string,
    expected: number,
    result: 'administrative_approved' | 'rejected',
    reason: string,
  ) {
    this.require(a, ['reviewer', 'second_reviewer']);
    const kind = result === 'administrative_approved' ? 'approve' : 'reject';
    return this.execute(a, uuid, kind, { id, expected, result, reason }, () => {
      const c = this.current(id, expected);
      if (c.state !== 'submitted' || c.author_user === a.user || a.user === ROSTER.configurer.user)
        throw new ExerciseFailure(
          'denied',
          'Distinct actual designated reviewer required; another acting person is not separation.',
        );
      if (!reason.trim())
        throw new ExerciseFailure('invalid', 'Record a synthetic administrative decision reason.');
      this.ready(c);
      const decision = freeze({
          result,
          reason: reason.trim(),
          actor_user: a.user,
          actor_person: a.person,
          recorded_at: new Date(this.clock).toISOString(),
          case_version: c.version + 1,
          manifest: clone(c.bound),
        }),
        next = { ...c, version: c.version + 1, state: 'reviewed' as const, decision };
      this.replace(next);
      this.event(a, kind, reason.trim(), next);
      if (result === 'administrative_approved' && c.replaces_id) {
        const old = this.cases.find((old) => old.id === c.replaces_id)!;
        if (!this.revoked.has(old.id) && !this.superseded.has(old.id)) {
          this.superseded.set(old.id, c.id);
          this.event(a, 'superseded', 'Replaced by separate synthetic case ' + c.id, old);
        }
      }
      return { id, version: next.version };
    });
  }
  revoke(a: ExerciseActor, uuid: string, id: string, expected: number, reason: string) {
    this.require(a, ['reviewer', 'second_reviewer']);
    return this.execute(a, uuid, 'revoke', { id, expected, reason }, () => {
      const c = this.current(id, expected);
      if (
        c.decision?.result !== 'administrative_approved' ||
        this.revoked.has(id) ||
        this.superseded.has(id)
      )
        throw new ExerciseFailure(
          'conflict',
          'Only an unsuperseded synthetic administrative approval may be revoked.',
        );
      if (!reason.trim()) throw new ExerciseFailure('invalid', 'Revocation reason required.');
      const next = { ...c, version: c.version + 1 };
      this.revoked.add(id);
      this.replace(next);
      this.event(a, 'revoked', reason.trim(), next);
      return { id, version: next.version };
    });
  }
  saveProvenance(
    a: ExerciseActor,
    uuid: string,
    input: { source: string; revision: string; notes: string },
  ) {
    this.require(a, ['configurer']);
    return this.execute(a, uuid, 'policy_draft', input, () => {
      if (
        Object.keys(input).sort().join(',') !== 'notes,revision,source' ||
        !input.source.trim() ||
        !input.revision.trim() ||
        input.source.length > 1000 ||
        input.notes.length > 1000 ||
        input.revision.length > 160
      )
        throw new ExerciseFailure(
          'invalid',
          'Only bounded provenance draft fields are allowed; no designation or authority assignment.',
        );
      this.draft = { ...clone(input), version: this.draft.version + 1 };
      this.event(
        a,
        'provenance_draft_saved',
        'Synthetic draft only; fixed bootstrap/reviewers unchanged',
        null,
      );
      return { id: EXERCISE_POLICY, version: this.draft.version };
    });
  }
}
