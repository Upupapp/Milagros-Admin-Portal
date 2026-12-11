import { Injectable } from '@angular/core';

/** The confirmation of the last action someone took on an incident. */
export interface CommandSavedNote {
  /** Who took it (the page's signed-in person and access): another person never sees it. */
  person: string;
  incident: string;
  /** The action ("verify", "dispatch", "response", "closure"…). */
  kind: string;
  /** The incident screen it is shown on: the action's own, or the one the page opens next ("dispatch" after Validate). */
  view: string;
  text: string;
}

/**
 * E2E (11 Dec 2026): after Validate or Dispatch the page opens the incident's next step, which is a new screen, and the
 * "…saved." note was lost on the way (only a toast said it, for a few seconds). The note is held here and shown on the
 * screen it was meant for, until they start another action or leave it. E2E round 7 (11 Dec 2026): only there: "Update
 * for IR-… posted." was still shown on the Closure step, so opening another action's screen drops it. In memory only: a
 * reload or a sign-out drops it.
 */
@Injectable({ providedIn: 'root' })
export class CommandSavedNotes {
  private note: CommandSavedNote | null = null;

  keep(note: CommandSavedNote) {
    this.note = { ...note };
  }

  /** The note for this person on this incident's screen. A note for anyone, anything or anywhere else is dropped: they left it. */
  on(person: string, incident: string | null | undefined, view: string): CommandSavedNote | null {
    const n = this.note;
    if (n && incident && n.person === person && n.incident === incident && n.view === view) return { ...n };
    this.note = null;
    return null;
  }

  clear() {
    this.note = null;
  }
}
