import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { can, type Person } from './access';

/**
 * The registry as Esperanza runs it (Kim, 24 Nov 2026): everyone (resident records and household members), its list
 * exports, its reports, and adding one resident by hand. The server applies the person's barangays to all of it.
 */
export type RegistryKind = 'resident' | 'member';
export interface RegistryPerson {
  key: string;
  kind: RegistryKind;
  account_id: string | null;
  household_id: string | null;
  resident_no: string | null;
  name: string;
  last_name: string;
  first_name: string;
  sex: string | null;
  age: number | null;
  birthdate: string | null;
  barangay: string;
  purok: string | null;
  household: string | null;
  relationship: string | null;
  sectors: string[];
  status: string;
  /** Resident records: the stored label (Pending Review, Resubmitted …). */
  stored_status?: string | null;
  info_requested?: boolean;
  has_open_duplicate?: boolean;
  /** The latest verification's status (Revoked after Revoke verification). Absent on older replies. */
  latest_verification_status?: string | null;
  life: 'living' | 'deceased' | 'moved_out';
  imported: boolean;
}
export interface RegistryQuery {
  q?: string;
  barangay?: string;
  kind?: RegistryKind;
  status?: string;
  sector?: string;
  sex?: string;
  age?: string;
  life?: string;
  imported?: 'true';
}
export interface PeoplePage {
  items: RegistryPerson[];
  total: number;
  counts: { residents: number; members: number };
  as_of: string;
}
export interface ReportSection {
  title: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  total?: Array<string | number>;
  note?: string;
}
export interface PopulationPreview {
  title: string;
  office: string | null;
  subOffice: string | null;
  period: string;
  summary: string[];
  sections: ReportSection[];
  signatures: Array<{ label: string; name: string; position: string }>;
}
export interface CoveragePreview {
  title: string;
  as_of: string;
  summary: string[];
  columns: string[];
  rows: string[][];
  totals: string[];
}
export interface NewResident {
  firstName: string;
  middleName?: string | null;
  lastName: string;
  suffix?: string | null;
  /** Null only from the check-in desk, when nobody knows it (27 Dec 2026). */
  birthdate: string | null;
  sex?: string | null;
  civilStatus?: string | null;
  barangay: string;
  purok?: string | null;
  address?: string | null;
  mobile?: string | null;
  occupation?: string | null;
  education?: string | null;
  classes: string[];
  rsbsa_no?: string | null;
  fishr_no?: string | null;
  /** 4Ps member since: "2019" or "2019-03"; only while 4Ps Beneficiary is among the classes. */
  four_ps_since?: string | null;
}

/** One of a resident's Dokyu requests or Tulong applications (past imported records too). */
export interface ResidentRequest {
  id: string;
  reference_no: string;
  kind: 'dokyu' | 'tulong';
  service: string;
  status: string;
  submitted_at: string;
  closed_at: string | null;
  source: string;
  amount_centavos: number | null;
  name_in_file: string | null;
  version: number;
}
export interface ResidentRequests {
  items: ResidentRequest[];
  possible: ResidentRequest[];
  released_centavos: number;
  withheld: Array<'dokyu' | 'tulong'>;
}

export const SECTOR_OPTIONS: Array<{ key: string; label: string }> = [
  { key: 'senior', label: 'Senior citizen' },
  { key: 'pwd', label: 'PWD' },
  { key: 'solo_parent', label: 'Solo parent' },
  { key: 'voter', label: 'Registered voter' },
  { key: 'four_ps', label: '4Ps' },
  { key: 'farmer', label: 'Farmer' },
  { key: 'fisherfolk', label: 'Fisherfolk' },
];
export const SECTOR_SHORT: Record<string, string> = {
  senior: 'Senior',
  pwd: 'PWD',
  solo_parent: 'Solo parent',
  voter: 'Voter',
  four_ps: '4Ps',
  farmer: 'Farmer',
  fisherfolk: 'Fisherfolk',
};
export const AGE_OPTIONS = [
  { key: '0-5', label: '0-5' },
  { key: '6-12', label: '6-12' },
  { key: '13-17', label: '13-17' },
  { key: '18-30', label: '18-30' },
  { key: '31-59', label: '31-59' },
  { key: '60+', label: '60 and over' },
  { key: 'unknown', label: 'Age not recorded' },
];

/** Export on the Resident registry (or on Households for the households list). */
export const canExportRegistry = (p: Person) => p.superAdmin || can(p, 'residents', 'Resident registry', 'Export');
export const canExportHouseholds = (p: Person) => p.superAdmin || can(p, 'residents', 'Households', 'Export');
export const canAddResident = (p: Person) => p.superAdmin || can(p, 'residents', 'Resident registry', 'Edit');

const clean = (q: object) =>
  Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '' && v !== null)) as Record<string, string>;

@Injectable({ providedIn: 'root' })
export class RegistryApi {
  private readonly api = inject(ApiClient);

  people(q: RegistryQuery & { page: number; limit: number }) {
    return this.api.get<PeoplePage>('/staff/registry/people', { query: clean({ ...q, page: String(q.page), limit: String(q.limit) }) });
  }
  exportList(dataset: 'people' | 'households', format: 'csv' | 'pdf', q: RegistryQuery) {
    return this.api.download(`/staff/registry/exports/${dataset}`, { query: clean({ ...q, format }) });
  }
  population(q: Record<string, string | undefined>) {
    return this.api.get<PopulationPreview>('/staff/registry/reports/population-summary', { query: clean({ ...q, format: 'json' }) });
  }
  coverage(q: Record<string, string | undefined>) {
    return this.api.get<CoveragePreview>('/staff/registry/reports/profiling-coverage', { query: clean({ ...q, format: 'json' }) });
  }
  reportFile(key: 'population-summary' | 'profiling-coverage', format: 'pdf' | 'xlsx' | 'csv', q: Record<string, string | undefined>) {
    return this.api.download(`/staff/registry/reports/${key}`, { query: clean({ ...q, format }) });
  }
  residentRequests(accountId: string) {
    return this.api.get<ResidentRequests>('/staff/residents/' + encodeURIComponent(accountId) + '/requests');
  }
  /** An imported past Tulong record linked to this resident (needs Import past records on its programme). */
  linkPastRecord(requestId: string, accountId: string, version: number) {
    return this.api.post('/staff/requests/' + encodeURIComponent(requestId) + '/link-resident', {
      expected_version: version,
      account_id: accountId,
    });
  }
  addResident(body: NewResident) {
    return this.api.post<{ id: string; resident_no: string }>('/staff/residents', body);
  }
}
