import { fmtDate, instant } from './dates';
import { Hazard, Level, usesSignal } from './disasters-api';

/**
 * DR-1 (Sakuna data review, 24 Dec 2026): one "Start a disaster" form everywhere. The Disasters page, Damage & needs'
 * New event and Relief's new operation ask the same four things with the same rules:
 * - Name: required, up to 200 characters (the server's limit for disasters and damage events alike).
 * - Kind: required, nothing chosen until staff choose. A fire saved as "Typhoon" or with no kind breaks the SitRep pace and
 *   every per-kind filter.
 * - Signal level: only for a typhoon or its storm surge (FI-41); every other kind is sent as "none".
 * - Started on: required, never after today, and never a slip of the year (J2): before 2000 it is refused, and more than a
 *   year back the form asks once whether the year is right, since a drought can start long before it is recorded.
 */
export interface DisasterStart {
  name: string;
  hazard: Hazard | '';
  level: Level;
  started_on: string;
  /** J2: the start day staff said is right although it is more than a year back. Never sent. */
  year_ok?: string;
  /** J1: staff picked the start day themselves, so it no longer follows today. Never sent. */
  day_set?: boolean;
}
export type DisasterStartField = 'name' | 'hazard' | 'level' | 'started_on';
export interface DisasterStartErrors {
  name: string;
  hazard: string;
  start: string;
}

export const DISASTER_NAME_MAX = 200;
/** J2: the first start day taken: 1900, or a year typed as "26" (year 26), can’t be a disaster started here. */
export const DISASTER_START_MIN = '2000-01-01';
export const blankDisasterStart = (today: string): DisasterStart => ({ name: '', hazard: '', level: 'none', started_on: today });

/** A field changed; a kind with no PAGASA signal drops a level picked for a typhoon before it. */
export function withDisasterField(d: DisasterStart, k: DisasterStartField, v: string): DisasterStart {
  const next = { ...d, [k]: v } as DisasterStart;
  if (k === 'hazard' && !(v && usesSignal(v as Hazard))) next.level = 'none';
  if (k === 'started_on') next.day_set = true;
  return next;
}

/**
 * J1 (25 Dec 2026): the draft of a page left open past midnight. A start day nobody picked follows today when the form
 * opens (`opening`), and while nothing is filled in; once staff are filling it in, it stays as they see it. A day after
 * today can't be saved, so that one always comes back: the computer's clock ran ahead, and the server's day is known now.
 */
export function freshDisasterStart(d: DisasterStart, today: string, opening = false): DisasterStart {
  const old = d.started_on < today && (opening || (!d.name.trim() && !d.hazard)),
    follows = !d.day_set && (old || d.started_on > today);
  return follows ? { ...d, started_on: today } : d;
}

/** J2: a start day that can be right but is more than a year before today, so the form asks about its year. */
export function startLongAgo(started_on: string, today: string): boolean {
  if (instant(started_on) === null || instant(today) === null || started_on < DISASTER_START_MIN) return false;
  return started_on < Number(today.slice(0, 4)) - 1 + today.slice(4);
}

function startProblem(d: DisasterStart, today: string): string {
  if (!d.started_on) return 'Choose the day it started.';
  if (d.started_on > today) return 'The start day can’t be after today.';
  if (d.started_on < DISASTER_START_MIN)
    return 'The year ' + Number(d.started_on.split('-')[0]) + ' can’t be right. Type the full year, for example ' + today.slice(0, 4) + '.';
  if (startLongAgo(d.started_on, today) && d.year_ok !== d.started_on)
    return 'Is this the right year? ' + fmtDate(d.started_on) + ' is more than a year ago. Correct it, or tick the box below.';
  return '';
}

/** What is still missing, field by field ('' when the field is fine). */
export function disasterStartErrors(d: DisasterStart, today: string): DisasterStartErrors {
  return {
    name: d.name.trim() ? '' : 'Enter the disaster’s name.',
    hazard: d.hazard ? '' : 'Choose what kind of disaster it is.',
    start: startProblem(d, today),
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
