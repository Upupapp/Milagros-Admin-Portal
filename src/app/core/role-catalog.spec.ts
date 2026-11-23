import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AccessService, can } from './access';
import { TAB_ITEMS } from './nav';
import { ServiceStore } from './service-store';
import { blankService } from './service-def';

describe('role defaults and explicitly assigned custom services', () => {
  let catalog: typeof TAB_ITEMS;
  beforeEach(() => {
    catalog = structuredClone(TAB_ITEMS);
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });
  afterEach(() => {
    // Runs even when an assertion fails: no custom item leaks to another suite.
    for (const key of Object.keys(TAB_ITEMS)) delete TAB_ITEMS[key];
    Object.assign(TAB_ITEMS, catalog);
    localStorage.clear();
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });
  it('keeps custom services explicit when roles were imported before publication', async () => {
    const { roleByKey } = await import('./roles');
    const role = roleByKey('mayor')!;
    const access = TestBed.inject(AccessService),
      store = TestBed.inject(ServiceStore);
    const person = access.all().find((p) => !p.superAdmin)!;
    access.applyRole(person.id, role);
    const def = {
      ...blankService('tulong', 'sa', 'Synthetic'),
      key: 'qa_later_program',
      name: 'QA later program',
      status: 'Published' as const,
      staff: [{ personId: person.id, actions: ['Process'] }],
    };
    store.save(def);
    expect(can(access.person(person.id)!, 'tulong', def.name, 'View')).toBe(false);
    store.save(def, { grant: true });
    expect(can(access.person(person.id)!, 'tulong', def.name, 'Process')).toBe(true);
    expect(can(access.person(person.id)!, 'tulong', def.name, 'Approve')).toBe(false);
    store.remove(def.key);
    expect(can(access.person(person.id)!, 'tulong', def.name, 'Process')).toBe(false);
    access.applyRole(person.id, role);
    expect(can(access.person(person.id)!, 'tulong', def.name, 'View')).toBe(false);
  });
  it('does not capture a published program during lazy role import or resurrect it after removal', async () => {
    const access = TestBed.inject(AccessService),
      store = TestBed.inject(ServiceStore);
    const person = access.all().find((p) => !p.superAdmin)!;
    const def = {
      ...blankService('tulong', 'sa', 'Synthetic'),
      key: 'qa_role_program',
      name: 'QA synthetic role program',
      status: 'Published' as const,
      staff: [{ personId: person.id, actions: ['Process'] }],
    };
    store.save(def, { grant: true });
    expect(can(access.person(person.id)!, 'tulong', def.name, 'Process')).toBe(true);
    const { roleByKey } = await import('./roles');
    const role = roleByKey('mayor')!;
    access.applyRole(person.id, role);
    expect(can(access.person(person.id)!, 'tulong', def.name, 'View')).toBe(false);
    expect(can(access.person(person.id)!, 'tulong', 'Medical AICS', 'View')).toBe(true);
    expect(can(access.person(person.id)!, 'tulong', 'Medical AICS', 'Approve')).toBe(false);
    store.save({ ...def, name: 'QA renamed role program' }, { grant: true });
    expect(can(access.person(person.id)!, 'tulong', def.name, 'Process')).toBe(false);
    expect(can(access.person(person.id)!, 'tulong', 'QA renamed role program', 'Process')).toBe(true);
    store.setStatus(def.key, 'Archived', 'sa');
    // Archiving deliberately preserves assigned staff access, as ServiceStore specifies.
    expect(can(access.person(person.id)!, 'tulong', 'QA renamed role program', 'Process')).toBe(true);
    access.applyRole(person.id, role);
    expect(can(access.person(person.id)!, 'tulong', 'QA renamed role program', 'View')).toBe(false);
    store.remove(def.key);
    access.applyRole(person.id, role);
    expect(can(access.person(person.id)!, 'tulong', def.name, 'View')).toBe(false);
    expect(can(access.person(person.id)!, 'tulong', 'QA renamed role program', 'View')).toBe(false);
    expect(TAB_ITEMS['tulong'].flatMap((g) => g.items)).not.toContain('QA renamed role program');
  });
});
