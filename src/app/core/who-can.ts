import { Injectable, inject, signal } from '@angular/core';
import { ApiClient } from './api-client';

/**
 * Who can take the next step (28 Dec 2026). A tester sent a barangay update as the second Super Admin and got stuck: the page
 * said that it waits for review, but not that somebody else has to approve it, nor who. The server names the people, by the same
 * rules as the step itself: `GET /staff/who-can/:step/:id` for one record, `GET /staff/who-can` for the rights of a page.
 */
export type WaitingStep =
  | 'barangay-update'
  | 'advisory'
  | 'closure'
  | 'damage-report'
  | 'casualty'
  | 'preparedness'
  | 'relief-request'
  | 'relief-list'
  | 'relief-hand-out';

export interface StaffName {
  name: string;
  role: string;
  super_admin: boolean;
  /** The barangays they work in; null for the whole municipality. */
  barangays?: string[] | null;
}
export interface WhoCan {
  /** False when the record isn't waiting for this step (any more). */
  waiting: boolean;
  /** The signed-in person did the step before this one, so somebody else takes it. */
  mine: boolean;
  /** The right it needs, as Access control names it. */
  needs: { item: string; action: string };
  people: StaffName[];
  total: number;
}
export interface RightHolders {
  action: string;
  people: StaffName[];
  total: number;
}

/** Somebody pressed a page's Refresh: the names on it are read again too, for the right may have been given meanwhile. */
@Injectable({ providedIn: 'root' })
export class WhoCanRound {
  private readonly count = signal(0);
  readonly n = this.count.asReadonly();
  next() {
    this.count.update((n) => n + 1);
  }
}

@Injectable({ providedIn: 'root' })
export class WhoCanApi {
  private readonly api = inject(ApiClient);
  get enabled() {
    return this.api.enabled;
  }
  record(step: WaitingStep, id: string): Promise<WhoCan> {
    return this.api.get<WhoCan>(`/staff/who-can/${step}/${encodeURIComponent(id)}`);
  }
  /** With `barangay`, only the staff whose area has it: for a page about one record. */
  async rights(tab: string, item: string, actions: readonly string[], barangay = ''): Promise<RightHolders[]> {
    const query = { tab, item, actions: actions.join('|'), ...(barangay ? { barangay } : {}) };
    return (await this.api.get<{ rights: RightHolders[] }>('/staff/who-can', { query })).rights;
  }
}

/** "Super Admin 2", or "Ana Cruz (Municipal Civil Registrar)" where the name doesn't say what somebody does. */
export function staffName(p: StaffName): string {
  const name = p.name.trim(),
    role = p.role.trim(),
    a = name.toLowerCase(),
    b = role.toLowerCase();
  if (!name) return role || 'A staff member';
  return !role || a.includes(b) || b.includes(a) ? name : `${name} (${role})`;
}
/** The same with the area of somebody who works in a few barangays only: "Support Staff · only Tawad". */
export function staffArea(p: StaffName): string {
  const b = p.barangays ?? [];
  return staffName(p) + (b.length ? ` · only ${b.length > 3 ? b.length + ' barangays' : b.join(', ')}` : '');
}
/** "A", "A or B", "A, B or 3 others". */
export function anyOf(names: readonly string[], total = names.length, most = 4): string {
  const shown = names.slice(0, total > most ? most - 1 : most),
    rest = total - shown.length,
    all = rest > 0 ? [...shown, rest === 1 ? '1 other' : `${rest} others`] : shown;
  return all.length < 2 ? (all[0] ?? '') : all.slice(0, -1).join(', ') + ' or ' + all[all.length - 1];
}
