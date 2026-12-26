import { permissionCatalog } from '../../testing/permission-catalog';
import { PermissionCatalog, PermissionCatalogTab } from './admin-permissions-api';
import { AccessSection, accessParts, accessSections } from './page-actions';
import {
  GrantDraft,
  catalogueUnknowns,
  withoutUnknowns,
  permissionDiff,
  rebased,
  setAction,
  setActions,
  setPage,
  setSection,
  staysWithin,
  withPart,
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
const sections = accessSections(permissionCatalog()),
  section = (key: string): AccessSection => sections.find((s) => s.key === key)!,
  sakuna = section('sakuna'),
  dokyu = section('dokyu');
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
      after = setAction(before, sakuna, 'Relief & logistics', 'Declare opening stock', true);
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
    const changed = setAction(before, sakuna, 'Relief & logistics', 'Declare opening stock', true);
    expect(changed.tabs['extension']).toEqual(before.tabs['extension']);
    expect(changed.tabs['sakuna']!.items['Newer item']).toEqual(['Newer action']);
    expect(changed.scope).toEqual(before.scope);
    expect(JSON.stringify(before)).toBe(original);
  });
});

describe('ticking a page', () => {
  const none = (): GrantDraft => ({ scope: 'lgu', tabs: {} }),
    ticked = (d: GrantDraft, key = 'sakuna') => d.tabs[key];

  it('opens the section with that page only: no page nobody chose', () => {
    const before = none(),
      after = setPage(before, sakuna, 'relief-and-logistics', true);
    expect(after.tabs).toEqual({ sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View'] } } });
    expect(before.tabs).toEqual({});
  });
  it('unticked and ticked again it has the actions it was saved with, and the other pages are left alone', () => {
    const saved = draft();
    saved.tabs['sakuna'] = {
      subs: ['relief-and-logistics', 'hotlines'],
      items: { 'Relief & logistics': ['View', 'Release relief', 'Receive stock'], Hotlines: ['View', 'Publish'] },
    };
    const off = setPage(saved, sakuna, 'relief-and-logistics', false, saved);
    expect(ticked(off)).toEqual({ subs: ['hotlines'], items: { Hotlines: ['View', 'Publish'] } });
    const on = setPage(off, sakuna, 'relief-and-logistics', true, saved);
    expect(permissionDiff(saved, on)).toEqual({ added: [], removed: [] });
    // Without anything saved it starts with View.
    expect(ticked(setPage(off, sakuna, 'relief-and-logistics', true))!.items['Relief & logistics']).toEqual(['View']);
  });
  it('the last page takes the section with it, and everything in it comes back with a page', () => {
    const saved: GrantDraft = {
      scope: 'lgu',
      tabs: { dokyu: { subs: ['request-queue', 'fees'], items: { Cedula: ['View', 'Process'], Residency: ['View'] } } },
    };
    const off = setPage(setPage(saved, dokyu, 'fees', false, saved), dokyu, 'request-queue', false, saved);
    expect(off.tabs).toEqual({});
    const on = setPage(off, dokyu, 'request-queue', true, saved);
    expect(on.tabs).toEqual({ dokyu: { subs: ['request-queue'], items: { Cedula: ['View', 'Process'], Residency: ['View'] } } });
  });
  it('leaves alone what is saved for pages that aren’t in the portal yet', () => {
    const payments = section('payments'),
      saved: GrantDraft = {
        scope: 'lgu',
        tabs: { payments: { subs: ['reconciliation'], items: { Reconciliation: ['View', 'Reconcile'] } } },
      };
    const on = setPage(saved, payments, 'transactions', true, saved);
    expect(permissionDiff(saved, on)).toEqual({ added: ['sub:payments:transactions', 'act:payments:Transactions:View'], removed: [] });
    expect(permissionDiff(saved, setPage(on, payments, 'transactions', false, saved))).toEqual({ added: [], removed: [] });
    // Taken away with the last page that can be opened; back with it too.
    const both: GrantDraft = {
      scope: 'lgu',
      tabs: {
        payments: {
          subs: ['transactions', 'reconciliation'],
          items: { Transactions: ['View', 'Refund'], Reconciliation: ['View', 'Reconcile'] },
        },
      },
    };
    const off = setPage(both, payments, 'transactions', false, both);
    expect(off.tabs).toEqual({});
    expect(permissionDiff(both, setPage(off, payments, 'transactions', true, both))).toEqual({ added: [], removed: [] });
  });
  it('an action the page no longer offers stays, and goes only with its page', () => {
    const saved: GrantDraft = {
      scope: 'lgu',
      tabs: { sakuna: { subs: ['evacuee-monitoring'], items: { 'Evacuee monitoring': ['View', 'Check in'] } } },
    };
    const more = setAction(saved, sakuna, 'Evacuee monitoring', 'Record evacuee assistance', true, saved);
    expect(ticked(more)!.items['Evacuee monitoring']).toEqual(['View', 'Check in', 'Record evacuee assistance']);
    expect(setPage(saved, sakuna, 'evacuee-monitoring', false, saved).tabs).toEqual({});
  });
  it('the Resident IDs get View on the IDs with the page, which the server doesn’t add by itself', () => {
    expect(setPage(none(), section('digital-id'), 'resident-ids', true).tabs['digital-id']).toEqual({
      subs: ['resident-ids'],
      items: { 'Milagros Resident ID': ['View'] },
    });
  });
});

describe('ticking an action', () => {
  it('ticks View and the page with it, and unticking the page takes its actions', () => {
    const before: GrantDraft = { scope: 'lgu', tabs: { sakuna: { subs: ['hotlines'], items: { Hotlines: ['View'] } } } };
    const added = setAction(before, sakuna, 'Relief & logistics', 'Declare opening stock', true);
    expect(added.tabs['sakuna']!.items['Relief & logistics']).toEqual(['View', 'Declare opening stock']);
    expect(added.tabs['sakuna']!.subs).toContain('relief-and-logistics');
    const removed = setAction(added, sakuna, 'Relief & logistics', 'View', false);
    expect(removed).toEqual(before);
    expect(before.tabs['sakuna']!.subs).toEqual(['hotlines']);
  });
  it('unticked again, View and the page stay', () => {
    const added = setAction(draft(), sakuna, 'Relief & logistics', 'Receive stock', true);
    const removed = setAction(added, sakuna, 'Relief & logistics', 'Receive stock', false);
    expect(removed.tabs['sakuna']).toEqual({ subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View'] } });
  });
  it('ticks what it only works with, and unticking that takes it off too', () => {
    const desk = setAction(draft(), sakuna, 'Evacuee monitoring', 'Register evacuees', true);
    expect(desk.tabs['sakuna']!.items['Evacuee monitoring']).toEqual(['View', 'View evacuee needs', 'Register evacuees']);
    const both = setAction(desk, sakuna, 'Evacuee monitoring', 'Manage evacuation', true),
      without = setAction(both, sakuna, 'Evacuee monitoring', 'View evacuee needs', false);
    expect(without.tabs['sakuna']!.items['Evacuee monitoring']).toEqual(['View']);
    expect(setAction(both, sakuna, 'Evacuee monitoring', 'Register evacuees', false).tabs['sakuna']!.items['Evacuee monitoring']).toEqual([
      'View',
      'View evacuee needs',
      'Manage evacuation',
    ]);
  });
  it('a document ticked first opens the page that lists the documents, and no other document', () => {
    const saved: GrantDraft = { scope: 'lgu', tabs: { dokyu: { subs: ['request-queue'], items: { Residency: ['View'] } } } };
    expect(setAction({ scope: 'lgu', tabs: {} }, dokyu, 'Cedula', 'Process', true, saved).tabs).toEqual({
      dokyu: { subs: ['request-queue'], items: { Cedula: ['View', 'Process'] } },
    });
    const fees: GrantDraft = { scope: 'lgu', tabs: { dokyu: { subs: ['fees'], items: {} } } };
    expect(setAction(fees, dokyu, 'Cedula', 'View', true).tabs['dokyu']!.subs).toEqual(['fees']);
  });
  it('for several documents at once, and View off takes a document off', () => {
    const start: GrantDraft = { scope: 'lgu', tabs: { dokyu: { subs: ['request-queue'], items: { Cedula: ['View', 'Approve'] } } } },
      both = setActions(start, dokyu, ['Cedula', 'Residency'], 'Release', true);
    expect(both.tabs['dokyu']!.items).toEqual({ Cedula: ['View', 'Approve', 'Release'], Residency: ['View', 'Release'] });
    expect(setActions(both, dokyu, ['Cedula', 'Residency'], 'View', false).tabs['dokyu']!.items).toEqual({});
  });
  it('unknown names change nothing', () => {
    const before = draft();
    expect(setAction(before, sakuna, 'Relief & logistics', 'Invented', true)).toEqual(before);
    expect(setAction(before, sakuna, 'Relief & logistics', 'Check in', true)).toEqual(before);
    expect(setAction(before, sakuna, 'Invented', 'View', true)).toEqual(before);
    expect(setPage(before, sakuna, 'invented', true)).toEqual(before);
    expect(setPage(before, sakuna, 'synthetic-arrival', true)).toEqual(before);
    expect(setPage(before, dokyu, 'request-queue', false)).toEqual(before);
  });
});

describe('a whole section', () => {
  it('goes with everything in it, named in the review, and is put back as it was', () => {
    const before = draft();
    before.tabs['sakuna']!.items['Relief & logistics'] = ['View', 'Receive stock', 'Declare opening stock'];
    before.tabs['other-extension'] = { subs: ['kept'], items: { Kept: ['View'] } };
    const original = structuredClone(before),
      after = setSection(before, sakuna, null, before);
    expect(after.tabs).toEqual({ 'other-extension': before.tabs['other-extension'] });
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
    expect(setSection(after, sakuna, before.tabs['sakuna']!, before)).toEqual({
      scope: 'lgu',
      tabs: { 'other-extension': before.tabs['other-extension'], sakuna: before.tabs['sakuna'] },
    });
    expect(before).toEqual(original);
  });
});

/** Someone's Sakuna pages, each with what they may do there beside View. */
const pages = (items: Record<string, string[]>): GrantDraft => {
  const slug: Record<string, string> = { 'Relief & logistics': 'relief-and-logistics', 'Damage & needs': 'damage-and-needs' };
  return {
    scope: 'lgu',
    tabs: {
      sakuna: {
        subs: Object.keys(items).map((i) => slug[i]!),
        items: Object.fromEntries(Object.entries(items).map(([i, a]) => [i, ['View', ...a]])),
      },
    },
  };
};
const same = (a: GrantDraft, b: GrantDraft) => expect(permissionDiff(a, b)).toEqual({ added: [], removed: [] });

describe('one line of a review, taken off or given back', () => {
  const role = pages({ 'Relief & logistics': ['Release relief', 'Receive stock'] });
  it('takes off what is extra: a whole page, or only the action on a page the role has', () => {
    const now = pages({
        'Relief & logistics': ['Release relief', 'Receive stock', 'Approve relief'],
        'Damage & needs': ['Edit assessment'],
      }),
      extra = accessParts(sections, permissionDiff(role, now).added);
    expect(extra).toHaveLength(2);
    same(
      extra.reduce((d, part) => withPart(d, part, false, now), now),
      role,
    );
    const page = extra.find((p) => p.slugs.includes('damage-and-needs'))!;
    same(withPart(now, page, false, now), pages({ 'Relief & logistics': ['Release relief', 'Receive stock', 'Approve relief'] }));
  });
  it('gives back what the role gives and they don’t have: an action, a page with its actions, and documents', () => {
    const now: GrantDraft = { scope: 'lgu', tabs: { dokyu: { subs: ['request-queue'], items: { Cedula: ['View'] } } } },
      wanted: GrantDraft = {
        scope: 'lgu',
        tabs: { ...role.tabs, dokyu: { subs: ['request-queue'], items: { Cedula: ['View', 'Process'], Residency: ['View'] } } },
      },
      gone = accessParts(sections, permissionDiff(wanted, now).removed);
    same(
      gone.reduce((d, part) => withPart(d, part, true, now), now),
      wanted,
    );
  });
});

describe('someone else saved first', () => {
  const base = pages({ 'Relief & logistics': ['Release relief'] });
  it('puts one’s own ticks on top of theirs, and leaves theirs as they are', () => {
    const mine = pages({ 'Relief & logistics': ['Release relief', 'Approve relief'] }),
      latest: GrantDraft = {
        scope: ['Tawad'],
        tabs: { ...base.tabs, payments: { subs: ['transactions'], items: { Transactions: ['View'] } } },
      },
      merged = rebased(latest, base, mine, sections);
    expect(merged.scope).toEqual(['Tawad']);
    expect(permissionDiff(latest, merged)).toEqual({ added: ['act:sakuna:Relief & logistics:Approve relief'], removed: [] });
  });
  it('a page they took off comes back with the action ticked on it; a page unticked here goes with what they added on it', () => {
    const latest = pages({ 'Damage & needs': ['Edit assessment'] }),
      mine = pages({ 'Relief & logistics': ['Release relief', 'Approve relief'] });
    same(rebased(latest, base, mine, sections), pages({ 'Relief & logistics': ['Approve relief'], 'Damage & needs': ['Edit assessment'] }));
    const added = pages({ 'Relief & logistics': ['Release relief', 'Approve relief'], 'Damage & needs': [] });
    same(rebased(added, base, { scope: 'lgu', tabs: {} }, sections), pages({ 'Damage & needs': [] }));
  });
  it('the same change made by both is no change any more', () => {
    const both = pages({ 'Relief & logistics': ['Release relief', 'Approve relief'] });
    same(rebased(both, base, both, sections), both);
    same(rebased({ scope: 'lgu', tabs: {} }, base, { scope: 'lgu', tabs: {} }, sections), { scope: 'lgu', tabs: {} });
  });
});

describe('with only one of Grant and Revoke', () => {
  const saved = pages({ 'Relief & logistics': ['Release relief'] }),
    more = pages({ 'Relief & logistics': ['Release relief', 'Approve relief'] }),
    less = pages({ 'Relief & logistics': [] });
  it('Grant only: gives and takes its own wrong tick back, nothing that is saved', () => {
    const may = { give: true, take: false };
    expect(staysWithin(saved, saved, more, may)).toBe(true);
    expect(staysWithin(saved, more, saved, may)).toBe(true);
    expect(staysWithin(saved, saved, less, may)).toBe(false);
  });
  it('Revoke only: the other way round; both of them: everything; neither: nothing', () => {
    expect(staysWithin(saved, saved, less, { give: false, take: true })).toBe(true);
    expect(staysWithin(saved, saved, more, { give: false, take: true })).toBe(false);
    expect(staysWithin(saved, saved, less, { give: true, take: true })).toBe(true);
    expect(staysWithin(saved, saved, more, { give: false, take: false })).toBe(false);
  });
});
