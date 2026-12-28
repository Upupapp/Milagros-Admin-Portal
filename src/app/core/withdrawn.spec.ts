import { isWithdrawal, wasWithdrawn } from './withdrawn';

const h = (...s: string[]) => s.map((status) => ({ status }));

describe('an approval taken back', () => {
  it('is a rejection that follows an approval', () => {
    expect(wasWithdrawn(h('Submitted', 'Under Verification', 'Approved', 'Rejected'))).toBe(true);
    expect(wasWithdrawn(h('Submitted', 'Under Verification', 'Approved', 'Mark to Release', 'Rejected'))).toBe(true);
    // Notes repeat the status they were written in.
    expect(wasWithdrawn(h('Submitted', 'Approved', 'Approved', 'Rejected', 'Rejected'))).toBe(true);
  });
  it('is not a rejection before approval', () => {
    expect(wasWithdrawn(h('Submitted', 'Rejected'))).toBe(false);
    expect(wasWithdrawn(h('Submitted', 'Under Verification', 'Under Review', 'Rejected'))).toBe(false);
    expect(wasWithdrawn(h('Submitted', 'Approved'))).toBe(false);
    expect(wasWithdrawn([])).toBe(false);
  });
  it('stays so while appealed and once the appeal is denied, and ends when the checks start again', () => {
    const taken = ['Submitted', 'Approved', 'Rejected', 'Under Review'];
    expect(wasWithdrawn(h(...taken))).toBe(true);
    expect(wasWithdrawn(h(...taken, 'Rejected'))).toBe(true);
    expect(wasWithdrawn(h(...taken, 'Under Verification', 'Rejected'))).toBe(false);
  });
  it('marks only the step that took it back in the history', () => {
    const all = h('Submitted', 'Approved', 'Rejected', 'Rejected', 'Under Review', 'Rejected');
    expect(all.map((_, i) => isWithdrawal(all, i))).toEqual([false, false, true, false, false, false]);
  });
});
