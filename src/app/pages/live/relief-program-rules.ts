import { reasonTexts } from '../../core/relief-reason-text';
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
import { RowOpen } from '../row-open';
import { SavedCard } from '../saved-card';
import { readProgramRules, type ProgramRuleSummary } from '../../core/relief-program-summary';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { BackLink } from '../back-link';
@Component({
  selector: 'app-live-relief-program-rules',
  imports: [BackLink, ManilaPipe, RouterLink, ReliefRuleEditor, Icon, ReliefTabs, RowOpen, SavedCard],
  template: `
    @if (canOpen()) {
      <app-relief-tabs active="requests" sub="rules" desc="What each relief program gives a family, and how often." />
    }

    @if (!key()) {
      <header class="rhead">
        <h2>Relief program rules</h2>
        <span class="lead">How much each family gets, and how often. Open a program to change it.</span>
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
    @if (!canView() || !enabled) {
      <p class="rnote" role="status">Program rules need Relief &amp; logistics access. Ask the Super Admin for it.</p>
    } @else {
      @if (model.busy() && !view()) {
        <p class="rhint" role="status">Reading the programs…</p>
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
          <h2>Your change to another program isn’t confirmed yet</h2>
          <p>Check it first, then come back to this one.</p>
          <a class="btn" [routerLink]="['/sakuna/relief-and-logistics/program-rules', model.pending()!.program_key]">Open that program</a>
        </section>
      }
      @if (!view() && model.pending() && !pendingElsewhere()) {
        <section class="rcard">
          <h2>We could not confirm your last rule change</h2>
          <p>Check whether it went through before changing anything else. Checking does not repeat it.</p>
          <details><summary>Reference for support</summary><code class="rmono">{{ model.pending()!.uuid }}</code></details>
          <div class="racts"><button type="button" class="btn" [disabled]="model.busy()" (click)="model.recover()">Check if it was saved</button></div>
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
                  <colgroup><col class="c1" /><col class="cg" /><col class="c2" /><col class="c3" /><col class="c4" /></colgroup>
                  <thead>
                    <tr>
                      <th scope="col">Program</th>
                      <th scope="col">What families get</th>
                      <th scope="col">You change it through</th>
                      <th scope="col">Can you change it?</th>
                      <th scope="col"><span class="sr-only">Open</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (row of listRows(); track row.program.key) {
                      <tr [appRowOpen]="row.can_open.allowed ? ['/sakuna/relief-and-logistics/program-rules', row.program.key] : null">
                        <th scope="row">{{ row.program.label }}</th>
                        <td class="gives"><div class="gv">
                          @switch (gives().get(row.program.key)?.state) {
                            @case ('published') {
                              <span class="pill tone-green">Gives relief</span>
                              @if (gives().get(row.program.key)!.cycleOpen === false) {
                                <span class="pill tone-gold">Cycle closed</span>
                              }
                              <span class="gl">{{ gives().get(row.program.key)!.summary }}</span>
                            }
                            @case ('none') {
                              <span class="none">Not set up for relief</span>
                            }
                            @default {
                              <span class="none">{{ row.can_open.allowed && gives().size === 0 ? 'Checking…' : '—' }}</span>
                            }
                          }
                          </div>
                        </td>
                        <td class="asg" [class.none]="!row.applicable_assignment">{{ assignment(row.applicable_assignment) }}</td>
                        <td>
                          <div class="rules">
                            @if (row.can_open.allowed) {
                              <span class="pill tone-green">Yes</span>
                            } @else {
                              <span class="pill tone-gold">Not open</span>
                              <span class="why" role="status">{{ reasons(row.can_open.reasons) }}</span>
                            }
                          </div>
                        </td>
                        <td class="act">
                          @if (row.can_open.allowed) {
                            <a class="btn" [routerLink]="['/sakuna/relief-and-logistics/program-rules', row.program.key]">Open</a>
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
          [impact]="impact()"
          (action)="dispatch($event)"
        />
        @if (model.context()?.history_complete === false) {
          <p class="notice">Some older history couldn’t be loaded.</p>
        }
      }
      @if (model.original(); as original) {
        <app-saved-card
          [title]="original.kind === 'publish' ? 'Rule published' : original.kind === 'revoke' ? 'Rule stopped' : 'Changes saved'"
          [sub]="
            original.kind === 'publish'
              ? 'Requests reviewed from now on follow this rule.'
              : original.kind === 'revoke'
                ? 'Requests for this program can’t be approved until a new rule is published.'
                : 'Families aren’t affected until you publish.'
          "
          [facts]="[{ label: 'Saved', value: (original.recorded_at | manila) ?? '' }]"
        >
          <a class="btn" routerLink="/sakuna/relief-and-logistics/program-rules">All programs</a>
          <a class="btn" routerLink="/sakuna/relief-and-logistics/needs">Back to Requests</a>
        </app-saved-card>
      }
    }
  `,
  styleUrl: '../relief-rule-editor.css',
  styles: [
    RELIEF_STYLES,
    `.tcard{padding:var(--s-3) 0;gap:0}
    table{min-width:56rem;table-layout:fixed}col.c1{width:22%}col.c2{width:10rem}col.c3{width:9rem}col.c4{width:6rem}th,td{padding:var(--s-3) var(--s-2);text-align:left;vertical-align:middle;font-size:var(--fs-sm);color:var(--text)}
    th:first-child,td:first-child{padding-left:var(--s-4)}th:last-child,td:last-child{padding-right:var(--s-4)}
    thead th{padding-top:0;font-size:var(--fs-xs);font-weight:500;color:var(--muted)}
    tbody tr{border-top:1px solid var(--line)}tbody th{font-weight:500;color:var(--ink);overflow-wrap:anywhere}
    td.none{color:var(--muted)}td.act{text-align:right;white-space:nowrap}td.act .rlink{min-height:0;height:auto;padding:0}
    .rules{display:flex;align-items:center;gap:var(--s-2);min-width:0}.rules .pill{flex:none}
    .rules{align-items:flex-start}.why{min-width:0;color:var(--muted);font-size:var(--fs-sm);overflow-wrap:anywhere}
    tbody tr[appRowOpen]{cursor:pointer}td.gives .gv{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s-1) var(--s-2)}td.gives .gl{color:var(--text)}td.gives .none{color:var(--muted)}tbody tr:hover{background:var(--paper)}td.act .btn{min-height:var(--ctl-sm)}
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
  /** What each program gives now, read from its rule (owner, 17 Dec 2026: which Tulong programs are relief). */
  readonly gives = signal<Map<string, ProgramRuleSummary>>(new Map());
  /** Programs that give relief first, then the rest in the server's order. */
  readonly listRows = computed(() => {
    const items = this.model.programs()?.items ?? [],
      g = this.gives(),
      rank = (key: string) => (g.get(key)?.state === 'published' ? 0 : 1);
    return [...items].sort((a, b) => rank(a.program.key) - rank(b.program.key));
  });
  private givesRead: AbortController | null = null;
  canOpen() {
    return (
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View')
    );
  }
  assignment(a: Assignment | null | undefined) {
    return !a ? 'None' : a.scope.kind === 'program' ? 'This program' : 'All of Tulong';
  }
  /** Relief plan B11 (18 Dec 2026): the server's reasons in plain words, chosen by their codes; the generic line when it gave none. */
  reasons(list: { code: string; detail?: string }[]) {
    if (!list.length) return 'Not open for rules with your current access.';
    return [
      ...new Set(
        list.map((r) => {
          // E2E1-04: an office missing from the directory is named, so staff know which one to add.
          const office = r.code === 'RULE_OFFICE_SOURCE_UNAVAILABLE' ? /"([^"]{1,120})"/.exec(r.detail ?? '')?.[1] : undefined;
          return office
            ? `This program's office, ${office}, is not in the office list. Ask the Super Admin to add it.`
            : reasonTexts([r])[0]!;
        }),
      ),
    ].join(' ');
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
    effect(() => {
      const page = this.model.programs(),
        listing = !this.key();
      untracked(() => {
        this.givesRead?.abort();
        if (!page || !listing) return;
        const controller = (this.givesRead = new AbortController()),
          open = page.items.filter((r) => r.can_open.allowed).map((r) => ({ key: r.program.key, label: r.program.label }));
        void readProgramRules(this.operations, open, controller.signal).then((list) => {
          if (!controller.signal.aborted) this.gives.set(new Map(list.map((r) => [r.key, r])));
        });
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.givesRead?.abort();
      this.model.destroy();
    });
  }
  refresh() {
    if (!this.canView() || !this.enabled) return;
    if (this.model.context() && !this.model.pending()) void this.model.refresh();
    else void this.model.initialize(this.access.current().id, this.key() || undefined);
  }
  /** Relief plan 4.2: the requests stopping the rule would affect. */
  readonly impact = signal<{ approved: number; released: number; under_review: number; waiting: number } | null>(null);
  private readonly operationsApi = inject(ReliefOperationsApi);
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
        this.impact.set(null);
        break;
      case 'impact':
        try {
          const n = await this.operationsApi.revokeImpact(this.key());
          this.impact.set({ approved: n.approved, released: n.released, under_review: n.under_review, waiting: n.waiting });
        } catch {
          this.impact.set(null);
        }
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
