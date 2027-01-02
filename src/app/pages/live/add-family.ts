import { Component, ElementRef, Injector, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AccessService, can } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { noAnswer } from '../../core/lost-answer';
import { BARANGAYS, barangayShort } from '../../core/barangays';
import { Clock } from '../../core/clock';
import { optionLabel } from '../../core/display-text';
import { RegistryApi } from '../../core/registry-api';
import { RELATIONSHIPS, ResidentsApi, SEX, ageFrom } from '../../core/residents-api';
import { Icon } from '../../core/ui';
import { DialogKeys } from '../dialog';
import { revealAlert } from '../reveal-alert';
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
  /**
   * FI-25 (24 Dec 2026): no papers and nobody knows the date. The person is saved without one, as the app's member form
   * allows. Since 27 Dec 2026 the head too: in a disaster a family isn't left at the door for a date that is added later.
   */
  unknownBorn?: boolean;
}
interface Other extends Person {
  relation: string;
}
/**
 * What Add family hands to the check-in page once everyone is saved. `family` is '' when the family's record couldn't be
 * read under this person's access: the page then finds them by the head's name.
 */
export interface AddedFamily {
  family: string;
  /** "Ernesto Villareal" */
  head: string;
  /** The family's name as typed for the head ("Villareal"). */
  last: string;
  people: number;
  /** MM-RES-2026-0031, when the server gave it. */
  residentNo: string;
  /** Who was saved without a date of birth: the check-in page says it is still to be added. */
  noBirthDate?: string[];
}
const mobileOk = (s: string) => /^(?:\+?63|0)?9\d{9}$/.test(s.replace(/[\s\-().]/g, ''));
const senior = (born: string) => (ageFrom(born) ?? 0) >= 60;

/**
 * Adds a family that is not in the records yet, from the check-in page (Kim, 16 Dec 2026): only what a check-in needs.
 * It uses the portal's own Add resident and Add a member, so the same access, checks and history apply. They are saved
 * one by one: if one is refused, the rest is kept and pressing the button again goes on from there.
 *
 * Test matrix S2.22, S3.12, S5.7 (25 Dec 2026): at a crowded desk the dialog sat on the filled form for many seconds
 * (once past 40) with nothing saying the head was saved, so staff would press Add again. Now it says what it is saving,
 * says the head is saved as soon as they are, never saves again once it has handed the family over, and brings a
 * refusal into view (it showed at the top of a scrolled dialog).
 */
