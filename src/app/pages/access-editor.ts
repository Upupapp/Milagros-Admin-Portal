import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, Person, can, itemsOf, toggleAction } from '../core/access';
import { displayLabel } from '../core/display-text';
import { BARANGAYS, barangaysText } from '../core/barangays';
import { CLUSTERS, TABS, TAB_ITEMS, Tab, tabByKey } from '../core/nav';
import { PageFrame } from './page-frame';
import { sidebarPlace } from '../core/resident-groups';
import { Toasts } from '../core/toast';

const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);

/**
 * Edits one person's access in four layers: scope, tabs, sub functions and items, actions.
 * Changes apply at once, so "View the portal as" shows the result.
 */
@Component({
  selector: 'app-access-editor',
  imports: [PageFrame, RouterLink],
  template: `
    <app-page-frame [tab]="tab" active="permissions" title="Permissions"
      desc="Choose where a person works, which tabs they open, which sub functions and items inside each tab, and what they may do. Access is given tab by tab, never by cluster." />

    <section class="card wrap rise d1" style="align-items: center; gap: var(--s-2) var(--s-4)">
      <label class="stack" style="gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate)">Person
        <select class="select" [value]="person().id" (change)="personId.set($any($event.target).value)">
          @for (p of editable(); track p.id) { <option [value]="p.id" [selected]="p.id === person().id">{{ p.name }} · {{ p.role }}</option> }
        </select>
      </label>
      <label class="stack" style="gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate)">Name
        <input class="select" type="text" [value]="person().name" [disabled]="!canGrant()" (change)="rename($any($event.target).value)" />
      </label>
      <label class="stack" style="gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate)">Role label
        <input class="select" type="text" [value]="person().role" [disabled]="!canGrant()" (change)="setRole($any($event.target).value)" />
      </label>
      <a class="btn small" [routerLink]="person().roleKey ? ['/access/roles', person().roleKey] : ['/access/roles']">{{ person().roleKey ? 'Their role' : 'Give a role' }}</a>
      @if (removable()) { <button type="button" class="btn small danger" [disabled]="!canRevoke()" (click)="removePerson()">Remove this person</button> }
      <p class="muted" style="flex: 1 1 260px; line-height: 1.5">The Super Admin always has everything and cannot be edited. Changes are saved in this browser only, for now.</p>
      @if (isSuper()) { <button type="button" class="btn small" [class.danger]="confirmReset()" (click)="reset()">{{ confirmReset() ? 'Click again: this removes invited people and every change' : 'Reset sample access' }}</button> }
    </section>
    @if (notice()) { <p class="hint" role="status">{{ notice() }}</p> }
    @if (!canGrant() || !canRevoke()) { <p class="hint warn">{{ !canGrant() && !canRevoke() ? 'You can view access, but your own access does not include Grant or Revoke, so nothing here can be changed.' : !canGrant() ? 'Your access includes Revoke but not Grant: you can take access away, not give it.' : 'Your access includes Grant but not Revoke: you can give access, not take it away.' }} You cannot change your own access.</p> }

    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="w-h">
      <h2 id="w-h"><span class="step">1</span>Where: level of access</h2>
      <div class="wrap" style="gap: var(--s-2)">
        <button type="button" class="choice" [class.on]="!isBrgy()" [attr.aria-pressed]="!isBrgy()" (click)="setScope('lgu')"><b>Whole LGU</b><span>All 27 barangays, and LGU-wide tabs</span></button>
        <button type="button" class="choice" [class.on]="isBrgy()" [attr.aria-pressed]="isBrgy()" (click)="setScope([])"><b>Specific barangays</b><span>Only residents, requests and reports from the ones chosen</span></button>
      </div>
      @if (isBrgy()) {
        <span class="muted">{{ picked().length }} of 27 barangays chosen</span>
        <div class="wrap" style="gap: var(--s-1)">
          @for (b of barangays; track b) {
            <button type="button" class="tag" [class.on]="picked().includes(b)" [attr.aria-pressed]="picked().includes(b)" (click)="toggleBarangay(b)">{{ b }}</button>
          }
        </div>
      }
    </section>

    <div class="wrap" style="gap: var(--s-3); align-items: flex-start">
      <section class="card stack rise d3" style="flex: 1 1 280px; max-width: 360px; gap: var(--s-1)" aria-labelledby="t-h">
        <h2 id="t-h"><span class="step">2</span>Which tabs</h2>
        <p class="muted" style="margin: var(--s-1) 0">Tick a tab to let them open it, then choose it to set what is inside.</p>
        @for (c of clusters(); track c.label) {
          <div class="cluster"><span>{{ c.label }}</span><small>{{ c.on }} of {{ c.tabs.length }} on</small></div>
          @for (t of c.tabs; track t.key) {
            <div class="tabrow" [class.sel]="t.key === selected()">
              <input type="checkbox" [checked]="t.on" (click)="$event.preventDefault(); toggleTab(t.key)" [attr.aria-label]="'Let them open ' + t.label" />
              <button type="button" (click)="selected.set(t.key)"><span>{{ t.label }}</span><small>{{ t.count }}</small></button>
            </div>
          }
        }
      </section>

      <section class="card stack rise d3" style="flex: 999 1 520px; min-width: 0; gap: var(--s-2)" aria-labelledby="i-h">
        <h2 id="i-h"><span class="step">3</span>Sub functions, items and actions: {{ current().label }}</h2>
        @if (!grant()) {
          <p class="hint">This tab is off for this person. Tick it on the left to choose what is inside.</p>
        } @else {
          @if (isBrgy() && current().lguOnly) { <p class="hint warn">This tab has no barangay data, so it applies to the whole LGU even for a barangay-scoped person.</p> }
          <fieldset>
            <legend>Sub functions they can open</legend>
            <div class="wrap" style="gap: var(--s-1) var(--s-4)">
              @for (s of current().subs; track s.slug) {
                <label class="check"><input type="checkbox" [checked]="grant()!.subs.includes(s.slug)" (change)="toggleSub(s.slug)" /><span>{{ label(s.label) }}@if (place(s.slug); as pl) { <small class="muted">· in the sidebar: {{ pl }}</small> }</span></label>
              }
            </div>
          </fieldset>
          <div class="scroll-x">
            <table style="min-width: 520px"><caption class="sr-only">Sub functions, items and actions</caption>
              <thead>
                <tr>
                  <th>{{ hasItems() ? 'Item' : 'Sub function' }}</th>
                  @for (a of current().actions; track a) { <th style="text-align: center">{{ label(a) }}</th> }
                </tr>
              </thead>
              <tbody>
                @for (g of groups(); track g.group) {
                  @if (g.group) { <tr class="group"><td [attr.colspan]="current().actions.length + 1">{{ g.group }}</td></tr> }
                  @for (item of g.items; track item) {
                    <tr>
                      <td style="font-weight: 500">{{ label(item) }}</td>
                      @for (a of current().actions; track a) {
                        <td style="text-align: center"><input type="checkbox" [checked]="has(item, a)" (change)="toggleCell(item, a)" [attr.aria-label]="label(a) + ' ' + label(item)" /></td>
                      }
                    </tr>
                  }
                }
              </tbody>
            </table>
          </div>
          <p class="muted">Giving any action also gives View. Taking View away takes the rest away.</p>
        }
      </section>
    </div>

    <section class="summary rise d4" aria-labelledby="s-h">
      <h2 id="s-h"><span class="step gold">4</span>In plain words</h2>
      <p>{{ scopeSentence() }}</p>
      @for (s of summary(); track s.tab) { <p><b>{{ s.tab }}:</b> {{ s.text }}</p> }
      @if (!summary().length) { <p style="color: var(--gold)">No tabs yet: this person would see an empty portal.</p> }
    </section>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    h2 { display: flex; align-items: center; gap: var(--s-2); }
    .step { width: 24px; height: 24px; border-radius: 50%; background: var(--brand); color: var(--white); font-size: var(--fs-xs); font-weight: 600; display: inline-flex; align-items: center; justify-content: center; }
    .step.gold { background: var(--gold); color: var(--ink); }
    .select { min-height: var(--ctl); min-width: 200px; padding: 0 var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-md); }
    .choice { flex: 1 1 240px; max-width: 380px; min-height: var(--ctl-xl); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid #cbd5e1; background: var(--white); color: var(--text); text-align: left; cursor: pointer; }
    .choice b { display: block; font-size: var(--fs-md); font-weight: 500; color: var(--ink); } .choice span { font-size: var(--fs-xs); }
    .choice.on { border: 2px solid var(--brand); background: var(--brand-50); }
    .tag { min-height: var(--ctl-sm); padding: 0 var(--s-2); border-radius: 999px; border: 1px solid #cbd5e1; background: var(--white); color: var(--text); font-size: var(--fs-sm); cursor: pointer; }
    .tag.on { border-color: var(--brand); background: var(--brand); color: var(--white); }
    .cluster { display: flex; justify-content: space-between; align-items: baseline; padding: var(--s-2) var(--s-2) var(--s-1); border-top: 1px solid #e2e8f0; margin-top: var(--s-1); }
    .cluster span { font-size: var(--fs-xs); font-weight: 500; letter-spacing: 1.1px; text-transform: uppercase; color: var(--brand-700); } .cluster small { font-size: var(--fs-xs); color: var(--muted); }
    .tabrow { display: flex; align-items: center; gap: var(--s-2); padding: var(--s-0) var(--s-2); border-radius: var(--r-md); } .tabrow.sel { background: var(--brand-50); box-shadow: inset 3px 0 0 var(--brand); }
    .tabrow button { flex: 1; min-height: var(--ctl); border: 0; background: transparent; text-align: left; font-size: var(--fs-md); color: var(--ink); cursor: pointer; display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); }
    .tabrow small { font-size: var(--fs-xs); color: var(--brand-700); }
    input[type='checkbox'] { width: 18px; height: 18px; accent-color: var(--brand); cursor: pointer; }
    fieldset { margin: 0; padding: var(--s-2) var(--s-3) var(--s-2); border: 1px solid #e2e8f0; border-radius: var(--r-md); } legend { padding: 0 var(--s-1); font-size: var(--fs-xs); color: var(--brand-700); }
    .check { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl); font-size: var(--fs-sm); cursor: pointer; }
    tr.group td { padding: var(--s-3) var(--s-2) var(--s-1); font-size: var(--fs-xs); letter-spacing: .8px; text-transform: uppercase; color: var(--brand-700); } tr.group:hover { background: transparent; }
    .hint { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); color: var(--slate); font-size: var(--fs-sm); } .hint.warn { background: var(--gold-50); color: var(--gold-800); }
    .summary { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-4); border-radius: var(--r-xl); background: var(--banner); color: var(--white); box-shadow: var(--shadow-feature); }
    .summary h2 { font-size: var(--fs-lg); font-weight: 600; } .summary p { font-size: var(--fs-md); line-height: 1.55; color: var(--brand-100); } .summary b { color: var(--gold); font-weight: 500; }
  `,
})
export class AccessEditor {
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly route = inject(ActivatedRoute);
  protected readonly tab = tabByKey('access')!;
  protected readonly barangays = BARANGAYS.map((b) => b.name);

