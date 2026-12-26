import { STOCK_STATUS, stockStatus, useFirst } from './relief-stock-status';

const now = Date.parse('2026-12-21T10:00:00+08:00');
const declared = { state: 'declared' } as never;
const lot = (
  balance: Partial<Record<'on_hand' | 'reserved' | 'quarantined' | 'available', string | null> & { low_stock: boolean | null }>,
  over = {},
) => ({
  opening: declared,
  expiry_kind: 'known' as const,
  expires_on: '2027-06-30',
  balance: { on_hand: '10', reserved: '0', quarantined: '0', available: '10', low_stock: false as boolean | null, ...balance },
  ...over,
});

describe('one word for a batch’s stock (redesign brief, 21 Dec 2026)', () => {
  it('reads In stock (available), Low and Out from what is left to give', () => {
    expect(stockStatus(lot({}), now)).toBe('available');
    expect(
      stockStatus(
        lot(
          { available: '2', on_hand: '2' },
          { balance: { on_hand: '2', reserved: '0', quarantined: '0', available: '2', low_stock: true } },
        ),
        now,
      ),
    ).toBe('low');
    expect(stockStatus(lot({ on_hand: '5', reserved: '5', available: '0' }), now)).toBe('out');
    expect(stockStatus(lot({ on_hand: '0', available: '0.000' }), now)).toBe('out');
  });

  it('never shows stock the server keeps back as a status of its own: what is free decides (Ella, 22 Dec 2026)', () => {
    expect(stockStatus(lot({ on_hand: '6', quarantined: '6', available: '0' }), now)).toBe('out');
    expect(stockStatus(lot({ on_hand: '6', quarantined: '2', available: '4' }), now)).toBe('available');
    for (const s of Object.values(STOCK_STATUS)) expect(s.label + ' ' + s.title).not.toMatch(/set aside|set-aside|quarantin/i);
  });

  it('never calls a batch nobody counted Out: it is Uncounted', () => {
    expect(stockStatus(lot({}, { opening: { state: 'unknown', declaration: null } }), now)).toBe('uncounted');
    expect(stockStatus(lot({ on_hand: null, available: null }), now)).toBe('uncounted');
  });

  it('marks a batch past its expiry day (Manila) Expired, whatever it holds', () => {
    expect(stockStatus(lot({}, { expires_on: '2026-12-20' }), now)).toBe('expired');
    expect(stockStatus(lot({}, { expires_on: '2026-12-21' }), now)).toBe('available');
    expect(stockStatus(lot({}, { expiry_kind: 'unknown', expires_on: null }), now)).toBe('available');
  });

  it('has a label, a tone and a plain sentence for every word', () => {
    for (const s of Object.values(STOCK_STATUS)) {
      // One or two plain words (Not counted: the Status filter's names, 22 Dec 2026).
      expect(s.label).toMatch(/^[A-Z][a-z]+( [a-z]+)?$/);
      expect(s.tone).toMatch(/^tone-/);
      expect(s.title).toMatch(/\.$/);
    }
  });
});

// DR-54 (Sakuna data review, 24 Dec 2026): goods that expire within 3 months are given first. Sample data only.
describe('DR-54: Use first', () => {
  it('marks a batch that expires within 3 months and can still be given', () => {
    expect(useFirst(lot({}, { expires_on: '2027-03-21' }), now)).toBe(true);
    expect(useFirst(lot({}, { expires_on: '2026-12-21' }), now)).toBe(true);
    expect(useFirst(lot({ low_stock: true }, { expires_on: '2027-01-15' }), now)).toBe(true);
    expect(useFirst(lot({}, { expires_on: '2027-03-22' }), now)).toBe(false);
  });

  it('never marks a batch that is expired, empty, not counted, or has no date', () => {
    expect(useFirst(lot({}, { expires_on: '2026-12-20' }), now)).toBe(false);
    expect(useFirst(lot({ available: '0' }, { expires_on: '2027-01-15' }), now)).toBe(false);
    expect(useFirst(lot({ on_hand: null, available: null }, { expires_on: '2027-01-15' }), now)).toBe(false);
    expect(useFirst(lot({}, { expiry_kind: 'not_applicable', expires_on: null }), now)).toBe(false);
  });
});
