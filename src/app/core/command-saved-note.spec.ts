import { CommandSavedNotes } from './command-saved-note';

describe('CommandSavedNotes: an action’s note follows the person on that incident (E2E 11 Dec 2026)', () => {
  const note = { person: 'staff', incident: 'case-a', kind: 'verify', text: 'Incident report IR-2026-0004 moved to Validated.' };
  it('gives the note back on the same incident, as often as its screens ask', () => {
    const notes = new CommandSavedNotes();
    notes.keep(note);
    expect(notes.on('staff', 'case-a')).toEqual(note);
    expect(notes.on('staff', 'case-a')).toEqual(note);
  });
  it('drops it when the person leaves the incident, or someone else opens it', () => {
    const notes = new CommandSavedNotes();
    notes.keep(note);
    expect(notes.on('staff', 'case-b')).toBeNull();
    expect(notes.on('staff', 'case-a')).toBeNull();
    notes.keep(note);
    expect(notes.on('other-staff', 'case-a')).toBeNull();
    expect(notes.on('staff', 'case-a')).toBeNull();
    notes.keep(note);
    expect(notes.on('staff', null)).toBeNull();
    expect(notes.on('staff', 'case-a')).toBeNull();
  });
  it('drops it when the next action starts', () => {
    const notes = new CommandSavedNotes();
    notes.keep(note);
    notes.clear();
    expect(notes.on('staff', 'case-a')).toBeNull();
  });
});
