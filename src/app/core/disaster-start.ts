import { Hazard, Level, usesSignal } from './disasters-api';

/**
 * DR-1 (Sakuna data review, 24 Dec 2026): one "Start a disaster" form everywhere. The Disasters page, Damage & needs'
 * New event and Relief's new operation ask the same four things with the same rules:
 * - Name: required, up to 200 characters (the server's limit for disasters and damage events alike).
 * - Kind: required, nothing chosen until staff choose. A fire saved as "Typhoon" or with no kind breaks the SitRep pace and
 *   every per-kind filter.
 * - Signal level: only for a typhoon or its storm surge (FI-41); every other kind is sent as "none".
 * - Started on: required, never after today.
 */
export interface DisasterStart {
  name: string;
  hazard: Hazard | '';
  level: Level;
  started_on: string;
}
export type DisasterStartField = keyof DisasterStart;
export interface DisasterStartErrors {
  name: string;
  hazard: string;
  start: string;
}

export const DISASTER_NAME_MAX = 200;
export const blankDisasterStart = (today: string): DisasterStart => ({ name: '', hazard: '', level: 'none', started_on: today });

/** A field changed; a kind with no PAGASA signal drops a level picked for a typhoon before it. */
export function withDisasterField(d: DisasterStart, k: DisasterStartField, v: string): DisasterStart {
  const next = { ...d, [k]: v } as DisasterStart;
  if (k === 'hazard' && !(v && usesSignal(v as Hazard))) next.level = 'none';
  return next;
}

/** What is still missing, field by field ('' when the field is fine). */
export function disasterStartErrors(d: DisasterStart, today: string): DisasterStartErrors {
  return {
    name: d.name.trim() ? '' : 'Enter the disaster’s name.',
    hazard: d.hazard ? '' : 'Choose what kind of disaster it is.',
    start: !d.started_on ? 'Choose the day it started.' : d.started_on > today ? 'The start day can’t be after today.' : '',
  };
}
export const disasterStartReady = (e: DisasterStartErrors) => !e.name && !e.hazard && !e.start;
/** The first field with a problem, for focus: "name", "hazard" or "start". */
export const firstDisasterStartError = (e: DisasterStartErrors): 'name' | 'hazard' | 'start' | null =>
  e.name ? 'name' : e.hazard ? 'hazard' : e.start ? 'start' : null;

/** What the server is sent: the trimmed name, the kind, and a level only a typhoon or storm surge keeps. */
export function disasterStartBody(d: DisasterStart): { name: string; hazard: Hazard; level: Level; started_on: string } {
  const hazard = d.hazard as Hazard;
  return { name: d.name.trim(), hazard, level: usesSignal(hazard) ? d.level : 'none', started_on: d.started_on };
}

/** The fields, for a VALIDATION_FAILED that names one (`describeError`'s FieldLabels). */
export const DISASTER_START_LABELS = {
  '/name': 'Name',
  '/hazard': 'Kind',
  '/level': 'Signal level',
  '/started_on': 'Started on',
} as const;
