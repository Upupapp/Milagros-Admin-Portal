import { signal } from '@angular/core';
import type { Person } from './access';
import { checkInStart } from './check-in-access';

describe('who gets "Check in a family" (26 Dec 2026)', () => {
  const start = (actions: string[], over: { subs?: string[]; viewingAs?: string | null; superAdmin?: boolean } = {}) => {
    const p: Person = {
      id: 'p1',
      name: 'Sample staff',
      role: 'Sample',
      superAdmin: over.superAdmin ?? false,
      scope: 'lgu',
      tabs: { sakuna: { subs: over.subs ?? ['evacuee-monitoring'], items: { 'Evacuee monitoring': actions } } },
    };
    return checkInStart({ current: signal(p), viewingAs: signal(over.viewingAs ?? null) } as never);
  };
  const records = ['View', 'View evacuee needs', 'Manage evacuation'];

  it('starts at the family search for someone who can find a family and record an arrival', () => {
    expect(start([...records, 'Register evacuees'])).toBe('/sakuna/evacuee-monitoring/checkin');
  });
  it('starts at the list of evacuees for someone who records arrivals but may not search', () => {
    expect(start(records)).toBe('/sakuna/evacuee-monitoring');
  });
  it('gives nothing for the tick "Check in" alone, or with one of the three missing', () => {
    expect(start(['View', 'Check in'])).toBe('');
    for (const missing of records) expect(start([...records.filter((a) => a !== missing), 'Register evacuees', 'Check in'])).toBe('');
  });
  it('gives nothing without the Evacuees page, or while viewing as someone else', () => {
    expect(start([...records, 'Register evacuees'], { subs: [] })).toBe('');
    expect(start([...records, 'Register evacuees'], { viewingAs: 'p2' })).toBe('');
  });
  it('the Super Admin can', () => {
    expect(start([], { superAdmin: true })).toBe('/sakuna/evacuee-monitoring/checkin');
  });
});
