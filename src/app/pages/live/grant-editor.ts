import { Component, ElementRef, Injector, afterNextRender, computed, inject, input, model, signal } from '@angular/core';
import { AccessService, type TabGrant } from '../../core/access';
import type { PermissionCatalog } from '../../core/admin-permissions-api';
import { displayLabel } from '../../core/display-text';
import {
  AccessGap,
  AccessPage,
  AccessRow,
  AccessSection,
  PageAction,
  accessGaps,
  accessParts,
  accessSections,
  actionName,
  allRows,
  hasPage,
  itemName,
  pagesGiven,
  pagesText,
  partText,
  rowsGiven,
} from '../../core/page-actions';
import { GrantDraft, permissionDiff, setAction, setActions, setPage, setSection, staysWithin } from '../../core/permission-draft';
import { Icon } from '../../core/ui';
import { TableSearch } from '../board/table-tools';

/** One section as it stands now: what is given of it, and what the search leaves of it. */
interface SectionView {
  s: AccessSection;
  /** At least one of its pages is ticked. */
  given: boolean;
  count: string;
  names: string;
  gaps: AccessGap[];
  open: boolean;
  /** Its pages fold: too many actions to show them all at once (Sakuna). */
  folds: boolean;
  pages: readonly AccessPage[];
  rows: AccessSection['rows'];
}

/**
 * What someone can open and do, as tick boxes (owner, 18 Dec 2026: one shared editor). Used for a person (their page in
 * Admin users) and for a role (Roles), so both look and work the same. It edits the draft only; the page around it
 * reviews and saves.
 *
 * Owner's polish, 26 Dec 2026: one row per page, by the side menu's names and order, and under it only the actions that
 * work there (core/page-actions.ts). The tick of a page is its View. What was unticked by mistake comes back as it was.
 */