  private readonly fromQuery = toSignal(this.route.queryParamMap.pipe(map((q) => q.get('person'))), { initialValue: null });
  private readonly router = inject(Router);
  /** Nobody edits the Super Admin, and nobody edits themselves. */
  protected readonly editable = computed(() => this.access.all().filter((p) => !p.superAdmin && p.id !== this.access.current().id));
  protected readonly personId = signal<string | null>(null);
  protected readonly canGrant = computed(() => can(this.access.current(), 'access', 'Permissions', 'Grant'));
  protected readonly canRevoke = computed(() => can(this.access.current(), 'access', 'Permissions', 'Revoke'));
  protected readonly isSuper = computed(() => this.access.current().superAdmin);
  protected readonly confirmReset = signal(false);
  private readonly confirmTab = signal('');
  protected readonly notice = signal('');

  constructor() {
    // A link to a person (from Admin users or search) wins over whoever was picked before.
    effect(() => {
      this.fromQuery();
      untracked(() => this.personId.set(null));
    });
  }

  protected readonly person = computed<Person>(() => {
    const id = this.personId() ?? this.fromQuery();
    return this.editable().find((p) => p.id === id) ?? this.editable()[0];
  });
  protected readonly selected = signal('dokyu');
  /** A sub function, item or action as shown; the grant keeps its key. */
  protected readonly label = displayLabel;

