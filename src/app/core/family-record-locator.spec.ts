import { FAMILY_RECORD_PREFIX, formatFamilyRecordLocator, parseFamilyRecordLocator } from './family-record-locator';
import { validFamilyIdentity } from './family-record-validation';
import type { EvacIdentity } from './evacuation-api';
const id = '00000000-0000-4000-8000-000000000001',
  member = '00000000-0000-4000-8000-000000000002';
const identity: EvacIdentity = {
  family_id: id,
  household_id: member,
  member_ids: [member],
  fingerprint: 'current',
  display: { family_name: 'Synthetic family', members: [{ member_id: member, name: 'Synthetic person', is_head: true }] },
  identity: 'verified_account',
  arrival_confirmed: false,
  admission_authorized: false,
};
describe('purpose-labelled family record locator', () => {
  it('shares one exact prefix/readable format and normalizes UUID hex only', () => {
    expect(formatFamilyRecordLocator(id)).toBe(FAMILY_RECORD_PREFIX + id);
    expect(parseFamilyRecordLocator('  ' + FAMILY_RECORD_PREFIX + id + '  ', 'scan')).toEqual({
      ok: true,
      family_id: id,
      readable: FAMILY_RECORD_PREFIX + id,
      input_kind: 'prefixed_locator',
    });
    expect(parseFamilyRecordLocator(FAMILY_RECORD_PREFIX + 'ABCDEF00-0000-4000-8000-000000000001', 'manual')).toMatchObject({
      ok: true,
      family_id: 'abcdef00-0000-4000-8000-000000000001',
    });
  });
  it('allows a bare UUID only through explicit manual mode', () => {
    expect(parseFamilyRecordLocator(id, 'scan')).toEqual({ ok: false, reason: 'manual_entry_required' });
    expect(parseFamilyRecordLocator(id, 'manual')).toMatchObject({ ok: true, input_kind: 'manual_uuid' });
  });
  it.each([
    'MLG-RD1.' + id,
    'https://example.test/' + id,
    'eyJhbGciOiJFZERTQSJ9.payload.signature',
    'MLG-EVAC-FAMILY2:' + id,
    'mlg-evac-family1:' + id,
    'prefix ' + FAMILY_RECORD_PREFIX + id,
    FAMILY_RECORD_PREFIX + id + '/extra',
    FAMILY_RECORD_PREFIX + id + '\nextra',
    '123456',
    FAMILY_RECORD_PREFIX + '00000000-0000-0000-0000-000000000001',
  ])('rejects unsupported or embedded data without extracting a record', (value) => {
    expect(parseFamilyRecordLocator(value, 'manual').ok).toBe(false);
    expect(parseFamilyRecordLocator(value, 'scan').ok).toBe(false);
  });
  it('does not turn null/objects or overlong input into a record', () => {
    for (const value of [null, {}, ' '.repeat(257) + id]) expect(parseFamilyRecordLocator(value, 'manual').ok).toBe(false);
  });
  it('accepts only a complete matching canonical response with no arrival assertion', () => {
    expect(validFamilyIdentity(identity, id)).toBe(true);
    expect(validFamilyIdentity({ ...identity, identity: 'manual_confirmation_required' }, id)).toBe(true);
    for (const changed of [
      { ...identity, family_id: member },
      { ...identity, member_ids: [member, member] },
      { ...identity, display: { ...identity.display, members: [] } },
      { ...identity, admission_authorized: true },
      { ...identity, identity: 'verified_resident_qr' },
      null,
    ])
      expect(validFamilyIdentity(changed as EvacIdentity, id)).toBe(false);
  });
});
