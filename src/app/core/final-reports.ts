/**
 * DR-74 (Sakuna data review, 24 Dec 2026): completing a disaster opens the reports the LGU still has to file, each with
 * its due date. The dates are worked out from the day the disaster was completed; nothing is stored, so they show on the
 * completed disaster's page for whoever reads it.
 *
 * - DROMIC terminal report (DSWD): within 14 working days after the last evacuation centre closes. DSWD MC 05 s.2024,
 *   Enhanced DROMIC Reporting Guidelines, pp. 11-12 (https://old.dswd.gov.ph/issuances/MCs/MC_2024-005.pdf, the review's
 *   [S3]). The portal does not keep the day each centre closed, so it counts from the day the disaster was completed
 *   and says so; working days skip Saturdays and Sundays, not holidays.
 * - Final report with lessons learned (OCD): within 2 weeks. OCD MC 079 s.2011 (the review's [OCD079]); the review could
 *   not confirm it is still in force.
 * - The final SitRep: made on the disaster's SitReps tab when it is completed (see `finalSitrep`).
 */
export interface FinalReport {
  key: 'sitrep' | 'dromic' | 'ocd';
  title: string;
  to: string;
  /** "2026-12-31", or null when it is due now. */
  due: string | null;
  basis: string;
  /** Matrix S S7.21, E6 (25 Dec 2026): the final one once made ("SitRep 3", "26 Dec 2026"), so the list stops asking for it. */
  made?: string;
  /** Review (25 Dec 2026): one that may be from before the disaster was completed ("SitRep 3", "the one of 22 Dec 2026"). */
  check?: string;
  /** E6: the saved report meant by `made` or `check`, for its link. */
  id?: string;
}

import { fmtDate, manilaDay } from './dates';
import type { ExecutiveApi, ExecutiveKind } from './executive-api';
import { isRefused } from './refused-read';

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const at = (d: string) => Date.parse(d + 'T00:00:00Z');

/** The day `n` working days (Monday to Friday) after `from` ("2026-12-24"). */
export function addWorkingDays(from: string, n: number): string {
  let t = at(from),
    left = n;
  while (left > 0) {
    t += DAY;
    const wd = new Date(t).getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return iso(t);
}
export const addDays = (from: string, n: number) => iso(at(from) + n * DAY);

/** The DROMIC terminal report's working days; the last of the due dates. */
const DROMIC_DAYS = 14;
/**
 * E6 (25 Dec 2026): a disaster from before the portal was in use, added from an old list: its record was made here after
 * the last of the due dates had passed. A 2024 typhoon read "Was due 3 Sep 2024" in red as soon as it was added.
 */
export const addedAfterDue = (endedOn: string, createdAt: string) => manilaDay(createdAt) > addWorkingDays(endedOn, DROMIC_DAYS);

/** A report made in Reports, as this list needs it. */
export interface SavedReport {
  id: string;
  kind: ExecutiveKind;
  created_at: string;
}
export interface SavedReports {
  /** `read`: the whole list; `part`: not all of it (one outside the person's access); `none`: not theirs to see; `failed`: no answer. */
  state: 'read' | 'part' | 'none' | 'failed';
  reports: SavedReport[];
}
/** As many pages as the Library reads, oldest first. */
const MAX_PAGES = 12;
/** E6: a disaster's saved reports, as the Library lists them: those made for all of this person's offices and barangays. */
export async function savedReports(api: Pick<ExecutiveApi, 'context' | 'list'>, event_id: string): Promise<SavedReports> {
  const reports: SavedReport[] = [];
  try {
    const c = await api.context(),
      ids = (xs: { id: string }[]) => xs.map((x) => x.id);
    if (!c.offices.length || !c.barangays.length) return { state: 'none', reports };
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES && (page === 0 || cursor); page++) {
      const got: Awaited<ReturnType<ExecutiveApi['list']>> = await api.list(
        { event_id, office_ids: ids(c.offices), barangay_ids: ids(c.barangays) },
        cursor ?? undefined,
      );
      reports.push(...got.items.map((r) => ({ id: r.id, kind: r.manifest.kind, created_at: r.created_at })));
      cursor = got.next_cursor;
    }
    return { state: cursor ? 'part' : 'read', reports };
  } catch (e) {
    return { state: isRefused(e) ? 'part' : 'failed', reports };
  }
}

