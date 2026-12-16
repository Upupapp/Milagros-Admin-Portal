import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ManilaPipe } from '../../core/dates';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefIntakeAssessmentModel } from '../../core/relief-intake-assessment';
import type { AssessmentFilter } from '../../core/relief-intake-assessment';
import { distributionPhaseLabel } from '../../core/relief-distribution-view';
import type { StaffDetail } from '../../core/relief-intake-types';
import { reasonText } from '../../core/relief-reason-text';
import { Icon } from '../../core/ui';
import { ReliefSteps, reliefStageTone } from '../relief-steps';
import { ReliefTabs } from './relief-kit';
import { dateTime } from '../../core/dates';

@Component({
  selector: 'app-relief-intakes',
  imports: [ManilaPipe, FormsModule, RouterLink, Icon, ReliefSteps, ReliefTabs],
  templateUrl: './relief-intakes.html',
  styleUrl: './relief-intakes.css',
})
export class ReliefIntakesPage {
  readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap);
  readonly model = new ReliefIntakeAssessmentModel(
    inject(ReliefIntakeApi),
    {
      getItem: (key) => sessionStorage.getItem(key),
      setItem: (key, value) => sessionStorage.setItem(key, value),
      removeItem: (key) => sessionStorage.removeItem(key),
    },
    this.config.baseUrl ?? 'unconfigured',
  );
  readonly enabled = this.config.mode === 'api' && !!this.config.baseUrl;
  readonly id = computed(() => this.params()?.get('id') ?? '');
  readonly actual = computed(
    () => !!this.access.signedIn() && this.access.signedIn()?.id === this.access.current().id && !this.access.viewingAs(),
  );
  readonly canView = computed(
    () =>
      this.actual() &&
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  /** Flow 3 (16 Dec 2026): someone who manages permissions (the Super Admin) can give themselves a review assignment. */
  readonly canAssign = computed(
    () =>
      this.actual() &&
      (can(this.access.current(), 'access', 'Permissions', 'Grant') || can(this.access.current(), 'access', 'Permissions', 'Revoke')),
  );
  readonly canReview = computed(() => this.canView() && can(this.access.current(), 'sakuna', 'Relief & logistics', 'Approve relief'));
  readonly reviewed = signal(false);
  readonly hasOverall = computed(
    () => this.model.context()?.assignments.some((assignment) => assignment.scope.kind === 'tulong_overall') ?? false,
  );
  readonly programs = computed(() => {
    const programs = new Map<string, string>();
    for (const assignment of this.model.context()?.assignments ?? [])
      if (assignment.scope.kind === 'program') programs.set(assignment.scope.program.key, assignment.scope.program.label);
    return [...programs].map(([key, label]) => ({ key, label }));
  });
  readonly pendingElsewhere = computed(() => !!this.model.pending() && this.model.pending()!.intake_id !== this.id());
  constructor() {
    effect(() => {
      const allowed = this.canView(),
        binding = JSON.stringify([
          this.id(),
          this.access.signedIn(),
          this.access.current(),
          this.access.viewingAs(),
          this.access.scopeFilter(),
        ]);
      untracked(() => {
        void binding;
        this.reviewed.set(false);
        this.model.destroy();
        if (allowed && this.enabled) void this.model.initialize(this.access.current().id, this.id() || undefined);
      });
    });
    effect(() => {
      this.model.detail();
      this.model.pending();
      this.model.conflict();
      untracked(() => this.reviewed.set(false));
    });
    inject(DestroyRef).onDestroy(() => this.model.destroy());
  }
  setFilter(key: keyof AssessmentFilter, value: string) {
    if (this.model.busy()) return;
    this.model.filter.update((filter) => ({ ...filter, [key]: value }));
  }
  refresh() {
    if (this.canView() && this.enabled) {
      this.reviewed.set(false);
      void this.model.initialize(this.access.current().id, this.id() || undefined);
    }
  }
  start() {
    if (this.canReview() && this.reviewed() && this.model.canStart()) void this.model.start();
  }
  recover() {
    if (!this.pendingElsewhere()) void this.model.recover();
  }
  checked(event: Event) {
    return (event.target as HTMLInputElement).checked;
  }
  assessmentActor(detail: StaffDetail) {
    return detail.assessment?.acting_person_id === this.access.current().id
      ? this.access.current().name + ' (this account)'
      : 'Assigned staff account';
  }
  readonly stageLabel = distributionPhaseLabel;
  readonly tone = reliefStageTone;
  /** The family's members in one line, the head marked. */
  members(detail: StaffDetail) {
    return detail.family.members.map((m) => m.name + (m.is_head ? ' (head)' : '')).join(', ');
  }
  /** When the family sent the request: its Requested entry in the history. */
  sentAt(intake: StaffDetail['intake']) {
    const sent = intake.history.find((e) => e.kind === 'requested');
    return sent ? dateTime(sent.recorded_at) : 'Not recorded';
  }
  /**
   * Flow 3, round 2 (14 Dec 2026): a request card's button is the next thing to do, named as such, and opens the page
   * where it is done ("Choose a program" opens Program). Null when nothing is left to do, so the card offers only
   * View request. `request` marks an action done on the request page itself, so the card needs no second button.
   */
  nextAction(id: string, stage: string, hasProgram: boolean): { label: string; link: string[]; request: boolean } | null {
    const at = (label: string, step?: string) => ({
      label,
      link: ['/sakuna/relief-and-logistics/needs', id, ...(step ? [step] : [])],
      request: !step,
    });
    switch (stage) {
      case 'requested':
        return at('Start the review');
      case 'under_review':
        return hasProgram ? at('Check past relief', 'coverage') : at('Choose a program', 'assessment');
      case 'approved':
        return at('Hand out relief', 'physical');
      case 'reserved':
      case 'released':
      case 'delivery_recorded':
      case 'in_transit':
        return at('Finish the hand-out', 'physical');
      default:
        return null;
    }
  }
  /** Flow 3 (14 Dec 2026): what staff do next with a request, in a few words, by its status. */
  nextStep(stage: string, hasProgram: boolean) {
    switch (stage) {
      case 'requested':
        return 'start the review';
      case 'under_review':
        return hasProgram ? 'check past relief, then decide' : 'choose a program';
      case 'approved':
        return 'reserve stock and hand it out';
      case 'reserved':
      case 'released':
      case 'delivery_recorded':
      case 'in_transit':
        return 'finish the hand-out';
      case 'declined':
        return 'nothing: the request was declined';
      case 'cancelled':
        return 'nothing: the approved relief was cancelled';
      default:
        return 'nothing: the relief was handed out';
    }
  }
  historyLabel(kind: string) {
    return (
      ({ draft: 'Draft saved', requested: 'Request submitted', under_review: 'Review started' } as Record<string, string>)[kind] ??
      'Recorded stage: ' + kind
    );
  }
  /** A server reason in plain words, chosen by its code. */
  readonly text = reasonText;
  /** Why the request's later steps are not shown yet, by status (the server's own wording is not shown). */
  dependencyText(status: StaffDetail['intake']['dependency']['status']) {
    return {
      available: '',
      needs_configuration: "This program's rules are not set up yet.",
      needs_verification: 'The hand-out records for this request are still being checked.',
    }[status];
  }
}
