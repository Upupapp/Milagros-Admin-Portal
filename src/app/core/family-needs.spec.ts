import { familyNeeds } from './family-needs';

const none = { status: 'none' as const, help: '' };
const members = [
  { member_id: 'member-a', name: 'Synthetic head' },
  { member_id: 'member-b', name: 'Synthetic child' },
];
const record = {
  id: 'needs-a',
  owner_account_id: '434b4ac6-0ac0-438e-b39e-413a77fac3f7',
  family_id: '93e396ae-8c3f-4390-8612-a68ca921478a',
  household_id: '0b91ea87-afb4-4bdf-ab22-8e6f3aab5f84',
  members: [
    {
      individual_id: 'member-a',
      medical: none,
      mobility: { status: 'required', help: 'Uses a wheelchair (sample)' },
      assisted: none,
      senior: 'yes',
      pwd: 'unknown',
      infant: 'no',
    },
    {
      individual_id: 'member-b',
      medical: none,
      mobility: none,
      assisted: { status: 'unknown', help: '' },
      senior: 'no',
      pwd: 'no',
      infant: 'no',
    },
    { individual_id: 'gone', medical: none, mobility: none, assisted: none, senior: 'no', pwd: 'no', infant: 'no' },
  ],
  preferences: { pickup: 'Barangay hall (sample)', transport: '', support: ' ', centre: '' },
  plan: { pickup: '', transport: 'Rescue van (sample)', support: '', centre: '', team: '' },
  validation: { state: 'confirmed', source: 'staff', actor_user_id: 'u', at: 'now' },
  updated_at: '2026-12-11T12:14:00Z',
};

describe('familyNeeds: a family’s recorded needs in plain words (E2E 11 Dec 2026)', () => {
  it('names each member and says what help they need, in the app’s words, with no ids or codes', () => {
    const v = familyNeeds(record, members)!;
    expect(v.headline).toBe('1 of 3 members needs help');
    expect(v.members[0]).toEqual({
      name: 'Synthetic head',
      needs: [{ label: 'Help with walking or moving', help: 'Uses a wheelchair (sample)' }],
      groups: ['Senior citizen'],
      unsure: ['Person with disability'],
    });
    expect(v.members[1]).toEqual({ name: 'Synthetic child', needs: [], groups: [], unsure: ['Help to evacuate'] });
    expect(v.members[2].name).toBe('A member no longer in this family');
    expect(v.resident).toEqual([{ label: 'Pickup point', value: 'Barangay hall (sample)' }]);
    expect(v.planned).toEqual([{ label: 'Transport', value: 'Rescue van (sample)' }]);
    expect(v.checked).toBe('Checked by staff');
    expect(JSON.stringify(v)).not.toMatch(/434b4ac6|93e396ae|0b91ea87|member-a|individual_id|status|"none"|"unknown"/);
  });
  it('says when no one needs help, and when staff have not checked yet', () => {
    const v = familyNeeds(
      { members: [{ individual_id: 'member-a', medical: none, mobility: none, assisted: none, senior: 'no', pwd: 'no', infant: 'no' }] },
      members,
    )!;
    expect(v.headline).toBe('No one needs help');
    expect(v.members[0]).toEqual({ name: 'Synthetic head', needs: [], groups: [], unsure: [] });
    expect(v.checked).toBe('Not checked by staff yet');
    expect(familyNeeds({ members: [] }, members)!.headline).toBe('No members recorded');
  });
  it('shows nothing rather than a dump when the record is missing or not the expected shape', () => {
    expect(familyNeeds(null, members)).toBeNull();
    expect(familyNeeds('text', members)).toBeNull();
    expect(familyNeeds({ members: 'x' }, members)).toBeNull();
  });
});
