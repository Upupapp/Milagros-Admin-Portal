import { Component, HostListener, OnDestroy, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService } from '../core/access';
import { ApiError } from '../core/api-client';
import { CentreConfigurationApi, OView } from '../core/centre-configuration-api';
import {
  EvacuationPlanningApi,
  Placement,
  PlanningContext,
  PlanningDetail,
  PlanningMapping,
  PlanningResult,
  PlanningSummary,
} from '../core/evacuation-planning-api';
import { PlanIntent } from '../core/evacuation-planning';
@Component({
  selector: 'app-connected-planning',
  imports: [FormsModule, RouterLink],
  templateUrl: './connected-planning.html',
  styleUrls: ['./original-evidence.css', './authority-review.css', './evacuation-planning.css', './connected-planning.css'],
})
export class ConnectedPlanning implements OnDestroy {
  readonly api = inject(EvacuationPlanningApi);
  readonly config = inject(CentreConfigurationApi);
  readonly access = inject(AccessService);
  readonly view = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('view') ?? 'capacity')),
    { initialValue: 'capacity' },
  );
  readonly context = signal<PlanningContext | null>(null);
  readonly offices = signal<{ id: string; name: string }[]>([]);
  readonly sources = signal<PlanningSummary[]>([]);
  readonly detail = signal<PlanningDetail | null>(null);
  readonly configurations = signal<OView[]>([]);
  readonly result = signal<PlanningResult | null>(null);
  readonly history = signal<PlanningResult[]>([]);
  readonly busy = signal(false);
  readonly online = signal(typeof navigator === 'undefined' || navigator.onLine);
  readonly notice = signal('Read current access explicitly to begin.');
  readonly stale = signal(true);
  office = '';
  sourceId = '';
  intent: PlanIntent = 'arrival';
  selected: string[] = [];
  mappings: Record<string, PlanningMapping> = {};
  officeCursor: string | null = null;
  sourceCursor: string | null = null;
  private epoch = 0;
  private controller: AbortController | null = null;
  private accessKey = '';
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  constructor() {
    effect(() => {
      const key = JSON.stringify([
        this.access.signedIn(),
        this.access.current(),
        this.access.viewingAs(),
      ]);
      if (key !== this.accessKey) {
        this.accessKey = key;
        this.clear();
        this.context.set(null);
        this.offices.set([]);
        this.sources.set([]);
        this.office = '';
        this.sourceId = '';
        this.notice.set(
          'Access context changed. Private data cleared; read current access explicitly.',
        );
      }
    });
  }
  private cancel() {
    this.epoch++;
    this.controller?.abort();
    this.controller = null;
    this.busy.set(false);
  }
  clear() {
    this.cancel();
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    this.detail.set(null);
    this.configurations.set([]);
    this.result.set(null);
    this.history.set([]);
    this.selected = [];
    this.mappings = {};
    this.intent = 'arrival';
    this.stale.set(true);
  }
  invalidate() {
    this.cancel();
    this.stale.set(true);
    this.notice.set(
      'Inputs changed; original comparison is historical only. Explicitly compare again, even after reverting values.',
    );
  }
  private async run(work: (signal: AbortSignal, epoch: number) => Promise<void>) {
    if (!this.online()) return;
    this.cancel();
    const n = this.epoch;
    this.controller = new AbortController();
    this.busy.set(true);
    try {
      await work(this.controller.signal, n);
    } catch (e) {
      if (n !== this.epoch) return;
      this.clear();
      this.context.set(null);
      this.sources.set([]);
      this.offices.set([]);
      this.office = '';
      this.sourceId = '';
      this.notice.set(
        e instanceof ApiError
          ? `Planning unavailable (${e.status} ${e.code}). Private data cleared; absence or permission is not inferred.`
          : 'Planning unavailable. Private data cleared; no comparison was saved or queued.',
      );
    } finally {
      if (n === this.epoch) this.busy.set(false);
    }
  }
  async readAccess() {
    this.clear();
    this.context.set(null);
    this.offices.set([]);
    this.sources.set([]);
    this.office = '';
    this.sourceId = '';
    this.officeCursor = null;
    this.sourceCursor = null;
    await this.run(async (s, n) => {
      const c = await this.api.context(s);
      const o = await this.api.offices(undefined, s);
      if (n !== this.epoch) return;
      this.context.set(c);
      this.offices.set(o.items);
      this.officeCursor = o.next_cursor;
      this.notice.set(
        'Your current access is loaded. Choose an office you are assigned to; a role name alone gives no access.',
      );
    });
  }
  async moreOffices() {
    if (!this.officeCursor) return;
    await this.run(async (s, n) => {
      const p = await this.api.offices(this.officeCursor ?? undefined, s);
      if (n !== this.epoch) return;
      this.offices.update((v) => [...v, ...p.items]);
      this.officeCursor = p.next_cursor;
    });
  }
  async readSources(more = false) {
    const office = this.office,
      cursor = more ? (this.sourceCursor ?? undefined) : undefined;
    this.clear();
    this.sourceId = '';
    if (!more) this.sources.set([]);
    this.sourceCursor = null;
    if (!office) return;
    await this.run(async (s, n) => {
      const p = await this.api.sources(office, cursor, s);
      if (n !== this.epoch) return;
      if (p.private_fields === 'withheld') {
        this.sources.set([]);
        this.notice.set('Private planning fields withheld. This does not mean no sources exist.');
        return;
      }
      this.sources.update((v) => (more ? [...v, ...(p.items ?? [])] : (p.items ?? [])));
      this.sourceCursor = p.next_cursor;
      this.notice.set(
        'Sample sources for your area only. No real site check or qualification is available.',
      );
    });
  }
  async readSource() {
    const id = this.sourceId;
    this.clear();
    if (!id) return;
    await this.run(async (s, n) => {
      const d = await this.api.detail(id, s);
      const views = await Promise.all(
        d.identity.canonical_centres.map((c) => this.config.get(c.configuration_id, s)),
      );
      if (n !== this.epoch) return;
      for (const c of d.identity.canonical_centres) {
        const v = views.find((v) => v.id === c.configuration_id);
        if (
          !v ||
          v.private_fields !== 'included' ||
          v.centre_id !== c.centre_id ||
          v.current_profile_revision !== c.profile_revision ||
          v.current_configuration_version !== c.configuration_version ||
          v.current_dependency_revision !== c.dependency_revision
        )
          throw new Error('Configuration identity changed');
      }
      this.detail.set(d);
      this.configurations.set(views);
      this.notice.set(
        'Fresh authorized source and separate reported/proposed configuration read. No comparison or movement recorded.',
      );
      const deadlines = [
        d.source.capacity.expires,
        d.source.baseline_provenance.expires,
        d.source.eligibility.expires,
        d.source.receiver.proof.expires,
        d.source.reservation?.expires_at,
      ]
        .filter((v): v is string => !!v)
        .map(Date.parse)
        .filter(Number.isFinite);
      const ms = Math.min(...deadlines) - Date.parse(d.server_time);
      if (ms > 0)
        this.expiryTimer = setTimeout(
          () => {
            this.clear();
            this.notice.set(
              'Source/receiver/reservation deadline reached. Private context cleared; explicit fresh read required. No hold released.',
            );
          },
          Math.min(ms, 2147483647),
        );
    });
  }
  select(id: string, checked: boolean) {
    this.invalidate();
    if (checked) {
      if (this.selected.length >= Math.min(this.context()?.max_selected ?? 31, 31)) {
        this.notice.set('Select up to 31 members.');
        return;
      }
      if (!this.selected.includes(id)) this.selected.push(id);
      this.mappings[id] = { member_id: id, source: null, destination: null };
    } else {
      this.selected = this.selected.filter((v) => v !== id);
      delete this.mappings[id];
    }
  }
  placement(key: string): Placement | null {
    if (!key) return null;
    for (const c of this.detail()?.source.centres ?? [])
      for (const r of c.rooms)
        if (key === c.centre_id + '/' + r.room_id)
          return { centre_id: c.centre_id, room_id: r.room_id };
    return null;
  }
  mapMember(id: string, side: 'source' | 'destination', key: string) {
    this.invalidate();
    if (this.mappings[id]) this.mappings[id][side] = this.placement(key);
  }
  key(p: Placement | null | undefined) {
    return p ? p.centre_id + '/' + p.room_id : '';
  }
  async compare() {
    const d = this.detail();
    if (
      !d ||
      !this.context()?.actions.includes('Compare evacuation plans') ||
      !this.selected.length ||
      this.selected.length > 31 ||
      this.busy()
    )
      return;
    this.stale.set(true);
    const body = {
      source_id: d.source.id,
      family_id: d.identity.family_id,
      intent: this.intent,
      mappings: this.selected.map((id) => structuredClone(this.mappings[id])),
      expected_source_sha256: d.identity.source_sha256,
    };
    await this.run(async (s, n) => {
      const result = await this.api.compare(body, s);
      if (n !== this.epoch) return;
      if (result.identity.source_sha256 !== body.expected_source_sha256) {
        this.clear();
        this.notice.set('Source identity changed. Clear and read current source explicitly.');
        return;
      }
      this.result.set(structuredClone(result));
      this.history.update((v) => [structuredClone(result), ...v].slice(0, 10));
      this.stale.set(false);
      this.notice.set(
        'Saved-record comparison as of ' +
          result.server_time +
          '. No validity lease, saved movement, command, receipt or automatic adoption.',
      );
    });
  }
  json(v: unknown) {
    return JSON.stringify(v, null, 2);
  }
  @HostListener('window:offline') offline() {
    this.online.set(false);
    this.clear();
    this.context.set(null);
    this.sources.set([]);
    this.offices.set([]);
    this.office = '';
    this.sourceId = '';
    this.notice.set('Offline. All private planning context cleared; no replay or stored draft.');
  }
  @HostListener('window:online') connected() {
    this.online.set(true);
    this.notice.set('Connection restored. Read current access explicitly.');
  }
  @HostListener('window:blur') blur() {
    this.clear();
    this.context.set(null);
    this.sources.set([]);
    this.offices.set([]);
    this.office = '';
    this.sourceId = '';
    this.notice.set(
      'Window context left. Private source, selection and results cleared; fresh read required.',
    );
  }
  ngOnDestroy() {
    this.clear();
  }
}
