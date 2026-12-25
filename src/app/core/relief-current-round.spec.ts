import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { until } from '../../testing/until';
import { AccessService } from './access';
import { API_CONFIG } from './api-config';
import { ApiError } from './api-client';
import { CurrentRound, canStartRound, type CurrentRoundRow } from './relief-current-round';
import { ReliefOperationsApi } from './relief-operations-api';
import { SuperAdminRelief } from './super-admin-relief';

const row = (canMove: boolean): CurrentRoundRow => ({
  program: { key: 'sample', label: 'Sample relief program' },
  cycleId: '00000000-0000-4000-8000-0000000000c1',
  label: 'Sample relief operation',
  opens_at: '2026-12-01T00:00:00+08:00',
  closes_at: '2027-03-01T00:00:00+08:00',
  office_id: '00000000-0000-4000-8000-0000000000a1',
  open: true,
  canMove,
});

describe('canStartRound (relief plan B2)', () => {
  it('needs Manage relief catalogue and the right to move every relief program', () => {
    expect(canStartRound(true, [row(true), row(true)])).toBe(true);
    expect(canStartRound(true, [row(true), row(false)])).toBe(false);
    expect(canStartRound(false, [row(true)])).toBe(false);
  });
  it('lets a catalogue holder start the first operation when no program gives relief yet (19 Dec 2026)', () => {
    expect(canStartRound(true, [])).toBe(true);
    expect(canStartRound(false, [])).toBe(false);
  });
  it('does not offer the first operation when the programs could not all be read', () => {
    expect(canStartRound(true, [], false)).toBe(false);
    expect(canStartRound(true, [row(true)], false)).toBe(true);
  });
  it('does not offer it to someone who can open no relief program: no program would join it (25 Dec 2026)', () => {
    expect(canStartRound(true, [], true, false)).toBe(false);
    expect(canStartRound(true, [row(true)], true, false)).toBe(true);
  });
  it('waits while the programs are still being read', () => {
    expect(canStartRound(true, null)).toBe(false);
  });
});

