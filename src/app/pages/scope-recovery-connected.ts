import { Component, HostListener, OnDestroy, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { environment } from '../../environments/environment';
import { SessionRecoveryReadTransport } from '../core/session-recovery-read-transport';
import {
  ScopeObservation,
  validateScopeObservation,
  observationRemainingMs,
} from '../core/scope-observation';
import { PRESERVED_FENCE_RAW } from '../core/preserved-fence-fixture';
import { RECOVERY_REFERENCE } from '../core/session-recovery-model';
declare global {
  interface Window {
    milagrosReadScopeObservation?: () => Promise<unknown>;
  }
}
@Component({
  selector: 'app-scope-recovery-connected',
  imports: [FormsModule],
  templateUrl: './scope-recovery-connected.html',
  styleUrls: ['./checkout-prototype.css', './session-recovery-prototype.css'],
})
export class ScopeRecoveryConnected implements OnDestroy {
  readonly available =
    !!environment.apiBaseUrl && window.location.origin === 'http://127.0.0.1:4250';
  readonly materialReady = false;
  readonly reference = RECOVERY_REFERENCE;
  readonly raw = PRESERVED_FENCE_RAW;
  readonly attempted = signal(false);
  readonly authenticated = signal(false);
  readonly busy = signal(false);
  readonly observation = signal<Readonly<ScopeObservation> | null>(null);
  readonly observationAttempted = signal(false);
  readonly provenanceReviewed = signal(false);
  readonly fresh = signal('Not observed');
  readonly notice = signal(
    'A separately reviewed local scope-verification stage is required. No request runs automatically.',
  );
  password = '';
  private transport = new SessionRecoveryReadTransport();
  private request: AbortController | null = null;
  private expiry: ReturnType<typeof setTimeout> | null = null;
  private epoch = 0;
  async signIn() {
    if (!this.available || this.attempted() || this.busy() || !this.password) return;
    this.attempted.set(true);
    this.busy.set(true);
    this.request = new AbortController();
    const epoch = this.epoch,
      password = this.password;
    this.password = '';
    try {
      await this.transport.signIn(
        password,
        AbortSignal.any([this.request.signal, AbortSignal.timeout(15000)]),
      );
      if (epoch !== this.epoch) return;
      this.authenticated.set(true);
      this.notice.set(
        'Fresh ordinary session received. Read the separately verified scope observation.',
      );
      this.expiry = setTimeout(
        () => this.clear('Local privacy timeout. Private observations cleared.'),
        115000,
      );
    } catch {
      if (epoch === this.epoch) this.clear('Normal sign-in was not verified. No automatic retry.');
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async readObservation() {
    if (
      !this.available ||
      !this.authenticated() ||
      !this.transport.signedIn ||
      this.busy() ||
      this.observationAttempted()
    )
      return;
    this.observationAttempted.set(true);
    this.busy.set(true);
    const epoch = this.epoch;
    try {
      if (typeof window.milagrosReadScopeObservation !== 'function')
        throw new Error('PROVIDER_UNAVAILABLE');
      const data = await window.milagrosReadScopeObservation();
      if (epoch !== this.epoch) return;
      const observed = validateScopeObservation(data);
      this.observation.set(observed);
      this.notice.set(
        'Scoped View observation received. This is data about a completed read, not permission to execute recovery.',
      );
      if (this.expiry) clearTimeout(this.expiry);
      this.expiry = setTimeout(
        () => this.clear('Scope observation expired. Private observation and provenance cleared.'),
        observationRemainingMs(observed),
      );
    } catch {
      if (epoch === this.epoch)
        this.clear(
          'Verified scope observation unavailable, stale or mismatched. Private results withheld.',
        );
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  observeFresh() {
    if (!this.observation()) return;
    try {
      const keys = Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i));
      this.fresh.set(
        keys.some((k) => k?.startsWith('milagros-s06c.remote.'))
          ? 'Other recovery references present'
          : 'Observed no checkout recovery keys in this profile',
      );
    } catch {
      this.fresh.set('Fresh profile storage unavailable');
    }
  }
  reviewProvenance() {
    if (this.observation()) this.provenanceReviewed.set(true);
  }
  clear(reason = 'Local session ended. Server-side session revocation is not claimed.') {
    this.epoch++;
    this.request?.abort();
    this.request = null;
    if (this.expiry) clearTimeout(this.expiry);
    this.expiry = null;
    this.transport.clear();
    this.password = '';
    this.authenticated.set(false);
    this.busy.set(false);
    this.observation.set(null);
    this.provenanceReviewed.set(false);
    this.fresh.set('Not observed');
    this.notice.set(reason);
  }
  @HostListener('window:blur') blur() {
    this.clear('Window context left. RAM credentials and private observations cleared.');
  }
  @HostListener('window:offline') offline() {
    this.clear('Offline. RAM credentials and private observations cleared.');
  }
  ngOnDestroy() {
    this.clear();
  }
}
