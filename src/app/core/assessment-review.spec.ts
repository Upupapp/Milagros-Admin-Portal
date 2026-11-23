import { TestBed } from '@angular/core/testing';
import { Person } from './access';
import { assessmentPdf } from '../../testing/assessment-pdf';
import { readDocument } from './service-def';
import {
  AssessmentData,
  AssessmentRecord,
  AssessmentReviewStore,
  assessmentCents,
  assessmentErrors,
  consolidateAssessments,
  emptyAssessment,
} from './assessment-review';
const actor: Person = {
  id: 'synthetic-municipal-staff',
  name: 'Exercise staff',
  role: 'Staff',
  superAdmin: false,
  scope: 'lgu',
  tabs: {
    sakuna: {
      subs: ['damage-and-needs'],
      items: { 'Damage & needs': ['View', 'Edit assessment', 'Submit assessment', 'Validate assessment', 'Consolidate assessments'] },
    },
  },
};
const at = () => new Date(Date.now() - 60000).toISOString();
const data = (): AssessmentData => ({
  ...emptyAssessment(),
  at: at(),
  families: 1,
  people: 2,
  familyIds: 'FAMILY-EX-A',
  personIds: 'MEMBER-EX-A1\nMEMBER-EX-A2',
  completeCoverage: true,
  method: 'Synthetic door-to-door exercise method',
  source: 'Synthetic assessment team',
  housesTotal: 0,
  housesPartial: 1,
  categories: emptyAssessment().categories.map((c) => ({
    ...c,
    estimate: '10.25',
    description: 'Synthetic category extent',
    source: 'Synthetic estimate evidence',
  })),
  needs: [
    {
      id: 'NEED-EX-A',
      kind: 'Water',
      quantity: 10,
      unit: 'litres',
      detail: 'Synthetic unmet water need',
      owner: 'Synthetic water focal',
      requestRef: 'EX-PROPOSED-ONLY',
    },
  ],
});
function save(s: AssessmentReviewStore, d = data()) {
  const r = s.save(actor, null, 0, d, crypto.randomUUID());
  expect(r.ok).toBe(true);
  return s.all().at(-1)!;
}
function validate(s: AssessmentReviewStore, r: AssessmentRecord) {
  expect(s.submit(actor, r.id, r.version).ok).toBe(true);
  r = s.byId(r.id)!;
  expect(
    s.review(actor, r.id, r.version, { outcome: 'Validated', source: 'Synthetic municipal evidence review', checks: [true, true, true] })
      .ok,
  ).toBe(true);
  return s.byId(r.id)!;
}
describe('assessment revision and consolidation', () => {
  it('parses the valid PDF fixture, keeps immutable submitted bytes and blocks validation when they are unavailable', async () => {
    const s = TestBed.inject(AssessmentReviewStore),
      file = new File([assessmentPdf('SYNTHETIC ASSESSMENT ORIGINAL') as BlobPart], 'synthetic-original.pdf', { type: 'application/pdf' }),
      worker =
        'file://' +
        (globalThis as unknown as { process: { cwd(): string } }).process.cwd() +
        '/node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs';
    const parsed = await readDocument(file, worker);
    expect(parsed.readAs).toBe('PDF');
    expect(parsed.text).toContain('SYNTHETIC ASSESSMENT ORIGINAL');
    const evidence = { id: 'PDF-EX', name: file.name, type: file.type, size: file.size, source: 'Synthetic PDF field notes' };
    s.media.set(evidence.id, { file, url: 'blob:synthetic-unit-original' });
    let r = save(s, { ...data(), evidence: [evidence] });
    s.submit(actor, r.id, r.version);
    r = s.byId(r.id)!;
    expect(s.evidenceAvailable(evidence)).toBe(true);
    s.media.delete(evidence.id);
    const before = structuredClone(s.all());
    expect(s.review(actor, r.id, r.version, { outcome: 'Validated', source: 'Synthetic review', checks: [true, true, true] }).ok).toBe(
      false,
    );
    expect(s.all()).toEqual(before);
    s.media.set(evidence.id, { file, url: 'blob:synthetic-unit-original' });
    s.save(actor, r.id, r.version, { ...r.data, evidence: [] }, crypto.randomUUID());
    r = s.byId(r.id)!;
    expect(r.data.evidence).toEqual([]);
    expect(r.submission!.evidence).toEqual([evidence]);
    expect(s.evidenceAvailable(r.submission!.evidence[0])).toBe(true);
    expect(s.media.get(evidence.id)!.file).toBe(file);
  });
  it('handles exact PHP cents and unknown vs zero without unsafe float totals', () => {
    expect(assessmentCents('')).toBeNull();
    expect(assessmentCents('0')).toBe(0);
    expect(assessmentCents('10.25')).toBe(1025);
    expect(assessmentCents('0.1')).toBe(10);
    for (const value of ['-1', '1.234', 'NaN', '1e8']) expect(Number.isNaN(assessmentCents(value))).toBe(true);
  });
  it('requires valid time, scoped canonical IDs and accurate complete-coverage counts', () => {
    expect(assessmentErrors(data(), actor, true)).toEqual([]);
    for (const changes of [
      { at: '' },
      { familyIds: 'FAMILY-EX-C' },
      { people: 1 },
      { personIds: 'MEMBER-EX-A1\nMEMBER-EX-A1' },
      { families: null },
    ])
      expect(assessmentErrors({ ...data(), ...changes }, actor, true).length).toBeGreaterThan(0);
    expect(
      assessmentErrors({ ...data(), families: null, people: null, familyIds: '', personIds: '', completeCoverage: false }, actor, true),
    ).toEqual([]);
  });
  it('blocks duplicate event/barangay create and replays only the original command', () => {
    const s = TestBed.inject(AssessmentReviewStore),
      d = data(),
      key = crypto.randomUUID();
    const first = s.save(actor, null, 0, d, key);
    expect(first.ok).toBe(true);
    expect(s.save(actor, null, 0, d, key).ok).toBe(true);
    expect(s.all().length).toBe(1);
    expect(s.save(actor, null, 0, d, crypto.randomUUID()).ok).toBe(false);
    expect(s.save(actor, null, 0, { ...d, method: 'Other' }, key).ok).toBe(false);
  });
  it('keeps submission immutable, permits actionable correction, and validates only the current saved submission', () => {
    const s = TestBed.inject(AssessmentReviewStore);
    let r = save(s);
    expect(s.review(actor, r.id, r.version, { outcome: 'Validated', source: 'review', checks: [true, true, true] }).ok).toBe(false);
    s.submit(actor, r.id, r.version);
    r = s.byId(r.id)!;
    s.review(actor, r.id, r.version, { outcome: 'Needs correction', source: 'Synthetic category clarification needed', checks: [] });
    r = s.byId(r.id)!;
    const original = structuredClone(r.submission);
    s.save(actor, r.id, r.version, { ...r.data, method: 'Corrected synthetic method' }, crypto.randomUUID());
    r = s.byId(r.id)!;
    expect(r.status).toBe('Draft');
    expect(r.submission).toEqual(original);
    r = validate(s, r);
    expect(r.validatedRevision).toBe(r.contentRevision);
  });
  it('editing/reverting validation excludes current figures until fresh submit/review; no-op does not reopen them', () => {
    const s = TestBed.inject(AssessmentReviewStore);
    let r = validate(s, save(s)),
      old = structuredClone(r);
    s.save(actor, r.id, r.version, r.data, crypto.randomUUID());
    expect(s.byId(r.id)!.status).toBe('Validated');
    s.save(actor, r.id, r.version, { ...r.data, method: 'Changed method' }, crypto.randomUUID());
    r = s.byId(r.id)!;
    expect(r.status).toBe('Draft');
    expect(consolidateAssessments(s.all(), 'EVENT-EX-01').validated.length).toBe(0);
    s.save(actor, r.id, r.version, old.data, crypto.randomUUID());
    expect(s.byId(r.id)!.status).toBe('Draft');
    expect(s.byId(r.id)!.validatedRevision).toBeNull();
  });
  it('requires dedicated municipal review and optimistic versions; denied/stale writes do not change records', () => {
    const s = TestBed.inject(AssessmentReviewStore);
    let r = save(s);
    s.submit(actor, r.id, r.version);
    r = s.byId(r.id)!;
    const before = structuredClone(s.all());
    expect(
      s.review({ ...actor, scope: ['Matanglad'] }, r.id, r.version, {
        outcome: 'Validated',
        source: 'Synthetic review',
        checks: [true, true, true],
      }).ok,
    ).toBe(false);
    expect(s.save(actor, r.id, r.version - 1, r.data, crypto.randomUUID()).ok).toBe(false);
    expect(s.save({ ...actor, tabs: {} }, r.id, r.version, r.data, crypto.randomUUID()).ok).toBe(false);
    expect(s.all()).toEqual(before);
  });
  it('deduplicates current identities/revisions, excludes ambiguous duplicate keys and separates preliminary/events/unknown estimates', () => {
    const s = TestBed.inject(AssessmentReviewStore),
      r = validate(s, save(s));
    let totals = consolidateAssessments([r, r], 'EVENT-EX-01');
    expect(totals.identifiedFamilies).toBe(1);
    expect(totals.identifiedPeople).toBe(2);
    expect(totals.categoryEstimates[0].knownCents).toBe(1025);
    const draft = { ...structuredClone(r), version: r.version + 1, status: 'Draft' as const, validatedRevision: null };
    expect(consolidateAssessments([r, draft], 'EVENT-EX-01').validated.length).toBe(0);
    const duplicate = { ...structuredClone(r), id: 'DUPLICATE-EX' };
    totals = consolidateAssessments([r, duplicate], 'EVENT-EX-01');
    expect(totals.ambiguousKeys).toEqual(['Matanglad']);
    expect(totals.validated.length).toBe(0);
    expect(consolidateAssessments([r], 'EVENT-EX-02').identifiedPeople).toBe(0);
    const unknown = {
      ...structuredClone(r),
      data: { ...r.data, completeCoverage: false, categories: r.data.categories.map((c) => ({ ...c, estimate: '' })) },
    };
    expect(consolidateAssessments([unknown], 'EVENT-EX-01').categoryEstimates[0]).toMatchObject({
      knownCount: 0,
      knownCents: 0,
      unknown: 1,
    });
  });
});