@Component({
  selector: 'app-grant-editor',
  imports: [Icon, TableSearch],
  template: `
    @if (look()) {
      @for (g of clusters(); track g.name) {
        @if (anyGiven(g.views)) {
          <div class="acc">
            <p class="cl">{{ g.name }}</p>
            @for (v of g.views; track v.s.key) {
              @if (v.given) {
                <section class="sec seen" [attr.aria-label]="v.s.label">
                  <h3>{{ v.s.label }}</h3>
                  <dl>
                    @for (p of partsOf(v.s); track p.name) { <div><dt>{{ p.name }}</dt><dd>{{ p.actions }}</dd></div> }
                  </dl>
                  @if (limited() && v.s.wholeTown) { <p class="town">{{ townText() }}</p> }
                </section>
              }
            }
          </div>
        }
      }
      @if (!anything()) { <p class="none">{{ nothingText() }}</p> }
    } @else {
      <div class="top">
        <p class="lead">Tick the pages {{ subject() }} can see, and under each page what {{ subject() }} can do there.</p>
        <app-table-search placeholder="Find a page or an action" label="Find a page or an action" [(value)]="find" />
      </div>
      @if (!anything() && hadPages()) { <p class="gap" role="status">{{ nothingText() }}</p> }
      <p class="sr-only" role="status">{{ foundText() }}</p>
      <!-- Owner, 18 Dec 2026 ("too much white space"): sections open in place, one at a time, instead of a side list. -->
      @if (clusters().length) {
        <div class="acc" role="list" aria-label="Sections">
          @for (g of clusters(); track g.name) {
            <p class="cl" role="presentation">{{ g.name }}</p>
            @for (v of g.views; track v.s.key) {
              <div class="sec" role="listitem" [class.on]="v.open" [class.has]="v.given">
                <button type="button" class="pick" [attr.aria-expanded]="v.open" [attr.aria-controls]="v.open ? 'grant-' + v.s.key : null" (click)="toggle(v.s.key)">
                  <span class="mk" aria-hidden="true">@if (v.given) { <app-icon name="tick" [size]="16" /> }</span>
                  <span class="nm">{{ v.s.label }}</span>
                  <span class="what">{{ v.names }}</span>
                  @if (v.gaps.length) { <span class="pill plain tone-gold">Not complete</span> }
                  <small>{{ v.count }}</small>
                  <app-icon class="ar" name="down" [size]="16" />
                </button>
                @if (v.open) {
                  <section [id]="'grant-' + v.s.key" class="body" tabindex="-1" [attr.aria-label]="v.s.label + ' pages'">
                    @if (limited() && v.s.wholeTown) { <p class="town">{{ townText() }}</p> }
                    @for (gap of v.gaps; track gap.kind) {
                      <p class="gap">
                        <span>{{ gap.text }}</span>
                        <button type="button" class="btn small" [disabled]="fixOff(v.s, gap)" (click)="fix(v.s, gap)">{{ fixText(v.s, gap) }}</button>
                      </p>
                    }
                    <fieldset [disabled]="locked()" [class.tiles]="tiles(v.s)">
                      <legend class="sr-only">Pages of {{ v.s.label }}</legend>
                      @for (p of v.pages; track p.slug) {
                        <div class="pg" role="group" [attr.aria-label]="p.name" [attr.data-page]="v.s.key + '/' + p.slug">
                          <div class="ph">
                            <label class="tk">
                              <input type="checkbox" [attr.aria-label]="p.name" [checked]="has(v.s, p)" [disabled]="pageOff(v.s, p)" (change)="tickPage(v, p)" />
                              <span class="tx">
                                <span class="n">{{ p.name }} @if (p.also) { <small class="also">also called {{ p.also }} </small> }@if (pageMark(v.s, p); as m) { <small class="mark">{{ m }}</small> }</span>
                                @if (p.what) { <small>{{ p.what }}</small> }
                              </span>
                            </label>
                            @if (p.actions.length && v.folds && !words().length) {
                              <button type="button" class="see" [attr.aria-expanded]="shows(v, p)" [attr.aria-controls]="shows(v, p) ? 'grant-' + v.s.key + '-' + p.slug : null" [attr.aria-label]="'What ' + subject() + ' can do on ' + p.name + ': ' + saidOf(v.s, p)" (click)="flip(v.s, p)">{{ saidOf(v.s, p) }}<app-icon class="ar" name="down" [size]="16" /></button>
                            } @else if (p.item && !p.actions.length) { <small class="only">View only</small> }
                          </div>
                          @if (p.actions.length && shows(v, p)) {
                            <div class="acts" [id]="'grant-' + v.s.key + '-' + p.slug">
                              @for (a of p.actions; track a.key) {
                                <label class="tk" [class.hit]="found(a)">
                                  <input type="checkbox" [attr.aria-label]="p.name + ': ' + a.name" [checked]="does(v.s, p.item!, a.key)" [disabled]="actionOff(v.s, p.item!, a.key)" (change)="tickAction(v.s, p, a)" />
                                  <span class="tx">
                                    <span class="n">{{ a.name }} @if (actionMark(v.s, p, a.key); as m) { <small class="mark">{{ m }}</small> }</span>
                                    @if (a.what) { <small>{{ a.what }}</small> }
                                  </span>
                                </label>
                              }
                              @if (v.s.key === 'access' && p.item === 'Permissions' && !passesRights() && !locked()) { <p class="hint">Only the Super Admin gives someone Grant or Revoke here.</p> }
                            </div>
                          }
                          @if (along()?.at === v.s.key + '/' + p.slug) { <p class="with" role="status">{{ along()!.text }}</p> }
                        </div>
                      }
                    </fieldset>
                    @if (v.rows.length) {
                      <fieldset class="rows" [disabled]="locked()">
                        <legend>{{ v.s.rowWord === 'program' ? 'Programs' : 'Documents' }}</legend>
                        <p class="leg">@for (a of v.s.rowActions; track a.key) { <span><b>{{ a.name }}:</b> {{ a.what }}</span> }</p>
                        @for (g of v.rows; track g.group) {
                          <div class="grp" role="group" [attr.aria-label]="g.group">
                            <div class="rw head">
                              <span class="n">{{ g.group }} @if (g.items.length > 1 && !words().length) { <small>all {{ g.items.length }} at once</small> }</span>
                              @if (g.items.length > 1 && !words().length) {
                                <span class="tks">
                                  @for (a of v.s.rowActions; track a.key) {
                                    <label class="tk"><input type="checkbox" [attr.aria-label]="'All ' + g.items.length + ' of ' + g.group + ': ' + a.name" [checked]="allDo(v.s, g.items, a.key)" [indeterminate]="someDo(v.s, g.items, a.key)" [disabled]="groupOff(v.s, g.items, a.key)" (change)="tickGroup(v.s, g.items, a.key)" />{{ a.name }}</label>
                                  }
                                </span>
                              }
                            </div>
                            @for (i of g.items; track i.key) {
                              <div class="rw">
                                <span class="n">{{ i.name }} @if (rowMark(v.s, i.key); as m) { <small class="mark">{{ m }}</small> }</span>
                                <span class="tks">
                                  @for (a of v.s.rowActions; track a.key) {
                                    <label class="tk"><input type="checkbox" [attr.aria-label]="i.name + ': ' + a.name" [checked]="does(v.s, i.key, a.key)" [disabled]="actionOff(v.s, i.key, a.key)" (change)="tickRow(v.s, i.key, a.key)" />{{ a.name }}</label>
                                  }
                                </span>
                              </div>
                            }
                          </div>
                        }
                      </fieldset>
                    }
                    @if ((v.given || back()[v.s.key]) && !words().length && (v.s.pages.length > 1 || v.s.rows.length)) {
                      <button type="button" class="btn small all" [disabled]="allOff(v)" (click)="flipAll(v)">{{ v.given ? 'Untick all of ' + v.s.label : 'Put ' + v.s.label + ' back as it was' }}</button>
                    }
                  </section>
                }
              </div>
            }
          }
        </div>
      } @else {
        <p class="none">Nothing found for “{{ find().trim() }}”. Try a word from the side menu.</p>
      }
    }
  `,
  styles: [
    `:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0;container-type:inline-size}
    .top{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s-2) var(--s-4)}
    .lead{margin:0;flex:1 1 20rem}
    .top app-table-search{flex:0 1 20rem}
    .none{margin:0;color:var(--muted)}
    .acc{border:1px solid var(--line);border-radius:var(--r-md);overflow:hidden}
    .cl{margin:0;padding:var(--s-1) var(--s-3);background:var(--slate-50);font-size:var(--fs-xs);font-weight:500;color:var(--muted);border-top:1px solid var(--line)}
    .cl:first-child{border-top:0}
    .sec{border-top:1px solid var(--line)}
    .cl + .sec{border-top:0}
    .pick{width:100%;display:flex;align-items:center;gap:var(--s-1) var(--s-3);padding:var(--s-2) var(--s-3);min-height:var(--ctl);border:0;background:none;font:inherit;color:inherit;text-align:left;cursor:pointer}
    .pick:hover{background:var(--brand-wash)}
    .pick:focus-visible{outline-offset:-2px}
    .mk{flex:none;width:16px;display:inline-flex;color:var(--brand)}
    .nm{flex:0 0 9rem}
    .what{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--fs-sm);color:var(--muted)}
    .pick small{color:var(--muted);font-size:var(--fs-sm);white-space:nowrap}
    .sec.has .nm{font-weight:500}
    .sec.has .pick small{color:var(--ink)}
    .sec.on .nm{font-weight:500;color:var(--brand-700)}
    .ar{flex:none;color:var(--muted);transition:transform 120ms ease-out}
    [aria-expanded='true'] > .ar{transform:rotate(180deg)}
    .body{display:flex;flex-direction:column;gap:var(--s-3);padding:var(--s-3);background:var(--slate-50);border-top:1px solid var(--line)}
    .body:focus{outline:none}
    .town{margin:0;font-size:var(--fs-sm);color:var(--slate)}
    .gap{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s-2) var(--s-3);margin:0;padding:var(--s-2) var(--s-3);border-radius:var(--r-md);background:var(--gold-50);color:var(--gold-800);font-size:var(--fs-sm)}
    .gap span{flex:1 1 16rem}
    fieldset{min-width:0;border:1px solid var(--line);border-radius:var(--r-md);padding:0;margin:0;background:var(--white);overflow:hidden}
    .pg + .pg{border-top:1px solid var(--line)}
    .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr))}
    .tiles .pg + .pg{border-top:0}
    .ph{display:flex;flex-wrap:wrap;align-items:flex-start;gap:0 var(--s-3);padding:var(--s-1) var(--s-3)}
    .ph > .tk{flex:1 1 11rem}
    /* What they can do there stands at the right end, also when it gets a line of its own. */
    .ph > .see,.ph > .only{margin-left:auto}
    .tk{display:flex;align-items:flex-start;gap:var(--s-2);min-height:var(--ctl-sm);padding:var(--s-1) 0;cursor:pointer}
    .tk:has(input:disabled){cursor:default}
    input[type='checkbox']{flex:none;width:18px;height:18px;min-height:0;margin:var(--s-0) 0 0;accent-color:var(--brand)}
    .tx{display:flex;flex-direction:column;min-width:0}
    .tx small{font-size:var(--fs-sm);color:var(--muted)}
    .pg > .ph .n{font-weight:500}
    .n .also{margin-left:var(--s-2);font-weight:400}
    .n small.mark{display:inline-block;margin-left:var(--s-2);padding:0 var(--s-2);border-radius:var(--r-pill);background:var(--gold-50);color:var(--gold-800);font-size:var(--fs-sm);font-weight:500}
    .see{display:inline-flex;align-items:center;gap:var(--s-1);min-height:var(--ctl-sm);padding:0;border:0;background:none;font:inherit;font-size:var(--fs-sm);color:var(--brand-700);text-align:left;cursor:pointer}
    .only{align-self:center;font-size:var(--fs-sm);color:var(--muted)}
    .acts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:0 var(--s-4);margin:0 var(--s-3) var(--s-2) calc(var(--s-3) + var(--s-6));padding:var(--s-1) var(--s-3);border-radius:var(--r-sm);background:var(--brand-wash)}
    .hit .n{font-weight:500;color:var(--brand-700)}
    .with{margin:0 var(--s-3) var(--s-2) calc(var(--s-3) + var(--s-6));font-size:var(--fs-sm);color:var(--gold-800)}
    .rows{display:flex;flex-direction:column;gap:var(--s-2);padding:var(--s-2) var(--s-3) var(--s-3)}
    .rows > legend{float:left;width:100%;padding:0;font-weight:500}
    .leg{display:flex;flex-wrap:wrap;gap:var(--s-1) var(--s-4);margin:0;font-size:var(--fs-sm);color:var(--muted)}
    .leg b{font-weight:500;color:var(--ink)}
    .grp{border:1px solid var(--line);border-radius:var(--r-sm);overflow:hidden}
    .rw{display:flex;flex-wrap:wrap;align-items:center;gap:0 var(--s-4);padding:0 var(--s-3);border-top:1px solid var(--line)}
    .rw.head{border-top:0;background:var(--slate-50);font-weight:500}
    .rw > .n{flex:1 1 14rem;padding:var(--s-1) 0}
    .rw.head small{margin-left:var(--s-2);font-size:var(--fs-sm);font-weight:400;color:var(--muted)}
    .tks{display:flex;flex-wrap:wrap;gap:0 var(--s-4)}
    .tks .tk{align-items:center}
    .tks input{margin:0}
    .all{align-self:flex-start}
    .seen{padding:var(--s-2) var(--s-3)}
    .seen h3{margin:0;font-size:var(--fs-md);font-weight:600}
    .seen dl{margin:0}
    .seen dl div{display:flex;flex-wrap:wrap;gap:0 var(--s-4);padding:var(--s-1) 0}
    .seen dt{flex:1 1 14rem;font-weight:400}
    .seen dd{flex:2 1 16rem;margin:0;color:var(--muted)}
    @container (max-width: 860px){
      .tiles{grid-template-columns:repeat(2,minmax(0,1fr))}
      .tiles .pg:last-of-type:nth-of-type(odd){grid-column:1/-1}
    }
    @container (max-width: 640px){
      .top app-table-search{flex:1 1 100%}
      .tiles{grid-template-columns:minmax(0,1fr)}
      .pick{flex-wrap:wrap}
      .nm{flex:1 1 6rem}
      .what{order:9;flex:1 0 100%;padding-left:calc(var(--s-4) + var(--s-3));white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
      .what:empty{display:none}
      .acts,.with{margin-left:var(--s-3)}
    }`,
  ],
})
export class GrantEditor {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly access = inject(AccessService);
  readonly catalog = input.required<PermissionCatalog>();
  /** What is being edited; changes are written back here. */
  readonly draft = model.required<GrantDraft>();
  /** What is saved now: a tick set and taken back again is no change, and a page ticked again gets its saved actions back. */
  readonly saved = input<GrantDraft | null>(null);
  /** "they" for a person, "this role" for a role. */
  readonly subject = input('they');
  /** They work for chosen barangays only: sections that cover the whole town say so. */
  readonly limited = input(false);
  /** What their role gives, for a person: marks what is extra and what was taken away. */
  readonly base = input<Pick<GrantDraft, 'tabs'> | null>(null);
  /** Whether a box may be ticked (false) or unticked (true) now: Grant to give, Revoke to take away. */
  readonly canToggle = input<(on: boolean) => boolean>(() => true);
  readonly locked = input(false);
  /** For someone who can't change it: a plain list of what is given, without boxes. */
  readonly look = input(false);
  /** The section whose pages are shown; '' or '-' when all are closed, so the list fits on the screen. */
  readonly selected = model('');

