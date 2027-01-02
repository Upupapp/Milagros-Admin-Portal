import { TestBed } from '@angular/core/testing';
import { ApiClient } from './api-client';
import { optionLabel } from './display-text';
import {
  CLASSES,
  CLASS_FLAGS,
  CombineWrite,
  FOUR_PS_LABEL,
  FOUR_PS_SECTOR,
  FOUR_PS_YEARS,
  MONTHS,
  REGISTRY_NUMBERS,
  ResidentsApi,
  SEX,
  fourPsSince,
  fourPsText,
  historyLabel,
  registryNo,
  verificationLabel,
} from './residents-api';
import { OPTIONS } from './resident-store';

describe('sex, a third choice (testers, 2 Jan 2027)', () => {
  it('keeps the app’s own stored word and shows it in full', () => {
    expect(SEX).toEqual(['Male', 'Female', 'Prefer not']);
    expect(SEX.map((x) => optionLabel(x))).toEqual(['Male', 'Female', 'Prefer not to say']);
  });
});

describe('4Ps member since (testers, 2 Jan 2027)', () => {
  it('reads a year alone or with its month, and nothing when it is empty or no such value', () => {
    expect(fourPsText('2019-03')).toBe('March 2019');
    expect(fourPsText('2019')).toBe('2019');
    for (const none of ['', null, undefined, '2019-13', '03/2019', '2019-3']) expect(fourPsText(none)).toBe('');
  });
  it('offers the years from this one back to 2008, and the twelve months', () => {
    const years = FOUR_PS_YEARS('2027-01-02');
    expect([years[0], years[1], years.at(-1), years.length]).toEqual(['2027', '2026', '2008', 20]);
    expect(MONTHS.map((m) => m.value)).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']);
    expect([MONTHS[0].label, MONTHS[11].label]).toEqual(['January', 'December']);
  });
  it('is sent only while 4Ps beneficiary is ticked', () => {
    expect(CLASSES).toContain(FOUR_PS_SECTOR);
    expect(fourPsSince('2019-03', true)).toBe('2019-03');
    expect(fourPsSince('', true)).toBeNull();
    expect(fourPsSince('2019-03', false)).toBeNull();
  });
  it('has its own words in the history', () => {
    expect(
      historyLabel({ field: 'family_member.updated', new: { id: 'm1', is_four_ps_beneficiary: true, four_ps_since: '2019-03' } }),
    ).toBe('Household member changed: 4Ps, ' + FOUR_PS_LABEL);
    expect(historyLabel({ what: 'household.combined changed', field: 'household.combined' })).toBe('Household combined with another one');
  });
});

describe('combining two households (testers, 2 Jan 2027)', () => {
  it('asks first with the other household and the head, and saves to the open one', async () => {
    const get = vi.fn().mockResolvedValue({}),
      post = vi.fn().mockResolvedValue({});
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { get, post } }] });
    const api = TestBed.inject(ResidentsApi);
    await api.combinePreview('h 1', 'h2');
    await api.combinePreview('h 1', 'h2', 'acct-2');
    expect(get.mock.calls).toEqual([
      ['/staff/households/h%201/combine', { query: { with: 'h2', head: undefined } }],
      ['/staff/households/h%201/combine', { query: { with: 'h2', head: 'acct-2' } }],
    ]);
    const body: CombineWrite = { other_id: 'h2', head_account_id: 'acct-1', seen: 's1', people: [], remove_named: [] };
    await api.combine('h 1', body);
    expect(post.mock.calls).toEqual([['/staff/households/h%201/combine', body]]);
  });
});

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
