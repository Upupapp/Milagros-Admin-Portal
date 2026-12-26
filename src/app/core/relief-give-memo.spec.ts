import { reliefCell, rememberGive, rememberedGive } from './relief-give-memo';

const row = (id: string, over: Record<string, unknown> = {}) =>
  ({ intake: { id, item: null }, program: null, operation: null, ...over }) as unknown as Parameters<typeof reliefCell>[0];

describe('matrix G G1.8: what step 2 saved, for the requests list', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  it('names the family’s own choice first, then what step 2 saved, then whether step 2 chose anything', () => {
    expect(reliefCell(row('a', { program: { key: 'p', label: 'Sample program' } }))).toEqual({ text: 'Sample program', unset: false });
    expect(reliefCell(row('a', { intake: { id: 'a', item: { label: 'Sample pack' } } }))).toEqual({ text: 'Sample pack', unset: false });
    expect(reliefCell(row('a'))).toEqual({ text: 'Not chosen yet', unset: true });
    expect(reliefCell(row('a', { operation: { id: 'op', code: 'OP', name: 'Sample relief' } }))).toEqual({
      text: 'Chosen in step 2',
      unset: false,
    });
    rememberGive('a', 'Family food pack · 1 pack');
    expect(reliefCell(row('a'))).toEqual({ text: 'Family food pack · 1 pack', unset: false });
    expect(reliefCell(row('b'))).toEqual({ text: 'Not chosen yet', unset: true });
  });

  it('keeps the latest label per request, and only the most recent requests', () => {
    rememberGive('a', 'Family food pack · 1 pack');
    rememberGive('a', 'Family food pack · 2 packs');
    expect(rememberedGive('a')).toBe('Family food pack · 2 packs');
    rememberGive('', 'ignored');
    rememberGive('c', '  ');
    expect(rememberedGive('c')).toBe('');
    for (let i = 0; i < 305; i++) rememberGive('r' + i, 'Sample ' + i);
    expect(rememberedGive('a')).toBe('');
    expect(rememberedGive('r304')).toBe('Sample 304');
  });

  it('reads nothing from storage it can’t parse', () => {
    sessionStorage.setItem('milagros-admin.relief-give', 'not json');
    expect(rememberedGive('a')).toBe('');
    rememberGive('a', 'Sample pack · 1 pack');
    expect(rememberedGive('a')).toBe('Sample pack · 1 pack');
  });
});
