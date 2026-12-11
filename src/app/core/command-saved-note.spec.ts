import { CommandSavedNotes } from './command-saved-note';

describe('CommandSavedNotes: an action’s note follows the person on that incident (E2E 11 Dec 2026)', () => {
  const note = {
    person: 'staff',
    incident: 'case-a',
    kind: 'verify',
    view: 'dispatch',
    text: 'Incident report IR-2026-0004 moved to Validated.',
  };
  it('gives the note back on the same incident’s screen, as often as it asks', () => {
    const notes = new CommandSavedNotes();
    notes.keep(note);
    expect(notes.on('staff', 'case-a', 'dispatch')).toEqual(note);
    expect(notes.on('staff', 'case-a', 'dispatch')).toEqual(note);
  });
  it('drops it when the person leaves the incident, or someone else opens it', () => {
    const notes = new CommandSavedNotes();
    notes.keep(note);
    expect(notes.on('staff', 'case-b', 'dispatch')).toBeNull();
    expect(notes.on('staff', 'case-a', 'dispatch')).toBeNull();
    notes.keep(note);
    expect(notes.on('other-staff', 'case-a', 'dispatch')).toBeNull();
    expect(notes.on('staff', 'case-a', 'dispatch')).toBeNull();
    notes.keep(note);
    expect(notes.on('staff', null, 'dispatch')).toBeNull();
    expect(notes.on('staff', 'case-a', 'dispatch')).toBeNull();
  });
  it('E2E round 7: drops it when the person opens another action’s screen on the same incident', () => {
    const notes = new CommandSavedNotes();
    notes.keep({ ...note, kind: 'response', view: 'response', text: 'Update for IR-2026-0004 posted.' });
    expect(notes.on('staff', 'case-a', 'closure')).toBeNull();
    // Gone for good: going back to Response does not bring it back.
    expect(notes.on('staff', 'case-a', 'response')).toBeNull();
  });
  it('drops it when the next action starts', () => {
    const notes = new CommandSavedNotes();
    notes.keep(note);
    notes.clear();
    expect(notes.on('staff', 'case-a', 'dispatch')).toBeNull();
  });
});
