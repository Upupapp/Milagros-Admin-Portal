import { Component, DestroyRef, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
import { ManilaPipe } from '../../core/dates';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { ReliefRuleModel } from '../../core/relief-rule-model';
import { projectRules } from '../../core/relief-operation-projections';
import { ruleDraftToForm } from '../../core/relief-rule-form';
import { typedWork } from '../../core/typed-work';
import { ReliefRuleEditor } from '../relief-rule-editor';
import type { RuleEditorIntent } from '../relief-rule-editor';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { SavedCard } from '../saved-card';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { BackLink } from '../back-link';
import { NotHere } from '../not-here';
/**
 * A relief program's allowance: how much each family gets, and how often (ReliefRuleEditor). Owner, 22 Dec 2026: the
 * Programs tab is gone; the allowances are seen on Operations and changed from an operation's page (What families get ›
 * Change, Add a program), so this page sits under the Operations tab and its way back leads there. The old list address
 * opens Operations (app.routes.ts).
 */
@Component({
  selector: 'app-live-relief-program-rules',
  imports: [BackLink, ManilaPipe, RouterLink, ReliefRuleEditor, Icon, ReliefTabs, SavedCard, NotHere],
  template: `
    @if (canOpen()) {
      <app-relief-tabs scope="none" active="operations" desc="What each family gets from a program, and how often." />
    }
    <header class="rhead">
      <a class="rlink" appBackLink="/sakuna/relief-and-logistics/operations" #bk="back"><app-icon name="back" [size]="14" />{{ bk.label('Operations') }}</a>
    </header>
    @if (!canView() || !enabled) {
      <p class="rnote" role="status">This page needs Relief &amp; logistics access. Ask the Super Admin for it.</p>
    } @else {
      @if (model.busy() && !view()) {
        <p class="rhint" role="status">Reading the allowance…</p>
      }
      <!-- Matrix G (24 Dec 2026): a program link that leads nowhere gets the way back, not a Try again that can't help. -->
      @if (model.gone() && !view()) {
        <app-not-here what="relief program" why="It is not published, it was archived, or the link may be wrong." to="/sakuna/relief-and-logistics/operations" label="Back to Operations" />
      } @else if (model.error() && !view()) {
        <div class="rnote bad racts" role="alert">
          <span>{{ model.error() }}</span><span class="sp"></span
          ><button type="button" class="btn" [disabled]="model.busy()" (click)="refresh()">Try again</button>
        </div>
      }
      @if (model.storageError()) {
        <p class="rnote bad" role="alert">
          This browser could not read or save the backup of your unfinished work, so saving is paused to avoid recording anything twice. Make sure this browser
          allows site storage. If this message stays, keep this tab open and contact your coordinator.
        </p>
      }
      @if (pendingElsewhere()) {
        <section class="rcard">
          <h2>Your change to another program isn’t confirmed yet</h2>
          <p>Check it first, then come back to this one.</p>
          <a class="btn" [routerLink]="['/sakuna/relief-and-logistics/program-rules', model.pending()!.program_key]">Open that program</a>
        </section>
      }
      @if (!view() && model.pending() && !pendingElsewhere()) {
        <section class="rcard">
          <h2>We could not confirm your last allowance change</h2>
          <p>Check whether it went through before changing anything else. Checking does not repeat it.</p>
          <details><summary>Reference for support</summary><code class="rmono">{{ model.pending()!.uuid }}</code></details>
          <div class="racts"><button type="button" class="btn" [disabled]="model.busy()" (click)="dispatch({ kind: 'recover' })">Check if it was saved</button></div>
        </section>
      }
      @if (view(); as context) {
        <app-relief-rule-editor
          [context]="context"
          [busy]="model.busy()"
          [error]="model.error()"
          [blocked]="pendingElsewhere()"
          [uncertain]="pendingElsewhere() ? '' : (model.pending()?.uuid ?? '')"
          [conflict]="model.conflict() || model.storageError()"
          [impact]="impact()"
          [impactFailed]="impactFailed()"
          [operation]="operationParam"
          (action)="dispatch($event)"
        />
        @if (model.context()?.history_complete === false) {
          <p class="notice">Some older history couldn’t be loaded.</p>
        }
      }
      @if (model.original(); as original) {
        <app-saved-card
          [title]="original.kind === 'publish' ? 'Allowance published' : original.kind === 'revoke' ? 'Allowance stopped' : 'Changes saved'"
          [sub]="
            original.kind === 'publish'
              ? 'Requests reviewed from now on follow this allowance.'
              : original.kind === 'revoke'
                ? 'Requests for this program can’t be approved until a new allowance is published.'
                : 'Families aren’t affected until you publish.'
          "
          [facts]="[{ label: 'Saved', value: (original.recorded_at | manila) ?? '' }]"
        >
          @if (operationId(); as op) {
            <a class="btn" [routerLink]="['/sakuna/relief-and-logistics/operations', op]">Open its operation</a>
          } @else {
            <a class="btn" routerLink="/sakuna/relief-and-logistics/operations">Go to Operations</a>
          }
          <a class="btn" routerLink="/sakuna/relief-and-logistics/needs">Go to Requests</a>
        </app-saved-card>
      }
    }
  `,
  styleUrl: '../relief-rule-editor.css',
  styles: [RELIEF_STYLES],
})
export class ReliefProgramRulesPage {
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap);
  readonly key = computed(() => this.params()?.get('programKey') ?? '');
  /** Matrix S S7.13: the operation this allowance was opened for (an operation's Add a program), chosen in it once. */
  readonly operationParam = this.route.snapshot?.queryParamMap?.get('operation') ?? '';
  readonly enabled = this.config.mode === 'api' && !!this.config.baseUrl;
  readonly actual = computed(
    () => !!this.access.signedIn() && this.access.signedIn()?.id === this.access.current().id && !this.access.viewingAs(),
  );
  readonly canView = computed(
    () =>
      this.actual() &&
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  private readonly operations = inject(ReliefOperationsApi);
  readonly model = new ReliefRuleModel(
    this.operations,
    {
      getItem: (k) => sessionStorage.getItem(k),
      setItem: (k, v) => sessionStorage.setItem(k, v),
      removeItem: (k) => sessionStorage.removeItem(k),
    },
    this.config.baseUrl ?? 'unconfigured',
  );
  readonly view = computed(() => {
    const c = this.model.context();
    return c ? projectRules(c, this.access.current().name) : null;
  });
  /** The operation the allowance names after a save or publish, for the way back to it. */
  readonly operationId = computed(() => {
    const head = this.model.context()?.head;
    return head?.active?.material.cycle_id ?? '';
  });
  canOpen() {
    return (
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View')
    );
  }
  readonly pendingElsewhere = computed(() => !!this.model.pending() && this.model.pending()!.program_key !== this.key());
  @ViewChild(ReliefRuleEditor) private editor?: ReliefRuleEditor;
  /** Review of the leave questions (25 Dec 2026): a changed allowance, or a typed reason to stop it, isn't lost unasked. */
  readonly typed = typedWork({
    read: () => ({ draft: this.editor?.draft() ?? null, stop: this.editor?.revokeReason().trim() ?? '' }),
    saved: () => !this.editor?.dirty() && !this.editor?.revokeReason().trim(),
    ask: 'Your changes to this allowance aren’t saved. Leave this page and discard them?',
  });
  constructor() {
    effect(() => {
      const allowed = this.canView(),
        key = this.key(),
        binding = JSON.stringify([this.access.signedIn(), this.access.current(), this.access.viewingAs(), this.access.scopeFilter()]);
      untracked(() => {
        void binding;
        this.model.destroy();
        if (allowed && this.enabled) void this.model.initialize(this.access.current().id, key || undefined);
      });
    });
    inject(DestroyRef).onDestroy(() => this.model.destroy());
  }
  refresh() {
    if (!this.canView() || !this.enabled) return;
    if (this.model.context() && !this.model.pending()) void this.model.refresh();
    else void this.model.initialize(this.access.current().id, this.key() || undefined);
  }
  /** Relief plan 4.2: the requests stopping the rule would affect. */
  readonly impact = signal<{ approved: number; released: number; under_review: number; waiting: number } | null>(null);
  protected readonly impactFailed = signal(false);
  private readonly operationsApi = inject(ReliefOperationsApi);
  async dispatch(intent: RuleEditorIntent) {
    if (!this.canView() || !this.enabled) return;
    // Another program's change waits to be checked: only saving stops. Before 26 Dec 2026 Refresh did nothing then either.
    if (this.pendingElsewhere() && !['impact', 'compare', 'refresh'].includes(intent.kind)) return;
    switch (intent.kind) {
      case 'save': {
        if (await this.model.save(ruleDraftToForm(intent.draft), intent.expected_version, intent.expected_material_version)) {
          const view = this.view();
          if (view) this.editor?.acknowledgeSave(view);
          this.toasts.success('Allowance changes saved. Publish them to use them.');
        }
        break;
      }
      case 'publish':
        if (await this.model.publish(intent.expected_version, intent.expected_material_version, intent.reviewed_material_hash))
          this.toasts.success('Allowance published. Requests reviewed from now on follow it.');
        break;
      case 'revoke':
        if (await this.model.revoke(intent.reason, intent.expected_version))
          this.toasts.success('Allowance stopped. No request for this program can be approved until a new one is published.');
        this.impact.set(null);
        break;
      case 'impact':
        this.impactFailed.set(false);
        try {
          const n = await this.operationsApi.revokeImpact(this.key());
          this.impact.set({ approved: n.approved, released: n.released, under_review: n.under_review, waiting: n.waiting });
        } catch {
          this.impact.set(null);
          this.impactFailed.set(true);
        }
        break;
      case 'recover':
        if (await this.model.recover()) {
          // Only a saved draft is what the form holds. After a stop the form reads the allowance anew, with its reason taken
          // out: before, leaving asked about changes that "aren't saved" (30 Dec 2026).
          const view = this.view();
          if (view && this.model.original()?.kind === 'save_draft') this.editor?.acknowledgeSave(view);
          this.impact.set(null);
          this.toasts.success('It was saved. Nothing was saved twice.');
        }
        break;
      case 'compare':
      case 'refresh':
        this.refresh();
    }
  }
}
