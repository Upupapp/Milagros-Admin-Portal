import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ManilaPipe } from '../../core/dates';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefIntakeAssignmentApi } from '../../core/relief-intake-assignment-api';
import { ReliefIntakeAssignmentModel, scopeLabel } from '../../core/relief-intake-assignment-model';
import { tabByKey } from '../../core/nav';
import { reasonText } from '../../core/relief-reason-text';
import { PageFrame } from '../page-frame';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { readProgramRules } from '../../core/relief-program-summary';
import { ApiError, describeError } from '../../core/api-client';

/** Said when the person can't read relief rules, so no single program can be offered. */
const NO_RULES =
  "Your account can't open Relief & logistics, so it can't see which programs give relief. Only every relief request can be chosen here.";

@Component({
  selector: 'app-relief-intake-assignments',
  imports: [ManilaPipe, FormsModule, RouterLink, PageFrame],
  templateUrl: './relief-intake-assignments.html',
  styleUrl: './relief-intakes.css',
})
export class ReliefIntakeAssignmentsPage {
  readonly access = inject(AccessService);
  private config = inject(API_CONFIG);
  private params = toSignal(inject(ActivatedRoute).paramMap);
  /** Relief plan 5.17 (18 Dec 2026): the Access control banner, as on Admin users. */
  protected readonly tab = tabByKey('access')!;
  /** A refusal reason in plain words, chosen by its code (never the server's own text). */
  protected readonly reason = reasonText;
  readonly target = computed(() => this.params()?.get('personId') ?? '');
  readonly model = new ReliefIntakeAssignmentModel(
    inject(ReliefIntakeAssignmentApi),
    {
      getItem: (key) => sessionStorage.getItem(key),
      setItem: (key, value) => sessionStorage.setItem(key, value),
      removeItem: (key) => sessionStorage.removeItem(key),
    },
    this.config.baseUrl ?? 'unconfigured',
  );
  readonly actual = computed(
    () => !!this.access.signedIn() && this.access.signedIn()?.id === this.access.current().id && !this.access.viewingAs(),
  );
  readonly canView = computed(
    () =>
      this.actual() &&
      canOpenSub(this.access.current(), 'access', 'admin-users') &&
      can(this.access.current(), 'access', 'Admin users', 'View') &&
      (this.may('Grant') || this.may('Revoke')),
  );
  readonly reviewed = signal(false);
  readonly scopeLabel = scopeLabel;
  private readonly operations = inject(ReliefOperationsApi);
  /** Programs with a relief rule, once read (null until then). Tulong's other programs are not relief (owner, 19 Dec 2026). */
  private readonly reliefKeys = signal<Set<string> | null>(null);
  /** The relief programs to choose from, plus any program they already have a review assignment for (so it can be revoked). */
  readonly reliefPrograms = computed(() => {
    const keys = this.reliefKeys(),
      held = new Set((this.model.control()?.assignments ?? []).flatMap((a) => (a.scope.kind === 'program' ? [a.scope.program.key] : [])));
    return keys ? this.model.programs().filter((p) => keys.has(p.key) || held.has(p.key)) : [];
  });
  /**
   * Why no single program is offered, in one plain line (live test, 19 Dec 2026). Which programs give relief is read from
   * their relief rules (`GET /staff/relief-program-rule-context`), which need Relief & logistics (Milagros-Backend
   * relief-rules/service.ts `staff`); the assignment read (`GET /staff/relief-intake-assignments/:person_id`) lists every
   * Tulong program without saying which give relief, so without Relief & logistics only every relief request is offered.
   */
  readonly programsWhy = signal('');
  /** Reading the relief rules needs Sakuna › Relief & logistics with View, as the server checks. */
  private readonly readsRules = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  readonly pendingElsewhere = computed(() => !!this.model.pending() && this.model.pending()!.target_person_id !== this.target());
  constructor() {
    effect(() => {
      const allowed = this.canView(),
        binding = JSON.stringify([
          this.target(),
          this.access.signedIn(),
          this.access.current(),
          this.access.viewingAs(),
          this.access.scopeFilter(),
        ]);
      untracked(() => {
        void binding;
        this.reviewed.set(false);
        this.model.destroy();
        if (allowed && this.config.mode === 'api' && this.config.baseUrl)
          void this.model.initialize(this.access.current().id, this.target());
      });
    });
    effect(() => {
      this.model.control();
      this.model.selected();
      this.model.pending();
      this.model.conflict();
      untracked(() => this.reviewed.set(false));
    });
    let read: AbortController | null = null;
    effect(() => {
      const programs = (this.model.control()?.programs ?? []).map((p) => ({ key: p.key, label: p.label })),
        readsRules = this.readsRules();
      untracked(() => {
        read?.abort();
        this.programsWhy.set('');
        if (!programs.length) return;
        if (!readsRules) {
          this.reliefKeys.set(new Set());
          this.programsWhy.set(NO_RULES);
          return;
        }
        const controller = (read = new AbortController());
        void this.openable(controller.signal)
          .then((keys) =>
            readProgramRules(
              this.operations,
              programs.filter((p) => keys.has(p.key)),
              controller.signal,
            ),
          )
          .then((list) => {
            if (controller.signal.aborted) return;
            const keys = new Set(list.filter((p) => p.hasRule || p.state === 'published').map((p) => p.key));
            this.reliefKeys.set(keys);
            if (!keys.size)
              this.programsWhy.set(
                'None of the relief programs open to your account gives relief yet, so only every relief request can be chosen.',
              );
          })
          .catch((e: unknown) => {
            if (controller.signal.aborted) return;
            this.reliefKeys.set(new Set());
            // Refused for want of Relief & logistics (by its code) is the rule above; anything else says what went wrong.
            this.programsWhy.set(
              e instanceof ApiError && (e.code === 'NO_ACCESS' || e.code === 'MISSING_ACTION')
                ? NO_RULES
                : "The relief programs couldn't be read, so only every relief request can be chosen. " + describeError(e),
            );
          });
      });
    });
    inject(DestroyRef).onDestroy(() => {
      read?.abort();
      this.model.destroy();
    });
  }
  /**
   * The programs whose rules this person may open (live test, 19 Dec 2026): reading the rules of any other program is
   * refused, so only these are asked whether they give relief.
   */
  private async openable(signal: AbortSignal) {
    const keys = new Set<string>();
    let cursor: string | undefined;
    for (let i = 0; i < 5; i++) {
      const page = await this.operations.programs(cursor, signal);
      for (const row of page.items) if (row.can_open.allowed) keys.add(row.program.key);
      if (!page.next_cursor) break;
      cursor = page.next_cursor;
    }
    return keys;
  }
  may(action: 'Grant' | 'Revoke') {
    return this.actual() && can(this.access.current(), 'access', 'Permissions', action);
  }
  change(active: boolean) {
    if (this.canView() && this.may(active ? 'Grant' : 'Revoke') && this.reviewed()) void this.model.change(active);
  }
  refresh() {
    if (this.canView()) void this.model.initialize(this.access.current().id, this.target());
  }
  checked(event: Event) {
    return (event.target as HTMLInputElement).checked;
  }
}
