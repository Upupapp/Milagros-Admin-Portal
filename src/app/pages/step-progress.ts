import { booleanAttribute, Component, computed, input } from '@angular/core';
import { noTeamOutcome } from '../core/status';
import { Icon } from '../core/ui';

/**
 * Where a record is in its steps, shown the same way on every screen (owner, 16 Dec 2026, option B "Numbered stepper
 * line"): numbered circles on one line, a tick for each step done, the current step filled, and under the line
 * "Step 2 of 6", the step's name and what comes after it. `compact` is the same line, smaller, for a list row, with the
 * current step's name beside it. It takes the place of the row of dots, the dashed bar and the step lists in side panels.
 */
export type StepState = 'done' | 'now' | 'later' | 'skipped';

/**
 * Where an incident is, in six steps (owner's pick B, 16 Dec 2026: "Step 1 of 6 · Report received · Next: Check the
 * report"). Each step is a point the report has reached; the line under it names the action that moves it on, in the
 * words of the steps on the incident's own page.
 */
export const INCIDENT_STEP_TITLES = [
  'Report received',
  'Report checked',
  'Team sent',
  'Team on site',
  'Waiting for closure approval',
  'Closed',
] as const;
/** The action that moves the report on from each point (the step names on the incident's own page). */
const INCIDENT_NEXT = ['Check the report', 'Send a team', 'Post the team’s updates', 'Close the incident', 'Approve the closure', ''];
const INCIDENT_AT: Record<string, number> = {
  received: 0,
  validated: 1,
  dispatched: 2,
  responding: 3,
  closure_review: 4,
  closed: 5,
  legacy_closed: 5,
};

/** A report reviewed as not actionable or a duplicate closes without a team: sending one and the response are skipped. */
function noTeam(phase: string, decision?: string | null) {
  return !!noTeamOutcome(decision) && ['received', 'closure_review', 'closed', 'legacy_closed'].includes(phase);
}
function incidentAt(phase: string, decision?: string | null) {
  return noTeam(phase, decision) && phase === 'received' ? 1 : (INCIDENT_AT[phase] ?? 0);
}

/** Each incident step against the incident's phase: reached, where it is now, still to come, or skipped. */
export function incidentStepStates(phase: string | null | undefined, decision?: string | null): StepState[] {
  const p = phase ?? 'received',
    skip = noTeam(p, decision),
    at = incidentAt(p, decision),
    closed = at === INCIDENT_STEP_TITLES.length - 1;
  return INCIDENT_STEP_TITLES.map((_, i) =>
    skip && (i === 2 || i === 3) ? 'skipped' : closed || i < at ? 'done' : i === at ? 'now' : 'later',
  );
}

/** The line under an incident's current step: who it waits on, or the next action ("Next: Check the report"). */
export function incidentStepNote(phase: string | null | undefined, decision?: string | null): string {
  const p = phase ?? 'received';
  if (p === 'received' && decision === 'needs_information') return 'Waiting for the resident to add more information';
  const at = incidentAt(p, decision),
    next = noTeam(p, decision) && at === 1 ? 'Close the incident' : INCIDENT_NEXT[at];
  return next ? 'Next: ' + next : '';
}

/** Steps for a record that moves through statuses in order: the ones before its status done, its status the current one. */
export function statusStepStates(statuses: readonly string[], status: string | null | undefined, finished = false): StepState[] {
  const at = statuses.indexOf(status ?? '');
  return statuses.map((_, i) => (finished || i < at ? 'done' : i === Math.max(at, 0) ? 'now' : 'later'));
}

