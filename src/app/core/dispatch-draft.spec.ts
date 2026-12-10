import { DispatchDrafts } from './dispatch-draft';

describe('DispatchDrafts keeps a dispatch draft while a team is checked (E2E 10 Dec 2026)', () => {
  const draft = {
    person: 'staff',
    incident: 'case-a',
    ref: 'IR-2026-0004',
    resources: [{ resource_id: 'alpha', quantity: 1 }],
    lead: 'lead',
    instructions: 'Synthetic: bring the rope.',
    destination: 'Sample chapel',
  };
  it('gives it back once, to the same person on the same incident only', () => {
    const d = new DispatchDrafts();
    d.keep(draft);
    expect(d.take('other', 'case-a')).toBeNull();
    expect(d.take('staff', 'case-b')).toBeNull();
    expect(d.peek('staff', 'case-a')?.ref).toBe('IR-2026-0004');
    expect(d.take('staff', 'case-a')).toEqual(draft);
    expect(d.take('staff', 'case-a')).toBeNull();
  });
  it('holds a copy, so later edits on the page do not change it', () => {
    const d = new DispatchDrafts();
    const mine = structuredClone(draft);
    d.keep(mine);
    mine.resources.push({ resource_id: 'beta', quantity: 2 });
    expect(d.peek('staff', 'case-a')!.resources).toHaveLength(1);
    d.clear();
    expect(d.peek('staff', 'case-a')).toBeNull();
  });
});