  protected readonly find = signal('');
  protected readonly words = computed(() => this.find().toLowerCase().split(/\s+/).filter(Boolean));
  protected readonly sections = computed(() => accessSections(this.catalog()));
  /** The sections grouped as in the side menu (Overview, People, Services…); while searching, only where something is found. */
  protected readonly clusters = computed(() => {
    const out: { name: string; views: SectionView[] }[] = [],
      gaps = accessGaps(this.sections(), this.draft().tabs, this.subject());
    for (const s of this.sections()) {
      const v = this.viewOf(
        s,
        gaps.filter((g) => g.section === s.key),
      );
      if (!v) continue;
      const g = out.find((x) => x.name === s.cluster);
      if (g) g.views.push(v);
      else out.push({ name: s.cluster, views: [v] });
    }
    return out;
  });
  private viewOf(s: AccessSection, gaps: AccessGap[]): SectionView | null {
    const tabs = this.draft().tabs,
      given = pagesGiven(s, tabs),
      docs = rowsGiven(s, tabs).length,
      find = this.words(),
      hit = (...text: string[]) => {
        const all = [s.label, ...text].join(' ').toLowerCase();
        return find.every((w) => all.includes(w));
      },
      pages = find.length
        ? s.pages.filter((p) => hit(p.name, p.also, p.what, p.words, p.item ?? '', ...p.actions.flatMap((a) => [a.name, a.key, a.what])))
        : s.pages,
      rows = find.length
        ? s.rows
            .map((g) => ({ group: g.group, items: g.items.filter((i) => hit(s.rowWord, g.group, i.name, i.key)) }))
            .filter((g) => g.items.length)
        : s.rows;
    if (find.length && !pages.length && !rows.length) return null;
    return {
      s,
      given: given.length > 0,
      count: pagesText(s, tabs),
      names: [...given.map((p) => p.name), ...(docs ? [docs + ' ' + s.rowWord + (docs === 1 ? '' : 's')] : [])].join(', '),
      gaps,
      open: find.length > 0 || this.selected() === s.key,
      folds: s.pages.reduce((n, p) => n + p.actions.length, 0) > 14,
      pages,
      rows,
    };
  }
  protected readonly anyGiven = (views: readonly SectionView[]) => views.some((v) => v.given);
  protected readonly anything = computed(() => this.sections().some((s) => pagesGiven(s, this.draft().tabs).length > 0));
  protected readonly hadPages = computed(() => {
    const was = this.saved();
    return !!was && this.sections().some((s) => pagesGiven(s, was.tabs).length > 0);
  });
  protected readonly nothingText = computed(() =>
    this.subject() === 'they'
      ? 'No page is ticked: they can sign in, but see nothing.'
      : 'No page is ticked: people with this role can sign in, but see nothing.',
  );
  protected readonly townText = computed(
    () =>
      'This section has no barangays: it covers the whole town, also for ' +
      (this.subject() === 'they' ? 'them.' : 'someone limited to one barangay.'),
  );
  protected readonly foundText = computed(() => {
    if (!this.words().length) return '';
    const n = this.clusters()
      .flatMap((g) => g.views)
      .reduce((sum, v) => sum + v.pages.length + v.rows.reduce((k, r) => k + r.items.length, 0), 0);
    return n ? n + ' found' : 'Nothing found';
  });
  /** What a section gives, line by line, for the plain list. */
  protected partsOf(s: AccessSection) {
    const has = permissionDiff({ scope: 'lgu', tabs: {} }, { scope: 'lgu', tabs: this.draft().tabs }).added;
    return accessParts([s], has).map((p) => ({ name: p.name, actions: p.actions.map(actionName).join(', ') }));
  }

