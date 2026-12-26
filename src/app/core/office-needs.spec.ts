import { ApiError } from './api-client';
import { DOMAINS, domainSpec, noHolding, type DomainSpec, type Holding } from './office-access-api';
import {
  OfficeFill,
  fillLine,
  listed,
  needingOffice,
  officeState,
  officesOfRole,
  type FillIo,
  type FillLine,
  type OfficeWho,
} from './office-needs';

const spec = (key: string) => domainSpec(key)!;
const MSWDO = { id: 'o-mswdo', name: 'Municipal Social Welfare and Development Office' };
const MDRRMO = { id: 'o-mdrrmo', name: 'Municipal Disaster Risk Reduction and Management Office' };
const OFFICES = [MSWDO, MDRRMO];

/** Someone who can open these Sakuna sections. */
function who(id: string, keys: string[], more: Partial<OfficeWho> = {}): OfficeWho & { name: string } {
  const specs = keys.map(spec);
  return {
    person_id: id,
    name: id,
    super_admin: false,
    disabled_at: null,
    role_key: 'staff',
    person: { tabs: { sakuna: { subs: specs.map((d) => d.slug), items: Object.fromEntries(specs.map((d) => [d.item, ['View']])) } } },
    ...more,
  };
}
const holds = (d: DomainSpec, id: string, office_ids: string[], version = 1): Holding => ({ ...noHolding(id, d), office_ids, version });

describe('who needs an office (core/office-needs.ts)', () => {
  const d = spec('relief');

  it('tells an empty list from a section that is closed, an office that waits, and a role set to no office', () => {
    const staff = who('a', ['relief']);
    expect(officeState(staff, d, undefined)).toBe('needs');
    expect(officeState(staff, d, holds(d, 'a', []))).toBe('needs');
    expect(officeState(staff, d, holds(d, 'a', ['o-mswdo']))).toBe('has');
    expect(officeState(who('a', []), d, undefined)).toBe('closed');
    expect(officeState(who('a', []), d, holds(d, 'a', ['o-mswdo']))).toBe('waiting');
    // View on the section is what opens it: its menu entry alone doesn't.
    const menuOnly = who('a', [], { person: { tabs: { sakuna: { subs: [d.slug], items: {} } } } });
    expect(officeState(menuOnly, d, undefined)).toBe('closed');
    expect(officeState(who('sa', [], { super_admin: true }), d, undefined)).toBe('every');
    // Nobody works with an account that is turned off, whatever it still has.
    expect(officeState(who('a', ['relief'], { disabled_at: '2026-12-01T00:00:00.000Z' }), d, undefined)).toBe('off');
  });

  it('takes "No office" on a role with an office for a decision, and on a role without one for nothing chosen yet', () => {
    const none = { relief: { mode: 'none' as const, office_ids: [] } };
    expect(officeState(who('a', ['relief']), d, undefined, { office: MSWDO.name, offices: none })).toBe('by-role');
    expect(officeState(who('a', ['relief']), d, undefined, { office: ' ', offices: none })).toBe('needs');
    // An office given by hand still counts.
    expect(officeState(who('a', ['relief']), d, holds(d, 'a', ['o-mswdo']), { office: MSWDO.name, offices: none })).toBe('has');
  });

  it('gives the number for the button on Admin users from the lists that page has already', () => {
    const lists = DOMAINS.filter((x) => !x.superAdminOnly).map((x) => ({ d: x, holdings: new Map<string, Holding>() }));
    lists.find((l) => l.d.key === 'command')!.holdings.set('b', holds(spec('command'), 'b', ['o-mdrrmo']));
    const staff = [
      who('a', ['command', 'damage']),
      who('b', ['command']),
      who('off', ['command'], { disabled_at: '2026-12-01T00:00:00.000Z' }),
      who('sa', ['command'], { super_admin: true }),
      who('none', []),
      // No list was read for relief here, so nothing is said about it.
      who('r', ['relief']),
    ];
    const need = needingOffice(staff, lists);
    expect([...need.keys()]).toEqual(['a']);
    expect(need.get('a')!.map((x) => x.label)).toEqual(['Incident reports', 'Damage & needs']);
    const role = { office: MSWDO.name, offices: { command: { mode: 'none' as const, office_ids: [] } } };
    expect(
      needingOffice(staff, lists, () => role)
        .get('a')!
        .map((x) => x.label),
    ).toEqual(['Damage & needs']);
  });

  it('takes the offices a role gives, and says why it gives none', () => {
    const own = { office: '  municipal social welfare and development office ' };
    expect(officesOfRole(d, own, OFFICES)).toEqual({ ids: ['o-mswdo'], why: '' });
    expect(officesOfRole(d, { ...own, offices: { relief: { mode: 'all', office_ids: [] } } }, OFFICES).ids).toEqual([
      'o-mdrrmo',
      'o-mswdo',
    ]);
    // An office on the role that is no longer in the list isn't sent: the server would refuse the whole save.
    const list = { relief: { mode: 'list' as const, office_ids: ['o-gone', 'o-mdrrmo'] } };
    expect(officesOfRole(d, { ...own, offices: list }, OFFICES).ids).toEqual(['o-mdrrmo']);
    expect(officesOfRole(d, { office: 'Office of the Mayor' }, OFFICES)).toEqual({ ids: [], why: 'unlisted' });
    expect(officesOfRole(d, { office: '' }, OFFICES)).toEqual({ ids: [], why: 'none' });
    expect(officesOfRole(d, null, OFFICES)).toEqual({ ids: [], why: 'unknown' });
  });

  it('joins names as people write them', () => {
    expect([listed([]), listed(['A']), listed(['A', 'B']), listed(['A', 'B', 'C'])]).toEqual(['', 'A', 'A and B', 'A, B and C']);
  });
});