/** The newest of `rows` (given newest first) that surely came after the completion, or one that may have. */
function sinceCompleted<T extends { created_at: string }>(
  endedOn: string,
  rows: T[],
  changedAt: string,
  completedAt: string | null,
): { made?: T; check?: T } {
  const completed = Date.parse(completedAt ?? '');
  if (Number.isFinite(completed)) return { made: rows.find((r) => Date.parse(r.created_at) >= completed) };
  const after = Date.parse(changedAt),
    known = Number.isFinite(after),
    made = known ? rows.find((r) => Date.parse(r.created_at) >= after) : undefined;
  if (made || (known && manilaDay(after) <= endedOn)) return { made };
  return { check: rows.find((r) => manilaDay(r.created_at) >= endedOn) };
}

type SitrepRow = { number: number; created_at: string; kind: string };
/**
 * Matrix S S7.21, review (25 Dec 2026): the final SitRep is one made after the disaster was marked completed. Both servers
 * keep only the day it ended (`ended_on`, which staff may also set to an earlier day), so a scheduled SitRep made that
 * morning proved nothing. The disaster's `updated_at` is the moment of its last change: completing it is one, and a later
 * correction only moves it later, so a SitRep made at or after it surely is the final one (`made`). A last change on the
 * day it ended is taken as the completing itself, so a SitRep before it is from before. A last change on a later day may
 * be the completing (with an earlier end day given) or a correction after it, so a SitRep made between the day it ended
 * and that change is to check (`check`), as it is when the moment isn't known.
 *
 * A server from 25 Dec 2026 keeps the moment itself (`completed_at`), which no later correction moves: with it, a SitRep
 * is the final one when it was made then or later, and there is nothing to check. Null or missing (an older server, or a
 * disaster completed before it kept the moment, or imported): the rule above.
 */
export function finalSitrep(
  endedOn: string,
  reports: SitrepRow[] = [],
  changedAt = '',
  completedAt: string | null = null,
): { made?: string; check?: string } {
  const sitreps = reports.filter((r) => r.kind === 'sitrep').sort((a, b) => b.number - a.number),
    { made, check } = sinceCompleted(endedOn, sitreps, changedAt, completedAt);
  return made ? { made: 'SitRep ' + made.number } : check ? { check: 'SitRep ' + check.number } : {};
}

export function finalReports(
  endedOn: string,
  reports: SitrepRow[] = [],
  changedAt = '',
  completedAt: string | null = null,
  saved: SavedReport[] = [],
): FinalReport[] {
  const { made, check } = finalSitrep(endedOn, reports, changedAt, completedAt);
  /** E6: the DSWD or OCD report already made. One from after the end but before the completion may be the final one too. */
  const inReports = (kind: ExecutiveKind, basis: string): Pick<FinalReport, 'basis' | 'made' | 'check' | 'id'> => {
    const rows = saved.filter((r) => r.kind === kind).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)),
      since = sinceCompleted(endedOn, rows, changedAt, completedAt),
      maybe = since.check ?? rows.find((r) => manilaDay(r.created_at) > endedOn);
    if (since.made) return { basis, made: fmtDate(since.made.created_at), id: since.made.id };
    if (!maybe) return { basis };
    const one = 'the one of ' + fmtDate(maybe.created_at);
    return { basis: basis + ' Open ' + one + ' and check that it is the final one. If not, make a new one.', check: one, id: maybe.id };
  };
  return [
    {
      key: 'sitrep',
      title: 'Final SitRep',
      to: 'NDRRMC, through the provincial DRRM office',
      due: null,
      basis:
        'Saves the disaster’s figures at the close.' +
        (check ? ' ' + check + ' may have been made before it was marked completed. If so, make the final SitRep now.' : ''),
      ...(made ? { made } : check ? { check } : {}),
    },
    {
      key: 'dromic',
      title: 'DROMIC terminal report',
      to: 'DSWD',
      due: addWorkingDays(endedOn, DROMIC_DAYS),
      ...inReports('evacuation', '14 working days after the last evacuation center closed, counted here from the day it was completed.'),
    },
    {
      key: 'ocd',
      title: 'Final report with lessons learned',
      to: 'OCD',
      due: addDays(endedOn, 14),
      ...inReports('afteraction', 'Within 2 weeks of the end of the disaster.'),
    },
  ];
}
