import { CentreMap } from './centre-map';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService } from '../core/access';
import { BARANGAYS } from '../core/barangays';
import {
  CentreResult,
  CentreReviewStore,
  ExerciseCentre,
  canReadCentre,
  centrePermission,
  pressure,
  profileOf,
} from '../core/centre-review';
import { CentreIntakeStore } from '../core/centre-intake';
import { exactDateTime } from '../core/dates';
import { Toasts } from '../core/toast';

@Component({
  selector: 'app-centres',
  imports: [FormsModule, RouterLink, CentreMap],
  templateUrl: './centres.html',
  styleUrls: ['./vulnerability.css', './centres.css'],
})
export class CentresPage {
  readonly intakeStore = inject(CentreIntakeStore);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  readonly store = inject(CentreReviewStore);
  private route = inject(ActivatedRoute);
  readonly view = this.route.snapshot.data['view'] as string;
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly local = this.access.mode === 'local';
  readonly state = signal('ready');
  readonly query = signal('');
  readonly status = signal('All');
  readonly errors = signal<string[]>([]);
  readonly notice = signal('');
  readonly saved = signal<ExerciseCentre | null>(null);
  readonly draft = signal<ExerciseCentre | null>(null);
  readonly latest = signal<ExerciseCentre | null>(null);
  readonly conflict = signal(false);
  readonly snapshotPeople = signal<number | null>(null);
  readonly snapshotFamilies = signal<number | null>(null);
  readonly pressure = pressure;
  readonly time = exactDateTime;
  readonly canView = computed(() => centrePermission(this.access.current()));
  readonly canWrite = computed(() => centrePermission(this.access.current(), 'Publish'));
  readonly rows = computed(() =>
    this.store
      .all()
      .filter((c) => canReadCentre(this.access.current(), c))
      .filter(
        (c) =>
          `${c.name} ${c.barangay} ${c.manager}`.toLowerCase().includes(this.query().toLowerCase()) &&
          (this.status() === 'All' || c.status === this.status()),
      ),
  );
  readonly targets = computed(() => this.store.all().filter((c) => c.id !== this.id() && canReadCentre(this.access.current(), c)));
  readonly barangays = computed(() =>
    BARANGAYS.filter(
      (b) =>
        this.access.current().superAdmin ||
        this.access.current().scope === 'lgu' ||
        (this.access.current().scope as string[]).includes(b.name),
    ).map((b) => b.name),
  );
  readonly titles: Record<string, string> = {
    registry: 'Evacuation centre operations',
    map: 'Centre location and navigation',
    detail: 'Centre operations detail',
    profile: 'Centre profile and safety record',
    zones: 'Zones and room plans',
    services: 'Nine centre service checks',
    overflow: 'Capacity pressure and overflow proposal',
  };
  readonly profileKeys = Object.keys(profileOf(this.store.all()[0])) as (keyof ReturnType<typeof profileOf>)[];
  readonly profileLabels: Record<keyof ReturnType<typeof profileOf>, string> = {
    name: 'Facility name',
    barangay: 'Barangay',
    address: 'Location / address',
    manager: 'Accountable manager',
    contact: 'Contact reference',
    capacity: 'People capacity',
    status: 'Operating status',
    inspection: 'Safety inspection state',
    inspector: 'Inspector',
    inspection_at: 'Inspection time',
    inspection_source: 'Inspection evidence',
    restrictions: 'Safety and operating restrictions',
    proposed_lat: 'Proposed latitude',
    proposed_lng: 'Proposed longitude',
    location_source: 'Proposed location source',
  };
  readonly locationReviewSource = signal('');
  reviewLocation(id: string) {
    if (!this.allowed()) return;
    if (!this.intakeStore.reviewLocation(this.access.current(), id, this.locationReviewSource())) {
      this.errors.set(['Supply a complete administrator point, its source and location-review evidence before confirming.']);
      return;
    }
    this.locationReviewSource.set('');
    this.errors.set([]);
    this.notice.set('Location review recorded in this exercise only; no operating or route safety approval.');
  }
  mapUrl(c: ExerciseCentre) {
    return (
      'https://www.google.com/maps/search/?' + new URLSearchParams({ api: '1', query: c.proposed_lat + ',' + c.proposed_lng }).toString()
    );
  }
  directionsUrl(c: ExerciseCentre) {
    return (
      'https://www.google.com/maps/dir/?' + new URLSearchParams({ api: '1', destination: c.proposed_lat + ',' + c.proposed_lng }).toString()
    );
  }
  constructor() {
    effect(() => {
      this.id();
      this.access.current();
      untracked(() => this.load());
    });
  }
  link(view: string, id?: string) {
    return ['/sakuna/evacuation-centres', view, ...(id ? [id] : [])];
  }
  load() {
    const c = this.id() ? this.store.byId(this.id()!) : undefined;
    this.saved.set(c && canReadCentre(this.access.current(), c) ? structuredClone(c) : null);
    this.draft.set(this.saved() ? structuredClone(this.saved()!) : null);
    this.latest.set(null);
    this.conflict.set(false);
    this.errors.set([]);
    this.notice.set('');
    this.snapshotPeople.set(null);
    this.snapshotFamilies.set(null);
  }
  ready(c: ExerciseCentre) {
    return c.services.filter((s) => s.status === 'Ready' && s.facility_revision === c.facility_revision).length;
  }
  value(c: ExerciseCentre, key: keyof ReturnType<typeof profileOf>) {
    const v = c[key];
    return v === null || v === '' ? 'Unknown / not recorded' : key === 'inspection_at' ? exactDateTime(String(v)) : String(v);
  }
  localTime(iso: string) {
    const d = new Date(iso);
    return Number.isFinite(d.getTime()) ? new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 16) : '';
  }
  iso(local: string) {
    return local ? new Date(local + ':00+08:00').toISOString() : '';
  }
  addZone() {
    this.draft.update((c) =>
      c ? { ...c, zones: [...c.zones, { id: crypto.randomUUID(), name: '', capacity: null, accessible: 'Unknown', restrictions: '' }] } : c,
    );
  }
  removeZone(id: string) {
    this.draft.update((c) => (c ? { ...c, zones: c.zones.filter((z) => z.id !== id) } : c));
  }
  dirtyOverflow() {
    const s = this.saved(),
      d = this.draft();
    return !!s && !!d && JSON.stringify(s.overflow) !== JSON.stringify(d.overflow);
  }
  target(c: ExerciseCentre) {
    const t = this.store.byId(c.overflow.target_id);
    return t && canReadCentre(this.access.current(), t) ? t : null;
  }
  private allowed() {
    if (!this.local || !this.canView() || !this.canWrite() || this.state() === 'denied') {
      this.errors.set(['Scoped centre View/Publish permission is required.']);
      return false;
    }
    if (this.state() === 'loading' || this.state() === 'unavailable') {
      this.errors.set(['Exercise service unavailable; draft preserved and no action applied.']);
      return false;
    }
    return true;
  }
  private result(r: CentreResult) {
    if (!r.ok) {
      this.errors.set(r.errors);
      this.conflict.set(r.code === 'conflict');
      return;
    }
    this.saved.set(structuredClone(r.centre));
    this.draft.set(structuredClone(r.centre));
    this.latest.set(null);
    this.conflict.set(false);
    this.errors.set([]);
    this.notice.set('Saved in this exercise session only. No actual centre, occupancy, service availability or transfer was changed.');
    this.toasts.success('Saved in this exercise session.');
  }
  save(kind: 'profile' | 'zones' | 'services' | 'overflow' | 'review-overflow') {
    const c = this.saved(),
      d = this.draft();
    if (!c || !d || !this.allowed() || this.conflict()) return;
    if (kind === 'review-overflow' && this.dirtyOverflow()) {
      this.errors.set(['Save and review the current proposal separately.']);
      return;
    }
    const p = this.access.current();
    this.result(
      kind === 'profile'
        ? this.store.saveProfile(p, c.id, c.version, profileOf(d))
        : kind === 'zones'
          ? this.store.saveZones(p, c.id, c.version, d.zones)
          : kind === 'services'
            ? this.store.saveServices(p, c.id, c.version, d.services)
            : this.store.saveOverflow(p, c.id, c.version, { ...d.overflow, reviewed: kind === 'review-overflow' }),
    );
  }
  snapshot() {
    const c = this.saved(),
      people = this.snapshotPeople(),
      families = this.snapshotFamilies();
    if (!c || !this.allowed()) return;
    if (people === null || families === null) {
      this.errors.set(['Enter both the people count and the family count.']);
      return;
    }
    this.result(this.store.snapshot(this.access.current(), c.id, c.version, people, families));
  }
  compete() {
    const c = this.saved();
    if (!c || !this.allowed()) return;
    const latest = this.store.byId(c.id)!;
    this.store.saveProfile(this.access.current(), c.id, latest.version, {
      ...profileOf(latest),
      manager: latest.manager + ' · concurrent exercise manager',
    });
  }
  compare() {
    const c = this.saved() ? this.store.byId(this.saved()!.id) : undefined;
    if (c && canReadCentre(this.access.current(), c)) this.latest.set(structuredClone(c));
    else {
      this.saved.set(null);
      this.draft.set(null);
      this.errors.set(['The centre is unavailable or outside scope.']);
    }
  }
  discard() {
    const c = this.latest();
    if (c) {
      this.saved.set(structuredClone(c));
      this.draft.set(structuredClone(c));
      this.latest.set(null);
      this.conflict.set(false);
      this.errors.set([]);
      this.notice.set('Latest exercise centre loaded; previous draft deliberately replaced.');
    }
  }
}
