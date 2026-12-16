import { reliefCatalogueShown } from './relief-catalogue-access';
import type { AccessService, Person } from './access';
import type { ApiConfig } from './api-config';

const person = (id: string, actions: string[], superAdmin = false) =>
  ({ id, superAdmin, tabs: { sakuna: { items: { 'Relief & logistics': actions } } } }) as unknown as Person;
const access = (me: Person, viewing: Person | null = null) =>
  ({ signedIn: () => me, current: () => viewing ?? me, viewingAs: () => viewing }) as unknown as AccessService;
const api = { mode: 'api', baseUrl: 'https://api.example.test' } as ApiConfig;

describe('Flow 3 walk (17 Dec 2026): the warehouses, items & cycles card', () => {
  it('shows to someone who can edit the catalogue, on their own account, on the live system', () => {
    expect(reliefCatalogueShown(access(person('p1', ['View', 'Manage relief catalogue'])), api)).toBe(true);
    expect(reliefCatalogueShown(access(person('sa', [], true)), api)).toBe(true);
  });
  it('stays hidden for View only, while viewing as someone else, and in the sample build', () => {
    expect(reliefCatalogueShown(access(person('p1', ['View'])), api)).toBe(false);
    expect(reliefCatalogueShown(access(person('sa', [], true), person('p2', ['Manage relief catalogue'])), api)).toBe(false);
    expect(reliefCatalogueShown(access(person('sa', [], true)), { mode: 'local', baseUrl: null } as unknown as ApiConfig)).toBe(false);
  });
});