  protected readonly isBrgy = computed(() => this.person().scope !== 'lgu');
  protected readonly picked = computed(() => (this.person().scope === 'lgu' ? [] : (this.person().scope as string[])));
  protected readonly current = computed<Tab>(() => tabByKey(this.selected()) ?? TABS[0]);
  protected readonly grant = computed(() => this.person().tabs[this.current().key]);
  protected readonly hasItems = computed(() => !!TAB_ITEMS[this.current().key]);
  /** Where a sub function sits in the sidebar when that differs from its name (Residents, owner 23 Nov 2026). */
  protected place(slug: string) {
    return sidebarPlace(this.current().key, slug);
  }
  protected readonly groups = computed(
    () => TAB_ITEMS[this.current().key] ?? [{ group: '', items: this.current().subs.map((s) => s.label) }],
  );

  protected readonly clusters = computed(() => {
    const p = this.person();
    return CLUSTERS.map((label) => {
      const tabs = TABS.filter((t) => t.cluster === label).map((t) => {
        const g = p.tabs[t.key];
        const n = g ? Object.values(g.items).filter((a) => a.includes('View')).length : 0;
        return { key: t.key, label: t.label, on: !!g, count: g ? n + ' of ' + itemsOf(t).length : '' };
      });
      return { label, tabs, on: tabs.filter((t) => t.on).length };
    });
  });

