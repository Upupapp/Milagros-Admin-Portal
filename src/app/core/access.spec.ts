import { PEOPLE, can, canOpenSub, canRecordPayment, canOpenTab, itemsOf, toggleAction, visibleBarangays } from './access';
import { TABS, tabByKey } from './nav';

const by = (id: string) => PEOPLE.find((p) => p.id === id)!;

describe('access model', () => {
  it('has 14 tabs in 5 clusters and 61 sub functions including household support', () => {
    expect(TABS).toHaveLength(14);
    expect(new Set(TABS.map((t) => t.cluster)).size).toBe(5);
    expect(TABS.reduce((n, t) => n + t.subs.length, 0)).toBe(61);
  });

  it('lets the Super Admin open and do everything', () => {
    const sa = by('sa');
    for (const tab of TABS) {
      expect(canOpenTab(sa, tab.key)).toBe(true);
      for (const sub of tab.subs) expect(canOpenSub(sa, tab.key, sub.slug)).toBe(true);
    }
    expect(can(sa, 'dokyu', 'Cedula', 'Release')).toBe(true);
    expect(visibleBarangays(sa)).toBeNull();
  });

  it('grants per tab, then per sub function, then per item and action', () => {
    const p = by('mswdo2');
    expect(TABS.filter((t) => canOpenTab(p, t.key)).map((t) => t.key).sort()).toEqual(['dashboard', 'dokyu', 'residents', 'tulong']);
    expect(canOpenSub(p, 'tulong', 'applications')).toBe(true);
    expect(canOpenSub(p, 'tulong', 'payouts')).toBe(false);
    expect(can(p, 'tulong', 'Medical AICS', 'Approve')).toBe(true);
    expect(can(p, 'tulong', 'Medical AICS', 'Release')).toBe(false);
    expect(can(p, 'tulong', 'Food AICS', 'View')).toBe(false);
    expect(can(p, 'dokyu', 'Indigency', 'View')).toBe(true);
    expect(can(p, 'dokyu', 'Indigency', 'Process')).toBe(false);
  });

  it('limits a barangay-scoped person to their barangays, except on LGU-only tabs', () => {
    const p = by('mswdo2');
    expect(visibleBarangays(p, tabByKey('tulong'))).toEqual(['Tawad', 'Bacolod']);
    expect(visibleBarangays(p, tabByKey('app-content'))).toBeNull();
    expect(visibleBarangays(by('editor1'), tabByKey('balita'))).toBeNull();
  });

  it('keeps the view-only role out of Access control and without write actions', () => {
    const p = by('viewer');
    expect(canOpenTab(p, 'access')).toBe(false);
    expect(can(p, 'dokyu', 'Cedula', 'View')).toBe(true);
    expect(can(p, 'dokyu', 'Cedula', 'Approve')).toBe(false);
  });

  it('makes any action imply View, and removing View remove the rest', () => {
    expect(toggleAction([], 'Approve').sort()).toEqual(['Approve', 'View']);
    expect(toggleAction(['View', 'Approve'], 'Approve')).toEqual(['View']);
    expect(toggleAction(['View', 'Process', 'Approve'], 'View')).toEqual([]);
  });

  it('names the 20 Dokyu services, 11 Tulong programs (ERPAT added in v1.1.5) and 15 IDs as grantable items', () => {
    expect(itemsOf(tabByKey('dokyu')!)).toHaveLength(20);
    expect(itemsOf(tabByKey('tulong')!)).toHaveLength(11);
    expect(itemsOf(tabByKey('tulong')!)).toContain('ERPAT');
    expect(itemsOf(tabByKey('digital-id')!)).toHaveLength(15);
    expect(itemsOf(tabByKey('payments')!)).toEqual(['Transactions', 'Payment methods', 'Reconciliation']);
  });

  it('reads who records counter payments from the grants: Process on the item, or Reconcile on Payments (v1.1.5)', () => {
    expect(canRecordPayment(by('sa'), 'dokyu', 'Barangay Clearance')).toBe(true);
    expect(canRecordPayment(by('editor1'), 'dokyu', 'Barangay Clearance')).toBe(false);
    const cashier = { ...by('editor1'), tabs: { payments: { subs: ['transactions'], items: { Transactions: ['View', 'Reconcile'] } } } };
    expect(canRecordPayment(cashier, 'dokyu', 'Cedula')).toBe(true);
    const clerk = { ...by('editor1'), tabs: { dokyu: { subs: ['requests'], items: { Cedula: ['View', 'Process'] } } } };
    expect(canRecordPayment(clerk, 'dokyu', 'Cedula')).toBe(true);
    expect(canRecordPayment(clerk, 'dokyu', 'Barangay Clearance')).toBe(false);
  });
});




