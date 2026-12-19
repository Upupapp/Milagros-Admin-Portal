import { TestBed } from '@angular/core/testing';
import { APPLY_ROLE_LABELS, StaffCreateApi, barangaysWithRole, postApplyRole, refusedUnknownKey } from './staff-create-api';
import { AdminPermissionsApi } from './admin-permissions-api';
import { ApiClient, ApiError, describeError } from './api-client';
import type { Person } from './access';
const body = { name: 'Synthetic staff', email: 'staff@example.test', role_title: 'Manager label', scope: [] };
describe('staff existence lookup', () => {
  it('follows later pages and reads canonical identity without a create', async () => {
    const permissions = {
        users: vi
          .fn()
          .mockResolvedValueOnce({ items: [], next_cursor: 'next' })
          .mockResolvedValueOnce({ items: [{ id: 'u', person_id: 'p', name: body.name, email: body.email }], next_cursor: null }),
        user: vi.fn(async () => ({ id: 'u', person_id: 'p', name: body.name, email: body.email })),
      },
      client = { post: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        { provide: AdminPermissionsApi, useValue: permissions },
        { provide: ApiClient, useValue: client },
      ],
    });
    const result = await TestBed.inject(StaffCreateApi).lookup(body);
    expect(result.pages).toBe(2);
    expect(result.account?.person_id).toBe('p');
    expect(permissions.user).toHaveBeenCalledWith('p', undefined);
    expect(client.post).not.toHaveBeenCalled();
  });
  it('reports bounded incomplete lookup rather than staff absence', async () => {
    let n = 0;
    const permissions = { users: vi.fn(async () => ({ items: [], next_cursor: 'page' + ++n })), user: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        { provide: AdminPermissionsApi, useValue: permissions },
        { provide: ApiClient, useValue: { post: vi.fn() } },
      ],
    });
    const result = await TestBed.inject(StaffCreateApi).lookup(body);
    expect(result).toEqual({ account: null, pages: 10, complete: false });
    expect(permissions.users).toHaveBeenCalledTimes(10);
  });
});