  protected has = (s: AccessSection, p: AccessPage) => hasPage(s, p, this.draft().tabs);
  protected does(s: AccessSection, item: string, action: string) {
    return this.draft().tabs[s.key]?.items[item]?.includes(action) ?? false;
  }
  protected allDo = (s: AccessSection, rows: readonly AccessRow[], action: string) => rows.every((r) => this.does(s, r.key, action));
  protected someDo = (s: AccessSection, rows: readonly AccessRow[], action: string) =>
    !this.allDo(s, rows, action) && rows.some((r) => this.does(s, r.key, action));
  /** Pages without actions of their own stand beside each other. */
  protected tiles = (s: AccessSection) => s.pages.every((p) => !p.actions.length);
  protected found = (a: PageAction) => {
    const text = [a.name, a.what].join(' ').toLowerCase();
    return this.words().length > 0 && this.words().every((w) => text.includes(w));
  };
  /** "View, Release relief and 3 more" for a page that is ticked; "12 actions" for one that isn't. */
  protected saidOf(s: AccessSection, p: AccessPage) {
    if (!this.has(s, p)) return p.actions.length === 1 ? '1 action' : p.actions.length + ' actions';
    const on = p.actions.filter((a) => this.does(s, p.item!, a.key)).map((a) => a.name);
    if (!on.length) return 'View only';
    return on.length > 2 ? `View, ${on[0]} and ${on.length - 1} more` : ['View', ...on].join(', ');
  }

