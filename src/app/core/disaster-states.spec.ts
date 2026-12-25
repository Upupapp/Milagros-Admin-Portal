import { NO_STATES, currentFirst, eventChoice, isEnded, onlyOpen, openFirst, readDisasterStates, saysEnded } from './disaster-states';
import type { DisasterItem, DisasterState } from './disasters-api';

const item = (id: string, state: DisasterState) => ({ disaster: { id, state } }) as unknown as DisasterItem;

describe('disaster pickers mark ended disasters and list open ones first (matrix G)', () => {
  it('reads each disaster’s state, or nothing when the person may not read the register or the read fails', async () => {
    const api = { list: async () => ({ items: [item('ben', 'active'), item('carina', 'completed')] }) };
    const states = await readDisasterStates(api, true);
    expect(isEnded(states, 'carina')).toBe(true);
    expect(isEnded(states, 'ben')).toBe(false);
    expect((await readDisasterStates(api, false)).size).toBe(0);
    expect((await readDisasterStates({ list: () => Promise.reject(new Error('down')) }, true)).size).toBe(0);
  });

  it('puts the open disasters first, keeping the order given in each group, and names the ended ones', () => {
    const states = new Map<string, DisasterState>([
      ['carina', 'completed'],
      ['ben', 'active'],
      ['shear', 'completed'],
      ['ada', 'monitoring'],
    ]);
    const list = [
      { id: 'carina', name: 'Typhoon Carina' },
      { id: 'ben', name: 'Typhoon Ben' },
      { id: 'shear', name: 'Shear line flooding' },
      { id: 'ada', name: 'Typhoon Ada' },
      { id: 'unknown', name: 'Not in the register' },
    ];
    expect(openFirst(list, states).map((e) => e.id)).toEqual(['ben', 'ada', 'unknown', 'carina', 'shear']);
    expect(eventChoice(list[0], states)).toBe('Typhoon Carina (ended)');
    expect(eventChoice(list[1], states)).toBe('Typhoon Ben');
    expect(openFirst(list, new Map()).map((e) => e.id)).toEqual(list.map((e) => e.id));
  });

  it('live test F4.1, FI-39 (24 Dec 2026): the server’s own open and state win over the register, which stays the fallback', () => {
    const register = new Map<string, DisasterState>([
      ['ben', 'completed'],
      ['shear', 'active'],
    ]);
    const list = [
      { id: 'shear', name: 'Shear line flooding', state: 'completed' as const, open: false, ended_on: '2026-12-22' },
      { id: 'ben', name: 'Typhoon Ben', state: 'active' as const, open: true, ended_on: null },
      { id: 'carina', name: 'Typhoon Carina' },
    ];
    expect(isEnded(register, list[0])).toBe(true);
    expect(isEnded(register, list[1])).toBe(false);
    // Without the server's fields, the register (or an id alone) decides as before.
    expect(isEnded(new Map([['carina', 'completed']]), list[2])).toBe(true);
    expect(isEnded(register, 'ben')).toBe(true);
    expect(isEnded(NO_STATES, { id: 'x', state: 'completed' })).toBe(true);
    expect(openFirst(list, NO_STATES).map((e) => e.id)).toEqual(['ben', 'carina', 'shear']);
    expect(eventChoice(list[0], NO_STATES)).toBe('Shear line flooding (ended)');
    expect(eventChoice(list[1], register)).toBe('Typhoon Ben');
  });

  it('live run L1.2: a new report lists the current disasters first, newest first, then the ended ones', () => {
    const list = [
      { id: 'drought', name: 'El Niño drought', started_on: '2026-12-24' },
      { id: 'ada', name: 'Typhoon Ada', started_on: '2026-12-20' },
      { id: 'shear', name: 'Shear line flooding', started_on: '2026-01-05' },
      { id: 'ben', name: 'Typhoon Ben', started_on: '2026-12-22' },
    ];
    const register = new Map<string, DisasterState>([
      ['drought', 'completed'],
      ['shear', 'completed'],
      ['ada', 'monitoring'],
      ['ben', 'active'],
    ]);
    expect(currentFirst(list, register).map((e) => e.id)).toEqual(['ben', 'ada', 'drought', 'shear']);
    // Nobody says which are over: by start date alone.
    expect(currentFirst(list, NO_STATES).map((e) => e.id)).toEqual(['drought', 'ben', 'ada', 'shear']);
    expect(list[0].id).toBe('drought');
    expect(saysEnded(list)).toBe(false);
    expect(saysEnded([{ id: 'ben', open: true }])).toBe(true);
  });

  it('FI-39: the one disaster still going on, only when the server marks them and exactly one is open', () => {
    const ben = { id: 'ben', open: true },
      ada = { id: 'ada', open: true },
      shear = { id: 'shear', open: false };
    expect(onlyOpen([shear, ben])).toBe('ben');
    expect(onlyOpen([ben, ada, shear])).toBe('');
    expect(onlyOpen([shear])).toBe('');
    expect(onlyOpen([{ id: 'old1' }, { id: 'old2' }])).toBe('');
    expect(onlyOpen([{ id: 'old' }])).toBe('');
    expect(onlyOpen([{ id: 'one', state: 'active' }])).toBe('one');
  });
});
