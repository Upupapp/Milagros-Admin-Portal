import { Component, DestroyRef, ElementRef, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { DidNote } from '../../core/did-note';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { plainKey } from '../../core/plain-words';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, FieldLabels } from '../../core/api-client';
import { keepTyped } from '../../core/keep-typed';
import {
  AssessmentFields,
  FIELD_KEYS,
  FIELD_LABELS,
  FIELD_PATHS,
  LiveAssessment,
  PlanningCheck,
  PlanningRow,
  PreparednessApi,
  PreparednessBundle,
  PreparednessHistoryItem,
  PreparednessWrite,
  assessmentFields,
  evidenceProblems,
  historyWhat,
  historyWho,
  preparednessError,
  recorderFromHistory,
  validationGaps,
  validationWho,
} from '../../core/preparedness-api';
import { supportTime } from '../../core/vulnerability-api';
import { Toasts } from '../../core/toast';
import { barangayName, barangayShort } from '../../core/barangays';
import { dateTime, fmtDate } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { HISTORY_FIELD_LABELS, HistoryReason, readHistoryReason } from '../../core/preparedness-history';
import { PREPAREDNESS_CHECK_TONE, PREPAREDNESS_STATE_TONE } from '../../core/status';
import { Icon, ROW_FILTER_CSS } from '../../core/ui';
import { Pager, pageOf } from '../pager';
import { ConfirmDialog } from './live-bits';
import { typedWork } from '../../core/typed-work';
import { revealAlert } from '../reveal-alert';
import { EVIDENCE_KEYS, EVIDENCE_PARTS, PREPAREDNESS_STEPS, stepValues } from '../../core/preparedness-steps';
import { BackLink } from '../back-link';
import { WhoCanNote } from './who-can';
import { WhoDoes } from '../who-does';
type SaveKind = 'evidence' | 'checks' | 'validation' | 'publish' | 'withdraw';
type PublishState = { validation: { state: string }; publication: unknown };
/**
 * 29 Dec 2026: every save said "Preparedness record saved.", also when residents could now read it or no longer. `before` and
 * `now`: changed evidence, or a validation that isn't "Validated", takes a published profile off the app (30 Dec 2026).
 */
export function preparednessTold(kind: SaveKind, before: PublishState, now: PublishState, gaps: boolean): string {
  const off =
    before.publication && !now.publication ? ' Residents can’t read it in the app until it is validated and published again.' : '';
  switch (kind) {
    case 'evidence':
      return (
        (gaps
          ? 'Evidence saved. More has to be recorded before it can be validated.'
          : 'Evidence saved. Someone other than the person who recorded it validates it next.') + off
      );
    case 'checks':
      return 'Planning checks saved.' + off;
    case 'validation':
      return now.validation.state !== 'validated'
        ? 'Validation saved.' + off
        : now.publication
          ? 'Validated. Residents can still read it in the app.'
          : 'Validated. It can be published to the app now.';
    case 'publish':
      return 'Published. Residents can read it in the app now.';
    default:
      return 'Taken off the app. Residents can’t read it any more.';
  }
}

const STEPS = PREPAREDNESS_STEPS;
/** The four evidence groups as figures (Risk priorities A). */
const GROUP_COPY: Record<string, { label: string; hint: string; dot: string }> = {
  validated: { label: 'Validated', hint: 'Current and checked', dot: 'brand' },
  pending: { label: 'Pending', hint: 'Waiting for validation', dot: 'gold' },
  stale: { label: 'Stale', hint: 'Past its review date', dot: 'rose' },
  unassessed: { label: 'Unassessed', hint: 'No evidence recorded yet', dot: 'slate' },
};
const RISK_TONE: Record<string, string> = { high: 'rose', moderate: 'gold', low: 'green', unassessed: 'slate' };

/**
 * Test matrix F3.8 (24 Dec 2026): what an evidence change undid, in a sentence: the validation it cleared and the
 * planning checks it reopened, by their area ("Communication, Relief"); '' when it undid nothing.
 */
export function reopenedWords(before: LiveAssessment, after: LiveAssessment): string {
  const cleared = before.validation.state === 'validated' && after.validation.state !== 'validated',
    wasDone = new Set(before.actions.filter((a) => a.status === 'complete').map((a) => a.id)),
    reopened = after.actions.filter((a) => wasDone.has(a.id) && a.status !== 'complete').map((a) => plainKey(a.domain));
  const parts = [
    cleared ? 'The validation was cleared, so someone else validates it again' : '',
    reopened.length
      ? (reopened.length === 1 ? 'the ' + reopened[0] + ' check is' : 'these checks are') +
        ' open again' +
        (reopened.length === 1 ? '' : ': ' + reopened.join(', ')) +
        '; their owners and evidence are kept, so each needs Complete once more'
      : '',
  ].filter(Boolean);
  if (!parts.length) return '';
  const text = parts.join('; ');
  return 'Your change to the evidence undid earlier work. ' + text.charAt(0).toUpperCase() + text.slice(1) + '.';
}

