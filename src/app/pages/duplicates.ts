import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, can } from '../core/access';
import { tabByKey } from '../core/nav';
import { pageFor } from '../core/pages';
import { DUPLICATE_PAIRS, ResidentRecord, ResidentStore, secondOf } from '../core/resident-store';
import { initials } from '../core/ui';
import { PageFrame } from './page-frame';
import { Toasts } from '../core/toast';
import { toneOf } from '../core/status';

/** Two accounts that may be one person, side by side, with the matching details marked. */
@Component({
  selector: 'app-duplicates',
  imports: [PageFrame, RouterLink],
  template: `
    <app-page-frame [tab]="tab" active="duplicate-accounts" title="Duplicate accounts" [desc]="config.desc" [stats]="config.stats" />
    @for (p of pairs(); track p.ref) {
      <section class="card stack rise d2" style="gap: var(--s-3)" [attr.aria-label]="p.ref">
        <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
          <h2>{{ p.ref }} · Barangay {{ p.barangay }}</h2>
          <span class="pill" [class]="'pill tone-' + (p.outcome ? 'green' : tone('Possible duplicate'))">{{ p.outcome || 'Possible duplicate' }}</span>
        </div>
        <div class="grid">
          @for (s of p.sides; track $index) {
            <div class="side lift">
              <div class="wrap" style="align-items: center; gap: var(--s-2); flex-wrap: nowrap">
                <span class="avatar" [class]="'avatar tone-' + (s.verified ? 'green' : 'gold')" style="width: var(--ctl-lg); height: var(--ctl-lg); font-size: var(--fs-md)">{{ initialsOf(s.name) }}</span>
                <div class="stack" style="gap: var(--s-0)"><span style="font-size: var(--fs-md); font-weight: 500">{{ s.name }}</span><span class="muted">{{ s.kind }}</span></div>
              </div>
              @for (f of s.fields; track f[0]; let i = $index) {
                <div class="wrap" style="justify-content: space-between; gap: var(--s-2); font-size: var(--fs-sm); flex-wrap: nowrap">
                  <span style="color: var(--muted)">{{ f[0] }}</span>
                  <span [class.same]="p.same[i]" style="font-weight: 500; text-align: right">{{ f[1] }}@if (p.same[i]) { <span class="sr-only"> (matches)</span> }</span>
                </div>
              }
              @if (s.id) { <a class="btn small" [routerLink]="['/residents/resident', s.id]" [queryParams]="s.verified ? null : { view: 'verification' }" style="align-self: flex-start">{{ s.verified ? 'Open the verified resident' : 'Open the second sign-up' }}</a> }
            </div>
          }
        </div>
        <p class="muted">Details in green are the same on both accounts. No password or ID photo from either account is shown.</p>

        @if (asking()?.ref === p.ref) {
          <div class="note warn stack" style="gap: var(--s-2)" role="group" [attr.aria-label]="'Confirm ' + p.ref">
            @if (asking()!.kind === 'reopen') {
              <label class="field">Why is this pair being reopened?<span class="req-mark" aria-hidden="true">*</span><textarea rows="2" aria-required="true" [value]="why()" (input)="why.set($any($event.target).value)"></textarea></label>
              <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn primary" [disabled]="why().trim().length < 10" (click)="confirm(p.ref)">Reopen the pair</button><button type="button" class="btn" (click)="asking.set(null)">Cancel</button></div>
            } @else {
              <span>{{ asking()!.kind === 'same' ? 'The second sign-up will be rejected as a duplicate and can never be verified. The verified account is untouched. Neither account is deleted.' : 'The second sign-up will be treated as a different resident and sent on to the verification queue.' }}</span>
              <div class="wrap" style="gap: var(--s-2)"><button type="button" class="btn primary" (click)="confirm(p.ref)">{{ asking()!.kind === 'same' ? 'Yes, same person' : 'Yes, different people' }}</button><button type="button" class="btn" (click)="asking.set(null)">Cancel</button></div>
            }
          </div>
        } @else if (p.outcome) {
          <p class="note" role="status">{{ p.outcome.startsWith('Same') ? 'The verified account stays as it is. The new sign-up stays unverified and cannot be verified: Milagros allows one verified account per resident. It is not deleted.' : 'The new sign-up is treated as a different resident and goes through the verification queue. Nothing is suspended.' }}</p>
          @if (p.canReopen) { <button type="button" class="btn small" style="align-self: flex-start" [disabled]="!canDecide()" (click)="ask(p.ref, 'reopen')">Reopen this pair</button> }
        } @else {
          <div class="wrap" style="gap: var(--s-2)">
            <button type="button" class="btn primary" [disabled]="!canDecide()" (click)="ask(p.ref, 'same')">Same person: keep the verified account</button>
            <button type="button" class="btn" [disabled]="!canDecide()" (click)="ask(p.ref, 'different')">Different people</button>
          </div>
        }
        @if (!canDecide()) { <p class="muted">You can view this, but your access does not include: Verify.</p> }
      </section>
    }
    @if (!pairs().length) { <p class="card muted">No flagged pairs in your barangays.</p> }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: var(--s-2); }
    .side { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-lg); border: 1px solid var(--line); background: var(--white); }
    .same { color: var(--green); }
    .note { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--green-50); color: var(--green); font-size: var(--fs-sm); line-height: 1.5; }
    .note.warn { background: var(--gold-50); color: var(--gold-800); }
    .field { display: flex; flex-direction: column; gap: var(--s-1); } .field textarea { padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); font-size: var(--fs-md); width: 100%; }
  `,
})
export class Duplicates {
  protected readonly tone = toneOf;
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly residents = inject(ResidentStore);
  protected readonly tab = tabByKey('residents')!;
  protected readonly config = pageFor('residents', 'duplicate-accounts')!;
  /** A decision waits for a second click: it changes what the resident can do. */
  protected readonly asking = signal<{ ref: string; kind: 'same' | 'different' | 'reopen' } | null>(null);
  protected readonly why = signal('');

