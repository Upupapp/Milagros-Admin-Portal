import { Injectable, signal } from '@angular/core';
import { CLASS_FLAGS } from './residents-api';

/**
 * The resident sectors (owner, 7 Dec 2026: "filter based on demographics like the PWDs, Solo parent, etc."). The keys are
 * the server's (`SECTORS` in the backend's registry/people.ts, the registry list's `sector`), shared with the app; a
 * resident is in a sector by the registry's rule: the record's flags, and senior also by age 60 and over.
 */
export const SECTOR_KEYS = ['senior', 'pwd', 'solo_parent', 'voter', 'four_ps', 'farmer', 'fisherfolk'] as const;
export type SectorKey = (typeof SECTOR_KEYS)[number];
export const isSector = (k: string | null | undefined): k is SectorKey => (SECTOR_KEYS as readonly string[]).includes(k ?? '');
/** The `sector` of the link that opened a list; a key the portal does not know is dropped (the server refuses it). */
export const sectorFromLink = (route: { snapshot?: { queryParamMap?: { get(k: string): string | null } } } | null | undefined): string => {
  const s = route?.snapshot?.queryParamMap?.get('sector') ?? '';
  return isSector(s) ? s : '';
};

/** The Residents overview's sector dropdown, in the owner's order (after "All residents"). */
export const SECTOR_FILTER: { value: SectorKey; label: string }[] = [
  { value: 'senior', label: 'Senior citizens' },
  { value: 'pwd', label: 'Persons with disability' },
  { value: 'solo_parent', label: 'Solo parents' },
  { value: 'four_ps', label: '4Ps beneficiaries' },
  { value: 'farmer', label: 'Farmers' },
  { value: 'fisherfolk', label: 'Fisherfolk' },
  { value: 'voter', label: 'Registered voters' },
];
export const ALL_RESIDENTS = 'All residents';

/** One resident's sector, as a chip on the verification review. */
const CHIP: Record<SectorKey, string> = {
  senior: 'Senior citizen',
  pwd: 'Person with disability',
  solo_parent: 'Solo parent',
  four_ps: '4Ps beneficiary',
  farmer: 'Farmer',
  fisherfolk: 'Fisherfolk',
  voter: 'Registered voter',
};

/** "Solo parents": the dropdown's words for a key ('' for none or an unknown key). */
export const sectorLabel = (k: string | null | undefined) => SECTOR_FILTER.find((s) => s.value === k)?.label ?? '';

/** A resident's sectors as chip words, in the dropdown's order; keys the portal does not know are left out. */
export function sectorChips(keys: readonly string[] | null | undefined): string[] {
  const on = new Set(keys ?? []);
  return SECTOR_FILTER.filter((s) => on.has(s.value)).map((s) => CHIP[s.value]);
}

const CLASS_KEY: Record<string, SectorKey> = {
  is_senior_citizen: 'senior',
  is_pwd: 'pwd',
  is_solo_parent: 'solo_parent',
  is_voter: 'voter',
  is_four_ps_beneficiary: 'four_ps',
  is_farmer: 'farmer',
  is_fisherfolk: 'fisherfolk',
};
/**
 * The sector keys of a record's class words ("Solo Parent", "Person with Disability (PWD)" …), by the registry's rule:
 * senior also by age 60 and over. For a record that carries no `sectors` of its own (the sample build, an older reply).
 */
export function sectorsOfClasses(classes: readonly string[] | null | undefined, age: number | null | undefined): SectorKey[] {
  const on = new Set((classes ?? []).map((c) => CLASS_KEY[CLASS_FLAGS[c] ?? '']).filter(Boolean));
  if (typeof age === 'number' && age >= 60) on.add('senior');
  return SECTOR_KEYS.filter((k) => on.has(k));
}

/**
 * The sector last chosen on the Residents overview, kept for the visit as the header keeps the barangay: opening the
 * overview again (from the sidebar, or Back from a list) shows the same sector. A link that names one wins.
 */
@Injectable({ providedIn: 'root' })
export class SectorMemory {
  readonly residents = signal('');
}
