import { Component, DestroyRef, computed, inject, input, model, output, signal } from '@angular/core';
import { CoordinationApi, type CoordinationChoice } from '../../core/coordination-api';
import { CONTACT_ACTIONS, contactActions, withContactAction } from '../../core/contacts-access';
import { officeFor } from '../../core/office-fill';
import type { GrantDraft } from '../../core/permission-draft';
import { listWords } from '../../core/role-rules';
import type { RoleContacts, RoleDetailsValue, RoleOfficeKey, RoleOfficeMode, RoleOffices } from '../../core/roles-api';
import { AccessService, type TabGrant } from '../../core/access';
import { DOMAINS, OfficeAccessApi, readsDirectory, readsOfficeLists } from '../../core/office-access-api';
import { FIELD_STYLES } from './live-bits';

/** The office list: on its way, read, or not to be had now. */
export type OfficesRead = 'reading' | 'read' | 'failed';

/**
 * The parts of a role that are not its pages and actions (owner, 18 Dec 2026, option B: everything a role gives is set
 * on the role). Used by Roles › a role (tabs) and Roles › New role (steps), so both look and work the same.
 */

/**
 * A role's name, office, level, barangays and who it is for. The office is chosen from the office list (R8, 26 Dec 2026): a
 * name typed by hand that differed a little ("MDRRMO") gave its people nobody's records. Group and legal basis are folded away:
 * nothing in the portal works with them.
 */
