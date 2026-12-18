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
    inject(DestroyRef).onDestroy(() => this.model.destroy());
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
