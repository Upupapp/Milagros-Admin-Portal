import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../core/access';
import { idTypeByKey } from '../core/id-types';
import { ResidentStore } from '../core/resident-store';
import { Icon } from '../core/ui';
import { NotHere } from './not-here';
import { SampleNotice } from './sample-notice';

/** One government ID type: what the app asks for, and the residents who added one. */
@Component({
  selector: 'app-wallet-type',
  host: { class: 'detail' },
  imports: [RouterLink, Icon, NotHere, SampleNotice],
  template: `
    <app-sample-notice />
    @if (type(); as t) {
      <section class="banner rise">
        <span class="chip"><app-icon name="card" [size]="24" /></span>
        <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
          <h1>{{ t.label }}</h1>
          <p>Issued by {{ t.agency }}. Residents add it to their wallet themselves, so it always shows as not verified.</p>
        </div>
        @if (canList()) { <a class="btn" routerLink="/digital-id/government-id-wallet">Back to the wallet</a> }
      </section>

      <div class="wrap" style="gap: var(--s-3); align-items: flex-start">
        <section class="card stack" style="flex: 999 1 420px; min-width: 0; gap: var(--s-2)">
          <div class="wrap" style="justify-content: space-between; align-items: center"><h2>Residents who added one</h2><span class="muted">{{ holders().length }} in your barangays · sample</span></div>
          @for (h of holders(); track h.id) {
            <a class="line" [routerLink]="canSeeCard() ? ['/digital-id/card', h.id] : null" [class.flat]="!canSeeCard()"><span><b>{{ h.name }}</b><small>Brgy. {{ h.barangay }} · {{ h.item.masked }} · added {{ h.item.added }}{{ h.item.expires ? ' · valid until ' + h.item.expires : '' }}</small></span>
              <span class="wrap" style="gap: var(--s-1)">@if (h.item.state) { <span class="pill tone-gold">{{ h.item.state }}</span> }<span class="pill tone-slate">Not verified</span></span></a>
          }
          @if (!holders().length) { <p class="muted">Nobody in your barangays has added this ID.</p> }
        </section>
        <section class="card stack" style="flex: 1 1 300px; gap: var(--s-3)">
          <h2>What the app asks for</h2>
          <dl class="facts" style="grid-template-columns: 1fr">
            <div><dt>{{ t.numberLabel }}</dt><dd>{{ t.hint }}</dd></div>
            <div><dt>Expiry date</dt><dd>{{ t.expires ? 'Required. The app warns 60 days before it expires.' : 'This ID does not expire.' }}</dd></div>
            @if (t.minAge) { <div><dt>Who can add it</dt><dd>Residents {{ t.minAge }} and older</dd></div> }
            <div><dt>Other details</dt><dd>{{ t.extra.length ? t.extra.join(', ').replaceAll(' *', ' (required)') : 'None' }}</dd></div>
            <div><dt>Photos</dt><dd>Front required, back optional</dd></div>
          </dl>
          <p class="muted" style="line-height: 1.5">The app checks only that the number looks right. It cannot check it with {{ t.agency }}. One of each type per resident; adding again replaces the earlier one.</p>
        </section>
      </div>
    } @else {
      <app-not-here what="ID type" why="It may not be in your access, or the link may be wrong." />
    }
  `,
  styles: [`.flat { pointer-events: none; }`],
})
export class WalletType {
  private readonly access = inject(AccessService);
  private readonly store = inject(ResidentStore);
  private readonly key = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('key') ?? '')), { initialValue: '' });
  /** Access to the wallet is granted per ID type. */
  protected readonly type = computed(() => {
    const t = idTypeByKey(this.key());
    return t && can(this.access.current(), 'digital-id', t.short, 'View') ? t : null;
  });
  protected readonly canList = computed(() => canOpenSub(this.access.current(), 'digital-id', 'government-id-wallet'));
  protected readonly canSeeCard = computed(() => can(this.access.current(), 'digital-id', 'Milagros Resident ID', 'View'));
  protected readonly holders = computed(() => this.store.forIds().flatMap((r) => r.wallet.filter((w) => w.key === this.key()).map((item) => ({ id: r.id, name: r.name, barangay: r.barangay, item }))));
}
