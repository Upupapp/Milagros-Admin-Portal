import type { EvacIdentity } from './evacuation-api';
const uuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 2000;
/** Untrusted transport: record identification never asserts physical arrival. */
export function validFamilyIdentity(value: EvacIdentity, familyId: string): boolean {
  return (
    !!value &&
    value.family_id === familyId &&
    uuid(value.family_id) &&
    uuid(value.household_id) &&
    text(value.fingerprint) &&
    ['verified_account', 'manual_confirmation_required'].includes(value.identity) &&
    value.arrival_confirmed === false &&
    value.admission_authorized === false &&
    Array.isArray(value.member_ids) &&
    value.member_ids.length > 0 &&
    value.member_ids.every(uuid) &&
    new Set(value.member_ids).size === value.member_ids.length &&
    !!value.display &&
    text(value.display.family_name) &&
    Array.isArray(value.display.members) &&
    value.display.members.length === value.member_ids.length &&
    value.display.members.every(
      (m) => m && uuid(m.member_id) && value.member_ids.includes(m.member_id) && text(m.name) && typeof m.is_head === 'boolean',
    ) &&
    new Set(value.display.members.map((m) => m.member_id)).size === value.member_ids.length
  );
}