describe('D3 (25 Dec 2026): the answer belongs to the person it was read for, and is read again once it is old', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });
  /** One program's published allowance, giving relief in the operation of that name. */
  const rule = (operation: string) => ({
    head: { active: { material: { cycle_id: operation, items: [] } } },
    options: {
      items: [],
      cycles: [
        {
          id: operation,
          label: operation,
          active: true,
          opens_at: '2026-12-01T00:00:00+08:00',
          closes_at: '2027-12-01T00:00:00+08:00',
          office: { id: 'office' },
        },
      ],
    },
    capabilities: { save_draft: { allowed: true } },
  });
  /** `server.gives` is the operation the person's one program gives relief in; null: the person can open no program. */
  function setup() {
    const server = { gives: 'Sample operation A' as string | null, down: false },
      person = signal({ id: 'first' }),
      signedIn = signal<{ id: string } | null>({ id: 'first' }),
      opened = signal(0),
      programs = vi.fn(async () => {
        if (server.down) throw new ApiError(0, 'NETWORK', 'lost');
        return {
          items: server.gives
            ? [{ program: { key: 'tulong_food', label: 'Food / Relief Assistance' }, can_open: { allowed: true, reasons: [] } }]
            : [],
          next_cursor: null,
        };
      }),
      rules = vi.fn(async (): Promise<unknown> => rule(server.gives!));
    TestBed.configureTestingModule({
      providers: [
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'https://api.test/api/v1' } },
        { provide: AccessService, useValue: { current: person, signedIn } },
        { provide: SuperAdminRelief, useValue: { opened } },
        { provide: ReliefOperationsApi, useValue: { programs, rules } },
      ],
    });
    const round = TestBed.inject(CurrentRound);
    return { server, person, signedIn, opened, programs, rules, round, names: () => round.rows()?.map((r) => r.label) ?? null };
  }

  it('the next person on a shared computer never sees the last one’s answer, and gets their own', async () => {
    const x = setup();
    x.server.gives = null;
    await x.round.load();
    expect([x.names(), x.round.complete()]).toEqual([[], true]);
    // The first person signs out and the next one signs in, in the same tab.
    x.server.gives = 'Sample operation A';
    x.signedIn.set({ id: 'second' });
    x.person.set({ id: 'second' });
    const reading = x.round.load();
    expect([x.names(), x.round.complete()]).toEqual([null, false]);
    await reading;
    expect(x.names()).toEqual(['Sample operation A']);
    // View as is another person too.
    x.person.set({ id: 'third' });
    void x.round.load();
    expect(x.names()).toBeNull();
  });

  it('reads again after the portal gave the Super Admin the relief offices and programs', async () => {
    const x = setup();
    x.server.gives = null;
    await x.round.load();
    x.server.gives = 'Sample operation A';
    x.opened.set(1);
    await x.round.load();
    expect(x.names()).toEqual(['Sample operation A']);
  });

  it('reads once for the relief pages opened close together, and again after five minutes', async () => {
    const x = setup(),
      start = Date.now(),
      now = vi.spyOn(Date, 'now').mockReturnValue(start);
    await x.round.load();
    now.mockReturnValue(start + 4 * 60_000);
    await x.round.load();
    expect(x.programs).toHaveBeenCalledTimes(1);
    // Another computer closed that operation and started the next one.
    x.server.gives = 'Sample operation B';
    now.mockReturnValue(start + 6 * 60_000);
    const reading = x.round.load();
    // The page keeps what it shows while it reads.
    expect(x.names()).toEqual(['Sample operation A']);
    await reading;
    expect(x.names()).toEqual(['Sample operation B']);
    // Reading again because the answer is old, with no signal: the last full answer stays.
    x.server.down = true;
    now.mockReturnValue(start + 12 * 60_000);
    await x.round.load();
    expect([x.names(), x.round.complete()]).toEqual([['Sample operation B'], true]);
    expect(x.programs).toHaveBeenCalledTimes(3);
  });

  it('P3-7 (26 Dec 2026): Refresh with no signal keeps the last full answer, says from when it is, and the next page asks again', async () => {
    const x = setup(),
      start = Date.now(),
      now = vi.spyOn(Date, 'now').mockReturnValue(start);
    await x.round.load();
    expect([x.round.stale(), x.round.shownAt()]).toEqual([false, start]);
    x.server.down = true;
    now.mockReturnValue(start + 60_000);
    await x.round.load(true);
    expect([x.names(), x.round.complete(), x.round.stale(), x.round.shownAt()]).toEqual([['Sample operation A'], true, true, start]);
    // The next relief page that opens doesn't take the kept answer for a new one.
    x.server.down = false;
    x.server.gives = 'Sample operation B';
    await x.round.load();
    expect([x.names(), x.round.stale(), x.round.shownAt()]).toEqual([['Sample operation B'], false, start + 60_000]);
    // Another person never gets the kept answer.
    x.server.down = true;
    x.person.set({ id: 'second' });
    await x.round.load(true);
    expect([x.names(), x.round.complete(), x.round.stale(), x.round.shownAt()]).toEqual([[], false, false, null]);
  });

  it('P3-7: after a program was moved to another operation the older answer is not kept when the read fails', async () => {
    const x = setup();
    await x.round.load();
    x.server.down = true;
    await x.round.load(true, true);
    expect([x.names(), x.round.complete(), x.round.stale()]).toEqual([[], false, false]);
  });

  it('asks again at once after a read that failed, so "Now giving" isn’t gone for five minutes', async () => {
    const x = setup();
    x.server.down = true;
    await x.round.load();
    expect([x.names(), x.round.complete()]).toEqual([[], false]);
    x.server.down = false;
    await x.round.load();
    expect([x.names(), x.round.complete()]).toEqual([['Sample operation A'], true]);
  });

  it('an older read that ends last never replaces the newer answer, and whoever waits for it gets the newer one', async () => {
    const x = setup(),
      answers: ((operation: string) => void)[] = [];
    x.rules.mockImplementation(() => new Promise((done) => answers.push((operation) => done(rule(operation)))));
    const older = x.round.load();
    await until(() => answers.length === 1);
    const newer = x.round.load(true);
    await until(() => answers.length === 2);
    let olderEnded = false;
    void older.then(() => (olderEnded = true));
    answers[1]!('Sample operation B');
    await newer;
    expect(x.names()).toEqual(['Sample operation B']);
    expect(olderEnded).toBe(false);
    answers[0]!('Sample operation A');
    await older;
    expect(x.names()).toEqual(['Sample operation B']);
  });
});
