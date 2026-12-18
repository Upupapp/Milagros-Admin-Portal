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
      const programs = (this.model.control()?.programs ?? []).map((p) => ({ key: p.key, label: p.label }));
      untracked(() => {
        read?.abort();
        if (!programs.length) return;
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
            if (!controller.signal.aborted)
              this.reliefKeys.set(new Set(list.filter((p) => p.hasRule || p.state === 'published').map((p) => p.key)));
          })
          .catch(() => {
            if (!controller.signal.aborted) this.reliefKeys.set(new Set());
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
