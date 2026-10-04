import { historyLabel, verificationLabel } from './residents-api';

describe('resident history lines (v1.1.1)', () => {
  it('turns household change keys into words', () => {
    expect(historyLabel({ what: 'family_member.added changed', field: 'family_member.added', old: null, new: { id: 'm1', full_name: 'Lorna Villanueva' } })).toBe('Lorna Villanueva added to the household');
    expect(historyLabel({ what: 'family_member.removed changed', field: 'family_member.removed', old: { id: 'm1', full_name: 'Lorna Villanueva' }, new: null })).toBe('Lorna Villanueva removed from the household');
    expect(historyLabel({ what: 'family_member.updated changed', field: 'family_member.updated', new: { id: 'm1', occupation: 'Student', civil_status: 'Single' } })).toBe('Household member changed: occupation, civil status');
    expect(historyLabel({ what: 'household.monthly_income changed', field: 'household.monthly_income' })).toBe('Household monthly income changed');
  });
  it('keeps the server wording for everything else', () => {
    expect(historyLabel({ what: 'Occupation changed', field: 'occupation' })).toBe('Occupation changed');
    expect(historyLabel({ action: 'Verified' })).toBe('Verified');
    expect(historyLabel({})).toBe('Change');
  });
});

describe('verification label', () => {
  it('reads Info requested for a rejection that asks for more information', () => {
    expect(verificationLabel({ status: 'Rejected', info_request: { reason: 'Blurry', message: 'Please upload again', requested_at: '', requested_by: '' } as never })).toBe('Info requested');
    expect(verificationLabel({ status: 'Rejected', info_request: null })).toBe('Rejected');
    expect(verificationLabel({ status: 'Approved' })).toBe('Approved');
  });
});
