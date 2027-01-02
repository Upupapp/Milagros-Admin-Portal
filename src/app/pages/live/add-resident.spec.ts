import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { RegistryApi, type PeoplePage, type RegistryPerson } from '../../core/registry-api';
import { Toasts } from '../../core/toast';
import { until } from '../../../testing/until';
import { AddResident } from './add-resident';

// Add resident as the owner-approved four-step stepper. Synthetic people and record numbers only.
const editor: Person = {
  id: 'synthetic-encoder',
  name: 'Synthetic Encoder',
  role: 'Descriptive title only',
  superAdmin: false,
  scope: 'lgu',
  tabs: {
    residents: { subs: ['resident-registry', 'households'], items: { 'Resident registry': ['View', 'Edit'], Households: ['View'] } },
  },
};
const registryOnly: Person = {
  ...editor,
  tabs: { residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View', 'Edit'] } } },
};
const viewer: Person = { ...editor, tabs: { residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View'] } } } };

const person = (over: Partial<RegistryPerson>): RegistryPerson => ({
  key: 'r-1',
  kind: 'resident',
  account_id: 'acc-existing',
  household_id: 'hh-1',
  resident_no: 'MM-RES-2026-0004',
  name: 'Sample Resident 04',
  last_name: 'Resident',
  first_name: 'Sample',
  sex: 'Male',
  age: 36,
  birthdate: '1990-06-08',
  barangay: 'Tawad',
  purok: null,
  household: null,
  relationship: null,
  sectors: [],
  status: 'Verified',
  info_requested: false,
  has_open_duplicate: false,
  life: 'living',
  imported: false,
  ...over,
});
const page = (items: RegistryPerson[]): PeoplePage => ({
  items,
  total: items.length,
  counts: { residents: items.length, members: 0 },
  as_of: '2026-12-07T00:00:00Z',
});

function setup(who: Person, api: Partial<RegistryApi>) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(who), signedIn: signal(who), scopeFilter: signal('ALL') } },
      { provide: RegistryApi, useValue: { people: vi.fn().mockResolvedValue(page([])), ...api } },
    ],
  });
  const f = TestBed.createComponent(AddResident);
  f.detectChanges();
  return f;
}

const el = (f: ComponentFixture<AddResident>) => f.nativeElement as HTMLElement;
const text = (f: ComponentFixture<AddResident>) => el(f).textContent!.replace(/\s+/g, ' ');
const heading = (f: ComponentFixture<AddResident>) => el(f).querySelector('#ar-h')!.textContent!.trim();
const field = (f: ComponentFixture<AddResident>, label: string) => {
  const l = Array.from(el(f).querySelectorAll('label')).find((x) => x.textContent!.trim().startsWith(label));
  return l?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select') ?? null;
};
const type = (f: ComponentFixture<AddResident>, label: string, value: string) => {
  const input = field(f, label)!;
  input.value = value;
  input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input'));
  f.detectChanges();
};
const tile = (f: ComponentFixture<AddResident>, name: string) =>
  Array.from(el(f).querySelectorAll<HTMLLabelElement>('.tile')).find((t) => t.textContent!.trim().startsWith(name))!;
const press = (f: ComponentFixture<AddResident>, label: string) => {
  const b = Array.from(el(f).querySelectorAll<HTMLButtonElement | HTMLAnchorElement>('button, a')).find(
    (x) => x.textContent!.trim() === label,
  );
  if (!b) throw new Error('No control "' + label + '"');
  b.click();
  f.detectChanges();
};
const onStep = async (f: ComponentFixture<AddResident>, name: string) =>
  until(
    () => heading(f) === name,
    () => f.detectChanges(),
  );

async function fillStepOne(f: ComponentFixture<AddResident>, birthdate = '1990-06-08') {
  type(f, 'First name', 'Sample');
  type(f, 'Middle name', 'Pedro');
  type(f, 'Last name', 'Resident');
  type(f, 'Suffix', 'Jr.');
  type(f, 'Date of birth', birthdate);
  type(f, 'Sex', 'Male');
  type(f, 'Civil status', 'Single');
  press(f, 'Next: Address and contact');
  await onStep(f, 'Address and contact');
}

