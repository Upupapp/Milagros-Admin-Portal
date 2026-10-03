import { Injectable, signal } from '@angular/core';

/** A detail the Resident ID can show. Locked ones are always shown. */
export interface CardField { key: string; label: string; note: string; locked?: boolean; on: boolean }

const FIELDS: CardField[] = [
  { key: 'name', label: 'Full name', note: 'Always shown', locked: true, on: true },
  { key: 'photo', label: 'Photo', note: 'Always shown', locked: true, on: true },
  { key: 'number', label: 'Resident ID number', note: 'Always shown', locked: true, on: true },
  { key: 'barangay', label: 'Barangay', note: '', on: true },
  { key: 'until', label: 'Valid until', note: '', on: true },
  { key: 'qr', label: 'QR code', note: 'On the back', on: true },
  { key: 'birthday', label: 'Birthday', note: '', on: false },
  { key: 'blood', label: 'Blood type', note: 'Resident chooses', on: false },
];
const KEY = 'milagros-admin.id-template.v1';

/** Which details the Resident ID shows. Kept in the browser, and read by every ID's own page. */
@Injectable({ providedIn: 'root' })
export class IdTemplateStore {
  readonly fields = signal<CardField[]>(load());

  on(key: string) {
    return this.fields().find((f) => f.key === key)?.on ?? false;
  }
  toggle(key: string) {
    this.fields.update((list) => list.map((f) => (f.key === key && !f.locked ? { ...f, on: !f.on } : f)));
    try {
      localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(this.fields().map((f) => [f.key, f.on]))));
    } catch {
      // Without storage the choice lasts for this visit only.
    }
  }
}

function load(): CardField[] {
  let saved: Record<string, boolean> = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, boolean>;
  } catch {
    saved = {};
  }
  return FIELDS.map((f) => ({ ...f, on: f.locked ? true : (saved[f.key] ?? f.on) }));
}
