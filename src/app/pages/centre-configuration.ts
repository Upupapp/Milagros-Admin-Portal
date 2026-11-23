import { Component, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { ConfigurationSummary } from './configuration-summary';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService } from '../core/access';
import {
  CentreConfigurationStore,
  ConfigSnapshot,
  ConfigRoom,
  ConfigZone,
  ConfigEvidence,
  ConfigPolicy,
  EvidenceKind,
  blankEvidence,
  configAccess,
} from '../core/centre-configuration';
@Component({
  selector: 'app-centre-configuration',
  imports: [FormsModule, RouterLink, ConfigurationSummary],
  templateUrl: './centre-configuration.html',
  styleUrls: ['./centre-configuration.css'],
})
export class CentreConfigurationPage {
  readonly access = inject(AccessService);
  readonly store = inject(CentreConfigurationStore);
  private route = inject(ActivatedRoute);
  readonly view = toSignal(this.route.paramMap.pipe(map((p) => p.get('view') ?? 'overview')), { initialValue: 'overview' });
  readonly services = [
    'Water',
    'Toilets/hygiene',
    'Medical',
    'Generator',
    'Food area',
    'Child-friendly space',
    'PWD-accessible zones',
    'Security',
    'Relief distribution',
  ];
  readonly tabs = [
    ['overview', 'Overview'],
    ['rooms', 'Rooms and zones'],
    ['capacity', 'Capacity evidence'],
    ['assessment', 'Assessments'],
    ['service', 'Service gaps'],
    ['policy', 'Draft policy'],
    ['review', 'Review and history'],
  ];
  readonly local = this.access.mode === 'local';
  readonly loadedActor = signal('');
  readonly current = signal<ConfigSnapshot | null>(null);
  readonly latest = signal<ConfigSnapshot | null>(null);
  readonly dirty = signal(false);
  readonly conflict = signal(false);
  readonly pending = signal<string | null>(null);
  readonly errors = signal<string[]>([]);
  readonly notice = signal('');
  readonly reference = signal('');
  zones: ConfigZone[] = [];
  rooms: ConfigRoom[] = [];
  evidence: ConfigEvidence = blankEvidence('capacity');
  policy: ConfigPolicy = {
    source: '',
    revision: '',
    receiving_office: '',
    requirements: '',
    proposed_roles: '',
    separation: 'Unset',
    effective: '',
    expires: '',
    approver_policy: 'Unconfigured',
  };
  readonly canEdit = computed(
    () =>
      this.local &&
      this.loadedActor() === this.access.current().id &&
      !this.access.viewingAs() &&
      configAccess(this.access.current(), true) &&
      !this.pending() &&
      !this.conflict(),
  );
  readonly history = computed(() =>
    this.current() ? this.store.history(this.access.current()).filter((h) => h.snapshot.id === this.current()?.id) : [],
  );
  constructor() {
    effect(() => {
      this.access.current();
      this.access.viewingAs();
      this.view();
      untracked(() => {
        this.clearInputs();
        this.refresh();
      });
    });
  }
  @HostListener('window:beforeunload', ['$event']) beforeUnload(e: BeforeUnloadEvent) {
    if (this.dirty()) {
      e.preventDefault();
      e.returnValue = '';
    }
  }
  clearInputs() {
    this.loadedActor.set('');
    this.current.set(null);
    this.latest.set(null);
    this.pending.set(null);
    this.conflict.set(false);
    this.dirty.set(false);
    this.errors.set([]);
    this.notice.set('');
    this.reference.set('');
    this.zones = [];
    this.rooms = [];
    this.evidence = blankEvidence('capacity');
    this.policy = {
      source: '',
      revision: '',
      receiving_office: '',
      requirements: '',
      proposed_roles: '',
      separation: 'Unset',
      effective: '',
      expires: '',
      approver_policy: 'Unconfigured',
    };
  }
  refresh() {
    if (!this.local) {
      this.current.set(null);
      return;
    }
    const r = this.store.read(this.access.current());
    if (this.dirty() && r) {
      this.latest.set(r);
      this.notice.set('Current configuration read separately. Unsaved inputs are retained.');
      return;
    }
    this.current.set(r);
    this.loadedActor.set(r ? this.access.current().id : '');
    if (r) {
      this.zones = structuredClone(r.zones);
      this.rooms = structuredClone(r.rooms);
      this.policy = structuredClone(r.policy);
      const kind = this.view();
      if (['capacity', 'assessment', 'service'].includes(kind)) this.evidence = blankEvidence(kind as EvidenceKind);
    }
  }
  changed() {
    this.dirty.set(true);
    this.notice.set('');
  }
  addZone() {
    if (!this.canEdit()) return;
    this.zones.push({ id: crypto.randomUUID(), name: '', archived: false });
    this.changed();
  }
  zoneName(id: string) {
    return this.zones.find((z) => z.id === id)?.name ?? 'Unknown zone';
  }
  addRoom() {
    if (!this.canEdit()) return;
    this.rooms.push({
      id: crypto.randomUUID(),
      zone_id: '',
      name: '',
      people: null,
      accessible: 'Unknown',
      restrictions: '',
      archived: false,
    });
    this.changed();
  }
  archive(r: ConfigRoom) {
    if (!this.canEdit()) return;
    r.archived = !r.archived;
    this.changed();
  }
  save() {
    if (!this.canEdit() || !this.current()) return;
    const view = this.view();
    if (view === 'rooms') this.write('rooms', { zones: this.zones, rooms: this.rooms });
    else if (view === 'policy') this.write('policy', this.policy);
    else this.write('evidence', this.evidence);
  }
  write(action: 'rooms' | 'evidence' | 'policy' | 'submit' | 'revoke', input: unknown) {
    if (!this.canEdit() || !this.current()) return;
    const uuid = crypto.randomUUID();
    this.pending.set(uuid);
    this.errors.set([]);
    try {
      const result = this.store.commit(this.access.current(), uuid, this.current()!.version, action, input);
      if (!result.ok) {
        this.pending.set(null);
        this.errors.set(result.errors);
        if (result.code === 'conflict') {
          this.conflict.set(true);
          this.latest.set(this.store.read(this.access.current()));
        }
        return;
      }
      this.pending.set(null);
      this.dirty.set(false);
      this.refresh();
      this.notice.set(
        'Saved in this practice exercise only. Original result v' +
          result.receipt.version +
          '; current configuration v' +
          result.current.version +
          '. Admission remains unavailable.',
      );
    } catch {
      this.notice.set('Save outcome unresolved. Do not submit a replacement. Read the original reference and current configuration.');
    }
  }
  recover() {
    const uuid = this.pending() ?? this.reference().trim();
    if (!uuid) return;
    const receipt = this.store.receipt(this.access.current(), uuid);
    const latest = this.store.read(this.access.current());
    if (!receipt || !latest) {
      this.notice.set('No confirmed result for this actor and reference. Outcome remains unresolved; do not create a replacement.');
      this.pending.set(uuid);
      return;
    }
    this.latest.set(latest);
    this.pending.set(null);
    this.dirty.set(false);
    this.refresh();
    this.notice.set(
      'Original result v' +
        receipt.version +
        '; current configuration v' +
        latest.version +
        '. Read-only recovery did not submit another command.',
    );
  }
  adopt() {
    if (!this.latest()) return;
    if (!confirm('Use the current configuration shown and discard unsaved changes?')) return;
    this.dirty.set(false);
    this.conflict.set(false);
    this.current.set(this.latest());
    this.latest.set(null);
    this.refresh();
  }
  submit() {
    this.write('submit', null);
  }
  revoke() {
    this.write('revoke', null);
  }
  activeRooms() {
    return this.rooms.filter((r) => !r.archived);
  }
}
