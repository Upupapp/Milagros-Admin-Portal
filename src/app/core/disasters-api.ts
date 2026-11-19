import { Injectable, inject, signal } from '@angular/core';
import { AccessService, Person, can, canOpenSub } from './access';
import { ApiClient } from './api-client';

/**
 * Sakuna step 2 (Kim, 19 Nov 2026; Sakuna restructure Option A): disasters as the place staff work in. The server is
 * Milagros-Backend `GET/POST /staff/disasters`, `GET/PATCH /staff/disasters/:id`; a disaster is the record damage
 * assessments, incidents and relief cycles already point at, now with a hazard, a signal level and a state.
 */
export type Hazard = 'typhoon' | 'flood' | 'storm_surge' | 'earthquake' | 'landslide' | 'fire' | 'drought' | 'other';
export type Level = 'none' | 'signal_1' | 'signal_2' | 'signal_3' | 'signal_4' | 'signal_5';
export type DisasterState = 'active' | 'monitoring' | 'completed';
export interface Disaster {
  id: string; version: number; client_uuid: string; name: string; started_on: string; ended_on: string | null; source: string;
  hazard: Hazard; level: Level; state: DisasterState; created_at: string; updated_at: string;
}
export interface DisasterFigures {
  incidents: { total: number; open: number; by_barangay: { barangay: string; total: number; open: number }[] } | null;
  damage: {
    assessments: number; validated: number; families: number | null; people: number | null; houses_total: number | null; houses_partial: number | null;
    by_barangay: { barangay: string; families: number | null; people: number | null }[];
  } | null;
  relief: { cycles: number } | null;
}
export interface DisasterItem { disaster: Disaster; figures: DisasterFigures }
export interface NewDisaster { client_uuid: string; name: string; hazard: Hazard; level: Level; state: 'active' | 'monitoring'; started_on: string; source: string }

export const HAZARDS: Hazard[] = ['typhoon', 'flood', 'storm_surge', 'earthquake', 'landslide', 'fire', 'drought', 'other'];
export const HAZARD_LABEL: Record<Hazard, string> = {
  typhoon: 'Typhoon', flood: 'Flood', storm_surge: 'Storm surge', earthquake: 'Earthquake', landslide: 'Landslide', fire: 'Fire', drought: 'Drought', other: 'Other',
};
export const LEVELS: Level[] = ['none', 'signal_1', 'signal_2', 'signal_3', 'signal_4', 'signal_5'];
export const LEVEL_LABEL: Record<Level, string> = {
  none: 'No signal', signal_1: 'Signal no. 1', signal_2: 'Signal no. 2', signal_3: 'Signal no. 3', signal_4: 'Signal no. 4', signal_5: 'Signal no. 5',
};
/** Disaster states: "Active" and "Monitoring" approved by Kim (19 Nov 2026, Sakuna question 2); "Completed" when closed. */
export const STATE_LABEL: Record<DisasterState, string> = { active: 'Active', monitoring: 'Monitoring', completed: 'Completed' };
export const STATE_TONE: Record<DisasterState, string> = { active: 'tone-rose', monitoring: 'tone-gold', completed: 'tone-slate' };
export const LEVEL_TONE = (l: Level) => (l === 'none' ? 'tone-slate' : l === 'signal_1' || l === 'signal_2' ? 'tone-gold' : 'tone-rose');

/** The pages whose holders may see disasters (the server's rule, `canReadDisasters`). */
export const DISASTER_SUBS = ['reports-and-executive', 'damage-and-needs', 'command-and-response', 'incident-reports'];
export const canReadDisasters = (p: Person) => DISASTER_SUBS.some((s) => canOpenSub(p, 'sakuna', s));
/** Start, change or close a disaster: Manage disasters, or who could add a disaster event before; whole municipality. */
export const canManageDisasters = (p: Person) =>
  p.superAdmin || ((p.scope === 'lgu') && (can(p, 'sakuna', 'Reports & executive', 'Manage disasters') || can(p, 'sakuna', 'Damage & needs', 'Consolidate assessments')));

@Injectable({ providedIn: 'root' })
export class DisastersApi {
  private readonly api = inject(ApiClient);
  list(signal?: AbortSignal) { return this.api.get<{ items: DisasterItem[] }>('/staff/disasters', { signal }); }
  get(id: string, signal?: AbortSignal) { return this.api.get<DisasterItem>('/staff/disasters/' + encodeURIComponent(id), { signal }); }
  create(body: NewDisaster) { return this.api.post<Disaster>('/staff/disasters', body); }
  update(id: string, body: { expected_version: number; level?: Level; state?: DisasterState; ended_on?: string | null }) {
    return this.api.patch<Disaster>('/staff/disasters/' + encodeURIComponent(id), body);
  }
}

/** The disasters pinned in the Sakuna sidebar: active and monitoring ones, newest first. Refreshed by the disaster pages. */
@Injectable({ providedIn: 'root' })
export class PinnedDisasters {
  private readonly api = inject(DisastersApi);
  private readonly access = inject(AccessService);
  readonly items = signal<Disaster[]>([]);
  private loadedFor = '';
  /** Load once per signed-in person (API builds only); `force` after a disaster is started or changed. */
  async refresh(force = false) {
    const me = this.access.current();
    if (this.access.mode !== 'api' || !canReadDisasters(me)) { this.items.set([]); this.loadedFor = ''; return; }
    if (!force && this.loadedFor === me.id) return;
    this.loadedFor = me.id;
    try { this.set((await this.api.list()).items.map((i) => i.disaster)); } catch { this.loadedFor = ''; }
  }
  set(all: Disaster[]) { this.items.set(all.filter((d) => d.state !== 'completed')); }
}
