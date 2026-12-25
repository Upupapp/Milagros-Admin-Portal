import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../core/api-client';
import { until } from '../../../testing/until';
import { ListRead, ListReader, PASS_LIMIT_MS, RunList } from './list-reader';

/**
 * Desk check O2 (25 Dec 2026): the lists behind "Waiting for me" and Upkeep were read once, so a page left open said that nothing
 * waits long after something was sent. They are read again now, and a read that fails never looks like an empty list.
 */
type Kind = 'closures' | 'handovers';
interface Row {
  kind: Kind;
  key: string;
}
type Read = () => ListRead<Row>;
const row = (kind: Kind, key: string): Row => ({ kind, key });

class Lists extends ListReader<Kind, Row> {
  person = 'staff';
  may: Record<Kind, boolean> = { closures: true, handovers: true };
  closures = vi.fn<Read>(async () => ({ rows: [row('closures', 'c1')] }));
  handovers = vi.fn<Read>(async () => ({ rows: [row('handovers', 'h1')] }));
  constructor() {
    super([
      { key: 'closures', label: 'Closures to review', word: 'Closure' },
      { key: 'handovers', label: 'Handovers sent to you', word: 'Handover' },
    ]);
  }
  protected allowed() {
    return this.may;
  }
  protected who() {
    return this.person;
  }
  protected begin() {}
  protected readLists(_s: AbortSignal, run: RunList<Kind, Row>) {
    run('closures', this.closures);
    run('handovers', this.handovers);
  }
}
const lists = () => TestBed.runInInjectionContext(() => new Lists());
const keys = (r: Lists) =>
  r
    .rows()
    .map((x) => x.key)
    .sort();
const lost = async () => {
  throw new ApiError(0, 'NETWORK', 'No answer');
};
async function read() {
  const r = lists();
  r.load();
  await until(() => !r.loading().length);
  return r;
}

describe('the lists behind the Sakuna overview’s Waiting for me and Upkeep', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('a later read that fails keeps the rows and says since when they are, until one gets through', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T02:41:00Z') }); // 10:41 AM in Milagros
    const r = await read();
    expect(keys(r)).toEqual(['c1', 'h1']);
    vi.setSystemTime(new Date('2026-12-25T02:46:00Z'));
    r.closures.mockImplementation(lost);
    r.handovers.mockImplementation(async () => ({ rows: [row('handovers', 'h2')] }));
    expect(await r.again()).toBe(false);
    expect(keys(r)).toEqual(['c1', 'h2']);
    expect(r.notes()).toEqual(['Could not update since 10:41 AM: closures to review.']);
    expect(r.failed()).toBe(true);
    expect([r.staleSince(['closures', 'handovers']), r.staleSince(['handovers'])]).toEqual(['10:41 AM', '']);
    r.closures.mockImplementation(async () => ({ rows: [] }));
    r.retry();
    expect(r.loading().map((k) => k.key)).toEqual(['closures']);
    await until(() => !r.loading().length);
    expect([keys(r), r.notes(), r.failed()]).toEqual([['h2'], [], false]);
  });

  it('a list that never answered says so and leaves the others standing', async () => {
    const r = lists();
    r.closures.mockImplementation(lost);
    r.load();
    await until(() => !r.loading().length);
    expect(keys(r)).toEqual(['h1']);
    expect(r.failed()).toBe(true);
    expect(r.notes()[0]).toContain('Closures to review could not be read.');
  });

  it('a list the server refuses is left out, like the lists outside the person’s access', async () => {
    const r = lists();
    r.handovers.mockImplementation(async () => {
      throw new ApiError(403, 'NO_ACCESS', 'Not in your access');
    });
    r.load();
    await until(() => !r.loading().length);
    expect(r.kinds().map((k) => k.key)).toEqual(['closures']);
    expect([r.notes(), r.failed()]).toEqual([[], false]);
  });

  it('C10 (25 Dec 2026): a list this server doesn’t have yet is left out, not called empty or failed, and shows once the server has it', async () => {
    const r = lists();
    r.handovers.mockImplementation(async () => null);
    r.load();
    await until(() => !r.loading().length);
    expect(r.kinds().map((k) => k.key)).toEqual(['closures']);
    expect([keys(r), r.notes(), r.failed()]).toEqual([['c1'], [], false]);
    r.handovers.mockImplementation(async () => ({ rows: [row('handovers', 'h1')] }));
    expect(await r.again()).toBe(true);
    expect(r.kinds().map((k) => k.key)).toEqual(['closures', 'handovers']);
    expect(keys(r)).toEqual(['c1', 'h1']);
  });

  it('on a line that hangs, "Still reading" ends in a list that could not be read', async () => {
    vi.useFakeTimers();
    const r = lists();
    r.closures.mockImplementation(() => new Promise(() => {}));
    r.load();
    await vi.advanceTimersByTimeAsync(PASS_LIMIT_MS - 1000);
    expect(r.loading().map((k) => k.key)).toEqual(['closures']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.loading()).toEqual([]);
    expect(r.notes()[0]).toContain('Closures to review could not be read.');
    expect(keys(r)).toEqual(['h1']);
  });

  it('the same person’s lists are read once on opening; somebody else starts afresh', async () => {
    const r = await read();
    r.load();
    expect(r.closures).toHaveBeenCalledTimes(1);
    r.person = 'someone else';
    r.load();
    expect(keys(r)).toEqual([]);
    await until(() => !r.loading().length);
    expect(r.closures).toHaveBeenCalledTimes(2);
  });

  it('while the part is open the lists are read again every few minutes, and at once when it is opened again later', async () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const r = lists();
    r.load();
    const stop = r.watch();
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(r.closures).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(r.closures).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(r.closures).toHaveBeenCalledTimes(2);
    r.watch()();
    expect(r.closures).toHaveBeenCalledTimes(3);
  });
});
