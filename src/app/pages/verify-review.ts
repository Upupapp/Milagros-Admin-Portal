import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can } from '../core/access';
import { optionLabel } from '../core/display-text';
import { ResidentStore, VERIFY_REJECTIONS } from '../core/resident-store';
import { Icon } from '../core/ui';
import { NotHere } from './not-here';
import { SampleNotice } from './sample-notice';
import { Toasts } from '../core/toast';
import { sectorsOfClasses } from '../core/sectors';
import { SectorChips } from './sector-chips';

const STEPS = ['Personal details', 'Valid ID', 'Face check', 'Residency', 'Decision'];

/**
 * The verification review, in the order the resident registered: details, valid ID, face check, then
 * whether they live in the barangay. The last step approves, or rejects with a reason the resident reads.
 */
@Component({
  selector: 'app-verify-review',
  host: { class: 'detail' },
  imports: [RouterLink, Icon, NotHere, SampleNotice, SectorChips],
  template: `
    <app-sample-notice />
    @if (rec(); as r) {
      <section class="banner rise">
        <span class="chip"><app-icon name="check" [size]="24" /></span>
        <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
          <h1>Review: {{ r.name }}</h1>
          <p>Brgy. {{ r.barangay }} · {{ r.queue }}{{ r.waiting ? ' · waiting ' + r.waiting : '' }}</p>
        </div>
        <a class="btn" [routerLink]="['/residents/resident', r.id]" [queryParams]="{ view: 'verification' }">Cancel</a>
      </section>

      @if (!open()) {
        <p class="card muted">{{ r.queue === 'Verified' ? 'This resident is already verified.' : r.queue === 'Rejected' ? 'This verification was rejected. It can be reviewed again once the resident resubmits.' : r.queue === 'Under Review' ? 'On hold: this sign-up looks like an existing resident. The pair must be settled under Duplicate accounts first.' : 'You can view this, but your access does not include: Verify.' }}</p>
      } @else {
        <ol class="stepper" aria-label="Steps">
          @for (s of names; track s; let i = $index) { <li [class.done]="i < step()" [class.now]="i === step()" [attr.aria-current]="i === step() ? 'step' : null"><span>{{ i + 1 }}</span>{{ s }}</li> }
        </ol>

        <section class="card stack" style="gap: var(--s-3)" [attr.aria-label]="names[step()]">
          <h2>{{ names[step()] }}</h2>
          @switch (step()) {
            @case (0) {
              <dl class="facts">
                <div><dt>Full name</dt><dd>{{ r.name }}</dd></div>
                <div><dt>Date of birth</dt><dd>{{ r.birthdate }} · {{ r.age }} years old</dd></div>
                <div><dt>Sex</dt><dd>{{ opt(r.sex) }}</dd></div>
                <div><dt>Mobile</dt><dd>{{ r.mobile }}</dd></div>
                <div><dt>Email</dt><dd>{{ r.email }}</dd></div>
                <div><dt>Address / Barangay</dt><dd>{{ r.address }}</dd></div>
                <div><dt>Sectors</dt><dd><app-sector-chips [sectors]="sectors()" /></dd></div>
              </dl>
              <p class="muted">Check the sectors against the ID and papers.</p>
              <label class="tick"><input type="checkbox" [checked]="ticks()[0]" (change)="tick(0)" /> The details are complete and read like a real person's</label>
            }
            @case (1) {
              <dl class="facts">
                <div><dt>ID type</dt><dd>{{ r.idShown.type }}</dd></div>
                <div><dt>Uploaded</dt><dd>{{ r.idShown.uploaded }} · front photo</dd></div>
              </dl>
              <div class="photo" role="img" aria-label="Front of the ID">Front of the ID<small>The uploaded image shows here. No image is kept in this demo.</small></div>
              @if (!r.checks[0]) { <p class="note warn">Sample finding: the photo looks blurry.</p> }
              <label class="tick"><input type="checkbox" [checked]="ticks()[1]" (change)="tick(1)" /> The photo is sharp, with all four corners in view</label>
              <label class="tick"><input type="checkbox" [checked]="ticks()[2]" (change)="tick(2)" /> The name and date of birth on the ID match what was typed</label>
            }
            @case (2) {
              <div class="photo round" role="img" aria-label="Face check">Face check<small>Sample. No selfie is kept in this demo.</small></div>
              <label class="tick"><input type="checkbox" [checked]="ticks()[3]" (change)="tick(3)" /> The face matches the photo on the ID</label>
            }
            @case (3) {
              <dl class="facts">
                <div><dt>Barangay</dt><dd>{{ r.barangay }}</dd></div>
                <div><dt>Sitio / Purok</dt><dd>{{ r.purok }}</dd></div>
              </dl>
              @if (!r.checks[1]) { <p class="note warn">Sample finding: the purok is unclear.</p> }
              <label class="tick"><input type="checkbox" [checked]="ticks()[4]" (change)="tick(4)" /> Lives in Barangay {{ r.barangay }} at this address</label>
              <label class="tick"><input type="checkbox" [checked]="ticks()[5]" (change)="tick(5)" /> No other account belongs to this person</label>
            }
            @case (4) {
              <div class="wrap" style="gap: var(--s-1)">
                @for (c of summary(); track c.label) { <span class="pill" [class]="'pill tone-' + (c.ok ? 'green' : 'gold')">{{ c.label }}</span> }
              </div>
              <fieldset class="choice">
                <legend>Decision</legend>
                <label class="tick"><input type="radio" name="dec" [checked]="decision() === 'approve'" [disabled]="!allTicked()" (change)="decision.set('approve')" /> Approve: the resident becomes Verified</label>
                <label class="tick"><input type="radio" name="dec" [checked]="decision() === 'reject'" (change)="decision.set('reject')" /> Reject: the resident fixes the issue and resubmits</label>
              </fieldset>
              @if (!allTicked()) { <p class="muted">Approve opens once every check in the earlier steps is ticked.</p> }
              @if (decision() === 'reject') {
                <label class="field">Reason the resident will read<span class="req-mark" aria-hidden="true">*</span>
                  <select (change)="choose($any($event.target).value)"><option value="">Choose a reason</option>@for (x of reasons; track x.reason; let i = $index) { <option [value]="i">{{ x.reason }}</option> }</select>
                  <textarea rows="2" aria-required="true" [value]="reason()" (input)="reason.set($any($event.target).value)"></textarea>
                </label>
                <label class="field">What to fix<span class="req-mark" aria-hidden="true">*</span><textarea rows="2" aria-required="true" [value]="fixes()" (input)="fixes.set($any($event.target).value)"></textarea></label>
              }
            }
          }
          <div class="wrap nav">
            <button type="button" class="btn" [disabled]="step() === 0" (click)="step.set(step() - 1)">Back</button>
            <span style="flex: 1"></span>
            @if (step() < names.length - 1) { <button type="button" class="btn primary" (click)="step.set(step() + 1)">Next: {{ names[step() + 1] }}</button> }
            @else if (decision() === 'reject') { <button type="button" class="btn danger" [disabled]="reason().trim().length < 10 || fixes().trim().length < 10" (click)="finish()">Reject the verification</button> }
            @else { <button type="button" class="btn primary" [disabled]="decision() !== 'approve' || !allTicked()" (click)="finish()">Approve and issue the Resident ID</button> }
          </div>
        </section>
      }
    } @else {
      <app-not-here what="resident" why="They may be outside your barangays, or the link may be wrong." />
    }
  `,
  styles: [
    `
    .photo { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--s-1); min-height: 160px; max-width: 320px; border-radius: var(--r-lg); border: 2px dashed var(--brand-200); background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-md); text-align: center; padding: var(--s-3); }
    .photo.round { border-radius: 50%; width: 180px; min-height: 180px; } .photo small { font-size: var(--fs-xs); color: var(--muted); }
    
  `,
  ],
})
export class VerifyReview {
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly store = inject(ResidentStore);
  private readonly router = inject(Router);
  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')), { initialValue: '' });
  protected readonly names = STEPS;
  protected readonly opt = optionLabel;
  protected readonly reasons = VERIFY_REJECTIONS;
  protected readonly step = signal(0);
  protected readonly ticks = signal([false, false, false, false, false, false]);
  protected readonly decision = signal<'' | 'approve' | 'reject'>('');
  protected readonly reason = signal('');
  protected readonly fixes = signal('');