  protected readonly scopeSentence = computed(() => {
    if (!this.isBrgy()) return 'Sees residents, requests and reports from all 27 barangays.';
    return this.picked().length
      ? 'Sees residents, requests and reports from ' + barangaysText(this.picked()) + ' only.'
      : 'Limited to barangays, but none chosen yet, so they would see no resident data.';
  });

  protected readonly summary = computed(() => {
    const p = this.person();
    return TABS.filter((t) => p.tabs[t.key]).map((t) => {
      const g = p.tabs[t.key];
      const subs = t.subs.filter((s) => g.subs.includes(s.slug)).map((s) => displayLabel(s.label));
      const byActions = new Map<string, string[]>();
      for (const item of itemsOf(t)) {
        const acts = t.actions.filter((a) => g.items[item]?.includes(a)).map((a) => displayLabel(a).toLowerCase());
        if (!acts.length) continue;
        const k = list(acts);
        byActions.set(k, [...(byActions.get(k) ?? []), displayLabel(item)]);
      }
      const items = Array.from(
        byActions,
        ([acts, names]) => (names.length === itemsOf(t).length ? 'all ' + names.length + ' items' : list(names)) + ' (' + acts + ')',
      ).join('; ');
      return {
        tab: t.label,
        text: (subs.length ? 'opens ' + list(subs) : 'no sub functions yet') + '; ' + (items || 'no items yet') + '.',
      };
    });
  });

  protected reset() {
    if (!this.isSuper()) return;
    if (!this.confirmReset()) return this.confirmReset.set(true);
    this.confirmReset.set(false);
    this.access.reset();
    this.personId.set(null);
    this.notice.set('Access is back to the sample set. Invited people were removed.');
    this.toasts.success('Access is back to the sample set.');
  }

  protected readonly removable = computed(() => this.person().id.startsWith('invited-'));