@Component({
  selector: 'app-role-details',
  template: `
    @if (officesRead() === 'failed') {
      <p class="note bad" role="status">The office list couldn't be read, so another office can't be chosen now. <button type="button" class="btn small" (click)="again.emit()">Try again</button></p>
    }
    <fieldset [disabled]="locked()">
      <div class="grid">
        <label class="field">Title<span class="req-mark" aria-hidden="true">*</span>
          <input name="role-title" maxlength="120" aria-required="true" autocomplete="off" [value]="value().title" [attr.aria-invalid]="titleProblem() ? 'true' : null" [attr.aria-describedby]="titleProblem() ? 'role-title-e' : null" (input)="set('title', $any($event.target).value)" />
          @if (titleProblem()) { <span class="ferr" id="role-title-e">{{ titleProblem() }}</span> }
        </label>
        <label class="field">Office
          <select name="role-office" (change)="set('office', $any($event.target).value)">
            <option value="" [selected]="!value().office.trim()">No office</option>
            @if (otherOffice(); as o) { <option [value]="o" selected>{{ o }}{{ officeNames().length ? ' (not in the office list)' : '' }}</option> }
            @for (o of officeNames(); track o) { <option [value]="o" [selected]="o === listedOffice()">{{ o }}</option> }
          </select>
          @if (otherOffice() && officeNames().length) { <small>Whoever gets this role sees nobody's records through this office. Choose one from the list, or choose the offices under Offices.</small> }
          @else if (officesRead() === 'reading') { <small>Reading the office list…</small> }
          @else if (officesRead() === 'read' && !officeNames().length) { <small>You can't see the list of offices. Ask the Super Admin to choose another one.</small> }
        </label>
        <label class="field">Level
          <select name="role-level" [value]="value().level" (change)="set('level', $any($event.target).value)">
            @for (l of levels; track l) { <option [value]="l" [selected]="l === value().level">{{ l }}</option> }
          </select>
        </label>
        <label class="field">Barangays
          <select name="role-scope" (change)="set('scope', $any($event.target).value)">
            <option value="lgu" [selected]="value().scope === 'lgu'">Whole LGU</option>
            <option value="barangay" [selected]="value().scope === 'barangay'">Only each person's own barangays</option>
          </select>
        </label>
        <label class="field wide">Who is it for? (Optional)
          <textarea name="role-note" rows="2" maxlength="500" [value]="value().note" (input)="set('note', $any($event.target).value)"></textarea>
          <small>One line that helps to choose: what these people do. It shows wherever a role is chosen.</small>
        </label>
        <details class="wide more">
          <summary>More about this position (Optional)</summary>
          <div class="grid">
            <label class="field">Group
              <input name="role-group" maxlength="80" list="role-group-names" autocomplete="off" [value]="value().group" (input)="set('group', $any($event.target).value)" />
            </label>
            <label class="field">Legal basis
              <input name="role-basis" maxlength="240" autocomplete="off" [value]="value().basis" (input)="set('basis', $any($event.target).value)" />
              <small>The law or ordinance that creates this position. Only for your own check.</small>
            </label>
          </div>
        </details>
      </div>
      <datalist id="role-group-names">@for (g of groupNames(); track g) { <option [value]="g"></option> }</datalist>
    </fieldset>
  `,
  styles: [
    FIELD_STYLES,
    `:host{display:flex;flex-direction:column;min-width:0;container-type:inline-size}
    fieldset{flex:1 0 auto;display:flex;flex-direction:column;border:0;padding:0;margin:0;min-width:0}
    .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s-3) var(--s-4);align-items:start;align-content:start}
    /* In a card that is higher than these boxes need, the box for who it is for takes the rest. */
    fieldset > .grid{flex:1 0 auto;grid-template-rows:auto auto 1fr}
    .wide{grid-column:1/-1;align-self:stretch}
    .field textarea{flex:1 0 auto}
    .note{margin:0 0 var(--s-3)}
    .field small{color:var(--muted);font-size:var(--fs-xs)}
    .more summary{cursor:pointer;min-height:var(--ctl-sm);display:list-item;font-size:var(--fs-sm);font-weight:500;color:var(--brand-700)}
    .more .grid{margin-top:var(--s-2)}
    @container (max-width:560px){.grid{grid-template-columns:minmax(0,1fr)} fieldset > .grid{grid-template-rows:repeat(4,auto) 1fr}}`,
  ],
})
export class RoleDetails {
  readonly value = model.required<RoleDetailsValue>();
  readonly locked = input(false);
  /** The offices of the office list, by name; empty while it isn't read. */
  readonly officeNames = input<string[]>([]);
  readonly officesRead = input<OfficesRead>('read');
  /** Read the office list again. */
  readonly again = output<void>();
  readonly groupNames = input<string[]>([]);
  /** What is wrong with the title, said under it. */
  readonly titleProblem = input('');
  protected readonly levels = ['Staff', 'Head', 'Elected'] as const;
  /** The role's office as the list writes it, or '' when it has none or the list doesn't have it. */
  protected readonly listedOffice = computed(
    () =>
      officeFor(
        this.value().office,
        this.officeNames().map((name) => ({ id: name, name })),
      )?.name ?? '',
  );
  /** An office from before the list was used ("Barangay hall"): it stays until another one is chosen, and says what is the matter. */
  protected readonly otherOffice = computed(() => (this.listedOffice() ? '' : this.value().office.trim()));
  protected set<K extends keyof RoleDetailsValue>(k: K, v: RoleDetailsValue[K]) {
    this.value.update((x) => ({ ...x, [k]: v }));
  }
}

