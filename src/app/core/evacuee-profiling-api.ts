import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';

/** Sakuna v2 §5 (API-CONTRACT §4): the Evacuee family profiling export on the LGU template, and its checks before download. */
export interface ProfilingCentre {
  centre_id: string;
  name: string;
  barangay: string;
  present_people: number;
  present_families: number;
  can_export: boolean;
  reasons: string[];
}
export interface MF {
  male: number;
  female: number;
}
export interface ProfilingSummary {
  centre: { id: string; name: string; barangay: string };
  as_of: string;
  timezone: string;
  families: number;
  people: number;
  withheld_families: number;
  withheld_people: number;
  rows: { template_rows: number; rows_needed: number; rows_added: number };
  /** `room_id` is used for the room choice when the server sends it. */
  rooms: { room_id?: string; label: string | null; people: number }[];
  distribution: Record<
    'infant_0_6m' | 'toddler_7m_2y' | 'preschool_3_5' | 'school_6_12' | 'teen_13_17' | 'adult_18_59' | 'senior_60_plus',
    MF
  > & { not_classified: { unknown_birthdate: number; unknown_sex: number } };
  template_differences: { code: string; people: number }[];
  data_gaps: Record<string, number>;
  export: { allowed: boolean; needs_partial_confirmation: boolean; reasons: string[] };
}

/** The template's own age bands, in its column order. */
/** The template's own age-band headers, in its column order (W–AJ). */
export const BANDS: [keyof Omit<ProfilingSummary['distribution'], 'not_classified'>, string][] = [
  ['infant_0_6m', 'Infant 0–6 mos'],
  ['toddler_7m_2y', 'Toddlers 7 mos–2 y/o'],
  ['preschool_3_5', 'Preschoolers 3–5'],
  ['school_6_12', 'School age 6–12'],
  ['teen_13_17', 'Teenage 13–17'],
  ['adult_18_59', 'Adult 18–59'],
  ['senior_60_plus', 'Senior citizens 60+'],
];

/** Where the template's own formulas count people differently from the correct bands (FIELD-MAPPING D-1, D-2; Q-25). */
export const DIFFERENCE_TEXT: Record<string, string> = {
  MALE_7_11_MONTHS_UNCOUNTED: 'Boys aged 7–11 months: the template counts them in no age band.',
  MALE_AGE_3_COUNTED_TWICE: 'Boys aged 3: the template counts them in two age bands.',
  FEMALE_AGE_2_UNCOUNTED: 'Girls aged 2: the template counts them in no age band.',
  SEX_WITHOUT_BIRTHDATE_COUNTED_SENIOR: 'People with a sex but no date of birth: the template counts them as seniors.',
};

export const GAP_TEXT: Record<string, string> = {
  member_name_unplaced: 'names not stored in parts (last, first, middle, extension), so the name cells stay blank',
  missing_birthdate: 'no date of birth',
  invalid_or_future_birthdate: 'a date of birth that is not valid or is in the future',
  missing_sex: 'no sex recorded',
  flags_without_sex: 'vulnerability flags but no sex recorded',
  missing_place_of_birth: 'no place of birth',
};

export const PROFILING_REASON: Record<string, string> = {
  NEEDS_FIELD_REQUIRED: 'needs "View evacuee needs" on Evacuee monitoring',
  EXPORT_NOT_GRANTED: 'needs "Export reports" on Evacuee monitoring',
  ACTUAL_ACTOR_REQUIRED: 'must be made under your own account, not while viewing as someone else',
  PROFILING_EMPTY: 'no one in your scope is recorded present',
  PROFILING_SCOPE_INCOMPLETE: 'some families there are outside your scope',
  EVAC_OFFICE_UNASSIGNED: 'no evacuation office is assigned to you',
  OUT_OF_SCOPE: 'the center is outside your scope',
  SYNTHETIC_SOURCE: 'this is a test center',
  PROFILING_TOO_LARGE: 'more than 2,000 people; choose one room',
  PROFILING_TEMPLATE_CHANGED: 'the LGU template on the server no longer matches; the export is stopped until it is checked',
};

@Injectable({ providedIn: 'root' })
export class EvacueeProfilingApi {
  private readonly api = inject(ApiClient);
  centres(signal?: AbortSignal) {
    return this.api.get<{ items: ProfilingCentre[] }>('/staff/evacuee-profiling/centres', { signal });
  }
  summary(centreId: string, roomId: string | null, signal?: AbortSignal) {
    return this.api.get<ProfilingSummary>('/staff/evacuee-profiling/centres/' + encodeURIComponent(centreId) + '/summary', {
      query: { room_id: roomId || undefined },
      signal,
    });
  }
  export(centreId: string, roomId: string | null, acceptPartial: boolean) {
    return this.api.download('/staff/evacuee-profiling/centres/' + encodeURIComponent(centreId) + '/export', {
      query: { room_id: roomId || undefined, accept_partial: acceptPartial ? 'true' : 'false' },
    });
  }
}
