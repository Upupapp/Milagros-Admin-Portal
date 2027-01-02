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
  > & {
    /**
     * People no age group holds. `unknown_sex` counts everyone without "Male" or "Female"; `prefer_not_to_say` is how many
     * of them prefer not to say (2 Jan 2027, absent on older replies).
     */
    not_classified: { unknown_birthdate: number; unknown_sex: number; prefer_not_to_say?: number };
  };
  template_differences: { code: string; people: number }[];
  data_gaps: Record<string, number>;
  export: { allowed: boolean; needs_partial_confirmation: boolean; reasons: string[] };
}

/** The template's own age bands, in its column order (W–AJ): the name, the ages, and how tall its figure stands on the card. */
export const BANDS: { key: keyof Omit<ProfilingSummary['distribution'], 'not_classified'>; name: string; ages: string; tall: number }[] = [
  { key: 'infant_0_6m', name: 'Infants', ages: '0–6 months', tall: 13 },
  { key: 'toddler_7m_2y', name: 'Toddlers', ages: '7 months–2 years', tall: 15 },
  { key: 'preschool_3_5', name: 'Preschoolers', ages: '3–5 years', tall: 18 },
  { key: 'school_6_12', name: 'School age', ages: '6–12 years', tall: 22 },
  { key: 'teen_13_17', name: 'Teens', ages: '13–17 years', tall: 25 },
  { key: 'adult_18_59', name: 'Adults', ages: '18–59 years', tall: 28 },
  { key: 'senior_60_plus', name: 'Seniors', ages: '60 and over', tall: 28 },
];

/** Where the template's own formulas count people differently from the correct bands (FIELD-MAPPING D-1, D-2; Q-25). */
export const DIFFERENCE_TEXT: Record<string, string> = {
  MALE_7_11_MONTHS_UNCOUNTED: 'Boys aged 7–11 months: the template counts them in no age band.',
  MALE_AGE_3_COUNTED_TWICE: 'Boys aged 3: the template counts them in two age bands.',
  FEMALE_AGE_2_UNCOUNTED: 'Girls aged 2: the template counts them in no age band.',
  SEX_WITHOUT_BIRTHDATE_COUNTED_SENIOR: 'People with a sex but no date of birth: the template counts them as seniors.',
};

/** What stays blank in the file, named by its column (Kim, 16 Dec 2026: one short list instead of a warning each). */
export const GAP_TEXT: Record<string, string> = {
  member_name_unplaced: 'Last and first name',
  missing_birthdate: 'Date of birth',
  invalid_or_future_birthdate: 'Date of birth (not a valid date)',
  missing_sex: 'Sex',
  flags_without_sex: 'Vulnerability (sex not stated)',
  missing_place_of_birth: 'Place of birth',
};

export const PROFILING_REASON: Record<string, string> = {
  NEEDS_FIELD_REQUIRED: 'needs "View evacuee needs" on Evacuee monitoring',
  EXPORT_NOT_GRANTED: 'needs "Export reports" on Evacuee monitoring',
  ACTUAL_ACTOR_REQUIRED: 'must be made under your own account, not while viewing as someone else',
  PROFILING_EMPTY: 'no one from your barangays is recorded present',
  PROFILING_SCOPE_INCOMPLETE: 'some families there are outside your barangays',
  EVAC_OFFICE_UNASSIGNED: 'no evacuation office is assigned to you',
  OUT_OF_SCOPE: 'the center is outside your barangays',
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
