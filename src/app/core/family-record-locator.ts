// Prospective client presentation ONLY. No backend endpoint/schema/credential change.
// UIUX-selected format; earlier alternative namespace is superseded.
export const FAMILY_RECORD_PREFIX = 'MLG-EVAC-FAMILY1:';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export type LocatorInputMode = 'scan' | 'manual';
export type LocatorResult =
  | { ok: true; family_id: string; readable: string; input_kind: 'prefixed_locator' | 'manual_uuid' }
  | { ok: false; reason: 'invalid_format' | 'wrong_purpose' | 'manual_entry_required' };
export function formatFamilyRecordLocator(familyId: string): string | null {
  return UUID.test(familyId) ? FAMILY_RECORD_PREFIX + familyId.toLowerCase() : null;
}
export function parseFamilyRecordLocator(raw: unknown, mode: LocatorInputMode): LocatorResult {
  if (typeof raw !== 'string' || raw.length > 256) return { ok: false, reason: 'invalid_format' };
  const value = raw.trim();
  if (value.startsWith(FAMILY_RECORD_PREFIX)) {
    const id = value.slice(FAMILY_RECORD_PREFIX.length);
    if (!UUID.test(id)) return { ok: false, reason: 'invalid_format' };
    return { ok: true, family_id: id.toLowerCase(), readable: FAMILY_RECORD_PREFIX + id.toLowerCase(), input_kind: 'prefixed_locator' };
  }
  if (UUID.test(value)) {
    if (mode !== 'manual') return { ok: false, reason: 'manual_entry_required' };
    return { ok: true, family_id: value.toLowerCase(), readable: FAMILY_RECORD_PREFIX + value.toLowerCase(), input_kind: 'manual_uuid' };
  }
  if (value.includes(':') || value.includes('.') || value.startsWith('MLG-')) return { ok: false, reason: 'wrong_purpose' };
  return { ok: false, reason: 'invalid_format' };
}
// Identifies a record only; proves no authenticity or physical identity.
// Deliberate authenticated GET /staff/evacuation-family-identities/:family_id
// ?office_id=<current scoped office> returns current canonical linkage state.
// Normal selection/draft/physical attestation/arrive remains separate.
// No public URL/log persistence or extracting ID from arbitrary content.
