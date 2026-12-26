import { ApiError, describeError } from '../../core/api-client';
import { isVersionConflict } from '../../core/content-api';
import { noAnswer } from '../../core/lost-answer';

/** One part of a page that is saved on its own: the ticks, the offices of one section, the emergency contacts. */
export interface SavePart {
  /** Sends what is changed. */
  send(): Promise<unknown>;
  /**
   * Reads what is saved now and puts it under what is changed here. `saved`: what was sent is there. `same`: nothing
   * happened. `other`: someone else saved meanwhile.
   */
  look(): Promise<'saved' | 'same' | 'other'>;
  /** Someone else saved meanwhile: what they changed, in words, once `look` has read it. */
  others(): string;
  /** What is saved there now, in words, for when nothing of what was changed here is left to save. */
  now?(): string;
  /** What goes with it as soon as it is saved, also when only "Check now" finds that it is; it answers what to say about it. */
  after?(): Promise<string>;
}
/** What came of a save. `unknown`: no answer came, and it couldn't be looked up either. */
export type SaveEnd = { end: 'saved' } | { end: 'not'; text: string } | { end: 'unknown'; text: string };

export const NOT_KNOWN = "No answer came back, so we don't know if it was saved.";
const NOT_SAVED = "The connection dropped and it wasn't saved. What you changed is still here.";

/**
 * Saves one part of a person's page (26 Dec 2026). Nothing is ever sent twice blindly, and nobody's work is written over:
 * after a lost answer what is saved is read and says how it ended, and when someone else saved first, what is changed here
 * goes on top of theirs, to look at and save again.
 */
export async function savePart(part: SavePart): Promise<SaveEnd> {
  try {
    await part.send();
    return { end: 'saved' };
  } catch (e) {
    if (noAnswer(e) || isVersionConflict(e)) return lookUp(part, e);
    return { end: 'not', text: describeError(e) };
  }
}

/** Reads how a save ended; also behind "Check now", when that couldn't be read at first. */
export async function lookUp(part: SavePart, why?: unknown): Promise<SaveEnd> {
  const lost = why === undefined || noAnswer(why);
  try {
    const now = await part.look();
    if (now === 'saved') return { end: 'saved' };
    if (now === 'other') return { end: 'not', text: part.others() };
    return { end: 'not', text: lost ? NOT_SAVED : describeError(why) };
  } catch (e) {
    if (e instanceof ApiError && !noAnswer(e)) return { end: 'not', text: describeError(e) };
    return lost ? { end: 'unknown', text: NOT_KNOWN } : { end: 'not', text: describeError(why) };
  }
}

/** What someone chose from a list (`mine`, starting from `base`) on top of what is saved now. */
export function onTop(latest: readonly string[], base: readonly string[], mine: readonly string[]): string[] {
  const kept = latest.filter((id) => mine.includes(id) || !base.includes(id));
  return [...new Set([...kept, ...mine.filter((id) => !base.includes(id))])].sort();
}
export const sameIds = (a: readonly string[] | null, b: readonly string[] | null): boolean =>
  a === b || (!!a && !!b && a.length === b.length && [...a].sort().every((id, i) => id === [...b].sort()[i]));
