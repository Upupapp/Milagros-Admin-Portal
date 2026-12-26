import { describe, expect, it } from 'vitest';
import { AuditEntry, AuditNames, auditSentence } from '../../core/audit-labels';
import { Change, changedFields, entryLines, valueWords } from './audit-values';

const entry = (action: string, before: unknown, after: unknown, extra: Partial<AuditEntry> = {}): AuditEntry => ({
  id: 'e-1',
  at: '2026-12-26T02:00:00.000Z',
  actor_user_id: 'u-1',
  actor_person_id: 'p-1',
  actor_name: 'MSWDO Staff 2',
  viewing_as_person_id: null,
  viewing_as_name: null,
  actor_label: null,
  action,
  entity: action.split('.')[0],
  entity_id: 'r-1',
  request_id: null,
  before,
  after,
  ...extra,
});
const BARANGAY = '0b7c2f6a-6a56-4a8e-9d0b-2f1f4a7c1b22',
  CENTER = '7f0e3a1c-91d2-4a55-8a7c-0e9f5b1d3c44';
const names: AuditNames = {
  people: new Map([['p-3', 'MSWDO Staff 3']]),
  contacts: new Map(),
  barangays: new Map([[BARANGAY, 'Tawad']]),
};
const read = (c: Change) => `${c.sign ?? ''}${c.label}: ` + (c.names?.join(', ') ?? c.note ?? `${c.before} → ${c.after}`);
/** The lines under an entry's own sentence, as text. */
const under = (e: AuditEntry) => entryLines(e, names, auditSentence(e, names)).map(read);
const changed = (before: unknown, after: unknown) => changedFields({ before, after }, names).map(read);

describe('What a change did, field by field (owner, 18 Dec 2026)', () => {
  it('shows only the fields whose value changed, in words, without bookkeeping fields', () => {
    const out = changedFields({
      before: { name: 'Old desk', version: 3, updated_at: '2026-12-17T01:00:00Z', role: 'Content editor' },
      after: { name: 'New desk', version: 4, updated_at: '2026-12-18T01:00:00Z', role: 'Content editor' },
    });
    expect(out).toEqual([{ label: 'Name', before: 'Old desk', after: 'New desk' }]);
    expect(changedFields({ before: undefined, after: { name: 'x' } })).toEqual([]);
  });
  it('says what someone can do now that they could not before, and the reverse, never both lists (W55)', () => {
    const page = (subs: string[], items: object = {}) => ({ subs, items });
    expect(
      changed(
        { tabs: { sakuna: page(['a']), tulong: page([]), support: page([]) } },
        {
          tabs: {
            support: page([]),
            dashboard: page([]),
            sakuna: page(['a', 'incident-reports'], { 'Incident reports': ['View', 'Respond'] }),
          },
        },
      ),
    ).toEqual(['+Added: Dashboard, Sakuna › Incident reports (View, Respond)', '-Taken away: Tulong']);
    expect(changed({ grant: {} }, { grant: { balita: page([]) } })).toEqual(['+Added: Balita & Events']);
  });
  it('reads lists, yes and no, dates, codes and amounts as words', () => {
    expect(valueWords('tabs', { sakuna: { subs: [], items: {} } })).toBe('Sakuna');
    expect(valueWords('tabs', {})).toBe('Nothing');
    expect(valueWords('scope', ['Tawad', 'Bara'])).toBe('Tawad, Bara');
    expect(valueWords('scope', 'lgu')).toBe('Whole LGU');
    expect(valueWords('office_access', [{}, {}])).toBe('Set in 2 Sakuna sections');
    expect(valueWords('disabled', true)).toBe('Yes');
    expect(valueWords('note', null)).toBe('—');
    expect(valueWords('status', 'needs_information')).toBe('Needs information');
    expect(valueWords('channel', 'walk-in')).toBe('Walk-in');
    expect(valueWords('expires_on', '2026-12-20')).toBe('20 Dec 2026');
    expect(valueWords('starts_at', '2026-12-20T01:00:00Z')).toBe('20 Dec 2026, 9:00 AM');
    expect(valueWords('fee_centavos', 15500)).toBe('₱155.00');
    // What somebody typed stays as they typed it.
    expect(valueWords('remarks', 'bring the id')).toBe('bring the id');
  });
  it('names the app screen a banner opens, and keeps a web address', () => {
    expect(changed({ link: null, alt: 'x' }, { link: 'milagros://dokyu', alt: 'x' })).toEqual(['When tapped: — → Dokyu']);
    expect(valueWords('link', 'https://example.test/')).toBe('https://example.test/');
  });
  it('tells an app content edit field by field, and a picture as added, changed or taken off (content-21)', () => {
    expect(
      changed(
        { live: { line_a: 'Hamos', line_b: 'po', photo_file_id: 'f1' }, status: 'Live', sort: 0 },
        { live: { line_a: 'Tuloy', line_b: 'po', photo_file_id: null }, status: 'Live', sort: 1 },
      ),
    ).toEqual(['First line: Hamos → Tuloy', 'Picture: Taken off', 'Order: 1 → 2']);
    // An older entry kept no copy from before the edit: only what each field became.
    expect(changed({ draft: null }, { draft: { line_a: 'Tuloy' } })).toEqual(['First line: Tuloy']);
    expect(changed({ draft: { line_a: 'Tuloy' } }, { draft: null })).toEqual(['Unpublished changes: Discarded']);
  });
  it('says what came into a list, what went and what is different, by name', () => {
    const room = (id: string, name: string, cap = 5) => ({ id, name, cap });
    expect(
      changed({ rooms: [room('1', 'Room A'), room('2', 'Room B')] }, { rooms: [room('1', 'Room A', 9), room('3', 'Room C')] }),
    ).toEqual(['+Rooms added: Room C', '-Rooms taken away: Room B', 'Rooms changed: Room A']);
    expect(changed({ scope: ['Tawad', 'Bara'] }, { scope: ['Tawad'] })).toEqual(['-Barangays taken away: Bara']);
  });
  it('never shows an id: a name where one is known, else only that it changed', () => {
    expect(changed({ barangay_id: null }, { barangay_id: BARANGAY })).toEqual(['Barangay: — → Tawad']);
    expect(changed({ centre_id: BARANGAY.replace('0b', '1c') }, { centre_id: CENTER })).toEqual(['Center: Changed']);
    expect(changed({ claimed_by_user_id: null }, { claimed_by_user_id: CENTER })).toEqual([]);
    // The name beside the id says it.
    expect(changed({ centre_id: null, centre_name: 'A' }, { centre_id: CENTER, centre_name: 'B' })).toEqual(['Center: A → B']);
    expect(changed({ centre_type: 'a' }, { centre_type: 'b' })).toEqual(['Center type: A → B']);
  });
});

