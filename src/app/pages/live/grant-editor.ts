import { Component, ElementRef, Injector, afterNextRender, computed, inject, input, model } from '@angular/core';
import type { PermissionCatalog, PermissionCatalogTab } from '../../core/admin-permissions-api';
import { displayLabel } from '../../core/display-text';
import { GrantDraft, changePermissionAction, changePermissionSub, changePermissionTab } from '../../core/permission-draft';
import { sidebarPlace } from '../../core/resident-groups';
import { CONTACT_ACTIONS } from '../../core/contacts-access';
import { Icon } from '../../core/ui';

/**
 * The sections, pages and actions someone can have, as tick boxes (owner, 18 Dec 2026: one shared editor). Used for a
 * person (their page in Admin users › What they can do) and for a role (Roles › a role › What this role can do), so
 * both look and work the same. It edits the draft only; the page around it reviews and saves.
 */
@Component({
  selector: 'app-grant-editor',
  imports: [Icon],
  template: `
    <p class="lead">Tick the sections {{ subject() }} can open. Open a section to choose its pages and what {{ subject() }} can do on each; doing anything on a page also lets {{ object() }} see it.</p>
    <!-- Owner, 18 Dec 2026 ("too much white space"): sections open in place, one at a time, instead of a side list. -->
    <div class="acc" role="list" aria-label="Sections">
      @for (g of clusters(); track g.name) {
        <p class="cl" role="presentation">{{ g.name }}</p>
        @for (t of g.tabs; track t.key) {
          <div class="sec" role="listitem" [class.on]="tab()?.key === t.key">
            <div class="hd">
              <input type="checkbox" [attr.aria-label]="label(t.label)" [checked]="!!draft().tabs[t.key]" [disabled]="off(!!draft().tabs[t.key])" (change)="toggleTab(t)" />
              <button type="button" class="pick" [attr.aria-expanded]="tab()?.key === t.key" [attr.aria-controls]="'grant-' + t.key" (click)="open(t.key)">
                <span class="nm">{{ label(t.label) }}</span>
                <small>{{ countText(t) }}</small>
                <app-icon name="down" [size]="16" />
              </button>
            </div>
            @if (tab()?.key === t.key) {
              <section [id]="'grant-' + t.key" class="pages" tabindex="-1" [attr.aria-label]="label(t.label) + ' pages'">
                @if (!draft().tabs[t.key]) {
                  <p class="muted">Not ticked, so {{ subject() }} can't open {{ label(t.label) }}. Tick it to choose its pages.</p>
                } @else {
                  <fieldset [disabled]="locked()"><legend>Pages {{ subject() }} can open</legend>
                    <div class="choices">
                      @for (s of t.subs; track s.slug) {
                        <label class="check"><input type="checkbox" [disabled]="off(draft().tabs[t.key].subs.includes(s.slug))" [checked]="draft().tabs[t.key].subs.includes(s.slug)" (change)="toggleSub(t, s.slug)" />{{ label(s.label) }}@if (place(t.key, s.slug); as pl) { <small class="muted">in the sidebar: {{ pl }}</small> }</label>
                      }
                    </div>
                  </fieldset>
                  <div class="scroll-x" tabindex="0" [attr.aria-label]="label(t.label) + ' actions'">
                    <table><caption class="sr-only">{{ label(t.label) }}</caption>
                      <thead><tr><th scope="col">Page</th>@for (action of t.actions; track action) { <th scope="col">{{ label(action) }}</th> }</tr></thead>
                      <tbody>
                        @for (group of groups(t); track $index) {
                          @if (group.group) { <tr class="grp"><th [attr.colspan]="t.actions.length + 1">{{ group.group }}</th></tr> }
                          @for (item of group.items; track item) {
                            <tr><th class="row-name" scope="row">{{ label(item) }}</th>
                              @for (action of t.actions; track action) { <td><input type="checkbox" [attr.aria-label]="label(item) + ': ' + label(action)" [checked]="has(t.key, item, action)" [disabled]="off(has(t.key, item, action))" (change)="toggleAction(t, item, action)" /></td> }
                            </tr>
                          }
                        }
                      </tbody>
                    </table>
                  </div>
                  @if (t.key === 'sakuna') {
                    <details class="more"><summary>What the emergency contact actions mean (Coordination directory)</summary>
                      <dl class="acts">@for (a of contactActions; track a.action) { <div><dt>{{ a.title }}</dt><dd>{{ a.what }}</dd></div> }</dl>
                    </details>
                  }
                }
              </section>
            }
          </div>
        }
      }
    </div>
  `,
  styles: [
    `:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}
    .lead{margin:0}
    .acc{border:1px solid var(--line);border-radius:var(--r-md);overflow:hidden}
    .cl{margin:0;padding:var(--s-1) var(--s-3);background:var(--slate-50);font-size:var(--fs-xs);font-weight:500;color:var(--muted);border-top:1px solid var(--line)}
    .cl:first-child{border-top:0}
    .sec{border-top:1px solid var(--line)}
    .cl + .sec{border-top:0}
    .hd{display:flex;align-items:center;gap:var(--s-3);padding:0 var(--s-3)}
    .pick{flex:1;min-width:0;display:flex;align-items:center;gap:var(--s-3);padding:var(--s-2) 0;min-height:var(--ctl);border:0;background:none;font:inherit;color:inherit;text-align:left;cursor:pointer}
    .pick .nm{flex:1;min-width:0}
    .pick small{color:var(--muted);font-size:var(--fs-sm);white-space:nowrap}
    .pick app-icon{color:var(--muted);transition:transform 120ms ease-out}
    .sec.on .pick .nm{font-weight:500;color:var(--brand-700)}
    .sec.on .pick app-icon{transform:rotate(180deg)}
    .sec:hover .hd{background:var(--brand-wash)}
    .pages{display:flex;flex-direction:column;gap:var(--s-3);padding:var(--s-2) var(--s-3) var(--s-3) calc(var(--s-3) + var(--s-6));background:var(--slate-50);border-top:1px solid var(--line)}
    .pages:focus{outline:none}
    .pages .muted{margin:0}
    .choices{display:flex;flex-wrap:wrap;gap:var(--s-2) var(--s-5)}
    .check{display:flex;align-items:center;gap:var(--s-2)}
    fieldset{min-width:0;border:0;padding:0;margin:0}
    legend{font-weight:500;margin-bottom:var(--s-2);padding:0}
    .scroll-x{overflow-x:auto;background:#fff;border:1px solid var(--line);border-radius:var(--r-sm)}
    table{width:100%}
    th,td{white-space:nowrap;vertical-align:middle}
    tr.grp th{background:var(--slate-50);font-size:var(--fs-xs);color:var(--muted)}
    .row-name{min-width:150px;font-weight:400}
    .row-name,thead th:first-child{position:sticky;left:0;background:#fff;z-index:1}
    details.more summary{cursor:pointer;font-weight:500;color:var(--brand-700)}
    dl.acts{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:var(--s-2);margin:var(--s-2) 0 0}
    dl.acts div{padding:var(--s-2) var(--s-3);border-radius:var(--r-md);background:#fff;border:1px solid var(--line)}
    dl.acts dt{font-weight:500}
    dl.acts dd{margin:0;color:var(--muted);font-size:var(--fs-sm)}`,
  ],
})
export class GrantEditor {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  readonly catalog = input.required<PermissionCatalog>();
  /** What is being edited; changes are written back here. */
  readonly draft = model.required<GrantDraft>();
  /** "they" for a person, "this role" for a role. */
  readonly subject = input('they');
  /** Whether a box may be ticked (false) or unticked (true) now: Grant to give, Revoke to take away. */
  readonly canToggle = input<(on: boolean) => boolean>(() => true);
  readonly locked = input(false);
  /** The section whose pages are shown (the first one ticked, until another is opened). */
  readonly selected = model('');
  readonly label = displayLabel;
  protected readonly contactActions = CONTACT_ACTIONS;
  protected readonly object = computed(() => (this.subject() === 'they' ? 'them' : this.subject()));
  /** The sections grouped as in the sidebar (Overview, People, Services…). */
  protected readonly clusters = computed(() => {
    const out: { name: string; tabs: PermissionCatalogTab[] }[] = [];
    for (const t of this.catalog().tabs) {
      const g = out.find((x) => x.name === t.cluster);
      if (g) g.tabs.push(t);
      else out.push({ name: t.cluster, tabs: [t] });
    }
    return out;
  });
  /** The open section: the one chosen, else none ('-' closes it). Starts closed so the list fits on the screen. */
  readonly tab = computed(() => {
    const key = this.selected();
    return key && key !== '-' ? (this.catalog().tabs.find((t) => t.key === key) ?? null) : null;
  });
  /** "3 of 4 pages", or "Not given". */
  protected countText(t: PermissionCatalogTab) {
    const g = this.draft().tabs[t.key];
    if (!g) return 'Not given';
    return g.subs.length === t.subs.length
      ? t.subs.length === 1
        ? 'Its page'
        : `All ${t.subs.length} pages`
      : `${g.subs.length} of ${t.subs.length} pages`;
  }
  protected off(on: boolean) {
    return this.locked() || !this.canToggle()(on);
  }
  protected has(tab: string, item: string, action: string) {
    return this.draft().tabs[tab]?.items[item]?.includes(action) ?? false;
  }
  protected place(tab: string, slug: string) {
    return sidebarPlace(tab, slug);
  }
  protected groups(tab: PermissionCatalogTab) {
    return tab.item_groups.length ? tab.item_groups : [{ group: '', items: tab.subs.map((s) => s.label) }];
  }
  /** Opens a section in place, or closes it when it is the open one. */
  protected open(key: string) {
    if (this.tab()?.key === key) {
      this.selected.set('-');
      return;
    }
    this.selected.set(key);
    afterNextRender(
      () => {
        const section = this.host.nativeElement.querySelector<HTMLElement>('#grant-' + key);
        section?.focus({ preventScroll: true });
        // Keep the opened section's heading in view (the one above may have closed).
        section?.parentElement?.scrollIntoView({ behavior: 'auto', block: 'nearest' });
      },
      { injector: this.injector },
    );
  }
  protected toggleTab(tab: PermissionCatalogTab) {
    const was = !!this.draft().tabs[tab.key];
    if (!this.off(was)) this.draft.update((d) => changePermissionTab(d, tab));
    // Ticking a section opens it to choose its pages; unticking closes it.
    if (!was && this.draft().tabs[tab.key]) this.open(tab.key);
    else if (was && !this.draft().tabs[tab.key] && this.tab()?.key === tab.key) this.selected.set('-');
  }
  protected toggleSub(tab: PermissionCatalogTab, slug: string) {
    if (!this.off(this.draft().tabs[tab.key]?.subs.includes(slug) ?? false)) this.draft.update((d) => changePermissionSub(d, tab, slug));
  }
  protected toggleAction(tab: PermissionCatalogTab, item: string, action: string) {
    if (!this.off(this.has(tab.key, item, action))) this.draft.update((d) => changePermissionAction(d, tab, item, action));
  }
}