/** What a role can do with emergency contacts, and which contacts its people see. */
@Component({
  selector: 'app-role-contacts',
  template: `
    <section class="part" aria-labelledby="rc-what">
      <h3 id="rc-what">What they can do with emergency contacts</h3>
      <div class="acts">
        @for (a of actions; track a.action) {
          <label class="act" [class.on]="has(a.action)">
            <input type="checkbox" [checked]="has(a.action)" [disabled]="off(has(a.action))" (change)="toggle(a.action)" />
            <span><b>{{ a.title }}</b><small>{{ a.what }}</small></span>
          </label>
        }
      </div>
    </section>
    <section class="part" aria-labelledby="rc-which">
      <h3 id="rc-which">Which contacts they can see</h3>
      @if (!has('View')) {
        <p class="muted">They can't see emergency contacts. Tick See contacts first.</p>
      } @else {
        <div class="radios" role="radiogroup" aria-labelledby="rc-which">
          <label class="ro" [class.on]="!area()">
            <input type="radio" name="rc-all" [checked]="!area()" [disabled]="fixed()" (change)="area.set(null)" />
            <span><b>The contacts of the role's office</b><small>{{ everyContact() ? 'The MDRRMO serves the whole town, so with this role that is every contact.' : roleOffice().trim() ? roleOffice().trim() + '. Someone whose contacts were chosen for them keeps those.' : 'The role has no office yet (Details), so they see no contacts.' }}</small></span>
          </label>
          <label class="ro" [class.on]="area()?.lgu === true">
            <input type="radio" name="rc-all" [checked]="area()?.lgu === true" [disabled]="fixed()" (change)="setAll(true)" />
            <span><b>All contacts</b><small>Every office and barangay in Milagros.</small></span>
          </label>
          <label class="ro" [class.on]="area()?.lgu === false">
            <input type="radio" name="rc-all" [checked]="area()?.lgu === false" [disabled]="fixed()" (change)="setAll(false)" />
            <span><b>Only the offices and barangays ticked here</b><small>Everyone given this role gets these.</small></span>
          </label>
        </div>
        @if (superAdminOnly()) { <p class="muted">Only the Super Admin can set these for someone. Ask them to give this role, or to check the person afterwards.</p> }
        @if (area()?.lgu === false) {
          @if (loadError()) { <p class="note bad" role="status">{{ loadError() }} <button type="button" class="btn small" (click)="load()">Try again</button></p> } @else if (officesNote()) { <p class="note warn">{{ officesNote() }}</p> }
          <div class="pick">
            <fieldset [disabled]="fixed()">
              <legend>Offices</legend>
              <p class="hint">Only contacts of the ticked offices.@if (area()!.office_ids.length) { {{ area()!.office_ids.length }} ticked. }</p>
              <div class="chips">
                @for (o of offices(); track o.id) {
                  <label class="opt" [class.on]="area()!.office_ids.includes(o.id)"><input type="checkbox" [checked]="area()!.office_ids.includes(o.id)" (change)="tick('office_ids', o.id)" />{{ o.name }}</label>
                }
              </div>
            </fieldset>
            <fieldset [disabled]="fixed()">
              <legend>Barangays</legend>
              <p class="hint">@if (area()!.barangay_ids.length) { Only contacts in the ticked barangays. {{ area()!.barangay_ids.length }} ticked. } @else { None ticked, so every barangay@if (barangayRole()) {, or each person's own barangays}. }</p>
              <div class="chips near">
                @for (b of barangays(); track b.id) {
                  <label class="opt" [class.on]="area()!.barangay_ids.includes(b.id)"><input type="checkbox" [checked]="area()!.barangay_ids.includes(b.id)" (change)="tick('barangay_ids', b.id)" />{{ b.name }}</label>
                }
              </div>
            </fieldset>
          </div>
          @if (!area()!.office_ids.length) { <p class="note warn">Tick at least one office.</p> }
        }
      }
      <p class="hint">A person can still be given different contacts on their own page in Admin users.</p>
    </section>
  `,
  styles: [
    `:host{display:flex;flex-direction:column;gap:var(--s-5);min-width:0;container-type:inline-size}
    .part{display:flex;flex-direction:column;gap:var(--s-2)}
    h3{margin:0;font-size:var(--fs-md)}
    .muted,.hint{margin:0;color:var(--muted);font-size:var(--fs-sm)}
    .acts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s-2)}
    .act,.ro{display:flex;gap:var(--s-3);align-items:flex-start;padding:var(--s-2) var(--s-3);border:1px solid var(--line);border-radius:var(--r-md);cursor:pointer;background:var(--white)}
    .act.on,.ro.on{border-color:var(--brand-200);background:var(--brand-wash)}
    .act input,.ro input{margin-top:var(--s-1);accent-color:var(--brand)}
    .act b,.ro b{display:block;font-weight:500}
    .act small,.ro small{display:block;color:var(--muted);font-size:var(--fs-sm)}
    .radios{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--s-2)}
    .pick{display:flex;flex-direction:column;gap:var(--s-3)}
    fieldset{border:0;padding:0;margin:0;min-width:0;display:flex;flex-direction:column;gap:var(--s-1)}
    legend{font-weight:500;padding:0;margin-bottom:var(--s-1)}
    /* All of them at once over the full width: no box that scrolls inside the page. */
    .chips{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(16rem,100%),1fr));gap:var(--s-1)}
    .chips.near{grid-template-columns:repeat(auto-fill,minmax(9rem,1fr))}
    .opt{display:flex;align-items:center;gap:var(--s-2);min-height:var(--ctl-sm);padding:var(--s-1) var(--s-2);border:1px solid var(--line);border-radius:var(--r-sm);font-size:var(--fs-sm);cursor:pointer;background:var(--white);min-width:0;overflow-wrap:anywhere}
    .opt.on{border-color:var(--brand-200);background:var(--brand-wash)}
    .opt input{margin:0;accent-color:var(--brand)}
    /* A tablet: two of these short lines beside each other, the three long ones under each other. A phone: one a line. */
    @container (max-width:45rem){.radios{grid-template-columns:minmax(0,1fr)}}
    @container (max-width:36rem){.acts{grid-template-columns:minmax(0,1fr)}}`,
  ],
})
export class RoleContactsEditor {
  private readonly coord = inject(CoordinationApi);
  private readonly officeApi = inject(OfficeAccessApi);
  private readonly access = inject(AccessService);
  readonly draft = model.required<GrantDraft>();
  readonly area = model<RoleContacts | null>(null);
  readonly locked = input(false);
  /** Which contacts are a detail of the role, so choosing them needs the right to give; the ticks above go by `canToggle` (R44). */
  readonly areaLocked = input(false);
  readonly canToggle = input<(on: boolean) => boolean>(() => true);
  readonly barangayRole = input(false);
  /** The role's office (Details), for "The contacts of the role's office". */
  readonly roleOffice = input('');
  /** One of the MDRRMO's two built-in roles: the server gives them every contact (core/office-fill.ts). */
  readonly everyContact = input(false);
  /** Whoever gives the role can't set these for a person: only the Super Admin can (R32). */
  readonly superAdminOnly = input(false);
  protected readonly fixed = computed(() => this.locked() || this.areaLocked());
  protected readonly actions = CONTACT_ACTIONS;
  protected readonly offices = signal<CoordinationChoice[]>([]);
  protected readonly barangays = signal<CoordinationChoice[]>([]);
  protected readonly loadError = signal('');
  private readonly given = computed(() => contactActions(this.draft().tabs));
  private abort = new AbortController();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.abort.abort());
    void this.load();
  }
  /**
   * The offices from a list this person can read (live test, 19 Dec 2026: the Coordination directory's list is asked only
   * by someone who may open the directory, so nobody else gets a refused read), and the barangays.
   */
  protected async load() {
    this.loadError.set('');
    const me = this.access.current();
    const byName = (x: CoordinationChoice, y: CoordinationChoice) => x.name.localeCompare(y.name);
    const [offices, b] = await Promise.all([
      this.officeApi.officeChoices(me, this.abort.signal).catch(() => null),
      this.coord.barangays(this.abort.signal).catch(() => null),
    ]);
    if (offices) this.offices.set([...offices].sort(byName));
    if (b) this.barangays.set([...b.items].sort(byName));
    if (!offices || !b)
      this.loadError.set(
        !offices && !b
          ? "The office and barangay lists couldn't be read."
          : !offices
            ? "The office list couldn't be read."
            : "The barangay list couldn't be read.",
      );
  }
  /** No office list this person can read: said once, instead of an empty list with no reason. */
  protected readonly officesNote = computed(() => {
    const me = this.access.current();
    return readsDirectory(me) || readsOfficeLists(me) ? '' : "You can't see the list of offices. Ask the Super Admin to choose them.";
  });
  protected has(action: string) {
    return this.given().includes(action);
  }
  protected off(on: boolean) {
    return this.locked() || !this.canToggle()(on);
  }
  protected toggle(action: string) {
    const on = this.has(action);
    if (this.off(on)) return;
    this.draft.update((d) => withContactAction(d, action, !on));
  }
  protected setAll(all: boolean) {
    this.area.update((a) =>
      all
        ? { lgu: true, office_ids: [], barangay_ids: [] }
        : { lgu: false, office_ids: a?.office_ids ?? [], barangay_ids: a?.barangay_ids ?? [] },
    );
  }
  protected tick(k: 'office_ids' | 'barangay_ids', id: string) {
    this.area.update((a) => {
      const cur = a ?? { lgu: false, office_ids: [], barangay_ids: [] };
      const list = cur[k].includes(id) ? cur[k].filter((x) => x !== id) : [...cur[k], id];
      return { ...cur, lgu: false, [k]: list };
    });
  }
}

