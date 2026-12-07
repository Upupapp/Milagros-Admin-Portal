import { middleInitial, personName, personNameFull, personNameSorted } from './names';

/** Standards batch 2 (owner, 6 Dec 2026): one way to write a person's name from its parts. */
describe('names: the one helper for people names', () => {
  const juan = { first_name: 'Juan', middle_name: 'Pedro', last_name: 'Dela Cruz', suffix: 'Jr.' };

  it('writes the display name with the middle initial: "Juan P. Dela Cruz Jr."', () => {
    expect(personName(juan)).toBe('Juan P. Dela Cruz Jr.');
    expect(personName({ first_name: 'Ana', last_name: 'Santos' })).toBe('Ana Santos');
    expect(personName({ first_name: 'Ana', middle_name: 'R.', last_name: 'Santos' })).toBe('Ana R. Santos');
  });

  it('writes the full name for the person’s own record: "Juan Pedro Dela Cruz Jr."', () => {
    expect(personNameFull(juan)).toBe('Juan Pedro Dela Cruz Jr.');
    expect(personNameFull({ first_name: 'Ana', last_name: 'Santos', suffix: 'III' })).toBe('Ana Santos III');
  });

  it('writes the sorted name for surname lists and one-column exports: "Dela Cruz, Juan Pedro Jr."', () => {
    expect(personNameSorted(juan)).toBe('Dela Cruz, Juan Pedro Jr.');
    expect(personNameSorted({ first_name: 'Ana', last_name: 'Santos' })).toBe('Santos, Ana');
    expect(personNameSorted({ last_name: 'Santos' })).toBe('Santos');
    expect(personNameSorted({ first_name: 'Ana' })).toBe('Ana');
  });

  it('takes the portal form’s camelCase parts too', () => {
    expect(personName({ firstName: 'Juan', middleName: 'Pedro', lastName: 'Dela Cruz', suffix: 'Sr.' })).toBe('Juan P. Dela Cruz Sr.');
  });

  it('skips missing parts with no double spaces and no stray comma', () => {
    expect(personName({ first_name: ' Juan ', middle_name: '', last_name: 'Dela  Cruz', suffix: null })).toBe('Juan Dela Cruz');
    expect(personName({ first_name: 'Juan', last_name: 'Dela Cruz', suffix: ', Jr.' })).toBe('Juan Dela Cruz Jr.');
    expect(personNameSorted({ first_name: 'Juan', last_name: 'Dela Cruz', suffix: 'Jr.,' })).toBe('Dela Cruz, Juan Jr.');
    expect(personName({})).toBe('');
  });

  it('keeps the stored case: "dela Cruz" stays "dela Cruz"', () => {
    expect(personName({ first_name: 'maria', last_name: 'dela Cruz' })).toBe('maria dela Cruz');
    expect(personNameSorted({ first_name: 'Maria', last_name: 'dela Cruz' })).toBe('dela Cruz, Maria');
    expect(middleInitial('dela Cruz')).toBe('D.');
    expect(middleInitial('Ñora')).toBe('Ñ.');
    expect(middleInitial('  ')).toBe('');
  });

  it('shows a name with no parts as it is', () => {
    expect(personName({ name: 'Sample Resident 04' })).toBe('Sample Resident 04');
    expect(personNameFull({ name: 'MSWDO Staff 2' })).toBe('MSWDO Staff 2');
    expect(personNameSorted({ name: 'Brgy. Tawad Staff 1' })).toBe('Brgy. Tawad Staff 1');
    expect(personName({ name: 'Imported Name', first_name: 'Juan', last_name: 'Reyes' })).toBe('Juan Reyes');
  });
});
