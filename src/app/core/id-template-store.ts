import { Injectable, signal } from '@angular/core';
import { load as read, save } from './persist';

/** A detail the Resident ID can show. Locked ones are always shown. */
export interface CardField {
  key: string;
  label: string;
  note: string;
  locked?: boolean;
  on: boolean;
}

const FIELDS: CardField[] = [
  { key: 'name', label: 'Full name', note: 'Always shown', locked: true, on: true },
  { key: 'photo', label: 'Photo', note: 'Always shown', locked: true, on: true },
  { key: 'number', label: 'Resident number', note: 'Always shown', locked: true, on: true },
  { key: 'barangay', label: 'Barangay', note: '', on: true },
  { key: 'until', label: 'Valid until', note: '', on: true },
  { key: 'qr', label: 'QR code', note: 'On the back', on: true },
  { key: 'birthday', label: 'Date of birth', note: '', on: false },
  { key: 'blood', label: 'Blood type', note: 'Resident chooses', on: false },
];
const KEY = 'id-template.v1';

/** Which details the Resident ID shows. Kept in the browser, and read by every ID's own page. */
@Injectable({ providedIn: 'root' })
export class IdTemplateStore {
  readonly fields = signal<CardField[]>(load());

  on(key: string) {
    return this.fields().find((f) => f.key === key)?.on ?? false;
  }
  toggle(key: string) {
    this.fields.update((list) => list.map((f) => (f.key === key && !f.locked ? { ...f, on: !f.on } : f)));
    save(KEY, Object.fromEntries(this.fields().map((f) => [f.key, f.on])));
  }
}

function load(): CardField[] {
  const saved = read<Record<string, boolean>>(KEY, {});
  return FIELDS.map((f) => ({ ...f, on: f.locked ? true : (saved[f.key] ?? f.on) }));
}
