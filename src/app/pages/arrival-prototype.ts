import { PlainRecord } from './plain-record';
import { Component, HostListener, OnDestroy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { environment } from '../../environments/environment';
import { ArrivalWorkbench, ReferenceStorage } from '../core/arrival-workbench';
import { ArrivalScenario } from '../core/arrival-fixture';
const browserStorage: ReferenceStorage = {
  getItem: (k) => sessionStorage.getItem(k),
  setItem: (k, v) => sessionStorage.setItem(k, v),
  removeItem: (k) => sessionStorage.removeItem(k),
};
@Component({
  selector: 'app-arrival-prototype',
  imports: [PlainRecord, FormsModule, RouterLink],
  templateUrl: './arrival-prototype.html',
  styleUrls: ['./original-evidence.css', './authority-review.css', './evacuation-planning.css', './connected-planning.css'],
})
export class ArrivalPrototype implements OnDestroy {
  readonly model = environment.apiBaseUrl ? null : new ArrivalWorkbench(browserStorage);
  readonly view = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('view') ?? 'arrival')), { initialValue: 'arrival' });
  readonly scenarios: ArrivalScenario[] = [
    'ready',
    'baseline_unknown',
    'needs_zero',
    'room_zero',
    'shared_low',
    'linked_active',
    'room_archived',
    'source_expired',
  ];
  scenario: ArrivalScenario = 'ready';
  revoked = false;
  viewAs = false;
  roleChanged() {
    this.model?.context(this.model.role(), this.revoked, this.viewAs);
  }
  contextChanged() {
    if (this.model) this.model.context(this.model.role(), this.revoked, this.viewAs);
  }
  present(id: string) {
    return this.model?.current()?.present.some((p) => p.member_id === id) ?? false;
  }
  json(v: unknown) {
    return JSON.stringify(v, null, 2);
  }
  date(v: number) {
    return new Date(v).toISOString();
  }
  @HostListener('window:offline') offline() {
    this.model?.offline();
  }
  @HostListener('window:online') online() {
    this.model?.reconnect();
  }
  @HostListener('window:blur') blur() {
    if (this.model) this.model.context(this.model.role(), this.revoked, this.viewAs);
  }
  ngOnDestroy() {
    this.model?.destroy();
  }
}
