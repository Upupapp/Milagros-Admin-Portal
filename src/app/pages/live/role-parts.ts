import { Component, DestroyRef, computed, inject, input, model, signal } from '@angular/core';
import { CoordinationApi, type CoordinationChoice } from '../../core/coordination-api';
import { CONTACT_ACTIONS, contactActions, withContactAction } from '../../core/contacts-access';
import type { GrantDraft } from '../../core/permission-draft';
import type { RoleContacts, RoleDetailsValue } from '../../core/roles-api';
import { FIELD_STYLES } from './live-bits';

/**
 * The parts of a role that are not its pages and actions (owner, 18 Dec 2026, option B: everything a role gives is set
 * on the role). Used by Roles › a role (tabs) and Roles › New role (steps), so both look and work the same.
 */

/** A role's name, office, group, level, barangays, legal basis and note. */
@Component({
  selector: 'app-role-details',
  template: `
    <fieldset [disabled]="locked()">
      <div class="grid">
        <label class="field">Title<span class="req-mark" aria-hidden="true">*</span>
          <input name="role-title" maxlength="120" aria-required="true" autocomplete="off" [value]="value().title" (input)="set('title', $any($event.target).value)" />
        </label>
        <label class="field">Office
          <input name="role-office" maxlength="120" list="role-office-names" autocomplete="off" [value]="value().office" (input)="set('office', $any($event.target).value)" />
        </label>
        <label class="field">Group
          <input name="role-group" maxlength="80" list="role-group-names" autocomplete="off" [value]="value().group" (input)="set('group', $any($event.target).value)" />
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
        <label class="field">Legal basis (optional)
          <input name="role-basis" maxlength="240" autocomplete="off" [value]="value().basis" (input)="set('basis', $any($event.target).value)" />
          <small>The law or ordinance that creates this position, so its title can be checked. Not shown on the role.</small>
        </label>
        <label class="field wide">Note (optional)
          <textarea name="role-note" rows="2" maxlength="500" [value]="value().note" (input)="set('note', $any($event.target).value)"></textarea>
        </label>
      </div>
      <datalist id="role-office-names">@for (o of officeNames(); track o) { <option [value]="o"></option> }</datalist>
      <datalist id="role-group-names">@for (g of groupNames(); track g) { <option [value]="g"></option> }</datalist>
    </fieldset>
  `,
  styles: [
    FIELD_STYLES,
    `fieldset{border:0;padding:0;margin:0;min-width:0}
    .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s-3) var(--s-4);align-items:start}
    .wide{grid-column:1/-1}
    .field small{color:var(--muted);font-size:var(--fs-xs)}
    @media (max-width:700px){.grid{grid-template-columns:minmax(0,1fr)}}`,
  ],
})
export class RoleDetails {
  readonly value = model.required<RoleDetailsValue>();
  readonly locked = input(false);
  readonly officeNames = input<string[]>([]);
  readonly groupNames = input<string[]>([]);
  protected readonly levels = ['Staff', 'Head', 'Elected'] as const;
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
          <label class="ro" [class.on]="area()?.lgu === true">
            <input type="radio" name="rc-all" [checked]="area()?.lgu === true" [disabled]="locked()" (change)="setAll(true)" />
            <span><b>All contacts</b><small>Every office and barangay in Milagros.</small></span>
          </label>
          <label class="ro" [class.on]="area()?.lgu === false">
            <input type="radio" name="rc-all" [checked]="area()?.lgu === false" [disabled]="locked()" (change)="setAll(false)" />
            <span><b>Only the offices and barangays ticked here</b><small>Everyone given this role gets these.</small></span>
          </label>
        </div>
        @if (!area()) { <p class="muted">Not set yet. Until it is, people given this role see the contacts of the role's office.</p> }
        @if (area()?.lgu === false) {
          @if (loadError()) { <p class="note bad" role="alert">{{ loadError() }}</p> }
          <div class="pick">
            <fieldset [disabled]="locked()">
              <legend>Offices</legend>
              <p class="hint">Only contacts of the ticked offices.@if (area()!.office_ids.length) { {{ area()!.office_ids.length }} ticked. }</p>
              <div class="chips">
                @for (o of offices(); track o.id) {
                  <label class="opt" [class.on]="area()!.office_ids.includes(o.id)"><input type="checkbox" [checked]="area()!.office_ids.includes(o.id)" (change)="tick('office_ids', o.id)" />{{ o.name }}</label>
                }
              </div>
            </fieldset>
            <fieldset [disabled]="locked()">
              <legend>Barangays</legend>
              <p class="hint">@if (area()!.barangay_ids.length) { Only contacts in the ticked barangays. {{ area()!.barangay_ids.length }} ticked. } @else { None ticked, so every barangay@if (barangayRole()) {, or each person's own barangays}. }</p>
              <div class="chips">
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
    `:host{display:flex;flex-direction:column;gap:var(--s-5);min-width:0}
    .part{display:flex;flex-direction:column;gap:var(--s-2)}
    h3{margin:0;font-size:var(--fs-md)}
    .muted,.hint{margin:0;color:var(--muted);font-size:var(--fs-sm)}
    .acts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s-2)}
    .act,.ro{display:flex;gap:var(--s-3);align-items:flex-start;padding:var(--s-2) var(--s-3);border:1px solid var(--line);border-radius:var(--r-md);cursor:pointer;background:var(--white)}
    .act.on,.ro.on{border-color:var(--brand-200);background:var(--brand-wash)}
    .act input,.ro input{margin-top:var(--s-1);accent-color:var(--brand)}
    .act b,.ro b{display:block;font-weight:500}
    .act small,.ro small{display:block;color:var(--muted);font-size:var(--fs-sm)}
    .radios{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s-2)}
    .pick{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s-4)}
    fieldset{border:0;padding:0;margin:0;min-width:0;display:flex;flex-direction:column;gap:var(--s-1)}
    legend{font-weight:500;padding:0;margin-bottom:var(--s-1)}
    .chips{display:flex;flex-wrap:wrap;gap:var(--s-2);max-height:calc(var(--ctl) * 5);overflow:auto;padding:var(--s-2);border:1px solid var(--line);border-radius:var(--r-md)}
    .opt{display:inline-flex;align-items:center;gap:var(--s-2);min-height:var(--ctl-sm);padding:0 var(--s-3);border:1px solid var(--line);border-radius:var(--r-pill);font-size:var(--fs-sm);cursor:pointer;background:var(--white)}
    .opt.on{border-color:var(--brand-200);background:var(--brand-wash)}
    .opt input{margin:0;accent-color:var(--brand)}
    @media (max-width:900px){.acts,.radios,.pick{grid-template-columns:minmax(0,1fr)}}`,
  ],
})
export class RoleContactsEditor {
  private readonly coord = inject(CoordinationApi);
  readonly draft = model.required<GrantDraft>();
  readonly area = model<RoleContacts | null>(null);
  readonly locked = input(false);
  readonly canToggle = input<(on: boolean) => boolean>(() => true);
  readonly barangayRole = input(false);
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
  private async load() {
    try {
      const [ctx, b] = await Promise.all([this.coord.context(this.abort.signal), this.coord.barangays(this.abort.signal)]);
      this.offices.set([...(ctx.choices?.offices ?? [])].sort((x, y) => x.name.localeCompare(y.name)));
      this.barangays.set([...b.items].sort((x, y) => x.name.localeCompare(y.name)));
    } catch {
      this.loadError.set("The office and barangay lists couldn't be read. Try again in a moment.");
    }
  }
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
