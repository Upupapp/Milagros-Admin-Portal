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
import { plainKey } from '../../core/plain-words';
import { manilaDateTime } from '../../core/dates';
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
  readonly plain = plainKey;
  readonly when = manilaDateTime;
  readonly armed = signal(false);
  readonly profileKeys = signal<'not_observed' | 'none' | 'present' | 'unavailable'>('not_observed');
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
        this.profileKeys.set('not_observed');
        this.model.clear();
        this.model.notice.set(
          'Your access or barangay filter changed, so the forms and results were cleared. Read your checkout access again to continue; saved references are kept.',
        );
      }
    });
  }
  command(kind: 'save' | 'observe' | 'checkout' | 'fence') {
    if (this.armed() && (kind === 'fence' || this.profileKeys() === 'none'))
      void this.model[kind]();
  }
  observeProfileKeys() {
    this.armed.set(false);
    try {
      const storage = window.sessionStorage;
      const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
      this.profileKeys.set(
        keys.some((key) => key?.startsWith('milagros-s06c.remote.')) ? 'present' : 'none',
      );
    } catch {
      this.profileKeys.set('unavailable');
    }
  }
  readAccess() {
    this.armed.set(false);
    this.profileKeys.set('not_observed');
    void this.model.readAccess();
  }
  stay(id: string) {
    return this.model.family()?.aggregate.state.stays.find((s) => s.member_id === id) ?? null;
  }
  memberLabel(id: string) {
    return this.model.family()?.members.find((m) => m.member_id === id)?.label ?? id;
  }
  /** QA9-02: a recorded room by its position in its centre, never its id. */
  roomLabel(room: string | undefined) {
    const source = this.model.family()?.sources.find((s) => s.source.rooms.some((r) => r.room_id === room));
    const index = source?.source.rooms.findIndex((r) => r.room_id === room) ?? -1;
    return index >= 0 ? 'Recorded room ' + (index + 1) : 'A recorded room';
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
    this.profileKeys.set('not_observed');
    this.model.offline();
  }
  @HostListener('window:online') online() {
    this.model.reconnect();
  }
  @HostListener('window:blur') blur() {
    this.armed.set(false);
    this.profileKeys.set('not_observed');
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
