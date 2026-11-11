import { Component, HostListener, OnDestroy, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  EvacuationPlanning,
  PlanningComparison,
  PlanActor,
  PlanIntent,
  PlanScenario,
} from '../core/evacuation-planning';
@Component({
  selector: 'app-evacuation-planning',
  imports: [FormsModule, RouterLink],
  templateUrl: './evacuation-planning.html',
  styleUrls: ['./original-evidence.css', './authority-review.css', './evacuation-planning.css'],
})
export class EvacuationPlanningPage implements OnDestroy {
  readonly model = inject(EvacuationPlanning);
  /** The receiving purpose in plain words; the stored value stays as the model compares it. */
  purposeLabel(p: string): string {
    return p === 'SYNTHETIC receiving planning' ? 'Sample receiving plan' : p;
  }
  readonly enabled = !environment.apiBaseUrl;
  readonly view = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('view') ?? 'capacity')),
    { initialValue: 'capacity' },
  );
  readonly tabs = [
    ['capacity', 'Capacity & room source'],
    ['eligibility', 'Selected-member comparison'],
    ['receiving', 'Receiving & reservations'],
  ];
  readonly projection = signal<ReturnType<EvacuationPlanning['project']> | null>(null);
  readonly original = signal<PlanningComparison | null>(null);
  readonly notice = signal('');
  readonly busy = signal(false);
  readonly online = signal(true);
  role: PlanActor = 'planner';
  scenario: PlanScenario = 'unknown';
  intent: PlanIntent = 'arrival';
  viewAs = false;
  superAdmin = false;
  private epoch = 0;
  constructor() {
    if (this.enabled) void this.read();
  }
  readFixture() {
    return Promise.resolve(this.model.project());
  }
  async read() {
    if (!this.enabled || !this.online()) return;
    const n = ++this.epoch;
    this.projection.set(null);
    this.busy.set(true);
    try {
      const p = await this.readFixture();
      if (n !== this.epoch) return;
      this.projection.set(p);
      this.notice.set(
        'Sample data reloaded. Nothing was saved, confirmed or sent.',
      );
    } catch {
      if (n === this.epoch) {
        this.clear();
        this.notice.set('Sample data could not be loaded. Private comparison and form details were cleared.');
      }
    } finally {
      if (n === this.epoch) this.busy.set(false);
    }
  }
  privateRead() {
    return (
      this.enabled &&
      this.online() &&
      !this.busy() &&
      this.projection()?.private_fields === 'included'
    );
  }
  clear() {
    this.epoch++;
    this.projection.set(null);
    this.original.set(null);
    this.model.clearPrivate();
    this.intent = 'arrival';
    this.busy.set(false);
  }
  actorChange() {
    this.clear();
    this.model.actor = this.role;
    this.model.viewAs = this.viewAs;
    this.model.superAdmin = this.superAdmin;
    void this.read();
  }
  configure() {
    if (!this.privateRead()) return;
    this.model.configure(this.scenario);
    void this.read();
  }
  select(id: string, value: boolean) {
    if (!this.privateRead()) return;
    this.model.select(id, value);
    void this.read();
  }
  mapping(id: string, room: string) {
    if (!this.privateRead()) return;
    this.model.map(id, room);
    void this.read();
  }
  changeIntent() {
    if (!this.privateRead()) return;
    this.model.setIntent(this.intent);
    void this.read();
  }
  toggleRoom() {
    if (!this.privateRead()) return;
    this.model.toggleRoom();
    void this.read();
  }
  reduceRoom() {
    if (!this.privateRead()) return;
    this.model.toggleReducedRoom();
    void this.read();
  }
  reduceShared() {
    if (!this.privateRead()) return;
    this.model.toggleReducedShared();
    void this.read();
  }
  expire() {
    if (!this.privateRead()) return;
    this.model.expire();
    void this.read();
  }
  compare() {
    if (!this.privateRead()) return;
    this.original.set(this.model.compare());
    this.projection.set(this.model.project());
    this.notice.set(
      'Local comparison only; baseline counts unchanged. History is volatile and resets on reload/context loss.',
    );
  }
  json(v: unknown) {
    return JSON.stringify(v, null, 2);
  }
  @HostListener('window:offline') offline() {
    this.online.set(false);
    this.clear();
    this.notice.set(
      'Offline: all selected identities, needs, mapping, comparisons, forms and volatile history cleared. No stored draft or replay.',
    );
  }
  @HostListener('window:online') connected() {
    this.online.set(true);
    void this.read();
  }
  ngOnDestroy() {
    this.clear();
  }
}
