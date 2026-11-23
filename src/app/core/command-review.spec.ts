import { describe, it, expect } from 'vitest';
import { Person } from './access';
import {
  CommandReviewStore,
  CommandIncident,
  newIncident,
  intakeErrors,
  closureErrors,
  legacyIncidentStage,
  resourceAvailable,
  invalidateResource,
  ResponseAction,
  canReadIncident,
} from './command-review';
import { formatPHT } from './dates';
const admin: Person = { id: 'exercise', name: 'Exercise reviewer', role: 'Admin', superAdmin: true, scope: 'lgu', tabs: {} };
const scoped: Person = {
  ...admin,
  superAdmin: false,
  scope: ['Tawad'],
  tabs: {
    sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View', 'Edit', 'Verify', 'Dispatch', 'Respond', 'Close'] } },
  },
};
function assigned(s: CommandReviewStore, id = 'INC-EX-002') {
  const d = structuredClone(s.incidents().find((i) => i.id === id)!);
  const available = s.resources().filter(resourceAvailable);
  d.assignment = {
    team: available.find((r) => r.kind === 'Team')!.id,
    vehicle: available.find((r) => r.kind === 'Vehicle')!.id,
    equipment: available.find((r) => r.kind === 'Equipment')!.id,
    versions: Object.fromEntries(available.map((r) => [r.id, r.version])),
    lead: available.find((r) => r.kind === 'Team')!.lead,
    instructions: 'Synthetic response instructions',
    destination: 'Exercise receiving point',
    suitable: true,
  };
  return d;
}
function closure(d: CommandIncident) {
  d.closure = {
    outcome: 'Resolved',
    summary: 'Synthetic assisted response complete',
    people: 3,
    destination: 'Exercise receiver',
    receiver: 'Exercise staff',
    reference: 'HANDOFF-EX',
    handoffRequired: true,
    handoffConfirmed: true,
    noHandoffReason: '',
    evidence: [],
    exception: 'Synthetic exercise: no media created',
    followup: '',
  };
  return d;
}
describe('command review state and evidence', () => {
  it('distinguishes unknown/zero/multiple reported households and unverified references from authorized linkage', () => {
    const d = newIncident();
    for (const count of [null, 0, 3]) {
      d.households = count;
      expect(intakeErrors(d).some((e) => e.startsWith('Reported households'))).toBe(false);
    }
    d.households = -1;
    expect(intakeErrors(d)).toContain('Reported households must be a whole number of zero or more, or unknown.');
    d.households = 2;
    d.reportedRelation = { kind: 'Family', id: 'EX-REPORTED-FAMILY', source: '' };
    expect(intakeErrors(d).some((e) => e.startsWith('A reported household'))).toBe(true);
    d.reportedRelation.source = 'Exercise caller supplied reference';
    expect(intakeErrors(d).some((e) => e.startsWith('A reported household'))).toBe(false);
    d.barangay = 'Bangad';
    expect(canReadIncident(scoped, d)).toBe(false);
    d.reportedRelation.kind = 'None';
    expect(intakeErrors(d)).toContain('Clear the reported reference or choose its household/family kind.');
  });
  it('formats UTC instants in PHT across day rollover without changing stored chronological values', () => {
    const instant = '2026-10-14T16:05:00.000Z';
    expect(formatPHT(instant)).toContain('00:05:00');
    expect(formatPHT(instant)).toMatch(/15.*2026/);
    expect(formatPHT(instant)).toContain('PHT (UTC+8)');
    expect(formatPHT('not a date')).toBe('Not recorded');
    const s = new CommandReviewStore(),
      d = structuredClone(s.incidents()[2]);
    const at = new Date(Date.now() + 8 * 3600000 - 1000).toISOString().slice(0, -1) + '+08:00';
    const e: ResponseAction = {
      action: 'Arrived on scene',
      at,
      notes: 'Synthetic arrival',
      people: null,
      destination: '',
      receiver: '',
      reference: '',
      confirmed: false,
      media: [],
    };
    expect(s.act(d, 'response', admin, e).ok).toBe(true);
    const recorded = s.incidents()[2].timeline.find((t) => t.action === 'Arrived on scene')!;
    expect(recorded.at).toBe(new Date(at).toISOString());
    expect(recorded.recordedAt).toMatch(/Z$/);
    expect(recorded.kind).toBe('response');
  });
  it('retains superseded submitted evidence read-only and revalidates a corrected proposal without media', () => {
    const s = new CommandReviewStore();
    let d = closure(structuredClone(s.incidents()[2]));
    d.closure.exception = '';
    d.closure.evidence = [{ name: 'submitted-exercise.png', type: 'image/png', size: 1, url: 'blob:submitted-exercise' }];
    expect(s.act(d, 'propose closure', admin).ok).toBe(true);
    d = structuredClone(s.incidents()[2]);
    expect(s.act(d, 'return', admin, undefined, 'Correct the evidence selection').ok).toBe(true);
    d = structuredClone(s.incidents()[2]);
    d.closure.evidence = [];
    d.closure.handoffConfirmed = true;
    expect(s.act(d, 'propose closure', admin).ok).toBe(false);
    d.closure.exception = 'Justified exercise exception';
    expect(s.act(d, 'propose closure', admin).ok).toBe(true);
    expect(s.incidents()[2].closure.evidence).toHaveLength(0);
    expect(s.incidents()[2].evidenceArchive![0].items[0].name).toBe('submitted-exercise.png');
  });
  it('keeps legacy acknowledgement distinct from validation and historical closure proof', () => {
    expect(legacyIncidentStage('Acknowledged').stage).toBe('Received');
    expect(legacyIncidentStage('Closed').notice).toContain('Check the response and handoff records');
  });
  it('validates manual/GPS intake, own-barangay permissions and idempotent retries', () => {
    const s = new CommandReviewStore(),
      d = newIncident();
    d.title = 'Exercise';
    d.reporter = 'Exercise caller';
    d.location = 'Manual exercise location';
    d.notes = 'Exercise needs';
    d.barangay = 'Tawad';
    d.latitude = 12;
    expect(intakeErrors(d)).toContain('Supply both GPS coordinates, or leave both unknown.');
    d.latitude = null;
    const first = s.create(d, 'same-attempt', scoped),
      second = s.create(d, 'same-attempt', scoped);
    expect(first.ok).toBe(true);
    expect(second.id).toBe(first.id);
    expect(s.incidents().filter((i) => i.id === first.id)).toHaveLength(1);
    d.barangay = 'Bangad';
    expect(s.create(d, 'outside-scope', scoped).ok).toBe(false);
  });
  it('requires validation evidence and blocks duplicate/non-actionable dispatch', () => {
    const s = new CommandReviewStore();
    let d = structuredClone(s.incidents()[0]);
    d.decision = 'Validated';
    expect(s.act(d, 'validate', admin).ok).toBe(false);
    d.verificationSource = 'Exercise focal';
    d.verificationNotes = 'Exercise checked';
    d.locationConfirmed = d.sourceChecked = d.needsReviewed = d.duplicatesChecked = true;
    expect(s.act(d, 'validate', admin).ok).toBe(true);
    d = structuredClone(s.incidents()[0]);
    d.decision = 'Duplicate report';
    d.duplicateOf = d.id;
    expect(s.act(d, 'validate', admin).ok).toBe(false);
    d.duplicateOf = 'INC-EX-002';
    expect(s.act(d, 'validate', admin).ok).toBe(true);
    expect(s.act(assigned(s, 'INC-EX-001'), 'dispatch', admin).ok).toBe(false);
  });
  it('does not double-assign resources and rejects stale readiness and incident versions', () => {
    const s = new CommandReviewStore();
    const d = assigned(s),
      stale = structuredClone(d);
    expect(s.act(d, 'dispatch', admin).ok).toBe(true);
    expect(s.act(stale, 'dispatch', admin).conflict).toBe(true);
    expect(s.resources().filter((r) => r.assignedTo === d.id)).toHaveLength(3);
    const s2 = new CommandReviewStore(),
      draft = assigned(s2);
    const resource = structuredClone(s2.resources().find((r) => r.id === draft.assignment.team)!);
    resource.notes = 'Rechecked synthetic notes';
    expect(s2.saveResource(resource, admin).ok).toBe(true);
    expect(s2.act(draft, 'dispatch', admin).conflict).toBe(true);
    const other = structuredClone(s.incidents()[0]);
    other.stage = 'Validated';
    other.decision = 'Validated';
    other.locationConfirmed = true;
    s.incidents.update((rows) => rows.map((i) => (i.id === other.id ? other : i)));
    const competing = structuredClone(stale);
    Object.assign(competing, { id: other.id, version: other.version });
    expect(s.act(competing, 'dispatch', admin).ok).toBe(false);
  });
  it('keeps roster changes unconfirmed on revert and prevents assigned resource edits', () => {
    const s = new CommandReviewStore(),
      before = structuredClone(s.resources()[0]),
      after = structuredClone(before);
    after.lead = 'Different exercise lead';
    invalidateResource(before, after);
    expect(resourceAvailable(after)).toBe(false);
    expect(after.rosterReady).toBe(false);
    const changed = structuredClone(after);
    after.lead = before.lead;
    invalidateResource(changed, after);
    expect(resourceAvailable(after)).toBe(false);
    expect(s.saveResource(structuredClone(s.resources()[1]), admin).ok).toBe(false);
  });
  it('requires chronological response, receiving confirmation and response notes', () => {
    const s = new CommandReviewStore(),
      d = structuredClone(s.incidents()[2]);
    const e: ResponseAction = {
      action: 'Handoff complete',
      at: new Date().toISOString(),
      notes: 'Synthetic response',
      people: 3,
      destination: 'Exercise receiving point',
      receiver: 'Exercise receiving staff',
      reference: 'EX-HANDOFF',
      confirmed: false,
      media: [],
    };
    expect(s.act(d, 'response', admin, e).ok).toBe(false);
    e.confirmed = true;
    e.at = '2000-01-01T00:00:00Z';
    expect(s.act(d, 'response', admin, e).ok).toBe(false);
    e.at = new Date().toISOString();
    expect(s.act(d, 'response', admin, e).ok).toBe(true);
    expect(s.incidents()[2].timeline.some((t) => t.action === 'Handoff complete')).toBe(true);
  });
  it('requires reviewed response evidence and applicable handoff, releases resources only after final closure', () => {
    const s = new CommandReviewStore();
    let d = closure(structuredClone(s.incidents()[2]));
    d.closure.exception = '';
    d.media = [{ name: 'citizen-photo.png', url: 'blob:exercise', type: 'image/png', size: 1 }];
    expect(closureErrors(d)).toContain('Attach response evidence or explain the justified evidence exception.');
    d.closure.exception = 'Synthetic exception';
    d.closure.handoffConfirmed = false;
    expect(s.act(d, 'propose closure', admin).ok).toBe(false);
    d.closure.handoffConfirmed = true;
    expect(s.act(d, 'propose closure', admin).ok).toBe(true);
    d = structuredClone(s.incidents()[2]);
    expect(s.act(d, 'close', admin).ok).toBe(false);
    expect(s.resources().filter((r) => r.assignedTo === d.id)).toHaveLength(3);
    d.evidenceReviewed = d.handoffReviewed = true;
    expect(s.act(d, 'close', admin).ok).toBe(true);
    expect(s.incidents()[2].stage).toBe('Closed');
    expect(
      s
        .resources()
        .filter((r) => r.id.endsWith('-1'))
        .every((r) => r.assignedTo === null && r.status === 'Needs check' && !resourceAvailable(r)),
    ).toBe(true);
  });
  it('denies out-of-scope staff and missing per-action privileges', () => {
    const s = new CommandReviewStore(),
      d = assigned(s);
    expect(s.act(d, 'dispatch', scoped).ok).toBe(false);
    const viewer = { ...scoped, tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View'] } } } };
    expect(s.act(structuredClone(s.incidents()[0]), 'validate', viewer).ok).toBe(false);
    expect(s.saveResource(structuredClone(s.resources()[0]), scoped).ok).toBe(false);
  });
  it('returns a closure for documented correction without losing proposal text or releasing resources', () => {
    const s = new CommandReviewStore();
    let d = closure(structuredClone(s.incidents()[2]));
    expect(s.act(d, 'propose closure', admin).ok).toBe(true);
    d = structuredClone(s.incidents()[2]);
    expect(s.act(d, 'return', admin).ok).toBe(false);
    expect(s.act(d, 'return', admin, undefined, 'Check receiving reference again').ok).toBe(true);
    const corrected = s.incidents()[2];
    expect(corrected.stage).toBe('Responding');
    expect(corrected.closure.summary).toBe(d.closure.summary);
    expect(corrected.closure.handoffConfirmed).toBe(false);
    expect(corrected.timeline.at(-1)?.notes).toContain('Check receiving reference again');
    expect(s.resources().filter((r) => r.assignedTo === d.id)).toHaveLength(3);
  });
});
