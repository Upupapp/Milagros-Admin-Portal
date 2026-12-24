import { keepRows, keepTyped, sameBoxes } from './keep-typed';

describe('keepTyped (desk check I2, 25 Dec 2026)', () => {
  const base = { name: 'Hall desk', phone: '0917', barangays: ['a'], note: null as string | null };

  it('keeps the boxes this person changed and takes the saved ones for the rest', () => {
    const typed = { ...base, name: 'Hall front desk', barangays: ['a', 'b'] };
    const saved = { ...base, phone: '0918', note: 'New note' };
    expect(keepTyped(base, typed, saved)).toEqual({ name: 'Hall front desk', phone: '0918', barangays: ['a', 'b'], note: 'New note' });
  });

  it('keeps a box cleared on purpose, and names a box both people changed', () => {
    const typed = { ...base, name: '', phone: '0919' };
    const saved = { ...base, name: 'Hall desk', phone: '0918' };
    expect(keepTyped(base, typed, saved)).toEqual({ ...saved, name: '', phone: '0919' });
  });

  it('says when nothing typed differs from what is saved, whatever order the boxes come in', () => {
    expect(sameBoxes(base, { note: null, barangays: ['a'], phone: '0917', name: 'Hall desk' })).toBe(true);
    expect(sameBoxes({ ...base, name: 'Other' }, base)).toBe(false);
  });

  it('keeps rows changed or added here and takes the saved ones for the rest', () => {
    const rooms = [
      { id: 'a', name: 'Hall', people: 40 },
      { id: 'b', name: 'Room 2', people: 10 },
    ];
    const typed = [{ ...rooms[0], people: 50 }, rooms[1], { id: 'c', name: 'Room 3', people: 5 }];
    const saved = [
      { ...rooms[0], name: 'Main hall' },
      { ...rooms[1], people: 12 },
      { id: 'd', name: 'Tent', people: 8 },
    ];
    expect(keepRows(rooms, typed, saved)).toEqual([
      { id: 'a', name: 'Main hall', people: 50 },
      { id: 'b', name: 'Room 2', people: 12 },
      { id: 'd', name: 'Tent', people: 8 },
      { id: 'c', name: 'Room 3', people: 5 },
    ]);
  });

  it('changes neither copy it was given', () => {
    const typed = { ...base, barangays: ['b'] };
    const saved = { ...base };
    const out = keepTyped(base, typed, saved);
    out.barangays.push('c');
    expect(typed.barangays).toEqual(['b']);
    expect(saved.barangays).toEqual(['a']);
  });
});