  protected rename(name: string) {
    const next = name.trim();
    if (!next || !this.canGrant()) return;
    if (this.access.all().some((p) => p.id !== this.person().id && p.name.toLowerCase() === next.toLowerCase()))
      return this.notice.set('Someone is already called ' + next + '. Names must differ so the audit log is clear.');
    this.notice.set('');
    this.change((p) => {
      p.name = next;
    });
  }

  protected setRole(role: string) {
    if (role.trim() && this.canGrant())
      this.change((p) => {
        p.role = role.trim();
      });
  }

  protected removePerson() {
    if (!this.canRevoke()) return;
    const { id, name } = this.person();
    this.personId.set(null);
    this.access.remove(id);
    this.toasts.success(name + ' was removed.');
    if (!this.access.signedIn()) void this.router.navigate(['/sign-in']);
  }

  protected has(item: string, action: string) {
    return this.grant()?.items[item]?.includes(action) ?? false;
  }

  private change(fn: (p: Person) => void) {
    this.access.update(this.person().id, (p) => {
      fn(p);
      return p;
    });
  }

  /** Giving needs Grant; taking away needs Revoke. */
  private may(adding: boolean) {
    return adding ? this.canGrant() : this.canRevoke();
  }

  protected setScope(scope: 'lgu' | string[]) {
    // Choosing the card already chosen changes nothing; it must not wipe the barangays.
    if ((scope === 'lgu') === !this.isBrgy()) return;
    if (!this.may(scope === 'lgu')) return;
    this.change((p) => {
      p.scope = scope;
    });
  }

  protected toggleBarangay(name: string) {
    if (!this.may(!this.picked().includes(name))) return;
    this.change((p) => {
      const cur = p.scope === 'lgu' ? [] : p.scope;
      p.scope = cur.includes(name) ? cur.filter((b) => b !== name) : [...cur, name];
    });
  }

  protected toggleTab(key: string) {
    this.selected.set(key);
    if (!this.may(!this.person().tabs[key])) return;
    const tab = tabByKey(key)!;
    // Taking a tab away removes everything chosen inside it, so it asks first.
    if (this.person().tabs[key] && this.confirmTab() !== key) {
      this.confirmTab.set(key);
      return void this.notice.set(
        'Untick ' + tab.label + ' again to remove it and everything chosen inside it for ' + this.person().name + '.',
      );
    }
    this.confirmTab.set('');
    this.notice.set('');
    this.change((p) => {
      if (p.tabs[key]) delete p.tabs[key];
      // A tab with nothing inside cannot be opened, so it starts with its first sub function.
      else p.tabs[key] = { subs: [tab.subs[0].slug], items: TAB_ITEMS[key] ? {} : { [tab.subs[0].label]: ['View'] } };
    });
  }

  protected toggleSub(slug: string) {
    const key = this.current().key;
    const on = this.grant()!.subs.includes(slug);
    if (!this.may(!on)) return;
    const label = this.current().subs.find((s) => s.slug === slug)!.label;
    const perSub = !TAB_ITEMS[key];
    this.change((p) => {
      const g = p.tabs[key];
      g.subs = on ? g.subs.filter((s) => s !== slug) : [...g.subs, slug];
      // Where access is given per sub function, opening it and viewing it are the same thing.
      if (perSub && on) delete g.items[label];
      if (perSub && !on && !g.items[label]?.length) g.items[label] = ['View'];
    });
  }

  protected toggleCell(item: string, action: string) {
    const key = this.current().key;
    if (!this.may(!this.has(item, action))) return;
    const slug = TAB_ITEMS[key] ? '' : (this.current().subs.find((s) => s.label === item)?.slug ?? '');
    this.change((p) => {
      const g = p.tabs[key];
      const next = toggleAction(g.items[item] ?? [], action);
      if (next.length) g.items[item] = next;
      else delete g.items[item];
      // An action on a sub function is no use unless that sub function can be opened.
      if (slug && next.length && !g.subs.includes(slug)) g.subs.push(slug);
      if (slug && !next.length) g.subs = g.subs.filter((s) => s !== slug);
    });
  }
}
