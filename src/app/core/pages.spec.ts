import { TABS } from './nav';
import { pageFor } from './pages';

/** Routes with their own component instead of a PageConfig. */
const CUSTOM = new Set([
  'dashboard/overview',
  'access/admin-users',
  'access/permissions',
  'residents/household-vulnerability',
  'residents/barangay-updates',
  'sakuna/barangay-preparedness',
  'sakuna/command-and-response',
  'sakuna/evacuee-monitoring',
  'sakuna/relief-and-logistics',
  'sakuna/damage-and-needs',
  'sakuna/reports-and-executive',
]);

describe('page content', () => {
  it('has a page for every sub function', () => {
    const missing: string[] = [];
    for (const tab of TABS) {
      for (const sub of tab.subs) {
        const k = tab.key + '/' + sub.slug;
        if (!CUSTOM.has(k) && !pageFor(tab.key, sub.slug)) missing.push(k);
      }
    }
    expect(missing).toEqual([]);
  });

  it('gives every table row a value for every column', () => {
    for (const tab of TABS) {
      for (const sub of tab.subs) {
        const p = pageFor(tab.key, sub.slug);
        if (!p?.cols) continue;
        const width = p.cols.length + (p.hasPct ? 1 : 0);
        for (const row of p.rows ?? []) expect(row.length, tab.key + '/' + sub.slug).toBe(width);
      }
    }
  });

  it('never shows another town', () => {
    for (const tab of TABS) {
      for (const sub of tab.subs) {
        const text = JSON.stringify(pageFor(tab.key, sub.slug) ?? {});
        expect(text).not.toMatch(/Teresa|Esperanza|Limay/);
      }
    }
  });
});
