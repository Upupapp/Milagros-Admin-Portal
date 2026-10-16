import { Component, HostListener, OnDestroy, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService } from '../../core/access';
import { SyntheticCheckoutApi } from '../../core/synthetic-checkout-api';
import { ConnectedCheckout } from '../../core/connected-checkout';
import { checkoutWarning } from '../../core/checkout-warning';
import { CheckoutReceipt } from './checkout-receipt';
@Component({
  selector: 'app-live-synthetic-checkout',
  imports: [FormsModule, RouterLink, CheckoutReceipt],
  templateUrl: './synthetic-checkout.html',
  styleUrls: ['../checkout-prototype.css', './synthetic-checkout.css'],
})
export class LiveSyntheticCheckout implements OnDestroy {
  readonly access = inject(AccessService);
  readonly model = new ConnectedCheckout(inject(SyntheticCheckoutApi), {
    getItem: (k) => sessionStorage.getItem(k),
    setItem: (k, v) => sessionStorage.setItem(k, v),
    removeItem: (k) => sessionStorage.removeItem(k),
  });
  readonly view = toSignal(
    inject(ActivatedRoute).paramMap.pipe(
      map((p) => (p.get('view') === 'outcome' ? 'outcome' : 'checkout')),
    ),
    { initialValue: 'checkout' },
  );
  readonly armed = signal(false);
  private key = '';
  constructor() {
    effect(() => {
      const key = JSON.stringify([
        this.access.signedIn(),
        this.access.current(),
        this.access.viewingAs(),
        this.access.scopeFilter(),
      ]);
      if (key !== this.key) {
        this.key = key;
        this.armed.set(false);
        this.model.clear();
        this.model.notice.set(
          'Portal access/scope changed. Private forms and outcomes cleared; explicitly read actual checkout access. Durable references preserved.',
        );
      }
    });
  }
  command(kind: 'save' | 'observe' | 'checkout' | 'fence') {
    if (this.armed()) void this.model[kind]();
  }
  readAccess() {
    this.armed.set(false);
    void this.model.readAccess();
  }
  stay(id: string) {
    return this.model.family()?.aggregate.state.stays.find((s) => s.member_id === id) ?? null;
  }
  memberLabel(id: string) {
    return this.model.family()?.members.find((m) => m.member_id === id)?.label ?? id;
  }
  warning(value: string) {
    const room = value.split(':')[1],
      source = this.model
        .family()
        ?.sources.find((s) => s.source.rooms.some((r) => r.room_id === room)),
      index = source?.source.rooms.findIndex((r) => r.room_id === room) ?? -1;
    return checkoutWarning(value, index >= 0 ? 'Recorded room ' + (index + 1) : 'A recorded room');
  }
  @HostListener('window:offline') offline() {
    this.armed.set(false);
    this.model.offline();
  }
  @HostListener('window:online') online() {
    this.model.reconnect();
  }
  @HostListener('window:blur') blur() {
    this.armed.set(false);
    this.model.clear();
    this.model.notice.set(
      'Window context left. Private data cleared; explicitly read current scope and own outcomes.',
    );
  }
  ngOnDestroy() {
    this.armed.set(false);
    this.model.destroy();
  }
}