  protected readonly canDecide = computed(() => can(this.access.current(), 'residents', 'Duplicate accounts', 'Verify'));
  /** Both sides are read from the two accounts' own records, so this page and their pages always agree. */
  protected readonly pairs = computed(() => {
    const allowed = this.access.barangaysFor(this.tab);
    return DUPLICATE_PAIRS.filter((p) => !allowed || allowed.includes(p.barangay)).map((p) => {
      const first = this.residents.byName(p.name);
      const second = this.residents.byName(secondOf(p));
      const side = (r: ResidentRecord | undefined, kind: string, verified: boolean) => ({
        id: r?.id ?? '',
        name: p.name,
        kind,
        verified,
        fields: [
          ['Date of birth', r?.birthdate ?? ''],
          ['Address', r ? r.purok + ', ' + r.barangay : ''],
          ['Mobile', r?.mobile ?? ''],
          ['ID shown', r?.idShown.type ?? ''],
        ] as [string, string][],
      });
      const sides = [side(first, 'Verified since ' + (first?.joined ?? ''), true), side(second, 'New sign-up, ' + p.when, false)];
      return {
        ref: p.ref,
        barangay: p.barangay,
        sides,
        outcome: this.residents.outcomeOf(p),
        canReopen: second?.status !== 'Verified',
        same: sides[0].fields.map((f, i) => f[1] === sides[1].fields[i][1]),
      };
    });
  });

  protected ask(ref: string, kind: 'same' | 'different' | 'reopen') {
    if (!this.canDecide()) return;
    this.why.set('');
    this.asking.set({ ref, kind });
  }
  protected confirm(ref: string) {
    const a = this.asking();
    // Checked again here: the pair must be one this person can see, and the action one they hold.
    const pair = this.pairs().find((p) => p.ref === ref) && DUPLICATE_PAIRS.find((p) => p.ref === ref);
    if (!a || a.ref !== ref || !pair || !this.canDecide()) return;
    const by = this.access.actor();
    if (a.kind === 'reopen') {
      if (this.why().trim().length < 10) return;
      this.residents.reopenDuplicate(pair, this.why().trim(), by);
    } else this.residents.settleDuplicate(pair, a.kind === 'same', by);
    this.asking.set(null);
    this.toasts.success(
      a.kind === 'same' ? 'Marked as the same person.' : a.kind === 'different' ? 'Marked as different people.' : 'Pair reopened.',
    );
  }
  protected initialsOf = initials;
}