@Component({
  selector: 'app-step-progress',
  imports: [Icon],
  host: { '[class.compact]': 'compact()' },
  template: `
    <ol class="line" [attr.aria-label]="label()">
      @for (s of rows(); track $index) {
        <li [class]="s.state" [attr.aria-current]="s.state === 'now' ? 'step' : null">
          <span class="mk" aria-hidden="true">@if (s.state === 'done') {<app-icon name="tick" [size]="compact() ? 8 : 14" />} @else if (s.state === 'skipped') {<app-icon name="minus" [size]="compact() ? 8 : 14" />} @else if (!compact()) { {{ s.n }} }</span>
          <span class="sr-only">Step {{ s.n }}: {{ s.label }} {{ words[s.state] }}</span>
          @if (!compact()) { <span class="lb" aria-hidden="true">{{ s.label }}</span> }
        </li>
      }
    </ol>
    @if (compact()) {
      <span class="cl" aria-hidden="true">{{ nowLabel() }}</span>
      @if (app()) { <span class="capp">App: {{ app() }}</span> }
    } @else {
      <div class="txt">
        <span class="of">{{ ofText() }}</span>
        <span class="now">{{ nowLabel() }}</span>
        @if (noteText()) { <span class="note">{{ noteText() }}</span> }
        @if (app()) { <span class="app">Resident’s app shows <b>{{ app() }}</b></span> }
      </div>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--white); }
    .line { list-style: none; margin: 0; padding: 0; display: flex; align-items: center; }
    li { display: flex; align-items: center; flex: 1 1 0; min-width: 0; }
    li:last-child { flex: none; }
    li:not(:last-child)::after { content: ''; flex: 1 1 auto; height: 2px; margin: 0 var(--s-1); border-radius: var(--r-pill); background: var(--line); }
    li.done:not(:last-child)::after { background: var(--brand-300); }
    li.skipped:not(:last-child)::after { background: repeating-linear-gradient(90deg, var(--line) 0 4px, transparent 4px 8px); }
    .mk { flex: none; display: inline-flex; align-items: center; justify-content: center; width: var(--s-6); height: var(--s-6); border-radius: 50%; box-sizing: border-box; border: 2px solid var(--line); background: var(--white); color: var(--muted); font-size: var(--fs-xs); font-weight: 500; }
    .done .mk { border-color: var(--brand); background: var(--brand-50); color: var(--brand-700); }
    .now .mk { border-color: var(--brand); background: var(--brand); color: var(--white); }
    .skipped .mk { border-style: dashed; color: var(--muted); }
    .txt { display: flex; flex-direction: column; gap: var(--s-0); margin-top: var(--s-3); min-width: 0; }
    .of { font-size: var(--fs-xs); color: var(--muted); }
    .now { font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .note { font-size: var(--fs-sm); color: var(--text); }
    .app { margin-top: var(--s-2); padding-top: var(--s-2); border-top: 1px solid var(--line); font-size: var(--fs-sm); color: var(--text); }
    .app b { font-weight: 500; color: var(--ink); }
    :host(.compact) { padding: 0; border: 0; background: transparent; display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-1); }
    :host(.compact) .line { width: calc(var(--s-6) * 4); }
    :host(.compact) li:not(:last-child)::after { margin: 0; height: 2px; }
    :host(.compact) .mk { width: var(--s-3); height: var(--s-3); border-width: 2px; }
    /* No dead space (Ella, 27 Dec 2026): with room, each step has its name under its circle and the words below stand on one line. */
    .lb { display: none; }
    :host(:not(.compact)) { container-type: inline-size; }
    @container (min-width: 44rem) {
      .line { align-items: flex-start; } li { flex-wrap: wrap; row-gap: var(--s-1); }
      li:last-child { flex: 0 1 auto; }
      /* After the line that joins the circles: that line fell under the names (31 Dec 2026). */
      .lb { display: block; order: 1; flex: 0 0 100%; padding-right: var(--s-2); font-size: var(--fs-sm); color: var(--muted); }
      .now .lb { font-weight: 500; color: var(--ink); } .done .lb { color: var(--text); }
      .txt { flex-direction: row; flex-wrap: wrap; align-items: baseline; gap: var(--s-1) var(--s-3); }
      .app { margin: 0 0 0 auto; padding: 0; border: 0; }
    }
    .cl { font-size: var(--fs-sm); color: var(--ink); }
    .capp { margin-top: calc(-1 * var(--s-1)); font-size: var(--fs-xs); color: var(--muted); }
  `,
})
export class StepProgress {
  readonly steps = input.required<readonly string[]>();
  readonly states = input.required<readonly StepState[]>();
  /** A line under the current step's name; by default the step after it ("Next: Send a team"). */
  readonly note = input<string>('');
  /** The status the resident's app shows, when the record came from the app. */
  readonly app = input<string | null | undefined>(null);
  readonly compact = input(false, { transform: booleanAttribute });
  readonly label = input('Steps');
  /** What the last step reads once every step is done ("Closed"); by default "All steps done". */
  readonly doneLabel = input('All steps done');
  protected readonly words: Record<StepState, string> = { done: '(done)', now: '(now)', later: '(not yet)', skipped: '(skipped)' };
  protected readonly rows = computed(() => this.steps().map((label, i) => ({ label, n: i + 1, state: this.states()[i] ?? 'later' })));
  private readonly at = computed(() => this.states().indexOf('now'));
  protected readonly nowLabel = computed(() => (this.at() < 0 ? this.doneLabel() : this.steps()[this.at()]));
  protected readonly ofText = computed(() =>
    this.at() >= 0
      ? 'Step ' + (this.at() + 1) + ' of ' + this.steps().length
      : this.states().includes('skipped')
        ? 'Finished · some steps were not needed'
        : 'All ' + this.steps().length + ' steps done',
  );
  protected readonly noteText = computed(() => {
    if (this.note()) return this.note();
    const i = this.at();
    if (i < 0) return '';
    const next = this.states().findIndex((s, j) => j > i && s === 'later');
    return next < 0 ? '' : 'Next: ' + this.steps()[next];
  });
}

/** An incident's steps as one shared line: `<app-incident-progress [phase] [decision] [app] [compact] />`. */
@Component({
  selector: 'app-incident-progress',
  imports: [StepProgress],
  template: `<app-step-progress label="Steps for this report" [steps]="titles" [states]="states()" [note]="note()" [app]="app()" [compact]="compact()" doneLabel="Closed" />`,
  styles: `:host { display: block; min-width: 0; }`,
})
export class IncidentProgress {
  readonly phase = input<string | null | undefined>(null);
  readonly decision = input<string | null | undefined>(null);
  readonly app = input<string | null | undefined>(null);
  readonly compact = input(false, { transform: booleanAttribute });
  protected readonly titles = INCIDENT_STEP_TITLES;
  protected readonly states = computed(() => incidentStepStates(this.phase(), this.decision()));
  protected readonly note = computed(() => incidentStepNote(this.phase(), this.decision()));
}
