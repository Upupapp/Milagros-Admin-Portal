import { PlainRecord } from '../plain-record';
import { Component, HostListener, OnDestroy, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService } from '../../core/access';
import { SyntheticArrivalApi } from '../../core/synthetic-arrival-api';
import { ConnectedArrival } from '../../core/connected-arrival';
import { plainKey } from '../../core/plain-words';
import { dateTime } from '../../core/dates';
import { Icon } from '../../core/ui';
import { InfoTip } from '../info-tip';
/** "Prepare arrival" → "Prepare"; "View arrival private" → "View private": the access chips in the session panel. */
export const shortAction = (a: string) => a.split(' ')[0] + (/\bprivate\b/.test(a) && !a.startsWith('View private') ? ' private' : '');
@Component({
  selector: 'app-live-synthetic-arrival',
  imports: [PlainRecord, FormsModule, RouterLink, Icon, InfoTip],
  templateUrl: './synthetic-arrival.html',
  styleUrls: ['./practice.css'],
})
export class LiveSyntheticArrival implements OnDestroy {
  readonly w = plainKey;
  readonly when = dateTime;
  readonly access = inject(AccessService);
  readonly model = new ConnectedArrival(inject(SyntheticArrivalApi), {
    getItem: (k) => sessionStorage.getItem(k),
    setItem: (k, v) => sessionStorage.setItem(k, v),
    removeItem: (k) => sessionStorage.removeItem(k),
  });
  readonly view = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('view') ?? 'arrival')), { initialValue: 'arrival' });
  readonly armed = signal(false);
  /** Owner's pick (Sample arrival B): Choose people and room → Confirm what you saw → Record arrival. */
  readonly steps = ['Choose people and room', 'Confirm what you saw', 'Record arrival'];
  readonly step = signal(1);
  readonly short = shortAction;
  /** The step shown: steps 2 and 3 need your own saved draft. */
  at() {
    return this.model.draft() ? this.step() : 1;
  }
  command(kind: 'save' | 'confirm' | 'arrive' | 'fence') {
    if (!this.armed()) return;
    const done = this.model[kind]();
    if (kind === 'save' || kind === 'confirm')
      void Promise.resolve(done)
        .then(() => this.advance(kind))
        .catch(() => undefined);
  }
  /** After a saved draft the next step is the observation; after a current confirmation, recording. */
  private advance(kind: 'save' | 'confirm') {
    if (kind === 'save' && this.model.draft() && !this.model.pending()) this.step.set(2);
    if (kind === 'confirm' && this.model.confirmationCurrent()) this.step.set(3);
  }
  /** Checks one saved reference's original result. */
  check(uuid: string) {
    this.model.recoveryTarget = uuid;
    void this.model.recover(uuid);
  }
  /** Closes one unresolved action with a new reference (needs the sample test controls on). */
  close(uuid: string) {
    if (!this.armed() || !this.model.canFence(uuid)) return;
    this.model.recoveryTarget = uuid;
    this.command('fence');
  }
  /** How many saved references still have no known result. */
  unresolved() {
    return this.model.references().filter((r) => !this.model.resolvedUuid(r.uuid)).length;
  }
  /** The chosen destination room, for its support line. */
  /** A room's support flag in words: the source's null is Not recorded. */
  yes(v: boolean | null) {
    return v === null ? 'Not recorded' : v ? 'Yes' : 'No';
  }
  room() {
    return this.model.source()?.source.rooms.find((r) => r.room_id === this.model.roomId) ?? null;
  }
  private key = '';
  constructor() {
    effect(() => {
      const k = JSON.stringify([this.access.signedIn(), this.access.current(), this.access.viewingAs(), this.access.scopeFilter()]);
      if (k !== this.key) {
        // QA (10 Dec 2026): the first read on opening the page is not a change; only a later one clears the forms.
        const changed = this.key !== '';
        this.key = k;
        this.armed.set(false);
        this.step.set(1);
        this.model.clear();
        if (changed)
          this.model.notice.set(
            'Your access or barangay filter changed, so the forms were cleared. Read your access again to continue; saved references are kept.',
          );
      }
    });
  }
  json(v: unknown) {
    return JSON.stringify(v, null, 2);
  }
  present(id: string) {
    return this.model.family()?.aggregate.state.stays.find((p) => p.member_id === id) ?? null;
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
    this.model.notice.set('Window context left. Private data cleared; read current access/cohort and original outcomes explicitly.');
  }
  ngOnDestroy() {
    this.armed.set(false);
    this.model.destroy();
  }
}
