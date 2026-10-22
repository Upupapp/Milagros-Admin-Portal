import { Component, HostListener, OnDestroy, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { environment } from '../../environments/environment';
import { CheckoutWorkbench } from '../core/checkout-workbench';
import { EXIT_FAMILY, EXIT_ROOMS, ExitScenario } from '../core/checkout-fixture';
@Component({
  selector: 'app-checkout-prototype',
  imports: [FormsModule, RouterLink],
  templateUrl: './checkout-prototype.html',
  styleUrl: './checkout-prototype.css',
})
export class CheckoutPrototype implements OnDestroy {
  readonly model = environment.apiBaseUrl
    ? null
    : new CheckoutWorkbench({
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
  readonly rooms = EXIT_ROOMS;
  readonly family = EXIT_FAMILY;
  readonly scenarios: { id: ExitScenario; label: string }[] = [
    { id: 'ready', label: 'Known presence / valid independent exit policy' },
    { id: 'admission_expired', label: 'Warning · admission qualification expired' },
    { id: 'admission_revoked', label: 'Warning · admission qualification revoked' },
    { id: 'room_archived', label: 'Warning · archived room, mapping retained' },
    { id: 'capacity_zero', label: 'Warning · admission capacity reduced to zero' },
    { id: 'support_unknown', label: 'Warning · support availability unknown' },
    { id: 'needs_missing', label: 'Warning · needs snapshot missing / revision 0' },
    { id: 'mapping_unknown', label: 'Block · recorded source mapping unknown' },
    { id: 'baseline_drift', label: 'Block · occupancy baseline drift' },
    { id: 'active_hold', label: 'Block · active transfer/reservation hold' },
    { id: 'in_transit', label: 'Block · selected presence in transit' },
    { id: 'exit_policy_missing', label: 'Block · independent exit policy missing' },
    { id: 'exit_policy_expired', label: 'Block · independent exit policy expired' },
    { id: 'exit_policy_revoked', label: 'Block · independent exit policy revoked' },
    { id: 'recover_revoked', label: 'Recover permission revoked' },
  ];
  revoked = false;
  viewAs = false;
  scenario: ExitScenario = 'ready';
  roleChanged(role: 'operator' | 'limited') {
    this.model?.context(role, this.viewAs, this.revoked);
  }
  contextChanged() {
    if (this.model) this.roleChanged(this.model.role());
  }
  roomLabel(id: string | null) {
    return this.rooms.find((r) => r.id === id)?.label ?? 'No current placement';
  }
  date(n: number) {
    return new Date(n).toISOString();
  }
  @HostListener('window:offline') offline() {
    this.model?.offline();
  }
  @HostListener('window:online') online() {
    this.model?.reconnect();
  }
  @HostListener('window:blur') blur() {
    this.model?.blur();
  }
  ngOnDestroy() {
    this.model?.blur();
  }
}