/**
 * Access changes in words, short enough to read before saving (owner, 18 Dec 2026: "be very mindful of the ui"):
 * a whole section is one line with its pages ("Support section: Problem reports, Help & FAQ"), and a page's actions are
 * one line ("Balita & Events › Events: Write, Publish"). Lines the portal no longer lists end "(no longer in the portal)".
 * Atoms are permissionDiff's (tab:, sub:, act:) or catalogueUnknowns' (tab:, sub:, item:, action:, scope:).
 */
export function accessLines(
  atoms: readonly string[],
  catalog: PermissionCatalog | null,
  known: (atom: string) => boolean = () => true,
): string[] {
  const tabOf = (k: string) => catalog?.tabs.find((t) => t.key === k);
  const tabLabel = (k: string) => displayLabel(tabOf(k)?.label ?? k);
  const pageLabel = (k: string, slug: string) => displayLabel(tabOf(k)?.subs.find((s) => s.slug === slug)?.label ?? slug);
  const gone = (a: string) => (known(a) ? '' : ' (no longer in the portal)');
  const whole = new Map<string, { pages: string[]; mark: string }>();
  for (const a of atoms) {
    const [kind, key = ''] = a.split(':');
    if (kind === 'tab') whole.set(key, { pages: [], mark: gone(a) });
  }
  const lines: string[] = [];
  const pages = new Map<string, { label: string; actions: string[]; mark: string }>();
  // A removed page can come back twice, as its slug ("old-bulletin") and its name ("Old bulletin"): one line, by name.
  const page = (id: string, label: string, mark: string) => {
    const key = sameWords(id);
    const p = pages.get(key) ?? { label, actions: [], mark };
    if (p.label !== label && /[A-Z]/.test(label) && !/[A-Z]/.test(p.label.split(' › ').pop() ?? '')) p.label = label;
    pages.set(key, p);
    return p;
  };
  for (const a of atoms) {
    const [kind, key = '', ...rest] = a.split(':');
    if (kind === 'tab') continue;
    if (kind === 'scope') {
      lines.push((key === 'lgu' ? 'Barangays: whole LGU' : 'Barangay: ' + key) + gone(a));
      continue;
    }
    const w = whole.get(key);
    if (kind === 'sub') {
      const label = pageLabel(key, rest.join(':'));
      if (w) {
        if (!w.pages.some((x) => sameWords(x) === sameWords(label + gone(a)))) w.pages.push(label + gone(a));
      } else page(key + '\u0000' + label, tabLabel(key) + ' › ' + label, gone(a));
      continue;
    }
    if (w) continue; // a whole section's actions are in its one line
    if (kind === 'item') {
      const label = displayLabel(rest.join(':'));
      page(key + '\u0000' + label, tabLabel(key) + ' › ' + label, gone(a));
      continue;
    }
    const action = displayLabel(rest.pop() ?? '');
    const label = displayLabel(rest.join(':'));
    const p = page(key + '\u0000' + label, tabLabel(key) + ' › ' + label, '');
    // An action on a page the portal no longer lists: the page line says so, once, without its actions.
    if (gone(a)) p.mark = gone(a);
    else if (!p.actions.includes(action)) p.actions.push(action);
  }
  const sections = [...whole].map(([k, w]) => tabLabel(k) + ' section' + w.mark + (w.pages.length ? ': ' + w.pages.join(', ') : ''));
  const rest = [...pages.values()].map((p) => p.label + p.mark + (p.actions.length && !p.mark ? ': ' + p.actions.join(', ') : ''));
  return [...sections, ...rest, ...lines];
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
