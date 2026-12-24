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
 * - The final SitRep: made on the disaster's SitReps tab when it is completed.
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

/**
 * A SitRep made on or after the day the disaster was completed is its final SitRep (the SitReps list keeps only the
 * day it was completed, not the hour).
 */
export function finalSitrep(endedOn: string, reports: { number: number; created_at: string; kind: string }[] = []) {
  const made = reports.filter((r) => r.kind === 'sitrep' && manilaDay(r.created_at) >= endedOn).sort((a, b) => b.number - a.number)[0];
  return made ? 'SitRep ' + made.number : '';
}

export function finalReports(endedOn: string, reports: { number: number; created_at: string; kind: string }[] = []): FinalReport[] {
  const made = finalSitrep(endedOn, reports);
  return [
    {
      key: 'sitrep',
      title: 'Final SitRep',
      to: 'NDRRMC, through the provincial DRRM office',
      due: null,
      basis: 'Saves the disaster’s figures at the close.',
      ...(made ? { made } : {}),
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
