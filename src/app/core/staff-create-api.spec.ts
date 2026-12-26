import { TestBed } from '@angular/core/testing';
import {
  APPLY_ROLE_LABELS,
  StaffCreateApi,
  barangaysWithRole,
  emailProblem,
  plainName,
  postApplyRole,
  refusedUnknownKey,
  sameEmail,
  sameName,
} from './staff-create-api';
import { AdminPermissionsApi } from './admin-permissions-api';
import { ApiClient, ApiError, describeError } from './api-client';
import type { Person } from './access';

/** The api over a client whose GET is answered by `get`. */
function withClient(get: (path: string, opts?: { query?: Record<string, unknown> }) => Promise<unknown>) {
  const client = { get: vi.fn(get), post: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      { provide: AdminPermissionsApi, useValue: {} },
      { provide: ApiClient, useValue: client },
    ],
  });
  return { client, api: TestBed.inject(StaffCreateApi) };
}

describe('everyone with a staff account (N3, N4, 26 Dec 2026)', () => {
  it('reads every page of the list and makes nothing', async () => {
    const { client, api } = withClient(async (_path, opts) =>
      opts?.query?.['cursor'] ? { items: [{ id: 'u2' }], next_cursor: null } : { items: [{ id: 'u1' }], next_cursor: 'next' },
    );
    expect((await api.everyone()).map((u) => u.id)).toEqual(['u1', 'u2']);
    expect(client.get.mock.calls.map(([path, opts]) => [path, opts?.query])).toEqual([
      ['/staff/users', { limit: 500, cursor: undefined }],
      ['/staff/users', { limit: 500, cursor: 'next' }],
    ]);
    expect(client.post).not.toHaveBeenCalled();
  });
  it('gives the whole list or an error, never a part of it', async () => {
    const { client, api } = withClient(async () => ({ items: [], next_cursor: 'again' }));
    await expect(api.everyone()).rejects.toMatchObject({ code: 'STAFF_LIST_LIMIT' });
    expect(client.get).toHaveBeenCalledTimes(20);
  });
});

describe('whether a server makes sign-ins for new staff (N1, 26 Dec 2026)', () => {
  it.each([
    [{ provider: 'mock' }, true],
    [{ provider: 'firebase' }, false],
    [{ provider: 'none' }, false],
    // A newer server says so itself, whoever signs people in.
    [{ provider: 'firebase', staff_accounts: true }, true],
    [{ provider: 'mock', staff_accounts: false }, false],
    [{ provider: 'something newer' }, null],
    [undefined, null],
  ])('%j: %s', async (said, makes) => {
    const { client, api } = withClient(async () => said);
    expect(await api.makesSignIns()).toBe(makes);
    expect(client.get).toHaveBeenCalledWith('/auth/methods', { anonymous: true, signal: undefined });
  });
  it('without an answer it is unknown, and no error', async () => {
    const { api } = withClient(() => Promise.reject(new ApiError(0, 'NETWORK', 'Network error')));
    expect(await api.makesSignIns()).toBeNull();
  });
});

describe('a name and an email as the server takes them (N14, N25, 26 Dec 2026)', () => {
  it.each(['staff@milagros.gov.ph', 'a.b-c_d+e@x.co', "o'brien@milagros.gov.ph", ''])('takes %s', (email) =>
    expect(emailProblem(email)).toBe(''),
  );
  it.each([
    ['ni\u00f1o@milagros.gov.ph', "An email can't have “ñ”."],
    ['two words@milagros.gov.ph', "An email can't have a space."],
    ['a..b@milagros.gov.ph', "An email can't have two dots together."],
    ['.a@milagros.gov.ph', 'It needs a name, @ and a domain, like name@milagros.gov.ph.'],
    ['a.@milagros.gov.ph', 'It needs a name, @ and a domain, like name@milagros.gov.ph.'],
    ['a@milagros.p', 'It needs a name, @ and a domain, like name@milagros.gov.ph.'],
    ['a@milagros', 'It needs a name, @ and a domain, like name@milagros.gov.ph.'],
    ['milagros.gov.ph', 'It needs a name, @ and a domain, like name@milagros.gov.ph.'],
  ])('says what is wrong with %s', (email, words) => expect(emailProblem(email)).toBe(words));
  it('tells no capitals and no extra spaces apart', () => {
    expect(plainName('  MDRRMO   Staff 3 ')).toBe('MDRRMO Staff 3');
    expect(sameName('mdrrmo staff 3', ' MDRRMO  Staff 3')).toBe(true);
    expect(sameName('MDRRMO Staff 3', 'MDRRMO Staff 4')).toBe(false);
    expect(sameEmail('Staff@Milagros.gov.ph', ' staff@milagros.gov.ph ')).toBe(true);
    expect(sameEmail(null, 'staff@milagros.gov.ph')).toBe(false);
    expect(sameEmail('', '')).toBe(false);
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
      'Some details need fixing. Barangays: Synthetic role covers the whole LGU, so it takes no barangays.',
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
