import { TestBed } from '@angular/core/testing';
import { Person } from './access';
import {
  ImprovementData,
  ReportFact,
  ReportParams,
  ReportReviewStore,
  ReportSnapshot,
  compareReportSnapshots,
  reportFactsAt,
  reportMetrics,
  snapshotCsv,
} from './report-review';
const actor: Person = {
  id: 'exercise-report-officer',
  name: 'Exercise report officer',
  role: 'Staff',
  superAdmin: false,
  scope: ['Matanglad'],
  tabs: {
    sakuna: {
      subs: ['reports-and-executive'],
      items: { 'Reports & executive': ['View', 'Generate reports', 'Export reports', 'Edit improvements', 'Close improvements'] },
    },
  },
};
const base = Date.parse('2020-01-10T12:00:00Z'),
  at = (minutes: number) => new Date(base + minutes * 60000).toISOString();
const params = (): ReportParams => ({ event: 'EVENT-EX-01', from: at(-60), through: at(0), cutoff: at(0), scope: ['Matanglad'] });
const fact = (changes: Partial<ReportFact> = {}): ReportFact => ({
  id: 'AGG-EX-01',
  revision: 1,
  event: 'EVENT-EX-01',
  barangay: 'Matanglad',
  domain: 'situation',
  metric: 'active',
  label: 'Active observations',
  kind: 'Snapshot',
  observedAt: at(-20),
  recordedAt: at(-10),
  value: 2,
  unit: 'incidents',
  validation: 'Validated',
  sourceRef: 'EX-SOURCE-01',
  sourceHref: '/sakuna/command-and-response/queue',
  owner: 'Exercise response role',
  decision: 'Review ownership',
  ...changes,
});
function generate(s: ReportReviewStore, p = params(), kind: 'situation' | 'afteraction' = 'situation'): ReportSnapshot {
  const result = s.generate(actor, kind, p);
  expect(result.ok).toBe(true);
  if (!result.ok) throw Error(result.errors.join());
  return result.value;
}
describe('cutoff-consistent scoped report snapshots', () => {
  afterEach(() => vi.useRealTimers());
  it('selects only revisions known by the cutoff and keeps snapshots frozen when source facts change', () => {
    const s = TestBed.inject(ReportReviewStore);
    s.facts.set([fact(), fact({ revision: 2, value: 3, recordedAt: at(30) })]);
    const before = generate(s);
    expect(before.metrics[0].value).toBe(2);
    expect(before.excludedAfterCutoff).toBe(1);
    const after = generate(s, { ...params(), cutoff: at(60) });
    expect(after.metrics[0].value).toBe(3);
    expect(compareReportSnapshots(after, before).rows[0].delta).toBe(1);
    s.facts.set([fact({ revision: 3, value: 90 })]);
    expect(s.export(actor, before.id, before.params)).toMatchObject({ ok: true, value: { metrics: [{ value: 2 }] } });
    before.facts[0].value = 800;
    expect(s.snapshots().find((x) => x.id === before.id)!.facts[0].value).toBe(2);
  });
  it('uses period boundaries for flows, carries in snapshots and never falls back from an unknown latest revision', () => {
    const rows = [
      fact({ observedAt: at(-120) }),
      fact({ id: 'FLOW-EX', metric: 'issues', kind: 'Flow', observedAt: at(-61) }),
      fact({ id: 'FLOW-IN', metric: 'issues', kind: 'Flow', observedAt: at(-60) }),
      fact({ revision: 2, value: null, recordedAt: at(-1), observedAt: at(-120) }),
    ];
    const selected = reportFactsAt(rows, params(), 'situation');
    expect(selected.map((r) => r.id)).toEqual(['AGG-EX-01', 'FLOW-IN']);
    expect(selected.find((r) => r.id === 'AGG-EX-01')!.value).toBeNull();
  });
  it('separates units/statuses and withholds ambiguous duplicate snapshot values rather than adding them', () => {
    const selected = reportFactsAt([fact(), fact({ id: 'DUPLICATE-EX', value: 100 })], params(), 'situation');
    expect(selected.every((r) => !!r.issue)).toBe(true);
    expect(reportMetrics(selected)[0]).toMatchObject({ validation: 'Unknown', value: null, known: 0, unknown: 2 });
    const metrics = reportMetrics([
      fact(),
      fact({ id: 'PRELIM', validation: 'Preliminary', value: 0 }),
      fact({ id: 'OTHER-UNIT', unit: 'people', value: 3 }),
    ]);
    expect(metrics).toHaveLength(3);
    expect(metrics.find((m) => m.validation === 'Preliminary')!.value).toBe(0);
  });
  it('requires View plus generation/export permissions and current full snapshot scope; changed filters cannot export', () => {
    const s = TestBed.inject(ReportReviewStore);
    s.facts.set([fact()]);
    const report = generate(s);
    expect(
      s.generate(
        { ...actor, tabs: { sakuna: { subs: ['reports-and-executive'], items: { 'Reports & executive': ['Generate reports'] } } } },
        'situation',
        params(),
      ).ok,
    ).toBe(false);
    expect(s.export({ ...actor, tabs: {} }, report.id, report.params).ok).toBe(false);
    expect(s.export({ ...actor, scope: ['Tawad'] }, report.id, report.params).ok).toBe(false);
    expect(s.export(actor, report.id, { ...report.params, cutoff: at(1) }).ok).toBe(false);
    expect(s.generate(actor, 'situation', { ...params(), scope: ['Tawad'] }).ok).toBe(false);
    for (const p of [
      { ...params(), cutoff: '' },
      { ...params(), from: at(10) },
      { ...params(), through: at(20) },
      { ...params(), cutoff: new Date(Date.now() + 60000).toISOString() },
    ])
      expect(s.generate(actor, 'situation', p).ok).toBe(false);
  });
  it('projects only report fields, exports exact metadata and neutralizes formula-like source text', () => {
    const s = TestBed.inject(ReportReviewStore);
    s.facts.set([
      { ...fact(), sourceRef: '\t=UNTRUSTED()', privateMedical: 'PRIVATE-MEDICAL', residentNames: ['PRIVATE-NAME'] } as ReportFact,
    ]);
    const report = generate(s),
      json = JSON.stringify(report),
      csv = snapshotCsv(report);
    expect(json).not.toContain('PRIVATE-MEDICAL');
    expect(json).not.toContain('PRIVATE-NAME');
    expect(csv).toContain(report.params.cutoff);
    expect(csv).toContain(report.id);
    expect(csv).toContain("'\t=UNTRUSTED()");
    expect(csv).toContain('Asia/Manila');
  });
  it('does not calculate comparisons across mismatched scope/period or unknown coverage', () => {
    const s = TestBed.inject(ReportReviewStore);
    s.facts.set([fact()]);
    const a = generate(s),
      b = structuredClone(a);
    b.params.scope = ['Tawad'];
    expect(compareReportSnapshots(a, b).comparable).toBe(false);
    b.params = structuredClone(a.params);
    b.params.from = at(-30);
    expect(compareReportSnapshots(a, b).comparable).toBe(false);
    b.params = structuredClone(a.params);
    b.metrics[0].unknown = 1;
    expect(compareReportSnapshots(a, b).rows[0].delta).toBeNull();
  });
  it('requires complete accountable improvement data, optimistic versions and separate completion; edits/reverts reopen it', () => {
    const s = TestBed.inject(ReportReviewStore);
    s.facts.set([fact()]);
    const report = generate(s, params(), 'afteraction'),
      d: ImprovementData = {
        snapshot: report.id,
        event: 'EVENT-EX-01',
        barangay: 'Matanglad',
        finding: 'Synthetic bottleneck',
        observedAt: at(-10),
        evidence: 'Synthetic source review',
        owner: 'Exercise logistics role',
        due: '2020-01-11',
        measure: 'Exercise measurable handoff within10minutes',
      };
    expect(s.saveImprovement(actor, null, 0, { ...d, owner: '' }, 'bad').ok).toBe(false);
    const result = s.saveImprovement(actor, null, 0, d, 'create');
    expect(result.ok).toBe(true);
    if (!result.ok) throw Error('Expected improvement');
    let r = result.value;
    expect(s.saveImprovement(actor, null, 0, d, 'create').ok).toBe(true);
    expect(s.improvements()).toHaveLength(1);
    expect(s.completeImprovement(actor, r.id, r.version, { source: 'Synthetic measurement proof', at: at(0), reviewed: false }).ok).toBe(
      false,
    );
    expect(s.completeImprovement({ ...actor, tabs: {} }, r.id, r.version, { source: 'proof', at: at(0), reviewed: true }).ok).toBe(false);
    expect(s.completeImprovement(actor, r.id, r.version, { source: 'Synthetic measurement proof', at: at(0), reviewed: true }).ok).toBe(
      true,
    );
    r = s.improvements()[0];
    expect(r.stage).toBe('Completed');
    expect(s.saveImprovement(actor, r.id, 1, { ...d, owner: 'New owner' }, 'stale').ok).toBe(false);
    expect(s.saveImprovement(actor, r.id, r.version, { ...d, owner: 'Changed exercise owner' }, 'edit').ok).toBe(true);
    r = s.improvements()[0];
    expect(r.stage).toBe('In progress');
    expect(r.completion).toBe('');
    s.saveImprovement(actor, r.id, r.version, d, 'revert');
    expect(s.improvements()[0].stage).toBe('In progress');
  });
  it('freezes as-of improvement revisions and omits raw working findings/evidence from exported status manifests', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(base));
    const s = TestBed.inject(ReportReviewStore);
    s.facts.set([fact()]);
    const context = generate(s, params(), 'afteraction'),
      d: ImprovementData = {
        snapshot: context.id,
        event: 'EVENT-EX-01',
        barangay: 'Matanglad',
        finding: 'PRIVATE-WORKING-FINDING',
        observedAt: at(-5),
        evidence: 'PRIVATE-WORKING-EVIDENCE',
        owner: 'PRIVATE-OWNER',
        due: '2020-01-11',
        measure: 'PRIVATE-MEASURE',
      };
    s.saveImprovement(actor, null, 0, d, 'plan');
    const open = generate(s, params(), 'afteraction');
    expect(open.improvements[0].stage).toBe('Open');
    vi.setSystemTime(new Date(base + 1000));
    const r = s.improvements()[0];
    s.completeImprovement(actor, r.id, r.version, { source: 'PRIVATE-CLOSURE', at: new Date().toISOString(), reviewed: true });
    const closed = generate(s, { ...params(), cutoff: new Date().toISOString() }, 'afteraction');
    expect(closed.improvements[0].stage).toBe('Completed');
    expect(open.improvements[0].stage).toBe('Open');
    expect(generate(s, params(), 'afteraction').improvements[0].stage).toBe('Open');
    const exported = JSON.stringify(closed);
    for (const raw of ['PRIVATE-WORKING-FINDING', 'PRIVATE-WORKING-EVIDENCE', 'PRIVATE-OWNER', 'PRIVATE-MEASURE', 'PRIVATE-CLOSURE'])
      expect(exported).not.toContain(raw);
    vi.setSystemTime(new Date(base + 2000));
    const latest = s.improvements()[0];
    expect(s.saveImprovement(actor, latest.id, latest.version, { ...d, observedAt: at(-61) }, 'move-date').ok).toBe(true);
    expect(generate(s, { ...params(), cutoff: new Date().toISOString() }, 'afteraction').improvements).toEqual([]);
  });
});
