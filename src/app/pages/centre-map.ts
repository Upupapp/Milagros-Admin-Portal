import { Component, DestroyRef, computed, effect, inject, input, signal, untracked, viewChildren } from '@angular/core';
import { FormsModule, NgModel } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccessService } from '../core/access';
import { BARANGAYS } from '../core/barangays';
import { CentreReviewStore, canReadCentre, centrePermission } from '../core/centre-review';
import { CentreIntakeStore, blankIntake } from '../core/centre-intake';
import { MAP_WIDTH, MAP_HEIGHT, completePoint, destinationUrl, mapPoint, relativePoint, viewportTiles } from '../core/centre-map';
import { exactDateTime } from '../core/dates';
import { textHas } from '../core/text-match';

@Component({
  selector: 'app-centre-map',
  imports: [FormsModule, RouterLink],
  templateUrl: './centre-map.html',
  styleUrls: ['./vulnerability.css', './centres.css', './centre-map.css'],
})
export class CentreMap {
  readonly access = inject(AccessService);
  readonly store = inject(CentreReviewStore);
  readonly intake = inject(CentreIntakeStore);
  readonly serviceState = input('ready');
  readonly local = this.access.mode === 'local';
  readonly query = signal('');
  readonly reviewFilter = signal('All');
  readonly selectedId = signal('');
  readonly zoom = signal(13);
  readonly providerEnabled = signal(false);
  readonly loaded = signal<string[]>([]);
  readonly failed = signal<string[]>([]);
  readonly timedOut = signal(false);
  readonly generation = signal(0);
  readonly reviewSource = signal('');
  readonly attested = signal(false);
  readonly externalConsent = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  private timer: ReturnType<typeof setTimeout> | null = null;
  private models = viewChildren(NgModel);
  readonly time = exactDateTime;
  readonly canView = computed(() => this.local && centrePermission(this.access.current()));
  readonly canWrite = computed(
    () => this.canView() && this.serviceState() === 'ready' && centrePermission(this.access.current(), 'Publish'),
  );
  readonly rows = computed(() =>
    this.canView() && this.serviceState() !== 'empty'
      ? this.store
          .all()
          .filter((c) => canReadCentre(this.access.current(), c))
          .filter(
            (c) =>
              textHas(`${c.name} ${c.barangay} ${c.address}`, this.query()) &&
              (this.reviewFilter() === 'All' || (this.intake.locationCurrent(c) ? 'Reviewed' : 'Unreviewed') === this.reviewFilter()),
          )
      : [],
  );
  readonly selected = computed(() => this.rows().find((c) => c.id === this.selectedId()) ?? null);
  readonly centre = computed(() => {
    const c = this.selected();
    return c && mapPoint(c.proposed_lat, c.proposed_lng) ? { lat: c.proposed_lat!, lng: c.proposed_lng! } : null;
  });
  readonly tiles = computed(() => {
    const c = this.centre();
    return this.providerEnabled() && c ? viewportTiles(c, this.zoom()).map((t) => ({ ...t, generation: this.generation() })) : [];
  });
  readonly points = computed(() => {
    const centre = this.centre();
    if (!centre) return [];
    return this.rows()
      .filter((c) => mapPoint(c.proposed_lat, c.proposed_lng))
      .map((c) => ({ c, ...relativePoint(c.proposed_lat!, c.proposed_lng!, centre, this.zoom()) }))
      .filter((p) => p.x >= 80 && p.x <= MAP_WIDTH - 80 && p.y >= 80 && p.y <= MAP_HEIGHT - 80);
  });
  readonly providerState = computed(() =>
    !this.providerEnabled()
      ? 'Not loaded'
      : this.failed().length
        ? 'Provider error / partial imagery'
        : this.tiles().length && this.loaded().length === this.tiles().length
          ? 'Visible tiles loaded'
          : this.timedOut()
            ? 'Provider readiness unconfirmed'
            : 'Loading visible tiles',
  );
  readonly canNavigate = computed(() => {
    const c = this.selected();
    return !!c && completePoint(c.proposed_lat, c.proposed_lng) && this.intake.locationCurrent(c) && this.externalConsent();
  });
  readonly mapUrl = computed(() => {
    const c = this.selected();
    return this.canNavigate() && c ? destinationUrl(c.proposed_lat, c.proposed_lng) : null;
  });
  readonly navigationUrl = computed(() => {
    const c = this.selected();
    return this.canNavigate() && c ? destinationUrl(c.proposed_lat, c.proposed_lng, true) : null;
  });
  constructor() {
    effect(() => {
      JSON.stringify(this.access.current());
      untracked(() => {
        this.selectedId.set('');
        this.query.set('');
        this.stopProvider();
        this.resetReview();
        this.error.set('');
      });
    });
    effect(() => {
      const c = this.selected();
      const fingerprint = c ? this.intake.fingerprint(c, c.address) : '';
      this.zoom();
      untracked(() => {
        void fingerprint;
        this.stopProvider();
        this.resetReview();
      });
    });
    inject(DestroyRef).onDestroy(() => this.clearTimer());
  }
  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
  private resetReview() {
    for (const m of this.models()) if (['point-attested', 'external-consent'].includes(String(m.name))) m.control.setValue(false);
    this.reviewSource.set('');
    this.attested.set(false);
    this.externalConsent.set(false);
  }
  setReviewSource(value: string) {
    this.reviewSource.set(value);
    for (const m of this.models()) if (String(m.name) === 'point-attested') m.control.setValue(false);
    this.attested.set(false);
  }
  select(id: string) {
    this.stopProvider();
    this.resetReview();
    this.selectedId.set(id);
    this.error.set('');
  }
  setZoom(value: number) {
    this.zoom.set(Math.max(2, Math.min(18, value)));
  }
  stopProvider() {
    this.clearTimer();
    this.providerEnabled.set(false);
    this.generation.update((g) => g + 1);
    this.loaded.set([]);
    this.failed.set([]);
    this.timedOut.set(false);
  }
  loadProvider() {
    if (!this.canView() || !this.centre()) return;
    this.stopProvider();
    this.providerEnabled.set(true);
    const generation = this.generation();
    this.timer = setTimeout(() => {
      if (this.providerEnabled() && generation === this.generation()) this.timedOut.set(true);
    }, 10000);
  }
  tileResult(key: string, generation: number, success: boolean) {
    if (!this.providerEnabled() || generation !== this.generation()) return;
    if (success) this.loaded.update((keys) => [...new Set([...keys, key])]);
    else this.failed.update((keys) => [...new Set([...keys, key])]);
    if (this.loaded().length + this.failed().length >= this.tiles().length) this.clearTimer();
  }
  review() {
    const c = this.selected();
    if (!c || !this.canWrite() || !this.attested() || !this.intake.reviewLocation(this.access.current(), c.id, this.reviewSource())) {
      this.error.set(
        'Inspect the selected saved point and its source, record evidence and explicitly attest this location revision. No review was applied.',
      );
      return;
    }
    this.resetReview();
    this.notice.set('Source review recorded in the exercise. It does not verify a real facility, survey, center admission or safe route.');
    this.error.set('');
  }
  examples() {
    if (!this.canWrite()) return;
    const p = this.access.current(),
      barangay = p.superAdmin || p.scope === 'lgu' ? BARANGAYS[0].name : p.scope[0];
    const nonce = Date.now();
    const input = [
      ['A', '0', '0'],
      ['B', '0.03', '0.03'],
      ['Address only', '', ''],
    ].map(([label, latitude, longitude], i) => ({
      line: i + 1,
      fields: {
        ...blankIntake(),
        name: 'Sample map ' + label + ' ' + nonce,
        barangay,
        address: 'Sample address; not a real evacuation center',
        manager: 'Sample reviewer',
        latitude,
        longitude,
        location_source: latitude ? 'Sample map point; NOT a Milagros facility' : '',
      },
    }));
    const rows = this.intake.rows(p, input);
    this.intake.commit(p, rows);
    const saved = this.store.all().find((c) => c.name === input[0].fields.name);
    if (saved) this.select(saved.id);
    this.notice.set('Three sample centers added. They have no real location, occupancy or safety status, and nothing was published.');
  }
}
