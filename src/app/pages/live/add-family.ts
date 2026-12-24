import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AccessService, can } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { BARANGAYS, barangayShort } from '../../core/barangays';
import { manilaDay } from '../../core/dates';
import { RegistryApi } from '../../core/registry-api';
import { RELATIONSHIPS, ResidentsApi, SEX, ageFrom } from '../../core/residents-api';
import { Icon } from '../../core/ui';
import { ADD_RESIDENT_LABELS } from './add-resident';

interface Person {
  first: string;
  last: string;
  born: string;
  /**
   * Test matrix D10.5 (24 Dec 2026): Add family never asked for sex, so these people fell out of every age column of the
   * Family profiling sheet (the LGU template counts each age group by male and female).
   */
  sex: string;
}
interface Other extends Person {
  relation: string;
  /**
   * FI-25 (24 Dec 2026): no papers and nobody knows the date. The person is saved without one, as the app's member form
   * allows; the head still needs one, because adding a resident does.
   */
  unknownBorn?: boolean;
}
const mobileOk = (s: string) => /^(?:\+?63|0)?9\d{9}$/.test(s.replace(/[\s\-().]/g, ''));
const senior = (born: string) => (ageFrom(born) ?? 0) >= 60;

/**
 * Adds a family that is not in the records yet, from the check-in page (Kim, 16 Dec 2026): only what a check-in needs.
 * It uses the portal's own Add resident and Add a member, so the same access, checks and history apply. They are saved
 * one by one: if one is refused, the rest is kept and pressing the button again goes on from there.
 */
