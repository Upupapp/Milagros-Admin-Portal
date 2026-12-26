import type { RoleRecord } from '../../core/roles-api';
import { permissionCatalog } from '../../../testing/permission-catalog';
import { RoleDraft } from './role-draft';

/** A role while it is being changed (26 Dec 2026): measured against what it was opened from, never against a newer list. */
describe('RoleDraft', () => {
  const damage = { sakuna: { subs: ['damage-and-needs'], items: { 'Damage & needs': ['View'] } } };
  const role = (change: Partial<RoleRecord> = {}): RoleRecord => ({
    key: 'desk',
    title: 'Damage desk',
    office: 'Municipal Engineering Office',
    group: 'Damage',
    level: 'Staff',
    basis: '',
    listed: true,
    scope: 'lgu',
    note: null,
    grant: damage,
    holders: [],
    version: 1,
    ...change,
  });
  const offices = [
    { id: 'o1', name: 'Municipal Engineering Office' },
    { id: 'o2', name: 'Municipal Health Office' },
  ];
  const opened = (r = role()) => {
    const d = new RoleDraft();
    d.officeList.set(offices);
    d.useCatalog(permissionCatalog());
    d.open(r);
    return d;
  };

  it('sends only what changed, and the offices as the page shows them (R9)', () => {
    const d = opened();
    expect(d.dirty()).toBe(false);
    d.details.update((x) => ({ ...x, group: 'Damage and needs' }));
    // Nobody ever chose for Damage & needs: the page shows its own office, and that is what is saved with it.
    expect(d.body(true)).toEqual({ group: 'Damage and needs', offices: { damage: { mode: 'own', office_ids: [] } }, expected_version: 1 });
    // Somebody who may only take away can't set offices.
    expect(d.body(false)).toEqual({ group: 'Damage and needs', expected_version: 1 });
  });
  it('a page the portal no longer has is named, and is no change by itself (R14)', () => {
    const d = opened(
      role({ grant: { ...damage, sakuna: { subs: ['damage-and-needs', 'old-page'], items: { 'Damage & needs': ['View'] } } } }),
    );
    expect(d.gone().length).toBe(1);
    expect(d.dirty()).toBe(false);
  });
  it('starting from another role takes all of it over, also what that one leaves open, and Undo brings mine back (R11)', () => {
    const d = opened(
      role({ contacts: { lgu: true, office_ids: [], barangay_ids: [] }, offices: { damage: { mode: 'all', office_ids: [] } } }),
    );
    d.takeOver(
      role({ key: 'other', title: 'Other desk', grant: { tulong: { subs: ['applications'], items: {} } }, contacts: null, offices: null }),
    );
    expect(Object.keys(d.ticks().tabs)).toEqual(['tulong']);
    expect(d.area()).toBeNull();
    expect(d.offices()).toBeNull();
    expect(d.details().title).toBe('Damage desk');
    d.taken()!.undo();
    expect(d.dirty()).toBe(false);
    expect(d.offices()).toEqual({ damage: { mode: 'all', office_ids: [] } });
  });
  it("a colleague's save goes under what I typed, and what we both changed is named (R31)", () => {
    const d = opened();
    d.details.update((x) => ({ ...x, group: 'Mine', note: 'Counts damaged houses.' }));
    const both = d.rebase(role({ version: 2, group: 'Theirs', title: 'Damage and needs desk' }));
    expect(both).toEqual(['Group']);
    expect(d.details()).toMatchObject({ title: 'Damage and needs desk', group: 'Mine', note: 'Counts damaged houses.' });
    expect(d.dirty()).toBe(true);
    expect(d.body(false)).toEqual({ group: 'Mine', note: 'Counts damaged houses.', expected_version: 2 });
  });
  it('knows a save that arrived though its answer got lost (R3)', () => {
    const sent = { group: 'Mine', grant: { sakuna: { subs: ['damage-and-needs'], items: {} } }, expected_version: 1 };
    // The server writes the ticks out in full.
    expect(RoleDraft.holds(role({ version: 2, group: 'Mine' }), sent)).toBe(true);
    expect(RoleDraft.holds(role({ version: 2 }), sent)).toBe(false);
  });
  it('knows it also when two offices were ticked in another order than the server keeps them in', () => {
    const d = opened();
    d.offices.set({ damage: { mode: 'list', office_ids: ['o2', 'o1'] } });
    const saved = { damage: { mode: 'list' as const, office_ids: ['o1', 'o2'] } };
    expect(d.body(true).offices).toEqual(saved);
    expect(RoleDraft.holds(role({ version: 2, offices: saved }), d.body(true))).toBe(true);
  });
  it('says every change in words, for "See the list" (R33)', () => {
    const d = opened();
    d.details.update((x) => ({ ...x, scope: 'barangay', group: '' }));
    d.ticks.set({ scope: 'lgu', tabs: {} });
    expect(d.lines().details).toEqual(["Barangays: each person's own (was whole LGU)", 'Group: nothing (was Damage)']);
    expect(d.lines().added).toEqual([]);
    expect(d.lines().removed.join()).toContain('Damage & needs');
  });
});
