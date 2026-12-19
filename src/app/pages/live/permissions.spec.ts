import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { AdminPermissionsApi, PermissionCatalog, PermissionUserDetail, SavePermissionGrants } from '../../core/admin-permissions-api';
import { LivePermissionsPage } from './permissions';

const admin = (actions = ['View', 'Grant', 'Revoke']): Person => ({
  id: 'admin-person',
  name: 'Administrator',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { access: { subs: ['permissions', 'admin-users'], items: { Permissions: actions, 'Admin users': ['View'] } } },
});
function target(id = 'target-user', personId = 'target-person', version = 4): PermissionUserDetail {
  return {
    id,
    person_id: personId,
    name: 'Target staff',
    email: null,
    role: 'Staff',
    role_key: null,
    super_admin: false,
    scope: ['A'],
    tab_count: 1,
    disabled_at: null,
    demo: false,
    version,
    person: {
      id: personId,
      name: 'Target staff',
      role: 'Staff',
      superAdmin: false,
      scope: ['A'],
      tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View'] } } },
    },
  };
}
function catalog(grant = true, revoke = true): PermissionCatalog {
  return {
    schema_version: 1,
    server_time: '2026-10-17T12:00:00Z',
    capabilities: { grant, revoke },
    barangays: [
      { id: 'a-id', name: 'A' },
      { id: 'b-id', name: 'B' },
    ],
    tabs: [
      {
        key: 'sakuna',
        label: 'Sakuna',
        cluster: 'Services',
        lgu_only: false,
        subs: [{ slug: 'relief-and-logistics', label: 'Relief & logistics' }],
        actions: ['View', 'Receive stock', 'Declare opening stock'],
        item_groups: [],
      },
    ],
  };
}
async function setup(grant = true, revoke = true) {
  const current = signal(admin()),
    signedIn = signal(admin()),
    viewingAs = signal<string | null>(null),
    update = vi.fn();
  const value = catalog(grant, revoke),
    api = {
      catalog: vi.fn().mockResolvedValue(value),
      users: vi.fn().mockResolvedValue({ items: [target()], next_cursor: null }),
      user: vi.fn().mockImplementation(async (id: string) => target(id)),
      save: vi.fn(),
    };
  TestBed.configureTestingModule({
    imports: [LivePermissionsPage],
    providers: [
      { provide: AccessService, useValue: { current, signedIn, viewingAs, update } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
      { provide: AdminPermissionsApi, useValue: api },
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
    ],
  }).overrideComponent(LivePermissionsPage, { set: { template: '', imports: [] } });
  const fixture = TestBed.createComponent(LivePermissionsPage);
  fixture.detectChanges();
  await fixture.whenStable();
  await vi.waitFor(() => expect(fixture.componentInstance.busy()).toBe(false));
  const page = fixture.componentInstance;
  await page.select('target-user');
  expect(page.target()?.id).toBe('target-user');
  return { fixture, page, api, current, signedIn, viewingAs, update, value };
}
function addOpening(page: LivePermissionsPage) {
  page.toggleAction(page.catalog()!.tabs[0]!, 'Relief & logistics', 'Declare opening stock');
}
function saved(body: SavePermissionGrants, version = 5): PermissionUserDetail {
  const user = target('target-user', 'target-person', version);
  user.scope = structuredClone(body.scope);
  user.person.scope = structuredClone(body.scope);
  user.person.tabs = structuredClone(body.tabs);
  return user;
}

describe('normal persisted permissions editor', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  it('reviews other catalog functions without changing the loaded target, version or unsaved grants', async () => {
    const { page, fixture, api } = await setup();
    addOpening(page);
    page.catalog.update((c) => ({
      ...c!,
      tabs: [
        ...c!.tabs,
        {
          key: 'access',
          label: 'Access control',
          cluster: 'Administration',
          lgu_only: true,
          subs: [{ slug: 'permissions', label: 'Permissions' }],
          actions: ['View', 'Grant', 'Revoke'],
          item_groups: [],
        },
      ],
    }));
    const loaded = structuredClone(page.target()),
      draft = structuredClone(page.draft());
    page.reviewTab('access');
    fixture.detectChanges();
    expect(page.selectedTab()).toBe('access');
    expect(page.target()).toEqual(loaded);
    expect(page.draft()).toEqual(draft);
    page.reviewTab('sakuna');
    fixture.detectChanges();
    expect(page.selectedTab()).toBe('sakuna');
    expect(page.target()?.version).toBe(4);
    expect(page.dirty()).toBe(true);
    page.reviewTab('unregistered');
    fixture.detectChanges();
    expect(page.selectedTab()).toBe('sakuna');
    expect(page.draft()).toEqual(draft);
    expect(api.save).not.toHaveBeenCalled();
  });

  it('edits only a separate draft until an explicit full-tree, scoped and versioned save', async () => {
    const { page, api, update } = await setup();
    const baseline = structuredClone(page.target());
    addOpening(page);
    page.toggleBarangay('b-id', 'B');
    expect(api.save).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(page.target()).toEqual(baseline);
    api.save.mockImplementation(async (_id: string, body: SavePermissionGrants) => saved(body));
    api.user.mockImplementation(async () => saved(api.save.mock.calls[0][1], 6));
    await page.save();
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0]).toEqual([
      'target-user',
      {
        scope: ['A', 'B'],
        tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View', 'Declare opening stock'] } } },
        expected_version: 4,
      },
    ]);
    expect(api.save.mock.calls[0][1]).not.toHaveProperty('client_uuid');
    expect(page.target()?.version).toBe(6);
    expect(page.savedVersion()).toBe(5);
    expect(page.requiresReadback()).toBe(false);
    expect(page.notice()).toContain('Access saved and checked');
    // B26: access is read again every 5 minutes and when they come back to the portal's tab (AccessService.refresh).
    expect(page.notice()).toBe(
      'Access saved and checked. They see the change within 5 minutes, or as soon as they come back to the portal.',
    );
    expect(update).not.toHaveBeenCalled();
    expect(page.pending()).toBeNull();
  });

  it('retains a conflicting draft without automatic retry, merge or adoption', async () => {
    const { page, api } = await setup();
    addOpening(page);
    const proposed = structuredClone(page.draft());
    api.save.mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'Changed'));
    await page.save();
    expect(page.conflict()).toBe(true);
    expect(page.draft()).toEqual(proposed);
    expect(page.target()?.version).toBe(4);
    await page.save();
    expect(api.save).toHaveBeenCalledTimes(1);
    api.user.mockResolvedValue(target('target-user', 'target-person', 7));
    await page.compare();
    expect(page.latest()?.version).toBe(7);
    expect(page.target()?.version).toBe(4);
    expect(page.draft()).toEqual(proposed);
    expect(page.comparison().added).toContain('act:sakuna:Relief & logistics:Declare opening stock');
    expect(page.comparison().removed).toEqual([]);
    page.adopt();
    expect(page.target()?.version).toBe(7);
    expect(page.conflict()).toBe(false);
    expect(page.dirty()).toBe(false);
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it('persists network uncertainty across remount and allows only explicit GET reconciliation', async () => {
    const { page, fixture, api } = await setup();
    addOpening(page);
    api.save.mockRejectedValue(new ApiError(0, 'NETWORK', 'Unavailable'));
    await page.save();
    const pending = structuredClone(page.pending());
    expect(pending).not.toBeNull();
    fixture.destroy();
    const reloaded = TestBed.createComponent(LivePermissionsPage);
    reloaded.detectChanges();
    await reloaded.whenStable();
    await vi.waitFor(() => expect(reloaded.componentInstance.busy()).toBe(false));
    const restored = reloaded.componentInstance;
    expect(restored.pending()).toEqual(pending);
    expect(restored.draft()).toEqual({ scope: pending!.body.scope, tabs: pending!.body.tabs });
    await restored.save();
    expect(api.save).toHaveBeenCalledTimes(1);
    const reads = api.user.mock.calls.length;
    await restored.compare();
    expect(api.user.mock.calls.length).toBe(reads + 1);
    expect(restored.pending()).toEqual(pending);
    restored.adopt();
    expect(restored.pending()).toBeNull();
    expect(api.save).toHaveBeenCalledTimes(1);
    reloaded.destroy();
  });

  it('takes off a whole section the portal no longer lists by itself, names it, and saves only with Save (owner, 18 Dec 2026)', async () => {
    const { page, api } = await setup();
    const user = target();
    user.person.tabs['newer-tab'] = { subs: ['newer-sub'], items: { 'Newer item': ['Newer action'] } };
    api.user.mockResolvedValue(user);
    await page.select('target-user');
    expect(page.unknowns()).toEqual([]);
    expect(page.draft().tabs['newer-tab']).toBeUndefined();
    expect(page.gone()).toEqual(['newer-tab (a whole tab)']);
    expect(page.removedLines().some((l) => l.endsWith('(no longer in the portal)'))).toBe(true);
    expect(api.save).not.toHaveBeenCalled();
  });

  it('names saved access the list no longer has in words and takes it off by itself, once, until Save (owner, 18 Dec 2026)', async () => {
    const { page, api } = await setup();
    const user = target();
    const tab = page.catalog()!.tabs[0]!;
    user.person.tabs[tab.key] = { ...(user.person.tabs[tab.key] ?? { subs: [], items: {} }) };
    user.person.tabs[tab.key].items = { ...user.person.tabs[tab.key].items, 'SYNTHETIC removed program': ['View', 'Process'] };
    api.user.mockResolvedValue(user);
    await page.select('target-user');
    expect(page.gone().some((g) => g === page.label(tab.label) + ' › SYNTHETIC removed program')).toBe(true);
    expect(page.gone().join(' ')).not.toContain('item:');
    expect(page.unknowns()).toEqual([]);
    expect(page.draft().tabs[tab.key]?.items['SYNTHETIC removed program']).toBeUndefined();
    // One line for the program, not one per action.
    expect(page.removedLines().filter((l) => l.includes('SYNTHETIC removed program'))).toEqual([
      page.label(tab.label) + ' › SYNTHETIC removed program (no longer in the portal)',
    ]);
    expect(page.saveAllowed()).toBe(true);
    expect(api.save).not.toHaveBeenCalled();
  });

  it('Grant-only capability permits widening and blocks removals or mixed saves', async () => {
    const { page, api } = await setup(true, false);
    addOpening(page);
    expect(page.saveAllowed()).toBe(true);
    const widened = structuredClone(page.draft());
    page.toggleAction(page.catalog()!.tabs[0]!, 'Relief & logistics', 'View');
    expect(page.draft()).toEqual(widened);
    page.draft.update((d) => ({ ...d, scope: [] }));
    expect(page.saveAllowed()).toBe(false);
    await page.save();
    expect(api.save).not.toHaveBeenCalled();
  });

  it('Revoke-only capability permits narrowing and blocks widening or mixed saves', async () => {
    const { page, api } = await setup(false, true);
    page.scopeLGU(true);
    expect(page.draft().scope).toEqual(['A']);
    page.toggleBarangay('a-id', 'A');
    expect(page.draft().scope).toEqual([]);
    expect(page.saveAllowed()).toBe(true);
    const narrowed = structuredClone(page.draft());
    addOpening(page);
    expect(page.draft()).toEqual(narrowed);
    page.draft.update((d) => ({
      ...d,
      tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View', 'Declare opening stock'] } } },
    }));
    expect(page.saveAllowed()).toBe(false);
    await page.save();
    expect(api.save).not.toHaveBeenCalled();
  });

  it('locks protected self and Super Admin targets and blocks view-as writes', async () => {
    const { page, api, fixture, viewingAs } = await setup();
    api.user.mockResolvedValue(target('self-user', 'admin-person'));
    await page.select('self-user');
    expect(page.target()).toBeNull();
    expect(page.error()).not.toBe('');
    const superAdmin = target('super-user', 'super-person');
    superAdmin.super_admin = true;
    api.user.mockResolvedValue(superAdmin);
    await page.select('super-user');
    expect(page.target()).toBeNull();
    api.user.mockResolvedValue(target());
    viewingAs.set('other-person');
    fixture.detectChanges();
    await fixture.whenStable();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    await page.select('target-user');
    page.target.set(target());
    page.draft.set({
      scope: ['A'],
      tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View', 'Declare opening stock'] } } },
    });
    expect(page.saveAllowed()).toBe(false);
    await page.save();
    expect(api.save).not.toHaveBeenCalled();
  });

  it('ignores late write success after actor authority is revoked and retains the earlier pending marker', async () => {
    const { page, api, current, fixture } = await setup();
    addOpening(page);
    let finish!: (value: PermissionUserDetail) => void;
    api.save.mockImplementation(
      () =>
        new Promise<PermissionUserDetail>((resolve) => {
          finish = resolve;
        }),
    );
    const promise = page.save(),
      body = structuredClone(page.pending()!.body);
    current.set(admin([]));
    fixture.detectChanges();
    await fixture.whenStable();
    finish(saved(body));
    await promise;
    expect(page.target()).toBeNull();
    expect(page.catalog()).toBeNull();
    expect(page.savedVersion()).toBeNull();
    expect(Object.keys(sessionStorage)).toHaveLength(1);
  });

  it('does not clear a changed pending storage marker when a normal PUT response arrives', async () => {
    const { page, api } = await setup();
    addOpening(page);
    let finish!: (value: PermissionUserDetail) => void;
    api.save.mockImplementation(
      () =>
        new Promise<PermissionUserDetail>((resolve) => {
          finish = resolve;
        }),
    );
    const promise = page.save(),
      body = structuredClone(page.pending()!.body),
      key = Object.keys(sessionStorage)[0]!;
    const altered = sessionStorage.getItem(key)! + '\n';
    sessionStorage.setItem(key, altered);
    finish(saved(body));
    await promise;
    expect(page.storageError()).toBe(true);
    expect(page.pending()).not.toBeNull();
    expect(page.savedVersion()).toBeNull();
    expect(sessionStorage.getItem(key)).toBe(altered);
  });

  it('ignores a late old-target read after an actor reset and selection of another target', async () => {
    const { page, api, current, signedIn, fixture } = await setup();
    let finish!: (value: PermissionUserDetail) => void;
    api.user.mockImplementationOnce(
      () =>
        new Promise<PermissionUserDetail>((resolve) => {
          finish = resolve;
        }),
    );
    const oldRead = page.select('old-user');
    const nextAdmin = { ...admin(), id: 'next-admin-person' };
    current.set(nextAdmin);
    signedIn.set(nextAdmin);
    fixture.detectChanges();
    await fixture.whenStable();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    api.user.mockResolvedValue(target('new-user', 'new-person'));
    await page.select('new-user');
    finish(target('old-user', 'old-person'));
    await oldRead;
    expect(page.target()?.id).toBe('new-user');
    expect(page.target()?.person_id).toBe('new-person');
  });

  it('cannot replace the saved target or claim verified readback from a different account response', async () => {
    const { page, api } = await setup();
    addOpening(page);
    api.save.mockImplementation(async (_id: string, body: SavePermissionGrants) => saved(body));
    api.user.mockResolvedValue(target('different-user', 'different-person', 8));
    await page.save();
    expect(page.target()?.id).toBe('target-user');
    expect(page.target()?.person_id).toBe('target-person');
    expect(page.target()?.version).toBe(5);
    expect(page.savedVersion()).toBe(5);
    expect(page.requiresReadback()).toBe(true);
    expect(page.error()).not.toBe('');
    expect(page.notice()).not.toContain('Current access checked');
    expect(page.latest()).toBeNull();
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it('a save that went through but cannot be read back says it was saved, never that nothing was saved', async () => {
    const { page, api } = await setup();
    addOpening(page);
    api.save.mockImplementation(async (_id: string, body: SavePermissionGrants) => saved(body));
    api.user.mockRejectedValue(new ApiError(0, 'NETWORK', 'Unavailable'));
    await page.save();
    expect(api.save).toHaveBeenCalledTimes(1);
    // The panel shows its "saved, but couldn't be read back" text: a read-back problem, not a conflict.
    expect(page.requiresReadback()).toBe(true);
    expect(page.conflict()).toBe(false);
    expect(page.writing()).toBe(false);
    expect(page.savedVersion()).toBe(5);
    expect(page.error()).toContain('Saved, but their access could not be read back');
    expect(page.error()).not.toContain('nothing was saved');
  });

  it('does not offer a wrong-target nonpending comparison for adoption', async () => {
    const { page, api } = await setup();
    addOpening(page);
    const proposal = structuredClone(page.draft());
    api.user.mockResolvedValue(target('different-user', 'different-person', 8));
    await page.compare();
    expect(page.pending()).toBeNull();
    expect(page.latest()).toBeNull();
    expect(page.error()).not.toBe('');
    page.adopt();
    expect(page.target()?.id).toBe('target-user');
    expect(page.target()?.version).toBe(4);
    expect(page.draft()).toEqual(proposal);
    expect(api.save).not.toHaveBeenCalled();
  });
});
