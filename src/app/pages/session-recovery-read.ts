import { Component, HostListener, OnDestroy, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { environment } from '../../environments/environment';
import { SessionRecoveryReader } from '../core/session-recovery-reader';
import { SessionRecoveryReadTransport } from '../core/session-recovery-read-transport';
import { RECOVERY_REFERENCE } from '../core/session-recovery-model';

@Component({
  selector: 'app-session-recovery-read',
  imports: [FormsModule],
  templateUrl: './session-recovery-read.html',
  styleUrls: ['./checkout-prototype.css', './session-recovery-prototype.css'],
})
export class SessionRecoveryRead implements OnDestroy {
  readonly available =
    !!environment.apiBaseUrl && window.location.origin === 'http://127.0.0.1:4250';
  private readonly transport = new SessionRecoveryReadTransport();
  private readonly reader = new SessionRecoveryReader(this.transport);
  readonly view = signal(this.reader.state);
  readonly authenticated = signal(false);
  readonly authenticating = signal(false);
  readonly attempted = signal(false);
  readonly fresh = signal('Not observed');
  readonly authNotice = signal(
    'A separately released backend owner and fresh normal sign-in are required.',
  );
  readonly reference = RECOVERY_REFERENCE;
  password = '';
  private authRequest: AbortController | null = null;
  private expiry: ReturnType<typeof setTimeout> | null = null;
  private localDeadline = 0;
  private armPrivacyDeadline() {
    if (this.expiry) clearTimeout(this.expiry);
    const remaining = Math.max(0, Math.min(115000, this.localDeadline - performance.now()));
    this.expiry = setTimeout(
      () => this.clear('Local privacy deadline reached. Read-only review ended.'),
      remaining,
    );
  }
  async signIn() {
    if (!this.available || this.attempted() || !this.password || this.authenticating()) return;
    this.attempted.set(true);
    this.localDeadline = performance.now() + 540000;
    this.authenticating.set(true);
    this.authRequest = new AbortController();
    const request = this.authRequest;
    const password = this.password;
    this.password = '';
    try {
      await this.transport.signIn(
        password,
        AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
      );
      if (request.signal.aborted) return;
      this.authenticated.set(true);
      this.authNotice.set(
        'Fresh ordinary session received. Read current access separately; no recovery action is enabled.',
      );
      this.armPrivacyDeadline();
    } catch {
      if (!request.signal.aborted)
        this.clear('Normal sign-in was not verified. No automatic retry is available.');
    } finally {
      this.authenticating.set(false);
    }
  }
  async read(kind: 'access' | 'root' | 'fence') {
    if (!this.available || !this.authenticated()) return;
    const pending = kind === 'access' ? this.reader.readAccess() : this.reader.readOwn(kind);
    this.view.set(this.reader.state);
    await pending;
    this.view.set(this.reader.state);
    if (!this.transport.signedIn || !this.reader.state.access)
      this.clear('Session or current private access unavailable. Private results cleared.');
    else this.armPrivacyDeadline();
  }
  observeFresh() {
    if (!this.view().access) return;
    try {
      const keys = Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i));
      this.fresh.set(
        keys.some((k) => k?.startsWith('milagros-s06c.remote.'))
          ? 'Other recovery references present in this profile'
          : 'Observed no checkout recovery keys in this profile',
      );
    } catch {
      this.fresh.set('Fresh profile storage unavailable');
    }
  }
  clear(reason = 'Local session ended. Server-side session revocation is not claimed.') {
    this.authRequest?.abort();
    this.authRequest = null;
    if (this.expiry) clearTimeout(this.expiry);
    this.expiry = null;
    this.password = '';
    this.transport.clear();
    this.reader.clear(reason);
    this.authenticated.set(false);
    this.authenticating.set(false);
    this.fresh.set('Not observed');
    this.authNotice.set(reason);
    this.view.set(this.reader.state);
  }
  get reconciled() {
    return this.reader.serverGraphReconciled;
  }
  @HostListener('window:blur') blur() {
    this.clear('Window context left. Private results and RAM credentials cleared.');
  }
  @HostListener('window:offline') offline() {
    this.clear('Offline. Private results and RAM credentials cleared.');
  }
  ngOnDestroy() {
    this.clear();
  }
}
