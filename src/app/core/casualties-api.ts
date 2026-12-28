import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';

/**
 * S15 (decided 26 Dec 2026): the dead, injured and missing people of a disaster, one entry per person. The server is
 * Milagros-Backend `src/modules/disasters/casualties.ts`: the MDRRMO records, the Municipal Health Officer checks the dead
 * and the injured, the MSWDO head the missing, and the MDRRMO head approves the list a SitRep takes its numbers from.
 */
export type CasualtyKind = 'dead' | 'injured' | 'missing';
export type CasualtySource = 'responders' | 'hospital' | 'police' | 'barangay' | 'family';
export type CasualtyPaper = 'death_certificate' | 'medical_certificate' | 'police_report' | 'identification';
export interface CasualtyFields {
  kind: CasualtyKind;
  last_name: string;
  first_name: string;
  middle_name: string | null;
  age: number | null;
  sex: 'Male' | 'Female' | null;
  barangay_id: string;
  happened_on: string;
  place: string;
  what_happened: string;
  care: string;
  source: CasualtySource;
  papers: CasualtyPaper[];
}
export interface Casualty {
  id: string;
  version: number;
  kind: CasualtyKind;
  barangay: string;
  barangay_id: string;
  status: 'waiting' | 'returned' | 'checked';
  person: (Omit<CasualtyFields, 'kind' | 'barangay_id'> & { name: string | null }) | null;
  return_reason: string;
  recorded_by: string;
  recorded_at: string;
  checked_by: string | null;
  checked_at: string | null;
  can_check: boolean;
}
export type CasualtyCounts = Record<CasualtyKind, { checked: number; waiting: number }>;
export interface CasualtyList {
  number: number;
  approved_at: string;
  approved_by: string;
  dead: number;
  injured: number;
  missing: number;
  changed_since: boolean;
}
export interface Casualties {
  can: { record: boolean; check: CasualtyKind[]; approve: boolean; names: boolean };
  counts: CasualtyCounts;
  items: Casualty[];
  /** Null for barangay staff, and until the first list is approved. */
  list: CasualtyList | null;
}
export interface CasualtyEvent {
  action: string;
  note: string;
  by: string;
  at: string;
}

export const CASUALTY_KINDS: readonly CasualtyKind[] = ['dead', 'injured', 'missing'];
export const CASUALTY_WORD: Record<CasualtyKind, string> = { dead: 'Dead', injured: 'Injured', missing: 'Missing' };
export const CASUALTY_TONE: Record<CasualtyKind, string> = { dead: 'tone-rose', injured: 'tone-gold', missing: 'tone-blue' };
export const CASUALTY_SOURCES: readonly { value: CasualtySource; label: string }[] = [
  { value: 'responders', label: 'Our responders' },
  { value: 'hospital', label: 'A hospital or health unit' },
  { value: 'police', label: 'The police' },
  { value: 'barangay', label: 'The barangay' },
  { value: 'family', label: 'The family' },
];
/** The papers, and for whom each one can exist: nobody has a death certificate of a person who is injured or missing. */
export const CASUALTY_PAPERS: readonly { value: CasualtyPaper; label: string; fits: readonly CasualtyKind[] }[] = [
  { value: 'death_certificate', label: 'Death certificate', fits: ['dead'] },
  { value: 'medical_certificate', label: 'Medical certificate', fits: ['dead', 'injured'] },
  { value: 'police_report', label: 'Police report', fits: ['dead', 'injured', 'missing'] },
  { value: 'identification', label: 'Identification of the body by the police or NBI', fits: ['dead'] },
];

@Injectable({ providedIn: 'root' })
export class CasualtiesApi {
  private readonly api = inject(ApiClient);
  private of(id: string) {
    return '/staff/disasters/' + encodeURIComponent(id) + '/casualties';
  }
  private one(id: string) {
    return '/staff/casualties/' + encodeURIComponent(id);
  }
  list(disaster: string, signal?: AbortSignal) {
    return this.api.get<Casualties>(this.of(disaster), { signal });
  }
  /** The same `client_uuid` sent again records one person. */
  add(disaster: string, body: CasualtyFields & { client_uuid: string; same_name_ok?: boolean }) {
    return this.api.post<Casualties>(this.of(disaster), body);
  }
  correct(id: string, body: CasualtyFields & { expected_version: number; same_name_ok?: boolean }) {
    return this.api.patch<Casualties>(this.one(id), body);
  }
  check(id: string, body: { expected_version: number; decision: 'confirm' | 'return'; reason?: string }) {
    return this.api.post<Casualties>(this.one(id) + '/check', body);
  }
  takeOff(id: string, body: { expected_version: number; why: 'found_alive' | 'mistake'; note: string }) {
    return this.api.post<Casualties>(this.one(id) + '/take-off', body);
  }
  approve(disaster: string, body: { client_uuid: string; dead: number; injured: number; missing: number }) {
    return this.api.post<Casualties>('/staff/disasters/' + encodeURIComponent(disaster) + '/casualty-lists', body);
  }
  history(id: string, signal?: AbortSignal) {
    return this.api.get<{ items: CasualtyEvent[] }>(this.one(id) + '/history', { signal });
  }
  barangays(signal?: AbortSignal) {
    return this.api.get<{ items: { id: string; name: string }[] }>('/barangays', { anonymous: true, signal });
  }
}