describe('Add resident (four-step stepper)', () => {
  afterEach(() => {
    TestBed.inject(Toasts).clear();
    vi.restoreAllMocks();
  });

  it('walks the four steps with Back and Next, keeps what was typed, and sends the details', async () => {
    const people = vi.fn().mockResolvedValue(page([]));
    const addResident = vi.fn().mockResolvedValue({ id: 'acc-new', resident_no: 'MM-RES-2026-0100' });
    const f = setup(editor, { people, addResident });
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    expect(heading(f)).toBe('Name and date of birth');
    expect(text(f)).toContain('Step 1 of 4');
    expect(el(f).querySelector('.nav a')!.textContent!.trim()).toBe('Cancel');
    expect(text(f)).toContain('Starts as Unverified');
    expect(text(f)).toContain('No sign-in');
    expect(text(f)).toContain('Gets its own household');

    // Required fields are named when Next is pressed.
    press(f, 'Next: Address and contact');
    expect(heading(f)).toBe('Name and date of birth');
    expect(el(f).querySelector('[role=alert]')!.textContent).toContain('Fill in: First name, Last name, Date of birth.');
    // A later step cannot be jumped to yet.
    expect(Array.from(el(f).querySelectorAll('.stepper button')).length).toBe(0);

    await fillStepOne(f);
    expect(text(f)).toContain('Step 2 of 4');
    // The summary: the name helper's display name, the age and what was chosen.
    expect(el(f).querySelector('.nm')!.textContent!.trim()).toBe('Sample P. Resident Jr.');
    expect(el(f).querySelector('.av')!.textContent!.trim()).toBe('SR');
    expect(text(f)).toMatch(/\d+ years old · Male · Single/);
    expect(Array.from(el(f).querySelectorAll('.ssteps .st')).map((s) => s.textContent!.trim())).toEqual([
      'Done',
      'Now',
      'Not yet',
      'Not yet',
    ]);

    press(f, 'Next: Sectors and work');
    expect(el(f).querySelector('[role=alert]')!.textContent).toContain('Fill in: Barangay.');
    type(f, 'Barangay', 'Tawad');
    type(f, 'Purok or sitio', 'Purok 3');
    type(f, 'Mobile number', '12345');
    press(f, 'Next: Sectors and work');
    expect(el(f).querySelector('[role=alert]')!.textContent).toContain('Mobile number: enter 11 digits starting with 09');
    type(f, 'Mobile number', '0917 000 0000');
    press(f, 'Next: Sectors and work');
    await onStep(f, 'Sectors and work');
    expect(people).toHaveBeenCalledWith(expect.objectContaining({ q: 'Resident', barangay: 'Tawad', kind: 'resident' }));

    // Back keeps what was typed; the finished step is ticked and can be clicked.
    press(f, 'Back');
    expect(heading(f)).toBe('Address and contact');
    expect((field(f, 'Purok or sitio') as HTMLInputElement).value).toBe('Purok 3');
    el(f).querySelector<HTMLButtonElement>('.stepper li.done button')!.click();
    f.detectChanges();
    expect(heading(f)).toBe('Name and date of birth');
    expect((field(f, 'First name') as HTMLInputElement).value).toBe('Sample');
    // Reached steps can be clicked forward again; the search is not repeated for the same details.
    const third = Array.from(el(f).querySelectorAll<HTMLButtonElement>('.stepper button')).find((b) =>
      b.textContent!.includes('Sectors and work'),
    )!;
    third.click();
    await onStep(f, 'Sectors and work');
    expect(people).toHaveBeenCalledTimes(1);

    tile(f, 'Farmer').querySelector('input')!.click();
    f.detectChanges();
    type(f, 'RSBSA no.', 'SAMPLE-RSBSA-1');
    type(f, 'Occupation', 'Sample work');
    type(f, 'Education', 'High School');
    press(f, 'Next: Check and add');
    await onStep(f, 'Check and add');
    // Check and add B (owner's pick, 10 Dec 2026): each step's fields with their values, beside a preview of the record.
    const blocks = Array.from(el(f).querySelectorAll('.rv')).map((b) =>
      Array.from(b.querySelectorAll('dl > div')).map(
        (d) => d.querySelector('dt')!.textContent!.trim() + ': ' + d.querySelector('dd')!.textContent!.trim(),
      ),
    );
    expect(blocks[0]).toEqual(['Full name: Sample Pedro Resident Jr.', 'Born: 8 Jun 1990', 'Sex: Male', 'Civil status: Single']);
    expect(blocks[1]).toEqual(['Address: Purok 3, Barangay Tawad', 'Mobile: 0917 000 0000']);
    expect(blocks[2]).toEqual(['Sectors: Farmer', 'Occupation: Sample work', 'Education: High school', 'RSBSA no. (DA): SAMPLE-RSBSA-1']);
    const preview = el(f).querySelector('.pv')!.textContent!.replace(/\s+/g, ' ');
    expect(preview).toContain('Sample P. Resident Jr.');
    expect(preview).toContain('Male · Single');
    expect(text(f)).toContain('11 of 12 fields');
    expect(text(f)).toContain('Not given: Address');
    // The summary panel gives way to the preview on this step.
    expect(el(f).querySelector('.sum')).toBeNull();

    // Edit goes to the block's step.
    el(f).querySelectorAll<HTMLButtonElement>('.rv .chg')[1].click();
    f.detectChanges();
    expect(heading(f)).toBe('Address and contact');
    press(f, 'Next: Sectors and work');
    await onStep(f, 'Sectors and work');
    press(f, 'Next: Check and add');
    await onStep(f, 'Check and add');

    press(f, 'Add to the registry');
    await until(() => nav.mock.calls.length > 0);
    expect(addResident).toHaveBeenCalledWith({
      firstName: 'Sample',
      middleName: 'Pedro',
      lastName: 'Resident',
      suffix: 'Jr.',
      birthdate: '1990-06-08',
      sex: 'Male',
      civilStatus: 'Single',
      barangay: 'Tawad',
      purok: 'Purok 3',
      address: null,
      mobile: '0917 000 0000',
      occupation: 'Sample work',
      education: 'High School',
      classes: ['Farmer'],
      rsbsa_no: 'SAMPLE-RSBSA-1',
      fishr_no: null,
    });
    expect(nav).toHaveBeenCalledWith(['/residents/resident', 'acc-new']);
    // The toast outlives the move to the new record's page.
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((x) => x.text),
    ).toEqual(['Resident added as MM-RES-2026-0100.']);
  });

  it('a resident who is saved but whose record can’t be opened reads as saved, and can’t be added again (25 Dec 2026)', async () => {
    const addResident = vi.fn().mockResolvedValue({ id: 'acc-new', resident_no: 'MM-RES-2026-0102' });
    const f = setup(editor, { addResident });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'));
    await fillStepOne(f);
    type(f, 'Barangay', 'Tawad');
    press(f, 'Next: Sectors and work');
    await onStep(f, 'Sectors and work');
    press(f, 'Next: Check and add');
    await onStep(f, 'Check and add');
    press(f, 'Add to the registry');
    await until(
      () => !!el(f).querySelector('#ar-added'),
      () => f.detectChanges(),
    );
    expect(el(f).querySelector('#ar-added')!.textContent).toBe('Sample P. Resident Jr. is in the registry');
    expect(text(f)).toContain(
      'The record is saved as MM-RES-2026-0102, but its page didn’t open. Open it to go on. Don’t add this resident again.',
    );
    const open = Array.from(el(f).querySelectorAll('a')).find((a) => a.textContent!.trim() === 'Open the record')!;
    expect(open.getAttribute('href')).toBe('/residents/resident/acc-new');
    expect(el(f).querySelector('form')).toBeNull();
    expect(addResident).toHaveBeenCalledTimes(1);
  });

  it('ticks Senior Citizen from the date of birth only, and sends it only for 60 or older', async () => {
    const addResident = vi.fn().mockResolvedValue({ id: 'acc-new', resident_no: 'MM-RES-2026-0101' });
    const f = setup(editor, { addResident });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await fillStepOne(f, '1990-06-08');
    type(f, 'Barangay', 'Tawad');
    press(f, 'Next: Sectors and work');
    await onStep(f, 'Sectors and work');
    const senior = () => tile(f, 'Senior citizen').querySelector('input')!;
    expect(senior().disabled).toBe(true);
    expect(senior().checked).toBe(false);
    expect(tile(f, 'Senior citizen').textContent).toContain('From the date of birth: not yet 60');

    press(f, 'Back');
    press(f, 'Back');
    type(f, 'Date of birth', '1950-01-01');
    press(f, 'Next: Address and contact');
    await onStep(f, 'Address and contact');
    press(f, 'Next: Sectors and work');
    await onStep(f, 'Sectors and work');
    expect(senior().disabled).toBe(true);
    expect(senior().checked).toBe(true);
    expect(tile(f, 'Senior citizen').textContent).toContain('From the date of birth: 60 or older');
    tile(f, 'Registered voter').querySelector('input')!.click();
    f.detectChanges();
    press(f, 'Next: Check and add');
    await onStep(f, 'Check and add');
    press(f, 'Add to the registry');
    await until(() => addResident.mock.calls.length > 0);
    expect(addResident.mock.calls[0][0].classes).toEqual(['Senior Citizen', 'Registered Voter']);
  });

  it('shows RSBSA no. only with Farmer ticked and FishR no. only with Fisherfolk ticked', async () => {
    const f = setup(editor, {});
    await fillStepOne(f);
    type(f, 'Barangay', 'Tawad');
    press(f, 'Next: Sectors and work');
    await onStep(f, 'Sectors and work');
    expect(field(f, 'RSBSA no.')).toBeNull();
    expect(field(f, 'FishR no.')).toBeNull();
    tile(f, 'Farmer').querySelector('input')!.click();
    f.detectChanges();
    expect(field(f, 'RSBSA no.')).not.toBeNull();
    expect(field(f, 'FishR no.')).toBeNull();
    tile(f, 'Fisherfolk').querySelector('input')!.click();
    f.detectChanges();
    expect(field(f, 'FishR no.')).not.toBeNull();
    tile(f, 'Farmer').querySelector('input')!.click();
    f.detectChanges();
    expect(field(f, 'RSBSA no.')).toBeNull();
  });

  it('offers Male, Female and Prefer not to say, and sends the third one as the app stores it (2 Jan 2027)', async () => {
    const addResident = vi.fn().mockResolvedValue({ id: 'acc-new', resident_no: 'MM-RES-2026-0103' });
    const f = setup(editor, { addResident });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    expect(Array.from(field(f, 'Sex')!.querySelectorAll('option')).map((o) => o.textContent!.trim())).toEqual([
      'Choose',
      'Male',
      'Female',
      'Prefer not to say',
    ]);
    await fillStepOne(f);
    press(f, 'Back');
    type(f, 'Sex', 'Prefer not');
    press(f, 'Next: Address and contact');
    await onStep(f, 'Address and contact');
    expect(text(f)).toMatch(/\d+ years old · Prefer not to say · Single/);
    type(f, 'Barangay', 'Tawad');
    press(f, 'Next: Sectors and work');
    await onStep(f, 'Sectors and work');
    press(f, 'Next: Check and add');
    await onStep(f, 'Check and add');
    expect(el(f).querySelector('.rv')!.textContent).toContain('Prefer not to say');
    press(f, 'Add to the registry');
    await until(() => addResident.mock.calls.length > 0);
    expect(addResident.mock.calls[0][0].sex).toBe('Prefer not');
  });

  it('asks since when only with 4Ps ticked: the month waits for a year, and nothing is sent after the tick is taken away', async () => {
    const addResident = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ id: 'acc-new', resident_no: '' });
    const f = setup(editor, { addResident });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await fillStepOne(f);
    type(f, 'Barangay', 'Tawad');
    press(f, 'Next: Sectors and work');
    await onStep(f, 'Sectors and work');
    expect(field(f, '4Ps member since')).toBeNull();
    tile(f, '4Ps beneficiary').querySelector('input')!.click();
    f.detectChanges();
    expect(field(f, 'Month (Optional)')!.disabled).toBe(true);
    type(f, '4Ps member since', '2019');
    expect(field(f, 'Month (Optional)')!.disabled).toBe(false);
    type(f, 'Month (Optional)', '03');
    press(f, 'Next: Check and add');
    await onStep(f, 'Check and add');
    const rows = () =>
      Array.from(el(f).querySelectorAll('.rv dl > div')).map(
        (d) => d.querySelector('dt')!.textContent!.trim() + ': ' + d.querySelector('dd')!.textContent!.trim(),
      );
    expect(rows()).toContain('4Ps member since: March 2019');
    press(f, 'Add to the registry');
    await until(
      () => !!el(f).querySelector('[role=alert]'),
      () => f.detectChanges(),
    );
    expect(addResident.mock.calls[0][0].four_ps_since).toBe('2019-03');

    press(f, 'Back');
    await onStep(f, 'Sectors and work');
    tile(f, '4Ps beneficiary').querySelector('input')!.click();
    f.detectChanges();
    press(f, 'Next: Check and add');
    await onStep(f, 'Check and add');
    expect(rows().some((r) => r.startsWith('4Ps member since'))).toBe(false);
    press(f, 'Add to the registry');
    await until(() => addResident.mock.calls.length > 1);
    expect('four_ps_since' in addResident.mock.calls[1][0]).toBe(false);
  });

  it('warns of a possible match when leaving step 2, and lets the person go on', async () => {
    const people = vi
      .fn()
      .mockResolvedValue(
        page([
          person({ key: 'r-2', account_id: 'acc-other', first_name: 'Other', birthdate: '1990-06-08', name: 'Other Resident' }),
          person({ first_name: 'sample', last_name: 'RESIDENT', name: 'Sample Resident 04' }),
        ]),
      );
    const f = setup(editor, { people });
    await fillStepOne(f);
    expect(el(f).querySelector('[data-match]')).toBeNull();
    type(f, 'Barangay', 'Tawad');
    press(f, 'Next: Sectors and work');
    await until(
      () => !!el(f).querySelector('[data-match]'),
      () => f.detectChanges(),
    );
    // It stays on step 2 to show the warning, with a way to the record.
    expect(heading(f)).toBe('Address and contact');
    const warn = el(f).querySelector('[data-match]')!;
    expect(warn.textContent!.replace(/\s+/g, ' ')).toContain(
      'Possible match already in the registry: Sample Resident 04 (MM-RES-2026-0004), Barangay Tawad, born 8 Jun 1990.',
    );
    expect(warn.querySelector('a')!.getAttribute('href')).toBe('/residents/resident/acc-existing');
    // Next again goes on; the warning follows to step 3.
    press(f, 'Next: Sectors and work');
    await onStep(f, 'Sectors and work');
    expect(el(f).querySelector('[data-match]')).not.toBeNull();
    expect(people).toHaveBeenCalledTimes(1);
    // A different date of birth is not a match.
    press(f, 'Back');
    press(f, 'Back');
    type(f, 'Date of birth', '1991-01-01');
    press(f, 'Next: Address and contact');
    await onStep(f, 'Address and contact');
    expect(el(f).querySelector('[data-match]')).toBeNull();
    press(f, 'Next: Sectors and work');
    await onStep(f, 'Sectors and work');
    expect(people).toHaveBeenCalledTimes(2);
    expect(el(f).querySelector('[data-match]')).toBeNull();
  });

  it('shows the server’s already-in-the-registry answer on step 4 with a link to the record', async () => {
    const people = vi
      .fn()
      .mockResolvedValueOnce(page([]))
      .mockResolvedValue(page([person({})]));
    const addResident = vi
      .fn()
      .mockRejectedValue(
        new ApiError(409, 'ALREADY_IN_REGISTRY', 'Already in the registry as MM-RES-2026-0004. Open that record instead.'),
      );
    const f = setup(editor, { people, addResident });
    await fillStepOne(f);
    type(f, 'Barangay', 'Tawad');
    press(f, 'Next: Sectors and work');
    await onStep(f, 'Sectors and work');
    press(f, 'Next: Check and add');
    await onStep(f, 'Check and add');
    press(f, 'Add to the registry');
    await until(
      () => !!el(f).querySelector('[role=alert] a'),
      () => f.detectChanges(),
    );
    const alert = el(f).querySelector('[role=alert]')!;
    expect(alert.textContent).toContain('Already in the registry as MM-RES-2026-0004. Open that record instead.');
    expect(alert.querySelector('a')!.getAttribute('href')).toBe('/residents/resident/acc-existing');
    expect(heading(f)).toBe('Check and add');
  });

  it('names the field when the server answers VALIDATION_FAILED', async () => {
    const addResident = vi
      .fn()
      .mockRejectedValue(new ApiError(400, 'VALIDATION_FAILED', 'Invalid', [{ path: '/suffix', message: 'Too long' }]));
    const f = setup(editor, { addResident });
    await fillStepOne(f);
    type(f, 'Barangay', 'Tawad');
    press(f, 'Next: Sectors and work');
    await onStep(f, 'Sectors and work');
    press(f, 'Next: Check and add');
    await onStep(f, 'Check and add');
    press(f, 'Add to the registry');
    await until(
      () => !!el(f).querySelector('[role=alert]'),
      () => f.detectChanges(),
    );
    expect(el(f).querySelector('[role=alert]')!.textContent).toContain('Some details need fixing. Suffix: ');
  });

  it('links "open that household" only for someone who can open Households', async () => {
    const withHouseholds = setup(editor, {});
    await fillStepOne(withHouseholds);
    const a = Array.from(el(withHouseholds).querySelectorAll('a')).find((x) => x.textContent!.trim() === 'open that household');
    expect(a!.getAttribute('href')).toBe('/residents/households');
    TestBed.resetTestingModule();
    const without = setup(registryOnly, {});
    await fillStepOne(without);
    expect(text(without)).toContain('open that household and use Add a member');
    expect(Array.from(el(without).querySelectorAll('a')).some((x) => x.textContent!.trim() === 'open that household')).toBe(false);
  });

  it('asks before leaving with unsaved input', () => {
    const f = setup(editor, {});
    const cmp = f.componentInstance;
    expect(cmp.leave()).toBe(true);
    type(f, 'First name', 'Sample');
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(cmp.leave()).toBe(false);
    expect(ask).toHaveBeenCalled();
  });

  it('tells someone without Edit on the registry that they cannot add residents', () => {
    const f = setup(viewer, {});
    expect(text(f)).toContain('does not include adding residents');
    expect(el(f).querySelector('form')).toBeNull();
  });
});