@Component({
  selector: 'app-add-family',
  imports: [DialogKeys, FormsModule, Icon],
  template: `
    <div class="scrim" (click)="close()"></div>
    <form class="dlg" role="dialog" aria-modal="true" aria-labelledby="af-t" appDialog (dismiss)="close()" (ngSubmit)="save()">
      <div class="top">
        <div><h2 id="af-t">Add family</h2><p class="fine">Only what a check-in needs. The rest can be added later in Residents.</p></div>
        <button type="button" class="x" aria-label="Close" (click)="close()"><app-icon name="x" [size]="16" /></button>
      </div>
      @if (account()) { <p class="did-note" role="status">{{ savedLine() }}</p> }
      @if (problem()) { <p class="note bad" role="alert" data-reveal>{{ problem() }}</p> }
      <!-- Edge check J12 (25 Dec 2026): the head is saved and one of the others is refused: the family is never left half
           made at the desk with no way on. -->
      @if (refused(); as r) { <button type="button" class="btn small goon" [disabled]="saving()" (click)="goOnWithout()">Check in the family without {{ r }}</button> }
      <fieldset [disabled]="saving() || !!account()">
        <legend>Family head</legend>
        <div class="g3">
          <label class="field">First name<span class="req-mark" aria-hidden="true">*</span><input name="af-first" data-dialog-start aria-required="true" maxlength="80" autocomplete="off" [ngModel]="head().first" (ngModelChange)="setHead({ first: $event })" /></label>
          <label class="field">Last name<span class="req-mark" aria-hidden="true">*</span><input name="af-last" aria-required="true" maxlength="80" autocomplete="off" [ngModel]="head().last" (ngModelChange)="setHead({ last: $event })" /></label>
          <label class="field">Date of birth@if (!head().unknownBorn) {<span class="req-mark" aria-hidden="true">*</span>}<input name="af-born" type="date" [attr.aria-required]="head().unknownBorn ? null : true" [max]="today()" [disabled]="!!head().unknownBorn" [ngModel]="head().born" (ngModelChange)="setHead({ born: $event })" /></label>
          <label class="field">Sex<span class="req-mark" aria-hidden="true">*</span><select name="af-sex" aria-required="true" [ngModel]="head().sex" (ngModelChange)="setHead({ sex: $event })"><option value="">Choose</option>@for (x of sexes; track x) { <option [value]="x">{{ optionLabel(x) }}</option> }</select></label>
          <label class="nk"><input type="checkbox" name="af-nk" [ngModel]="!!head().unknownBorn" (ngModelChange)="setHead({ unknownBorn: $event, born: '' })" />Date of birth not known</label>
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
            <label class="field">Date of birth@if (!o.unknownBorn) {<span class="req-mark" aria-hidden="true">*</span>}<input [name]="'af-o-born-' + i" type="date" [attr.aria-required]="o.unknownBorn ? null : true" [max]="today()" [disabled]="i < added() || !!o.unknownBorn" [ngModel]="o.born" (ngModelChange)="setOther(i, { born: $event })" /></label>
            <label class="field">Sex<span class="req-mark" aria-hidden="true">*</span><select [name]="'af-o-sex-' + i" aria-required="true" [disabled]="i < added()" [ngModel]="o.sex" (ngModelChange)="setOther(i, { sex: $event })"><option value="">Choose</option>@for (x of sexes; track x) { <option [value]="x">{{ optionLabel(x) }}</option> }</select></label>
            <label class="field">To the head<span class="req-mark" aria-hidden="true">*</span><select [name]="'af-o-rel-' + i" aria-required="true" [disabled]="i < added()" [ngModel]="o.relation" (ngModelChange)="setOther(i, { relation: $event })"><option value="">Choose</option>@for (r of relations; track r) { <option>{{ r }}</option> }</select></label>
            <button type="button" class="x" [disabled]="i < added()" [attr.aria-label]="'Remove person ' + (i + 1)" (click)="remove(i)"><app-icon name="x" [size]="16" /></button>
            <label class="nk"><input type="checkbox" [name]="'af-o-nk-' + i" [disabled]="i < added()" [ngModel]="!!o.unknownBorn" (ngModelChange)="setOther(i, { unknownBorn: $event, born: '' })" />Date of birth not known</label>
          </div>
        }
        <button type="button" class="btn small" (click)="addOther()">+ Add another person</button>
      </fieldset>
      } @else { <p class="fine">Your access adds the family head only. Ask an administrator to add the others in Residents.</p> }
      <div class="foot">
        @if (step()) { <p class="fine grow" role="status" aria-live="polite">{{ step() }}</p> }
        <button type="button" class="btn" [disabled]="saving()" (click)="close()">Cancel</button>
        <button type="submit" class="btn primary" [disabled]="saving()" [attr.aria-busy]="saving()">{{ saving() ? 'Adding…' : 'Add and check in' }}</button>
      </div>
    </form>
  `,
  styles: `
    .scrim { position: fixed; inset: 0; z-index: 40; background: var(--brand-veil); }
    .dlg { position: fixed; z-index: 41; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(54rem, calc(100vw - var(--s-6))); max-height: calc(100vh - var(--s-7)); overflow: auto; display: flex; flex-direction: column; gap: var(--s-5); padding: var(--s-6); border-radius: var(--r-xl); background: var(--white); box-shadow: var(--shadow); }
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
    .g3 { display: grid; gap: var(--s-3); grid-template-columns: repeat(2, minmax(0, 1fr)) minmax(9rem, 11rem) minmax(9.5rem, 10rem); }
    /* The sex column holds "Prefer not to say" (2 Jan 2027). */
    .g4 { display: grid; gap: var(--s-2); align-items: end; grid-template-columns: repeat(2, minmax(0, 1fr)) 9rem 9.5rem 8rem auto; }
    .nk { grid-column: 1 / -1; display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--text); cursor: pointer; }
    .nk input { margin: 0; width: 1rem; height: 1rem; accent-color: var(--brand); }
    @media (pointer: coarse) { .nk { min-height: var(--ctl-sm); } }
    fieldset .btn, .goon { align-self: flex-start; }
    .x { flex: none; width: var(--ctl); height: var(--ctl); border-radius: var(--r-pill); border: 1px solid var(--line); background: var(--white); display: grid; place-items: center; cursor: pointer; color: var(--ink); }
    .foot { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: var(--s-2); }
    .foot .fine { margin: 0; }
    .grow { flex: 1 1 12rem; }
    @media (max-width: 920px) { .g4 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 700px) { .g2, .g3, .g4 { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class AddFamily {
  /** What was typed in the search: a single word that found no one is most likely the family's name. */
  readonly searched = input('');
  /** FI-25: the center's barangay, where most families at its desk come from: Barangay starts on it. */
  readonly centreBarangay = input('', { alias: 'barangay' });
  readonly added$ = output<AddedFamily>({ alias: 'done' });
  readonly closed = output<void>();
  private readonly registry = inject(RegistryApi);
  private readonly residents = inject(ResidentsApi);
  private readonly access = inject(AccessService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly clock = inject(Clock);
  protected readonly today = this.clock.today;
  protected readonly relations = RELATIONSHIPS;
  protected readonly sexes = SEX;
  /** "Prefer not" is shown as "Prefer not to say". */
  protected readonly optionLabel = optionLabel;
  protected readonly short = barangayShort;
  protected readonly barangays = (() => {
    const scope = this.access.current().scope,
      all = BARANGAYS.map((b) => b.name).sort((a, b) => a.localeCompare(b));
    return scope === 'lgu' ? all : all.filter((b) => (scope as string[]).includes(b));
  })();
  /** Whoever works the check-in desk adds the whole family (S2, decided 26 Dec 2026); so does whoever edits Households. */
  readonly canAddOthers = computed(() => {
    const p = this.access.current(),
      desk = ['Register evacuees', 'Manage evacuation', 'View evacuee needs'].every((a) => can(p, 'sakuna', 'Evacuee monitoring', a));
    return desk || can(p, 'residents', 'Households', 'Edit');
  });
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
  /** J12: who the server refused after the head was saved ("Baby Villareal"), so the desk can go on without them. */
  readonly refused = signal('');
  /** What is already saved, so a second press goes on from there. */
  readonly account = signal('');
  readonly residentNo = signal('');
  readonly added = signal(0);
  /** S2.22: what the save is doing now ("Adding Lorna Villareal (2 of 4)…"), beside the button. */
  readonly step = signal('');
  /** "Ernesto Villareal is saved (MM-RES-2026-0031)." as soon as the head is, so nobody adds them again. */
  readonly savedLine = computed(() => {
    const n = this.added(),
      no = this.residentNo();
    return (
      this.name(this.head()) +
      (n ? ' and ' + (n === 1 ? '1 other' : n + ' others') + ' are' : ' is') +
      ' saved' +
      (no ? ' (' + no + ')' : '') +
      '.'
    );
  });
  private household = '';
  private family = '';
  /** The family was handed to the check-in: the dialog never saves again, so a second press can't add them twice. */
  private finished = false;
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
    this.refused.set('');
  }
  /** The refused person (the first one not saved yet) is left out; the rest are saved and the family is checked in. */
  goOnWithout() {
    if (this.saving() || !this.refused()) return;
    this.remove(this.added());
    void this.save();
  }
  close() {
    if (this.saving()) return;
    if (this.account()) {
      // The head is in the records already: go on with them rather than lose them.
      if (confirm(this.name(this.head()) + ' was added. Close without checking in?')) this.closed.emit();
      return;
    }
    if (!this.hasTyped() || confirm('Close and discard what you typed?')) this.closed.emit();
  }
  /** Something typed or chosen here would be lost: the page around it asks too, before Back leaves it. */
  hasTyped(): boolean {
    return Object.values(this.typed()).some(Boolean) || this.others().length > 0 || !!(this.mobile().trim() || this.purok().trim());
  }
  private name(p: Person) {
    return (p.first.trim() + ' ' + p.last.trim()).trim();
  }
  private missing(): string {
    const gaps = (p: Person) => [
      ...(p.first.trim() ? [] : ['First name']),
      ...(p.last.trim() ? [] : ['Last name']),
      ...(p.born || p.unknownBorn ? [] : ['Date of birth']),
      ...(p.sex ? [] : ['Sex']),
    ];
    const h = [...gaps(this.head()), ...(this.barangay() ? [] : ['Barangay'])];
    if (h.length) return 'Family head: fill in ' + h.join(', ') + '.';
    if ([this.head(), ...this.others()].some((p) => p.born > this.today())) return 'A date of birth can’t be after today.';
    if (this.mobile().trim() && !mobileOk(this.mobile())) return 'Mobile number: enter 11 digits starting with 09, or leave it empty.';
    for (const [i, o] of this.others().entries()) {
      const g = [...gaps(o), ...(o.relation ? [] : ['To the head'])];
      if (g.length) return 'Person ' + (i + 2) + ': fill in ' + g.join(', ') + ', or remove them.';
    }
    return '';
  }
  async save() {
    if (this.saving() || this.finished) return;
    this.clock.tick();
    this.refused.set('');
    this.problem.set(this.missing());
    if (this.problem()) return this.reveal();
    this.saving.set(true);
    const h = this.head();
    let at = this.name(h),
      stage: 'head' | 'household' | 'member' | 'family' = 'head';
    try {
      if (!this.account()) {
        this.step.set('Saving ' + at + '…');
        const r = await this.registry.addResident({
          firstName: h.first.trim(),
          lastName: h.last.trim(),
          birthdate: h.unknownBorn ? null : h.born,
          sex: h.sex,
          barangay: this.barangay(),
          purok: this.purok().trim() || null,
          mobile: this.mobile().trim() || null,
          classes: senior(h.born) ? ['Senior Citizen'] : [],
        });
        this.account.set(r.id);
        this.residentNo.set(r.resident_no ?? '');
      }
      stage = 'household';
      if (!this.household) {
        this.step.set('Opening their household…');
        // S2.22: the household is read by the head's account, which the server looks up itself. Reading the resident's
        // record first refreshed the whole registry on the server, which for someone with every barangay took most of a
        // minute on staging. The household's family is in the same answer.
        const hh = await this.residents.household(this.account());
        this.household = hh.id;
        this.family = hh.families?.[0]?.id ?? '';
      }
      const all = this.others().length + 1;
      for (const o of this.others().slice(this.added())) {
        at = this.name(o);
        stage = 'member';
        this.step.set('Adding ' + at + ' (' + (this.added() + 2) + ' of ' + all + ')…');
        try {
          const hh = await this.residents.addMember(this.household, {
            full_name: at,
            relationship_to_head: o.relation,
            birthdate: o.unknownBorn ? null : o.born,
            sex: o.sex,
            ...(senior(o.born) && { is_senior_citizen: true }),
          });
          this.family = hh?.families?.[0]?.id || this.family;
        } catch (e) {
          // The last try got no answer but was saved: the server lists them already, so go on.
          const saved = e instanceof ApiError && e.code === 'MEMBER_EXISTS' && this.unsure === this.added();
          if (noAnswer(e)) this.unsure = this.added();
          if (!saved) throw e;
        }
        this.added.update((n) => n + 1);
      }
      stage = 'family';
      if (!this.family) this.family = (await this.residents.household(this.household)).families?.[0]?.id ?? '';
      if (!this.family) throw Error('The family is saved. Close this and search for them by name to check them in.');
      this.finish(this.family);
    } catch (e) {
      // Everyone is saved but their household can't be read under this person's access: the check-in finds them by name.
      if (
        (stage === 'household' || stage === 'family') &&
        this.added() >= this.others().length &&
        e instanceof ApiError &&
        (e.status === 403 || e.status === 404)
      )
        return this.finish('');
      this.problem.set(this.refusal(e, stage, at));
      // Not when no answer came: they may be saved, so pressing Add again checks.
      if (stage === 'member' && !noAnswer(e)) this.refused.set(at);
      this.reveal();
    } finally {
      this.saving.set(false);
      this.step.set('');
    }
  }
  private refusal(e: unknown, stage: string, at: string): string {
    if (!this.account() && noAnswer(e))
      return 'No answer came, so ' + at + ' may have been added. Close this and search for them before adding them again.';
    if (!this.account() && e instanceof ApiError && e.code === 'ALREADY_IN_REGISTRY')
      return (
        at +
        ' is in the records already. Close this and search for them by name to check them in. If the search doesn’t show them, add another person of the family as the head, also a child. If nobody else came, write their name on paper and ask the Super Admin to correct the record.'
      );
    if (stage === 'member' && noAnswer(e))
      return 'No answer came, so ' + at + ' may have been added. Press Add and check in again to go on; nobody is added twice.';
    // J12: an older server counts its days in UTC, so until 8:00 AM it refuses a baby born today.
    const born = stage === 'member' ? this.others()[this.added()]?.born : '';
    if (e instanceof ApiError && e.code === 'INVALID_BIRTHDATE' && born === this.today())
      return (
        at +
        ' wasn’t added: before 8:00 AM the server can refuse a birth date of today. Tick “Date of birth not known” for them now and press Add and check in, then write the date in Residents later.'
      );
    const why = e instanceof Error && e.constructor === Error ? e.message : describeError(e, ADD_RESIDENT_LABELS);
    return stage === 'member' ? at + ' wasn’t added: ' + why + ' Press Add and check in again to go on; nobody is added twice.' : why;
  }
  private finish(family: string) {
    this.finished = true;
    const h = this.head(),
      noBirthDate = [h, ...this.others()].filter((o) => o.unknownBorn).map((o) => this.name(o));
    this.added$.emit({
      family,
      head: this.name(h),
      last: h.last.trim(),
      people: 1 + this.others().length,
      residentNo: this.residentNo(),
      ...(noBirthDate.length && { noBirthDate }),
    });
  }
  /** A refusal shows at the top of the dialog, which may be scrolled down to the button: it is brought into view. */
  private reveal() {
    revealAlert(this.host, this.injector);
  }
}