  // What differs from the role (P19): the page alone when all of it is extra or gone, else the action.
  protected pageMark(s: AccessSection, p: AccessPage) {
    const role = this.base();
    return role ? this.markOf(this.has(s, p), hasPage(s, p, role.tabs)) : '';
  }
  protected actionMark(s: AccessSection, p: AccessPage, action: string) {
    const role = this.base();
    if (!role || !this.has(s, p) || !hasPage(s, p, role.tabs)) return '';
    return this.markOf(this.does(s, p.item!, action), role.tabs[s.key]?.items[p.item!]?.includes(action) ?? false);
  }
  protected rowMark(s: AccessSection, item: string) {
    const role = this.base()?.tabs;
    if (!role) return '';
    const of = (mark: string) =>
      s.rowActions
        .filter((a) => this.markOf(this.does(s, item, a.key), role[s.key]?.items[item]?.includes(a.key) ?? false) === mark)
        .map((a) => a.name)
        .join(', ');
    return ['Extra', 'Taken away']
      .map((m) => ({ m, names: of(m) }))
      .filter((x) => x.names)
      .map((x) => `${x.m}: ${x.names}`)
      .join('. ');
  }
  private markOf = (has: boolean, role: boolean) => (has === role ? '' : has ? 'Extra' : 'Taken away');

