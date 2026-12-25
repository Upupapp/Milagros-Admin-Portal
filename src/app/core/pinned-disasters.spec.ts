import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AccessService, Person } from './access';
import { ApiError } from './api-client';
import { Disaster, DisasterState, DisastersApi, PinnedDisasters } from './disasters-api';

const person = (id: string): Person => ({ id, name: 'Sample staff', role: 'Staff', superAdmin: true, scope: 'lgu', tabs: {} });
const sample = (id: string, state: DisasterState = 'active') =>
  ({ id, name: 'Sample disaster ' + id, state, started_on: '2026-12-20' }) as Disaster;

/** The list of open disasters behind the menu, the overview and the waiting lists. Each read waits for the spec's answer. */
function setup() {
  const asked: { answer: (...all: Disaster[]) => void; lose: () => void }[] = [];
  const list = vi.fn(
    () =>
      new Promise<{ items: { disaster: Disaster }[] }>((done, fail) =>
        asked.push({
          answer: (...all) => done({ items: all.map((disaster) => ({ disaster })) }),
          lose: () => fail(new ApiError(0, 'NETWORK', 'No line')),
        }),
      ),
  );
  const current = signal(person('a'));
  TestBed.configureTestingModule({
    providers: [
      { provide: DisastersApi, useValue: { list } },
      { provide: AccessService, useValue: { mode: 'api', current } },
    ],
  });
  const pinned = TestBed.inject(PinnedDisasters);
  return { asked, list, current, pinned, open: () => pinned.items().map((d) => d.id) };
}

describe('the open disasters, kept up to date (desk check O3, 25 Dec 2026)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is read again once the answer is a few minutes old, and a read that fails keeps the list there was', async () => {
    const { asked, list, pinned, open } = setup();
    const start = Date.now(),
      now = vi.spyOn(Date, 'now').mockReturnValue(start);
    const first = pinned.refresh();
    asked[0].answer(sample('ada'));
    await first;
    expect(open()).toEqual(['ada']);
    await pinned.refresh();
    expect(list).toHaveBeenCalledTimes(1);

    now.mockReturnValue(start + PinnedDisasters.FRESH_MS);
    const second = pinned.refresh();
    expect(list).toHaveBeenCalledTimes(2);
    asked[1].lose();
    await second;
    expect(open()).toEqual(['ada']);
    expect(pinned.known()).toBe(true);
    expect(pinned.failed()).toBeInstanceOf(ApiError);

    // The next call asks again at once. A colleague ended Ada and started Ben.
    const third = pinned.refresh();
    asked[2].answer(sample('ada', 'completed'), sample('ben'));
    await third;
    expect(open()).toEqual(['ben']);
    expect(pinned.failed()).toBeNull();
  });

  it('is not read, instead of empty, when the first read fails: a list that goes through them fails too', async () => {
    const { asked, pinned } = setup();
    const lost = pinned.open();
    asked[0].lose();
    await expect(lost).rejects.toBeInstanceOf(ApiError);
    expect(pinned.known()).toBe(false);
    const again = pinned.open();
    asked[1].answer();
    expect(await again).toEqual([]);
    expect(pinned.known()).toBe(true);
  });

  it('is asked for once however many pages ask at the same time, and each waits for the answer', async () => {
    const { asked, list, pinned } = setup();
    const menu = pinned.refresh(),
      waiting = pinned.open();
    expect(list).toHaveBeenCalledTimes(1);
    asked[0].answer(sample('ada'));
    await menu;
    expect((await waiting).map((d) => d.id)).toEqual(['ada']);
  });

  it('keeps the newer answer when an older one comes late, and never shows another person’s list', async () => {
    const { asked, current, pinned, open } = setup();
    const slow = pinned.refresh(),
      afterStart = pinned.refresh(true);
    asked[1].answer(sample('ada'), sample('ben'));
    await afterStart;
    asked[0].answer(sample('ada'));
    await slow;
    expect(open()).toEqual(['ada', 'ben']);

    current.set(person('b'));
    const theirs = pinned.refresh();
    expect(open()).toEqual([]);
    expect(pinned.known()).toBe(false);
    asked[2].answer(sample('ben'));
    await theirs;
    expect(open()).toEqual(['ben']);
  });
});
