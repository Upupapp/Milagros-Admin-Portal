import { ApiError } from '../../core/api-client';
import { SavePart, lookUp, onTop, sameIds, savePart } from './person-save';

const CONFLICT = new ApiError(409, 'VERSION_CONFLICT', 'The record changed; reload and retry');
const LOST = new ApiError(0, 'NETWORK', 'No answer');
const part = (send: () => Promise<unknown>, look: SavePart['look']): SavePart => ({
  send,
  look,
  others: () => 'They changed the offices.',
});
const no = (e: unknown) => () => Promise.reject(e);

describe('saving one part of a page', () => {
  it('a good answer is saved, and nothing is read for it', async () => {
    const look = vi.fn();
    expect(await savePart(part(async () => 1, look))).toEqual({ end: 'saved' });
    expect(look).not.toHaveBeenCalled();
  });
  it('a plain refusal says why', async () => {
    const r = await savePart(part(no(new ApiError(403, 'ZZ_REFUSED', 'You may not do this.')), vi.fn()));
    expect(r).toEqual({ end: 'not', text: 'You may not do this.' });
  });
  it('no answer: what is saved decides, never a second try', async () => {
    const send = vi.fn(no(LOST));
    expect(await savePart(part(send, async () => 'saved'))).toEqual({ end: 'saved' });
    expect(await savePart(part(send, async () => 'same'))).toMatchObject({ end: 'not', text: expect.stringContaining("it wasn't saved") });
    expect(await savePart(part(send, no(LOST)))).toMatchObject({ end: 'unknown', text: expect.stringContaining("we don't know") });
    expect(send).toHaveBeenCalledTimes(3);
  });
  it('someone else saved first: their change is named', async () => {
    expect(await savePart(part(no(CONFLICT), async () => 'other'))).toEqual({ end: 'not', text: 'They changed the offices.' });
  });
  it('Check now gives the same answers later', async () => {
    expect(await lookUp(part(no(LOST), async () => 'saved'))).toEqual({ end: 'saved' });
    expect(await lookUp(part(no(LOST), no(LOST)))).toMatchObject({ end: 'unknown' });
  });
  it('puts what was chosen here on top of what is saved now', () => {
    // From a, b: b was taken off and c chosen here, while someone else gave d.
    expect(onTop(['a', 'b', 'd'], ['a', 'b'], ['a', 'c'])).toEqual(['a', 'c', 'd']);
    // Someone else took a off: it stays off.
    expect(onTop(['b'], ['a', 'b'], ['a', 'b', 'c'])).toEqual(['b', 'c']);
    expect(sameIds(['b', 'a'], ['a', 'b'])).toBe(true);
    expect(sameIds(null, [])).toBe(false);
  });
});
