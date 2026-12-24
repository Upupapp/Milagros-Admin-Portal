import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../core/access';
import {
  BarangayAssessment,
  PreparednessReviewStore,
  assessmentErrors,
  canReadAssessment,
  invalidateAssessment,
  assessmentGroup,
  prioritizeAssessments,
  READINESS_CHECKS,
} from '../core/preparedness-review';
import { Toasts } from '../core/toast';
import { textHas } from '../core/text-match';

@Component({
  selector: 'app-preparedness',
  imports: [FormsModule, RouterLink],
  templateUrl: './preparedness.html',
  styleUrl: './vulnerability.css',
})
export class PreparednessPage {
  readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  readonly store = inject(PreparednessReviewStore);
  private readonly route = inject(ActivatedRoute);
  readonly view = this.route.snapshot.data['view'] as string;
  readonly title = (
    {
      registry: 'Barangay vulnerability profiles',
      profile: 'Barangay risk profile',
      edit: 'Update barangay risk assessment',
      planning: 'Preparedness & resource planning',
    } as Record<string, string>
  )[this.view];
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly query = signal('');
  readonly status = signal('All');
  readonly state = signal('ready');
  readonly message = signal('');
  readonly errors = signal<string[]>([]);
  readonly risk = signal('All');
  readonly order = signal('Risk priority');
  readonly taskStatus = signal('Unresolved');
  readonly domain = signal('All');
  readonly page = signal(1);
  readonly groups = ['Validated assessments', 'Pending validation', 'Unassessed'] as const;
  readonly checklist = READINESS_CHECKS;
  readonly assessmentGroup = assessmentGroup;
  readonly local = this.access.mode === 'local';
  readonly rows = computed(() => this.store.records().filter((a) => canReadAssessment(this.access.current(), a)));
  readonly shown = computed(() => {
    const rows = this.rows().filter(
      (a) =>
        textHas(a.barangay, this.query()) &&
        (this.status() === 'All' || a.validation === this.status()) &&
        (this.risk() === 'All' || a.risk === this.risk()),
    );
    return this.order() === 'Risk priority' ? prioritizeAssessments(rows) : rows.sort((a, b) => a.barangay.localeCompare(b.barangay));
  });
  groupRows(group: string) {
    return this.shown().filter((a) => assessmentGroup(a) === group);
  }
  readonly selected = computed(() => this.rows().find((a) => a.id === this.id()) ?? null);
  readonly draft = signal<BarangayAssessment | null>(null);
  readonly canEdit = computed(() => can(this.access.current(), 'sakuna', 'Barangay preparedness', 'Edit'));
  readonly canValidate = computed(() => can(this.access.current(), 'sakuna', 'Barangay preparedness', 'Publish'));
  readonly canHouseholds = computed(() => canOpenSub(this.access.current(), 'residents', 'household-vulnerability'));
  readonly unassessed = computed(() => this.rows().filter((a) => a.risk === 'Unassessed').length);
  readonly actions = computed(() =>
    this.shown()
      .flatMap((a) => a.actions.map((task) => ({ assessment: a, task })))
      .filter(
        (row) =>
          (this.taskStatus() === 'All' ||
            (this.taskStatus() === 'Unresolved' ? row.task.status !== 'Complete' : row.task.status === this.taskStatus())) &&
          (this.domain() === 'All' || row.task.domain === this.domain()),
      )
      .sort((a, b) => Number(a.task.status === 'Complete') - Number(b.task.status === 'Complete')),
  );
  readonly pages = computed(() => Math.max(1, Math.ceil(this.actions().length / 8)));
  readonly pageActions = computed(() =>
    this.actions().slice((Math.min(this.page(), this.pages()) - 1) * 8, Math.min(this.page(), this.pages()) * 8),
  );
  dependency(domain: string) {
    return this.checklist.find((c) => c.domain === domain)?.dependency ?? 'External evidence pending.';
  }
  constructor() {
    effect(() => {
      this.id();
      this.access.current();
      untracked(() => {
        this.draft.set(this.selected() ? structuredClone(this.selected()!) : null);
        this.errors.set([]);
        this.message.set('');
      });
    });
  }
  link(view: string, id?: string) {
    return ['/sakuna/barangay-preparedness', view, ...(id ? [id] : [])];
  }
  change(target: object, key: string, value: unknown) {
    const d = this.draft();
    if (!d) return;
    const before = structuredClone(d);
    (target as Record<string, unknown>)[key] = value;
    invalidateAssessment(before, d);
  }
  reload() {
    this.draft.set(this.selected() ? structuredClone(this.selected()!) : null);
    this.state.set('ready');
    this.errors.set([]);
    this.message.set('Latest exercise assessment loaded; previous draft discarded.');
  }
  save() {
    const d = this.draft();
    if (!d) return;
    this.message.set('');
    if (!this.local || !this.canEdit()) {
      this.errors.set(['You cannot edit this assessment.']);
      return;
    }
    if (this.state() !== 'ready') {
      this.errors.set(['Changes were not saved. Your input is preserved; resolve the service or version issue first.']);
      return;
    }
    this.errors.set(assessmentErrors(d));
    if (this.errors().length) return;
    const result = this.store.save(d, this.access.current());
    if (result === 'conflict') {
      this.state.set('conflict');
      this.errors.set(['A newer version exists. Your draft is preserved.']);
      return;
    }
    if (result !== 'saved') {
      this.errors.set(['Assessment not saved. Check permissions and input.']);
      return;
    }
    this.draft.set(structuredClone(this.selected()!));
    this.message.set('Saved in this exercise session only. No public risk information was published.');
    this.toasts.success('Saved in this exercise session.');
  }
}