describe('apply-role with the barangays in the same write (backend 1f26626, 19 Dec 2026)', () => {
  const path = '/staff/users/u%201/apply-role';
  const saved = (scope: string[] | 'lgu') => ({ id: 'u 1', person_id: 'p1', scope, version: 2 });
  // An older server with a strict body: zod `unrecognized_keys` at the root, as its error handler puts it in details[].
  const strict = () =>
    new ApiError(400, 'VALIDATION_FAILED', 'Remove the unknown field "barangays"', [
      { path: '', message: 'Unrecognized key: "barangays"', params: { keys: ['barangays'] } },
    ]);
  // This server: a whole-LGU role or an unknown barangay, named as the barangays field.
  const onField = () =>
    new ApiError(400, 'VALIDATION_FAILED', 'x', [
      { path: '/barangays', message: 'Synthetic role covers the whole LGU, so it takes no barangays.', field: 'barangays' },
    ]);

  it('sends the barangays with the role, once, when this server takes them', async () => {
    const client = { post: vi.fn(async () => saved(['Synthetic barangay'])) };
    const r = await postApplyRole(client as unknown as ApiClient, 'u 1', 'synthetic-brgy-role', 1, ['b1']);
    expect(client.post).toHaveBeenCalledExactlyOnceWith(path, { role_key: 'synthetic-brgy-role', barangays: ['b1'], expected_version: 1 });
    expect(r.scope).toEqual(['Synthetic barangay']);
  });

  it('sends the same body as before when there are no barangays to send', async () => {
    const client = { post: vi.fn(async () => saved([])) };
    await postApplyRole(client as unknown as ApiClient, 'u 1', 'synthetic-brgy-role', 1, []);
    await postApplyRole(client as unknown as ApiClient, 'u 1', 'synthetic-brgy-role', 1);
    expect(client.post.mock.calls).toEqual([
      [path, { role_key: 'synthetic-brgy-role', expected_version: 1 }],
      [path, { role_key: 'synthetic-brgy-role', expected_version: 1 }],
    ]);
  });

  it('asks again without them when an older server refuses the field as unknown (nothing was saved)', async () => {
    const client = { post: vi.fn().mockRejectedValueOnce(strict()).mockResolvedValueOnce(saved([])) };
    const r = await postApplyRole(client as unknown as ApiClient, 'u 1', 'synthetic-brgy-role', 1, ['b1']);
    expect(client.post).toHaveBeenCalledTimes(2);
    expect(client.post.mock.calls[1]).toEqual([path, { role_key: 'synthetic-brgy-role', expected_version: 1 }]);
    // The caller sees the scope the older server kept, so it saves the barangays on their own as before.
    expect(r.scope).toEqual([]);
  });

  it('shows a refusal of the barangays on the Barangays field and does not ask again', async () => {
    const client = { post: vi.fn().mockRejectedValue(onField()) };
    const e = await postApplyRole(client as unknown as ApiClient, 'u 1', 'synthetic-brgy-role', 1, ['b1']).catch((x: unknown) => x);
    expect(client.post).toHaveBeenCalledTimes(1);
    expect(refusedUnknownKey(e, 'barangays')).toBe(false);
    expect(describeError(e, APPLY_ROLE_LABELS)).toBe(
      'Some details need fixing. Barangays: synthetic role covers the whole LGU, so it takes no barangays.',
    );
    // Any other refusal is passed on as it is.
    const other = { post: vi.fn().mockRejectedValue(new ApiError(403, 'NO_ACCESS', 'No access to Permissions')) };
    await expect(postApplyRole(other as unknown as ApiClient, 'u 1', 'r', 1, ['b1'])).rejects.toMatchObject({ code: 'NO_ACCESS' });
    expect(other.post).toHaveBeenCalledTimes(1);
  });

  it('reads an unknown-field refusal from details, for zod and ajv alike, never from the message', () => {
    expect(refusedUnknownKey(strict(), 'barangays')).toBe(true);
    const ajv = new ApiError(400, 'VALIDATION_FAILED', '', [{ path: '', message: 'm', params: { additionalProperty: 'barangays' } }]);
    expect(refusedUnknownKey(ajv, 'barangays')).toBe(true);
    expect(refusedUnknownKey(new ApiError(400, 'VALIDATION_FAILED', 'Remove the unknown field "barangays"'), 'barangays')).toBe(false);
    expect(refusedUnknownKey(strict(), 'scope')).toBe(false);
  });

  it('sends barangays only for a barangay role, when some were chosen, by someone who may open Permissions', () => {
    const me = (subs: string[]): Person => ({
      id: 'synthetic-admin',
      name: 'Synthetic admin',
      role: 'Descriptive title',
      superAdmin: false,
      scope: 'lgu',
      tabs: { access: { subs, items: {} } },
    });
    const withPermissions = me(['admin-users', 'roles', 'permissions']);
    expect(barangaysWithRole(withPermissions, 'barangay', ['b1', 'b2'])).toEqual(['b1', 'b2']);
    expect(barangaysWithRole(withPermissions, 'lgu', ['b1'])).toBeUndefined();
    expect(barangaysWithRole(withPermissions, undefined, ['b1'])).toBeUndefined();
    expect(barangaysWithRole(withPermissions, 'barangay', [])).toBeUndefined();
    expect(barangaysWithRole(withPermissions, 'barangay', 'lgu')).toBeUndefined();
    expect(barangaysWithRole(me(['admin-users', 'roles']), 'barangay', ['b1'])).toBeUndefined();
  });

  it('StaffCreateApi.applyRole passes the barangays on', async () => {
    const client = { post: vi.fn(async () => saved(['Synthetic barangay'])) };
    TestBed.configureTestingModule({
      providers: [
        { provide: AdminPermissionsApi, useValue: {} },
        { provide: ApiClient, useValue: client },
      ],
    });
    await TestBed.inject(StaffCreateApi).applyRole('u 1', 'synthetic-brgy-role', 3, ['b1']);
    expect(client.post).toHaveBeenCalledExactlyOnceWith(path, { role_key: 'synthetic-brgy-role', barangays: ['b1'], expected_version: 3 });
  });
});
