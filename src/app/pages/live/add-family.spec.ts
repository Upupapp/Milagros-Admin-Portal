import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { RegistryApi } from '../../core/registry-api';
import { ResidentsApi } from '../../core/residents-api';
import { AddFamily } from './add-family';

const staff = (actions: string[]): Person =>
  ({
    id: 'staff',
    name: 'Sample staff',
    role: 'Staff',
    superAdmin: false,
    scope: ['Bacolod'],
    tabs: { residents: { subs: ['households', 'resident-registry'], items: { Households: actions } } },
  }) as Person;

function open(actions = ['View', 'Edit']) {
  const registry = { addResident: vi.fn(async (_: unknown) => ({ id: 'account' })) },
    residents = {
      resident: vi.fn(async () => ({ householdId: 'household' })),
      addMember: vi.fn(async (_id: string, _b: unknown) => ({})),
      household: vi.fn(async () => ({ families: [{ id: 'family' }] })),
    };
  TestBed.configureTestingModule({
    imports: [AddFamily],
    providers: [
      { provide: AccessService, useValue: { current: signal(staff(actions)), mode: 'api' } },
      { provide: RegistryApi, useValue: registry },
      { provide: ResidentsApi, useValue: residents },
    ],
  });
  const f = TestBed.createComponent(AddFamily);
  f.componentRef.setInput('searched', 'sample');
  f.detectChanges();
  const page = f.componentInstance,
    done: string[] = [];
  page.added$.subscribe((id) => done.push(id));
  return { f, page, registry, residents, done, el: f.nativeElement as HTMLElement };
}

describe('Add family from the check-in page (Kim, 16 Dec 2026)', () => {
  it('starts with the name searched and the only barangay, and names what is missing', async () => {
    const { page, registry } = open();
    expect(page.head().last).toBe('Sample');
    expect(page.barangay()).toBe('Bacolod');
    await page.save();
    // Test matrix D10.5: sex is asked too, so the person counts in the profiling sheet's age columns.
    expect(page.problem()).toBe('Family head: fill in First name, Date of birth, Sex.');
    expect(registry.addResident).not.toHaveBeenCalled();
  });

  it('goes on from what is saved when one person is refused: nobody is added twice', async () => {
    const { page, registry, residents, done } = open();
    page.setHead({ first: 'Juan', born: '1950-01-02', sex: 'Male' });
    page.addOther();
    page.setOther(0, { first: 'Ana', born: '2000-01-02' });
    await page.save();
    expect(page.problem()).toBe('Person 2: fill in Sex, To the head, or remove them.');
    page.setOther(0, { sex: 'Female' });
    page.setOther(0, { relation: 'Child' });
    page.addOther();
    page.setOther(1, { first: 'Ben', born: '2010-01-02', sex: 'Male', relation: 'Child' });
    // Ben is saved but the answer is lost: the second try is told so, and goes on.
    residents.addMember
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'))
      .mockRejectedValueOnce(new ApiError(409, 'MEMBER_EXISTS', 'already listed'));
    await page.save();
    expect(page.problem()).toContain('Ben Sample wasn’t added');
    expect(done).toEqual([]);
    await page.save();
    expect(registry.addResident).toHaveBeenCalledTimes(1);
    expect(registry.addResident.mock.calls[0][0]).toMatchObject({
      firstName: 'Juan',
      lastName: 'Sample',
      sex: 'Male',
      classes: ['Senior Citizen'],
    });
    expect(residents.addMember.mock.calls.map((c) => (c[1] as { sex: string }).sex)).toEqual(['Female', 'Male', 'Male']);
    expect(residents.addMember.mock.calls.map((c) => (c[1] as { full_name: string }).full_name)).toEqual([
      'Ana Sample',
      'Ben Sample',
      'Ben Sample',
    ]);
    expect(done).toEqual(['family']);
  });

  it('when the head’s save gets no answer, says to search before adding again', async () => {
    const { page, registry } = open();
    page.setHead({ first: 'Juan', born: '1990-01-02', sex: 'Male' });
    registry.addResident.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await page.save();
    expect(page.problem()).toContain('search for them before adding them again');
  });

  it('without Edit on Households it adds the head only, and says who adds the others', () => {
    const { el } = open(['View']);
    expect(el.textContent).not.toContain('Others with them');
    expect(el.textContent).toContain('Your access adds the family head only.');
  });
});