@Component({
  selector: 'app-live-preparedness',
  imports: [WhoDoes, WhoCanNote, DidNote, BackLink, FormsModule, RouterLink, Icon, Pager, ConfirmDialog],
  templateUrl: './preparedness-live.html',
  styleUrl: './preparedness-live.css',
  styles: [ROW_FILTER_CSS],
  // Owner (13 Dec 2026): a barangay's profile is one centred column, the steps on top.
  host: { '[class.one]': '!!id()' },
})
export class LivePreparednessPage {
  /** QA9-02: server keys in plain words. */
  readonly w = plainKey;
  readonly api = inject(PreparednessApi);
  private readonly toasts = inject(Toasts);
  private readonly host = inject(ElementRef);
  private readonly injector = inject(Injector);
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly view = this.route.snapshot.data['view'] as string;
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'barangay-preparedness') &&
      can(this.access.current(), 'sakuna', 'Barangay preparedness', 'View'),
  );
  readonly canEdit = computed(() => this.canView() && can(this.access.current(), 'sakuna', 'Barangay preparedness', 'Edit'));
  readonly canPublish = computed(() => this.canEdit() && can(this.access.current(), 'sakuna', 'Barangay preparedness', 'Publish'));
  readonly rows = signal<PreparednessBundle[]>([]);
  readonly actions = signal<PlanningRow[]>([]);
  readonly total = signal(0);
  readonly counts = signal<Record<string, number>>({});
  readonly cursor = signal<string | null>(null);
  readonly bundle = signal<PreparednessBundle | null>(null);
  readonly draft = signal<LiveAssessment | null>(null);
  readonly latest = signal<PreparednessBundle | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly conflict = signal(false);
  readonly history = signal<PreparednessHistoryItem[]>([]);
  readonly historyError = signal('');
  /** The history was read: before that "0 events" is a guess (30 Dec 2026). */
  private readonly historyRead = signal(false);
  readonly historyCursor = signal<string | null>(null);
  /**
   * E2E 10 Dec 2026: a save's message, shown in the step whose button made it (validation, publication and withdrawal
   * share the Validate step), so a refusal keeps the page and the step. `bad` is a refusal; otherwise a reminder.
   */
  readonly stepNote = signal<{ kind: SaveKind; text: string; bad: boolean } | null>(null);
  /** The signed-in user's id (`GET /auth/me`), or null while unknown. */
  readonly me = signal<string | null>(null);
  /**
   * Who recorded the current evidence: the assessment says, or for an older one its history does. The history comes newest
   * first, so the latest evidence edit among the rows read so far is the latest one (null while none is read).
   */
  readonly recorder = computed(() => {
    const a = this.bundle()?.assessment;
    if (!a) return null;
    if (a.recorded_by_user_id !== undefined) return a.recorded_by_user_id;
    return recorderFromHistory(this.history());
  });
  /**
   * Why this person can't record "Validated" (the server's 403 INDEPENDENT_VALIDATION_REQUIRED), or '' when they can:
   * the person who recorded the current evidence, and anyone viewing as someone else, may not validate it.
   */
  readonly validateBlock = computed(() => {
    if (this.access.viewingAs()) return 'Validating needs your own account. Return to your own account to validate this assessment.';
    const me = this.me();
    if (me && me === this.recorder())
      return 'You recorded the current evidence, so another staff member must validate it. You can still mark it pending or draft.';
    return '';
  });
  query = '';
  risk = '';
  group = '';
  validationFilter = '';
  domain = '';
  status = 'unresolved';
  source = '';
  validation: 'draft' | 'pending' | 'validated' = 'pending';
  readonly fields = FIELD_KEYS;
  readonly groups = ['validated', 'pending', 'stale', 'unassessed'];
  readonly time = supportTime;
  readonly day = fmtDate;
  readonly fieldLabels: Record<keyof AssessmentFields, string> = FIELD_LABELS;
  /** Bug 5: who acted on a history row, by name and role ("By MDRRMO Staff 2 (<role>)"), "By you" or "By a staff member". */
  who(h: PreparednessHistoryItem) {
    const s = historyWho(h, this.me());
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  /** Who made the current validation, named from its history row when the server recorded the name. */
  validatedBy(validation: { actor_user_id: string | null }) {
    return validationWho(validation, this.history(), this.me());
  }
  /** A save's message for one step: the evidence form, the planning checks, or the Validate step. */
  noteFor(step: 'evidence' | 'checks' | 'validate') {
    const n = this.stepNote();
    if (!n) return null;
    return (n.kind === 'evidence' || n.kind === 'checks' ? n.kind : 'validate') === step ? n : null;
  }
  readonly steps = STEPS;
  readonly parts = EVIDENCE_PARTS;
  readonly evidenceCount = EVIDENCE_KEYS.length;
  readonly groupCopy = GROUP_COPY;
  readonly date = fmtDate;
  readonly short = barangayShort;
  /** The step shown: `?step=` (1 to 4) when a link names one, else Evidence. */
  readonly step = signal(this.firstStep());
  /** The part of Record evidence shown. */
  readonly part = signal(0);
  /** Cancel on Record evidence asks before it leaves (owner, 13 Dec 2026). */
  readonly leaving = signal(false);
  /** Publish or Take it off the app, waiting for the person to confirm (test matrix B7.15). */
  readonly asking = signal<'publish' | 'withdraw' | null>(null);
  /** The planning area open for editing in Step 2. */
  readonly openCheck = signal<string | null>(null);
  /** The open area's values when Edit was clicked, so Cancel can put them back (owner, 13 Dec 2026). */
  private checkSnap: { id: string; owner: string; evidence: string; status: PlanningCheck['status'] } | null = null;
  readonly historyTab = signal<'all' | 'evidence' | 'publication'>('all');
  /**
   * FI-54 (24 Dec 2026): after a validation or a publication, the next barangay waiting for validation that this person
   * did not record, so the pre-season review runs from one barangay to the next. Undefined until asked; null when none is left.
   */
  readonly nextUp = signal<{ id: string; name: string } | null | undefined>(undefined);
  /** The page of the barangay list shown (10 rows a page). */
  readonly page = signal(0);
  readonly ordered = computed(() => this.groups.flatMap((g) => this.rows().filter((r) => r.group === g)));
  readonly pageGroups = computed(() => {
    const rows = pageOf(this.ordered(), this.page()).rows;
    return this.groups.map((g) => ({ g, rows: rows.filter((r) => r.group === g) })).filter((x) => x.rows.length);
  });
  readonly groupTotal = computed(() => this.groups.reduce((n, g) => n + (this.counts()[g] || 0), 0));
  readonly supplied = computed(() => {
    const b = this.bundle();
    return b ? EVIDENCE_KEYS.filter((k) => this.has(b.assessment, k)).length : 0;
  });
  /** One line under each step in the bar (owner, 13 Dec 2026), as the barangay page's Preparedness profile card shows them. */
  readonly stepVals = computed(() => {
    const b = this.bundle();
    const n = this.history().length;
    return b ? stepValues(b, n ? n + (this.historyCursor() ? '+' : '') : this.historyRead() ? '0' : '') : [];
  });
  /** The barangay's own page, the one way back from its profile (owner, 13 Dec 2026). */
  readonly barangayLabel = computed(() => {
    const b = this.bundle();
    return b ? barangayName(b.assessment.barangay) : 'Barangay';
  });
  readonly checksDone = computed(() => this.bundle()?.assessment.actions.filter((a) => a.status === 'complete').length ?? 0);
  /** "Relief is not complete yet." from the saved checks. */
  readonly checksNote = computed(() => {
    const rest = (this.bundle()?.assessment.actions ?? []).filter((a) => a.status !== 'complete').map((a) => this.w(a.domain));
    if (!rest.length) return 'All five areas are complete.';
    const names = rest.length > 1 ? rest.slice(0, -1).join(', ') + ' and ' + rest[rest.length - 1] : rest[0];
    return (
      'Each area needs its own owner and evidence to be complete. ' + names + (rest.length > 1 ? ' are' : ' is') + ' not complete yet.'
    );
  });
  /** "Assessed 1 Dec 2026 · review by 10 Jun 2027." under the record's title (flow 04, 10 Dec 2026). */
  readonly datesLine = computed(() => {
    const a = this.bundle()?.assessment;
    if (!a) return '';
    // Owner (13 Dec 2026): "Assessed Not recorded · review by Not recorded." read badly; with no dates it says so once.
    if (!a.assessed_on && !a.expires_on) return 'No assessment dates recorded yet.';
    return (
      'Assessed ' +
      (a.assessed_on ? fmtDate(a.assessed_on) : 'date not recorded') +
      ' · review by ' +
      (a.expires_on ? fmtDate(a.expires_on) : 'date not set') +
      '.'
    );
  });
  /** The record's status bar in the profile's header (owner, 13 Dec 2026: it was Step 1's status card). */
  readonly track = computed(() => {
    const b = this.bundle();
    if (!b) return [];
    const a = b.assessment;
    return [
      { label: 'Assessed', note: a.assessed_on ? fmtDate(a.assessed_on) : 'Not recorded', on: !!a.assessed_on, late: false },
      {
        label: 'Validated',
        note: a.validation.state === 'validated' ? 'Validation saved' : this.w(a.validation.state),
        on: a.validation.state === 'validated',
        late: false,
      },
      { label: 'Published', note: a.publication ? dateTime(a.publication.at) : 'Not published', on: !!a.publication, late: false },
      { label: 'Review due', note: a.expires_on ? fmtDate(a.expires_on) : 'Not set', on: false, late: b.freshness === 'stale' },
    ];
  });
  /** What publication needs, from the saved version (the server's own rule: hazard, category, source, method, current dates, validated). */
  readonly gate = computed(() => {
    const b = this.bundle();
    if (!b) return null;
    const a = b.assessment;
    const missing = (['hazard', 'risk', 'source', 'method'] as const).filter((k) => !this.has(a, k)).map((k) => HISTORY_FIELD_LABELS[k]);
    return {
      sources: !missing.length,
      sourcesNote: missing.length ? 'Missing: ' + missing.join(', ') : 'Saved evidence, version ' + a.version,
      current: b.freshness === 'current',
      currentNote: !a.expires_on
        ? 'Review expiry not set'
        : !a.assessed_on
          ? 'Assessment date not set'
          : 'Review expiry ' + fmtDate(a.expires_on) + (b.freshness === 'current' ? '' : ' · not current'),
      validated: a.validation.state === 'validated',
    };
  });
  /**
   * E2E bug 5 (10 Dec 2026): a `validate:<state>` row, and an older save that changed only the validation or the checks
   * (`edit::reopened:` with its before and after), say what they did, never the raw reason.
   */
  readonly events = computed(() =>
    this.history().map((e) => {
      const r = readHistoryReason(e.reason);
      if ((r.kind === 'other' && /^validate:/.test(e.reason)) || (r.kind === 'saved' && e.before && e.after))
        return { ...e, r: { ...r, title: historyWhat(e), detail: r.kind === 'saved' ? r.detail : '' } };
      return { ...e, r };
    }),
  );
  readonly shownEvents = computed(() => {
    const tab = this.historyTab();
    return this.events().filter((e) =>
      tab === 'all' ? true : tab === 'evidence' ? e.r.kind === 'evidence' : e.r.kind === 'publish' || e.r.kind === 'withdraw',
    );
  });
  private epoch = 0;
  private controller: AbortController | null = null;
  private actor = computed(() =>
    JSON.stringify([this.access.current().id, this.access.current().superAdmin, this.access.current().scope, this.access.current().tabs]),
  );
  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
    effect(() => {
      this.actor();
      this.id();
      untracked(() => {
        this.clear();
        if (this.canView()) void this.load();
      });
    });
  }
  private firstStep() {
    const n = Number(this.route.snapshot.queryParamMap.get('step'));
    // N19: "?step=2.5" is no step: the first one opens, never an empty page.
    return Number.isInteger(n) && n >= 1 && n <= STEPS.length ? n - 1 : 0;
  }
  go(i: number) {
    this.step.set(Math.min(Math.max(0, i), STEPS.length - 1));
  }
  /**
   * Final run (11 Dec 2026): a step reads done (✓) only when its part is: Planning checks once every check is complete
   * (saved), Validate and publish once the assessment is published; the others once passed.
   */
  stepDone(i: number) {
    const a = this.bundle()?.assessment;
    // Sakuna review (23 Dec 2026): Evidence was ticked as soon as it was passed, even at "0 of 13 recorded". It is done
    // once the evidence a validation needs is all recorded, like Planning checks once every check is complete.
    if (i === 0) return !!a && validationGaps(a, this.serverClock.today()).length === 0;
    if (i === 1) return !!a && a.actions.length > 0 && this.checksDone() === a.actions.length;
    if (i === 2) return !!a?.publication;
    return i < this.step();
  }
  title() {
    const b = this.bundle();
    if (this.id()) return b ? barangayName(b.assessment.barangay) + ' preparedness profile' : 'Barangay preparedness profile';
    return this.view === 'planning' ? 'Preparedness planning checks' : 'Barangay risk priorities';
  }
  /** A state figure picks its group; picking it again shows every group. */
  pickGroup(g: string) {
    this.group = this.group === g ? '' : g;
    void this.load();
  }
  pct(g: string) {
    const all = this.groupTotal();
    return all ? Math.round(((this.counts()[g] || 0) / all) * 100) : 0;
  }
  riskTone(r: string) {
    return 'tone-' + (RISK_TONE[r] ?? 'slate');
  }
  stateTone(s: string) {
    return 'tone-' + (PREPAREDNESS_STATE_TONE[s] ?? 'slate');
  }
  checkTone(s: string) {
    return 'tone-' + (PREPAREDNESS_CHECK_TONE[s] ?? 'slate');
  }
  /** Whether a saved evidence field holds something (an unassessed category does not count). */
  has(a: LiveAssessment, k: keyof AssessmentFields) {
    const v = a[k];
    if (k === 'risk') return v !== 'unassessed';
    return Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined && v !== '';
  }
  partFields(i: number) {
    return EVIDENCE_PARTS[i].keys.length;
  }
  /**
   * Owner (13 Dec 2026): a part of Record evidence leads on only once each of its fields is filled. Called from the
   * template, not a computed, because ngModel edits the draft in place. Returns the labels still empty.
   */
  partMissing(a: LiveAssessment, i: number) {
    return EVIDENCE_PARTS[i].keys.filter((k) => !this.filled(a, k)).map((k) => HISTORY_FIELD_LABELS[k] ?? k);
  }
  evidenceMissing(a: LiveAssessment) {
    return EVIDENCE_PARTS.flatMap((_, i) => this.partMissing(a, i));
  }
  private filled(a: LiveAssessment, k: keyof AssessmentFields) {
    const v = a[k];
    return typeof v === 'string' ? v.trim() !== '' && this.has(a, k) : this.has(a, k);
  }
  /** In editing, Evidence leads to Planning checks only once all its fields are saved. */
  nextBlocked() {
    if (this.view !== 'edit' || !this.canEdit() || this.step() !== 0) return '';
    const left = this.evidenceCount - this.supplied();
    return left ? `Save all ${this.evidenceCount} evidence fields to continue (${left} left).` : '';
  }
  /** Cancel asks only when something was changed. */
  cancelEdit() {
    if (this.typed.dirty()) this.leaving.set(true);
    else this.leave();
  }
  /** Confirmed Cancel: back to the barangay's own page, where the profile was opened from. */
  leave() {
    this.leaving.set(false);
    // Cancel's own question was the answer: leaving does not ask again.
    this.typed.settled();
    const id = this.id();
    void this.router.navigate(id ? this.link('risk', id) : ['/sakuna/barangay-preparedness']);
  }
  eventIcon(r: HistoryReason) {
    return r.kind === 'publish' ? 'check' : r.kind === 'withdraw' ? 'x' : r.kind === 'evidence' ? 'edit' : 'doc';
  }
  eventCount(tab: 'evidence' | 'publication') {
    return this.events().filter((e) => (tab === 'evidence' ? e.r.kind === 'evidence' : e.r.kind === 'publish' || e.r.kind === 'withdraw'))
      .length;
  }
  /** A validation picked or a source typed that is not the saved one. Publishing uses the saved validation only. */
  validationDirty() {
    const v = this.bundle()?.assessment.validation;
    return !!v && (this.validation !== v.state || (this.source.trim() !== '' && this.source.trim() !== v.source));
  }
  discardValidation() {
    const v = this.bundle()?.assessment.validation;
    if (!v) return;
    this.validation = v.state;
    this.source = v.source;
  }
  validatedNote() {
    const v = this.bundle()?.assessment.validation;
    if (!v) return '';
    if (this.validationDirty()) return 'Picked, not saved yet';
    return v.state === 'validated' ? 'Saved' + (v.at ? ' ' + dateTime(v.at) : '') : 'Saved as ' + this.w(v.state);
  }
  /** Why Publish is off, first reason first; empty when it can be pressed. */
  publishBlock() {
    const b = this.bundle(),
      g = this.gate();
    if (!b || !g) return 'Load the assessment first.';
    if (b.assessment.publication) return 'Published ' + dateTime(b.assessment.publication.at) + '.';
    if (this.dirty()) return 'Save your evidence or planning changes first.';
    if (this.validationDirty()) return 'Save the validation first.';
    if (!g.sources) return 'Record the hazard, category, source and method first.';
    if (!g.current) return 'The assessment must be current to publish.';
    if (!g.validated) return 'Save the validation as Validated first.';
    return '';
  }
  link(view: string, id?: string) {
    return ['/sakuna/barangay-preparedness', view, ...(id ? [id] : [])];
  }
  groupRows(group: string) {
    return this.rows().filter((r) => r.group === group);
  }
  /** The evidence form is open: its own Continue leads on, so the page's Next is no second green button under it. */
  recording() {
    return this.step() === 0 && this.view === 'edit' && this.canEdit();
  }
  value(a: LiveAssessment, key: keyof AssessmentFields) {
    const v = a[key];
    if (Array.isArray(v)) return v.join(', ') || 'None recorded';
    if (v === null || v === '') return 'Not recorded';
    if (key === 'risk') return this.w(String(v));
    return key === 'assessed_on' || key === 'expires_on' ? fmtDate(String(v)) : String(v);
  }
  dirty() {
    const b = this.bundle(),
      d = this.draft();
    return (
      !!b &&
      !!d &&
      (JSON.stringify(assessmentFields(b.assessment)) !== JSON.stringify(assessmentFields(d)) ||
        JSON.stringify(b.assessment.actions) !== JSON.stringify(d.actions))
    );
  }
  dirtyFields() {
    const b = this.bundle(),
      d = this.draft();
    return !!b && !!d && JSON.stringify(assessmentFields(b.assessment)) !== JSON.stringify(assessmentFields(d));
  }
  /** Owner (13 Dec 2026): Edit opens one area; Cancel puts its values back and Done keeps them, and both close it. */
  editCheck(check: PlanningCheck) {
    this.checkSnap = { id: check.id, owner: check.owner, evidence: check.evidence, status: check.status };
    this.openCheck.set(check.id);
  }
  cancelCheck(check: PlanningCheck) {
    const s = this.checkSnap;
    if (s?.id === check.id) {
      Object.assign(check, { owner: s.owner, evidence: s.evidence, status: s.status });
      this.draft.update((d) => (d ? { ...d } : d));
    }
    this.closeCheck();
  }
  closeCheck() {
    this.checkSnap = null;
    this.openCheck.set(null);
  }
  dirtyChecks() {
    const b = this.bundle(),
      d = this.draft();
    return !!b && !!d && JSON.stringify(b.assessment.actions) !== JSON.stringify(d.actions);
  }
  /** N24, N25: evidence, planning checks and the validation being typed; leaving asks first (`core/typed-work.ts`). */
  readonly typed = typedWork({
    read: () => {
      const d = this.draft();
      return {
        fields: d ? assessmentFields(d) : null,
        checks: Object.fromEntries((d?.actions ?? []).map((a) => [a.id, { owner: a.owner, evidence: a.evidence, status: a.status }])),
        validation: this.validation,
        source: this.source,
      };
    },
    write: (v) => {
      this.draft.update((d) => d && { ...d, ...v.fields, actions: d.actions.map((a) => ({ ...a, ...v.checks[a.id] })) });
      this.validation = v.validation;
      this.source = v.source;
    },
    key: () => 'preparedness:' + this.id(),
    ask: 'What you typed on this preparedness profile isn’t saved. Leave this page and discard it?',
  });
  private clear() {
    // What was typed stays in memory for this person, the record itself does not.
    this.typed.keep();
    this.epoch++;
    this.controller?.abort();
    this.busy.set(false);
    this.rows.set([]);
    this.actions.set([]);
    this.bundle.set(null);
    this.draft.set(null);
    this.latest.set(null);
    this.history.set([]);
    this.historyRead.set(false);
    this.historyCursor.set(null);
    this.historyError.set('');
    this.cursor.set(null);
    this.total.set(0);
    this.counts.set({});
    this.conflict.set(false);
    this.error.set('');
    this.notice.set('');
    this.stepNote.set(null);
    this.me.set(null);
    this.nextUp.set(undefined);
    this.source = '';
  }
  /**
   * Lost access clears the page. A 404 does only when the record itself was being opened (`opening`): a history that
   * can't be read, or a refused save, must not take the typed evidence with it (edge cases N25, N29).
   */
  private denied(e: unknown, opening = false) {
    if (e instanceof ApiError && ([401, 403].includes(e.status) || (opening && e.status === 404))) {
      this.clear();
      this.error.set(preparednessError(e));
      return true;
    }
    return false;
  }
  /** The saved record becomes the baseline the draft is compared with: after a load, and after a save (its reply). */
  private apply(b: PreparednessBundle) {
    this.stepNote.set(null);
    this.bundle.set(b);
    this.draft.set(structuredClone(b.assessment));
    this.latest.set(null);
    this.conflict.set(false);
    this.validation = b.assessment.validation.state;
    // The saved validation source stays in its field, so what was saved is seen; a source being typed is kept.
    const typing = this.source.trim() ? this.source : '';
    this.source = b.assessment.validation.source;
    this.typed.settled();
    if (typing) {
      this.source = typing;
      this.typed.touch();
    }
    // Owner (13 Dec 2026): every area starts closed; Edit opens one.
    this.closeCheck();
  }
  async load(more = false) {
    if (!this.canView() || this.busy()) return;
    this.controller?.abort();
    this.controller = new AbortController();
    const signal = this.controller.signal,
      epoch = ++this.epoch;
    this.busy.set(true);
    this.error.set('');
    try {
      if (this.id()) {
        const [b] = await Promise.all([this.api.get(this.id()!, signal), this.loadMe(epoch, signal)]);
        if (epoch !== this.epoch) return;
        this.apply(b);
        if (this.typed.bringBack()) this.notice.set('What you typed before is back. Check it, then save it.');
        await this.loadHistory(epoch);
      } else {
        const cursor = more ? (this.cursor() ?? undefined) : undefined;
        if (this.view === 'planning') {
          const r = await this.api.planning(
            {
              q: this.query || undefined,
              domain: this.domain || undefined,
              status: ['unknown', 'open', 'complete'].includes(this.status) ? this.status : undefined,
              unresolved: this.status === 'unresolved' ? true : undefined,
              limit: 8,
              cursor,
            },
            signal,
          );
          if (epoch !== this.epoch) return;
          this.actions.set(r.items);
          this.cursor.set(r.next_cursor);
          this.total.set(r.total);
        } else {
          const r = await this.api.list(
            {
              q: this.query || undefined,
              risk: this.risk || undefined,
              validation: this.validationFilter || undefined,
              group: this.group || undefined,
              limit: 50,
              cursor,
            },
            signal,
          );
          if (epoch !== this.epoch) return;
          this.rows.set(more ? [...this.rows(), ...r.items] : r.items);
          if (!more) this.page.set(0);
          this.cursor.set(r.next_cursor);
          this.total.set(r.total);
          this.counts.set(r.groups);
        }
      }
    } catch (e) {
      if (epoch === this.epoch && !signal.aborted && !this.denied(e, true)) this.error.set(preparednessError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** Who is signed in, to tell the recorder before they try to validate. Unknown on failure: the server still decides. */
  private async loadMe(epoch: number, signal: AbortSignal) {
    if (this.me()) return;
    try {
      const r = await this.api.identity(signal);
      if (epoch === this.epoch) this.me.set(r.user?.id ?? null);
    } catch {
      // Left unknown: a refused validation still says why, in the Validate step.
    }
  }
  private async loadHistory(epoch: number) {
    try {
      const h = await this.api.history(this.id()!);
      if (epoch === this.epoch) {
        this.history.set(h.items);
        this.historyRead.set(true);
        this.historyCursor.set(h.next_cursor);
        this.historyError.set('');
      }
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) this.historyError.set(preparednessError(e));
    }
  }
  async olderHistory() {
    if (this.busy() || !this.id() || !this.historyCursor()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const h = await this.api.history(this.id()!, this.historyCursor()!);
      if (epoch === this.epoch) {
        this.history.update((rows) => [...rows, ...h.items]);
        this.historyCursor.set(h.next_cursor);
      }
    } catch (e) {
      // The history is newest first since 10 Dec 2026: a cursor from before (or from a list that changed) is refused as
      // INVALID_CURSOR, so the history is read again from the newest row.
      if (epoch === this.epoch && e instanceof ApiError && e.code === 'INVALID_CURSOR') await this.loadHistory(epoch);
      else if (epoch === this.epoch && !this.denied(e)) this.historyError.set(preparednessError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async compare() {
    if (this.busy() || !this.id()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const b = await this.api.get(this.id()!);
      if (epoch === this.epoch) this.latest.set(b);
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) this.error.set(preparednessError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  discard() {
    const b = this.latest();
    if (b) {
      // Theirs, all of it: apply() keeps a source being typed.
      this.source = '';
      this.apply(b);
      this.error.set('');
      this.notice.set('Latest assessment loaded; previous draft discarded. Re-enter reviewed changes deliberately.');
    } else void this.load();
  }
  /**
   * I2 (25 Dec 2026): what this person changed, put on the assessment as it is saved now, field by field and check by
   * check. What they left alone takes the other person's values. Nothing is saved until they press Save again.
   */
  keepMine() {
    const b = this.latest(),
      was = this.bundle(),
      d = this.draft();
    if (!b || !was || !d || this.busy()) return;
    const fields = keepTyped(assessmentFields(was.assessment), assessmentFields(d), assessmentFields(b.assessment)),
      actions = b.assessment.actions.map((now) => {
        const from = was.assessment.actions.find((x) => x.id === now.id),
          mine = d.actions.find((x) => x.id === now.id);
        return from && mine ? keepTyped(from, mine, now) : structuredClone(now);
      }),
      validation = this.validation === was.assessment.validation.state ? b.assessment.validation.state : this.validation,
      source = this.source === was.assessment.validation.source ? b.assessment.validation.source : this.source,
      stillTyped = this.typed.carry();
    this.apply(b);
    this.draft.set({ ...structuredClone(b.assessment), ...fields, actions });
    this.validation = validation;
    this.source = source;
    stillTyped();
    this.error.set('');
    this.notice.set(
      this.dirty()
        ? 'What you typed is kept on the latest saved assessment. Check it, then press Save again.'
        : 'This is the latest saved assessment. Nothing was saved.',
    );
  }
  /**
   * FI-54: the first barangay in the "Waiting for validation" group other than this one, leaving out the ones this person
   * recorded (they may not validate their own). An older record that does not name its recorder is offered: the server
   * still decides. On a failed read the line is left out; the list page still has every barangay.
   */
  private async findNext(epoch: number) {
    try {
      const r = await this.api.list({ group: 'pending', limit: 50 });
      if (epoch !== this.epoch) return;
      const here = this.bundle()?.assessment.barangay_id,
        me = this.me();
      const next = r.items.find((x) => x.assessment.barangay_id !== here && !(me && x.assessment.recorded_by_user_id === me));
      this.nextUp.set(next ? { id: next.assessment.barangay_id, name: barangayName(next.assessment.barangay) } : null);
    } catch {
      if (epoch === this.epoch) this.nextUp.set(undefined);
    }
  }
  /** A save the page or the server refused: said in the step whose button was pressed, and moved to (STYLE: revealAlert). */
  private refuse(kind: SaveKind, text: string) {
    this.stepNote.set({ kind, text, bad: true });
    this.go(kind === 'evidence' ? 0 : kind === 'checks' ? 1 : 2);
    revealAlert(this.host, this.injector);
  }
  /** The form's field names for the server's field errors, the planning checks by their area. */
  private labels(): FieldLabels {
    const checks = (this.draft()?.actions ?? []).flatMap((a, i) => [
      ['/actions/' + i + '/owner', plainKey(a.domain) + ' owner'],
      ['/actions/' + i + '/evidence', plainKey(a.domain) + ' evidence'],
      ['/actions/' + i + '/status', plainKey(a.domain) + ' status'],
    ]);
    return { ...FIELD_PATHS, ...Object.fromEntries(checks) };
  }
  async save(kind: SaveKind) {
    const b = this.bundle(),
      d = this.draft();
    if (!b || !d || !this.canEdit() || this.busy() || this.conflict()) return;
    const decision = kind === 'validation' || kind === 'publish' || kind === 'withdraw';
    if (decision && !this.canPublish()) return;
    this.stepNote.set(null);
    if ((kind === 'evidence' && this.dirtyChecks()) || (kind === 'checks' && this.dirtyFields())) {
      this.refuse(kind, 'Save one evidence or planning form at a time; the other draft is preserved.');
      return;
    }
    if (decision && this.dirty()) {
      this.refuse(kind, 'Save your changes to the evidence or planning checks before you validate or publish.');
      return;
    }
    // Bug 6: an empty or invalid evidence form is not sent, and an unchanged one is not reported as saved.
    if (kind === 'evidence') {
      const problems = evidenceProblems(assessmentFields(d), this.serverClock.today(), b.assessment);
      if (problems.length || !this.dirtyFields()) {
        this.refuse(kind, problems.length ? problems.join(' ') : 'Nothing to save: the evidence is the same as the saved version.');
        return;
      }
    }
    if (kind === 'checks' && !this.dirtyChecks()) {
      this.refuse(kind, 'Nothing to save: the planning checks are the same as the saved version.');
      return;
    }
    if (kind === 'validation' && !this.source.trim()) {
      this.refuse(kind, 'Some details need fixing. Validation source: fill this in.');
      return;
    }
    // Bug 3: the server refuses "Validated" from the recorder and while viewing as someone; say so without asking it.
    if (kind === 'validation' && this.validation === 'validated' && this.validateBlock()) {
      this.refuse(kind, this.validateBlock());
      return;
    }
    const write: PreparednessWrite = { expected_version: b.assessment.version };
    if (kind === 'evidence') write.fields = assessmentFields(d);
    if (kind === 'checks') write.actions = d.actions.map((a) => ({ id: a.id, owner: a.owner, evidence: a.evidence, status: a.status }));
    if (kind === 'validation') write.validation = { state: this.validation, source: this.source.trim() };
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const r =
        decision && kind !== 'validation'
          ? await this.api.publish(b.assessment.barangay_id, b.assessment.version, kind === 'publish')
          : await this.api.save(b.assessment.barangay_id, write);
      if (epoch !== this.epoch) return;
      // Bug 4: the saved record in the reply is the new baseline, so the draft is clean and validation can follow at once.
      this.apply(r);
      // The saved validation stays visible after saving (Validate and publish A).
      this.source = r.assessment.validation.source;
      this.typed.settled();
      // Test matrix F3.3 (24 Dec 2026): one "saved" line (the toast), not a second notice saying the same, and no
      // "Working…" left above it while the history reads again.
      // F3.8: an evidence change that cleared the validation or reopened checks says so, by name, beside the step.
      const reopened = kind === 'evidence' ? reopenedWords(b.assessment, r.assessment) : '';
      const gaps = kind === 'evidence' ? validationGaps(r.assessment, this.serverClock.today()) : [];
      this.toasts.success(preparednessTold(kind, b.assessment, r.assessment, gaps.length > 0));
      const after = [reopened, gaps.length ? `Before it can be validated, also record: ${gaps.join(', ')}.` : ''].filter(Boolean).join(' ');
      if (after) this.stepNote.set({ kind, text: after, bad: false });
      this.busy.set(false);
      await this.loadHistory(epoch);
      if (kind === 'publish' || (kind === 'validation' && r.assessment.validation.state === 'validated')) await this.findNext(epoch);
    } catch (e) {
      if (epoch !== this.epoch) return;
      // Bug 3: a rule about who may validate, or any refusal while viewing as someone, refuses this one action; the
      // page, its draft and its step stay. Only lost access (denied) clears the record.
      if (e instanceof ApiError && e.status === 403 && (e.code === 'INDEPENDENT_VALIDATION_REQUIRED' || this.access.viewingAs())) {
        this.refuse(kind, (e.code === 'INDEPENDENT_VALIDATION_REQUIRED' && this.validateBlock()) || preparednessError(e, this.labels()));
        return;
      }
      if (this.denied(e)) return;
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
        // The card says it, with both ways on; "Reload it and try again" above it would contradict that.
        this.conflict.set(true);
        // A3 (25 Dec 2026): it is at the top of the page, above the step whose button was pressed.
        revealAlert(this.host, this.injector);
        return;
      }
      this.refuse(kind, preparednessError(e, this.labels()));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
}
