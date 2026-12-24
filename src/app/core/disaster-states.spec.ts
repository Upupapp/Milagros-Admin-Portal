import { eventChoice, isEnded, openFirst, readDisasterStates } from './disaster-states';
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
});
