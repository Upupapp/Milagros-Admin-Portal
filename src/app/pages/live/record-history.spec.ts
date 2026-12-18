import { changedFields, valueWords } from './record-history';

describe('Record history: what a change did, field by field (owner, 18 Dec 2026)', () => {
  it('shows only the fields whose value changed, in words, without bookkeeping fields', () => {
    const out = changedFields({
      before: { name: 'Old desk', version: 3, updated_at: '2026-12-17T01:00:00Z', role: 'Content editor' },
      after: { name: 'New desk', version: 4, updated_at: '2026-12-18T01:00:00Z', role: 'Content editor' },
    });
    expect(out).toEqual([{ label: 'Name', before: 'Old desk', after: 'New desk', note: undefined }]);
  });
  it('reads access as section names and lists as words', () => {
    expect(valueWords('tabs', { sakuna: { subs: [], items: {} } })).toBe('Sakuna');
    expect(valueWords('scope', ['Tawad', 'Bara'])).toBe('Tawad, Bara');
    expect(valueWords('disabled', true)).toBe('Yes');
    expect(valueWords('note', null)).toBe('—');
  });
  it('says which sections changed inside when the section list reads the same', () => {
    const out = changedFields({
      before: { tabs: { sakuna: { subs: ['a'], items: {} }, support: { subs: [], items: {} } } },
      after: { tabs: { sakuna: { subs: ['a', 'b'], items: {} }, support: { subs: [], items: {} } } },
    });
    expect(out[0].label).toBe('What they can do');
    expect(out[0].note).toBe('Pages or actions changed in Sakuna');
  });
  it('words the whole LGU and office fills', () => {
    expect(valueWords('scope', 'lgu')).toBe('Whole LGU');
    expect(valueWords('office_access', [{}, {}])).toBe('Set in 2 Sakuna sections');
  });
  it('has nothing to show when the entry kept no before or after', () => {
    expect(changedFields({ before: undefined, after: { name: 'x' } })).toEqual([]);
  });
});