/** The Sakuna sections whose records belong to offices, by the one name each has on every page (DOMAINS). */
const OFFICE_SECTIONS: { key: RoleOfficeKey; label: string }[] = DOMAINS.map((d) => ({ key: d.key as RoleOfficeKey, label: d.label }));

/** The Sakuna sections whose records belong to offices that the access opens (the section's page, with View). */
export function roleOfficeSections(tabs: Record<string, TabGrant>): { key: RoleOfficeKey; label: string }[] {
  const t = tabs['sakuna'];
  return OFFICE_SECTIONS.filter((s) => {
    const d = DOMAINS.find((x) => x.key === s.key);
    return !!d && !!t && t.subs.includes(d.slug) && (t.items[d.item]?.includes('View') ?? false);
  });
}

/**
 * Owner, 19 Dec 2026 (option A, "offices go on the role"): whose records the role's people see in each Sakuna section
 * the role opens. Giving the role sets these on the person; one person who differs is changed on their own page.
 * Warehouses, receiving centres and disasters stay set per person.
 */
@Component({
  selector: 'app-role-offices',
  template: `
    @if (!sections().length) {
      <div class="none">
        <p class="muted">@if (opensSakuna()) { The Sakuna pages of this role don't go by office, so there is nothing to choose here. } @else { This role opens no Sakuna page yet, so its people see no office's records. Offices are set here once it has Sakuna pages, given in What this role can do. }</p>
        @if (accessLink()) { <button type="button" class="btn small" (click)="toAccess.emit()">Open What this role can do</button> }
      </div>
    } @else {
      <p class="lead">
        Whose records its people see.
        @if (!roleOffice().trim()) { It has no office yet (Details), so "Its own office" can't be chosen. }
        @else if (!ownKnown()) { Its office, <b>{{ roleOffice() }}</b>, isn't in the office list, so "Its own office" can't be chosen. Pick it from the list in Details. }
        @else { Its own office is <b>{{ roleOffice() }}</b>. }
        Giving someone this role sets these; one person who differs is changed on their page in Admin users.
      </p>
      <fieldset class="rows" [disabled]="locked()">
        @if (sections().length > 2) {
          <!-- One choice for all of them at once: a role without an office of its own needs up to six (26 Dec 2026). -->
          <div class="row all">
            <label class="lbl" for="ro-all">All {{ sections().length }} at once</label>
            <select id="ro-all" (change)="setAll($any($event.target).value); $any($event.target).value = ''">
              <option value="">Choose…</option>
              <option value="own" [disabled]="!ownKnown()">Its own office</option>
              <option value="all">Every office</option>
              <option value="none">No office</option>
            </select>
          </div>
        }
        @for (s of sections(); track s.key) {
          <div class="row">
            <label class="lbl" [for]="'ro-' + s.key">{{ s.label }}</label>
            <select [id]="'ro-' + s.key" [value]="modeOf(s.key)" (change)="setMode(s.key, $any($event.target).value)">
              @if (!modeOf(s.key)) { <option value="" selected disabled>Choose…</option> }
              <option value="own" [selected]="modeOf(s.key) === 'own'" [disabled]="!ownKnown()">Its own office</option>
              <option value="all" [selected]="modeOf(s.key) === 'all'">Every office</option>
              <option value="list" [selected]="modeOf(s.key) === 'list'">Offices I choose</option>
              <option value="none" [selected]="modeOf(s.key) === 'none'">No office</option>
            </select>
            @if (modeOf(s.key) === 'list') {
              <div class="pick" role="group" [attr.aria-label]="'Offices for ' + s.label">
                @for (o of offices(); track o.id) {
                  <label class="opt" [class.on]="chosen(s.key, o.id)"><input type="checkbox" [checked]="chosen(s.key, o.id)" (change)="toggle(s.key, o.id)" />{{ o.name }}</label>
                }
                @if (officesRead() === 'reading') { <p class="muted" role="status">Reading the office list…</p> }
                @else if (officesRead() === 'failed') { <p class="muted" role="status">The office list couldn't be read. <button type="button" class="btn small" (click)="again.emit()">Try again</button></p> }
                @else if (!offices().length) { <p class="muted">You can't see the list of offices. Ask the Super Admin to choose them.</p> }
              </div>
              @if (!(value()?.[s.key]?.office_ids?.length)) { <p class="warn">Choose at least one office.</p> }
            } @else if (!modeOf(s.key)) { <p class="muted said">Not chosen yet: they keep the office they have, or see nothing.</p> }
            @else if (modeOf(s.key) === 'own' && !ownKnown()) { <p class="warn said">This gives nobody an office. Choose another one.</p> }
          </div>
        }
      </fieldset>
      @if (superAdminOnly() && onlySuperAdmin(); as who) { <p class="hint">Only the Super Admin can set {{ who }} for someone. Ask them to give this role, or to check the person afterwards.</p> }
      <p class="hint">Warehouses, receiving centers and disasters are set on each person's own page, not here.</p>
    }
  `,
  styles: [
    FIELD_STYLES,
    `:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0;container-type:inline-size}
    .lead,.hint,.muted,.warn{margin:0;font-size:var(--fs-sm);color:var(--muted)}
    .none{display:flex;align-items:center;justify-content:space-between;gap:var(--s-3);flex-wrap:wrap}
    .lead b{font-weight:500;color:var(--ink)}
    .warn{color:var(--gold-800)}
    /* Two columns of three, the name above its box (26 Dec 2026: six long rows with one box floating in the middle). */
    .rows{margin:0;padding:0;border:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s-3) var(--s-4);min-width:0}
    .row{display:flex;flex-direction:column;gap:var(--s-1);min-width:0}
    .row.all{grid-column:1/-1;flex-direction:row;flex-wrap:wrap;align-items:center;gap:var(--s-2) var(--s-3)}
    .row.all .lbl{font-weight:500}
    .row.all select{flex:0 1 16rem}
    /* The offices to tick need the whole width. */
    .row:has(.pick){grid-column:1/-1}
    .row .lbl{font-size:var(--fs-sm);color:var(--ink)}
    .row select{min-height:var(--ctl);padding:0 var(--s-3);border:1px solid var(--muted);border-radius:var(--r-md);background:var(--white);color:var(--ink);font:inherit;font-size:var(--fs-md);min-width:0}
    .pick{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(16rem,100%),1fr));gap:var(--s-1)}
    .opt{display:flex;align-items:center;gap:var(--s-2);min-height:var(--ctl-sm);padding:var(--s-1) var(--s-2);border:1px solid var(--line);border-radius:var(--r-sm);font-size:var(--fs-sm);cursor:pointer}
    .opt.on{border-color:var(--brand-200);background:var(--brand-wash)}
    .opt input{margin:0;accent-color:var(--brand)}
    @container (max-width:640px){.rows{grid-template-columns:minmax(0,1fr)}}`,
  ],
})
export class RoleOfficesEditor {
  /** The role's offices; a section not in it shows its default, the role's own office. */
  readonly value = model<RoleOffices | null>(null);
  /** The role's pages and actions (its draft): only the Sakuna sections it opens are shown. */
  readonly tabs = input<Record<string, TabGrant>>({});
  /** The role's office (Details), for "Its own office". */
  readonly roleOffice = input('');
  readonly offices = input<readonly { id: string; name: string }[]>([]);
  readonly officesRead = input<OfficesRead>('read');
  /** Read the office list again. */
  readonly again = output<void>();
  readonly locked = input(false);
  /** On a role's page: a button to the What this role can do tab when the role opens no Sakuna page. */
  readonly accessLink = input(false);
  /** Whoever gives the role can't set Evacuees and Relief & logistics for a person: only the Super Admin can (R32). */
  readonly superAdminOnly = input(false);
  readonly toAccess = output<void>();
  protected readonly sections = computed(() => roleOfficeSections(this.tabs()));
  protected readonly opensSakuna = computed(() => !!this.tabs()['sakuna']?.subs.length);
  /** "Its own office" gives an office: the one rule for the choice, its words, the check and what is saved (R8). */
  protected readonly ownKnown = computed(() => ownOfficeKnown(this.roleOffice(), this.offices()));
  protected readonly onlySuperAdmin = computed(() =>
    listWords(
      this.sections()
        .filter((s) => DOMAINS.find((d) => d.key === s.key)?.superAdminOnly)
        .map((s) => s.label),
    ),
  );
  /** The choice of a section; '' when nobody made one and the role has no office of its own that could stand in for it. */
  modeOf(k: RoleOfficeKey): RoleOfficeMode | '' {
    return this.value()?.[k]?.mode ?? (this.ownKnown() ? 'own' : '');
  }
  chosen(k: RoleOfficeKey, id: string) {
    return !!this.value()?.[k]?.office_ids.includes(id);
  }
  setMode(k: RoleOfficeKey, mode: RoleOfficeMode) {
    this.value.update((v) => ({ ...this.filled(v), [k]: { mode, office_ids: mode === 'list' ? (v?.[k]?.office_ids ?? []) : [] } }));
  }
  setAll(mode: RoleOfficeMode | '') {
    if (!mode) return;
    this.value.update((v) => {
      const out = this.filled(v);
      for (const s of this.sections()) out[s.key] = { mode, office_ids: [] };
      return out;
    });
  }
  toggle(k: RoleOfficeKey, id: string) {
    this.value.update((v) => {
      const ids = v?.[k]?.office_ids ?? [];
      return { ...this.filled(v), [k]: { mode: 'list', office_ids: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id] } };
    });
  }
  /** Every shown section written out, so saving keeps what the page shows (the default too, but never a choice nobody made). */
  private filled(v: RoleOffices | null): RoleOffices {
    const out: RoleOffices = { ...(v ?? {}) };
    for (const s of this.sections()) {
      const mode = this.modeOf(s.key);
      if (mode) out[s.key] ??= { mode, office_ids: [] };
    }
    return out;
  }
}

