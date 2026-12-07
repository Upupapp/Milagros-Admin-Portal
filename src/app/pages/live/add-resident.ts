import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { describeError } from '../../core/api-client';
import { BARANGAYS } from '../../core/barangays';
import { tabByKey } from '../../core/nav';
import { RegistryApi, canAddResident } from '../../core/registry-api';
import { CIVIL_STATUS, CLASSES, EDUCATION, SEX } from '../../core/residents-api';
import { PageFrame } from '../page-frame';
import { Toasts } from '../../core/toast';

/**
 * Residents › Resident registry › Add resident (API mode): Esperanza's "New resident" (Kim, 24 Nov 2026). Makes one
 * registry record by hand, with its household, for someone who has not signed up (a walk-in at the barangay hall).
 * Needs Edit on the Resident registry. The same name and birth date in the barangay are refused with the record's number.
 */
@Component({
  selector: 'app-add-resident',
  imports: [PageFrame, RouterLink],
  template: `
    <app-page-frame [tab]="tab" active="resident-registry" title="Add resident" desc="One resident who has not signed up, entered by staff. They can sign up in the app later." [live]="true">
      <a inBanner class="btn light" routerLink="/residents/resident-registry">Back to the registry</a>
    </app-page-frame>
    @if (!allowed()) { <p class="card" role="status">Your access does not include adding residents. Ask the person who manages Access control for Edit on the Resident registry.</p> } @else {
    <form class="card stack rise" style="gap: var(--s-3)" (submit)="$event.preventDefault(); save()" aria-labelledby="ar-h">
      <h2 id="ar-h">Resident details</h2>
      <div class="form">
        <label>First name<input required maxlength="80" [value]="f().firstName" (input)="set('firstName', $any($event.target).value)" /></label>
        <label>Middle name<input maxlength="80" [value]="f().middleName" (input)="set('middleName', $any($event.target).value)" /></label>
        <label>Last name<input required maxlength="80" [value]="f().lastName" (input)="set('lastName', $any($event.target).value)" /></label>
        <label>Suffix<input maxlength="10" list="ar-suffixes" [value]="f().suffix" (input)="set('suffix', $any($event.target).value)" placeholder="Optional: Jr., Sr., III" /></label>
        <datalist id="ar-suffixes">@for (s of suffixes; track s) { <option [value]="s"></option> }</datalist>
        <label>Birth date<input required type="date" [max]="today" [value]="f().birthdate" (input)="set('birthdate', $any($event.target).value)" /></label>
        <label>Sex<select [value]="f().sex" (change)="set('sex', $any($event.target).value)"><option value="">Not recorded</option>@for (s of sexes; track s) { <option [value]="s">{{ s }}</option> }</select></label>
        <label>Civil status<select [value]="f().civilStatus" (change)="set('civilStatus', $any($event.target).value)"><option value="">Not recorded</option>@for (s of civil; track s) { <option [value]="s">{{ s }}</option> }</select></label>
        <label>Barangay<select required [value]="f().barangay" (change)="set('barangay', $any($event.target).value)"><option value="">Choose…</option>@for (b of barangays; track b) { <option [value]="b">{{ b }}</option> }</select></label>
        <label>Purok / sitio<input maxlength="100" [value]="f().purok" (input)="set('purok', $any($event.target).value)" /></label>
        <label>Address<input maxlength="200" [value]="f().address" (input)="set('address', $any($event.target).value)" placeholder="House no. / street" /></label>
        <label>Mobile number<input inputmode="numeric" maxlength="20" [value]="f().mobile" (input)="set('mobile', $any($event.target).value)" placeholder="09XXXXXXXXX (optional)" /></label>
        <label>Occupation<input maxlength="100" [value]="f().occupation" (input)="set('occupation', $any($event.target).value)" /></label>
        <label>Educational attainment<select [value]="f().education" (change)="set('education', $any($event.target).value)"><option value="">Not recorded</option>@for (s of education; track s) { <option [value]="s">{{ s }}</option> }</select></label>
      </div>
      <fieldset class="secs"><legend>Sectors</legend>
        @for (c of classes; track c) { <label class="chk"><input type="checkbox" [checked]="picked().includes(c)" (change)="toggle(c)" />{{ c }}</label> }
      </fieldset>
      @if (picked().includes('Farmer') || picked().includes('Fisherfolk')) {
        <div class="form">
          @if (picked().includes('Farmer')) { <label>RSBSA no. (DA)<input maxlength="40" [value]="f().rsbsa" (input)="set('rsbsa', $any($event.target).value)" /></label> }
          @if (picked().includes('Fisherfolk')) { <label>FishR no. (BFAR)<input maxlength="40" [value]="f().fishr" (input)="set('fishr', $any($event.target).value)" /></label> }
        </div>
      }
      <p class="muted">The record starts as Unverified, without a sign-in, and gets its household. When this person signs up in the app, the registry flags the two records as a possible duplicate to settle.</p>
      @if (err()) { <p class="err" role="alert">{{ err() }}</p> }
      <div class="wrap" style="gap: var(--s-2)">
        <button type="submit" class="btn primary" [disabled]="busy() || !ready()">{{ busy() ? 'Adding…' : 'Add to the registry' }}</button>
        <a class="btn" routerLink="/residents/resident-registry">Cancel</a>
      </div>
    </form>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .form { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--s-2); }
    .form label { display: flex; flex-direction: column; gap: var(--s-1); font-weight: 600; font-size: var(--fs-sm); }
    .form select, .form input { min-height: var(--ctl-sm); padding: 0 var(--s-2); border: 1px solid var(--muted); border-radius: var(--r-sm); font: inherit; background: var(--white); }
    .secs { border: 0; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: var(--s-2) var(--s-4); } .secs legend { font-weight: 600; margin-bottom: var(--s-1); }
    .chk { display: inline-flex; align-items: center; gap: var(--s-1); }
    .err { color: var(--rose); margin: 0; }
  `,
})
export class AddResident {
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly api = inject(RegistryApi);
  private readonly router = inject(Router);
  protected readonly tab = tabByKey('residents')!;
  protected readonly allowed = computed(() => !!this.access.signedIn() && canAddResident(this.access.current()));
  protected readonly sexes = SEX;
  protected readonly civil = CIVIL_STATUS;
  protected readonly education = EDUCATION;
  protected readonly classes = CLASSES;
  protected readonly today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  protected readonly barangays = (() => {
    const scope = this.access.current().scope;
    const all = BARANGAYS.map((b) => b.name).sort((a, b) => a.localeCompare(b));
    return scope === 'lgu' ? all : all.filter((b) => (scope as string[]).includes(b));
  })();
  protected readonly suffixes = ['Jr.', 'Sr.', 'II', 'III', 'IV'];
  protected readonly f = signal({
    firstName: '',
    middleName: '',
    lastName: '',
    suffix: '',
    birthdate: '',
    sex: '',
    civilStatus: '',
    barangay: this.access.scopeFilter() === 'ALL' ? '' : this.access.scopeFilter(),
    purok: '',
    address: '',
    mobile: '',
    occupation: '',
    education: '',
    rsbsa: '',
    fishr: '',
  });
  protected readonly picked = signal<string[]>([]);
  protected readonly busy = signal(false);
  protected readonly err = signal('');
  protected readonly ready = computed(() => {
    const v = this.f();
    return !!(v.firstName.trim() && v.lastName.trim() && v.birthdate && v.barangay);
  });

