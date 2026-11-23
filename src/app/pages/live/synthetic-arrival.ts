import { Component, HostListener, OnDestroy, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService } from '../../core/access';
import { SyntheticArrivalApi } from '../../core/synthetic-arrival-api';
import { ConnectedArrival } from '../../core/connected-arrival';
import { plainKey } from '../../core/plain-words';
import { manilaDateTime } from '../../core/dates';
@Component({
  selector: 'app-live-synthetic-arrival',
  imports: [FormsModule, RouterLink],
  templateUrl: './synthetic-arrival.html',
  styleUrls: [
    '../original-evidence.css',
    '../authority-review.css',
    '../evacuation-planning.css',
    '../connected-planning.css',
  ],
})
export class LiveSyntheticArrival implements OnDestroy {
  readonly w = plainKey;
  readonly when = manilaDateTime;
  readonly access = inject(AccessService);
  readonly model = new ConnectedArrival(inject(SyntheticArrivalApi), {
    getItem: (k) => sessionStorage.getItem(k),
    setItem: (k, v) => sessionStorage.setItem(k, v),
    removeItem: (k) => sessionStorage.removeItem(k),
  });
  readonly view = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('view') ?? 'arrival')),
    { initialValue: 'arrival' },
  );
  readonly armed = signal(false);
  command(kind: 'save' | 'confirm' | 'arrive' | 'fence') {
    if (this.armed()) void this.model[kind]();
  }
  private key = '';
  constructor() {
    effect(() => {
      const k = JSON.stringify([
        this.access.signedIn(),
        this.access.current(),
        this.access.viewingAs(),
        this.access.scopeFilter(),
      ]);
      if (k !== this.key) {
        this.key = k;
        this.armed.set(false);
        this.model.clear();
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
    this.model.notice.set(
      'Window context left. Private data cleared; read current access/cohort and original outcomes explicitly.',
    );
  }
  ngOnDestroy() {
    this.armed.set(false);
    this.model.destroy();
  }
}