@Component({
  selector: 'app-add-family',
  imports: [FormsModule, Icon],
  template: `
    <div class="scrim" (click)="close()"></div>
    <form class="dlg" role="dialog" aria-modal="true" aria-labelledby="af-t" (ngSubmit)="save()" (keydown.escape)="close()">
      <div class="top">
        <div><h2 id="af-t">Add family</h2><p class="fine">Only what a check-in needs. The rest can be added later in Residents.</p></div>
        <button type="button" class="x" aria-label="Close" (click)="close()"><app-icon name="x" [size]="16" /></button>
      </div>
      @if (problem()) { <p class="note bad" role="alert">{{ problem() }}</p> }
      <fieldset [disabled]="saving() || !!account()">
        <legend>Family head</legend>
        <div class="g3">
          <label class="field">First name<span class="req-mark" aria-hidden="true">*</span><input name="af-first" aria-required="true" maxlength="80" autocomplete="off" [ngModel]="head().first" (ngModelChange)="setHead({ first: $event })" /></label>
          <label class="field">Last name<span class="req-mark" aria-hidden="true">*</span><input name="af-last" aria-required="true" maxlength="80" autocomplete="off" [ngModel]="head().last" (ngModelChange)="setHead({ last: $event })" /></label>
          <label class="field">Date of birth<span class="req-mark" aria-hidden="true">*</span><input name="af-born" type="date" aria-required="true" [max]="today" [ngModel]="head().born" (ngModelChange)="setHead({ born: $event })" /></label>
          <label class="field">Sex<span class="req-mark" aria-hidden="true">*</span><select name="af-sex" aria-required="true" [ngModel]="head().sex" (ngModelChange)="setHead({ sex: $event })"><option value="">Choose</option>@for (x of sexes; track x) { <option [value]="x">{{ x }}</option> }</select></label>
        </div>
        <!-- DR-40 (24 Dec 2026): the purok they came from, kept on their household as Add resident keeps it; DROMIC asks
             where displaced families come from, and an evacuation order goes by purok. -->
        <div class="g2 g2p">
          <label class="field">Barangay<span class="req-mark" aria-hidden="true">*</span>
            <select name="af-brgy" aria-required="true" [ngModel]="barangay()" (ngModelChange)="barangay.set($event)"><option value="">Choose barangay</option>@for (b of barangays; track b) { <option [value]="b">{{ short(b) }}</option> }</select></label>
          <label class="field">Purok or sitio<input name="af-purok" maxlength="100" placeholder="Optional" autocomplete="off" [ngModel]="purok()" (ngModelChange)="purok.set($event)" /></label>
          <label class="field">Mobile number<input name="af-mobile" inputmode="tel" maxlength="20" placeholder="Optional" autocomplete="off" [ngModel]="mobile()" (ngModelChange)="mobile.set($event)" /></label>
        </div>
      </fieldset>
      @if (canAddOthers()) {
      <fieldset [disabled]="saving()">
        <legend>Others with them</legend>
        @for (o of others(); track $index; let i = $index) {
          <div class="g4">
            <label class="field">First name<span class="req-mark" aria-hidden="true">*</span><input [name]="'af-o-first-' + i" aria-required="true" maxlength="80" autocomplete="off" [disabled]="i < added()" [ngModel]="o.first" (ngModelChange)="setOther(i, { first: $event })" /></label>
            <label class="field">Last name<span class="req-mark" aria-hidden="true">*</span><input [name]="'af-o-last-' + i" aria-required="true" maxlength="80" autocomplete="off" [disabled]="i < added()" [ngModel]="o.last" (ngModelChange)="setOther(i, { last: $event })" /></label>
            <label class="field">Date of birth@if (!o.unknownBorn) {<span class="req-mark" aria-hidden="true">*</span>}<input [name]="'af-o-born-' + i" type="date" [attr.aria-required]="o.unknownBorn ? null : true" [max]="today" [disabled]="i < added() || !!o.unknownBorn" [ngModel]="o.born" (ngModelChange)="setOther(i, { born: $event })" /></label>
            <label class="field">Sex<span class="req-mark" aria-hidden="true">*</span><select [name]="'af-o-sex-' + i" aria-required="true" [disabled]="i < added()" [ngModel]="o.sex" (ngModelChange)="setOther(i, { sex: $event })"><option value="">Choose</option>@for (x of sexes; track x) { <option [value]="x">{{ x }}</option> }</select></label>
            <label class="field">To the head<span class="req-mark" aria-hidden="true">*</span><select [name]="'af-o-rel-' + i" aria-required="true" [disabled]="i < added()" [ngModel]="o.relation" (ngModelChange)="setOther(i, { relation: $event })"><option value="">Choose</option>@for (r of relations; track r) { <option>{{ r }}</option> }</select></label>
            <button type="button" class="x" [disabled]="i < added()" [attr.aria-label]="'Remove person ' + (i + 1)" (click)="remove(i)"><app-icon name="x" [size]="16" /></button>
            <label class="nk"><input type="checkbox" [name]="'af-o-nk-' + i" [disabled]="i < added()" [ngModel]="!!o.unknownBorn" (ngModelChange)="setOther(i, { unknownBorn: $event, born: '' })" />Date of birth not known</label>
          </div>
        }
        <button type="button" class="btn small" (click)="addOther()">+ Add another person</button>
      </fieldset>
      } @else { <p class="fine">Your access adds the family head only. Ask an administrator to add the others in Residents.</p> }
      <div class="foot">
        <button type="button" class="btn" [disabled]="saving()" (click)="close()">Cancel</button>
        <button type="submit" class="btn primary" [disabled]="saving()">{{ saving() ? 'Adding…' : 'Add and check in' }}</button>
      </div>
    </form>
  `,
  styles: `
    .scrim { position: fixed; inset: 0; z-index: 40; background: var(--brand-veil); }
    .dlg { position: fixed; z-index: 41; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(48rem, calc(100vw - var(--s-6))); max-height: calc(100vh - var(--s-7)); overflow: auto; display: flex; flex-direction: column; gap: var(--s-5); padding: var(--s-6); border-radius: var(--r-xl); background: var(--white); box-shadow: var(--shadow); }
    .top { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--s-3); }
    h2 { margin: 0; font-size: var(--fs-xl); font-weight: 600; color: var(--ink); }
    .fine { margin: var(--s-1) 0 0; font-size: var(--fs-sm); color: var(--muted); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); background: var(--rose-50); color: var(--rose); }
    fieldset { border: 0; margin: 0; padding: 0; min-width: 0; display: flex; flex-direction: column; gap: var(--s-3); }
    legend { padding: 0 0 var(--s-2); font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .field { min-width: 0; }
    .field { font-size: var(--fs-sm); font-weight: 500; color: var(--text); }
    .field input, .field select { width: 100%; box-sizing: border-box; min-height: var(--ctl-lg); font-size: var(--fs-md); font-weight: 400; }
    .field input { padding: 0 var(--s-3); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); color: var(--ink); }
    .field input:focus-visible { border-color: var(--brand); }
    .field input:disabled { background: var(--slate-50); color: var(--muted); }
    .g2 { display: grid; gap: var(--s-3); grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .g2p { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .g3 { display: grid; gap: var(--s-3); grid-template-columns: repeat(2, minmax(0, 1fr)) minmax(9rem, 11rem) minmax(6.5rem, 8rem); }
    .g4 { display: grid; gap: var(--s-2); align-items: end; grid-template-columns: repeat(2, minmax(0, 1fr)) minmax(8.5rem, 10rem) minmax(6.5rem, 7.5rem) minmax(7rem, 9rem) auto; }
    .nk { grid-column: 1 / -1; display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--text); cursor: pointer; }
    .nk input { margin: 0; width: 1rem; height: 1rem; accent-color: var(--brand); }
    fieldset .btn { align-self: flex-start; }
    .x { flex: none; width: var(--ctl); height: var(--ctl); border-radius: var(--r-pill); border: 1px solid var(--line); background: var(--white); display: grid; place-items: center; cursor: pointer; color: var(--ink); }
    .foot { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--s-2); }
    @media (max-width: 700px) { .g2, .g3, .g4 { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class AddFamily {
  /** What was typed in the search: a single word that found no one is most likely the family's name. */
  readonly searched = input('');
  /** FI-25: the center's barangay, where most families at its desk come from: Barangay starts on it. */
  readonly centreBarangay = input('', { alias: 'barangay' });
  readonly added$ = output<string>({ alias: 'done' });
  readonly closed = output<void>();
  private readonly registry = inject(RegistryApi);
  private readonly residents = inject(ResidentsApi);
  private readonly access = inject(AccessService);
  protected readonly today = manilaDay();
  protected readonly relations = RELATIONSHIPS;
  protected readonly sexes = SEX;
  protected readonly short = barangayShort;
  protected readonly barangays = (() => {
    const scope = this.access.current().scope,
      all = BARANGAYS.map((b) => b.name).sort((a, b) => a.localeCompare(b));
    return scope === 'lgu' ? all : all.filter((b) => (scope as string[]).includes(b));
  })();
  /** A member is added to the household record, under that page's own access. */
  readonly canAddOthers = computed(() => can(this.access.current(), 'residents', 'Households', 'Edit'));
  private readonly typed = signal<Partial<Person>>({});
  readonly head = computed<Person>(() => {
    const q = this.searched().trim(),
      last = /^[\p{L}'’.-]{2,}$/u.test(q) ? q.charAt(0).toUpperCase() + q.slice(1) : '';
    return { first: '', last, born: '', sex: '', ...this.typed() };
  });
  /** The only barangay in scope, else the center's when it is in scope; once set or chosen, it stays as it is. */
  readonly barangay = linkedSignal<string, string>({
    source: this.centreBarangay,
    computation: (centre, before) =>
      before?.value ||
      (this.barangays.length === 1
        ? this.barangays[0]
        : (this.barangays.find((b) => b.toLowerCase() === centre.trim().toLowerCase()) ?? '')),
  });
  readonly mobile = signal('');
  /** DR-40: the purok or sitio the family came from (optional); saved on the new household. */
  readonly purok = signal('');
  readonly others = signal<Other[]>([]);
  readonly problem = signal('');
  readonly saving = signal(false);
  /** What is already saved, so a second press goes on from there. */
  readonly account = signal('');
  readonly added = signal(0);
  private household = '';
  /** The person whose save got no answer: they may be in the records already. */
  private unsure = -1;

  setHead(change: Partial<Person>) {
    this.typed.update((t) => ({ ...t, ...change }));
  }
  setOther(i: number, change: Partial<Other>) {
    this.others.update((list) => list.map((o, n) => (n === i ? { ...o, ...change } : o)));
  }
  addOther() {
    this.others.update((list) => [...list, { first: '', last: this.head().last, born: '', sex: '', relation: '' }]);
  }
  remove(i: number) {
    this.others.update((list) => list.filter((_, n) => n !== i));
  }
  close() {
    if (this.saving()) return;
    const typed = Object.values(this.typed()).some(Boolean) || this.others().length > 0;
    if (this.account()) {
      // The head is in the records already: go on with them rather than lose them.
      if (confirm(this.name(this.head()) + ' was added. Close without checking in?')) this.closed.emit();
      return;
    }
    if (!typed || confirm('Close and discard what you typed?')) this.closed.emit();
  }
  private name(p: Person) {
    return (p.first.trim() + ' ' + p.last.trim()).trim();
  }
  private missing(): string {
    const gaps = (p: Person & { unknownBorn?: boolean }) => [
      ...(p.first.trim() ? [] : ['First name']),
      ...(p.last.trim() ? [] : ['Last name']),
      ...(p.born || p.unknownBorn ? [] : ['Date of birth']),
      ...(p.sex ? [] : ['Sex']),
    ];
    const h = [...gaps(this.head()), ...(this.barangay() ? [] : ['Barangay'])];
    if (h.length) return 'Family head: fill in ' + h.join(', ') + '.';
    if ([this.head(), ...this.others()].some((p) => p.born > this.today)) return 'A date of birth can’t be after today.';
    if (this.mobile().trim() && !mobileOk(this.mobile())) return 'Mobile number: enter 11 digits starting with 09, or leave it empty.';
    for (const [i, o] of this.others().entries()) {
      const g = [...gaps(o), ...(o.relation ? [] : ['To the head'])];
      if (g.length) return 'Person ' + (i + 2) + ': fill in ' + g.join(', ') + ', or remove them.';
    }
    return '';
  }
  async save() {
    if (this.saving()) return;
    this.problem.set(this.missing());
    if (this.problem()) return;
    this.saving.set(true);
    const h = this.head();
    let at = this.name(h);
    try {
      if (!this.account()) {
        const r = await this.registry.addResident({
          firstName: h.first.trim(),
          lastName: h.last.trim(),
          birthdate: h.born,
          sex: h.sex,
          barangay: this.barangay(),
          purok: this.purok().trim() || null,
          mobile: this.mobile().trim() || null,
          classes: senior(h.born) ? ['Senior Citizen'] : [],
        });
        this.account.set(r.id);
      }
      if (!this.household) {
        this.household = (await this.residents.resident(this.account())).householdId ?? '';
        if (!this.household) throw Error('Their household couldn’t be read. Search for them by name to check them in.');
      }
      for (const o of this.others().slice(this.added())) {
        at = this.name(o);
        try {
          await this.residents.addMember(this.household, {
            full_name: at,
            relationship_to_head: o.relation,
            birthdate: o.unknownBorn ? null : o.born,
            sex: o.sex,
            ...(senior(o.born) && { is_senior_citizen: true }),
          });
        } catch (e) {
          // The last try got no answer but was saved: the server lists them already, so go on.
          const saved = e instanceof ApiError && e.code === 'MEMBER_EXISTS' && this.unsure === this.added();
          if (e instanceof ApiError && e.status === 0) this.unsure = this.added();
          if (!saved) throw e;
        }
        this.added.update((n) => n + 1);
      }
      const family = (await this.residents.household(this.household)).families[0]?.id;
      if (!family) throw Error('The family was added. Search for it by name to check it in.');
      this.added$.emit(family);
    } catch (e) {
      if (!this.account() && e instanceof ApiError && e.status === 0)
        return this.problem.set(
          'No answer came, so ' + at + ' may have been added. Close this and search for them before adding them again.',
        );
      const why = e instanceof Error && e.constructor === Error ? e.message : describeError(e, ADD_RESIDENT_LABELS);
      this.problem.set((this.account() && this.others().length ? at + ' wasn’t added: ' : '') + why);
    } finally {
      this.saving.set(false);
    }
  }
}