  // Who may tick what: with Grant and Revoke everything; with one of them only what stays inside it, compared with what is
  // saved, so a wrong tick of one's own can always be taken back (P49).
  private readonly may = computed(() => ({
    give: !this.locked() && this.canToggle()(false),
    take: !this.locked() && this.canToggle()(true),
  }));
  private allowed(next: () => GrantDraft) {
    const may = this.may();
    const ok = may.give === may.take ? may.give : staysWithin(this.saved() ?? this.draft(), this.draft(), next(), may);
    return ok && (this.passesRights() || !this.addsRight(next()));
  }
  /** Decided 26 Dec 2026: the right to give or take away access comes from the Super Admin only. Who has it already keeps it. */
  protected readonly passesRights = computed(() => !!this.access.signedIn()?.superAdmin);
  private readonly rightsOf = (d: GrantDraft | null) =>
    (d?.tabs['access']?.items['Permissions'] ?? []).filter((a) => a === 'Grant' || a === 'Revoke');
  private addsRight(next: GrantDraft) {
    const had = [...this.rightsOf(this.saved()), ...this.rightsOf(this.draft())];
    return this.rightsOf(next).some((a) => !had.includes(a));
  }
  protected pageOff = (s: AccessSection, p: AccessPage) => !this.allowed(() => this.withPage(s, p));
  protected actionOff = (s: AccessSection, item: string, action: string) => !this.allowed(() => this.withAction(s, item, action));
  protected groupOff = (s: AccessSection, rows: readonly AccessRow[], action: string) =>
    !this.allowed(() => this.withGroup(s, rows, action));
  protected allOff = (v: SectionView) => !this.allowed(() => this.withAll(v));
  protected fixOff = (s: AccessSection, gap: AccessGap) => !this.allowed(() => this.withFix(s, gap));

  // The draft as the next press would leave it.
  private withPage(s: AccessSection, p: AccessPage) {
    const on = !this.has(s, p);
    return setPage(this.draft(), s, p.slug, on, on ? this.cameFrom(s, p) : this.saved());
  }
  private withAction = (s: AccessSection, item: string, action: string) =>
    setAction(this.draft(), s, item, action, !this.does(s, item, action), this.saved());
  private withGroup = (s: AccessSection, rows: readonly AccessRow[], action: string) =>
    setActions(
      this.draft(),
      s,
      rows.map((r) => r.key),
      action,
      !this.allDo(s, rows, action),
      this.saved(),
    );
  private withAll = (v: SectionView) => setSection(this.draft(), v.s, v.given ? null : (this.back()[v.s.key] ?? null), this.saved());
  private withFix = (s: AccessSection, gap: AccessGap) =>
    gap.kind === 'rows'
      ? setActions(
          this.draft(),
          s,
          allRows(s).map((r) => r.key),
          'View',
          true,
          this.saved(),
        )
      : setPage(this.draft(), s, gap.slug, true, this.saved());

