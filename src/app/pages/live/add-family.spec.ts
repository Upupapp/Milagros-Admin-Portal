import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { RegistryApi } from '../../core/registry-api';
import { ResidentsApi } from '../../core/residents-api';
import { until } from '../../../testing/until';
import { AddFamily, AddedFamily } from './add-family';

const staff = (actions: string[], scope = ['Bacolod'], desk: string[] = []): Person =>
  ({
    id: 'staff',
    name: 'Sample staff',
    role: 'Staff',
    superAdmin: false,
    scope,
    tabs: {
      residents: { subs: ['households', 'resident-registry'], items: { Households: actions } },
      sakuna: { subs: ['evacuee-monitoring'], items: { 'Evacuee monitoring': desk } },
    },
  }) as Person;

function open(actions = ['View', 'Edit'], scope?: string[], centre = '', desk: string[] = []) {
  const registry = { addResident: vi.fn(async (_: unknown) => ({ id: 'account', resident_no: 'MM-RES-2026-0031' })) },
    residents = {
      resident: vi.fn(async () => ({ householdId: 'household' })),
      addMember: vi.fn(async (_id: string, _b: unknown): Promise<unknown> => ({ id: 'household', families: [{ id: 'family' }] })),
      household: vi.fn(async (_id: string) => ({ id: 'household', families: [{ id: 'family' }] })),
    };
  TestBed.configureTestingModule({
    imports: [AddFamily],
    providers: [
      { provide: AccessService, useValue: { current: signal(staff(actions, scope, desk)), mode: 'api' } },
      { provide: RegistryApi, useValue: registry },
      { provide: ResidentsApi, useValue: residents },
    ],
  });
  const f = TestBed.createComponent(AddFamily);
  f.componentRef.setInput('searched', 'sample');
  if (centre) f.componentRef.setInput('barangay', centre);
  f.detectChanges();
  const page = f.componentInstance,
    handed: AddedFamily[] = [],
    done: string[] = [];
  page.added$.subscribe((a) => {
    handed.push(a);
    done.push(a.family);
  });
  return { f, page, registry, residents, done, handed, el: f.nativeElement as HTMLElement };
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

  it('Sex has a third choice, shown in full, and stays required (2 Jan 2027)', async () => {
    const { f, page, registry, residents, el } = open();
    page.addOther();
    f.detectChanges();
    // The head's box and the one of the other person: a bound name is no attribute on the page, so they are found by their label.
    const boxes = [...el.querySelectorAll('label')].filter((l) => l.textContent!.startsWith('Sex')).map((l) => l.querySelector('select')!);
    expect(boxes).toHaveLength(2);
    for (const box of boxes) {
      expect([...box.options].map((o) => o.textContent)).toEqual(['Choose', 'Male', 'Female', 'Prefer not to say']);
      expect([...box.options].at(-1)!.value).toBe('Prefer not');
      expect(box.getAttribute('aria-required')).toBe('true');
    }
    page.setHead({ first: 'Juan', born: '1980-01-02', sex: 'Prefer not' });
    page.setOther(0, { first: 'Ana', born: '2000-01-02', sex: 'Prefer not', relation: 'Child' });
    await page.save();
    expect(registry.addResident.mock.calls[0][0]).toMatchObject({ sex: 'Prefer not' });
    expect(residents.addMember.mock.calls[0][1]).toMatchObject({ sex: 'Prefer not' });
  });

  it('S6 (25 Dec 2026): opens on the head’s first name, and Escape closes it when nothing was typed', () => {
    const { page, el } = open();
    expect(document.activeElement).toBe(el.querySelector('fieldset label input'));
    const closed = vi.fn();
    page.closed.subscribe(closed);
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(closed).toHaveBeenCalledOnce();
  });

  it('goes on from what is saved when no answer comes for one person: nobody is added twice', async () => {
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
    expect(page.problem()).toContain('Ben Sample may have been added');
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
    const { f, page, residents, done, handed, el } = open();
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
    // The desk is told whose date is still to be added in Residents (25 Dec 2026).
    expect(handed[0]).toMatchObject({ noBirthDate: ['Lolo Sample'] });
  });

  it('27 Dec 2026: the head too can be added without a date of birth, and the desk is told to add it later', async () => {
    const { f, page, registry, handed, el } = open();
    page.setHead({ first: 'Juan', sex: 'Male' });
    await page.save();
    expect(page.problem()).toBe('Family head: fill in Date of birth.');
    const tick = [...el.querySelectorAll<HTMLLabelElement>('label.nk')][0];
    expect(tick.textContent).toContain('Date of birth not known');
    tick.querySelector('input')!.click();
    f.detectChanges();
    await page.save();
    expect(registry.addResident.mock.calls[0][0]).toMatchObject({ firstName: 'Juan', birthdate: null, classes: [] });
    expect(handed[0]).toMatchObject({ noBirthDate: ['Juan Sample'] });
  });

  it('S2.22: reads the household by the head’s account (not the slow resident record) and hands over who was saved', async () => {
    const { page, residents, handed } = open();
    page.setHead({ first: 'Ernesto', last: 'Villareal', born: '1968-03-14', sex: 'Male' });
    page.addOther();
    page.setOther(0, { first: 'Lorna', born: '1971-07-02', sex: 'Female', relation: 'Spouse' });
    await page.save();
    expect(page.problem()).toBe('');
    expect(residents.resident).not.toHaveBeenCalled();
    expect(residents.household).toHaveBeenCalledTimes(1);
    expect(residents.household.mock.calls[0][0]).toBe('account');
    expect(residents.addMember.mock.calls[0][0]).toBe('household');
    expect(handed).toEqual([{ family: 'family', head: 'Ernesto Villareal', last: 'Villareal', people: 2, residentNo: 'MM-RES-2026-0031' }]);
  });

  it('S2.22: says what it is saving while it saves, and that the head is saved as soon as they are', async () => {
    const { f, page, residents, el } = open();
    page.setHead({ first: 'Juan', born: '1980-01-02', sex: 'Male' });
    page.addOther();
    page.setOther(0, { first: 'Ana', born: '2000-01-02', sex: 'Female', relation: 'Daughter' });
    let release!: (v: unknown) => void;
    residents.addMember.mockImplementationOnce(() => new Promise((r) => (release = r)));
    const saving = page.save();
    await until(
      () => page.step() === 'Adding Ana Sample (2 of 2)…',
      () => f.detectChanges(),
    );
    expect(el.textContent).toContain('Adding Ana Sample (2 of 2)…');
    expect(el.textContent).toContain('Juan Sample is saved (MM-RES-2026-0031).');
    expect(el.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(true);
    release({ id: 'household', families: [{ id: 'family' }] });
    await saving;
    expect(page.step()).toBe('');
  });

  it('S2.22: once the family is handed over, another press saves nothing and hands nothing over again', async () => {
    const { page, registry, residents, done } = open();
    page.setHead({ first: 'Juan', born: '1980-01-02', sex: 'Male' });
    page.addOther();
    page.setOther(0, { first: 'Ana', born: '2000-01-02', sex: 'Female', relation: 'Daughter' });
    await page.save();
    await page.save();
    expect(registry.addResident).toHaveBeenCalledTimes(1);
    expect(residents.addMember).toHaveBeenCalledTimes(1);
    expect(done).toEqual(['family']);
  });

  it('S2.22: a head already in the records is not added again; the desk is told to find them', async () => {
    const { page, registry } = open();
    page.setHead({ first: 'Juan', born: '1980-01-02', sex: 'Male' });
    registry.addResident.mockRejectedValueOnce(new ApiError(409, 'ALREADY_IN_REGISTRY', 'Already in the registry'));
    await page.save();
    expect(page.problem()).toBe(
      'Juan Sample is in the records already. Close this and search for them by name to check them in. If the search doesn’t show them, add another person of the family as the head, also a child. If nobody else came, write their name on paper and ask the Super Admin to correct the record.',
    );
  });

  it('S2.22: a household this person can’t read hands the family over to be found by the head’s name', async () => {
    const { page, residents, handed } = open();
    page.setHead({ first: 'Juan', born: '1980-01-02', sex: 'Male' });
    residents.household.mockRejectedValueOnce(new ApiError(403, 'NO_ACCESS', 'no'));
    await page.save();
    expect(page.problem()).toBe('');
    expect(handed).toEqual([{ family: '', head: 'Juan Sample', last: 'Sample', people: 1, residentNo: 'MM-RES-2026-0031' }]);
  });

  it('J12: a baby born today refused by an older server says what to do; the family can still be checked in without them', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-24T18:30:00Z')); // 25 Dec, 2:30 AM in Milagros
    try {
      const { f, page, registry, residents, handed, el } = open();
      page.setHead({ first: 'Ana', born: '1998-01-02', sex: 'Female' });
      page.addOther();
      page.setOther(0, { first: 'Baby', born: '2026-12-25', sex: 'Female', relation: 'Child' });
      page.addOther();
      page.setOther(1, { first: 'Ben', born: '1995-01-02', sex: 'Male', relation: 'Spouse' });
      residents.addMember.mockRejectedValueOnce(new ApiError(400, 'INVALID_BIRTHDATE', 'A date of birth cannot be in the future'));
      await page.save();
      f.detectChanges();
      expect(el.textContent).toContain('Ana Sample is saved');
      expect(page.problem()).toContain('Baby Sample wasn’t added: before 8:00 AM the server can refuse a birth date of today.');
      expect(handed).toEqual([]);
      const go = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent!.includes('without Baby Sample'))!;
      go.click();
      await until(() => handed.length > 0);
      expect(registry.addResident).toHaveBeenCalledTimes(1);
      expect(residents.addMember.mock.calls.map((c) => (c[1] as { full_name: string }).full_name)).toEqual(['Baby Sample', 'Ben Sample']);
      expect(handed[0]).toMatchObject({ family: 'family', people: 2 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('J12: when no answer came for a person, the desk is not offered to leave them out: they may be saved', async () => {
    const { page, residents } = open();
    page.setHead({ first: 'Ana', born: '1998-01-02', sex: 'Female' });
    page.addOther();
    page.setOther(0, { first: 'Ben', born: '1995-01-02', sex: 'Male', relation: 'Spouse' });
    residents.addMember.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await page.save();
    expect(page.problem()).toContain('Ben Sample may have been added');
    expect(page.refused()).toBe('');
  });

  it.each([
    ['502', new ApiError(502, 'BAD_GATEWAY', 'x')],
    ['504', new ApiError(504, 'GATEWAY_TIMEOUT', 'x')],
    ['a timeout', new ApiError(408, 'TIMEOUT', 'x')],
  ])('%s is no answer either: the baby may be saved, and pressing again checks them in with the family', async (_what, lost) => {
    const { page, residents, done, handed } = open();
    page.setHead({ first: 'Ana', born: '1998-01-02', sex: 'Female' });
    page.addOther();
    page.setOther(0, { first: 'Ben', born: '2026-12-01', sex: 'Male', relation: 'Child' });
    residents.addMember.mockRejectedValueOnce(lost).mockRejectedValueOnce(new ApiError(409, 'MEMBER_EXISTS', 'already listed'));
    await page.save();
    expect(page.problem()).toBe(
      'No answer came, so Ben Sample may have been added. Press Add and check in again to go on; nobody is added twice.',
    );
    expect(page.refused()).toBe('');
    await page.save();
    expect(page.problem()).toBe('');
    expect(done).toEqual(['family']);
    expect(handed[0]).toMatchObject({ people: 2 });
  });
  it('a head whose answer was lost with a 502 is searched for first, never said to be refused', async () => {
    const { page, registry } = open();
    page.setHead({ first: 'Ana', born: '1998-01-02', sex: 'Female' });
    registry.addResident.mockRejectedValueOnce(new ApiError(502, 'BAD_GATEWAY', 'x'));
    await page.save();
    expect(page.problem()).toContain('Ana Sample may have been added. Close this and search for them');
  });

  it('whoever works the check-in desk adds the whole family, without any right on Residents (26 Dec 2026)', () => {
    const { el } = open([], undefined, '', ['View', 'Register evacuees', 'Manage evacuation', 'View evacuee needs']);
    expect(el.textContent).toContain('Others with them');
    expect(el.textContent).not.toContain('Your access adds the family head only.');
  });

  it('without Edit on Households it adds the head only, and says who adds the others', () => {
    const { el } = open(['View']);
    expect(el.textContent).not.toContain('Others with them');
    expect(el.textContent).toContain('Your access adds the family head only.');
  });
});