/** The role's office is in the office list (or the list isn't read), so "its own office" gives that office (R8). */
export const ownOfficeKnown = (roleOffice: string, offices: readonly { id: string; name: string }[]): boolean =>
  !!roleOffice.trim() && (!offices.length || !!officeFor(roleOffice, offices));

/** True when the role's offices are complete: a section set to "Offices I choose" has at least one office. */
export function roleOfficesReady(v: RoleOffices | null, roleOffice = '-'): boolean {
  // "Its own office" means nothing for a role with no office of its own (live test, 19 Dec 2026: a role started from
  // another role's access copied it).
  return !v || Object.values(v).every((x) => (x.mode !== 'list' || x.office_ids.length > 0) && (x.mode !== 'own' || !!roleOffice.trim()));
}

/**
 * The first section whose offices don't work yet, and why; null when all do. Only the sections the role opens are looked at:
 * what isn't on the page is never asked for (R10). list: no office chosen. own: "Its own office" for a role whose office isn't in
 * the list. none: nobody chose, and the role has no office that could stand in; a role that exists already may stay so.
 */
export function officesMissing(
  v: RoleOffices | null,
  tabs: Record<string, TabGrant>,
  roleOffice: string,
  offices: readonly { id: string; name: string }[],
): { why: 'list' | 'own' | 'none'; section: string } | null {
  const own = ownOfficeKnown(roleOffice, offices);
  const found = roleOfficeSections(tabs).map((s) => {
    const c = v?.[s.key];
    const why = !c ? (own ? '' : 'none') : c.mode === 'list' && !c.office_ids.length ? 'list' : c.mode === 'own' && !own ? 'own' : '';
    return { why, section: s.label };
  });
  const at = (why: string) => found.find((x) => x.why === why) as { why: 'list' | 'own' | 'none'; section: string } | undefined;
  return at('list') ?? at('own') ?? at('none') ?? null;
}