describe('giving offices to several people (OfficeFill)', () => {
  const lost = () => new ApiError(0, 'NETWORK', 'Network error');
  /** A server that keeps what is saved, and answers as `on` says. */
  function server(on: { save?: (line: FillLine, nth: number) => void; profile?: (id: string) => void; held?: () => void } = {}) {
    const rows = new Map<string, Holding>(),
      sent: string[] = [];
    const io: FillIo = {
      async profile(id) {
        sent.push('profile ' + id);
        on.profile?.(id);
        return 'profile-' + id;
      },
      async save(line, profileId) {
        sent.push(`${line.d.key} ${line.person_id} v${line.version}${profileId ? ' ' + profileId : ''}`);
        on.save?.(line, sent.length);
        const row = rows.get(line.d.key + line.person_id);
        if ((row?.version ?? 0) !== line.version) throw new ApiError(409, 'VERSION_CONFLICT', '');
        rows.set(line.d.key + line.person_id, {
          ...noHolding(line.person_id, line.d),
          office_ids: line.office_ids,
          version: line.version + 1,
        });
      },
      async held(d) {
        sent.push('read ' + d.key);
        on.held?.();
        return new Map([...rows].filter(([k]) => k.startsWith(d.key)).map(([, h]) => [h.person_id, h]));
      },
    };
    return { io, rows, sent };
  }
  const line = (id: string, key = 'command', office = 'o-mswdo') => fillLine({ person_id: id, name: id }, spec(key), [office]);
  const states = (f: OfficeFill) => f.lines().map((l) => l.state);

  it('saves one after the other, reads a staff profile once, and keeps what stands beside the offices', async () => {
    const s = server();
    const f = new OfficeFill(s.io, [line('a'), line('a', 'evacuation'), line('a', 'relief'), line('b')]);
    expect(f.left()).toBe(4);
    await f.go();
    expect(states(f)).toEqual(['saved', 'saved', 'saved', 'saved']);
    expect(s.sent).toEqual(['command a v0', 'profile a', 'evacuation a v0 profile-a', 'relief a v0 profile-a', 'command b v0']);
    expect([f.running(), f.stopped(), f.left()]).toEqual([false, '', 0]);
    // Someone with no row yet sees every disaster; that is what stands beside a first office for Incident reports.
    expect(f.lines()[0].extra).toBeNull();
    expect(f.lines()[1].extra).toEqual([]);
  });

  it('a lost answer: what the list says decides, and nothing is sent twice when it was saved', async () => {
    let first = true;
    const s = server();
    const save = s.io.save;
    s.io.save = async (l, p) => {
      await save(l, p);
      if (first) {
        first = false;
        throw lost();
      }
    };
    const f = new OfficeFill(s.io, [line('a'), line('b')]);
    await f.go();
    expect(states(f)).toEqual(['saved', 'saved']);
    expect(s.sent).toEqual(['command a v0', 'read command', 'command b v0']);
  });

  it('a lost answer for a save that never arrived: it is sent once more on the same version', async () => {
    let first = true;
    const s = server({
      save: () => {
        if (first) {
          first = false;
          throw lost();
        }
      },
    });
    const f = new OfficeFill(s.io, [line('a')]);
    await f.go();
    expect(states(f)).toEqual(['saved']);
    expect(s.sent).toEqual(['command a v0', 'read command', 'command a v0']);
  });

  it('no connection at all: it stops, never says "failed", and goes on later from there', async () => {
    let down = false;
    const s = server({
      save: (l) => {
        if (l.person_id === 'b') down = true;
        if (down) throw lost();
      },
      held: () => {
        if (down) throw lost();
      },
    });
    const f = new OfficeFill(s.io, [line('a'), line('b'), line('c')]);
    await f.go();
    expect(states(f)).toEqual(['saved', 'unknown', 'waiting']);
    expect([f.stopped(), f.left(), f.running()]).toEqual(['The connection dropped.', 2, false]);
    // Still down: the one without an answer is looked up first, and nothing more is sent.
    const before = s.sent.length;
    await f.go();
    expect(s.sent.slice(before)).toEqual(['read command']);
    expect(states(f)).toEqual(['saved', 'unknown', 'waiting']);
    // Back again, and it did arrive in the meantime.
    down = false;
    s.rows.set('commandb', holds(spec('command'), 'b', ['o-mswdo']));
    s.io.save = async (l) => void s.rows.set('command' + l.person_id, holds(l.d, l.person_id, l.office_ids));
    await f.go();
    expect(states(f)).toEqual(['saved', 'saved', 'saved']);
    expect(f.stopped()).toBe('');
  });

  it('someone else was faster: an office they gave stays, and a row they emptied is saved on its new version', async () => {
    const s = server();
    s.rows.set('commanda', holds(spec('command'), 'a', ['o-mdrrmo'], 3));
    s.rows.set('commandb', { ...holds(spec('command'), 'b', [], 7), extra: ['ev-1'] });
    const f = new OfficeFill(s.io, [line('a'), line('b')]);
    await f.go();
    expect(states(f)).toEqual(['had', 'saved']);
    expect(s.rows.get('commanda')!.office_ids).toEqual(['o-mdrrmo']);
    expect(f.lines()[1]).toMatchObject({ version: 7, extra: ['ev-1'] });
  });

  it('one person refused: the reason stands with them and the others go on', async () => {
    const s = server({
      save: (l) => {
        if (l.person_id === 'a') throw new ApiError(409, 'ASSIGNMENT_TARGET_DISABLED', '');
      },
      profile: (id) => {
        if (id === 'b') throw new ApiError(404, 'NOT_FOUND', '');
      },
    });
    const f = new OfficeFill(s.io, [line('a'), line('b', 'relief'), line('c')]);
    await f.go();
    expect(states(f)).toEqual(['refused', 'refused', 'saved']);
    expect(f.lines()[0].why).toContain('turned off');
    expect(f.lines()[1].why).not.toBe('');
    expect([f.stopped(), f.left()]).toEqual(['', 0]);
  });

  it('a save the server breaks on twice is passed over, so it never holds up the others', async () => {
    const s = server({
      save: (l) => {
        if (l.person_id === 'a') throw new ApiError(500, 'INTERNAL', '');
      },
    });
    const f = new OfficeFill(s.io, [line('a'), line('b')]);
    await f.go();
    expect(states(f)).toEqual(['refused', 'saved']);
    expect(f.lines()[0].why).toContain("couldn't save this one");
  });

  it('no longer allowed, too many tries, or no answer for the profile: it stops there and the rest stays to do', async () => {
    for (const e of [new ApiError(403, 'FORBIDDEN', ''), new ApiError(429, 'RATE_LIMITED', '', undefined, 30)]) {
      const s = server({
        save: (l) => {
          if (l.person_id === 'b') throw e;
        },
      });
      const f = new OfficeFill(s.io, [line('a'), line('b'), line('c')]);
      await f.go();
      expect(states(f)).toEqual(['saved', 'waiting', 'waiting']);
      expect(f.stopped()).not.toBe('');
    }
    const s = server({
      profile: () => {
        throw lost();
      },
    });
    const f = new OfficeFill(s.io, [line('a', 'relief')]);
    await f.go();
    // Nothing was sent, so this is no "we don't know".
    expect([states(f), f.stopped()]).toEqual([['waiting'], 'The connection dropped.']);
  });

  it('Stop ends it after the save under way, and a page that was left sends nothing more', async () => {
    const s = server();
    const f = new OfficeFill(s.io, [line('a'), line('b')]);
    const run = f.go();
    f.stop();
    await run;
    expect(states(f)).toEqual(['saved', 'waiting']);
    expect(f.stopped()).toBe('You stopped it.');
    await f.go();
    expect(states(f)).toEqual(['saved', 'saved']);

    const g = new OfficeFill(server().io, [line('a'), line('b')]);
    const going = g.go();
    g.leave();
    await going;
    expect(states(g)).toEqual(['saved', 'waiting']);
    await g.go();
    expect(states(g)).toEqual(['saved', 'waiting']);
  });

  it('pressed twice, it runs once', async () => {
    const s = server();
    const f = new OfficeFill(s.io, [line('a')]);
    await Promise.all([f.go(), f.go()]);
    expect(s.sent).toEqual(['command a v0']);
  });
});
