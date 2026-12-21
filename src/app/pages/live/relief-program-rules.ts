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
      <app-relief-tabs active="rules" sub="rules" desc="What each relief program gives a family, and how often.">
        <!-- Ella's relief redesign (21 Dec 2026): programs are Tulong programs; a new one is added there as a draft. -->
        @if (canAddProgram()) {
          <a inBanner class="btn light" routerLink="/tulong/programs"><app-icon name="plus" [size]="16" />New program</a>
        }
      </app-relief-tabs>
    }

    @if (!key()) {
      <header class="rhead">
        <h2>Programs &amp; allowances</h2>
        <span class="lead">How much each family gets, and how often (the allowance). Open a program to change it.</span>
        <span class="sp"></span>
        @if (canView() && enabled && reliefRows().length) {
          <button type="button" class="btn rbtn" [disabled]="model.busy()" (click)="refresh()"><app-icon name="rotate" [size]="16" />Refresh programs</button>
        }
      </header>
    } @else {
      <header class="rhead">
        <a class="rlink" appBackLink="/sakuna/relief-and-logistics/program-rules" #bk="back"><app-icon name="back" [size]="14" />{{ bk.label('All programs') }}</a>
      </header>
    }
    @if (!canView() || !enabled) {
      <p class="rnote" role="status">Programs &amp; allowances need Relief &amp; logistics access. Ask the Super Admin for it.</p>
    } @else {
      @if (model.busy() && !view()) {
        <p class="rhint" role="status">Reading the programs…</p>
      }
      @if (model.error() && !view()) {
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
          <div class="racts"><button type="button" class="btn" [disabled]="model.busy()" (click)="model.recover()">Check if it was saved</button></div>
        </section>
      }
      @if (!key()) {
        @if (model.programs(); as page) {
          @if (!givesReady() && page.items.length) {
            <p class="rhint" role="status">Reading the programs…</p>
          } @else if (reliefRows().length) {
            <section class="rcard tcard" aria-label="Relief programs">
              <div class="scroll-x" tabindex="0" aria-label="Relief programs">
                <table>
                  <caption class="sr-only">
                    Relief programs
                  </caption>
                  <colgroup><col class="c1" /><col class="cg" /><col class="c4" /></colgroup>
                  <thead>
                    <tr>
                      <th scope="col">Program</th>
                      <th scope="col">What families get</th>
                      <th scope="col"><span class="sr-only">Open</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (row of reliefRows(); track row.program.key) {
                      <tr [appRowOpen]="['/sakuna/relief-and-logistics/program-rules', row.program.key]">
                        <th scope="row">{{ row.program.label }}</th>
                        <td class="gives"><div class="gv">
                          @switch (gives().get(row.program.key)?.state) {
                            @case ('published') {
                              @if (gives().get(row.program.key)!.cycleOpen === false) {
                                <span class="pill tone-gold">Operation closed</span>
                              }
                              <span class="gl">{{ gives().get(row.program.key)!.summary }}</span>
                            }
                            @default {
                              <span class="pill tone-gold">Not published</span>
                              <span class="none">Families get nothing from it until its allowance is published.</span>
                            }
                          }
                          </div>
                        </td>
                        <td class="act">
                          <a class="btn" [routerLink]="['/sakuna/relief-and-logistics/program-rules', row.program.key]">Open</a>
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
                  <button type="button" class="btn" [disabled]="model.busy()" (click)="model.next()">Show more programs</button>
                }
              </div>
            </section>
          } @else {
            <section class="rcard emptyrow">
              <app-icon name="info" [size]="18" />
              <div>
                <h2>No relief program is open to you yet</h2>
                <p class="rhint">A relief program shows here once it has an allowance and you have access to it. Ask the Super Admin.</p>
              </div>
              <span class="sp"></span>
              <button type="button" class="btn rbtn" [disabled]="model.busy()" (click)="refresh()"><app-icon name="rotate" [size]="16" />Refresh programs</button>
            </section>
          }
          @if (givesReady() && otherRows().length) {
            <details class="rcard other">
              <summary>Give relief from another program</summary>
              <p class="rhint">Relief requests use the programs above. Open another program only to give it an allowance.</p>
              <ul>
                @for (row of otherRows(); track row.program.key) {
                  <li><a [routerLink]="['/sakuna/relief-and-logistics/program-rules', row.program.key]">{{ row.program.label }}</a></li>
                }
              </ul>
            </details>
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
          [impactFailed]="impactFailed()"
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
          <a class="btn" routerLink="/sakuna/relief-and-logistics/program-rules">All programs</a>
          <a class="btn" routerLink="/sakuna/relief-and-logistics/needs">Go to Requests</a>
        </app-saved-card>
      }
    }
  `,
  styleUrl: '../relief-rule-editor.css',
  styles: [
    RELIEF_STYLES,
    `.tcard{padding:var(--s-3) 0;gap:0}
    table{min-width:40rem;table-layout:fixed}col.c1{width:30%}col.c4{width:6rem}th,td{padding:var(--s-3) var(--s-2);text-align:left;vertical-align:middle;font-size:var(--fs-sm);color:var(--text)}
    th:first-child,td:first-child{padding-left:var(--s-4)}th:last-child,td:last-child{padding-right:var(--s-4)}
    thead th{padding-top:0;font-size:var(--fs-xs);font-weight:500;color:var(--muted)}
    tbody tr{border-top:1px solid var(--line)}tbody th{font-weight:500;color:var(--ink);overflow-wrap:anywhere}
    td.none{color:var(--muted)}td.act{text-align:right;white-space:nowrap}td.act .rlink{min-height:0;height:auto;padding:0}
    .rules{display:flex;align-items:center;gap:var(--s-2);min-width:0}.rules .pill{flex:none}
    .rules{align-items:flex-start}.why{min-width:0;color:var(--muted);font-size:var(--fs-sm);overflow-wrap:anywhere}
    tbody tr[appRowOpen]{cursor:pointer}td.gives .gv{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s-1) var(--s-2)}td.gives .gl{color:var(--text)}td.gives .none{color:var(--muted)}tbody tr:hover{background:var(--paper)}td.act .btn{min-height:var(--ctl-sm)}
    .tcard .rfoot{padding:var(--s-3) var(--s-4) 0}
    .emptyrow{flex-direction:row;align-items:center;gap:var(--s-3);color:var(--muted)}.emptyrow h2{font-size:var(--fs-md)}
    .emptyrow>div{display:flex;flex-direction:column;gap:var(--s-0)}.emptyrow .sp{flex:1 1 auto}
    .other{gap:var(--s-2)}.other summary{cursor:pointer;font-weight:500;color:var(--ink)}.other ul{margin:0;padding:0;list-style:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(16rem,1fr));gap:var(--s-1) var(--s-4)}.other a{font-size:var(--fs-sm)}`,
  ],
})
export class ReliefProgramRulesPage {
  /** New program opens Tulong › Programs, where programs are added; shown only to someone who can open it. */
  protected readonly canAddProgram = computed(() => canOpenSub(this.access.current(), 'tulong', 'programs'));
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
  /** True once each program's rule has been read (or there was nothing to read). */
  readonly givesReady = signal(false);
  /** Only relief programs (owner, 19 Dec 2026): those with a relief rule, published first. Other Tulong programs stay in Tulong. */
  readonly reliefRows = computed(() => {
    const g = this.gives(),
      rank = (key: string) => (g.get(key)?.state === 'published' ? 0 : 1);
    return (this.model.programs()?.items ?? [])
      .filter((r) => r.can_open.allowed && g.get(r.program.key)?.hasRule)
      .sort((a, b) => rank(a.program.key) - rank(b.program.key));
  });
  /** Programs this person may give a relief rule to that have none yet, behind "Give relief from another program". */
  readonly otherRows = computed(() => {
    const g = this.gives();
    return (this.model.programs()?.items ?? []).filter(
      (r) => r.can_open.allowed && g.get(r.program.key)?.state === 'none' && !g.get(r.program.key)?.hasRule,
    );
  });
  private givesRead: AbortController | null = null;
  canOpen() {
    return (
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View')
    );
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
        this.givesReady.set(false);
        if (!page || !listing) return;
        const controller = (this.givesRead = new AbortController()),
          open = page.items.filter((r) => r.can_open.allowed).map((r) => ({ key: r.program.key, label: r.program.label }));
        void readProgramRules(this.operations, open, controller.signal).then((list) => {
          if (controller.signal.aborted) return;
          this.gives.set(new Map(list.map((r) => [r.key, r])));
          this.givesReady.set(true);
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
  protected readonly impactFailed = signal(false);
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
        await this.model.recover();
        break;
      case 'compare':
      case 'refresh':
        this.refresh();
    }
  }
}