/**
 * "Incident reports: its own office; Relief & logistics: every office" for a summary line. With the office list, an office
 * that isn't in it is told as what it gives: nothing (R8: Details said "Audit" while the Offices tab said "No office").
 */
export function roleOfficesText(
  v: RoleOffices | null,
  tabs: Record<string, TabGrant>,
  roleOffice: string,
  names: (id: string) => string,
  offices: readonly { id: string; name: string }[] = [],
): string {
  const shown = roleOfficeSections(tabs);
  // A Punong Barangay opens Sakuna › Incident reports, which goes by barangay: "it opens no Sakuna page" stood beside "Sakuna".
  if (!shown.length) return tabs['sakuna']?.subs.length ? "None: its Sakuna pages don't go by office" : 'None: it opens no Sakuna page';
  const known = ownOfficeKnown(roleOffice, offices),
    office = roleOffice.trim();
  const words = (k: RoleOfficeKey) => {
    const c = v?.[k];
    if (!c) return known ? office : 'not chosen yet';
    if (c.mode === 'own')
      return !office ? 'no office (the role has none)' : known ? office : `no office (${office} isn't in the office list)`;
    if (c.mode === 'all') return 'every office';
    if (c.mode === 'none') return 'no office';
    return c.office_ids.map(names).join(', ') || 'no office chosen';
  };
  // The choice most sections share, then only the sections that differ: "MDRRMO, except Damage & needs: every office".
  const count = new Map<string, number>();
  for (const s of shown) count.set(words(s.key), (count.get(words(s.key)) ?? 0) + 1);
  const common = [...count.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const short = (s: (typeof shown)[number]) => s.label.replace(/ \(.*\)$/, '');
  if (count.size === 1) return common + (shown.length > 1 ? ', in every section' : '');
  const rest = shown.filter((s) => words(s.key) !== common).map((s) => `${short(s)}: ${words(s.key)}`);
  return `${common}, except ${rest.join('; ')}`;
}

/**
 * What is saved: a choice for every Sakuna section the role opens and for no other, a section left alone taking the default the
 * page shows, its own office (R9: a section that was never saved left people with the office they had before). A section
 * without a choice, and without an office that could stand in, is left out.
 */
export function roleOfficesFull(
  v: RoleOffices | null,
  tabs: Record<string, TabGrant>,
  roleOffice: string,
  offices: readonly { id: string; name: string }[] = [],
): RoleOffices | null {
  const out: RoleOffices = {},
    own = ownOfficeKnown(roleOffice, offices);
  for (const s of roleOfficeSections(tabs)) {
    const c = v?.[s.key] ?? (own ? { mode: 'own' as const, office_ids: [] } : null);
    // In the server's own order: after a lost answer what was sent is compared with what is saved.
    if (c) out[s.key] = { ...c, office_ids: c.mode === 'list' ? [...new Set(c.office_ids)].sort() : [] };
  }
  return Object.keys(out).length ? out : null;
}