describe('The lines under an entry of a record’s history (L6, W56)', () => {
  it('names the private details that changed, never what they were', () => {
    const hidden = { complete_address: '[withheld]', occupation: '[withheld]' };
    const e = entry(
      'resident.update',
      { ...hidden, status: 'Active' },
      { ...hidden, status: 'Moved' },
      { changed: ['complete_address', 'status'] },
    );
    expect(under(e)).toEqual(['Status: Active → Moved', 'Private, not shown here: Address']);
    // An older server doesn't say which of them changed.
    expect(under(entry('resident.update', hidden, hidden))).toEqual(['Private: What changed is not shown here']);
  });
  it('says that something private changed in a household, whose address stands in a group of its own', () => {
    const was = { info: { complete_address: '[withheld]', water_source: 'Deep well' }, other_families: [] };
    const household = (after: object, extra: Partial<AuditEntry> = {}) =>
      under(entry('household.update', was, { ...was, family_name: null, ...after }, extra));
    expect(household({})).toEqual(['Private: What changed is not shown here']);
    expect(household({}, { changed: ['complete_address'] })).toEqual(['Private, not shown here: Address']);
    expect(household({ family_name: '[withheld]' })).toEqual(['Private, not shown here: Family name']);
    // The facts of the house are the family's own as well: their names, not what they were.
    expect(household({ info: { ...was.info, water_source: 'Faucet' } })).toEqual(['Private, not shown here: Water source']);
  });
  it('keeps to itself what the server still sends about a family: its health needs, its income, its members', () => {
    // vulnerability-routes.ts of 26 Dec 2026 saves the whole record before and after.
    const needs = (help: string, extra: object) => ({
      version: 3,
      family_id: 'f-1',
      members: [
        { individual_id: 'i-1', medical: { status: help ? 'required' : 'none', help }, mobility: { status: 'none', help: '' } },
        { individual_id: 'i-2', medical: { status: 'none', help: '' }, mobility: { status: 'none', help: '' } },
      ],
      preferences: { pickup: '', support: help },
      validation: { state: 'needs_validation', source: '', actor_user_id: null, at: null },
      ...extra,
    });
    const told = under(
      entry(
        'vulnerability.update',
        needs('', {}),
        needs('Dialysis three times a week', {
          preferences: { pickup: 'Beside the chapel', support: 'Dialysis three times a week' },
          validation: { state: 'confirmed', source: 'Called the daughter', actor_user_id: 'u-1', at: '2026-12-26T02:00:00.000Z' },
        }),
        { entity: 'family_vulnerability' },
      ),
    );
    expect(told).toEqual([
      'Members changed: 1',
      'Status: Needs validation → Confirmed',
      'Private, not shown here: Pickup point, Support, Source',
    ]);
    const others = (members: number) => [{ family_id: 'f-9', family_name: 'Sample family', head_name: '[withheld]', members }];
    expect(
      under(
        entry(
          'household.update',
          { info: { monthly_income: 5000 }, other_families: others(4) },
          { info: { monthly_income: 8000 }, other_families: others(5), family_name: 'Another sample family' },
        ),
      ),
    ).toEqual(['Other families in the house changed: 1', 'Private, not shown here: Monthly income, Family name']);
  });
  it('says how a request went and what staff wrote, but not who came for it', () => {
    const release = { released_by: 'MSWDO Staff 2', released_to: 'The neighbor of the applicant', method: 'id_checked', id_checked: true };
    const told = under(
      entry('request.transition', { status: 'Ready' }, { status: 'Released', remarks: 'Came without the claim code', release }),
    );
    expect(told).toContain('Remarks: Came without the claim code');
    expect(told).toContain('Released by: MSWDO Staff 2');
    expect(told.at(-1)).toBe('Private, not shown here: Released to');
    // A record that is not about a resident is told as before.
    expect(under(entry('centre.update', { pickup: 'Gym' }, { pickup: 'Town hall' }))).toEqual(['Pickup point: Gym → Town hall']);
  });
  it('does not name what a family changed when the app only sent the whole household form', () => {
    const fields = ['household.complete_address', 'household.number_of_rooms'];
    const byResident = { actor_person_id: null, actor_name: 'Resident' };
    const e = entry('household.update', undefined, { route: 'PUT /citizen/household', fields }, byResident);
    expect(under(e)).toEqual(['What changed: Not known: the app sends the whole form each time']);
    expect(under({ ...e, changed: ['number_of_rooms'] })).toEqual(['Private, not shown here: Number of rooms']);
  });
  it('says what a new record was made with, and what a deleted one was, without repeating the sentence', () => {
    expect(under(entry('relief_item.create', null, { name: 'Rice', unit: 'kg', status: 'active', version: 1, note: '' }))).toEqual([
      'Status: Active',
      'Name: Rice',
      'Unit: kg',
    ]);
    const gone = entry('post.delete', { title: 'Coastal cleanup', status: 'Published' }, null);
    expect(auditSentence(gone)).toContain('Coastal cleanup');
    expect(under(gone)).toEqual(['Status: Published']);
  });
  it('says a role’s offices as its page does, and leaves out the server’s own mark about the list of offices', () => {
    const role = {
      title: 'Desk staff',
      office: 'MSWDO',
      level: 'Staff',
      listed: true,
      scope: 'lgu',
      offices: {
        relief: { mode: 'own', office_ids: [] },
        reports: { mode: 'own', office_ids: [] },
        damage: { mode: 'all', office_ids: [] },
      },
    };
    const lines = under(entry('role.create', null, role));
    expect(lines).toEqual(
      expect.arrayContaining(['Office: MSWDO', 'Level: Staff', 'Barangays: Whole LGU', 'Offices: Its own office', 'Offices: Every office']),
    );
    expect(lines.filter((x) => x.startsWith('Offices: '))).toHaveLength(2);
    expect(lines.join(' ')).not.toMatch(/Listed|Mode/);
    expect(under(entry('role.update', role, { ...role, listed: false, scope: 'barangay' }))).toEqual([
      'Barangays: Whole LGU → Own barangays',
    ]);
  });
  it('adds nothing under a look, a status the sentence says, and a time that is the entry’s own', () => {
    expect(under(entry('resident.read', null, { fields: ['name'] }))).toEqual([]);
    expect(under(entry('request.transition', { status: 'Submitted' }, { status: 'Under Review' }))).toEqual([]);
    expect(under(entry('staff_user.update', { disabled_at: null }, { disabled_at: '2026-12-26T02:00:00.400Z' }))).toEqual([]);
    expect(under(entry('request.unclaim', { claimed_by: 'MSWDO Staff 3' }, { claimed_by: null, because: 'account_off' }))).toEqual([]);
  });
  it('names who got access with a new program, and who lost it with a deleted one', () => {
    expect(
      under(entry('service.publish', { status: 'Draft' }, { status: 'Published', access_given: [{ person_id: 'p-3', added: ['View'] }] })),
    ).toEqual(['Status: Draft → Published', 'Can now open and approve it: MSWDO Staff 3']);
    expect(under(entry('service.delete', { access: { people: ['p-3', 'p-9'], roles: ['mswdo-staff'] } }, null))).toEqual([
      'Could open it: MSWDO Staff 3, 1 staff member, 1 role',
    ]);
  });
});
