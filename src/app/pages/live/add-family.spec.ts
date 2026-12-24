import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { RegistryApi } from '../../core/registry-api';
import { ResidentsApi } from '../../core/residents-api';
import { until } from '../../../testing/until';
import { AddFamily } from './add-family';

const staff = (actions: string[], scope = ['Bacolod']): Person =>
  ({
    id: 'staff',
    name: 'Sample staff',
    role: 'Staff',
    superAdmin: false,
    scope,
    tabs: { residents: { subs: ['households', 'resident-registry'], items: { Households: actions } } },
  }) as Person;

function open(actions = ['View', 'Edit'], scope?: string[], centre = '') {
  const registry = { addResident: vi.fn(async (_: unknown) => ({ id: 'account' })) },
    residents = {
      resident: vi.fn(async () => ({ householdId: 'household' })),
      addMember: vi.fn(async (_id: string, _b: unknown) => ({})),
      household: vi.fn(async () => ({ families: [{ id: 'family' }] })),
    };
  TestBed.configureTestingModule({
    imports: [AddFamily],
    providers: [
      { provide: AccessService, useValue: { current: signal(staff(actions, scope)), mode: 'api' } },
      { provide: RegistryApi, useValue: registry },
      { provide: ResidentsApi, useValue: residents },
    ],
  });
  const f = TestBed.createComponent(AddFamily);
  f.componentRef.setInput('searched', 'sample');
  if (centre) f.componentRef.setInput('barangay', centre);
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

  it('DR-40: asks the purok or sitio they came from, optional, and keeps it on the new household', async () => {
    const { page, registry, el } = open();
    const box = el.querySelector<HTMLInputElement>('input[name="af-purok"]')!;
    expect(box.closest('label')!.textContent).toContain('Purok or sitio');
    expect(box.getAttribute('aria-required')).toBeNull();
    expect(box.maxLength).toBe(100);
    page.setHead({ first: 'Juan', born: '1980-01-02', sex: 'Male' });
    page.purok.set('  Purok 3  ');
    await page.save();
    expect(registry.addResident.mock.calls[0][0]).toMatchObject({ barangay: 'Bacolod', purok: 'Purok 3' });
    TestBed.resetTestingModule();
    const none = open();
    none.page.setHead({ first: 'Ana', born: '1980-01-02', sex: 'Female' });
    await none.page.save();
    expect(none.registry.addResident.mock.calls[0][0]).toMatchObject({ purok: null });
  });

  it('when the head’s save gets no answer, says to search before adding again', async () => {
    const { page, registry } = open();
    page.setHead({ first: 'Juan', born: '1990-01-02', sex: 'Male' });
    registry.addResident.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await page.save();
    expect(page.problem()).toContain('search for them before adding them again');
  });

  it('FI-25: Barangay starts on the center’s when it is in the person’s scope, and a choice made stays', () => {
    const { f, page } = open(['View', 'Edit'], ['Bacolod', 'Tawad'], 'Tawad');
    expect(page.barangay()).toBe('Tawad');
    page.barangay.set('Bacolod');
    // The check-in page moves to another center: what was chosen here stays.
    f.componentRef.setInput('barangay', 'Bara');
    f.detectChanges();
    expect(page.barangay()).toBe('Bacolod');
  });

  it('FI-25: a center outside the person’s barangays leaves the choice to them', () => {
    expect(open(['View', 'Edit'], ['Bacolod', 'Tawad'], 'Bara').page.barangay()).toBe('');
  });

  it('FI-25: someone whose date of birth nobody knows is added without one; it is never made up', async () => {
    const { f, page, residents, done, el } = open();
    page.setHead({ first: 'Juan', born: '1950-01-02', sex: 'Male' });
    page.addOther();
    page.setOther(0, { first: 'Lolo', sex: 'Male', relation: 'Father' });
    await page.save();
    expect(page.problem()).toBe('Person 2: fill in Date of birth, or remove them.');
    page.setOther(0, { unknownBorn: true, born: '' });
    f.detectChanges();
    // A bound [name] goes to ngModel, not the element, so the date box is found inside the "Others" part.
    const born = () =>
      [...el.querySelectorAll('fieldset')]
        .find((s) => s.querySelector('legend')?.textContent?.includes('Others'))
        ?.querySelector<HTMLInputElement>('input[type="date"]');
    await until(
      () => !!born()?.disabled,
      () => f.detectChanges(),
    );
    // The date field drops its red star while "not known" is ticked.
    expect(born()!.parentElement!.querySelector('.req-mark')).toBeNull();
    await page.save();
    expect(residents.addMember.mock.calls[0][1]).toMatchObject({ full_name: 'Lolo Sample', birthdate: null, sex: 'Male' });
    expect(done).toEqual(['family']);
  });

  it('without Edit on Households it adds the head only, and says who adds the others', () => {
    const { el } = open(['View']);
    expect(el.textContent).not.toContain('Others with them');
    expect(el.textContent).toContain('Your access adds the family head only.');
  });
});
