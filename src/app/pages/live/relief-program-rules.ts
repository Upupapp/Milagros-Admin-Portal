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
import { ReliefRuleEditor } from '../relief-rule-editor';
import type { RuleEditorIntent } from '../relief-rule-editor';
import type { Assignment } from '../../core/relief-intake-types';
import { Icon } from '../../core/ui';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { BackLink } from '../back-link';
@Component({
  selector: 'app-live-relief-program-rules',
  imports: [BackLink, ManilaPipe, RouterLink, ReliefRuleEditor, Icon, ReliefTabs],
  template: `
    @if (!key()) {
      <header class="rhead">
        <h1>Relief program rules</h1>
        <span class="lead">Open a program to set its rules.</span>
        <span class="sp"></span>
        @if (canView() && enabled && model.programs()?.items?.length !== 0) {
          <button type="button" class="btn rbtn" [disabled]="model.busy()" (click)="refresh()"><app-icon name="rotate" [size]="16" />Refresh programs</button>
        }
      </header>
    } @else {
      <header class="rhead">
        <a class="rlink" appBackLink="/sakuna/relief-and-logistics/program-rules" #bk="back"><app-icon name="back" [size]="14" />{{ bk.label('All programs') }}</a>
      </header>
    }
    @if (canOpen()) {
      <app-relief-tabs active="requests" sub="rules" [row]="true" [menu]="true" />
    }
    @if (!canView() || !enabled) {
      <p class="rnote" role="status">Viewing program settings requires current relief access on the live system.</p>
    } @else {
      @if (model.busy() && !view()) {
        <p class="rhint" role="status">Checking accessible program configuration…</p>
      }
      @if (model.error() && !view()) {
        <div class="rnote bad racts" role="alert">
          <span>{{ model.error() }}</span><span class="sp"></span
          ><button type="button" class="btn" [disabled]="model.busy()" (click)="refresh()">Refresh current access</button>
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
          <h2>Another program action is unconfirmed</h2>
          <p>Resolve that original action before another rule change.</p>
          <a class="rlink" [routerLink]="['/sakuna/relief-and-logistics/program-rules', model.pending()!.program_key]">Open pending program</a>
        </section>
      }
      @if (!view() && model.pending() && !pendingElsewhere()) {
        <section class="rcard">
          <h2>Rule change result unconfirmed</h2>
          <p>Private settings are unavailable. This original reference remains pending and blocks another write.</p>
          <code class="rmono">{{ model.pending()!.uuid }}</code>
          <div class="racts"><button type="button" class="btn" [disabled]="model.busy()" (click)="model.recover()">Check original rule result</button></div>
        </section>
      }
      @if (!key()) {
        @if (model.programs(); as page) {
          @if (page.items.length) {
            <section class="rcard tcard" aria-label="Programs">
              <div class="scroll-x" tabindex="0" aria-label="Relief programs">
                <table>
                  <caption class="sr-only">
                    Relief programs
                  </caption>
                  <colgroup><col class="c1" /><col class="c2" /><col /><col class="c4" /></colgroup>
                  <thead>
                    <tr>
                      <th scope="col">Program</th>
                      <th scope="col">Your assignment</th>
                      <th scope="col">Rules</th>
                      <th scope="col"><span class="sr-only">Action</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (row of page.items; track row.program.key) {
                      <tr>
                        <th scope="row">{{ row.program.label }}</th>
                        <td [class.none]="!row.applicable_assignment">{{ assignment(row.applicable_assignment) }}</td>
                        <td>
                          <div class="rules" [class.open]="shown() === row.program.key">
                            @if (row.can_open.allowed) {
                              <span class="pill tone-green">Open to you</span>
                            } @else {
                              <span class="pill tone-gold">Not open</span>
                              <span class="why" role="status">{{ reasons(row.can_open.reasons) }}</span>
                            }
                          </div>
                        </td>
                        <td class="act">
                          @if (row.can_open.allowed) {
                            <a class="rlink" [routerLink]="['/sakuna/relief-and-logistics/program-rules', row.program.key]"
                              ><app-icon name="chevron" [size]="14" />Configure rules</a>
                          } @else {
                            <button
                              type="button"
                              class="rlink"
                              [attr.aria-expanded]="shown() === row.program.key"
                              (click)="shown.set(shown() === row.program.key ? '' : row.program.key)"
                            >
                              <app-icon name="info" [size]="14" />{{ shown() === row.program.key ? 'Less' : 'Details' }}
                            </button>
                          }
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              <div class="racts rfoot">
                <span class="rhint">Checked {{ page.server_time | manila }}</span>
                <span class="sp"></span>
                @if (page.next_cursor) {
                  <button type="button" class="btn" [disabled]="model.busy()" (click)="model.next()">Next program page</button>
                }
              </div>
            </section>
          } @else {
            <section class="rcard emptyrow">
              <app-icon name="info" [size]="18" />
              <div>
                <h2>No programs are open to you yet</h2>
                <p class="rhint">Programs show here once you hold a program or Tulong assignment.</p>
              </div>
              <span class="sp"></span>
              <button type="button" class="btn rbtn" [disabled]="model.busy()" (click)="refresh()"><app-icon name="rotate" [size]="16" />Refresh programs</button>
            </section>
          }
        }
      }
      @if (view(); as context) {
        <app-relief-rule-editor
          [context]="context"
          [busy]="model.busy()"
          [error]="model.error()"
          [uncertain]="model.pending()?.uuid ?? ''"
          [conflict]="model.conflict() || model.storageError()"
          (action)="dispatch($event)"
        />
        @if (model.context()?.history_complete === false) {
          <p class="notice">The loaded accountability history is incomplete. Missing entries are not inferred.</p>
        }
      }
      @if (model.original(); as original) {
        <section class="rcard">
          <h2>Original recorded rule change</h2>
          <p>{{ original.kind }} recorded {{ original.recorded_at | manila: 'exact' }} · record version {{ original.record_version }}.</p>
          <p>This is the result of the original action. Current rules above are a separate authorized read.</p>
          <details>
            <summary>Recorded action reference</summary>
            <code class="rmono">{{ original.client_uuid }}</code>
          </details>
        </section>
      }
    }
  `,
  styleUrl: '../relief-rule-editor.css',
  styles: [
    RELIEF_STYLES,
    `.tcard{padding:var(--s-3) 0;gap:0}
    table{min-width:44rem;table-layout:fixed}col.c1{width:30%}col.c2{width:9.5rem}col.c4{width:10rem}th,td{padding:var(--s-3) var(--s-2);text-align:left;vertical-align:middle;font-size:var(--fs-sm);color:var(--text)}
    th:first-child,td:first-child{padding-left:var(--s-4)}th:last-child,td:last-child{padding-right:var(--s-4)}
    thead th{padding-top:0;font-size:var(--fs-xs);font-weight:500;color:var(--muted)}
    tbody tr{border-top:1px solid var(--line)}tbody th{font-weight:500;color:var(--ink);overflow-wrap:anywhere}
    td.none{color:var(--muted)}td.act{text-align:right;white-space:nowrap}td.act .rlink{min-height:0;height:auto;padding:0}
    .rules{display:flex;align-items:center;gap:var(--s-2);min-width:0}.rules .pill{flex:none}
    .why{min-width:0;color:var(--muted);font-size:var(--fs-sm);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .rules.open{align-items:flex-start}.rules.open .why{white-space:normal;overflow-wrap:anywhere}
    .tcard .rfoot{padding:var(--s-3) var(--s-4) 0}
    .emptyrow{flex-direction:row;align-items:center;gap:var(--s-3);color:var(--muted)}.emptyrow h2{font-size:var(--fs-md)}
    .emptyrow>div{display:flex;flex-direction:column;gap:var(--s-0)}.emptyrow .sp{flex:1 1 auto}`,
  ],
})
export class ReliefProgramRulesPage {
  readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap);
  readonly key = computed(() => this.params()?.get('programKey') ?? '');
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
  readonly model = new ReliefRuleModel(
    inject(ReliefOperationsApi),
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
  /** The program whose full reason is open (the "Details" of a program that is not open to the person). */
  readonly shown = signal('');
  canOpen() {
    return (
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View')
    );
  }
  assignment(a: Assignment | null | undefined) {
    return !a ? 'None' : a.scope.kind === 'program' ? 'This program' : 'All of Tulong';
  }
  /** The server's reasons, in its words; the generic line when it gave none. */
  reasons(list: { detail: string }[]) {
    return list.length ? list.map((r) => r.detail).join(' ') : 'Not open for rules with your current access.';
  }
  readonly pendingElsewhere = computed(() => !!this.model.pending() && this.model.pending()!.program_key !== this.key());
  @ViewChild(ReliefRuleEditor) private editor?: ReliefRuleEditor;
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
  async dispatch(intent: RuleEditorIntent) {
    if (!this.canView() || !this.enabled || this.pendingElsewhere()) return;
    switch (intent.kind) {
      case 'save': {
        if (await this.model.save(ruleDraftToForm(intent.draft), intent.expected_version, intent.expected_material_version)) {
          const view = this.view();
          if (view) this.editor?.acknowledgeSave(view);
        }
        break;
      }
      case 'publish':
        await this.model.publish(intent.expected_version, intent.expected_material_version, intent.reviewed_material_hash);
        break;
      case 'revoke':
        await this.model.revoke(intent.reason, intent.expected_version);
        break;
      case 'recover':
        await this.model.recover();
        break;
      case 'compare':
      case 'refresh':
        this.refresh();
    }
  }
}
