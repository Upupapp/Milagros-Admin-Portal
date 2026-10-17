import { Component, HostListener, OnDestroy, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { environment } from '../../environments/environment';
import { PRESERVED_FENCE_RAW } from '../core/preserved-fence-fixture';
import {
  RECOVERY_REFERENCE,
  Scenario,
  RecoveryEvent,
  initialRecoveryState,
  recoveryTransition,
  canReadReferences,
  privateAccess,
  verifiedEnvironment,
  canSubmitCapturedFence,
  serverGraphReconciled,
} from '../core/session-recovery-model';
type ScopeStatus = 'not_observed' | 'observed' | 'stale' | 'denied' | 'provider_unavailable';
type ReviewScenario = Scenario | 'scope_stale' | 'scope_denied' | 'provider_unavailable';
@Component({
  selector: 'app-scope-recovery-prototype',
  imports: [FormsModule],
  templateUrl: './scope-recovery-prototype.html',
  styleUrls: ['./checkout-prototype.css', './session-recovery-prototype.css'],
})
export class ScopeRecoveryPrototype implements OnDestroy {
  readonly available = !environment.apiBaseUrl;
  readonly transport = 'PAUSED_MOCK_ONLY';
  readonly base = signal(initialRecoveryState());
  readonly scope = signal<ScopeStatus>('not_observed');
  readonly observedAt = signal<string | null>(null);
  readonly reviewScenario = signal<ReviewScenario>('ready');
  readonly reference = RECOVERY_REFERENCE;
  readonly raw = PRESERVED_FENCE_RAW;
  readonly closureSha = '59b79c366a1416b65834426c289fd5850a921754aeff8cb0c85d6e7258cc068f';
  readonly captureSha = '6d337edbc429737178579a8b0315b139d347ea468704b25f3c6887f2fd757e40';
  readonly canRead = canReadReferences;
  readonly privateAccess = privateAccess;
  readonly verifiedEnvironment = verifiedEnvironment;
  readonly reconciled = serverGraphReconciled;
  readonly scenarios: { id: ReviewScenario; label: string }[] = [
    { id: 'ready', label: 'All fixture checks available' },
    { id: 'read_only', label: 'Recover reads only; Close absent' },
    { id: 'scope_stale', label: 'Observed scope expired' },
    { id: 'scope_denied', label: 'Canonical/history read denied' },
    { id: 'provider_unavailable', label: 'Verified observation provider unavailable' },
    { id: 'wrong_actor', label: 'Actor does not match' },
    { id: 'wrong_origin', label: 'API origin differs' },
    { id: 'invalid_artifact', label: 'Preserved capture digest mismatch' },
    { id: 'other_pending', label: 'Other fresh recovery references' },
    { id: 'root_only', label: 'Root terminal; fence unresolved' },
    { id: 'fence_only', label: 'Fence recorded; root unresolved' },
    { id: 'wrong_target', label: 'Fence names another root' },
    { id: 'read_error', label: 'Own outcome read failed' },
    { id: 'lost_response', label: 'Simulated response lost' },
  ];
  private expiry: ReturnType<typeof setTimeout> | null = null;
  private resetScope() {
    if (this.expiry) clearTimeout(this.expiry);
    this.expiry = null;
    this.scope.set('not_observed');
    this.observedAt.set(null);
  }
  scenario(value: ReviewScenario) {
    this.resetScope();
    this.reviewScenario.set(value);
    this.base.set(
      initialRecoveryState(
        ['scope_stale', 'scope_denied', 'provider_unavailable'].includes(value)
          ? 'ready'
          : (value as Scenario),
        this.base().epoch + 1,
      ),
    );
  }
  act(event: RecoveryEvent) {
    if (!this.available) return;
    if (event.type === 'artifact' && !this.scopeFresh()) return;
    if (event.type === 'stage' && event.value && !this.scopeFresh()) return;
    if (['access', 'blur', 'offline'].includes(event.type)) this.resetScope();
    this.base.update((s) => recoveryTransition(s, event));
  }
  get closeObserved() {
    return (
      this.base().accessChecked &&
      this.base().scenario !== 'read_only' &&
      this.privateAccess(this.base())
    );
  }
  scopeFresh() {
    return this.scope() === 'observed' && this.canRead(this.base()) && this.closeObserved;
  }
  observeScope() {
    if (!this.available || !this.canRead(this.base()) || !this.closeObserved) return;
    this.resetScope();
    this.base.update((s) => ({ ...s, artifact: 'not_reviewed', stageReviewed: false }));
    const special = this.reviewScenario();
    this.scope.set(
      special === 'scope_stale'
        ? 'stale'
        : special === 'scope_denied'
          ? 'denied'
          : special === 'provider_unavailable'
            ? 'provider_unavailable'
            : 'observed',
    );
    if (this.scope() === 'observed') {
      this.observedAt.set(new Date().toISOString());
      this.expiry = setTimeout(() => {
        this.scope.set('stale');
        this.base.update((s) => ({ ...s, artifact: 'not_reviewed', stageReviewed: false }));
      }, 30000);
    }
  }
  canSimulate() {
    return this.available && this.scopeFresh() && canSubmitCapturedFence(this.base());
  }
  async simulate() {
    if (!this.canSimulate()) return;
    this.act({ type: 'start' });
    const epoch = this.base().epoch;
    await new Promise((r) => setTimeout(r, 300));
    this.act({ type: 'delivery', epoch, lost: this.reviewScenario() === 'lost_response' });
  }
  @HostListener('window:blur') blur() {
    this.act({ type: 'blur' });
  }
  @HostListener('window:offline') offline() {
    this.act({ type: 'offline' });
  }
  ngOnDestroy() {
    this.resetScope();
  }
}