  protected set(k: keyof ReturnType<typeof this.f>, v: string) {
    this.f.update((x) => ({ ...x, [k]: v }));
  }
  protected toggle(c: string) {
    this.picked.update((p) => (p.includes(c) ? p.filter((x) => x !== c) : [...p, c]));
  }
  protected async save() {
    if (!this.ready() || this.busy()) return;
    const v = this.f(),
      t = (s: string) => s.trim() || null;
    this.busy.set(true);
    this.err.set('');
    try {
      const r = await this.api.addResident({
        firstName: v.firstName.trim(),
        middleName: t(v.middleName),
        lastName: v.lastName.trim(),
        suffix: t(v.suffix),
        birthdate: v.birthdate,
        sex: t(v.sex),
        civilStatus: t(v.civilStatus),
        barangay: v.barangay,
        purok: t(v.purok),
        address: t(v.address),
        mobile: t(v.mobile),
        occupation: t(v.occupation),
        education: t(v.education),
        classes: this.picked(),
        rsbsa_no: this.picked().includes('Farmer') ? t(v.rsbsa) : null,
        fishr_no: this.picked().includes('Fisherfolk') ? t(v.fishr) : null,
      });
      // The toast stays across the move to the new record's page.
      this.toasts.success('Resident added' + (r.resident_no ? ' as ' + r.resident_no : '') + '.');
      await this.router.navigate(['/residents/resident', r.id]);
    } catch (e) {
      this.err.set(describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
}
