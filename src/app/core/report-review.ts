import { Injectable, signal } from '@angular/core';
import { Person, can, canOpenSub } from './access';
import { BARANGAYS } from './barangays';
import { toCsv } from './csv';
export const REPORT_EVENTS = [
  { id: 'EVENT-EX-01', name: 'Sample event 01' },
  { id: 'EVENT-EX-02', name: 'Sample event 02' },
];
export type ReportKind = 'executive' | 'situation' | 'vulnerability' | 'evacuation' | 'damage' | 'afteraction';
export type ReportDomain = 'situation' | 'vulnerability' | 'evacuation' | 'relief' | 'damage';
export interface ReportParams {
  event: string;
  from: string;
  through: string;
  cutoff: string;
  scope: string[];
}
export interface ReportFact {
  id: string;
  revision: number;
  event: string;
  barangay: string;
  domain: ReportDomain;
  metric: string;
  label: string;
  kind: 'Snapshot' | 'Flow';
  observedAt: string;
  recordedAt: string;
  value: number | null;
  unit: string;
  validation: 'Validated' | 'Preliminary' | 'Unknown';
  sourceRef: string;
  sourceHref: string;
  owner: string;
  decision: string;
  issue?: string;
}
export interface ReportMetric {
  domain: ReportDomain;
  metric: string;
  label: string;
  kind: ReportFact['kind'];
  unit: string;
  validation: ReportFact['validation'];
  value: number | null;
  known: number;
  unknown: number;
  coverage: string[];
}
export interface ImprovementManifest {
  id: string;
  version: number;
  stage: string;
  barangay: string;
  due: string;
  ownerRecorded: boolean;
  measureRecorded: boolean;
  evidenceRecorded: boolean;
}
export interface ReportSnapshot {
  id: string;
  kind: ReportKind;
  params: ReportParams;
  generatedAt: string;
  actor: string;
  sourceHead: number;
  facts: ReportFact[];
  metrics: ReportMetric[];
  excludedAfterCutoff: number;
  improvements: ImprovementManifest[];
}
export interface ImprovementData {
  snapshot: string;
  event: string;
  barangay: string;
  finding: string;
  observedAt: string;
  evidence: string;
  owner: string;
  due: string;
  measure: string;
}
export interface ReportImprovement {
  id: string;
  version: number;
  data: ImprovementData;
  stage: 'Open' | 'In progress' | 'Completed';
  completion: string;
  completedAt: string;
  history: { id: string; at: string; actor: string; kind: string; source: string }[];
}
export type ReportResult<T> = { ok: true; value: T } | { ok: false; code: 'invalid' | 'denied' | 'conflict'; errors: string[] };
const fail = <T>(code: 'invalid' | 'denied' | 'conflict', message: string): ReportResult<T> => ({ ok: false, code, errors: [message] });
export const reportPermission = (p: Person, action = 'View') =>
  canOpenSub(p, 'sakuna', 'reports-and-executive') &&
  can(p, 'sakuna', 'Reports & executive', 'View') &&
  can(p, 'sakuna', 'Reports & executive', action);
export const reportScope = (p: Person, b: string) => p.superAdmin || p.scope === 'lgu' || p.scope.includes(b);
const reportScopeKey = (scope: string[]) => [...scope].sort().join('|');
function reportParamsErrors(p: Person, x: ReportParams) {
  const e: string[] = [];
  if (!REPORT_EVENTS.some((r) => r.id === x.event)) e.push('Choose an event from the list.');
  if (
    !x.scope.length ||
    new Set(x.scope).size !== x.scope.length ||
    x.scope.some((b) => !BARANGAYS.some((row) => row.name === b) || !reportScope(p, b))
  )
    e.push('Choose a nonempty authorized barangay scope.');
  const dates = [x.from, x.through, x.cutoff].map(Date.parse);
  if (dates.some((t) => !Number.isFinite(t)) || dates[0] > dates[1] || dates[1] > dates[2] || dates[2] > Date.now())
    e.push('Use complete nonfuture PHT times with period start ≤ period end ≤ knowledge cutoff.');
  return e;
}
const domainsFor = (kind: ReportKind): ReportDomain[] =>
  kind === 'vulnerability'
    ? ['vulnerability']
    : kind === 'evacuation'
      ? ['evacuation', 'relief']
      : kind === 'damage'
        ? ['damage']
        : ['situation', 'vulnerability', 'evacuation', 'relief', 'damage'];
