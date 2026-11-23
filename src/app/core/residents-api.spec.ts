import { CLASSES, CLASS_FLAGS, REGISTRY_NUMBERS, historyLabel, registryNo, verificationLabel } from './residents-api';
import { OPTIONS } from './resident-store';

describe('sectors (Sakuna step 5, Kim 19 Nov 2026)', () => {
  it('lists Farmer and Fisherfolk after 4Ps Beneficiary, the same in local mode, each with its member flag', () => {
    expect(CLASSES).toEqual([
      'Senior Citizen',
      'Person with Disability (PWD)',
      'Solo Parent',
      'Registered Voter',
      '4Ps Beneficiary',
      'Farmer',
      'Fisherfolk',
    ]);
    expect(OPTIONS.classes).toEqual(CLASSES);
    expect(CLASSES.map((c) => CLASS_FLAGS[c])).toEqual([
      'is_senior_citizen',
      'is_pwd',
      'is_solo_parent',
      'is_voter',
      'is_four_ps_beneficiary',
      'is_farmer',
      'is_fisherfolk',
    ]);
    expect(REGISTRY_NUMBERS.map((n) => [n.sector, n.key, n.label])).toEqual([
      ['Farmer', 'rsbsa_no', 'RSBSA number'],
      ['Fisherfolk', 'fishr_no', 'FishR number'],
    ]);
  });
  it('sends a registry number trimmed, empty as null, and null while its sector is not ticked', () => {
    expect(registryNo('  05-41-12-001  ', true)).toBe('05-41-12-001');
    expect(registryNo('   ', true)).toBeNull();
    expect(registryNo(null, true)).toBeNull();
    expect(registryNo('05-41-12-001', false)).toBeNull();
  });
  it('words the new member keys in household history', () => {
    expect(historyLabel({ field: 'family_member.updated', new: { id: 'm1', is_farmer: true, rsbsa_no: 'X' } })).toBe(
      'Household member changed: Farmer, RSBSA number',
    );
    expect(historyLabel({ field: 'family_member.updated', new: { id: 'm1', is_fisherfolk: true, fishr_no: 'Y' } })).toBe(
      'Household member changed: Fisherfolk, FishR number',
    );
  });
});

describe('resident history lines (v1.1.1)', () => {
  it('turns household change keys into words', () => {
    expect(
      historyLabel({
        what: 'family_member.added changed',
        field: 'family_member.added',
        old: null,
        new: { id: 'm1', full_name: 'Lorna Villanueva' },
      }),
    ).toBe('Lorna Villanueva added to the household');
    expect(
      historyLabel({
        what: 'family_member.removed changed',
        field: 'family_member.removed',
        old: { id: 'm1', full_name: 'Lorna Villanueva' },
        new: null,
      }),
    ).toBe('Lorna Villanueva removed from the household');
    expect(
      historyLabel({
        what: 'family_member.updated changed',
        field: 'family_member.updated',
        new: { id: 'm1', occupation: 'Student', civil_status: 'Single' },
      }),
    ).toBe('Household member changed: occupation, civil status');
    expect(historyLabel({ what: 'household.monthly_income changed', field: 'household.monthly_income' })).toBe(
      'Household monthly income changed',
    );
  });
  it('keeps the server wording for everything else', () => {
    expect(historyLabel({ what: 'Occupation changed', field: 'occupation' })).toBe('Occupation changed');
    expect(historyLabel({ action: 'Verified' })).toBe('Verified');
    expect(historyLabel({})).toBe('Change');
  });
});

describe('verification label', () => {
  it('reads Info requested for a rejection that asks for more information', () => {
    expect(
      verificationLabel({
        status: 'Rejected',
        info_request: { reason: 'Blurry', message: 'Please upload again', requested_at: '', requested_by: '' } as never,
      }),
    ).toBe('Info requested');
    expect(verificationLabel({ status: 'Rejected', info_request: null })).toBe('Rejected');
    expect(verificationLabel({ status: 'Approved' })).toBe('Approved');
  });
});
