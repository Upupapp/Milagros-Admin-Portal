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
  /** Matrix S S7.21 (25 Dec 2026): the final SitRep once made ("SitRep 3"), so the list stops asking for it. */
  made?: string;
  /** Review (25 Dec 2026): a SitRep made on the day it ended that may be from before it was completed ("SitRep 3"). */
  check?: string;
}

import { manilaDay } from './dates';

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
    completed = Date.parse(completedAt ?? '');
  if (Number.isFinite(completed)) {
    const final = sitreps.find((r) => Date.parse(r.created_at) >= completed);
    return final ? { made: 'SitRep ' + final.number } : {};
  }
  const after = Date.parse(changedAt),
    known = Number.isFinite(after),
    made = known ? sitreps.find((r) => Date.parse(r.created_at) >= after) : undefined;
  if (made) return { made: 'SitRep ' + made.number };
  if (known && manilaDay(after) <= endedOn) return {};
  const maybe = sitreps.find((r) => manilaDay(r.created_at) >= endedOn);
  return maybe ? { check: 'SitRep ' + maybe.number } : {};
}

export function finalReports(endedOn: string, reports: SitrepRow[] = [], changedAt = '', completedAt: string | null = null): FinalReport[] {
  const { made, check } = finalSitrep(endedOn, reports, changedAt, completedAt);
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
      due: addWorkingDays(endedOn, 14),
      basis: '14 working days after the last evacuation center closed, counted here from the day it was completed.',
    },
    {
      key: 'ocd',
      title: 'Final report with lessons learned',
      to: 'OCD',
      due: addDays(endedOn, 14),
      basis: 'Within 2 weeks of the end of the disaster.',
    },
  ];
}
