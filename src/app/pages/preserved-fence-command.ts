import { Component, HostListener, OnDestroy, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { environment } from '../../environments/environment';
import { PreservedFenceTransport } from '../core/preserved-fence-transport';
import { PRESERVED_FENCE_RAW } from '../core/preserved-fence-fixture';
import { RECOVERY_REFERENCE } from '../core/session-recovery-model';
import {
  validateFencePreflightObservation,
  validateFenceReconciliationObservation,
  fenceObservationRemainingMs,
  type DeepReadonly,
  type FencePreflightObservation,
  type FenceReconciliationObservation,
} from '../core/fence-phase-dto.mjs';

declare global {
  interface Window {
    milagrosReadFencePreflightObservation?: () => Promise<unknown>;
    milagrosReadFenceReconciliation?: () => Promise<unknown>;
  }
}
@Component({
  selector: 'app-preserved-fence-command',
  imports: [FormsModule],
  templateUrl: './preserved-fence-command.html',
  styleUrls: ['./checkout-prototype.css', './session-recovery-prototype.css'],
})
export class PreservedFenceCommand implements OnDestroy {
  readonly available =
    !!environment.apiBaseUrl && window.location.origin === 'http://127.0.0.1:4250';
  readonly reference = RECOVERY_REFERENCE;
  readonly raw = PRESERVED_FENCE_RAW;
  readonly authAttempted = signal(false);
  readonly authenticated = signal(false);
  readonly busy = signal(false);
  readonly preflightAttempted = signal(false);
  readonly reconciliationAttempted = signal(false);
  readonly preflight = signal<DeepReadonly<FencePreflightObservation> | null>(null);
  readonly reconciliation = signal<DeepReadonly<FenceReconciliationObservation> | null>(null);
  readonly provenanceReviewed = signal(false);
  readonly intent = signal(false);
  readonly fresh = signal('Not observed');
  readonly attempts = signal(0);
  readonly delivery = signal<'not_sent' | 'pending' | 'observed' | 'uncertain'>('not_sent');
  readonly notice = signal(
    'No request has started. This action requires a separately reviewed finite local stage.',
  );
  password = '';
  private readonly transport = new PreservedFenceTransport();
  private authAbort: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private epoch = 0;
  get observation() {
    return this.reconciliation() ?? this.preflight();
  }
  get ready() {
    return (
      this.available &&
      this.authenticated() &&
      this.transport.signedIn &&
      !this.busy() &&
      !!this.preflight() &&
      fenceObservationRemainingMs(this.preflight()!) > 0 &&
      this.provenanceReviewed() &&
      this.intent() &&
      this.fresh() === 'Observed no checkout recovery keys in this profile' &&
      this.attempts() === 0
    );
  }
  private expireAt(value: FencePreflightObservation | FenceReconciliationObservation) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(
      () =>
        this.clear('Observation expired. Private results and intent cleared; no retry is armed.'),
      fenceObservationRemainingMs(value),
    );
  }
  async signIn() {
    if (!this.available || this.authAttempted() || this.busy() || !this.password) return;
    this.authAttempted.set(true);
    this.busy.set(true);
    const epoch = this.epoch,
      password = this.password;
    this.password = '';
    this.authAbort = new AbortController();
    try {
      await this.transport.signInOnce(
        password,
        AbortSignal.any([this.authAbort.signal, AbortSignal.timeout(15000)]),
      );
      if (epoch !== this.epoch) return;
      this.authenticated.set(true);
      this.notice.set('Fresh ordinary session received. Read current preflight explicitly.');
      this.timer = setTimeout(() => this.clear('Local session privacy timeout.'), 115000);
    } catch {
      if (epoch === this.epoch) this.clear('Sign-in unavailable. No automatic retry.');
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async readPreflight() {
    if (
      !this.available ||
      !this.authenticated() ||
      !this.transport.signedIn ||
      this.busy() ||
      this.preflightAttempted()
    )
      return;
    this.preflightAttempted.set(true);
    this.busy.set(true);
    const epoch = this.epoch;
    try {
      if (typeof window.milagrosReadFencePreflightObservation !== 'function') throw Error();
      const value = await window.milagrosReadFencePreflightObservation();
      if (epoch !== this.epoch) return;
      const checked = validateFencePreflightObservation(value);
      this.preflight.set(checked);
      this.expireAt(checked);
      this.notice.set(
        'Current preflight observed. This data does not authorize a command; the finite owner and server check again on admission.',
      );
    } catch {
      if (epoch === this.epoch)
        this.clear(
          'Preflight unavailable, expired, denied or mismatched. Private details withheld.',
        );
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  observeFresh() {
    if (!this.observation || this.busy()) return;
    this.intent.set(false);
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
    if (this.preflight() && !this.busy()) {
      this.provenanceReviewed.set(true);
      this.intent.set(false);
    }
  }
  setIntent(value: boolean) {
    this.intent.set(
      value &&
        !!this.preflight() &&
        this.provenanceReviewed() &&
        this.attempts() === 0 &&
        !this.busy(),
    );
  }
  async submit() {
    if (!this.ready) return;
    this.attempts.set(1);
    this.intent.set(false);
    this.busy.set(true);
    this.delivery.set('pending');
    const epoch = this.epoch;
    this.notice.set(
      'One native attempt admitted locally. Delivery pending; no duplicate or automatic retry is available.',
    );
    try {
      await this.transport.submitPreservedFenceOnce();
      if (epoch !== this.epoch) return;
      this.delivery.set('observed');
      this.notice.set(
        'Response delivery observed. Neither original is settled by this response. Read the independent outcomes.',
      );
    } catch {
      if (epoch === this.epoch) {
        this.delivery.set('uncertain');
        this.notice.set(
          'Delivery uncertain. Do not retry. Read the root and preserved fence independently.',
        );
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async reconcile() {
    if (
      !this.available ||
      !this.authenticated() ||
      this.busy() ||
      this.attempts() !== 1 ||
      this.reconciliationAttempted()
    )
      return;
    this.reconciliationAttempted.set(true);
    this.busy.set(true);
    const epoch = this.epoch;
    try {
      if (typeof window.milagrosReadFenceReconciliation !== 'function') throw Error();
      const value = await window.milagrosReadFenceReconciliation();
      if (epoch !== this.epoch) return;
      const checked = validateFenceReconciliationObservation(value);
      this.reconciliation.set(checked);
      this.preflight.set(null);
      this.expireAt(checked);
      this.notice.set(
        checked.named_server_graph === 'RECONCILED_NAMED_TARGET_ONLY'
          ? 'Named server graph reconciled from both independent originals. Old browser storage remains unavailable; checkout is not released.'
          : 'Named server graph unresolved. One receipt or an Unknown outcome cannot settle both originals. No retry is available.',
      );
    } catch {
      if (epoch === this.epoch)
        this.clear(
          'Independent outcomes unavailable or mismatched. Graph remains unresolved. No retry.',
        );
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  clear(reason = 'Local session ended. Server session revocation is not claimed.') {
    this.epoch++;
    this.authAbort?.abort();
    this.transport.clear();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.password = '';
    this.authenticated.set(false);
    this.busy.set(false);
    this.preflight.set(null);
    this.reconciliation.set(null);
    this.provenanceReviewed.set(false);
    this.intent.set(false);
    this.fresh.set('Not observed');
    if (this.delivery() === 'pending') this.delivery.set('uncertain');
    this.notice.set(reason);
  }
  @HostListener('window:blur') blur() {
    this.clear('Window context left. Private details and intent cleared. No retry is armed.');
  }
  @HostListener('window:offline') offline() {
    this.clear(
      'Offline. Private details and RAM credentials cleared. Any admitted attempt stays spent.',
    );
  }
  ngOnDestroy() {
    this.clear();
  }
}
