import { Injectable, signal } from '@angular/core';
import { Person, can, canOpenSub } from './access';
import { BARANGAYS } from './barangays';
export const ASSESSMENT_EVENTS = [
  { id: 'EVENT-EX-01', name: 'Sample event 01' },
  { id: 'EVENT-EX-02', name: 'Sample event 02' },
];
export const ASSESSMENT_IDENTITIES = [
  { family: 'FAMILY-EX-A', people: ['MEMBER-EX-A1', 'MEMBER-EX-A2'], barangay: 'Matanglad' },
  { family: 'FAMILY-EX-B', people: ['MEMBER-EX-B1'], barangay: 'Matanglad' },
  { family: 'FAMILY-EX-C', people: ['MEMBER-EX-C1'], barangay: 'Tawad' },
];
const DAMAGE_CATEGORIES = ['Housing', 'Infrastructure', 'Agriculture', 'Livelihood'] as const;
export interface DamageCategory {
  name: (typeof DAMAGE_CATEGORIES)[number];
  estimate: string;
  description: string;
  source: string;
}
export interface AssessmentNeed {
  id: string;
  kind: string;
  quantity: number | null;
  unit: string;
  detail: string;
  owner: string;
  requestRef: string;
}
export interface AssessmentEvidence {
  id: string;
  name: string;
  type: string;
  size: number;
  source: string;
}
export interface AssessmentData {
  event: string;
  barangay: string;
  at: string;
  families: number | null;
  people: number | null;
  familyIds: string;
  personIds: string;
  completeCoverage: boolean;
  housesTotal: number | null;
  housesPartial: number | null;
  method: string;
  source: string;
  categories: DamageCategory[];
  needs: AssessmentNeed[];
  evidence: AssessmentEvidence[];
}
export interface AssessmentRecord {
  id: string;
  version: number;
  contentRevision: number;
  status: 'Draft' | 'Submitted' | 'Needs correction' | 'Validated';
  data: AssessmentData;
  submission: AssessmentData | null;
  submittedRevision: number | null;
  validatedRevision: number | null;
  reviewSource: string;
  history: { id: string; kind: string; at: string; actor: string; revision: number; source: string; data: AssessmentData }[];
}
export type AssessmentResult =
  { ok: true; record: AssessmentRecord; replayed?: boolean } | { ok: false; code: 'invalid' | 'conflict' | 'denied'; errors: string[] };
export const assessmentPermission = (p: Person, action = 'View') =>
  canOpenSub(p, 'sakuna', 'damage-and-needs') && can(p, 'sakuna', 'Damage & needs', action);
