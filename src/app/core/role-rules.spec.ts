import {
  accessGap,
  accessLost,
  accessShort,
  barangayChange,
  freeRoleKey,
  lostWords,
  moneyWords,
  officesOnto,
  opensLike,
  opensWithPages,
  plainNote,
  roleSlug,
  sameTicks,
  someNames,
  ticksOnto,
  titleProblem,
} from './role-rules';

/** What the pages about roles work out the same way (Roles, New role, giving one, deleting one; 26 Dec 2026). */
describe('Rules about roles', () => {
  const roles = [
    { key: 'mswdo-staff', title: 'MSWDO staff' },
    { key: 'accountant', title: 'Municipal Accountant' },
  ];

  it('a title another role has is refused, whatever its capitals, accents and spaces; its own name is not (R12, R47)', () => {
    expect(titleProblem('  mswdo   STAFF ', roles)).toBe('There is already a role named “MSWDO staff”.');
    expect(titleProblem('Múnicipal accountant', roles)).toContain('Municipal Accountant');
    expect(titleProblem('MSWDO Staff', roles, [], 'mswdo-staff')).toBe('');
    expect(titleProblem('', roles)).toBe('');
  });
  it('a deleted role keeps its name, and signs alone are no title (R12, R48)', () => {
    expect(titleProblem('Tourism officer', roles, [{ key: 'tourism', title: 'Tourism Officer' }])).toContain('Put it back instead');
    expect(titleProblem('***', roles)).toBe('A title needs at least one letter or number.');
  });
  it('two long names that begin the same get two addresses, also when the first is deleted (R30)', () => {
    const long = 'Municipal Disaster Risk Reduction and Management Office staff for barangay ',
      first = freeRoleKey(long + 'Tawad', []),
      second = freeRoleKey(long + 'Bacolod', [first]);
    expect(first).toHaveLength(60);
    expect(second).not.toBe(first);
    expect(second.length).toBeLessThanOrEqual(60);
    // The server makes the same address of it, so it takes it as it is.
    expect(roleSlug(second)).toBe(second);
  });

  it('leaves out of a note who decided it (R25)', () => {
    expect(plainNote('Helps at the counter (owner, 18 Nov 2026: as agreed).')).toBe('Helps at the counter.');
    expect(plainNote('Works at the hall (ground floor).')).toBe('Works at the hall (ground floor).');
  });
  it("says that a copy of a Treasurer's role can't take money, and that the real one always can (R6)", () => {
    const pays = { payments: { subs: ['transactions'], items: { Transactions: ['View'] } } },
      all = [
        { key: 'treasurer', title: 'Municipal Treasurer' },
        { key: 'treasurer-staff', title: "Treasurer's staff" },
      ];
    expect(moneyWords({ key: 'counter', grant: {} }, all)).toBe('');
    expect(moneyWords({ key: 'treasurer', grant: {} }, all)).toContain('This role can take payments and give refunds');
    expect(moneyWords({ key: 'counter', grant: pays }, all)).toContain("Only Municipal Treasurer or Treasurer's staff can");
    expect(moneyWords({ key: 'treasurer', grant: pays }, all)).toBe('');
  });
  it('finds what a role can do by its words (R27)', () => {
    const tabs = { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View', 'Release relief'] } } };
    expect(opensLike(tabs, 'release relief')).toBe('Sakuna › Relief & logistics: Release relief');
    expect(opensLike(tabs, 'relief')).toContain('Relief & logistics');
    expect(opensLike(tabs, 'passport')).toBe('');
  });

  it('counts the pages as the tick list does, also those inside another page, and no practice page', () => {
    const subs = ['hotlines', 'coordination-directory', 'evacuation-centres', 'centre-readiness', 'synthetic-arrival'];
    expect(opensWithPages({ sakuna: { subs, items: {} } })).toBe('Sakuna (4 pages)');
    expect(opensWithPages({ sakuna: { subs: ['evacuee-monitoring'], items: {} } })).toBe('Sakuna (1 page)');
    expect(opensWithPages({})).toBe('Nothing yet');
  });

  it("my ticks go on top of a colleague's, and theirs stay where I touched nothing (R31)", () => {
    const base = { sakuna: { subs: ['a'], items: { A: ['View'] } }, dokyu: { subs: ['x'], items: { X: ['View'] } } },
      mine = { sakuna: { subs: ['a', 'b'], items: { A: ['View'], B: ['View'] } }, dokyu: base.dokyu },
      theirs = { sakuna: { subs: ['a', 'c'], items: { A: ['View'], C: ['View'] } }, tulong: { subs: ['t'], items: {} } };
    expect(ticksOnto(base, mine, theirs)).toEqual({
      sakuna: { subs: ['a', 'c', 'b'], items: { A: ['View'], C: ['View'], B: ['View'] } },
      tulong: { subs: ['t'], items: {} },
    });
    const all = { mode: 'all' as const, office_ids: [] },
      none = { mode: 'none' as const, office_ids: [] };
    expect(officesOnto({ damage: all }, { damage: none }, { damage: all, command: all })).toEqual({ damage: none, command: all });
  });
  it('a role stored shorter than the server writes it on a person is no difference; another section is (R19)', () => {
    const role = { sakuna: { subs: ['damage-and-needs'], items: {} } },
      have = { sakuna: { subs: ['damage-and-needs'], items: { 'Damage & needs': ['View'] } } };
    expect(sameTicks(role, have)).toBe(true);
    expect(accessGap(have, role)).toEqual({ more: [], less: [], other: [] });
    expect(accessGap(have, {}).more).toEqual(['Sakuna']);
    expect(accessGap({}, role).less).toEqual(['Sakuna']);
  });
  it('says what goes with a role, also a page or an action inside a section both have (R15)', () => {
    const role = { tulong: { subs: ['applications'], items: { 'Burial AICS': ['View'] } } },
      have = {
        tulong: { subs: ['applications'], items: { 'Burial AICS': ['View', 'Approve'] } },
        sakuna: { subs: ['damage-and-needs'], items: { 'Damage & needs': ['View'] } },
      };
    expect(accessLost(have, [role])).toEqual({ sections: ['Sakuna'], inside: ['Tulong'] });
    expect(lostWords(accessLost(have, [role]))).toBe('Sakuna, and some pages or actions in Tulong');
    expect(accessLost(role, [have])).toEqual({ sections: [], inside: [] });
    // What the role gave before it was changed isn't something of their own.
    expect(accessLost(have, [role, { sakuna: have.sakuna }])).toEqual({ sections: [], inside: ['Tulong'] });
    expect(accessLost(have, [role, have])).toEqual({ sections: [], inside: [] });
  });
  it('knows what a role gave all along and somebody does not have, apart from what is new on it (R19)', () => {
    const was = { tulong: { subs: ['applications'], items: { 'Burial AICS': ['View', 'Approve'] } } },
      now = { ...was, sakuna: { subs: ['damage-and-needs'], items: { 'Damage & needs': ['View'] } } },
      // Approve was taken off for this one person.
      have = { tulong: { subs: ['applications'], items: { 'Burial AICS': ['View'] } } };
    expect(accessShort(have, [now, was])).toBe(true);
    expect(accessShort({}, [now, was])).toBe(true);
    // All it gave before: only the new page isn't there yet.
    expect(accessShort(was, [now, was])).toBe(false);
    // Taken off the role itself as well: nothing would come back.
    expect(accessShort(have, [have, was])).toBe(false);
  });
  it('says what giving a role does to the barangays someone has', () => {
    expect(barangayChange(['Tawad'], 'lgu')).toBe('whole');
    expect(barangayChange('lgu', 'barangay')).toBe('none');
    expect(barangayChange(['Tawad'], 'barangay')).toBe('');
  });
  it('names one more than fits rather than counting it', () => {
    expect(someNames(['Ana', 'Ben', 'Carla'], 2)).toBe('Ana, Ben and Carla');
    expect(someNames(['Ana', 'Ben', 'Carla', 'Dan'], 2)).toBe('Ana, Ben and 2 more');
  });
});