  /** The access as this list last wrote it. When the page around it puts another in its place, nothing is remembered. */
  private readonly mine = signal<Record<string, TabGrant> | null>(null);
  /** Each page's section as it was just before that page was unticked. */
  private readonly before = new Map<string, TabGrant>();
  private readonly taken = signal<Readonly<Record<string, TabGrant>>>({});
  /** The sections unticked as a whole, to put back. */
  protected readonly back = computed<Readonly<Record<string, TabGrant>>>(() => (this.draft().tabs === this.mine() ? this.taken() : {}));
  private cameFrom(s: AccessSection, p: AccessPage) {
    const was = this.draft().tabs === this.mine() ? this.before.get(s.key + '/' + p.slug) : undefined;
    return was ? { tabs: { [s.key]: was } } : this.saved();
  }
  private write(next: GrantDraft) {
    this.mine.set(next.tabs);
    this.draft.set(next);
  }
  /** Before anything is unticked: what the pages of a section had. */
  private remember(s: AccessSection, pages: readonly AccessPage[]) {
    if (this.draft().tabs !== this.mine()) {
      this.before.clear();
      this.taken.set({});
    }
    const now = this.draft().tabs[s.key];
    if (now) for (const p of pages) this.before.set(s.key + '/' + p.slug, structuredClone(now));
  }

  /** What was ticked or unticked along with the last press, said at the page where it happened. */
  private readonly also = signal<{ at: string; text: string } | null>(null);
  protected readonly along = computed(() => (this.draft().tabs === this.mine() ? this.also() : null));
  protected tickPage(v: SectionView, p: AccessPage) {
    if (this.pageOff(v.s, p)) return;
    const next = this.withPage(v.s, p),
      on = !this.has(v.s, p);
    if (!on) this.remember(v.s, [p]);
    this.also.set(null);
    this.write(next);
    if (on && v.folds) this.unfold(v.s.key + '/' + p.slug);
  }
  protected tickAction(s: AccessSection, p: AccessPage, a: PageAction) {
    if (this.actionOff(s, p.item!, a.key)) return;
    const next = this.withAction(s, p.item!, a.key),
      on = !this.does(s, p.item!, a.key),
      had = this.draft().tabs[s.key]?.items[p.item!] ?? [],
      has = next.tabs[s.key]?.items[p.item!] ?? [],
      other = p.actions.filter((x) => x.key !== a.key && had.includes(x.key) !== has.includes(x.key)).map((x) => x.name);
    this.write(next);
    const text = on
      ? `${a.name} only works with this, so it is ticked too: ${other.join(', ')}.`
      : `Unticked too, because it only works with ${a.name}: ${other.join(', ')}.`;
    this.also.set(other.length ? { at: s.key + '/' + p.slug, text } : null);
  }
  protected tickRow(s: AccessSection, item: string, action: string) {
    if (this.actionOff(s, item, action)) return;
    this.also.set(null);
    this.write(this.withAction(s, item, action));
  }
  protected tickGroup(s: AccessSection, rows: readonly AccessRow[], action: string) {
    if (this.groupOff(s, rows, action)) return;
    this.also.set(null);
    this.write(this.withGroup(s, rows, action));
  }
  protected flipAll(v: SectionView) {
    if (this.allOff(v)) return;
    const next = this.withAll(v);
    this.also.set(null);
    if (v.given) {
      this.remember(v.s, v.s.pages);
      this.taken.update((t) => ({ ...t, [v.s.key]: structuredClone(this.draft().tabs[v.s.key]!) }));
    }
    this.write(next);
  }
  protected fixText = (s: AccessSection, gap: AccessGap) =>
    gap.kind === 'rows' ? `Tick View for all ${allRows(s).length}` : 'Tick ' + (s.pages.find((p) => p.slug === gap.slug)?.name ?? '');
  protected fix(s: AccessSection, gap: AccessGap) {
    if (this.fixOff(s, gap)) return;
    this.also.set(null);
    this.write(this.withFix(s, gap));
    // The line with this button is gone now.
    this.goTo(s.key);
  }

  /** The page of a long section that is open to show its actions: one at a time, so the list stays short (W24). */
  private readonly unfolded = signal('');
  protected shows = (v: SectionView, p: AccessPage) => !v.folds || this.words().length > 0 || this.unfolded() === v.s.key + '/' + p.slug;
  protected flip(s: AccessSection, p: AccessPage) {
    const id = s.key + '/' + p.slug;
    this.unfold(id, this.unfolded() !== id);
  }
  /** Opens a page and closes the one before. The row that was pressed stays where it is, so nothing moves under the finger. */
  private unfold(id: string, on = true) {
    const top = () => this.host.nativeElement.querySelector(`[data-page="${id}"]`)?.getBoundingClientRect().top ?? 0,
      was = top();
    this.unfolded.set(on ? id : '');
    afterNextRender(
      () => {
        const moved = Math.round(top() - was);
        if (moved) window.scrollBy(0, moved);
      },
      { injector: this.injector },
    );
  }
  /** Opens a section in place, or closes it when it is the open one. From a search it goes on to the whole section. */
  protected toggle(key: string) {
    if (!this.words().length && this.selected() === key) {
      this.selected.set('-');
      return;
    }
    this.find.set('');
    this.selected.set(key);
    this.goTo(key);
  }
  private goTo(key: string) {
    afterNextRender(
      () => {
        const section = this.host.nativeElement.querySelector<HTMLElement>('#grant-' + key);
        section?.focus({ preventScroll: true });
        // Keep the opened section's heading in view (the one above may have closed).
        section?.parentElement?.scrollIntoView?.({ behavior: 'auto', block: 'nearest' });
      },
      { injector: this.injector },
    );
  }
}

