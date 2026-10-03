import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can } from '../core/access';
import { ResidentStore } from '../core/resident-store';
import { DETAIL_CSS, Icon } from '../core/ui';

const STEPS = ['Resident', 'Check the details', 'Validity'];
const WHY_ACTIVE = ['A detail on the card was corrected', 'The resident changed phones'];

/** Issues a Resident ID again: a new validity for a verified resident. A first ID is issued on verification. */
@Component({
  selector: 'app-id-issue',
  imports: [RouterLink, Icon],
  template: `
    <section class="banner rise">
      <span class="chip"><app-icon name="id" [size]="24" /></span>
      <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
        <h1>Issue a Resident ID</h1>
        <p>For a verified resident whose ID expired, was suspended, or needs a correction. A first ID is issued automatically when a resident is verified.</p>
      </div>
      <a class="btn" routerLink="/digital-id/resident-ids">Cancel</a>
    </section>

    @if (!allowed()) {
      <p class="card muted">You can view Resident IDs, but your access does not include: Issue.</p>
    } @else {
      <ol class="stepper" aria-label="Steps">
        @for (s of names; track s; let i = $index) { <li [class.done]="i < step()" [class.now]="i === step()"><span>{{ i + 1 }}</span>{{ s }}</li> }
      </ol>
      <section class="card stack" style="gap: var(--s-3)" [attr.aria-label]="names[step()]">
        <h2>{{ names[step()] }}</h2>
        @switch (step()) {
          @case (0) {
            <label class="field" style="max-width: 460px">Verified resident
              <select (change)="choose($any($event.target).value)">
                <option value="">Choose a resident</option>
                @for (r of residents(); track r.id) { <option [value]="r.id" [selected]="r.id === chosen()">{{ r.name }} · Brgy. {{ r.barangay }} · {{ r.card.status }}</option> }
              </select>
            </label>
            @if (suspended()) { <p class="note warn" role="status">This ID is suspended. Reinstate it on the ID's page first; issuing again does not lift a suspension.</p> }
            <p class="muted">Only verified residents in your barangays are listed. Someone still waiting is verified from the Residents tab.</p>
          }
          @case (1) {
            @if (rec(); as r) {
              <dl class="facts">
                <div><dt>Name</dt><dd>{{ r.name }}</dd></div>
                <div><dt>Resident ID number</dt><dd>{{ r.id }} · stays the same</dd></div>
                <div><dt>Barangay</dt><dd>{{ r.barangay }}</dd></div>
                <div><dt>Address</dt><dd>{{ r.address }}</dd></div>
                <div><dt>Birth date</dt><dd>{{ r.birthdate }}</dd></div>
                <div><dt>Current ID</dt><dd>{{ r.card.status }} · valid until {{ r.card.until }}</dd></div>
              </dl>
              <p class="muted">Something wrong? @if (canSeeResident()) { <a [routerLink]="['/residents/resident', r.id]">Correct it on the resident's page</a> first, then come back. } @else { Ask someone with access to Residents to correct it first. }</p>
              <label class="tick"><input type="checkbox" [checked]="checked()" (change)="checked.set(!checked())" /> These details are right for the card</label>
            }
          }
          @case (2) {
            <fieldset class="choice"><legend>Why is it being issued again?</legend>
              @for (w of why(); track w) { <label class="tick"><input type="radio" name="why" [checked]="reason() === w" (change)="reason.set(w)" /> {{ w }}</label> }
            </fieldset>
            <label class="field" style="max-width: 260px">Valid for
              <select (change)="years.set(+$any($event.target).value)">@for (y of [1, 3, 5]; track y) { <option [value]="y" [selected]="y === years()">{{ y }} {{ y === 1 ? 'year' : 'years' }}</option> }</select>
            </label>
            <p class="note">The new ID is valid until <b>{{ until() }}</b>. The old one stops working as soon as this is issued.</p>
          }
        }
        <div class="wrap nav">
          <button type="button" class="btn" [disabled]="step() === 0" (click)="step.set(step() - 1)">Back</button>
          <span style="flex: 1"></span>
          @if (step() < 2) { <button type="button" class="btn primary" [disabled]="step() === 0 ? !rec() || suspended() : !checked()" (click)="step.set(step() + 1)">Next: {{ names[step() + 1] }}</button> }
          @else { <button type="button" class="btn primary" [disabled]="!reason()" (click)="issue()">Issue the ID</button> }
        </div>
      </section>
    }
  `,
  styles: [DETAIL_CSS, `.choice { margin: 0; padding: var(--s-2) var(--s-3); border: 1px solid #e2e8f0; border-radius: var(--r-md); } .choice legend { padding: 0 var(--s-1); font-size: var(--fs-sm); color: var(--slate); }`],
})
export class IdIssue {
  private readonly access = inject(AccessService);
  private readonly store = inject(ResidentStore);
  private readonly router = inject(Router);
  protected readonly names = STEPS;
  /** An expired ID is renewed; an active one is replaced for a stated reason. */
  protected readonly why = computed(() => (this.rec()?.card.status === 'Expired' ? ['The ID expired'] : WHY_ACTIVE));
  protected readonly suspended = computed(() => this.rec()?.card.status === 'Suspended');
  protected readonly canSeeResident = computed(() => !!this.rec() && this.store.forResidents().some((r) => r.id === this.rec()!.id));
  protected readonly chosen = signal(inject(ActivatedRoute).snapshot.queryParamMap.get('for') ?? '');
  protected readonly step = signal(0);
  protected readonly checked = signal(false);
  protected readonly reason = signal('');
  protected readonly years = signal(3);

  protected readonly allowed = computed(() => can(this.access.current(), 'digital-id', 'Milagros Resident ID', 'Issue'));
  protected readonly residents = computed(() => this.store.forIds().filter((r) => r.status === 'Verified'));
  protected readonly rec = computed(() => this.residents().find((r) => r.id === this.chosen()) ?? null);
  protected readonly until = computed(() => ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][new Date().getMonth()] + ' ' + (new Date().getFullYear() + this.years()));

  /** A different resident needs their own confirmation and reason. */
  protected choose(id: string) {
    this.chosen.set(id);
    this.checked.set(false);
    this.reason.set('');
  }

  protected issue() {
    const r = this.rec();
    if (!r || !this.allowed() || !this.checked() || !this.why().includes(this.reason()) || this.suspended()) return;
    const d = new Date();
    const today = d.getDate() + ' ' + this.until().slice(0, 3) + ' ' + d.getFullYear();
    this.store.setCard(r, { status: 'Active', reason: '', issued: today, until: this.until() }, 'Resident ID issued again, valid until ' + this.until() + ': ' + this.reason(), this.access.actor());
    void this.router.navigate(['/digital-id/card', r.id]);
  }
}