  protected readonly rec = computed(() => this.store.forResidents().find((r) => r.id === this.id()) ?? null);
  /** Only a pending or resubmitted verification can be reviewed, and only with the Verify action. */
  protected readonly open = computed(
    () =>
      !!this.rec() &&
      ['Pending Review', 'Resubmitted'].includes(this.rec()!.queue) &&
      can(this.access.current(), 'residents', 'Verification queue', 'Verify'),
  );
  /** The resident's sectors by the registry's rule (the record's classes, senior also by age). */
  protected readonly sectors = computed(() => {
    const r = this.rec();
    return r ? sectorsOfClasses(r.classes, r.age) : [];
  });
  protected readonly allTicked = computed(() => this.ticks().every(Boolean));
  protected readonly summary = computed(() => {
    const t = this.ticks();
    return [
      { label: 'Details', ok: t[0] },
      { label: 'ID photo', ok: t[1] },
      { label: 'ID matches', ok: t[2] },
      { label: 'Face', ok: t[3] },
      { label: 'Residency', ok: t[4] },
      { label: 'No duplicate', ok: t[5] },
    ].map((c) => ({ ...c, label: c.label + (c.ok ? ': checked' : ': not checked') }));
  });

  protected tick(i: number) {
    this.ticks.update((t) => t.map((v, j) => (j === i ? !v : v)));
    if (!this.allTicked() && this.decision() === 'approve') this.decision.set('');
  }
  protected choose(index: string) {
    const x = VERIFY_REJECTIONS[Number(index)];
    if (index === '' || !x) return;
    this.reason.set(x.reason);
    this.fixes.set(x.fixes);
  }
  protected finish() {
    const r = this.rec()!;
    if (!this.open()) return;
    const by = this.access.actor();
    if (this.decision() === 'approve' && this.allTicked()) this.store.decide(r, 'Verified', by);
    else if (this.decision() === 'reject' && this.reason().trim().length >= 10 && this.fixes().trim().length >= 10)
      this.store.decide(r, 'Rejected', by, { reason: this.reason().trim(), fixes: this.fixes().trim() });
    else return;
    this.toasts.success(
      this.decision() === 'approve'
        ? 'Approved. ' + r.name + ' is now verified.'
        : 'Rejected. ' + r.name + ' reads your reason in the app.',
    );
    void this.router.navigate(['/residents/resident', r.id], { queryParams: { view: 'verification' } });
  }
}
