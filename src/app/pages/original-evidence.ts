import { Component, HostListener, OnDestroy, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { OriginalEvidenceExercise, RecoveryRef } from '../core/original-evidence';
import { environment } from '../../environments/environment';
@Component({
  selector: 'app-original-evidence',
  imports: [FormsModule, RouterLink],
  templateUrl: './original-evidence.html',
  styleUrl: './original-evidence.css',
})
export class OriginalEvidencePage implements OnDestroy {
  readonly enabled = !environment.apiBaseUrl;
  readonly model = new OriginalEvidenceExercise();
  readonly tick = signal(0);
  readonly view = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('view') ?? 'originals')), { initialValue: 'originals' });
  readonly tabs = [
    ['originals', 'OE01 Originals'],
    ['select', 'OE02 Select'],
    ['transfer', 'OE03 Transfer & recovery'],
    ['attach', 'OE04 Review & attach'],
    ['download', 'OE05 Original access'],
    ['history', 'OE06 History & unlink'],
  ];
  readonly key = 'milagros:synthetic-originals:v1:ordinary-recorder:local:centre-01';
  scenario = 'valid';
  recovery = 'found';
  reason = '';
  expectedConfig = 12;
  expectedEvidence = 2;
  expectedProfile = 1;
  notice = '';
  constructor() {
    if (!this.enabled) return;
    try {
      const stored = sessionStorage.getItem(this.key);
      if (stored === null) return;
      const raw = JSON.parse(stored);
      if (
        raw &&
        Object.keys(raw).sort().join(',') === 'centre,kind,uuid' &&
        raw.centre === 'synthetic-centre-01' &&
        ['upload', 'attach'].includes(raw.kind) &&
        typeof raw.uuid === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(raw.uuid)
      )
        this.model.hydrate(raw as RecoveryRef);
      else this.failReference('Recovery reference unavailable or corrupt. The stored shape is invalid.');
    } catch {
      this.failReference('Recovery reference unavailable or corrupt. Reading or parsing recovery storage failed.');
    }
  }
  act(action: () => void) {
    if (!this.enabled) return;
    action();
    this.notice = '';
    this.reason = '';
    this.persist();
    this.tick.update((n) => n + 1);
  }
  persist() {
    if (this.model.referenceUnavailable) return;
    try {
      if (this.model.pending) {
        const raw = JSON.stringify(this.model.pending);
        sessionStorage.setItem(this.key, raw);
        if (sessionStorage.getItem(this.key) !== raw) throw new Error('Reference readback failed');
      } else sessionStorage.removeItem(this.key);
    } catch {
      this.failReference(
        'The recovery reference could not be saved. No further sample action will be sent. Keep this page open; do not retry or start a new one.',
      );
    }
  }
  failReference(message: string) {
    this.model.recoveryFault(message);
    this.expectedConfig = 0;
    this.expectedEvidence = 0;
    this.expectedProfile = 0;
    this.reason = '';
    this.notice = '';
  }
  retryReference() {
    if (!this.model.referenceUnavailable || !this.model.pending) return;
    try {
      const raw = JSON.stringify(this.model.pending);
      const stored = sessionStorage.getItem(this.key);
      if (stored !== null && stored !== raw) {
        this.notice = 'A different stored reference exists. Preserve it and request manual reconciliation; nothing was overwritten.';
        return;
      }
      sessionStorage.setItem(this.key, raw);
      if (sessionStorage.getItem(this.key) !== raw) throw new Error('Readback failed');
      this.model.referenceUnavailable = false;
      this.model.stage = 'unknown';
      this.model.message =
        'The reference is kept on this page. The result is still unknown. You can only recover this same action; nothing new was sent.';
      this.notice = '';
      this.tick.update((n) => n + 1);
    } catch {
      this.notice = 'Reference storage remains unavailable. All new intents remain blocked.';
    }
  }
  reconcile() {
    this.notice =
      'Manual check requested for this sample. Nothing is removed or replaced, and no new action is started. This exercise stays blocked.';
  }
  choose() {
    this.act(() => this.model.choose(this.scenario as 'valid'));
  }
  start() {
    this.act(() => this.model.start(crypto.randomUUID()));
  }
  advance() {
    this.act(() => this.model.advance());
  }
  validate() {
    this.act(() => this.model.validate(this.scenario === 'malformed'));
  }
  cancel() {
    this.act(() => this.model.cancel());
  }
  recover() {
    this.act(() => this.model.recover(this.recovery as 'found'));
  }
  attach() {
    this.act(() => this.model.attach(crypto.randomUUID(), this.expectedConfig, this.expectedEvidence, this.expectedProfile));
  }
  context(kind: 'revoked' | 'offline' | 'failed' | 'centre') {
    this.act(() => this.model.setContext(kind));
    this.expectedConfig = 0;
    this.expectedEvidence = 0;
    this.expectedProfile = 0;
    this.scenario = 'valid';
    this.recovery = 'found';
  }
  parent() {
    this.act(() => {
      this.model.parentSaved = !this.model.parentSaved;
      this.model.clearPrivate();
    });
  }
  markMissing() {
    if (this.model.original) this.model.original = { ...this.model.original, available: false };
  }
  unlink() {
    const reason = this.reason;
    this.act(() => this.model.unlink(reason));
  }
  download() {
    if (!this.model.authorized || !this.model.original?.available) return;
    this.notice =
      'Sample only: in the real system, the original file would download here after access and history checks. This practice screen has no file to download.';
  }
  @HostListener('window:offline') offline() {
    this.context('offline');
  }
  ngOnDestroy() {
    this.model.clearPrivate();
    this.reason = '';
  }
}
