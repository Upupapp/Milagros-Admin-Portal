import { PermissionCatalog, PermissionCatalogTab } from './admin-permissions-api';
import {
  GrantDraft,
  catalogueUnknowns,
  withoutUnknowns,
  changePermissionAction,
  changePermissionSub,
  changePermissionTab,
  permissionDiff,
} from './permission-draft';

const tab: PermissionCatalogTab = {
  key: 'sakuna',
  label: 'Sakuna',
  cluster: 'Services',
  lgu_only: false,
  subs: [
    { slug: 'relief-and-logistics', label: 'Relief & logistics' },
    { slug: 'other', label: 'Other' },
  ],
  actions: ['View', 'Receive stock', 'Declare opening stock'],
  item_groups: [],
};
const grouped: PermissionCatalogTab = { ...tab, item_groups: [{ group: 'Stock', items: ['Relief & logistics'] }] };
const draft = (): GrantDraft => ({
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View'] } } },
});
const catalog = (): PermissionCatalog => ({
  schema_version: 1,
  server_time: '2026-10-17T12:00:00Z',
  capabilities: { grant: true, revoke: true },
  tabs: [tab],
  barangays: [
    { id: 'a-id', name: 'A' },
    { id: 'b-id', name: 'B' },
  ],
});

describe('normal permissions draft changes', () => {
  it('classifies narrowing as Revoke only and widening as Grant only', () => {
    const before = draft();
    expect(permissionDiff(before, { ...before, scope: ['A'] })).toEqual({ added: [], removed: ['scope:lgu'] });
    expect(permissionDiff({ ...before, scope: ['A'] }, before)).toEqual({ added: ['scope:lgu'], removed: [] });
    expect(permissionDiff({ ...before, scope: ['A', 'B'] }, { ...before, scope: ['A'] })).toEqual({ added: [], removed: ['scope:B'] });
  });
  it('detects mixed scope/action changes without treating JSON order as a permission change', () => {
    const before = draft(),
      after = changePermissionAction(before, tab, 'Relief & logistics', 'Declare opening stock');
    const mixed = permissionDiff({ ...before, scope: ['A'] }, { ...after, scope: ['B'] });
    expect(mixed.added).toContain('act:sakuna:Relief & logistics:Declare opening stock');
    expect(mixed.added).toContain('scope:B');
    expect(mixed.removed).toEqual(['scope:A']);
    const a: GrantDraft = {
      scope: ['A', 'B'],
      tabs: {
        sakuna: { subs: ['other', 'relief-and-logistics'], items: { Other: ['Receive stock', 'View'], 'Relief & logistics': ['View'] } },
      },
    };
    const b: GrantDraft = {
      scope: ['B', 'A'],
      tabs: {
        sakuna: { items: { 'Relief & logistics': ['View'], Other: ['View', 'Receive stock'] }, subs: ['relief-and-logistics', 'other'] },
      },
    };
    expect(permissionDiff(a, b)).toEqual({ added: [], removed: [] });
  });
  it('removes only what the catalogue no longer lists, when asked, and leaves the rest as it was', () => {
    const before = draft();
    before.scope = ['a-id', 'B', 'Unknown place'];
    before.tabs['extension'] = { subs: ['extension-sub'], items: { Private: ['Existing'] } };
    before.tabs['sakuna']!.subs.push('newer-sub');
    before.tabs['sakuna']!.items['Newer item'] = ['Newer action'];
    before.tabs['sakuna']!.items['Relief & logistics'] = ['View', 'Newer action'];
    const original = JSON.stringify(before),
      after = withoutUnknowns(before, catalog());
    expect(JSON.stringify(before)).toBe(original);
    expect(catalogueUnknowns(after, catalog())).toEqual([]);
    expect(after.scope).toEqual(['a-id', 'B']);
    expect(after.tabs['extension']).toBeUndefined();
    expect(after.tabs['sakuna']).toEqual({ subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View'] } });
  });
  it('reports catalog unknowns while preserving old scope aliases and extension data', () => {
    const before = draft();
    before.scope = ['a-id', 'B', 'Unknown place'];
    before.tabs['extension'] = { subs: ['extension-sub'], items: { Private: ['Existing'] } };
    before.tabs['sakuna']!.subs.push('newer-sub');
    before.tabs['sakuna']!.items['Newer item'] = ['Newer action'];
    const original = JSON.stringify(before),
      unknown = catalogueUnknowns(before, catalog());
    expect(unknown).toEqual(
      expect.arrayContaining([
        'scope:Unknown place',
        'tab:extension',
        'sub:sakuna:newer-sub',
        'item:sakuna:Newer item',
        'action:sakuna:Newer item:Newer action',
      ]),
    );
    expect(unknown).not.toContain('scope:a-id');
    expect(unknown).not.toContain('scope:B');
    const changed = changePermissionAction(before, tab, 'Relief & logistics', 'Declare opening stock');
    expect(changed.tabs['extension']).toEqual(before.tabs['extension']);
    expect(changed.tabs['sakuna']!.items['Newer item']).toEqual(['Newer action']);
    expect(changed.scope).toEqual(before.scope);
    expect(JSON.stringify(before)).toBe(original);
  });
  it('adds View with a fine action, links its subfunction and removes all item actions when View is removed', () => {
    const before: GrantDraft = { scope: 'lgu', tabs: { sakuna: { subs: ['other'], items: { Other: ['View'] } } } };
    const added = changePermissionAction(before, tab, 'Relief & logistics', 'Declare opening stock');
    expect(added.tabs['sakuna']!.items['Relief & logistics']).toEqual(['Declare opening stock', 'View']);
    expect(added.tabs['sakuna']!.subs).toContain('relief-and-logistics');
    const removed = changePermissionAction(added, tab, 'Relief & logistics', 'View');
    expect(removed.tabs['sakuna']!.items).not.toHaveProperty('Relief & logistics');
    expect(removed.tabs['sakuna']!.subs).toEqual(['other']);
    expect(before.tabs['sakuna']!.subs).toEqual(['other']);
  });
  it('removing a fine action retains View and per-subfunction membership', () => {
    const added = changePermissionAction(draft(), tab, 'Relief & logistics', 'Receive stock');
    const removed = changePermissionAction(added, tab, 'Relief & logistics', 'Receive stock');
    expect(removed.tabs['sakuna']!.items['Relief & logistics']).toEqual(['View']);
    expect(removed.tabs['sakuna']!.subs).toContain('relief-and-logistics');
  });
  it('subfunction toggles add only View and remove linked actions for per-subfunction tabs', () => {
    const before = draft(),
      added = changePermissionSub(before, tab, 'other');
    expect(added.tabs['sakuna']!.items['Other']).toEqual(['View']);
    const removed = changePermissionSub(added, tab, 'relief-and-logistics');
    expect(removed.tabs['sakuna']!.subs).toEqual(['other']);
    expect(removed.tabs['sakuna']!.items).not.toHaveProperty('Relief & logistics');
    expect(before.tabs['sakuna']!.subs).toEqual(['relief-and-logistics']);
  });
  it('item-scoped tabs do not manufacture per-subfunction item grants', () => {
    const added = changePermissionSub(draft(), grouped, 'other');
    expect(added.tabs['sakuna']!.subs).toContain('other');
    expect(added.tabs['sakuna']!.items).not.toHaveProperty('Other');
    const action = changePermissionAction(added, grouped, 'Relief & logistics', 'Receive stock');
    expect(action.tabs['sakuna']!.subs).toEqual(added.tabs['sakuna']!.subs);
  });
  it('a new tab starts at its first subfunction without inheriting fine actions or role defaults', () => {
    const before: GrantDraft = { scope: ['A'], tabs: {} };
    const perSub = changePermissionTab(before, tab);
    expect(perSub.tabs['sakuna']).toEqual({ subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View'] } });
    expect(changePermissionTab(before, grouped).tabs['sakuna']).toEqual({ subs: ['relief-and-logistics'], items: {} });
    expect(changePermissionTab(perSub, tab)).toEqual(before);
    expect(before.tabs).toEqual({});
    expect(changePermissionTab(before, { ...tab, subs: [] })).toEqual(before);
  });
  it('unknown edit inputs cannot silently create invented grants', () => {
    const before = draft();
    expect(changePermissionAction(before, tab, 'Relief & logistics', 'Invented')).toEqual(before);
    expect(changePermissionAction(before, tab, 'Invented', 'View')).toEqual(before);
    expect(changePermissionSub(before, tab, 'invented')).toEqual(before);
  });
  it('removing the final grouped function previews the entire persisted tab/action removal', () => {
    const before = draft();
    before.tabs['sakuna']!.items['Relief & logistics'] = ['View', 'Receive stock', 'Declare opening stock'];
    before.tabs['other-extension'] = { subs: ['kept'], items: { Kept: ['View'] } };
    const original = structuredClone(before),
      after = changePermissionSub(before, grouped, 'relief-and-logistics');
    expect(after.tabs).not.toHaveProperty('sakuna');
    expect(after.tabs['other-extension']).toEqual(before.tabs['other-extension']);
    expect(permissionDiff(before, after)).toEqual({
      added: [],
      removed: [
        'tab:sakuna',
        'sub:sakuna:relief-and-logistics',
        'act:sakuna:Relief & logistics:View',
        'act:sakuna:Relief & logistics:Receive stock',
        'act:sakuna:Relief & logistics:Declare opening stock',
      ],
    });
    expect(before).toEqual(original);
  });
  it('removing View on the last per-function item removes the whole tab before save review', () => {
    const before = draft();
    before.tabs['sakuna']!.items['Relief & logistics'] = ['View', 'Declare opening stock'];
    const after = changePermissionAction(before, tab, 'Relief & logistics', 'View');
    expect(after.tabs).not.toHaveProperty('sakuna');
    expect(permissionDiff(before, after).removed).toEqual([
      'tab:sakuna',
      'sub:sakuna:relief-and-logistics',
      'act:sakuna:Relief & logistics:View',
      'act:sakuna:Relief & logistics:Declare opening stock',
    ]);
    expect(before.tabs['sakuna']!.subs).toEqual(['relief-and-logistics']);
  });
});
