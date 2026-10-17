import { Component, HostListener, OnDestroy, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { environment } from '../../environments/environment';
import { SessionRecoveryReadTransport } from '../core/session-recovery-read-transport';
import {
  validateFenceReconciliationObservation,
  fenceObservationRemainingMs,
  type DeepReadonly,
  type FenceReconciliationObservation,
} from '../core/fence-phase-dto.mjs';
declare global {
  interface Window {
    milagrosReadReloadRecoveryObservation?: () => Promise<unknown>;
  }
}
@Component({
  selector: 'app-reload-recovery-read',
  imports: [FormsModule],
  templateUrl: './reload-recovery-read.html',
  styleUrls: ['./checkout-prototype.css', './session-recovery-prototype.css'],
})
export class ReloadRecoveryRead implements OnDestroy {
  readonly available =
    !!environment.apiBaseUrl && window.location.origin === 'http://127.0.0.1:4250';
  readonly authAttempted = signal(false);
  readonly authenticated = signal(false);
  readonly readAttempted = signal(false);
  readonly busy = signal(false);
  readonly observation = signal<DeepReadonly<FenceReconciliationObservation> | null>(null);
  readonly fresh = signal('Not observed');
  readonly notice = signal(
    'Read-only recovery review. No sign-in or outcome lookup starts automatically.',
  );
  password = '';
  private epoch = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private abort: AbortController | null = null;
  private readonly transport = new SessionRecoveryReadTransport();
  async signIn() {
    if (!this.available || this.authAttempted() || this.busy() || !this.password) return;
    this.authAttempted.set(true);
    this.busy.set(true);
    const epoch = this.epoch,
      password = this.password;
    this.password = '';
    this.abort = new AbortController();
    try {
      await this.transport.signIn(
        password,
        AbortSignal.any([this.abort.signal, AbortSignal.timeout(15000)]),
      );
      if (epoch !== this.epoch) return;
      this.authenticated.set(true);
      this.notice.set(
        'Fresh ordinary session received for this document. Read the independent outcomes explicitly.',
      );
      this.timer = setTimeout(
        () => this.clear('Local privacy timeout. Reload and sign in explicitly to read again.'),
        115000,
      );
    } catch {
      if (epoch === this.epoch) this.clear('Sign-in unavailable. No automatic retry.');
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async read() {
    if (
      !this.available ||
      !this.authenticated() ||
      !this.transport.signedIn ||
      this.readAttempted() ||
      this.busy()
    )
      return;
    this.readAttempted.set(true);
    this.busy.set(true);
    const epoch = this.epoch;
    try {
      if (typeof window.milagrosReadReloadRecoveryObservation !== 'function') throw Error();
      const value = await window.milagrosReadReloadRecoveryObservation();
      if (epoch !== this.epoch) return;
      const checked = validateFenceReconciliationObservation(value);
      this.observation.set(checked);
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(
        () =>
          this.clear(
            'Current read expired. Private results cleared. Reload and sign in to read again.',
          ),
        fenceObservationRemainingMs(checked),
      );
      this.notice.set(
        checked.named_server_graph === 'RECONCILED_NAMED_TARGET_ONLY'
          ? 'Both named originals verified by independent current reads. This does not clean lost storage or release checkout.'
          : 'Named server graph unresolved. A partial pair or Unknown cannot establish complete reconciliation.',
      );
    } catch {
      if (epoch === this.epoch)
        this.clear(
          'Current outcomes unavailable, expired, denied or mismatched. Private results withheld.',
        );
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  observeFresh() {
    if (!this.observation() || this.busy()) return;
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
  reload() {
    this.clear('Reloading this document. No automatic sign-in or lookup.');
    window.location.reload();
  }
  clear(reason = 'Local session ended. Server session revocation is not claimed.') {
    this.epoch++;
    this.abort?.abort();
    this.abort = null;
    this.transport.clear();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.password = '';
    this.authenticated.set(false);
    this.busy.set(false);
    this.observation.set(null);
    this.fresh.set('Not observed');
    this.notice.set(reason);
  }
  @HostListener('window:blur') blur() {
    this.clear('Window context left. RAM credentials and private results cleared.');
  }
  @HostListener('window:offline') offline() {
    this.clear('Offline. RAM credentials and private results cleared.');
  }
  ngOnDestroy() {
    this.clear();
  }
}