export const assessmentScope = (p: Person, barangay: string) => p.superAdmin || p.scope === 'lgu' || p.scope.includes(barangay);
export const assessmentMunicipal = (p: Person) => p.superAdmin || p.scope === 'lgu';
const assessmentIds = (value: string) =>
  value
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean);
export function assessmentCents(value: string): number | null {
  if (value === '') return null;
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) return NaN;
  const [whole, decimal = ''] = value.split('.');
  return Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
}
export const emptyAssessment = (): AssessmentData => ({
  event: 'EVENT-EX-01',
  barangay: 'Matanglad',
  at: '',
  families: null,
  people: null,
  familyIds: '',
  personIds: '',
  completeCoverage: false,
  housesTotal: null,
  housesPartial: null,
  method: '',
  source: '',
  categories: DAMAGE_CATEGORIES.map((name) => ({ name, estimate: '', description: '', source: '' })),
  needs: [],
  evidence: [],
});
const fail = (code: 'invalid' | 'conflict' | 'denied', ...errors: string[]): AssessmentResult => ({ ok: false, code, errors });
export function assessmentErrors(d: AssessmentData, p: Person, complete = false) {
  const errors: string[] = [];
  if (!ASSESSMENT_EVENTS.some((e) => e.id === d.event) || !BARANGAYS.some((b) => b.name === d.barangay) || !assessmentScope(p, d.barangay))
    errors.push('Choose a registered event and barangay within your scope.');
  if (!Number.isFinite(Date.parse(d.at)) || Date.parse(d.at) > Date.now())
    errors.push('Enter a complete nonfuture assessment time in PHT.');
  for (const [label, value] of [
    ['Families', d.families],
    ['People', d.people],
    ['Totally damaged houses', d.housesTotal],
    ['Partially damaged houses', d.housesPartial],
  ] as const)
    if (value !== null && (!Number.isSafeInteger(value) || value < 0))
      errors.push(label + ' must be a whole nonnegative count or unknown.');
  if (d.people !== null && d.families !== null && d.people < d.families)
    errors.push('Affected people cannot be fewer than affected families.');
  const familyIds = assessmentIds(d.familyIds),
    personIds = assessmentIds(d.personIds),
    scopeIdentities = ASSESSMENT_IDENTITIES.filter((f) => f.barangay === d.barangay);
  if (new Set(familyIds).size !== familyIds.length || new Set(personIds).size !== personIds.length)
    errors.push('Do not list the same family or person twice.');
  if (
    familyIds.some((id) => !scopeIdentities.some((f) => f.family === id)) ||
    personIds.some((id) => !scopeIdentities.some((f) => (f.people as string[]).includes(id)))
  )
    errors.push('One or more of these families or people are not in this barangay.');
  if ((d.families !== null && familyIds.length > d.families) || (d.people !== null && personIds.length > d.people))
    errors.push('Identified families/people cannot exceed their reported counts.');
  if (
    d.completeCoverage &&
    (d.families === null ||
      d.people === null ||
      familyIds.length !== d.families ||
      personIds.length !== d.people ||
      personIds.some((id) => !scopeIdentities.some((f) => familyIds.includes(f.family) && (f.people as string[]).includes(id))))
  )
    errors.push('To mark everyone as listed, the counts must match the families and people you listed.');
  if (
    d.categories.length !== 4 ||
    new Set(d.categories.map((c) => c.name)).size !== 4 ||
    DAMAGE_CATEGORIES.some((name) => !d.categories.some((c) => c.name === name))
  )
    errors.push('Keep all four distinct damage categories.');
  for (const c of d.categories) {
    if (Number.isNaN(assessmentCents(c.estimate)))
      errors.push(c.name + ': use nonnegative PHP with at most two decimal places, or blank unknown.');
    if (complete && c.estimate !== '' && (!c.source.trim() || !c.description.trim()))
      errors.push(c.name + ': estimates need category evidence and method/description.');
  }
  if (
    d.needs.some(
      (n) =>
        !n.id ||
        !n.kind.trim() ||
        !n.detail.trim() ||
        !n.unit.trim() ||
        (n.quantity !== null && (!Number.isFinite(n.quantity) || n.quantity < 0)) ||
        (n.requestRef.trim() && !n.owner.trim()),
    ) ||
    new Set(d.needs.map((n) => n.id)).size !== d.needs.length
  )
    errors.push(
      'Needs require unique references, kind/detail/unit, valid quantity or unknown, and an accountable owner when proposing a request link.',
    );
  if (
    d.evidence.length > 5 ||
    new Set(d.evidence.map((e) => e.id)).size !== d.evidence.length ||
    d.evidence.some(
      (e) =>
        !e.id ||
        !e.name ||
        !e.source.trim() ||
        e.size > 10 * 1024 * 1024 ||
        !['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(e.type),
    )
  )
    errors.push('Use at most five supported local evidence files, up to10MB each, with a source for every item.');
  if (complete && (!d.method.trim() || !d.source.trim())) errors.push('Submission requires assessment method and accountable source.');
  return errors;
}
export function consolidateAssessments(records: AssessmentRecord[], event: string) {
  const current = new Map<string, AssessmentRecord>();
  for (const r of records) {
    const old = current.get(r.id);
    if (!old || r.version > old.version) current.set(r.id, r);
  }
  const selected = [...current.values()].filter((r) => r.data.event === event),
    ambiguousKeys = [
      ...new Set(
        selected.filter((r) => selected.filter((other) => other.data.barangay === r.data.barangay).length > 1).map((r) => r.data.barangay),
      ),
    ],
    validated = selected.filter(
      (r) => !ambiguousKeys.includes(r.data.barangay) && r.status === 'Validated' && r.validatedRevision === r.contentRevision,
    ),
    preliminary = selected.filter((r) => !validated.includes(r));
  const familyIds = new Set(validated.flatMap((r) => assessmentIds(r.data.familyIds))),
    personIds = new Set(validated.flatMap((r) => assessmentIds(r.data.personIds)));
  return {
    validated,
    preliminary,
    ambiguousKeys,
    identifiedFamilies: familyIds.size,
    identifiedPeople: personIds.size,
    completeCoverage: validated.length > 0 && validated.every((r) => r.data.completeCoverage),
    unknownFamilies: validated.filter((r) => r.data.families === null).length,
    unknownPeople: validated.filter((r) => r.data.people === null).length,
    categoryEstimates: DAMAGE_CATEGORIES.map((name) => {
      const values = validated.map((r) => assessmentCents(r.data.categories.find((c) => c.name === name)!.estimate));
      return {
        name,
        knownCount: values.filter((v) => v !== null).length,
        knownCents: values.reduce<number>((sum, value) => sum + (value ?? 0), 0),
        unknown: values.filter((v) => v === null).length,
      };
    }),
    needs: validated.flatMap((r) => r.data.needs.map((n) => ({ ...n, assessment: r.id, version: r.version, barangay: r.data.barangay }))),
  };
}
@Injectable({ providedIn: 'root' })
export class AssessmentReviewStore {
  readonly all = signal<AssessmentRecord[]>([]);
  readonly media = new Map<string, { file: File; url: string | null }>();
  private readonly mediaRevision = signal(0);
  private receipts = new Map<string, { actor: string; payload: string; id: string }>();
  evidenceAvailable(e: AssessmentEvidence) {
    this.mediaRevision();
    const media = this.media.get(e.id);
    return !!media?.url && media.file.name === e.name && media.file.type === e.type && media.file.size === e.size;
  }
  forgetMedia(id: string) {
    const media = this.media.get(id);
    if (media?.url) URL.revokeObjectURL(media.url);
    this.media.delete(id);
    this.mediaRevision.update((n) => n + 1);
  }
  byId(id: string) {
    return this.all().find((r) => r.id === id);
  }
  scoped(p: Person) {
    return assessmentPermission(p) ? this.all().filter((r) => assessmentScope(p, r.data.barangay)) : [];
  }
  private guard(p: Person, id: string, expected: number, action: string): AssessmentRecord | AssessmentResult {
    const r = this.byId(id);
    if (
      !r ||
      !assessmentPermission(p, action) ||
      !assessmentScope(p, r.data.barangay) ||
      (action === 'Validate assessment' && !assessmentMunicipal(p))
    )
      return fail('denied', 'Dedicated action and barangay/municipal office scope are required.');
    if (r.version !== expected)
      return fail(
        'conflict',
        'This assessment changed. Your draft is retained; compare the latest record before deliberately replacing input.',
      );
    return structuredClone(r);
  }
  private commit(p: Person, r: AssessmentRecord, kind: string, source: string): AssessmentResult {
    r.version++;
    r.history.push({
      id: crypto.randomUUID(),
      kind,
      at: new Date().toISOString(),
      actor: p.id,
      revision: r.contentRevision,
      source,
      data: structuredClone(r.data),
    });
    this.all.update((rows) => (rows.some((old) => old.id === r.id) ? rows.map((old) => (old.id === r.id ? r : old)) : [...rows, r]));
    return { ok: true, record: structuredClone(r) };
  }
  save(p: Person, id: string | null, expected: number, data: AssessmentData, key: string): AssessmentResult {
    if (!assessmentPermission(p, 'Edit assessment')) return fail('denied', 'Dedicated assessment edit permission is required.');
    const errors = assessmentErrors(data, p);
    if (errors.length) return { ok: false, code: 'invalid', errors };
    const payload = JSON.stringify({ id, data }),
      receipt = this.receipts.get(key);
    if (receipt) {
      const old = this.byId(receipt.id);
      return receipt.actor === p.id && receipt.payload === payload && old && assessmentScope(p, old.data.barangay)
        ? { ok: true, record: structuredClone(old), replayed: true }
        : fail('invalid', 'This action was already used for different details. Reload and try again.');
    }
    let r: AssessmentRecord;
    if (id) {
      const checked = this.guard(p, id, expected, 'Edit assessment');
      if ('ok' in checked) return checked;
      r = checked;
      if (data.event !== r.data.event || data.barangay !== r.data.barangay)
        return fail('invalid', 'A saved assessment keeps its event and barangay. Create a new assessment if you need a different one.');
      if (JSON.stringify(r.data) === JSON.stringify(data)) return { ok: true, record: r };
      r.data = structuredClone(data);
      r.contentRevision++;
      r.status = 'Draft';
      r.validatedRevision = null;
    } else {
      if (this.all().some((old) => old.data.event === data.event && old.data.barangay === data.barangay))
        return fail(
          'invalid',
          'An assessment already exists for this event/barangay. Open its current record; no duplicate totals were added.',
        );
      r = {
        id: crypto.randomUUID(),
        version: 0,
        contentRevision: 1,
        status: 'Draft',
        data: structuredClone(data),
        submission: null,
        submittedRevision: null,
        validatedRevision: null,
        reviewSource: '',
        history: [],
      };
    }
    const result = this.commit(p, r, 'Draft saved', data.source);
    this.receipts.set(key, { actor: p.id, payload, id: r.id });
    return result;
  }
  submit(p: Person, id: string, expected: number): AssessmentResult {
    const r = this.guard(p, id, expected, 'Submit assessment');
    if ('ok' in r) return r;
    if (!['Draft', 'Needs correction'].includes(r.status)) return fail('invalid', 'Only a saved draft/correction can be submitted.');
    const errors = assessmentErrors(r.data, p, true);
    if (errors.length) return { ok: false, code: 'invalid', errors };
    r.submission = structuredClone(r.data);
    r.submittedRevision = r.contentRevision;
    r.validatedRevision = null;
    r.status = 'Submitted';
    return this.commit(p, r, 'Submitted for municipal review', r.data.source);
  }
  review(
    p: Person,
    id: string,
    expected: number,
    b: { outcome: 'Validated' | 'Needs correction'; source: string; checks: boolean[] },
  ): AssessmentResult {
    const r = this.guard(p, id, expected, 'Validate assessment');
    if ('ok' in r) return r;
    if (r.status !== 'Submitted' || r.submittedRevision !== r.contentRevision || !r.submission)
      return fail('invalid', 'Review only the current submitted version, which is locked.');
    if (!b.source.trim() || (b.outcome === 'Validated' && (b.checks.length !== 3 || b.checks.some((c) => !c))))
      return fail(
        'invalid',
        'Record actionable review evidence and explicitly review source, identity coverage and category/needs estimates before validation.',
      );
    if (b.outcome === 'Validated' && r.submission.evidence.some((e) => !this.evidenceAvailable(e)))
      return fail(
        'invalid',
        'Supporting evidence bytes are unavailable in this session. Metadata alone cannot be validated; obtain the original evidence or return for correction.',
      );
    r.status = b.outcome;
    r.reviewSource = b.source;
    r.validatedRevision = b.outcome === 'Validated' ? r.contentRevision : null;
    return this.commit(p, r, b.outcome, b.source);
  }
  addMedia(file: File, source: string) {
    if (this.media.size >= 30) throw Error('Exercise media limit reached; start a new session after review.');
    if (file.size > 10 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type) || !source.trim())
      throw Error('Choose JPEG, PNG, WebP or PDF up to10MB and record its source.');
    const id = crypto.randomUUID();
    this.media.set(id, { file, url: URL.createObjectURL(file) });
    this.mediaRevision.update((n) => n + 1);
    return { id, name: file.name, type: file.type, size: file.size, source };
  }
}
