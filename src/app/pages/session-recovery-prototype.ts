import { Component, HostListener, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { environment } from '../../environments/environment';
import { PRESERVED_FENCE_RAW } from '../core/preserved-fence-fixture';
import {
  RECOVERY_REFERENCE,
  Scenario,
  RecoveryEvent,
  initialRecoveryState,
  recoveryTransition,
  privateAccess,
  verifiedEnvironment,
  canReadReferences,
  canSubmitCapturedFence,
  serverGraphReconciled,
  oldStorageStatus,
} from '../core/session-recovery-model';
@Component({
  selector: 'app-session-recovery-prototype',
  imports: [FormsModule],
  templateUrl: './session-recovery-prototype.html',
  styleUrls: ['./checkout-prototype.css', './session-recovery-prototype.css'],
})
export class SessionRecoveryPrototype {
  readonly available = !environment.apiBaseUrl;
  readonly reference = RECOVERY_REFERENCE;
  readonly preservedFence = PRESERVED_FENCE_RAW;
  readonly state = signal(initialRecoveryState());
  readonly privateAccess = privateAccess;
  readonly verifiedEnvironment = verifiedEnvironment;
  readonly canRead = canReadReferences;
  readonly canSubmit = canSubmitCapturedFence;
  readonly reconciled = serverGraphReconciled;
  readonly oldStorage = oldStorageStatus;
  readonly scenarios: { id: Scenario; label: string }[] = [
    { id: 'ready', label: 'Authorized recovery fixture' },
    { id: 'read_only', label: 'Read outcomes; no Close permission' },
    { id: 'denied', label: 'Access denied' },
    { id: 'no_private', label: 'Private recovery withheld' },
    { id: 'wrong_actor', label: 'Different staff actor' },
    { id: 'wrong_origin', label: 'API origin differs' },
    { id: 'integrity_error', label: 'Environment integrity unverified' },
    { id: 'invalid_artifact', label: 'Captured record digest mismatch' },
    { id: 'other_pending', label: 'Fresh profile has other references' },
    { id: 'root_only', label: 'Root terminal; fence still unknown' },
    { id: 'fence_only', label: 'Fence recorded; root still unknown' },
    { id: 'wrong_target', label: 'Fence names a different root' },
    { id: 'root_executed', label: 'Root has an unexpected executed result' },
    { id: 'read_error', label: 'Outcome read failed' },
    { id: 'lost_response', label: 'Recovery response lost' },
  ];
  act(event: RecoveryEvent) {
    if (this.available) this.state.update((s) => recoveryTransition(s, event));
  }
  scenario(value: Scenario) {
    this.act({ type: 'scenario', value });
  }
  async submit() {
    if (!this.available || !this.canSubmit(this.state())) return;
    this.act({ type: 'start' });
    const epoch = this.state().epoch;
    await new Promise<void>((resolve) => setTimeout(resolve, 300));
    this.act({ type: 'delivery', epoch, lost: this.state().scenario === 'lost_response' });
  }
  @HostListener('window:offline') offline() {
    this.act({ type: 'offline' });
  }
  @HostListener('window:blur') blur() {
    this.act({ type: 'blur' });
  }
}