/**
 * Access changes in words, to read before saving: one line per page with everything given or taken there ("Sakuna ›
 * Relief & logistics: View, Release relief"), documents with the same ticks in one line. This is the last look before
 * somebody may give away stock or money, so every action is named (owner's polish, 26 Dec 2026). What the server no longer
 * lists ends "(no longer in the portal)"; pages that aren't in the portal yet are named only when nothing else changed.
 * Atoms are permissionDiff's (tab:, sub:, act:) or catalogueUnknowns' (tab:, sub:, item:, action:, scope:).
 */
export function accessLines(
  atoms: readonly string[],
  catalog: PermissionCatalog | null,
  known: (atom: string) => boolean = () => true,
): string[] {
  const scopes = atoms.filter((a) => a.startsWith('scope:')),
    stays = atoms.filter((a) => !a.startsWith('scope:') && known(a)),
    gone = atoms.filter((a) => !a.startsWith('scope:') && !known(a)),
    lines = catalog ? accessParts(accessSections(catalog), stays).map(partText) : [],
    lost = savedLines(gone, catalog, ' (no longer in the portal)');
  return [
    ...(lines.length || lost.length || scopes.length ? lines : savedLines(stays, catalog, '')),
    ...lost,
    ...scopes.map((a) => {
      const place = a.slice('scope:'.length);
      return (place === 'lgu' ? 'Barangays: whole LGU' : 'Barangay: ' + place) + (known(a) ? '' : ' (no longer in the portal)');
    }),
  ];
}
/** The same by the saved names, for what the tick list doesn't offer; `mark` ends what is gone: the section, page or action. */
function savedLines(atoms: readonly string[], catalog: PermissionCatalog | null, mark: string): string[] {
  const tabOf = (key: string) => catalog?.tabs.find((t) => t.key === key),
    tabName = (key: string) => displayLabel(tabOf(key)?.label ?? key),
    sections = atoms.filter((a) => a.startsWith('tab:')).map((a) => a.slice('tab:'.length)),
    // A removed page can come back twice, as its slug ("old-bulletin") and its name ("Old bulletin"): one line, by name.
    pages = new Map<string, { name: string; actions: string[]; gone: boolean }>();
  for (const a of atoms) {
    const [kind, key = '', ...rest] = a.split(':');
    // Where the whole section is gone its pages are too.
    if (kind === 'tab' || (mark && sections.includes(key))) continue;
    const action = kind === 'act' || kind === 'action' ? displayLabel(rest.pop() ?? '') : '',
      item = rest.join(':'),
      tab = tabOf(key),
      sub = kind === 'sub' ? tab?.subs.find((s) => s.slug === item) : undefined,
      name = tabName(key) + ' › ' + (sub ? displayLabel(sub.label) : itemName(tab, item)),
      listed = tab?.subs.some((s) => s.label === item) || tab?.item_groups.some((g) => g.items.includes(item)),
      p = pages.get(sameWords(name)) ?? { name, actions: [], gone: false };
    if (/[A-Z]/.test(name.split(' › ').pop() ?? '')) p.name = name;
    if (!action || !listed) p.gone = true;
    else if (!p.actions.includes(action)) p.actions.push(action);
    pages.set(sameWords(name), p);
  }
  const lines = [...pages.values()].map((p) => p.name + (p.actions.length && !(mark && p.gone) ? ': ' + p.actions.join(', ') : '') + mark);
  // A section that is still listed is named by its pages.
  return [...(mark || !lines.length ? sections.map((key) => tabName(key) + ' section' + mark) : []), ...lines];
}

/** Text compared without case or hyphens: "old-bulletin" and "Old bulletin" are the same page. */
export function sameWords(t: string) {
  return t.toLowerCase().replace(/[-_]+/g, ' ');
}

/** A list without repeats that differ only in case or hyphens, keeping the one written as a name. */
export function withoutRepeats(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const l of lines) {
    const i = out.findIndex((x) => sameWords(x) === sameWords(l));
    if (i < 0) out.push(l);
    else if (/[A-Z]/.test(l.split(' › ').pop() ?? '') && !/[A-Z]/.test(out[i].split(' › ').pop() ?? '')) out[i] = l;
  }
  return out;
}