export function reportFactsAt(all: ReportFact[], params: ReportParams, kind: ReportKind) {
  const known = new Map<string, ReportFact>();
  for (const row of all) {
    if (
      row.event !== params.event ||
      !params.scope.includes(row.barangay) ||
      !domainsFor(kind).includes(row.domain) ||
      Date.parse(row.recordedAt) > Date.parse(params.cutoff)
    )
      continue;
    const old = known.get(row.id);
    if (!old || row.revision > old.revision || (row.revision === old.revision && row.recordedAt > old.recordedAt)) known.set(row.id, row);
  }
  const filtered = [...known.values()].filter(
    (row) =>
      Date.parse(row.observedAt) <= Date.parse(params.through) &&
      (row.kind === 'Snapshot' || Date.parse(row.observedAt) >= Date.parse(params.from)),
  );
  const snapshots = new Map<string, ReportFact[]>();
  const flows: ReportFact[] = [];
  for (const row of filtered) {
    if (row.kind === 'Flow') {
      flows.push(row);
      continue;
    }
    const key = [row.domain, row.metric, row.barangay].join('|'),
      old = snapshots.get(key);
    if (!old || row.observedAt > old[0].observedAt) snapshots.set(key, [row]);
    else if (row.observedAt === old[0].observedAt) old.push(row);
  }
  return [
    ...[...snapshots.values()].flatMap((group) =>
      group.length > 1
        ? group.map((row) => ({ ...row, issue: 'Two totals were recorded for the same time; values are held back until they are checked' }))
        : group,
    ),
    ...flows,
  ].sort(
    (a, b) =>
      a.domain.localeCompare(b.domain) ||
      a.metric.localeCompare(b.metric) ||
      a.barangay.localeCompare(b.barangay) ||
      a.id.localeCompare(b.id),
  );
}
export function reportMetrics(facts: ReportFact[]): ReportMetric[] {
  const groups = new Map<string, ReportMetric>();
  for (const f of facts) {
    const validation = f.issue ? 'Unknown' : f.validation,
      key = [f.domain, f.metric, f.unit, f.kind, validation].join('|');
    let group = groups.get(key);
    if (!group) {
      group = {
        domain: f.domain,
        metric: f.metric,
        label: f.label,
        kind: f.kind,
        unit: f.unit,
        validation,
        value: null,
        known: 0,
        unknown: 0,
        coverage: [],
      };
      groups.set(key, group);
    }
    if (f.issue || f.value === null) group.unknown++;
    else {
      group.value = (group.value ?? 0) + f.value;
      group.known++;
    }
    if (!group.coverage.includes(f.barangay)) group.coverage.push(f.barangay);
  }
  return [...groups.values()].map((g) => ({ ...g, coverage: g.coverage.sort() }));
}
export function compareReportSnapshots(current: ReportSnapshot, old: ReportSnapshot) {
  const comparable =
    current.kind === old.kind &&
    current.params.event === old.params.event &&
    reportScopeKey(current.params.scope) === reportScopeKey(old.params.scope) &&
    Date.parse(current.params.through) - Date.parse(current.params.from) === Date.parse(old.params.through) - Date.parse(old.params.from);
  if (!comparable) return { comparable: false, rows: [] };
  return {
    comparable: true,
    rows: current.metrics.map((now) => {
      const then = old.metrics.find(
        (m) =>
          m.domain === now.domain &&
          m.metric === now.metric &&
          m.unit === now.unit &&
          m.kind === now.kind &&
          m.validation === now.validation,
      );
      const valid =
        !!then &&
        now.unknown === 0 &&
        then.unknown === 0 &&
        now.value !== null &&
        then.value !== null &&
        reportScopeKey(now.coverage) === reportScopeKey(then.coverage);
      return {
        label: now.label,
        unit: now.unit,
        validation: now.validation,
        current: now.value,
        previous: then?.value ?? null,
        delta: valid ? now.value! - then!.value! : null,
      };
    }),
  };
}
function seedFacts(): ReportFact[] {
  const base = Date.now(),
    at = (minutes: number) => new Date(Math.floor((base - minutes * 60000) / 1000) * 1000).toISOString();
  const rows: ReportFact[] = [];
  const add = (
    id: string,
    domain: ReportDomain,
    metric: string,
    label: string,
    value: number | null,
    unit: string,
    barangay: string,
    validation: ReportFact['validation'],
    owner: string,
    decision: string,
    kind: ReportFact['kind'] = 'Snapshot',
  ) => {
    const href: Record<ReportDomain, string> = {
      situation: '/sakuna/command-and-response/queue',
      vulnerability: '/residents/household-vulnerability',
      evacuation: '/sakuna/evacuee-monitoring',
      relief: '/sakuna/relief-and-logistics/overview',
      damage: '/sakuna/damage-and-needs',
    };
    rows.push({
      id,
      revision: 1,
      event: 'EVENT-EX-01',
      barangay,
      domain,
      metric,
      label,
      kind,
      observedAt: at(50),
      recordedAt: at(45),
      value,
      unit,
      validation,
      sourceRef: 'EX-REPORT-' + id,
      sourceHref: href[domain],
      owner,
      decision,
    });
  };
  add(
    'INC-MAT',
    'situation',
    'active-incidents',
    'Active incident observations',
    3,
    'incidents',
    'Matanglad',
    'Preliminary',
    'Exercise response lead',
    'Review unassigned incident ownership',
  );
  add(
    'INC-TAW',
    'situation',
    'active-incidents',
    'Active incident observations',
    1,
    'incidents',
    'Tawad',
    'Validated',
    'Exercise barangay focal',
    '',
  );
  add(
    'PREP-MAT',
    'vulnerability',
    'unconfirmed-plans',
    'Unconfirmed support plans',
    null,
    'families',
    'Matanglad',
    'Unknown',
    'Exercise preparedness lead',
    'Verify planning evidence; unknown is not no need',
  );
  add(
    'LOC-TAW',
    'vulnerability',
    'locations-unverified',
    'Locations requiring review',
    2,
    'households',
    'Tawad',
    'Preliminary',
    'Exercise field lead',
    '',
  );
  add('EVAC-MAT', 'evacuation', 'present-people', 'Present people', 8, 'people', 'Matanglad', 'Validated', 'Exercise centre manager', '');
  add(
    'EVAC-FAM',
    'evacuation',
    'present-families',
    'Present families',
    3,
    'families',
    'Matanglad',
    'Validated',
    'Exercise centre manager',
    '',
  );
  add(
    'RELIEF-PEND',
    'relief',
    'pending-approvals',
    'Requests awaiting decision',
    2,
    'requests',
    'Matanglad',
    'Preliminary',
    'Exercise logistics lead',
    'Review current cycle/coverage before allocation',
  );
  add(
    'RELIEF-ISSUE',
    'relief',
    'physically-issued',
    'Physical stock issues in period',
    5,
    'bottles',
    'Matanglad',
    'Validated',
    'Exercise warehouse lead',
    '',
    'Flow',
  );
  add(
    'DAMAGE-MAT',
    'damage',
    'housing-estimate',
    'Housing damage estimate',
    10025,
    'PHP cents',
    'Matanglad',
    'Preliminary',
    'Exercise assessment lead',
    'Validate damage evidence',
  );
  add(
    'DAMAGE-TAW',
    'damage',
    'housing-estimate',
    'Housing damage estimate',
    null,
    'PHP cents',
    'Tawad',
    'Unknown',
    'Exercise assessment lead',
    '',
  );
  const revised = { ...rows[0], revision: 2, value: 4, recordedAt: at(5), decision: 'Resolve updated response ownership evidence' };
  rows.push(revised);
  return rows;
}
export function snapshotCsv(snapshot: ReportSnapshot) {
  const metadata: [string, string | number][] = [
    ['Snapshot', snapshot.id],
    ['Template', snapshot.kind],
    ['Event', snapshot.params.event],
    ['Period start UTC', snapshot.params.from],
    ['Period end UTC', snapshot.params.through],
    ['Knowledge cutoff UTC', snapshot.params.cutoff],
    ['Timezone', 'Asia/Manila (UTC+8)'],
    ['Scope', snapshot.params.scope.join('; ')],
    ['Generated UTC', snapshot.generatedAt],
    ['Source head', snapshot.sourceHead],
    ['Classification', 'Sample / unapproved exercise snapshot'],
  ];
  const rows: (string | number)[][] = metadata.map(([key, value]) => ['Metadata', key, value, '', '', '', '']);
  for (const m of snapshot.metrics)
    rows.push([m.domain, m.label, m.value === null ? 'Unknown' : m.value, m.unit, m.validation, m.unknown, m.coverage.join('; ')]);
  for (const improvement of snapshot.improvements)
    rows.push([
      'Improvement',
      improvement.id,
      improvement.stage,
      'due ' + improvement.due,
      'version ' + improvement.version,
      'owner/measure/evidence recorded: ' +
        improvement.ownerRecorded +
        '/' +
        improvement.measureRecorded +
        '/' +
        improvement.evidenceRecorded,
      improvement.barangay,
    ]);
  for (const f of snapshot.facts)
    rows.push([
      'Source',
      f.sourceRef,
      'revision ' + f.revision,
      f.unit,
      f.issue ? 'Unknown / ' + f.issue : f.validation,
      f.recordedAt,
      f.barangay,
    ]);
  return toCsv(
    ['Section', 'Indicator / metadata', 'Value', 'Unit', 'Evidence status', 'Unknown source count / source time', 'Covered barangays'],
    rows.map((row) => row.map((value) => (typeof value === 'string' && /^\s*[=+\-@]/.test(value) ? "'" + value : value))),
  );
}
@Injectable({ providedIn: 'root' })
export class ReportReviewStore {
  readonly facts = signal(seedFacts());
  readonly sourceHead = signal(1);
  readonly snapshots = signal<ReportSnapshot[]>([]);
  readonly improvements = signal<ReportImprovement[]>([]);
  readonly improvementRevisions = signal<ReportImprovement[]>([]);
  private actionReceipts = new Map<string, { actor: string; payload: string; id: string }>();
  canRead(p: Person, s: ReportSnapshot) {
    return reportPermission(p) && s.params.scope.every((b) => reportScope(p, b));
  }
  library(p: Person) {
    return this.snapshots().filter((s) => this.canRead(p, s));
  }
  generate(p: Person, kind: ReportKind, params: ReportParams, empty = false): ReportResult<ReportSnapshot> {
    if (!reportPermission(p, 'Generate reports')) return fail('denied', 'Dedicated report generation permission is required.');
    const errors = reportParamsErrors(p, params);
    if (errors.length) return { ok: false, code: 'invalid', errors };
    const plans = new Map<string, ReportImprovement>();
    for (const r of this.improvementRevisions()) {
      if (
        r.data.event !== params.event ||
        !params.scope.includes(r.data.barangay) ||
        Date.parse(r.history.at(-1)!.at) > Date.parse(params.cutoff)
      )
        continue;
      const old = plans.get(r.id);
      if (!old || old.version < r.version) plans.set(r.id, r);
    }
    const facts = reportFactsAt(empty ? [] : this.facts(), params, kind),
      s: ReportSnapshot = {
        id: crypto.randomUUID(),
        kind,
        params: structuredClone(params),
        generatedAt: new Date().toISOString(),
        actor: p.id,
        sourceHead: this.sourceHead(),
        facts: facts.map((f) => ({
          id: f.id,
          revision: f.revision,
          event: f.event,
          barangay: f.barangay,
          domain: f.domain,
          metric: f.metric,
          label: f.label,
          kind: f.kind,
          observedAt: f.observedAt,
          recordedAt: f.recordedAt,
          value: f.value,
          unit: f.unit,
          validation: f.validation,
          sourceRef: f.sourceRef,
          sourceHref: f.sourceHref,
          owner: f.owner,
          decision: f.decision,
          ...(f.issue ? { issue: f.issue } : {}),
        })),
        metrics: reportMetrics(facts),
        improvements: [...plans.values()]
          .filter(
            (r) => Date.parse(r.data.observedAt) >= Date.parse(params.from) && Date.parse(r.data.observedAt) <= Date.parse(params.through),
          )
          .map((r) => ({
            id: r.id,
            version: r.version,
            stage: r.stage,
            barangay: r.data.barangay,
            due: r.data.due,
            ownerRecorded: !!r.data.owner.trim(),
            measureRecorded: !!r.data.measure.trim(),
            evidenceRecorded: !!r.data.evidence.trim(),
          })),
        excludedAfterCutoff: this.facts().filter(
          (f) =>
            f.event === params.event &&
            params.scope.includes(f.barangay) &&
            domainsFor(kind).includes(f.domain) &&
            Date.parse(f.recordedAt) > Date.parse(params.cutoff),
        ).length,
      };
    this.snapshots.update((rows) => [s, ...rows]);
    return { ok: true, value: structuredClone(s) };
  }
  export(p: Person, id: string, params: ReportParams): ReportResult<ReportSnapshot> {
    const s = this.snapshots().find((row) => row.id === id);
    if (!s || !this.canRead(p, s) || !reportPermission(p, 'Export reports'))
      return fail('denied', 'Current report View/Export and full snapshot scope are required.');
    if (JSON.stringify(s.params) !== JSON.stringify(params))
      return fail('invalid', 'Preview filters changed. Generate a matching report or restore this locked report before exporting.');
    return { ok: true, value: structuredClone(s) };
  }
  reviseSource() {
    const current = this.facts()
      .filter((f) => f.id === 'INC-MAT')
      .sort((a, b) => b.revision - a.revision)[0];
    this.facts.update((rows) => [
      ...rows,
      { ...current, revision: current.revision + 1, value: (current.value ?? 0) + 1, recordedAt: new Date().toISOString() },
    ]);
    this.sourceHead.update((n) => n + 1);
  }
  private improvementGuard(p: Person, id: string, expected: number, action: string): ReportResult<ReportImprovement> | ReportImprovement {
    const r = this.improvements().find((x) => x.id === id);
    if (!r || !reportPermission(p, action) || !reportScope(p, r.data.barangay))
      return fail('denied', 'Dedicated improvement action and barangay scope are required.');
    if (r.version !== expected)
      return fail('conflict', 'Improvement changed. Input retained; compare the latest version before deliberate recovery.');
    return structuredClone(r);
  }
  saveImprovement(p: Person, id: string | null, expected: number, data: ImprovementData, key: string): ReportResult<ReportImprovement> {
    if (!reportPermission(p, 'Edit improvements') || !reportScope(p, data.barangay))
      return fail('denied', 'Dedicated improvement edit permission and scope are required.');
    const snapshot = this.snapshots().find((s) => s.id === data.snapshot);
    if (
      !snapshot ||
      !this.canRead(p, snapshot) ||
      snapshot.params.event !== data.event ||
      !snapshot.params.scope.includes(data.barangay) ||
      !data.finding.trim() ||
      !data.evidence.trim() ||
      !data.owner.trim() ||
      !data.measure.trim() ||
      !Number.isFinite(Date.parse(data.observedAt)) ||
      Date.parse(data.observedAt) > Date.now() ||
      !/^\d{4}-\d{2}-\d{2}$/.test(data.due) ||
      !Number.isFinite(Date.parse(data.due)) ||
      new Date(data.due).toISOString().slice(0, 10) !== data.due ||
      data.due < new Date(Date.parse(data.observedAt) + 8 * 3600000).toISOString().slice(0, 10)
    )
      return fail(
        'invalid',
        'Choose a saved report you may use, finding/evidence, accountable owner, valid observed time, due date on/after finding and measurable success condition.',
      );
    const payload = JSON.stringify({ id, data }),
      receipt = this.actionReceipts.get(key);
    if (receipt) {
      const old = this.improvements().find((r) => r.id === receipt.id);
      return receipt.actor === p.id && receipt.payload === payload && old && reportScope(p, old.data.barangay)
        ? { ok: true, value: structuredClone(old) }
        : fail('invalid', 'This action was already used for different details. Reload and try again.');
    }
    let r: ReportImprovement;
    if (id) {
      const current = this.improvementGuard(p, id, expected, 'Edit improvements');
      if ('ok' in current) return current;
      if (data.snapshot !== current.data.snapshot || data.event !== current.data.event || data.barangay !== current.data.barangay)
        return fail('invalid', 'Keep the saved report/event/barangay context; create a new scoped improvement instead.');
      if (JSON.stringify(current.data) === JSON.stringify(data)) return { ok: true, value: current };
      r = {
        ...current,
        data: structuredClone(data),
        version: current.version + 1,
        stage: current.stage === 'Completed' ? 'In progress' : current.stage,
        completion: '',
        completedAt: '',
      };
    } else
      r = { id: crypto.randomUUID(), version: 1, data: structuredClone(data), stage: 'Open', completion: '', completedAt: '', history: [] };
    r.history.push({
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      actor: p.id,
      kind: 'Improvement saved',
      source: data.evidence,
    });
    this.improvements.update((rows) =>
      rows.some((old) => old.id === r.id) ? rows.map((old) => (old.id === r.id ? r : old)) : [...rows, r],
    );
    this.improvementRevisions.update((rows) => [...rows, structuredClone(r)]);
    this.actionReceipts.set(key, { actor: p.id, payload, id: r.id });
    return { ok: true, value: structuredClone(r) };
  }
  completeImprovement(
    p: Person,
    id: string,
    expected: number,
    b: { source: string; at: string; reviewed: boolean },
  ): ReportResult<ReportImprovement> {
    const r = this.improvementGuard(p, id, expected, 'Close improvements');
    if ('ok' in r) return r;
    if (
      r.stage === 'Completed' ||
      !b.reviewed ||
      !b.source.trim() ||
      !Number.isFinite(Date.parse(b.at)) ||
      Date.parse(b.at) > Date.now() ||
      Date.parse(b.at) < Date.parse(r.data.observedAt)
    )
      return fail(
        'invalid',
        'Review the current saved improvement, nonfuture completion evidence/time and its measurable outcome before closing.',
      );
    r.version++;
    r.stage = 'Completed';
    r.completion = b.source;
    r.completedAt = b.at;
    r.history.push({
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      actor: p.id,
      kind: 'Exercise improvement completion recorded',
      source: b.source,
    });
    this.improvements.update((rows) => rows.map((old) => (old.id === r.id ? r : old)));
    this.improvementRevisions.update((rows) => [...rows, structuredClone(r)]);
    return { ok: true, value: structuredClone(r) };
  }
}
