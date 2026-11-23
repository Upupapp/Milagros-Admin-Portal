import { TestBed } from '@angular/core/testing';
import { StaffCreateApi } from './staff-create-api';
import { AdminPermissionsApi } from './admin-permissions-api';
import { ApiClient } from './api-client';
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
